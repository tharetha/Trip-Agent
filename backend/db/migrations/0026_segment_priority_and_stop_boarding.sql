-- Migration 0026:
-- 1) Allow 'boarding' stop status on trip_stops and restrict advance_trip_stop strictly to Dispatchers/Owners/Admins
-- 2) Refine origin-priority rule in taken_seats & book_seats:
--    - Seats booked from earlier stops that vacate at or before pickup_seq (<= _pickup_seq) are available
--    - Once bus has already departed origin (EN_ROUTE / current_stop_sequence >= _pickup_seq), unoccupied seats open too

-- 1. trip_stops status constraint + dispatcher-only advance_trip_stop
ALTER TABLE public.trip_stops
  DROP CONSTRAINT IF EXISTS trip_stops_stop_status_check;

ALTER TABLE public.trip_stops
  ADD CONSTRAINT trip_stops_stop_status_check
  CHECK (stop_status IN ('pending', 'arrived', 'boarding', 'departed', 'skipped'));

CREATE OR REPLACE FUNCTION public.advance_trip_stop(_trip uuid, _stop_sequence integer, _event text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_op_id uuid;
  v_max_seq int;
  v_mode text;
  v_overstay_count int := 0;
  v_stop record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;

  SELECT operator_id, service_mode INTO v_op_id, v_mode
  FROM public.trips
  WHERE id = _trip
  FOR UPDATE;

  IF v_op_id IS NULL THEN
    RAISE EXCEPTION 'Trip not found';
  END IF;

  IF NOT public.has_operator_role(v_op_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
     AND NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only the assigned Dispatcher or Owner can update stop statuses';
  END IF;

  IF _event NOT IN ('arrive', 'boarding', 'depart', 'skip') THEN
    RAISE EXCEPTION 'Invalid stop progression event';
  END IF;

  SELECT max(stop_sequence) INTO v_max_seq FROM public.trip_stops WHERE trip_id = _trip;

  SELECT * INTO v_stop FROM public.trip_stops
  WHERE trip_id = _trip AND stop_sequence = _stop_sequence
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip stop sequence % not found', _stop_sequence;
  END IF;

  IF _event = 'arrive' THEN
    UPDATE public.trip_stops
    SET actual_arrival_at = coalesce(actual_arrival_at, now()),
        stop_status = 'arrived'
    WHERE id = v_stop.id;

    UPDATE public.trips
    SET current_stop_sequence = _stop_sequence,
        active_started_at = coalesce(active_started_at, now()),
        fms_status = CASE
          WHEN _stop_sequence >= coalesce(v_max_seq, 2) THEN 'ARRIVED'
          WHEN _stop_sequence = 1 THEN 'AT_DEPARTURE_STATION'
          ELSE 'EN_ROUTE'
        END,
        live_status = CASE WHEN _stop_sequence >= coalesce(v_max_seq, 2) THEN 'arrived' ELSE 'on_time' END,
        active_ended_at = CASE WHEN _stop_sequence >= coalesce(v_max_seq, 2) THEN now() ELSE active_ended_at END
    WHERE id = _trip;
  ELSIF _event = 'boarding' THEN
    UPDATE public.trip_stops
    SET actual_arrival_at = coalesce(actual_arrival_at, now()),
        stop_status = 'boarding'
    WHERE id = v_stop.id;

    UPDATE public.trips
    SET current_stop_sequence = _stop_sequence,
        active_started_at = coalesce(active_started_at, now()),
        fms_status = CASE WHEN _stop_sequence = 1 THEN 'AT_DEPARTURE_STATION' ELSE 'EN_ROUTE' END,
        live_status = 'boarding'
    WHERE id = _trip;
  ELSIF _event = 'depart' THEN
    UPDATE public.trip_stops
    SET actual_arrival_at = coalesce(actual_arrival_at, now()),
        actual_departure_at = coalesce(actual_departure_at, now()),
        stop_status = 'departed'
    WHERE id = v_stop.id;

    UPDATE public.trips
    SET current_stop_sequence = least(coalesce(v_max_seq, _stop_sequence), _stop_sequence + 1),
        active_started_at = coalesce(active_started_at, now()),
        fms_status = 'EN_ROUTE',
        live_status = 'departed'
    WHERE id = _trip;

    IF v_mode = 'enroute_segmented' THEN
      WITH flagged AS (
        UPDATE public.passenger_tickets
        SET boarding_status = 'overstay'
        WHERE trip_id = _trip
          AND boarded_at IS NOT NULL
          AND disembarked_at IS NULL
          AND boarding_status = 'boarded'
          AND coalesce(dropoff_stop_sequence, 2) <= _stop_sequence
        RETURNING id
      )
      SELECT count(*)::int INTO v_overstay_count FROM flagged;
    END IF;
  ELSE
    UPDATE public.trip_stops
    SET stop_status = 'skipped'
    WHERE id = v_stop.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tripId', _trip,
    'stopSequence', _stop_sequence,
    'event', _event,
    'overstayFlagged', v_overstay_count
  );
END $function$;

-- 2. Refine taken_seats origin-priority rule
CREATE OR REPLACE FUNCTION public.taken_seats(_trip uuid, _pickup_seq integer DEFAULT NULL::integer, _dropoff_seq integer DEFAULT NULL::integer)
RETURNS integer[]
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH trip_meta AS (
    SELECT t.id, t.seats_total, t.service_mode, t.fms_status, t.live_status, t.current_stop_sequence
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
    -- Origin-priority hold for enroute intermediate boarding stops (lifted once bus has already departed origin)
    OR (
      tm.service_mode = 'enroute_segmented'
      AND _pickup_seq IS NOT NULL
      AND _dropoff_seq IS NOT NULL
      AND _pickup_seq > 1
      AND tm.fms_status <> 'EN_ROUTE'
      AND tm.live_status <> 'departed'
      AND coalesce(tm.current_stop_sequence, 1) < _pickup_seq
      AND NOT EXISTS (
        SELECT 1 FROM public.seat_allocations sa_prev
        WHERE sa_prev.trip_id = _trip
          AND sa_prev.seat_no = s.seat_no
          AND sa_prev.allocation_status IN ('held', 'confirmed')
          AND sa_prev.dropoff_stop_sequence <= _pickup_seq
      )
    )
$function$;

-- 3. Refine book_seats origin-priority rule to match taken_seats
CREATE OR REPLACE FUNCTION public.book_seats(
  _trip uuid,
  _name text,
  _phone text,
  _seats integer[],
  _pickup uuid,
  _dropoff uuid,
  _method text,
  _ref text,
  _passengers jsonb DEFAULT '[]'::jsonb,
  _group_id uuid DEFAULT NULL::uuid,
  _pickup_seq integer DEFAULT NULL::integer,
  _dropoff_seq integer DEFAULT NULL::integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _price numeric;
  _total_seats int;
  _seat_config jsonb;
  _fare_version_id uuid;
  _service_mode text;
  _vehicle_id uuid;
  _fms_status text;
  _live_status text;
  _current_stop_seq int;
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
  _bus_already_boarded boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in to book'; END IF;

  SELECT t.price, t.seats_total, t.seat_config, t.fare_version_id, t.service_mode, t.vehicle_id,
         t.fms_status, t.live_status, t.current_stop_sequence
  INTO _price, _total_seats, _seat_config, _fare_version_id, _service_mode, _vehicle_id,
       _fms_status, _live_status, _current_stop_seq
  FROM public.trips t
  JOIN public.operators o ON o.id = t.operator_id
  WHERE t.id = _trip AND o.approved AND t.status = 'scheduled' AND t.eta_at > now()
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

  _bus_already_boarded := (
    _fms_status = 'EN_ROUTE'
    OR _live_status = 'departed'
    OR coalesce(_current_stop_seq, 1) >= _p_seq
  );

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

    IF _service_mode = 'enroute_segmented' AND _p_seq > _min_seq AND NOT _bus_already_boarded THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.seat_allocations sa_prev
        WHERE sa_prev.trip_id = _trip
          AND sa_prev.seat_no = _s
          AND sa_prev.allocation_status IN ('held', 'confirmed')
          AND sa_prev.dropoff_stop_sequence <= _p_seq
      ) THEN
        RAISE EXCEPTION 'Origin-priority boarding applies: seat % from stop % opens once an earlier passenger books up to this stop or after the bus departs from origin.', public.format_seat_code(_s, _seat_config), _p_seq;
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
END $function$;
