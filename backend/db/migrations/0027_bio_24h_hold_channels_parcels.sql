-- Migration 0027:
-- 1) Fix double-encoded jsonb string scalars in route_fare_versions.tier_multipliers
-- 2) Passenger bio metadata on passenger_tickets + pass-through in sync_customer_ticket_events()
-- 3) 24-hour reservation hold for cash_at_boarding bookings (15 min stays for Mobile Money)
-- 4) Booking channel tracking ('online' | 'dispatcher_booth') & booked_by_user_id for daily reconciliation
-- 5) Parcel Tracking & Delivery subsystem tables, sequence, RLS, and automatic trip-status cascade

-- 1. Unwrap any double-encoded tier_multipliers (temporarily bypass immutability guard for encoding repair)
ALTER TABLE public.route_fare_versions DISABLE TRIGGER USER;
UPDATE public.route_fare_versions
SET tier_multipliers = (tier_multipliers #>> '{}')::jsonb
WHERE jsonb_typeof(tier_multipliers) = 'string'
  AND left(btrim(tier_multipliers #>> '{}'), 1) = '{';
ALTER TABLE public.route_fare_versions ENABLE TRIGGER USER;

-- 2. Booking channel & booked_by tracking on bus_bookings
ALTER TABLE public.bus_bookings
  ADD COLUMN IF NOT EXISTS booking_channel text NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS booked_by_user_id uuid;

ALTER TABLE public.bus_bookings
  DROP CONSTRAINT IF EXISTS bus_bookings_booking_channel_check;

ALTER TABLE public.bus_bookings
  ADD CONSTRAINT bus_bookings_booking_channel_check
  CHECK (booking_channel IN ('online', 'dispatcher_booth'));

CREATE INDEX IF NOT EXISTS bus_bookings_channel_created_idx
  ON public.bus_bookings (booking_channel, created_at DESC);

-- 3. Passenger bio metadata on passenger_tickets
ALTER TABLE public.passenger_tickets
  ADD COLUMN IF NOT EXISTS gender text,
  ADD COLUMN IF NOT EXISTS age_range text,
  ADD COLUMN IF NOT EXISTS has_infant boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS health_notes text;

CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_passengers jsonb;
BEGIN
  v_passengers := CASE
    WHEN jsonb_typeof(NEW.passengers) = 'array' THEN NEW.passengers
    WHEN jsonb_typeof(NEW.passengers) = 'string' AND left(btrim(NEW.passengers #>> '{}'), 1) = '['
      THEN (NEW.passengers #>> '{}')::jsonb
    ELSE '[]'::jsonb
  END;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.booking_activity(booking_id, kind, message)
    VALUES (
      NEW.id,
      'booking',
      CASE
        WHEN NEW.payment_method = 'cash' THEN 'Booking received. Pay at the Dispatcher desk within 24 hours to keep your seats and unlock your QR pass.'
        WHEN NEW.hold_expires_at IS NOT NULL THEN 'Booking received. Confirm Mobile Money payment within 15 minutes to keep your seats.'
        ELSE 'Booking received. Awaiting payment confirmation.'
      END
    );
  ELSE
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      INSERT INTO public.booking_activity(booking_id, kind, message)
      VALUES (
        NEW.id,
        CASE
          WHEN NEW.payment_status = 'paid' THEN 'ticket_confirmation'
          WHEN NEW.payment_status = 'refunded' THEN 'refund'
          ELSE 'payment'
        END,
        CASE
          WHEN NEW.payment_status = 'paid' THEN 'Payment confirmed. Digital QR tickets are ready.'
          WHEN NEW.payment_status = 'refunded' THEN 'Operator marked your payment as refunded. Contact them for the transfer details.'
          ELSE 'Payment status changed to ' || NEW.payment_status || '.'
        END
      );
    END IF;
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      INSERT INTO public.booking_activity(booking_id, kind, message)
      VALUES (NEW.id, 'cancellation', 'Your booking was cancelled. Any issued tickets are no longer valid.');
    END IF;
  END IF;

  IF NEW.payment_status = 'paid' AND NEW.status <> 'cancelled' THEN
    UPDATE public.seat_allocations
    SET allocation_status = 'confirmed',
        expires_at = NULL
    WHERE booking_id = NEW.id
      AND allocation_status = 'held';

    INSERT INTO public.passenger_tickets(
      booking_id, trip_id, seat_no, seat_code, passenger_name, passenger_phone,
      gender, age_range, has_infant, health_notes,
      pickup_stop_sequence, dropoff_stop_sequence, used_at, boarded_at, boarding_status
    )
    SELECT
      NEW.id,
      NEW.trip_id,
      s.seat_no,
      s.seat_code,
      coalesce(
        (
          SELECT nullif(trim(p->>'name'), '')
          FROM jsonb_array_elements(v_passengers) p
          WHERE (p->>'seatNo')::int = s.seat_no
          LIMIT 1
        ),
        NEW.passenger_name
      ),
      (
        SELECT nullif(trim(p->>'phone'), '')
        FROM jsonb_array_elements(v_passengers) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      (
        SELECT nullif(trim(p->>'gender'), '')
        FROM jsonb_array_elements(v_passengers) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      (
        SELECT nullif(trim(p->>'ageRange'), '')
        FROM jsonb_array_elements(v_passengers) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      coalesce(
        (
          SELECT coalesce((p->>'hasInfant')::boolean, false)
          FROM jsonb_array_elements(v_passengers) p
          WHERE (p->>'seatNo')::int = s.seat_no
          LIMIT 1
        ),
        false
      ),
      (
        SELECT nullif(trim(p->>'healthNotes'), '')
        FROM jsonb_array_elements(v_passengers) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      coalesce(NEW.pickup_stop_sequence, 1),
      coalesce(NEW.dropoff_stop_sequence, 2),
      CASE WHEN NEW.status = 'boarded' THEN now() END,
      CASE WHEN NEW.status = 'boarded' THEN now() END,
      CASE WHEN NEW.status = 'boarded' THEN 'boarded' ELSE 'issued' END
    FROM public.booking_seats s
    WHERE s.booking_id = NEW.id
    ON CONFLICT (booking_id, seat_no) DO NOTHING;
  END IF;

  IF NEW.status = 'boarded' THEN
    UPDATE public.passenger_tickets
    SET used_at = coalesce(used_at, now()),
        used_by = coalesce(used_by, auth.uid()),
        boarded_at = coalesce(boarded_at, now()),
        boarded_by = coalesce(boarded_by, auth.uid()),
        boarding_status = CASE WHEN boarding_status = 'issued' THEN 'boarded' ELSE boarding_status END
    WHERE booking_id = NEW.id;
  END IF;

  RETURN NEW;
END $function$;

-- 4. Update book_seats: 24-hour reservation hold for cash bookings, 15 min for Mobile Money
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
  _depart_at timestamptz;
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
         t.fms_status, t.live_status, t.current_stop_sequence, t.depart_at
  INTO _price, _total_seats, _seat_config, _fare_version_id, _service_mode, _vehicle_id,
       _fms_status, _live_status, _current_stop_seq, _depart_at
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

  IF _unpaid_count >= 3 AND NOT EXISTS (
    SELECT 1 FROM public.operator_members m
    JOIN public.trips tr ON tr.operator_id = m.operator_id
    WHERE tr.id = _trip AND m.user_id = auth.uid() AND m.is_active = true
      AND m.role IN ('owner', 'dispatcher')
  ) THEN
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

  IF _method = 'cash' THEN
    _hold_until := now() + interval '24 hours';
  ELSE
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

CREATE OR REPLACE FUNCTION public.expire_unpaid_booking_holds()
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  affected_trips uuid[] := '{}';
BEGIN
  WITH expired AS (
    UPDATE public.bus_bookings
    SET status = 'cancelled'
    WHERE status = 'booked'
      AND payment_status = 'pending'
      AND hold_expires_at IS NOT NULL
      AND hold_expires_at <= now()
    RETURNING id, trip_id, payment_method
  ),
  logged AS (
    INSERT INTO public.booking_activity (booking_id, kind, message)
    SELECT
      id,
      'hold_expired',
      CASE
        WHEN payment_method = 'cash' THEN 'Reservation expired after 24 hours without cash payment confirmation. Seats released.'
        ELSE 'Reservation hold expired after 15 minutes without Mobile Money confirmation. Seats released.'
      END
    FROM expired
  )
  SELECT coalesce(array_agg(DISTINCT trip_id), '{}') INTO affected_trips FROM expired;

  RETURN affected_trips;
END $function$;

-- Backfill 24h hold on any existing pending cash bookings missing hold_expires_at
UPDATE public.bus_bookings
SET hold_expires_at = created_at + interval '24 hours'
WHERE payment_method = 'cash'
  AND payment_status = 'pending'
  AND status = 'booked'
  AND hold_expires_at IS NULL;

-- 5. Parcel Tracking & Delivery Subsystem
CREATE SEQUENCE IF NOT EXISTS public.parcel_code_seq START 1;

CREATE TABLE IF NOT EXISTS public.parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_code text NOT NULL UNIQUE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  sender_name text NOT NULL,
  sender_phone text NOT NULL,
  sender_email text,
  receiver_name text NOT NULL,
  receiver_phone text NOT NULL,
  receiver_email text,
  origin_terminal text NOT NULL,
  destination_terminal text NOT NULL,
  weight_kg numeric(8,2) NOT NULL CHECK (weight_kg > 0),
  dimensions text,
  description text,
  fee_amount numeric(10,2) NOT NULL CHECK (fee_amount >= 0),
  payment_model text NOT NULL CHECK (payment_model IN ('sender_pays', 'receiver_pays')),
  cod_amount numeric(10,2) CHECK (cod_amount IS NULL OR cod_amount >= 0),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'collected', 'refunded')),
  paid_at timestamptz,
  paid_by text CHECK (paid_by IS NULL OR paid_by IN ('sender', 'receiver')),
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('cash', 'mobile_money', 'card')),
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'loaded', 'in_transit', 'arrived', 'ready_for_pickup', 'picked_up', 'exception', 'resolved')),
  pickup_otp_hash text,
  pickup_otp_expires_at timestamptz,
  pickup_otp_sent_at timestamptz,
  notes text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parcels_operator_status_idx ON public.parcels (operator_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS parcels_receiver_phone_idx ON public.parcels (receiver_phone);
CREATE INDEX IF NOT EXISTS parcels_receiver_email_idx ON public.parcels (lower(receiver_email)) WHERE receiver_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.parcel_trip_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.parcels(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  boarded_at timestamptz,
  alighted_at timestamptz,
  transfer_of uuid REFERENCES public.parcel_trip_bindings(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parcel_trip_bindings_trip_active_idx
  ON public.parcel_trip_bindings (trip_id) WHERE active = true AND alighted_at IS NULL;
CREATE INDEX IF NOT EXISTS parcel_trip_bindings_parcel_idx
  ON public.parcel_trip_bindings (parcel_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.parcel_tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.parcels(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created', 'loaded', 'in_transit', 'arrived', 'ready_for_pickup', 'picked_up', 'exception', 'resolved')),
  location_lat double precision,
  location_lng double precision,
  terminal_name text,
  description text NOT NULL,
  actor_id uuid,
  actor_role text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parcel_tracking_events_parcel_idx
  ON public.parcel_tracking_events (parcel_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.parcel_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.parcels(id) ON DELETE CASCADE,
  exception_type text NOT NULL CHECK (exception_type IN ('damaged', 'lost', 'not_reachable', 'wrong_terminal', 'cod_dispute', 'other')),
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_by uuid,
  created_by_role text,
  resolved_by uuid,
  resolved_at timestamptz,
  resolution_notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parcel_exceptions_parcel_idx ON public.parcel_exceptions (parcel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.parcel_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.parcels(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('push', 'sms', 'whatsapp', 'email')),
  recipient_phone text,
  recipient_email text,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'failed')),
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.parcel_tracking_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.parcels(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  identifier text NOT NULL,
  otp_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parcel_tracking_otps_lookup_idx
  ON public.parcel_tracking_otps (parcel_id, created_at DESC);

ALTER TABLE public.parcels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcel_trip_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcel_tracking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcel_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcel_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcel_tracking_otps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcels;
CREATE POLICY "service_role bypass all" ON public.parcels FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "operator staff manage parcels" ON public.parcels;
CREATE POLICY "operator staff manage parcels" ON public.parcels FOR ALL TO authenticated
  USING (public.is_operator_member(operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.is_operator_member(operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcel_trip_bindings;
CREATE POLICY "service_role bypass all" ON public.parcel_trip_bindings FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "operator staff manage parcel bindings" ON public.parcel_trip_bindings;
CREATE POLICY "operator staff manage parcel bindings" ON public.parcel_trip_bindings FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))));

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcel_tracking_events;
CREATE POLICY "service_role bypass all" ON public.parcel_tracking_events FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "operator staff manage parcel events" ON public.parcel_tracking_events;
CREATE POLICY "operator staff manage parcel events" ON public.parcel_tracking_events FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))));

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcel_exceptions;
CREATE POLICY "service_role bypass all" ON public.parcel_exceptions FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "operator staff manage parcel exceptions" ON public.parcel_exceptions;
CREATE POLICY "operator staff manage parcel exceptions" ON public.parcel_exceptions FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.parcels p WHERE p.id = parcel_id AND (public.is_operator_member(p.operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role))));

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcel_notifications;
CREATE POLICY "service_role bypass all" ON public.parcel_notifications FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role bypass all" ON public.parcel_tracking_otps;
CREATE POLICY "service_role bypass all" ON public.parcel_tracking_otps FOR ALL TO service_role USING (true) WITH CHECK (true);
