-- Migration 0017:
-- 1) Link trips & schedule_templates to routes, vehicles, fare versions, and service_mode
-- 2) Extend trip_stops with ordered stop_sequence, pickup/dropoff flags, actual times, and status
-- 3) Safely backfill existing trips/trip_stops & upgrade recurring template materialization

ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS route_id uuid REFERENCES public.routes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fare_version_id uuid REFERENCES public.route_fare_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS service_mode text NOT NULL DEFAULT 'direct_express'
    CHECK (service_mode IN ('enroute_segmented', 'direct_express')),
  ADD COLUMN IF NOT EXISTS current_stop_sequence int NOT NULL DEFAULT 1 CHECK (current_stop_sequence >= 1);

CREATE INDEX IF NOT EXISTS trips_route_idx ON public.trips (route_id) WHERE route_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trips_vehicle_idx ON public.trips (vehicle_id) WHERE vehicle_id IS NOT NULL;

ALTER TABLE public.schedule_templates
  ADD COLUMN IF NOT EXISTS route_id uuid REFERENCES public.routes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fare_version_id uuid REFERENCES public.route_fare_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS service_mode text NOT NULL DEFAULT 'direct_express'
    CHECK (service_mode IN ('enroute_segmented', 'direct_express'));

ALTER TABLE public.trip_stops
  ADD COLUMN IF NOT EXISTS route_stop_id uuid REFERENCES public.route_stops(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS terminal_id uuid REFERENCES public.terminals(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS stop_sequence int CHECK (stop_sequence IS NULL OR stop_sequence >= 1),
  ADD COLUMN IF NOT EXISTS allow_pickup boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_dropoff boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS scheduled_arrival_at timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_departure_at timestamptz,
  ADD COLUMN IF NOT EXISTS actual_arrival_at timestamptz,
  ADD COLUMN IF NOT EXISTS actual_departure_at timestamptz,
  ADD COLUMN IF NOT EXISTS stop_status text NOT NULL DEFAULT 'pending'
    CHECK (stop_status IN ('pending', 'arrived', 'departed', 'skipped'));

-- Backfill stop_sequence deterministically on any existing trip_stops rows
WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY trip_id
      ORDER BY coalesce(stop_time, '9999-12-31'::timestamptz),
               CASE WHEN kind = 'pickup' THEN 0 ELSE 1 END,
               id
    )::int AS seq
  FROM public.trip_stops
  WHERE stop_sequence IS NULL
)
UPDATE public.trip_stops ts
SET stop_sequence = r.seq,
    allow_pickup = (ts.kind = 'pickup'),
    allow_dropoff = (ts.kind = 'dropoff'),
    scheduled_arrival_at = coalesce(ts.scheduled_arrival_at, ts.stop_time),
    scheduled_departure_at = coalesce(ts.scheduled_departure_at, ts.stop_time)
FROM ranked r
WHERE ts.id = r.id;

-- Ensure any existing legacy trip without stops gets explicit origin (seq 1) and destination (seq 2)
INSERT INTO public.trip_stops (
  trip_id, kind, name, stop_time, stop_sequence,
  allow_pickup, allow_dropoff, scheduled_arrival_at, scheduled_departure_at
)
SELECT
  t.id, 'pickup', t.origin, t.depart_at, 1,
  true, false, t.depart_at, t.depart_at
FROM public.trips t
WHERE NOT EXISTS (SELECT 1 FROM public.trip_stops ts WHERE ts.trip_id = t.id);

INSERT INTO public.trip_stops (
  trip_id, kind, name, stop_time, stop_sequence,
  allow_pickup, allow_dropoff, scheduled_arrival_at, scheduled_departure_at
)
SELECT
  t.id, 'dropoff', t.destination, t.eta_at, 2,
  false, true, t.eta_at, t.eta_at
FROM public.trips t
WHERE NOT EXISTS (SELECT 1 FROM public.trip_stops ts WHERE ts.trip_id = t.id AND ts.stop_sequence = 2)
  AND (SELECT count(*) FROM public.trip_stops ts WHERE ts.trip_id = t.id) = 1;

CREATE UNIQUE INDEX IF NOT EXISTS trip_stops_trip_seq_uidx
  ON public.trip_stops (trip_id, stop_sequence)
  WHERE stop_sequence IS NOT NULL;

CREATE INDEX IF NOT EXISTS trip_stops_seq_lookup_idx
  ON public.trip_stops (trip_id, stop_sequence, allow_pickup, allow_dropoff);

-- Upgrade recurring schedule generator to propagate route_id, vehicle_id, fare_version_id, service_mode, and ordered stops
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
  _rstop record;
  _fv_id uuid;
  _mode text;
  _seq int;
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

    _fv_id := tpl.fare_version_id;
    _mode := coalesce(tpl.service_mode, 'direct_express');
    IF tpl.route_id IS NOT NULL THEN
      SELECT service_mode INTO _mode FROM public.routes WHERE id = tpl.route_id;
      IF _fv_id IS NULL THEN
        SELECT id INTO _fv_id
        FROM public.route_fare_versions
        WHERE route_id = tpl.route_id AND status = 'published' AND effective_from <= _depart_at
        ORDER BY effective_from DESC, version_number DESC
        LIMIT 1;
      END IF;
    END IF;

    INSERT INTO public.trips (
      operator_id, schedule_template_id, route_id, vehicle_id, fare_version_id, service_mode,
      origin, destination, depart_at, eta_at,
      price, seats_total, bus_type, bus_name, seat_layout, seat_config,
      amenities, driver_user_id, conductor_user_id, distance_km
    )
    VALUES (
      tpl.operator_id,
      tpl.id,
      tpl.route_id,
      tpl.vehicle_id,
      _fv_id,
      coalesce(_mode, 'direct_express'),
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

    IF tpl.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.route_stops WHERE route_id = tpl.route_id) THEN
      FOR _rstop IN
        SELECT * FROM public.route_stops WHERE route_id = tpl.route_id ORDER BY stop_sequence ASC
      LOOP
        INSERT INTO public.trip_stops (
          trip_id, route_stop_id, terminal_id, stop_sequence,
          kind, name, stop_time, allow_pickup, allow_dropoff,
          scheduled_arrival_at, scheduled_departure_at
        )
        VALUES (
          _trip_id,
          _rstop.id,
          _rstop.terminal_id,
          _rstop.stop_sequence,
          CASE WHEN _rstop.is_destination OR NOT _rstop.allow_pickup THEN 'dropoff' ELSE 'pickup' END,
          _rstop.stop_name,
          _depart_at + make_interval(mins => _rstop.departure_offset_minutes),
          _rstop.allow_pickup,
          _rstop.allow_dropoff,
          _depart_at + make_interval(mins => _rstop.arrival_offset_minutes),
          _depart_at + make_interval(mins => _rstop.departure_offset_minutes)
        );
      END LOOP;
    ELSIF jsonb_typeof(tpl.stops) = 'array' AND jsonb_array_length(tpl.stops) > 0 THEN
      _seq := 0;
      FOR _stop IN SELECT * FROM jsonb_array_elements(tpl.stops) LOOP
        _seq := _seq + 1;
        INSERT INTO public.trip_stops (
          trip_id, stop_sequence, kind, name, stop_time,
          allow_pickup, allow_dropoff, scheduled_arrival_at, scheduled_departure_at
        )
        VALUES (
          _trip_id,
          coalesce((_stop->>'stopSequence')::int, _seq),
          coalesce(_stop->>'kind', 'pickup'),
          coalesce(_stop->>'name', 'Main terminal'),
          _depart_at + make_interval(mins => coalesce((_stop->>'offsetMinutes')::int, 0)),
          coalesce((_stop->>'allowPickup')::boolean, coalesce(_stop->>'kind', 'pickup') = 'pickup'),
          coalesce((_stop->>'allowDropoff')::boolean, coalesce(_stop->>'kind', 'pickup') = 'dropoff'),
          _depart_at + make_interval(mins => coalesce((_stop->>'offsetMinutes')::int, 0)),
          _depart_at + make_interval(mins => coalesce((_stop->>'offsetMinutes')::int, 0))
        );
      END LOOP;
    ELSE
      INSERT INTO public.trip_stops (
        trip_id, stop_sequence, kind, name, stop_time, allow_pickup, allow_dropoff,
        scheduled_arrival_at, scheduled_departure_at
      )
      VALUES
        (_trip_id, 1, 'pickup', tpl.origin, _depart_at, true, false, _depart_at, _depart_at),
        (_trip_id, 2, 'dropoff', tpl.destination, _eta_at, false, true, _eta_at, _eta_at);
    END IF;

    _created := _created + 1;
  END LOOP;

  RETURN _created;
END $$;

GRANT EXECUTE ON FUNCTION public.ensure_recurring_trips_for_date(date) TO anon, authenticated, service_role;
