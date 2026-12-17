-- Migration 0010:
-- 1) Auth hardening: optional email, phone-first accounts, verification codes, remove auto-admin on first signup
-- 2) Seat-hoarding prevention: 15-min unpaid Mobile Money hold expiry + max 3 unpaid holds per user
-- 3) Operator staff role granularity: owner, dispatcher, driver, conductor + driver conductor-fallback
-- 4) Dynamic seat map config, seat codes, amenities, seat blocks, recurring templates
-- 5) Aviation-style driver telemetry, ratings, dispatch communications, multi-passenger & round-trip grouping

-- 1. Auth & Profiles hardening
ALTER TABLE auth.users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE auth.users DROP CONSTRAINT IF EXISTS users_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_email_unique_idx ON auth.users (lower(email)) WHERE email IS NOT NULL;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS firebase_uid text UNIQUE;
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_phone_unique_idx ON auth.users (phone) WHERE phone IS NOT NULL;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS auth.verification_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  target text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email_otp', 'password_reset')),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_verification_codes_target_idx ON auth.verification_codes (target, channel, created_at DESC);
GRANT ALL ON TABLE auth.verification_codes TO service_role;

-- Harden handle_new_user(): never auto-promote the first public signup to admin.
-- Admins must be provisioned explicitly via `npm run seed:admin`.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (
    NEW.id,
    coalesce(NEW.raw_user_meta_data->>'full_name', ''),
    coalesce(NEW.phone, NEW.raw_user_meta_data->>'phone')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END $$;

-- 2. Granular operator staff roles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'operator_staff_role') THEN
    CREATE TYPE public.operator_staff_role AS ENUM ('owner', 'dispatcher', 'driver', 'conductor');
  END IF;
END $$;

ALTER TABLE public.operator_members
  ADD COLUMN IF NOT EXISTS role public.operator_staff_role NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.operator_role(_op uuid)
RETURNS public.operator_staff_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.operator_members
  WHERE operator_id = _op AND user_id = auth.uid()
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.has_operator_role(_op uuid, _roles public.operator_staff_role[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT exists (
    SELECT 1 FROM public.operator_members
    WHERE operator_id = _op
      AND user_id = auth.uid()
      AND role = ANY(_roles)
  )
$$;

CREATE OR REPLACE FUNCTION public.operator_has_conductors(_op uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT exists (
    SELECT 1 FROM public.operator_members
    WHERE operator_id = _op AND role = 'conductor'
  )
$$;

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
        m.role IN ('owner', 'dispatcher', 'conductor')
        OR (m.role = 'driver' AND NOT public.operator_has_conductors(t.operator_id))
      )
  )
$$;

GRANT EXECUTE ON FUNCTION public.operator_role(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_operator_role(uuid, public.operator_staff_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.operator_has_conductors(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_verify_trip(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.register_operator(_name text, _phone text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE _id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF exists (SELECT 1 FROM public.operator_members WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Already registered';
  END IF;
  INSERT INTO public.operators (name, phone) VALUES (_name, _phone) RETURNING id INTO _id;
  INSERT INTO public.operator_members (user_id, operator_id, role) VALUES (auth.uid(), _id, 'owner');
  RETURN _id;
END $$;

-- Scope trip/stop mutations to owner & dispatcher; drivers/conductors get dedicated operational RPCs.
DROP POLICY IF EXISTS "members trips insert" ON public.trips;
DROP POLICY IF EXISTS "members trips update" ON public.trips;
DROP POLICY IF EXISTS "members trips delete" ON public.trips;
CREATE POLICY "owners dispatchers trips insert" ON public.trips
  FOR INSERT TO authenticated
  WITH CHECK (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]));
CREATE POLICY "owners dispatchers trips update" ON public.trips
  FOR UPDATE TO authenticated
  USING (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
  WITH CHECK (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]));
CREATE POLICY "owners dispatchers trips delete" ON public.trips
  FOR DELETE TO authenticated
  USING (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]));

DROP POLICY IF EXISTS "members stops insert" ON public.trip_stops;
DROP POLICY IF EXISTS "members stops update" ON public.trip_stops;
DROP POLICY IF EXISTS "members stops delete" ON public.trip_stops;
CREATE POLICY "owners dispatchers stops insert" ON public.trip_stops
  FOR INSERT TO authenticated
  WITH CHECK (exists (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_id
      AND public.has_operator_role(t.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  ));
CREATE POLICY "owners dispatchers stops update" ON public.trip_stops
  FOR UPDATE TO authenticated
  USING (exists (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_id
      AND public.has_operator_role(t.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  ));
CREATE POLICY "owners dispatchers stops delete" ON public.trip_stops
  FOR DELETE TO authenticated
  USING (exists (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_id
      AND public.has_operator_role(t.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  ));

-- 3. Dynamic seat map config, amenities, telemetry, seat blocks, and schedule templates
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS seat_config jsonb NOT NULL DEFAULT '{"leftCols":2,"rightCols":2,"tiers":[{"id":"economy","name":"Economy","price":null,"rows":[]}]}'::jsonb,
  ADD COLUMN IF NOT EXISTS amenities text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS driver_user_id uuid,
  ADD COLUMN IF NOT EXISTS conductor_user_id uuid,
  ADD COLUMN IF NOT EXISTS active_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS active_ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS telemetry_heading double precision,
  ADD COLUMN IF NOT EXISTS telemetry_speed_kmh double precision,
  ADD COLUMN IF NOT EXISTS telemetry_altitude_m double precision;

CREATE TABLE IF NOT EXISTS public.seat_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  seat_no int NOT NULL,
  seat_code text NOT NULL,
  reason text NOT NULL DEFAULT 'walk_in' CHECK (reason IN ('walk_in', 'agency', 'maintenance')),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, seat_no)
);
CREATE INDEX IF NOT EXISTS seat_blocks_trip_idx ON public.seat_blocks (trip_id);
GRANT SELECT ON public.seat_blocks TO anon, authenticated;
GRANT INSERT, DELETE ON public.seat_blocks TO authenticated;
GRANT ALL ON public.seat_blocks TO service_role;
ALTER TABLE public.seat_blocks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read seat blocks" ON public.seat_blocks
  FOR SELECT TO anon, authenticated
  USING (exists (SELECT 1 FROM public.trips t WHERE t.id = trip_id AND (public.operator_approved(t.operator_id) OR public.is_operator_member(t.operator_id))));
CREATE POLICY "staff manage seat blocks" ON public.seat_blocks
  FOR INSERT TO authenticated
  WITH CHECK (exists (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_id
      AND public.has_operator_role(t.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  ));
CREATE POLICY "staff delete seat blocks" ON public.seat_blocks
  FOR DELETE TO authenticated
  USING (exists (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_id
      AND public.has_operator_role(t.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  ));

CREATE TABLE IF NOT EXISTS public.schedule_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  origin text NOT NULL,
  destination text NOT NULL,
  depart_time_local text NOT NULL,
  duration_minutes int NOT NULL CHECK (duration_minutes > 0),
  price numeric(10,2) NOT NULL CHECK (price > 0),
  seats_total int NOT NULL DEFAULT 60 CHECK (seats_total BETWEEN 1 AND 100),
  bus_name text,
  bus_type text NOT NULL DEFAULT 'Standard',
  seat_layout text NOT NULL DEFAULT '2x2',
  seat_config jsonb NOT NULL DEFAULT '{"leftCols":2,"rightCols":2,"tiers":[{"id":"economy","name":"Economy","price":null,"rows":[]}]}'::jsonb,
  amenities text[] NOT NULL DEFAULT '{}',
  stops jsonb NOT NULL DEFAULT '[]'::jsonb,
  days_of_week int[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS schedule_templates_op_idx ON public.schedule_templates (operator_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedule_templates TO authenticated;
GRANT ALL ON public.schedule_templates TO service_role;
ALTER TABLE public.schedule_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners dispatchers manage templates" ON public.schedule_templates
  FOR ALL TO authenticated
  USING (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
  WITH CHECK (public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]));

-- 4. Seat-hoarding prevention, multi-passenger details & round-trip grouping
ALTER TABLE public.bus_bookings
  ADD COLUMN IF NOT EXISTS hold_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS booking_group_id uuid,
  ADD COLUMN IF NOT EXISTS seat_codes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS passengers jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS bus_bookings_hold_expiry_idx
  ON public.bus_bookings (hold_expires_at)
  WHERE status = 'booked' AND payment_status = 'pending' AND hold_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS bus_bookings_group_idx
  ON public.bus_bookings (booking_group_id)
  WHERE booking_group_id IS NOT NULL;

ALTER TABLE public.booking_seats
  ADD COLUMN IF NOT EXISTS seat_code text;

ALTER TABLE public.passenger_tickets
  ADD COLUMN IF NOT EXISTS seat_code text,
  ADD COLUMN IF NOT EXISTS passenger_phone text;

-- Deterministic seat code helper (e.g., 2x2 => seat 1 = A1, seat 2 = A2, seat 3 = A3, seat 4 = A4, seat 5 = B1)
CREATE OR REPLACE FUNCTION public.format_seat_code(_seat_no int, _seat_config jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  left_cols int := greatest(1, coalesce((_seat_config->>'leftCols')::int, 2));
  right_cols int := greatest(1, coalesce((_seat_config->>'rightCols')::int, 2));
  cols_per_row int := left_cols + right_cols;
  row_idx int := (_seat_no - 1) / cols_per_row;
  col_idx int := ((_seat_no - 1) % cols_per_row) + 1;
  row_label text := '';
BEGIN
  IF row_idx < 26 THEN
    row_label := chr(65 + row_idx);
  ELSE
    row_label := chr(65 + (row_idx / 26) - 1) || chr(65 + (row_idx % 26));
  END IF;
  RETURN row_label || col_idx::text;
END $$;

CREATE OR REPLACE FUNCTION public.seat_tier_price(_base_price numeric, _seat_no int, _seat_config jsonb)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  code text := public.format_seat_code(_seat_no, _seat_config);
  row_letter text := regexp_replace(code, '[0-9]+$', '');
  tier jsonb;
  tier_price numeric;
BEGIN
  IF _seat_config ? 'tiers' AND jsonb_typeof(_seat_config->'tiers') = 'array' THEN
    FOR tier IN SELECT * FROM jsonb_array_elements(_seat_config->'tiers') LOOP
      IF tier ? 'rows' AND jsonb_typeof(tier->'rows') = 'array' THEN
        IF exists (SELECT 1 FROM jsonb_array_elements_text(tier->'rows') r WHERE upper(r) = upper(row_letter)) THEN
          IF tier->>'price' IS NOT NULL AND (tier->>'price')::numeric > 0 THEN
            tier_price := (tier->>'price')::numeric;
            RETURN tier_price;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;
  RETURN _base_price;
END $$;

CREATE OR REPLACE FUNCTION public.taken_seats(_trip uuid)
RETURNS int[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(DISTINCT seat_no ORDER BY seat_no), '{}')
  FROM (
    SELECT seat_no FROM public.booking_seats WHERE trip_id = _trip
    UNION ALL
    SELECT seat_no FROM public.seat_blocks WHERE trip_id = _trip
  ) occupied
$$;

CREATE OR REPLACE FUNCTION public.seats_left(_trip uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT greatest(0, t.seats_total - cardinality(public.taken_seats(t.id)))
  FROM public.trips t
  WHERE t.id = _trip
$$;

-- Replace book_seats with optional _passengers and _group_id parameters (backwards-compatible with 8-arg callers)
DROP FUNCTION IF EXISTS public.book_seats(uuid, text, text, int[], uuid, uuid, text, text);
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
  _group_id uuid DEFAULT NULL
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
  _code text;
  _bid uuid;
  _n int;
  _s int;
  _total numeric := 0;
  _seat_codes text[] := '{}';
  _hold_until timestamptz := NULL;
  _unpaid_count int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in to book'; END IF;

  SELECT t.price, t.seats_total, t.seat_config
  INTO _price, _total_seats, _seat_config
  FROM public.trips t
  JOIN public.operators o ON o.id = t.operator_id
  WHERE t.id = _trip AND o.approved AND t.status = 'scheduled' AND t.depart_at > now()
  FOR UPDATE OF t;

  IF _price IS NULL THEN RAISE EXCEPTION 'Trip not available'; END IF;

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
    _total := _total + public.seat_tier_price(_price, _s, _seat_config);
    _seat_codes := array_append(_seat_codes, public.format_seat_code(_s, _seat_config));
  END LOOP;

  IF _method NOT IN ('airtel', 'mtn', 'zamtel', 'cash') THEN RAISE EXCEPTION 'Invalid payment method'; END IF;
  IF _method <> 'cash' AND length(trim(coalesce(_ref, ''))) < 4 THEN
    RAISE EXCEPTION 'Enter your Mobile Money transaction ID';
  END IF;
  IF length(trim(_name)) = 0 OR length(trim(_phone)) < 9 THEN RAISE EXCEPTION 'Name and phone required'; END IF;
  IF _pickup IS NOT NULL AND NOT exists (SELECT 1 FROM public.trip_stops WHERE id = _pickup AND trip_id = _trip AND kind = 'pickup') THEN
    RAISE EXCEPTION 'Invalid pick-up';
  END IF;
  IF _dropoff IS NOT NULL AND NOT exists (SELECT 1 FROM public.trip_stops WHERE id = _dropoff AND trip_id = _trip AND kind = 'dropoff') THEN
    RAISE EXCEPTION 'Invalid drop-off';
  END IF;

  IF exists (SELECT 1 FROM public.booking_seats WHERE trip_id = _trip AND seat_no = ANY(_seats))
     OR exists (SELECT 1 FROM public.seat_blocks WHERE trip_id = _trip AND seat_no = ANY(_seats)) THEN
    RAISE EXCEPTION 'Sorry, one of those seats was just taken. Please choose again.';
  END IF;

  IF _method <> 'cash' THEN
    _hold_until := now() + interval '15 minutes';
  END IF;

  _code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.bus_bookings (
    trip_id, user_id, ticket_code, passenger_name, phone,
    seats, seat_numbers, seat_codes, passengers,
    pickup_stop_id, dropoff_stop_id, total,
    payment_method, payment_ref, hold_expires_at, booking_group_id
  )
  VALUES (
    _trip, auth.uid(), _code, trim(_name), trim(_phone),
    _n, _seats, _seat_codes, coalesce(_passengers, '[]'::jsonb),
    _pickup, _dropoff, _total,
    _method, nullif(trim(coalesce(_ref, '')), ''), _hold_until, _group_id
  )
  RETURNING id INTO _bid;

  INSERT INTO public.booking_seats (trip_id, seat_no, seat_code, booking_id)
  SELECT _trip, x, public.format_seat_code(x, _seat_config), _bid
  FROM unnest(_seats) x;

  RETURN _code;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Sorry, one of those seats was just taken. Please choose again.';
END $$;

REVOKE EXECUTE ON FUNCTION public.book_seats(uuid, text, text, int[], uuid, uuid, text, text, jsonb, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.book_seats(uuid, text, text, int[], uuid, uuid, text, text, jsonb, uuid) TO authenticated;

-- Update guard_payment_confirmation() to clear hold_expires_at when paid and enforce role-based operator checks
CREATE OR REPLACE FUNCTION public.guard_payment_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' THEN RAISE EXCEPTION 'Bookings must await payment confirmation'; END IF;
    NEW.payment_confirmed_at := NULL;
    NEW.payment_confirmed_by := NULL;
    NEW.payment_confirmation_source := NULL;
  ELSE
    IF NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
      IF auth.role() = 'service_role' THEN
        NEW.payment_confirmation_source := 'gateway';
        NEW.payment_confirmed_by := NULL;
      ELSIF auth.uid() IS NOT NULL AND public.can_verify_trip(NEW.trip_id) THEN
        NEW.payment_confirmation_source := 'operator';
        NEW.payment_confirmed_by := auth.uid();
      ELSE
        RAISE EXCEPTION 'Assigned operator confirmation required';
      END IF;
      NEW.payment_confirmed_at := now();
      NEW.hold_expires_at := NULL;
    ELSE
      NEW.payment_confirmed_at := OLD.payment_confirmed_at;
      NEW.payment_confirmed_by := OLD.payment_confirmed_by;
      NEW.payment_confirmation_source := OLD.payment_confirmation_source;
    END IF;
  END IF;

  IF NEW.status = 'boarded' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'boarded') THEN
    IF NEW.payment_status <> 'paid' THEN RAISE EXCEPTION 'Payment must be confirmed before boarding'; END IF;
    PERFORM 1 FROM public.trips WHERE id = NEW.trip_id AND status <> 'cancelled' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cancelled trip cannot board'; END IF;
  END IF;

  RETURN NEW;
END $$;

-- Update sync_customer_ticket_events() to copy seat_code and per-seat passenger name/phone from passengers JSONB
CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.booking_activity(booking_id, kind, message)
    VALUES (
      NEW.id,
      'booking',
      CASE
        WHEN NEW.hold_expires_at IS NOT NULL THEN 'Booking received. Confirm Mobile Money payment within 15 minutes to keep your seats.'
        ELSE 'Booking received. Payment awaits operator confirmation.'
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
          WHEN NEW.payment_status = 'paid' THEN 'Payment confirmed. Digital tickets are ready.'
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
    INSERT INTO public.passenger_tickets(booking_id, trip_id, seat_no, seat_code, passenger_name, passenger_phone, used_at)
    SELECT
      NEW.id,
      NEW.trip_id,
      s.seat_no,
      s.seat_code,
      coalesce(
        (
          SELECT nullif(trim(p->>'name'), '')
          FROM jsonb_array_elements(coalesce(NEW.passengers, '[]'::jsonb)) p
          WHERE (p->>'seatNo')::int = s.seat_no
          LIMIT 1
        ),
        NEW.passenger_name
      ),
      (
        SELECT nullif(trim(p->>'phone'), '')
        FROM jsonb_array_elements(coalesce(NEW.passengers, '[]'::jsonb)) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      CASE WHEN NEW.status = 'boarded' THEN now() END
    FROM public.booking_seats s
    WHERE s.booking_id = NEW.id
    ON CONFLICT (booking_id, seat_no) DO NOTHING;
  END IF;

  IF NEW.status = 'boarded' THEN
    UPDATE public.passenger_tickets
    SET used_at = coalesce(used_at, now()),
        used_by = coalesce(used_by, auth.uid())
    WHERE booking_id = NEW.id;
  END IF;

  RETURN NEW;
END $$;

-- Hold expiry sweeper function called by backend scheduler
CREATE OR REPLACE FUNCTION public.expire_unpaid_booking_holds()
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    RETURNING id, trip_id
  ),
  logged AS (
    INSERT INTO public.booking_activity (booking_id, kind, message)
    SELECT id, 'hold_expired', 'Reservation hold expired after 15 minutes without payment confirmation.'
    FROM expired
  )
  SELECT coalesce(array_agg(DISTINCT trip_id), '{}') INTO affected_trips FROM expired;

  RETURN affected_trips;
END $$;

REVOKE EXECUTE ON FUNCTION public.expire_unpaid_booking_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_unpaid_booking_holds() TO service_role;

-- Update verify_passenger_ticket() to enforce can_verify_trip (owner/dispatcher/conductor, or driver if no conductors exist)
CREATE OR REPLACE FUNCTION public.verify_passenger_ticket(_token text, _trip uuid, _board boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pt public.passenger_tickets;
  b public.bus_bookings;
  t public.trips;
  d_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_verify_trip(_trip) THEN
    RAISE EXCEPTION 'Not authorized to verify this trip';
  END IF;
  IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('result', 'invalid');
  END IF;

  SELECT * INTO pt FROM public.passenger_tickets WHERE verification_token = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'invalid'); END IF;
  IF pt.trip_id <> _trip THEN RETURN jsonb_build_object('result', 'wrong_trip'); END IF;

  SELECT * INTO t FROM public.trips WHERE id = _trip FOR SHARE;
  SELECT * INTO b FROM public.bus_bookings WHERE id = pt.booking_id FOR UPDATE;
  SELECT * INTO pt FROM public.passenger_tickets WHERE id = pt.id FOR UPDATE;

  IF b.status = 'cancelled' OR t.status = 'cancelled' THEN RETURN jsonb_build_object('result', 'cancelled'); END IF;
  IF b.payment_status <> 'paid' THEN RETURN jsonb_build_object('result', 'unpaid'); END IF;
  IF pt.used_at IS NOT NULL THEN RETURN jsonb_build_object('result', 'already_used', 'used_at', pt.used_at); END IF;
  IF now() > t.eta_at + interval '12 hours' THEN RETURN jsonb_build_object('result', 'expired'); END IF;

  IF _board THEN
    UPDATE public.passenger_tickets SET used_at = now(), used_by = auth.uid() WHERE id = pt.id AND used_at IS NULL;
    IF NOT exists (SELECT 1 FROM public.passenger_tickets WHERE booking_id = b.id AND used_at IS NULL) THEN
      UPDATE public.bus_bookings SET status = 'boarded' WHERE id = b.id;
    END IF;
  END IF;

  SELECT name INTO d_name FROM public.trip_stops WHERE id = b.dropoff_stop_id;

  RETURN jsonb_build_object(
    'result', CASE WHEN _board THEN 'boarded' ELSE 'valid' END,
    'passenger', pt.passenger_name,
    'seat', pt.seat_no,
    'seat_code', coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)),
    'reference', b.ticket_code,
    'payment_method', b.payment_method,
    'origin', t.origin,
    'destination', coalesce(d_name, t.destination),
    'depart_at', t.depart_at
  );
END $$;

-- 5. Driver telemetry & trip start/end RPCs + Ratings + Dispatch Communications
CREATE OR REPLACE FUNCTION public.update_trip_telemetry(
  _trip uuid,
  _latitude double precision,
  _longitude double precision,
  _heading double precision DEFAULT NULL,
  _speed_kmh double precision DEFAULT NULL,
  _altitude_m double precision DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_trip_member(_trip) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _latitude IS NULL OR _longitude IS NULL OR NOT (_latitude BETWEEN -90 AND 90) OR NOT (_longitude BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'Invalid GPS coordinates';
  END IF;

  UPDATE public.trips
  SET gps_latitude = _latitude,
      gps_longitude = _longitude,
      gps_updated_at = now(),
      telemetry_heading = _heading,
      telemetry_speed_kmh = _speed_kmh,
      telemetry_altitude_m = _altitude_m
  WHERE id = _trip;
END $$;

REVOKE EXECUTE ON FUNCTION public.update_trip_telemetry(uuid, double precision, double precision, double precision, double precision, double precision) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.update_trip_telemetry(uuid, double precision, double precision, double precision, double precision, double precision) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_trip_active_state(_trip uuid, _action text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_trip_member(_trip) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _action = 'start' THEN
    UPDATE public.trips
    SET active_started_at = coalesce(active_started_at, now()),
        live_status = CASE WHEN live_status IN ('on_time', 'boarding') THEN 'departed' ELSE live_status END
    WHERE id = _trip;
  ELSIF _action = 'end' THEN
    UPDATE public.trips
    SET active_ended_at = now(),
        live_status = 'arrived'
    WHERE id = _trip;
  ELSE
    RAISE EXCEPTION 'Invalid trip action';
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.set_trip_active_state(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_trip_active_state(uuid, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.trip_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.bus_bookings(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_ratings_operator_idx ON public.trip_ratings (operator_id);
GRANT SELECT, INSERT ON public.trip_ratings TO authenticated;
GRANT SELECT ON public.trip_ratings TO anon;
GRANT ALL ON public.trip_ratings TO service_role;
ALTER TABLE public.trip_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read ratings" ON public.trip_ratings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "travellers rate own bookings" ON public.trip_ratings
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND exists (
      SELECT 1 FROM public.bus_bookings b
      WHERE b.id = booking_id AND b.user_id = auth.uid() AND b.status <> 'cancelled'
    )
  );

CREATE TABLE IF NOT EXISTS public.dispatch_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL,
  sender_role text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dispatch_messages_trip_idx ON public.dispatch_messages (trip_id, created_at DESC);
GRANT SELECT, INSERT ON public.dispatch_messages TO authenticated;
GRANT ALL ON public.dispatch_messages TO service_role;
ALTER TABLE public.dispatch_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "operator staff read dispatch messages" ON public.dispatch_messages
  FOR SELECT TO authenticated
  USING (public.is_operator_member(operator_id));
CREATE POLICY "operator staff send dispatch messages" ON public.dispatch_messages
  FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND public.is_operator_member(operator_id));

-- Upgrade search_trips to account for seat_blocks and expose amenities, seat_config, and operator reliability metrics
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
  WITH matched_trips AS (
    SELECT
      t.id,
      t.operator_id,
      o.name AS operator_name,
      t.origin,
      t.destination,
      t.depart_at,
      t.eta_at,
      t.price,
      t.bus_name,
      t.bus_type,
      t.seat_layout,
      t.seat_config,
      t.amenities,
      t.seats_total
    FROM public.trips t
    JOIN public.operators o ON o.id = t.operator_id
    WHERE o.approved
      AND t.status = 'scheduled'
      AND t.depart_at > now()
      AND (coalesce(_from, '') = '' OR t.origin ILIKE '%' || _from || '%')
      AND (coalesce(_to, '') = '' OR t.destination ILIKE '%' || _to || '%')
      AND (_date IS NULL OR (t.depart_at AT TIME ZONE 'Africa/Lusaka')::date = _date)
    ORDER BY t.depart_at
    LIMIT 100
  ),
  occupied_counts AS (
    SELECT trip_id, count(DISTINCT seat_no)::int AS taken_count
    FROM (
      SELECT s.trip_id, s.seat_no FROM public.booking_seats s JOIN matched_trips mt ON mt.id = s.trip_id
      UNION ALL
      SELECT b.trip_id, b.seat_no FROM public.seat_blocks b JOIN matched_trips mt ON mt.id = b.trip_id
    ) occ
    GROUP BY trip_id
  ),
  stop_lists AS (
    SELECT
      ts.trip_id,
      coalesce(array_agg(ts.name ORDER BY ts.stop_time) FILTER (WHERE ts.kind = 'pickup'), '{}') AS pickups,
      coalesce(array_agg(ts.name ORDER BY ts.stop_time) FILTER (WHERE ts.kind = 'dropoff'), '{}') AS dropoffs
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
    op_r.avg_rating,
    coalesce(op_r.cnt, 0),
    op_p.on_time_pct,
    greatest(0, mt.seats_total - coalesce(oc.taken_count, 0)),
    mt.seats_total,
    coalesce(sl.pickups, '{}'),
    coalesce(sl.dropoffs, '{}')
  FROM matched_trips mt
  LEFT JOIN occupied_counts oc ON oc.trip_id = mt.id
  LEFT JOIN stop_lists sl ON sl.trip_id = mt.id
  LEFT JOIN op_ratings op_r ON op_r.operator_id = mt.operator_id
  LEFT JOIN op_punctuality op_p ON op_p.operator_id = mt.operator_id
  ORDER BY mt.depart_at
$$;

GRANT EXECUTE ON FUNCTION public.search_trips(text, text, date) TO anon, authenticated;
