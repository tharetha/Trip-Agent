-- Migration 0022:
-- 1) Restrict QR boarding verification strictly to crew (driver / conductor)
-- 2) Decouple segment fares from master full-route fare (independent prices)
-- 3) Enforce origin-priority seat availability on enroute segmented trips
-- 4) Dual-dispatcher handover (origin + destination dispatcher), message alert kinds/ack/escalation,
--    GPS unauthorized stop tracking, and maintenance breakdown decision outcomes

-- 1. Restrict QR verification strictly to driver/conductor (owners & dispatchers cannot scan QR)
CREATE OR REPLACE FUNCTION public.can_verify_trip(_trip uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT exists (
    SELECT 1
    FROM public.trips t
    JOIN public.operator_members m ON m.operator_id = t.operator_id
    WHERE t.id = _trip
      AND m.user_id = auth.uid()
      AND (
        m.role = 'conductor'
        OR (
          m.role = 'driver'
          AND (
            NOT public.operator_has_conductors(t.operator_id)
            OR t.driver_user_id = auth.uid()
          )
        )
      )
  )
$$;

-- 2. Safe public trip detail lookup helper (exposes only crew full_name without granting anon SELECT on profiles)
CREATE OR REPLACE FUNCTION public.get_public_trip_detail(_trip uuid)
RETURNS TABLE (
  id uuid,
  operator_id uuid,
  route_id uuid,
  vehicle_id uuid,
  fare_version_id uuid,
  service_mode text,
  current_stop_sequence int,
  origin text,
  destination text,
  depart_at timestamptz,
  eta_at timestamptz,
  price numeric,
  seats_total int,
  bus_name text,
  bus_type text,
  seat_layout text,
  seat_config jsonb,
  amenities text[],
  driver_name text,
  conductor_name text,
  distance_km numeric,
  is_permanent boolean,
  status text,
  live_status text,
  delay_minutes int,
  operators jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.id, t.operator_id, t.route_id, t.vehicle_id, t.fare_version_id,
    t.service_mode, t.current_stop_sequence,
    t.origin, t.destination, t.depart_at, t.eta_at,
    t.price, t.seats_total, t.bus_name, t.bus_type, t.seat_layout, t.seat_config,
    t.amenities,
    nullif(trim(dp.full_name), '') AS driver_name,
    nullif(trim(cp.full_name), '') AS conductor_name,
    t.distance_km,
    (t.schedule_template_id IS NOT NULL) AS is_permanent,
    t.status, t.live_status, t.delay_minutes,
    jsonb_build_object('name', o.name, 'phone', o.phone) AS operators
  FROM public.trips t
  JOIN public.operators o ON o.id = t.operator_id
  LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
  LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
  WHERE t.id = _trip
    AND (
      (o.approved AND t.status <> 'draft')
      OR public.is_operator_member(t.operator_id)
      OR public.has_role(auth.uid(), 'admin')
    )
  LIMIT 1
$$;

GRANT EXECUTE ON FUNCTION public.get_public_trip_detail(uuid) TO anon, authenticated, service_role;

-- 3. Independent segment fares: remove SUM(segments) === master_full_route_ngwee check
CREATE OR REPLACE FUNCTION public.publish_route_fare_version(_fare_version_id uuid)
RETURNS public.route_fare_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fv public.route_fare_versions;
  v_route public.routes;
  v_stop_count int;
  v_min_seq int;
  v_max_seq int;
  v_missing_seq int;
  v_result public.route_fare_versions;
BEGIN
  SELECT * INTO v_fv FROM public.route_fare_versions WHERE id = _fare_version_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare version not found';
  END IF;

  SELECT * INTO v_route FROM public.routes WHERE id = v_fv.route_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Route not found';
  END IF;

  IF auth.role() <> 'service_role' THEN
    IF auth.uid() IS NULL OR (
      NOT public.has_role(auth.uid(), 'admin')
      AND NOT public.has_operator_role(v_route.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
    ) THEN
      RAISE EXCEPTION 'Not authorized to publish fare versions for this route';
    END IF;
  END IF;

  IF v_fv.status = 'published' THEN
    RETURN v_fv;
  END IF;
  IF v_fv.status = 'archived' THEN
    RAISE EXCEPTION 'Cannot publish an archived fare version';
  END IF;

  SELECT count(*)::int, coalesce(min(stop_sequence), 0), coalesce(max(stop_sequence), 0)
  INTO v_stop_count, v_min_seq, v_max_seq
  FROM public.route_stops
  WHERE route_id = v_route.id;

  IF v_stop_count < 2 OR v_min_seq <> 1 OR v_max_seq <> v_stop_count THEN
    RAISE EXCEPTION 'Route stops must be contiguous from sequence 1 to % before publishing fares', greatest(2, v_stop_count);
  END IF;

  IF v_route.service_mode = 'direct_express' THEN
    IF v_stop_count <> 2 THEN
      RAISE EXCEPTION 'Direct express routes must have exactly 2 stops (origin and destination)';
    END IF;
    INSERT INTO public.route_segment_fares (fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee)
    VALUES (v_fv.id, 1, 2, v_fv.master_full_route_ngwee)
    ON CONFLICT (fare_version_id, from_stop_sequence, to_stop_sequence)
    DO UPDATE SET amount_ngwee = EXCLUDED.amount_ngwee;
  END IF;

  SELECT s.seq INTO v_missing_seq
  FROM generate_series(1, v_stop_count - 1) AS s(seq)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.route_segment_fares rsf
    WHERE rsf.fare_version_id = v_fv.id
      AND rsf.from_stop_sequence = s.seq
      AND rsf.to_stop_sequence = s.seq + 1
  )
  LIMIT 1;

  IF v_missing_seq IS NOT NULL THEN
    RAISE EXCEPTION 'Missing segment fare for stop % to stop %', v_missing_seq, v_missing_seq + 1;
  END IF;

  -- Segments and master full-route fare are intentionally independent prices.
  UPDATE public.route_fare_versions
  SET status = 'published',
      published_at = now()
  WHERE id = v_fv.id
  RETURNING * INTO v_result;

  RETURN v_result;
END $$;

-- Full journey uses master_full_route_ngwee directly; partial segments sum their independent leg prices.
CREATE OR REPLACE FUNCTION public.calculate_segment_fare_ngwee(
  _fare_version_id uuid,
  _pickup_seq int,
  _dropoff_seq int,
  _seat_no int DEFAULT NULL,
  _seat_config jsonb DEFAULT '{}'::jsonb,
  _fallback_base_price numeric DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_master_ngwee bigint;
  v_seg_ngwee bigint;
  v_tier_multipliers jsonb;
  v_min_seq int;
  v_max_seq int;
  v_row_label text;
  v_tier jsonb;
  v_tier_id text;
  v_bps int;
  v_tier_price_ngwee bigint;
BEGIN
  IF _pickup_seq IS NULL OR _dropoff_seq IS NULL OR _dropoff_seq <= _pickup_seq THEN
    RAISE EXCEPTION 'Invalid stop sequence interval [%, %)', _pickup_seq, _dropoff_seq;
  END IF;

  IF _fare_version_id IS NOT NULL THEN
    SELECT master_full_route_ngwee, tier_multipliers
    INTO v_master_ngwee, v_tier_multipliers
    FROM public.route_fare_versions
    WHERE id = _fare_version_id;

    SELECT min(from_stop_sequence), max(to_stop_sequence)
    INTO v_min_seq, v_max_seq
    FROM public.route_segment_fares
    WHERE fare_version_id = _fare_version_id;

    IF v_master_ngwee IS NOT NULL THEN
      -- Full journey strictly uses independent full-route master price
      IF v_min_seq IS NOT NULL AND v_max_seq IS NOT NULL
         AND _pickup_seq = v_min_seq AND _dropoff_seq = v_max_seq THEN
        v_seg_ngwee := v_master_ngwee;
      ELSE
        SELECT coalesce(sum(amount_ngwee), 0)
        INTO v_seg_ngwee
        FROM public.route_segment_fares
        WHERE fare_version_id = _fare_version_id
          AND from_stop_sequence >= _pickup_seq
          AND to_stop_sequence <= _dropoff_seq;

        IF v_seg_ngwee IS NULL OR v_seg_ngwee <= 0 THEN
          v_seg_ngwee := v_master_ngwee;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_seg_ngwee IS NULL OR v_seg_ngwee <= 0 THEN
    IF _fallback_base_price IS NULL OR _fallback_base_price <= 0 THEN
      RAISE EXCEPTION 'No valid fare found for route/trip';
    END IF;
    v_master_ngwee := round(_fallback_base_price * 100)::bigint;
    v_seg_ngwee := v_master_ngwee;
  END IF;

  IF _seat_no IS NOT NULL AND _seat_config ? 'tiers' AND jsonb_typeof(_seat_config->'tiers') = 'array' THEN
    v_row_label := regexp_replace(public.format_seat_code(_seat_no, _seat_config), '[0-9]+$', '');
    FOR v_tier IN SELECT * FROM jsonb_array_elements(_seat_config->'tiers') LOOP
      IF v_tier ? 'rows' AND jsonb_typeof(v_tier->'rows') = 'array' THEN
        IF EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(v_tier->'rows') r
          WHERE upper(r) = upper(v_row_label)
        ) THEN
          v_tier_id := v_tier->>'id';
          IF v_tier_multipliers IS NOT NULL AND v_tier_id IS NOT NULL AND (v_tier_multipliers ? v_tier_id) THEN
            v_bps := coalesce((v_tier_multipliers->v_tier_id->>'multiplier_bps')::int, 10000);
            IF v_bps > 0 THEN
              RETURN ((v_seg_ngwee * v_bps) + 5000) / 10000;
            END IF;
          END IF;
          IF v_tier->>'price' IS NOT NULL AND (v_tier->>'price')::numeric > 0 THEN
            v_tier_price_ngwee := round((v_tier->>'price')::numeric * 100)::bigint;
            IF v_master_ngwee IS NOT NULL AND v_master_ngwee > 0 AND v_seg_ngwee <> v_master_ngwee THEN
              RETURN ((v_seg_ngwee * v_tier_price_ngwee) + (v_master_ngwee / 2)) / v_master_ngwee;
            END IF;
            RETURN v_tier_price_ngwee;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN v_seg_ngwee;
END $$;

-- 4. Origin-priority seat availability:
--    For any intermediate boarding (_pickup_seq > 1), a seat is only available if it has NO overlapping
--    booking on [_pickup_seq, _dropoff_seq) AND is already occupied up to _pickup_seq (ending at _pickup_seq).
CREATE OR REPLACE FUNCTION public.taken_seats(
  _trip uuid,
  _pickup_seq int DEFAULT NULL,
  _dropoff_seq int DEFAULT NULL
)
RETURNS int[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH trip_meta AS (
    SELECT t.id, t.seats_total, t.service_mode
    FROM public.trips t
    WHERE t.id = _trip
  ),
  all_seats AS (
    SELECT gs AS seat_no
    FROM trip_meta tm, generate_series(1, tm.seats_total) AS gs
  )
  SELECT coalesce(array_agg(s.seat_no ORDER BY s.seat_no), '{}')
  FROM all_seats s
  JOIN trip_meta tm ON true
  WHERE
    -- Overlapping held/confirmed allocation on requested range
    EXISTS (
      SELECT 1 FROM public.seat_allocations sa
      WHERE sa.trip_id = _trip
        AND sa.seat_no = s.seat_no
        AND sa.allocation_status IN ('held', 'confirmed')
        AND (
          _pickup_seq IS NULL
          OR _dropoff_seq IS NULL
          OR sa.segment_range && int4range(_pickup_seq, _dropoff_seq, '[)')
        )
    )
    -- Origin-priority hold for enroute intermediate boarding stops
    OR (
      tm.service_mode = 'enroute_segmented'
      AND _pickup_seq IS NOT NULL
      AND _dropoff_seq IS NOT NULL
      AND _pickup_seq > 1
      AND NOT EXISTS (
        SELECT 1 FROM public.seat_allocations sa_prev
        WHERE sa_prev.trip_id = _trip
          AND sa_prev.seat_no = s.seat_no
          AND sa_prev.allocation_status IN ('held', 'confirmed')
          AND sa_prev.dropoff_stop_sequence = _pickup_seq
      )
    )
$$;

-- Enforce same origin-priority check inside atomic book_seats
CREATE OR REPLACE FUNCTION public.book_seats(
  _trip uuid,
  _name text,
  _phone text,
  _seats int[],
  _pickup uuid,
  _dropoff uuid,
  _method text,
  _ref text,
  _passengers jsonb DEFAULT '[]'::jsonb,
  _group_id uuid DEFAULT NULL,
  _pickup_seq int DEFAULT NULL,
  _dropoff_seq int DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _price numeric;
  _total_seats int;
  _seat_config jsonb;
  _fare_version_id uuid;
  _service_mode text;
  _vehicle_id uuid;
  _resolved_pickup uuid := _pickup;
  _resolved_dropoff uuid := _dropoff;
  _p_seq int;
  _d_seq int;
  _p_allowed boolean;
  _d_allowed boolean;
  _min_seq int;
  _max_seq int;
  _code text;
  _bid uuid;
  _n int;
  _s int;
  _seat_ngwee bigint;
  _total_ngwee bigint := 0;
  _total numeric := 0;
  _seat_codes text[] := '{}';
  _hold_until timestamptz := NULL;
  _unpaid_count int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in to book'; END IF;

  SELECT t.price, t.seats_total, t.seat_config, t.fare_version_id, t.service_mode, t.vehicle_id
  INTO _price, _total_seats, _seat_config, _fare_version_id, _service_mode, _vehicle_id
  FROM public.trips t
  JOIN public.operators o ON o.id = t.operator_id
  WHERE t.id = _trip AND o.approved AND t.status = 'scheduled' AND t.depart_at > now()
  FOR UPDATE OF t;

  IF _price IS NULL THEN RAISE EXCEPTION 'Trip not available'; END IF;

  SELECT coalesce(min(stop_sequence), 1), coalesce(max(stop_sequence), 2)
  INTO _min_seq, _max_seq
  FROM public.trip_stops
  WHERE trip_id = _trip;

  IF _resolved_pickup IS NOT NULL THEN
    SELECT stop_sequence, allow_pickup INTO _p_seq, _p_allowed
    FROM public.trip_stops WHERE id = _resolved_pickup AND trip_id = _trip;
    IF _p_seq IS NULL OR NOT _p_allowed THEN RAISE EXCEPTION 'Invalid pick-up stop'; END IF;
  ELSIF _pickup_seq IS NOT NULL THEN
    SELECT id, stop_sequence, allow_pickup INTO _resolved_pickup, _p_seq, _p_allowed
    FROM public.trip_stops WHERE trip_id = _trip AND stop_sequence = _pickup_seq;
    IF _p_seq IS NULL OR NOT _p_allowed THEN RAISE EXCEPTION 'Invalid pick-up stop sequence'; END IF;
  ELSE
    SELECT id, stop_sequence INTO _resolved_pickup, _p_seq
    FROM public.trip_stops WHERE trip_id = _trip AND allow_pickup = true
    ORDER BY coalesce(stop_sequence, 1) ASC LIMIT 1;
    _p_seq := coalesce(_p_seq, _min_seq);
  END IF;

  IF _resolved_dropoff IS NOT NULL THEN
    SELECT stop_sequence, allow_dropoff INTO _d_seq, _d_allowed
    FROM public.trip_stops WHERE id = _resolved_dropoff AND trip_id = _trip;
    IF _d_seq IS NULL OR NOT _d_allowed THEN RAISE EXCEPTION 'Invalid drop-off stop'; END IF;
  ELSIF _dropoff_seq IS NOT NULL THEN
    SELECT id, stop_sequence, allow_dropoff INTO _resolved_dropoff, _d_seq, _d_allowed
    FROM public.trip_stops WHERE trip_id = _trip AND stop_sequence = _dropoff_seq;
    IF _d_seq IS NULL OR NOT _d_allowed THEN RAISE EXCEPTION 'Invalid drop-off stop sequence'; END IF;
  ELSE
    SELECT id, stop_sequence INTO _resolved_dropoff, _d_seq
    FROM public.trip_stops WHERE trip_id = _trip AND allow_dropoff = true
    ORDER BY coalesce(stop_sequence, 2) DESC LIMIT 1;
    _d_seq := coalesce(_d_seq, _max_seq);
  END IF;

  IF _p_seq IS NULL OR _d_seq IS NULL OR _d_seq <= _p_seq THEN
    RAISE EXCEPTION 'Drop-off stop must come strictly after pick-up stop';
  END IF;

  IF _service_mode = 'direct_express' AND (_p_seq <> _min_seq OR _d_seq <> _max_seq) THEN
    RAISE EXCEPTION 'Direct express buses allow full-route origin-to-destination bookings only';
  END IF;

  SELECT count(*)::int INTO _unpaid_count
  FROM public.bus_bookings
  WHERE user_id = auth.uid()
    AND status = 'booked'
    AND payment_status = 'pending'
    AND (hold_expires_at IS NULL OR hold_expires_at > now());

  IF _unpaid_count >= 3 THEN
    RAISE EXCEPTION 'You already have 3 pending unpaid bookings. Confirm or wait for a hold to expire before booking more seats.';
  END IF;

  _n := coalesce(array_length(_seats, 1), 0);
  IF _n < 1 OR _n > 6 THEN RAISE EXCEPTION 'Choose 1 to 6 seats'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(_seats) x) <> _n THEN RAISE EXCEPTION 'Duplicate seats selected'; END IF;

  FOREACH _s IN ARRAY _seats LOOP
    IF _s < 1 OR _s > _total_seats THEN RAISE EXCEPTION 'Invalid seat %', _s; END IF;

    -- Enforce origin-priority rule for intermediate boarding stops
    IF _service_mode = 'enroute_segmented' AND _p_seq > _min_seq THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.seat_allocations sa_prev
        WHERE sa_prev.trip_id = _trip
          AND sa_prev.seat_no = _s
          AND sa_prev.allocation_status IN ('held', 'confirmed')
          AND sa_prev.dropoff_stop_sequence = _p_seq
      ) THEN
        RAISE EXCEPTION 'Seat % is reserved for origin boarding priority and not yet available from stop %', public.format_seat_code(_s, _seat_config), _p_seq;
      END IF;
    END IF;

    _seat_ngwee := public.calculate_segment_fare_ngwee(
      _fare_version_id, _p_seq, _d_seq, _s, _seat_config, _price
    );
    _total_ngwee := _total_ngwee + _seat_ngwee;
    _seat_codes := array_append(_seat_codes, public.format_seat_code(_s, _seat_config));
  END LOOP;

  _total := round(_total_ngwee / 100.0, 2);

  IF _method NOT IN ('airtel', 'mtn', 'zamtel', 'cash') THEN RAISE EXCEPTION 'Invalid payment method'; END IF;
  IF _method <> 'cash' AND length(trim(coalesce(_ref, ''))) < 4 THEN
    RAISE EXCEPTION 'Enter your Mobile Money transaction ID';
  END IF;
  IF length(trim(_name)) = 0 OR length(trim(_phone)) < 9 THEN RAISE EXCEPTION 'Name and phone required'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.seat_allocations sa
    WHERE sa.trip_id = _trip
      AND sa.seat_no = ANY(_seats)
      AND sa.allocation_status IN ('held', 'confirmed')
      AND sa.segment_range && int4range(_p_seq, _d_seq, '[)')
  ) THEN
    RAISE EXCEPTION 'Sorry, one of those seats was just taken for the selected stops. Please choose again.';
  END IF;

  IF _method <> 'cash' THEN
    _hold_until := now() + interval '15 minutes';
  END IF;

  _code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.bus_bookings (
    trip_id, user_id, ticket_code, passenger_name, phone,
    seats, seat_numbers, seat_codes, passengers,
    pickup_stop_id, dropoff_stop_id,
    pickup_stop_sequence, dropoff_stop_sequence,
    fare_version_id, amount_ngwee, service_mode,
    total, payment_method, payment_ref, hold_expires_at, booking_group_id
  )
  VALUES (
    _trip, auth.uid(), _code, trim(_name), trim(_phone),
    _n, _seats, _seat_codes, coalesce(_passengers, '[]'::jsonb),
    _resolved_pickup, _resolved_dropoff,
    _p_seq, _d_seq,
    _fare_version_id, _total_ngwee, _service_mode,
    _total, _method, nullif(trim(coalesce(_ref, '')), ''), _hold_until, _group_id
  )
  RETURNING id INTO _bid;

  INSERT INTO public.booking_seats (trip_id, seat_no, seat_code, booking_id)
  SELECT _trip, x, public.format_seat_code(x, _seat_config), _bid
  FROM unnest(_seats) x;

  INSERT INTO public.seat_allocations (
    trip_id, seat_no, seat_code, vehicle_seat_id, allocation_kind, booking_id,
    pickup_stop_sequence, dropoff_stop_sequence, allocation_status, expires_at
  )
  SELECT
    _trip, x, public.format_seat_code(x, _seat_config),
    (SELECT vs.id FROM public.vehicle_seats vs WHERE vs.vehicle_id = _vehicle_id AND vs.seat_no = x LIMIT 1),
    'booking', _bid, _p_seq, _d_seq, 'held', _hold_until
  FROM unnest(_seats) x;

  RETURN _code;
EXCEPTION
  WHEN unique_violation OR exclusion_violation THEN
    RAISE EXCEPTION 'Sorry, one of those seats was just taken for the selected stops. Please choose again.';
END $$;

-- 5. Dual-dispatcher handover & unauthorized stop detection columns on trips/templates
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS origin_dispatcher_id uuid,
  ADD COLUMN IF NOT EXISTS destination_dispatcher_id uuid,
  ADD COLUMN IF NOT EXISTS halfway_handed_over_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_stationary_since timestamptz,
  ADD COLUMN IF NOT EXISTS last_stationary_lat double precision,
  ADD COLUMN IF NOT EXISTS last_stationary_lng double precision,
  ADD COLUMN IF NOT EXISTS unauthorized_stop_alerted_at timestamptz;

ALTER TABLE public.schedule_templates
  ADD COLUMN IF NOT EXISTS origin_dispatcher_id uuid,
  ADD COLUMN IF NOT EXISTS destination_dispatcher_id uuid;

ALTER TABLE public.schedule_template_day_assignments
  ADD COLUMN IF NOT EXISTS origin_dispatcher_id uuid,
  ADD COLUMN IF NOT EXISTS destination_dispatcher_id uuid;

-- 6. Dispatch message alert kinds, read/ack state & escalation to operator
ALTER TABLE public.dispatch_messages
  ADD COLUMN IF NOT EXISTS message_kind text NOT NULL DEFAULT 'radio'
    CHECK (message_kind IN ('radio', 'emergency', 'breakdown', 'unauthorized_stop', 'escalation', 'handover')),
  ADD COLUMN IF NOT EXISTS target_dispatcher_id uuid,
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS acknowledged_by uuid,
  ADD COLUMN IF NOT EXISTS escalated_to_operator boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

CREATE INDEX IF NOT EXISTS dispatch_messages_unack_idx
  ON public.dispatch_messages (operator_id, acknowledged_at)
  WHERE acknowledged_at IS NULL;

-- 7. Maintenance decision outcomes (minor_resolved vs major_maintenance)
ALTER TABLE public.maintenance_records
  ADD COLUMN IF NOT EXISTS decision_outcome text
    CHECK (decision_outcome IS NULL OR decision_outcome IN ('minor_resolved', 'major_maintenance'));

-- Allow owner/dispatcher to acknowledge/escalate dispatch messages
DROP POLICY IF EXISTS "owners dispatchers update dispatch messages" ON public.dispatch_messages;
CREATE POLICY "owners dispatchers update dispatch messages" ON public.dispatch_messages
  FOR UPDATE TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  );
GRANT UPDATE ON public.dispatch_messages TO authenticated;
