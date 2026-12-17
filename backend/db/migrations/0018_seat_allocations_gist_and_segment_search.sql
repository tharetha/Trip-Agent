-- Migration 0018:
-- 1) Half-open segment interval seat allocations [pickup_stop_sequence, dropoff_stop_sequence) with btree_gist EXCLUDE constraint
-- 2) Extend bus_bookings & seat_blocks safely while preserving all inventory/payment triggers
-- 3) Segment-aware search_trips, taken_seats, seats_left, and atomic book_seats (integer ngwee precision)

-- 1. Extend bus_bookings with stop sequence interval, fare_version_id, amount_ngwee, and service_mode
ALTER TABLE public.bus_bookings
  ADD COLUMN IF NOT EXISTS pickup_stop_sequence int,
  ADD COLUMN IF NOT EXISTS dropoff_stop_sequence int,
  ADD COLUMN IF NOT EXISTS fare_version_id uuid REFERENCES public.route_fare_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS amount_ngwee bigint,
  ADD COLUMN IF NOT EXISTS service_mode text CHECK (service_mode IN ('enroute_segmented', 'direct_express'));

ALTER TABLE public.bus_bookings
  DROP CONSTRAINT IF EXISTS bus_bookings_segment_order_check;
ALTER TABLE public.bus_bookings
  ADD CONSTRAINT bus_bookings_segment_order_check
  CHECK (
    pickup_stop_sequence IS NULL
    OR dropoff_stop_sequence IS NULL
    OR (pickup_stop_sequence >= 1 AND dropoff_stop_sequence > pickup_stop_sequence)
  );

-- Extend protect_booking_inventory() to also freeze segment boundaries and ngwee fare once created
CREATE OR REPLACE FUNCTION public.protect_booking_inventory()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.trip_id <> OLD.trip_id
     OR NEW.seats <> OLD.seats
     OR NEW.seat_numbers IS DISTINCT FROM OLD.seat_numbers
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.total <> OLD.total
     OR NEW.pickup_stop_sequence IS DISTINCT FROM OLD.pickup_stop_sequence
     OR NEW.dropoff_stop_sequence IS DISTINCT FROM OLD.dropoff_stop_sequence
     OR NEW.fare_version_id IS DISTINCT FROM OLD.fare_version_id
     OR NEW.amount_ngwee IS DISTINCT FROM OLD.amount_ngwee THEN
    RAISE EXCEPTION 'Reservation inventory, segment boundaries, and fare cannot be changed directly';
  END IF;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled reservations cannot be reopened; make a new booking';
  END IF;
  RETURN NEW;
END $$;

-- 2. Allow multi-segment reuse on legacy booking_seats & segmented seat_blocks
ALTER TABLE public.booking_seats DROP CONSTRAINT IF EXISTS booking_seats_pkey;
ALTER TABLE public.booking_seats ADD CONSTRAINT booking_seats_pkey PRIMARY KEY (booking_id, seat_no);
CREATE INDEX IF NOT EXISTS booking_seats_trip_seat_idx ON public.booking_seats (trip_id, seat_no);

ALTER TABLE public.seat_blocks DROP CONSTRAINT IF EXISTS seat_blocks_trip_id_seat_no_key;
ALTER TABLE public.seat_blocks
  ADD COLUMN IF NOT EXISTS pickup_stop_sequence int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS dropoff_stop_sequence int;

CREATE OR REPLACE FUNCTION public.normalize_seat_block_interval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_seq int;
BEGIN
  SELECT greatest(2, coalesce(max(stop_sequence), 2))
  INTO v_max_seq
  FROM public.trip_stops
  WHERE trip_id = NEW.trip_id;

  NEW.pickup_stop_sequence := greatest(1, coalesce(NEW.pickup_stop_sequence, 1));
  IF NEW.dropoff_stop_sequence IS NULL OR NEW.dropoff_stop_sequence <= NEW.pickup_stop_sequence THEN
    NEW.dropoff_stop_sequence := greatest(NEW.pickup_stop_sequence + 1, v_max_seq);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS normalize_seat_block_interval_trig ON public.seat_blocks;
CREATE TRIGGER normalize_seat_block_interval_trig
  BEFORE INSERT OR UPDATE ON public.seat_blocks
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_seat_block_interval();

-- 3. Authoritative segment seat allocation engine protected by PostgreSQL btree_gist EXCLUDE constraint
CREATE TABLE IF NOT EXISTS public.seat_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  seat_no int NOT NULL CHECK (seat_no >= 1),
  seat_code text,
  vehicle_seat_id uuid REFERENCES public.vehicle_seats(id) ON DELETE SET NULL,
  allocation_kind text NOT NULL CHECK (allocation_kind IN ('booking', 'block')),
  booking_id uuid REFERENCES public.bus_bookings(id) ON DELETE CASCADE,
  seat_block_id uuid REFERENCES public.seat_blocks(id) ON DELETE CASCADE,
  pickup_stop_sequence int NOT NULL CHECK (pickup_stop_sequence >= 1),
  dropoff_stop_sequence int NOT NULL CHECK (dropoff_stop_sequence > pickup_stop_sequence),
  segment_range int4range GENERATED ALWAYS AS (int4range(pickup_stop_sequence, dropoff_stop_sequence, '[)')) STORED,
  allocation_status text NOT NULL DEFAULT 'held'
    CHECK (allocation_status IN ('held', 'confirmed', 'released', 'cancelled', 'disembarked')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (allocation_kind = 'booking' AND booking_id IS NOT NULL AND seat_block_id IS NULL)
    OR (allocation_kind = 'block' AND seat_block_id IS NOT NULL AND booking_id IS NULL)
  )
);

ALTER TABLE public.seat_allocations DROP CONSTRAINT IF EXISTS seat_allocations_no_segment_overlap;
ALTER TABLE public.seat_allocations
  ADD CONSTRAINT seat_allocations_no_segment_overlap
  EXCLUDE USING gist (
    trip_id WITH =,
    seat_no WITH =,
    segment_range WITH &&
  )
  WHERE (allocation_status IN ('held', 'confirmed'));

CREATE INDEX IF NOT EXISTS seat_allocations_trip_active_idx
  ON public.seat_allocations (trip_id, seat_no)
  WHERE allocation_status IN ('held', 'confirmed');

CREATE INDEX IF NOT EXISTS seat_allocations_booking_idx
  ON public.seat_allocations (booking_id)
  WHERE booking_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS seat_allocations_block_idx
  ON public.seat_allocations (seat_block_id)
  WHERE seat_block_id IS NOT NULL;

GRANT SELECT ON public.seat_allocations TO authenticated;
GRANT ALL ON public.seat_allocations TO service_role;
ALTER TABLE public.seat_allocations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members see seat allocations" ON public.seat_allocations
  FOR SELECT TO authenticated
  USING (
    public.is_trip_member(trip_id)
    OR EXISTS (SELECT 1 FROM public.bus_bookings b WHERE b.id = seat_allocations.booking_id AND b.user_id = auth.uid())
    OR public.has_role(auth.uid(), 'admin')
  );

CREATE POLICY "service_role bypass seat allocations" ON public.seat_allocations
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Keep seat_blocks synchronized with seat_allocations so manual walk-in/agency/maintenance blocks respect segment intervals
CREATE OR REPLACE FUNCTION public.sync_seat_block_allocation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.seat_allocations (
      trip_id, seat_no, seat_code, allocation_kind, seat_block_id,
      pickup_stop_sequence, dropoff_stop_sequence, allocation_status
    )
    VALUES (
      NEW.trip_id, NEW.seat_no, NEW.seat_code, 'block', NEW.id,
      NEW.pickup_stop_sequence, NEW.dropoff_stop_sequence, 'confirmed'
    );
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    DELETE FROM public.seat_allocations WHERE seat_block_id = OLD.id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS sync_seat_block_allocation_trig ON public.seat_blocks;
CREATE TRIGGER sync_seat_block_allocation_trig
  AFTER INSERT OR DELETE ON public.seat_blocks
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_seat_block_allocation();

-- Backfill any existing seat_blocks and active booking_seats into seat_allocations safely
INSERT INTO public.seat_allocations (
  trip_id, seat_no, seat_code, allocation_kind, seat_block_id,
  pickup_stop_sequence, dropoff_stop_sequence, allocation_status
)
SELECT
  sb.trip_id, sb.seat_no, sb.seat_code, 'block', sb.id,
  coalesce(sb.pickup_stop_sequence, 1),
  coalesce(sb.dropoff_stop_sequence, greatest(2, (SELECT coalesce(max(ts.stop_sequence), 2) FROM public.trip_stops ts WHERE ts.trip_id = sb.trip_id))),
  'confirmed'
FROM public.seat_blocks sb
WHERE NOT EXISTS (SELECT 1 FROM public.seat_allocations sa WHERE sa.seat_block_id = sb.id);

INSERT INTO public.seat_allocations (
  trip_id, seat_no, seat_code, allocation_kind, booking_id,
  pickup_stop_sequence, dropoff_stop_sequence, allocation_status, expires_at
)
SELECT
  bs.trip_id,
  bs.seat_no,
  bs.seat_code,
  'booking',
  bs.booking_id,
  coalesce(b.pickup_stop_sequence, 1),
  coalesce(b.dropoff_stop_sequence, greatest(2, (SELECT coalesce(max(ts.stop_sequence), 2) FROM public.trip_stops ts WHERE ts.trip_id = bs.trip_id))),
  CASE
    WHEN b.status = 'cancelled' THEN 'cancelled'
    WHEN b.payment_status = 'paid' THEN 'confirmed'
    ELSE 'held'
  END,
  b.hold_expires_at
FROM public.booking_seats bs
JOIN public.bus_bookings b ON b.id = bs.booking_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.seat_allocations sa
  WHERE sa.booking_id = bs.booking_id AND sa.seat_no = bs.seat_no
);

-- Update release_cancelled_seats() to release both legacy booking_seats and seat_allocations
CREATE OR REPLACE FUNCTION public.release_cancelled_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    DELETE FROM public.booking_seats WHERE booking_id = NEW.id;
    UPDATE public.seat_allocations
    SET allocation_status = 'cancelled'
    WHERE booking_id = NEW.id
      AND allocation_status IN ('held', 'confirmed');
  END IF;
  RETURN NEW;
END $$;

-- 4. Segment-aware taken_seats & seats_left
DROP FUNCTION IF EXISTS public.taken_seats(uuid);
CREATE FUNCTION public.taken_seats(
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
  SELECT coalesce(array_agg(DISTINCT sa.seat_no ORDER BY sa.seat_no), '{}')
  FROM public.seat_allocations sa
  WHERE sa.trip_id = _trip
    AND sa.allocation_status IN ('held', 'confirmed')
    AND (
      _pickup_seq IS NULL
      OR _dropoff_seq IS NULL
      OR sa.segment_range && int4range(_pickup_seq, _dropoff_seq, '[)')
    )
$$;

GRANT EXECUTE ON FUNCTION public.taken_seats(uuid, int, int) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.seats_left(uuid);
CREATE FUNCTION public.seats_left(
  _trip uuid,
  _pickup_seq int DEFAULT NULL,
  _dropoff_seq int DEFAULT NULL
)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT greatest(0, t.seats_total - cardinality(public.taken_seats(t.id, _pickup_seq, _dropoff_seq)))
  FROM public.trips t
  WHERE t.id = _trip
$$;

GRANT EXECUTE ON FUNCTION public.seats_left(uuid, int, int) TO anon, authenticated, service_role;

-- 5. Segment-aware search_trips (supports both origin->destination and intermediate pickup->dropoff pairs)
DROP FUNCTION IF EXISTS public.search_trips(text, text, date);
CREATE FUNCTION public.search_trips(_from text, _to text, _date date)
RETURNS TABLE (
  id uuid,
  operator_name text,
  origin text,
  destination text,
  depart_at timestamptz,
  eta_at timestamptz,
  price numeric,
  bus_name text,
  bus_type text,
  seat_layout text,
  seat_config jsonb,
  amenities text[],
  driver_name text,
  conductor_name text,
  distance_km numeric,
  is_permanent boolean,
  service_mode text,
  matched_pickup_seq int,
  matched_dropoff_seq int,
  matched_pickup_name text,
  matched_dropoff_name text,
  segment_price numeric,
  stops_count int,
  rating_avg numeric,
  rating_count int,
  on_time_pct int,
  seats_left int,
  seats_total int,
  pickups text[],
  dropoffs text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH trip_bounds AS (
    SELECT
      t.id AS trip_id,
      coalesce(min(ts.stop_sequence), 1) AS first_seq,
      coalesce(max(ts.stop_sequence), 2) AS last_seq,
      count(ts.id)::int AS stops_count
    FROM public.trips t
    LEFT JOIN public.trip_stops ts ON ts.trip_id = t.id
    GROUP BY t.id
  ),
  matched_trips AS (
    SELECT
      t.id,
      t.operator_id,
      o.name AS operator_name,
      t.origin,
      t.destination,
      t.depart_at,
      t.eta_at,
      t.price,
      t.fare_version_id,
      t.bus_name,
      t.bus_type,
      t.seat_layout,
      t.seat_config,
      t.amenities,
      nullif(trim(dp.full_name), '') AS driver_name,
      nullif(trim(cp.full_name), '') AS conductor_name,
      t.distance_km,
      (t.schedule_template_id IS NOT NULL) AS is_permanent,
      t.service_mode,
      t.seats_total,
      tb.stops_count,
      coalesce(seg.pickup_seq, tb.first_seq) AS matched_pickup_seq,
      coalesce(seg.dropoff_seq, tb.last_seq) AS matched_dropoff_seq,
      coalesce(seg.pickup_name, t.origin) AS matched_pickup_name,
      coalesce(seg.dropoff_name, t.destination) AS matched_dropoff_name
    FROM public.trips t
    JOIN public.operators o ON o.id = t.operator_id
    JOIN trip_bounds tb ON tb.trip_id = t.id
    LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
    LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
    LEFT JOIN LATERAL (
      SELECT
        p.stop_sequence AS pickup_seq,
        d.stop_sequence AS dropoff_seq,
        p.name AS pickup_name,
        d.name AS dropoff_name
      FROM public.trip_stops p
      JOIN public.trip_stops d ON d.trip_id = t.id
      WHERE p.trip_id = t.id
        AND p.stop_sequence IS NOT NULL
        AND d.stop_sequence IS NOT NULL
        AND p.stop_sequence < d.stop_sequence
        AND p.allow_pickup = true
        AND d.allow_dropoff = true
        AND (coalesce(_from, '') = '' OR p.name ILIKE '%' || _from || '%' OR (p.stop_sequence = tb.first_seq AND t.origin ILIKE '%' || _from || '%'))
        AND (coalesce(_to, '') = '' OR d.name ILIKE '%' || _to || '%' OR (d.stop_sequence = tb.last_seq AND t.destination ILIKE '%' || _to || '%'))
      ORDER BY (d.stop_sequence - p.stop_sequence) DESC, p.stop_sequence ASC
      LIMIT 1
    ) seg ON true
    WHERE o.approved
      AND t.status = 'scheduled'
      AND t.depart_at > now()
      AND (_date IS NULL OR (t.depart_at AT TIME ZONE 'Africa/Lusaka')::date = _date)
      AND (
        -- Either explicit ordered stop pair matched (works for both corridor & intermediate stops)
        seg.pickup_seq IS NOT NULL
        -- Or corridor match when no stop filter or fallback
        OR (
          coalesce(_from, '') = '' AND coalesce(_to, '') = ''
        )
        OR (
          (coalesce(_from, '') = '' OR t.origin ILIKE '%' || _from || '%')
          AND (coalesce(_to, '') = '' OR t.destination ILIKE '%' || _to || '%')
        )
      )
    ORDER BY t.depart_at
    LIMIT 100
  ),
  stop_lists AS (
    SELECT
      ts.trip_id,
      coalesce(array_agg(ts.name ORDER BY coalesce(ts.stop_sequence, 999), ts.stop_time) FILTER (WHERE ts.allow_pickup OR ts.kind = 'pickup'), '{}') AS pickups,
      coalesce(array_agg(ts.name ORDER BY coalesce(ts.stop_sequence, 999), ts.stop_time) FILTER (WHERE ts.allow_dropoff OR ts.kind = 'dropoff'), '{}') AS dropoffs
    FROM public.trip_stops ts
    JOIN matched_trips mt ON mt.id = ts.trip_id
    GROUP BY ts.trip_id
  ),
  op_ratings AS (
    SELECT operator_id, round(avg(rating)::numeric, 1) AS avg_rating, count(*)::int AS cnt
    FROM public.trip_ratings
    GROUP BY operator_id
  ),
  op_punctuality AS (
    SELECT
      operator_id,
      CASE
        WHEN count(*) = 0 THEN NULL
        ELSE round(100.0 * count(*) FILTER (WHERE delay_minutes <= 15) / count(*))::int
      END AS on_time_pct
    FROM public.trips
    WHERE live_status = 'arrived' OR eta_at < now()
    GROUP BY operator_id
  )
  SELECT
    mt.id,
    mt.operator_name,
    mt.origin,
    mt.destination,
    mt.depart_at,
    mt.eta_at,
    mt.price,
    mt.bus_name,
    mt.bus_type,
    mt.seat_layout,
    mt.seat_config,
    mt.amenities,
    mt.driver_name,
    mt.conductor_name,
    mt.distance_km,
    mt.is_permanent,
    mt.service_mode,
    mt.matched_pickup_seq,
    mt.matched_dropoff_seq,
    mt.matched_pickup_name,
    mt.matched_dropoff_name,
    round(
      public.calculate_segment_fare_ngwee(
        mt.fare_version_id,
        mt.matched_pickup_seq,
        mt.matched_dropoff_seq,
        NULL,
        mt.seat_config,
        mt.price
      ) / 100.0,
      2
    ) AS segment_price,
    mt.stops_count,
    op_r.avg_rating,
    coalesce(op_r.cnt, 0),
    op_p.on_time_pct,
    public.seats_left(mt.id, mt.matched_pickup_seq, mt.matched_dropoff_seq) AS seats_left,
    mt.seats_total,
    coalesce(sl.pickups, '{}'),
    coalesce(sl.dropoffs, '{}')
  FROM matched_trips mt
  LEFT JOIN stop_lists sl ON sl.trip_id = mt.id
  LEFT JOIN op_ratings op_r ON op_r.operator_id = mt.operator_id
  LEFT JOIN op_punctuality op_p ON op_p.operator_id = mt.operator_id
  ORDER BY mt.depart_at
$$;

GRANT EXECUTE ON FUNCTION public.search_trips(text, text, date) TO anon, authenticated, service_role;

-- 6. Upgrade atomic book_seats to lock [pickup_seq, dropoff_seq) via btree_gist + calculate integer ngwee fares server-side
DROP FUNCTION IF EXISTS public.book_seats(uuid, text, text, int[], uuid, uuid, text, text, jsonb, uuid);
CREATE FUNCTION public.book_seats(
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

  -- Resolve stop bounds cleanly
  SELECT coalesce(min(stop_sequence), 1), coalesce(max(stop_sequence), 2)
  INTO _min_seq, _max_seq
  FROM public.trip_stops
  WHERE trip_id = _trip;

  IF _resolved_pickup IS NOT NULL THEN
    SELECT stop_sequence, allow_pickup
    INTO _p_seq, _p_allowed
    FROM public.trip_stops
    WHERE id = _resolved_pickup AND trip_id = _trip;
    IF _p_seq IS NULL OR NOT _p_allowed THEN
      RAISE EXCEPTION 'Invalid pick-up stop';
    END IF;
  ELSIF _pickup_seq IS NOT NULL THEN
    SELECT id, stop_sequence, allow_pickup
    INTO _resolved_pickup, _p_seq, _p_allowed
    FROM public.trip_stops
    WHERE trip_id = _trip AND stop_sequence = _pickup_seq;
    IF _p_seq IS NULL OR NOT _p_allowed THEN
      RAISE EXCEPTION 'Invalid pick-up stop sequence';
    END IF;
  ELSE
    SELECT id, stop_sequence INTO _resolved_pickup, _p_seq
    FROM public.trip_stops
    WHERE trip_id = _trip AND allow_pickup = true
    ORDER BY coalesce(stop_sequence, 1) ASC
    LIMIT 1;
    _p_seq := coalesce(_p_seq, _min_seq);
  END IF;

  IF _resolved_dropoff IS NOT NULL THEN
    SELECT stop_sequence, allow_dropoff
    INTO _d_seq, _d_allowed
    FROM public.trip_stops
    WHERE id = _resolved_dropoff AND trip_id = _trip;
    IF _d_seq IS NULL OR NOT _d_allowed THEN
      RAISE EXCEPTION 'Invalid drop-off stop';
    END IF;
  ELSIF _dropoff_seq IS NOT NULL THEN
    SELECT id, stop_sequence, allow_dropoff
    INTO _resolved_dropoff, _d_seq, _d_allowed
    FROM public.trip_stops
    WHERE trip_id = _trip AND stop_sequence = _dropoff_seq;
    IF _d_seq IS NULL OR NOT _d_allowed THEN
      RAISE EXCEPTION 'Invalid drop-off stop sequence';
    END IF;
  ELSE
    SELECT id, stop_sequence INTO _resolved_dropoff, _d_seq
    FROM public.trip_stops
    WHERE trip_id = _trip AND allow_dropoff = true
    ORDER BY coalesce(stop_sequence, 2) DESC
    LIMIT 1;
    _d_seq := coalesce(_d_seq, _max_seq);
  END IF;

  IF _p_seq IS NULL OR _d_seq IS NULL OR _d_seq <= _p_seq THEN
    RAISE EXCEPTION 'Drop-off stop must come strictly after pick-up stop';
  END IF;

  IF _service_mode = 'direct_express' AND (_p_seq <> _min_seq OR _d_seq <> _max_seq) THEN
    RAISE EXCEPTION 'Direct express buses allow full-route origin-to-destination bookings only';
  END IF;

  -- Prevent inventory DoS / seat hoarding by capping active unpaid reservations per user.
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
    _seat_ngwee := public.calculate_segment_fare_ngwee(
      _fare_version_id,
      _p_seq,
      _d_seq,
      _s,
      _seat_config,
      _price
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

  -- Check interval overlap against held & confirmed seat allocations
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
    _trip,
    x,
    public.format_seat_code(x, _seat_config),
    (SELECT vs.id FROM public.vehicle_seats vs WHERE vs.vehicle_id = _vehicle_id AND vs.seat_no = x LIMIT 1),
    'booking',
    _bid,
    _p_seq,
    _d_seq,
    'held',
    _hold_until
  FROM unnest(_seats) x;

  RETURN _code;
EXCEPTION
  WHEN unique_violation OR exclusion_violation THEN
    RAISE EXCEPTION 'Sorry, one of those seats was just taken for the selected stops. Please choose again.';
END $$;

REVOKE EXECUTE ON FUNCTION public.book_seats(uuid, text, text, int[], uuid, uuid, text, text, jsonb, uuid, int, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.book_seats(uuid, text, text, int[], uuid, uuid, text, text, jsonb, uuid, int, int) TO authenticated;
