-- Migration 0021:
-- 1) Weekly schedule activation & per-weekday crew/bus rotation (schedule_template_day_assignments)
-- 2) Software-only Fleet Management System (FMS) merged cleanly onto existing vehicles, operator_members & trips
-- 3) Immutable bus_status_audit_logs & maintenance_records

-- 1. Schedule templates activation flag (permanent routes remain draft until operator assigns weekday crew/bus & activates)
ALTER TABLE public.schedule_templates
  ADD COLUMN IF NOT EXISTS published boolean NOT NULL DEFAULT false;

-- Preserve behavior for any pre-existing active templates
UPDATE public.schedule_templates SET published = active WHERE published = false AND active = true;

-- 2. Per-weekday crew & bus rotation for permanent schedules (Mon=1 .. Sun=7)
CREATE TABLE IF NOT EXISTS public.schedule_template_day_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_template_id uuid NOT NULL REFERENCES public.schedule_templates(id) ON DELETE CASCADE,
  day_of_week int NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  active boolean NOT NULL DEFAULT true,
  driver_user_id uuid,
  conductor_user_id uuid,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  bus_name text,
  bus_type text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (schedule_template_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS st_day_assign_tpl_idx
  ON public.schedule_template_day_assignments (schedule_template_id, day_of_week);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedule_template_day_assignments TO authenticated;
GRANT ALL ON public.schedule_template_day_assignments TO service_role;
ALTER TABLE public.schedule_template_day_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owners dispatchers manage day assignments" ON public.schedule_template_day_assignments
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.schedule_templates st
      WHERE st.id = schedule_template_day_assignments.schedule_template_id
        AND (
          public.has_role(auth.uid(), 'admin')
          OR public.has_operator_role(st.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.schedule_templates st
      WHERE st.id = schedule_template_day_assignments.schedule_template_id
        AND (
          public.has_role(auth.uid(), 'admin')
          OR public.has_operator_role(st.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
        )
    )
  );

CREATE POLICY "service_role bypass day assignments" ON public.schedule_template_day_assignments
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 3. Extend public.vehicles (canonical bus master — no duplicate buses table)
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS make_model text,
  ADD COLUMN IF NOT EXISTS year_of_manufacture int CHECK (year_of_manufacture IS NULL OR year_of_manufacture BETWEEN 1970 AND 2100),
  ADD COLUMN IF NOT EXISTS fleet_status text NOT NULL DEFAULT 'AVAILABLE'
    CHECK (fleet_status IN ('AVAILABLE', 'ASSIGNED', 'AT_DEPARTURE_STATION', 'EN_ROUTE', 'ARRIVED', 'IN_MAINTENANCE')),
  ADD COLUMN IF NOT EXISTS current_odometer_km numeric(12,2) NOT NULL DEFAULT 0 CHECK (current_odometer_km >= 0),
  ADD COLUMN IF NOT EXISTS engine_hours numeric(10,2) NOT NULL DEFAULT 0 CHECK (engine_hours >= 0),
  ADD COLUMN IF NOT EXISTS service_interval_km numeric(10,2) NOT NULL DEFAULT 10000 CHECK (service_interval_km > 0),
  ADD COLUMN IF NOT EXISTS last_service_odometer_km numeric(12,2) NOT NULL DEFAULT 0 CHECK (last_service_odometer_km >= 0),
  ADD COLUMN IF NOT EXISTS current_terminal_id uuid REFERENCES public.terminals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS current_terminal_code text,
  ADD COLUMN IF NOT EXISTS insurance_expires_at date,
  ADD COLUMN IF NOT EXISTS fitness_expires_at date,
  ADD COLUMN IF NOT EXISTS vin_chassis text,
  ADD COLUMN IF NOT EXISTS notes text;

CREATE INDEX IF NOT EXISTS vehicles_fleet_status_idx
  ON public.vehicles (operator_id, fleet_status);

-- 4. Extend public.trips with FMS execution lifecycle & odometer audit fields (no duplicate trip_assignments table)
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS fms_status text NOT NULL DEFAULT 'ASSIGNED'
    CHECK (fms_status IN ('UNASSIGNED', 'ASSIGNED', 'AT_DEPARTURE_STATION', 'EN_ROUTE', 'ARRIVED', 'CANCELLED')),
  ADD COLUMN IF NOT EXISTS station_arrived_at timestamptz,
  ADD COLUMN IF NOT EXISTS start_odometer_km numeric(12,2),
  ADD COLUMN IF NOT EXISTS end_odometer_km numeric(12,2),
  ADD COLUMN IF NOT EXISTS actual_distance_km numeric(10,2),
  ADD COLUMN IF NOT EXISTS odometer_variance_flagged boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS odometer_variance_pct numeric(6,2),
  ADD COLUMN IF NOT EXISTS origin_terminal_id uuid REFERENCES public.terminals(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS trips_fms_status_idx
  ON public.trips (operator_id, fms_status, depart_at);

-- 5. Immutable Bus & Trip Status Audit Log (idempotent offline/concurrent queue support)
CREATE TABLE IF NOT EXISTS public.bus_status_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  from_status text NOT NULL,
  to_status text NOT NULL,
  odometer_km numeric(12,2),
  idempotency_key text UNIQUE,
  device_timestamp timestamptz,
  server_received_at timestamptz NOT NULL DEFAULT now(),
  tap_latitude double precision,
  tap_longitude double precision,
  is_override boolean NOT NULL DEFAULT false,
  reason_code text,
  notes text,
  actor_user_id uuid NOT NULL,
  actor_role text NOT NULL
);

CREATE INDEX IF NOT EXISTS bus_status_audit_bus_time_idx
  ON public.bus_status_audit_logs (vehicle_id, server_received_at DESC);

CREATE INDEX IF NOT EXISTS bus_status_audit_trip_time_idx
  ON public.bus_status_audit_logs (trip_id, server_received_at DESC);

GRANT SELECT ON public.bus_status_audit_logs TO authenticated;
GRANT INSERT ON public.bus_status_audit_logs TO authenticated;
GRANT ALL ON public.bus_status_audit_logs TO service_role;
ALTER TABLE public.bus_status_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "operator staff read fms audit logs" ON public.bus_status_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.is_operator_member(operator_id)
  );

CREATE POLICY "operator staff append fms audit logs" ON public.bus_status_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    actor_user_id = auth.uid()
    AND (
      public.has_role(auth.uid(), 'admin')
      OR public.is_operator_member(operator_id)
    )
  );

CREATE POLICY "service_role bypass fms audit logs" ON public.bus_status_audit_logs
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Block mutations/deletions on immutable audit log
CREATE OR REPLACE FUNCTION public.guard_immutable_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'bus_status_audit_logs is append-only and cannot be updated or deleted';
END $$;

DROP TRIGGER IF EXISTS guard_immutable_audit_log_trig ON public.bus_status_audit_logs;
CREATE TRIGGER guard_immutable_audit_log_trig
  BEFORE UPDATE OR DELETE ON public.bus_status_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_immutable_audit_log();

-- 6. Maintenance & Breakdown Records (captures routine service, crew emergency breakdown alerts, cost & downtime)
CREATE TABLE IF NOT EXISTS public.maintenance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  record_kind text NOT NULL DEFAULT 'routine_service'
    CHECK (record_kind IN ('routine_service', 'breakdown', 'emergency_alert', 'inspection')),
  issue_category text NOT NULL,
  description text,
  cost_zmw numeric(12,2) NOT NULL DEFAULT 0 CHECK (cost_zmw >= 0),
  odometer_km numeric(12,2) CHECK (odometer_km IS NULL OR odometer_km >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved')),
  reported_by uuid NOT NULL,
  resolved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS maintenance_records_op_status_idx
  ON public.maintenance_records (operator_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS maintenance_records_vehicle_idx
  ON public.maintenance_records (vehicle_id, started_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.maintenance_records TO authenticated;
GRANT ALL ON public.maintenance_records TO service_role;
ALTER TABLE public.maintenance_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "operator staff read maintenance records" ON public.maintenance_records
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.is_operator_member(operator_id)
  );

CREATE POLICY "operator staff create maintenance records" ON public.maintenance_records
  FOR INSERT TO authenticated
  WITH CHECK (
    reported_by = auth.uid()
    AND (
      public.has_role(auth.uid(), 'admin')
      OR public.is_operator_member(operator_id)
    )
  );

CREATE POLICY "owners dispatchers resolve maintenance" ON public.maintenance_records
  FOR UPDATE TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  );

CREATE POLICY "service_role bypass maintenance records" ON public.maintenance_records
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 7. Upgrade ensure_recurring_trips_for_date(_target_date) to require st.published = true and pull per-weekday assignments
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
  day_assign record;
  _depart_at timestamptz;
  _eta_at timestamptz;
  _trip_id uuid;
  _stop jsonb;
  _rstop record;
  _fv_id uuid;
  _mode text;
  _seq int;
  _eff_driver uuid;
  _eff_cond uuid;
  _eff_vehicle uuid;
  _eff_bus_name text;
  _eff_bus_type text;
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
      AND st.published = true
      AND st.is_permanent = true
      AND o.approved = true
      AND iso_dow = ANY(st.days_of_week)
  LOOP
    SELECT * INTO day_assign
    FROM public.schedule_template_day_assignments
    WHERE schedule_template_id = tpl.id
      AND day_of_week = iso_dow
    LIMIT 1;

    -- Skip if weekday assignment explicitly paused
    IF FOUND AND day_assign.active = false THEN
      CONTINUE;
    END IF;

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

    _eff_driver := coalesce(day_assign.driver_user_id, tpl.driver_user_id);
    IF _eff_driver IS NULL THEN
      -- Cannot expose recurring departure to passengers without a scheduled driver
      CONTINUE;
    END IF;

    _eff_cond := coalesce(day_assign.conductor_user_id, tpl.conductor_user_id);
    _eff_vehicle := coalesce(day_assign.vehicle_id, tpl.vehicle_id);
    _eff_bus_name := coalesce(nullif(trim(day_assign.bus_name), ''), tpl.bus_name);
    _eff_bus_type := coalesce(nullif(trim(day_assign.bus_type), ''), tpl.bus_type);

    -- Skip auto-materializing if selected vehicle is currently locked in maintenance
    IF _eff_vehicle IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.vehicles v WHERE v.id = _eff_vehicle AND v.fleet_status = 'IN_MAINTENANCE'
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
      amenities, driver_user_id, conductor_user_id, distance_km, status, fms_status
    )
    VALUES (
      tpl.operator_id,
      tpl.id,
      tpl.route_id,
      _eff_vehicle,
      _fv_id,
      coalesce(_mode, 'direct_express'),
      tpl.origin,
      tpl.destination,
      _depart_at,
      _eta_at,
      tpl.price,
      tpl.seats_total,
      _eff_bus_type,
      _eff_bus_name,
      tpl.seat_layout,
      tpl.seat_config,
      tpl.amenities,
      _eff_driver,
      _eff_cond,
      tpl.distance_km,
      'scheduled',
      'ASSIGNED'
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