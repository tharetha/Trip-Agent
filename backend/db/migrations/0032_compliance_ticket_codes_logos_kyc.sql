-- Migration 0032:
-- 1) Individual ticket codes & per-seat prices on public.passenger_tickets
-- 2) Operator KYC expiry, frozen_reason, and doc replacement tracking
-- 3) Bus compliance issue/expiry dates (Insurance, Road Tax, Fitness) on public.vehicles
-- 4) Operator logo_data_url & approved flag in search_trips() and get_public_trip_detail()
-- 5) Automated 30-day compliance expiry reminder + operator re-KYC auto-freeze function

-- 1. Individual ticket codes & per-seat prices
ALTER TABLE public.passenger_tickets
  ADD COLUMN IF NOT EXISTS ticket_code text,
  ADD COLUMN IF NOT EXISTS unit_price numeric(10,2);

CREATE UNIQUE INDEX IF NOT EXISTS passenger_tickets_ticket_code_uidx
  ON public.passenger_tickets (ticket_code)
  WHERE ticket_code IS NOT NULL;

UPDATE public.passenger_tickets pt
SET ticket_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE pt.ticket_code IS NULL;

UPDATE public.passenger_tickets pt
SET unit_price = round(b.total / greatest(b.seats, 1), 2)
FROM public.bus_bookings b
WHERE b.id = pt.booking_id
  AND pt.unit_price IS NULL;

CREATE OR REPLACE FUNCTION public.generate_seat_ticket_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
  v_exists boolean;
BEGIN
  LOOP
    v_code := 'T' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 7));
    SELECT exists(SELECT 1 FROM public.passenger_tickets WHERE ticket_code = v_code) INTO v_exists;
    EXIT WHEN NOT v_exists;
  END LOOP;
  RETURN v_code;
END $$;

CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_passengers jsonb;
  v_trip record;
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

    SELECT id, fare_version_id, seat_config, price
    INTO v_trip
    FROM public.trips
    WHERE id = NEW.trip_id
    LIMIT 1;

    INSERT INTO public.passenger_tickets(
      booking_id, trip_id, seat_no, seat_code, ticket_code, unit_price,
      passenger_name, passenger_phone,
      gender, age_range, has_infant, health_notes,
      pickup_stop_sequence, dropoff_stop_sequence, used_at, boarded_at, boarding_status
    )
    SELECT
      NEW.id,
      NEW.trip_id,
      s.seat_no,
      s.seat_code,
      public.generate_seat_ticket_code(),
      coalesce(
        round(
          public.calculate_segment_fare_ngwee(
            v_trip.fare_version_id,
            coalesce(NEW.pickup_stop_sequence, 1),
            coalesce(NEW.dropoff_stop_sequence, 2),
            s.seat_no,
            v_trip.seat_config,
            v_trip.price
          ) / 100.0,
          2
        ),
        round(NEW.total / greatest(NEW.seats, 1), 2)
      ),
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
    ON CONFLICT (booking_id, seat_no) DO UPDATE
    SET
      ticket_code = coalesce(public.passenger_tickets.ticket_code, EXCLUDED.ticket_code),
      unit_price = coalesce(public.passenger_tickets.unit_price, EXCLUDED.unit_price);
  END IF;

  RETURN NEW;
END $function$;

-- 2. Operator KYC freeze & document expiry
ALTER TABLE public.operators
  ADD COLUMN IF NOT EXISTS frozen_reason text;

UPDATE public.operators
SET frozen_reason = 'pending_verification'
WHERE approved = false AND frozen_reason IS NULL;

ALTER TABLE public.operator_documents
  ADD COLUMN IF NOT EXISTS expires_at date,
  ADD COLUMN IF NOT EXISTS replaces_doc_id uuid;

ALTER TABLE public.operator_documents
  DROP CONSTRAINT IF EXISTS operator_documents_status_check;

ALTER TABLE public.operator_documents
  ADD CONSTRAINT operator_documents_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'expired'));

CREATE INDEX IF NOT EXISTS operator_documents_expiry_idx
  ON public.operator_documents (status, expires_at)
  WHERE expires_at IS NOT NULL;

-- 3. Vehicle compliance issue & expiry dates (Insurance, Road Tax, Fitness)
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS insurance_issued_at date,
  ADD COLUMN IF NOT EXISTS road_tax_issued_at date,
  ADD COLUMN IF NOT EXISTS road_tax_expires_at date,
  ADD COLUMN IF NOT EXISTS fitness_issued_at date;

-- 4. Operator logo & verified status in search_trips() and get_public_trip_detail()
DROP FUNCTION IF EXISTS public.search_trips(text, text, date);
CREATE FUNCTION public.search_trips(_from text, _to text, _date date)
RETURNS TABLE (
  id uuid,
  operator_name text,
  operator_logo_url text,
  operator_approved boolean,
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
      o.logo_data_url AS operator_logo_url,
      o.approved AS operator_approved,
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
        seg.pickup_seq IS NOT NULL
        OR (coalesce(_from, '') = '' AND coalesce(_to, '') = '')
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
    mt.operator_logo_url,
    mt.operator_approved,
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
    jsonb_build_object(
      'name', o.name,
      'phone', o.phone,
      'logo_data_url', o.logo_data_url,
      'approved', o.approved
    ) AS operators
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

-- 5. Automated 30-day compliance expiry reminder + operator re-KYC auto-freeze sweep
CREATE OR REPLACE FUNCTION public.run_compliance_expiry_sweep()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_veh_alerts int := 0;
  v_doc_alerts int := 0;
  v_frozen_ops int := 0;
  rec record;
  v_owner_id uuid;
  v_days_left int;
  v_doc_type text;
  v_exp date;
BEGIN
  -- Vehicle Insurance, Road Tax, and Fitness checks (30-day window)
  FOR rec IN
    SELECT id, operator_id, registration_no, insurance_expires_at, road_tax_expires_at, fitness_expires_at
    FROM public.vehicles
    WHERE active = true
      AND (
        (insurance_expires_at IS NOT NULL AND insurance_expires_at <= current_date + 30)
        OR (road_tax_expires_at IS NOT NULL AND road_tax_expires_at <= current_date + 30)
        OR (fitness_expires_at IS NOT NULL AND fitness_expires_at <= current_date + 30)
      )
  LOOP
    SELECT user_id INTO v_owner_id
    FROM public.operator_members
    WHERE operator_id = rec.operator_id AND role = 'owner'
    ORDER BY created_at ASC LIMIT 1;

    IF v_owner_id IS NULL THEN CONTINUE; END IF;

    FOR v_doc_type, v_exp IN
      SELECT * FROM (VALUES
        ('Insurance', rec.insurance_expires_at),
        ('Road Tax', rec.road_tax_expires_at),
        ('Fitness', rec.fitness_expires_at)
      ) AS t(doc_type, exp_date)
      WHERE exp_date IS NOT NULL AND exp_date <= current_date + 30
    LOOP
      v_days_left := (v_exp - current_date);
      IF NOT EXISTS (
        SELECT 1 FROM public.user_notifications n
        WHERE n.user_id = v_owner_id
          AND n.kind = 'vehicle_compliance'
          AND n.meta->>'vehicleId' = rec.id::text
          AND n.meta->>'docType' = v_doc_type
          AND n.meta->>'expiryDate' = v_exp::text
          AND n.created_at > now() - interval '7 days'
      ) THEN
        INSERT INTO public.user_notifications (user_id, kind, title, body, meta)
        VALUES (
          v_owner_id,
          'vehicle_compliance',
          CASE
            WHEN v_days_left < 0 THEN format('%s expired on bus %s', v_doc_type, rec.registration_no)
            ELSE format('%s expiring in %s day(s) — %s', v_doc_type, v_days_left, rec.registration_no)
          END,
          CASE
            WHEN v_days_left < 0 THEN format('The %s document for bus %s expired on %s. Update the vehicle compliance dates immediately.', v_doc_type, rec.registration_no, v_exp)
            ELSE format('The %s document for bus %s expires on %s (%s days remaining). Please renew and update it in Fleet Management.', v_doc_type, rec.registration_no, v_exp, v_days_left)
          END,
          jsonb_build_object('vehicleId', rec.id::text, 'plate', rec.registration_no, 'docType', v_doc_type, 'expiryDate', v_exp::text, 'daysLeft', v_days_left)
        );
        v_veh_alerts := v_veh_alerts + 1;
      END IF;
    END LOOP;
  END LOOP;

  -- Operator KYC documents expiring within 30 days or already expired (auto-freeze for re-KYC)
  FOR rec IN
    SELECT d.id, d.operator_id, d.doc_label, d.expires_at, d.status, o.name AS operator_name, o.approved
    FROM public.operator_documents d
    JOIN public.operators o ON o.id = d.operator_id
    WHERE d.expires_at IS NOT NULL
      AND d.expires_at <= current_date + 30
      AND d.status IN ('approved', 'expired')
  LOOP
    SELECT user_id INTO v_owner_id
    FROM public.operator_members
    WHERE operator_id = rec.operator_id AND role = 'owner'
    ORDER BY created_at ASC LIMIT 1;

    v_days_left := (rec.expires_at - current_date);

    IF v_days_left < 0 THEN
      -- Document expired -> mark expired and automatically freeze operator for re-KYC
      UPDATE public.operator_documents SET status = 'expired' WHERE id = rec.id AND status = 'approved';
      IF rec.approved THEN
        UPDATE public.operators SET approved = false, frozen_reason = 'kyc_expired' WHERE id = rec.operator_id;
        v_frozen_ops := v_frozen_ops + 1;
      END IF;
    END IF;

    IF v_owner_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.user_notifications n
      WHERE n.user_id = v_owner_id
        AND n.kind = 'operator_kyc'
        AND n.meta->>'docId' = rec.id::text
        AND n.meta->>'expiryDate' = rec.expires_at::text
        AND n.created_at > now() - interval '7 days'
    ) THEN
      INSERT INTO public.user_notifications (user_id, kind, title, body, meta)
      VALUES (
        v_owner_id,
        'operator_kyc',
        CASE
          WHEN v_days_left < 0 THEN format('Account frozen — re-KYC required (%s)', rec.doc_label)
          ELSE format('Operator document expiring in %s day(s): %s', v_days_left, rec.doc_label)
        END,
        CASE
          WHEN v_days_left < 0 THEN format('Your document "%s" expired on %s. Your operator account has been frozen until you re-upload a renewed PDF for Admin re-KYC verification.', rec.doc_label, rec.expires_at)
          ELSE format('Your document "%s" expires on %s (%s days remaining). Please prepare and re-upload a renewed PDF before expiry to avoid account freeze.', rec.doc_label, rec.expires_at, v_days_left)
        END,
        jsonb_build_object('docId', rec.id::text, 'docLabel', rec.doc_label, 'expiryDate', rec.expires_at::text, 'daysLeft', v_days_left)
      );
      v_doc_alerts := v_doc_alerts + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('vehicleAlerts', v_veh_alerts, 'docAlerts', v_doc_alerts, 'frozenOperators', v_frozen_ops);
END $$;

GRANT EXECUTE ON FUNCTION public.run_compliance_expiry_sweep() TO service_role;
