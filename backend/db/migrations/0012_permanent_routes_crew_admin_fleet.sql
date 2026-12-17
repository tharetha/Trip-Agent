-- Migration 0012:
-- 1) Permanent / fixed weekly recurring routes synced automatically for future date searches
-- 2) Mandatory driver / optional conductor attribution + bus mileage (distance_km)
-- 3) Admin discrepancies tracker & promotional campaign codes

ALTER TABLE public.schedule_templates
  ADD COLUMN IF NOT EXISTS driver_user_id uuid,
  ADD COLUMN IF NOT EXISTS conductor_user_id uuid,
  ADD COLUMN IF NOT EXISTS distance_km numeric(8,2),
  ADD COLUMN IF NOT EXISTS is_permanent boolean NOT NULL DEFAULT true;

ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS schedule_template_id uuid REFERENCES public.schedule_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS distance_km numeric(8,2);

CREATE UNIQUE INDEX IF NOT EXISTS trips_template_depart_uidx
  ON public.trips (schedule_template_id, depart_at)
  WHERE schedule_template_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS trips_driver_idx
  ON public.trips (driver_user_id)
  WHERE driver_user_id IS NOT NULL;

-- Idempotent helper that materializes approved permanent recurring schedules on any searched date (up to 365 days ahead)
CREATE OR REPLACE FUNCTION public.ensure_recurring_trips_for_date(_target_date date)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  today_zm date := (now() AT TIME ZONE 'Africa/Lusaka')::date;
  iso_dow int := EXTRACT(ISODOW FROM _target_date)::int;
  tpl record;
  _depart_at timestamptz;
  _eta_at timestamptz;
  _trip_id uuid;
  _stop jsonb;
  _created int := 0;
BEGIN
  IF _target_date IS NULL OR _target_date < today_zm OR _target_date > today_zm + 365 THEN
    RETURN 0;
  END IF;

  FOR tpl IN
    SELECT st.*
    FROM public.schedule_templates st
    JOIN public.operators o ON o.id = st.operator_id
    WHERE st.active = true
      AND st.is_permanent = true
      AND o.approved = true
      AND iso_dow = ANY(st.days_of_week)
  LOOP
    _depart_at := (_target_date::text || ' ' || tpl.depart_time_local || ':00 Africa/Lusaka')::timestamptz;
    IF _depart_at <= now() THEN
      CONTINUE;
    END IF;
    _eta_at := _depart_at + make_interval(mins => tpl.duration_minutes);

    IF EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.operator_id = tpl.operator_id
        AND lower(t.origin) = lower(tpl.origin)
        AND lower(t.destination) = lower(tpl.destination)
        AND t.depart_at = _depart_at
    ) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.trips (
      operator_id, schedule_template_id, origin, destination, depart_at, eta_at,
      price, seats_total, bus_type, bus_name, seat_layout, seat_config,
      amenities, driver_user_id, conductor_user_id, distance_km
    )
    VALUES (
      tpl.operator_id,
      tpl.id,
      tpl.origin,
      tpl.destination,
      _depart_at,
      _eta_at,
      tpl.price,
      tpl.seats_total,
      tpl.bus_type,
      tpl.bus_name,
      tpl.seat_layout,
      tpl.seat_config,
      tpl.amenities,
      tpl.driver_user_id,
      tpl.conductor_user_id,
      tpl.distance_km
    )
    ON CONFLICT (schedule_template_id, depart_at) WHERE schedule_template_id IS NOT NULL DO NOTHING
    RETURNING id INTO _trip_id;

    IF _trip_id IS NULL THEN
      CONTINUE;
    END IF;

    IF jsonb_typeof(tpl.stops) = 'array' THEN
      FOR _stop IN SELECT * FROM jsonb_array_elements(tpl.stops) LOOP
        INSERT INTO public.trip_stops (trip_id, kind, name, stop_time)
        VALUES (
          _trip_id,
          coalesce(_stop->>'kind', 'pickup'),
          coalesce(_stop->>'name', 'Main terminal'),
          _depart_at + make_interval(mins => coalesce((_stop->>'offsetMinutes')::int, 0))
        );
      END LOOP;
    END IF;

    _created := _created + 1;
  END LOOP;

  RETURN _created;
END $$;

GRANT EXECUTE ON FUNCTION public.ensure_recurring_trips_for_date(date) TO anon, authenticated, service_role;

-- Upgrade search_trips to also return driver_name, conductor_name, distance_km, and is_permanent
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
      nullif(trim(dp.full_name), '') AS driver_name,
      nullif(trim(cp.full_name), '') AS conductor_name,
      t.distance_km,
      (t.schedule_template_id IS NOT NULL) AS is_permanent,
      t.seats_total
    FROM public.trips t
    JOIN public.operators o ON o.id = t.operator_id
    LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
    LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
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
    mt.driver_name,
    mt.conductor_name,
    mt.distance_km,
    mt.is_permanent,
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

-- Admin discrepancy cases & promo campaigns
CREATE TABLE IF NOT EXISTS public.discrepancies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('user', 'operator', 'payment', 'telemetry', 'system')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high')),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  operator_id uuid REFERENCES public.operators(id) ON DELETE SET NULL,
  trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES public.bus_bookings(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved')),
  resolution_notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS discrepancies_status_idx ON public.discrepancies (status, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discrepancies TO authenticated;
GRANT ALL ON public.discrepancies TO service_role;
ALTER TABLE public.discrepancies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin all discrepancies" ON public.discrepancies;
CREATE POLICY "admin all discrepancies" ON public.discrepancies
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "service_role all discrepancies" ON public.discrepancies;
CREATE POLICY "service_role all discrepancies" ON public.discrepancies
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  description text NOT NULL DEFAULT '',
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value numeric(10,2) NOT NULL CHECK (discount_value > 0),
  max_uses int,
  used_count int NOT NULL DEFAULT 0,
  valid_until timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS promo_codes_code_uidx ON public.promo_codes (upper(code));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promo_codes TO authenticated;
GRANT ALL ON public.promo_codes TO service_role;
ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin all promos" ON public.promo_codes;
CREATE POLICY "admin all promos" ON public.promo_codes
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "service_role all promos" ON public.promo_codes;
CREATE POLICY "service_role all promos" ON public.promo_codes
  FOR ALL TO service_role USING (true) WITH CHECK (true);
