-- Migration 0015:
-- 1) Enable btree_gist extension for segment interval exclusion constraints
-- 2) Introduce canonical terminals, routes (with service_mode), route_stops, vehicles, and vehicle_seats
-- 3) Strictly additive; enforces 2-stop rule on direct_express routes

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Canonical terminals / stops
CREATE TABLE IF NOT EXISTS public.terminals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid REFERENCES public.operators(id) ON DELETE CASCADE,
  city text NOT NULL,
  name text NOT NULL,
  code text,
  latitude double precision,
  longitude double precision,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS terminals_scope_city_name_uidx
  ON public.terminals (
    coalesce(operator_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(trim(city)),
    lower(trim(name))
  );

CREATE INDEX IF NOT EXISTS terminals_city_idx ON public.terminals (lower(city));

GRANT SELECT ON public.terminals TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.terminals TO authenticated;
GRANT ALL ON public.terminals TO service_role;
ALTER TABLE public.terminals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read active terminals" ON public.terminals
  FOR SELECT TO anon, authenticated
  USING (active = true OR operator_id IS NULL OR public.is_operator_member(operator_id));

CREATE POLICY "operator staff manage own terminals" ON public.terminals
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR (operator_id IS NOT NULL AND public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR (operator_id IS NOT NULL AND public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
  );

CREATE POLICY "service_role bypass terminals" ON public.terminals
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 2. Canonical routes with explicit operator service_mode ('enroute_segmented' vs 'direct_express')
CREATE TABLE IF NOT EXISTS public.routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  origin_terminal_id uuid REFERENCES public.terminals(id) ON DELETE RESTRICT,
  destination_terminal_id uuid REFERENCES public.terminals(id) ON DELETE RESTRICT,
  name text NOT NULL,
  origin text NOT NULL,
  destination text NOT NULL,
  service_mode text NOT NULL DEFAULT 'direct_express'
    CHECK (service_mode IN ('enroute_segmented', 'direct_express')),
  distance_km numeric(8,2),
  estimated_duration_minutes int CHECK (estimated_duration_minutes IS NULL OR estimated_duration_minutes > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS routes_operator_idx ON public.routes (operator_id, active);
CREATE INDEX IF NOT EXISTS routes_corridor_idx ON public.routes (lower(origin), lower(destination));

GRANT SELECT ON public.routes TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.routes TO authenticated;
GRANT ALL ON public.routes TO service_role;
ALTER TABLE public.routes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read approved active routes" ON public.routes
  FOR SELECT TO anon, authenticated
  USING (
    (active = true AND public.operator_approved(operator_id))
    OR public.is_operator_member(operator_id)
    OR public.has_role(auth.uid(), 'admin')
  );

CREATE POLICY "owners dispatchers manage routes" ON public.routes
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  );

CREATE POLICY "service_role bypass routes" ON public.routes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 3. Ordered route stops
CREATE TABLE IF NOT EXISTS public.route_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  terminal_id uuid REFERENCES public.terminals(id) ON DELETE RESTRICT,
  stop_sequence int NOT NULL CHECK (stop_sequence >= 1),
  stop_name text NOT NULL,
  arrival_offset_minutes int NOT NULL DEFAULT 0 CHECK (arrival_offset_minutes >= 0),
  departure_offset_minutes int NOT NULL DEFAULT 0 CHECK (departure_offset_minutes >= arrival_offset_minutes),
  allow_pickup boolean NOT NULL DEFAULT true,
  allow_dropoff boolean NOT NULL DEFAULT true,
  is_origin boolean NOT NULL DEFAULT false,
  is_destination boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (route_id, stop_sequence)
);

CREATE INDEX IF NOT EXISTS route_stops_route_idx ON public.route_stops (route_id, stop_sequence);

CREATE OR REPLACE FUNCTION public.guard_route_stops_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_route_id uuid := coalesce(NEW.route_id, OLD.route_id);
  v_mode text;
  v_count int;
  v_max_seq int;
BEGIN
  SELECT service_mode INTO v_mode FROM public.routes WHERE id = v_route_id;
  IF v_mode IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') AND v_mode = 'direct_express' THEN
    IF NEW.stop_sequence NOT IN (1, 2) THEN
      RAISE EXCEPTION 'Direct express routes allow only 2 stops (origin sequence 1 and destination sequence 2)';
    END IF;
    SELECT count(*)::int, coalesce(max(stop_sequence), 0)
    INTO v_count, v_max_seq
    FROM public.route_stops
    WHERE route_id = v_route_id;
    IF v_count > 2 OR v_max_seq > 2 THEN
      RAISE EXCEPTION 'Direct express routes cannot have intermediate stops';
    END IF;
  END IF;

  RETURN coalesce(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS guard_route_stops_integrity_trig ON public.route_stops;
CREATE TRIGGER guard_route_stops_integrity_trig
  AFTER INSERT OR UPDATE ON public.route_stops
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_route_stops_integrity();

GRANT SELECT ON public.route_stops TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.route_stops TO authenticated;
GRANT ALL ON public.route_stops TO service_role;
ALTER TABLE public.route_stops ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read route stops" ON public.route_stops
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_stops.route_id
        AND ((r.active AND public.operator_approved(r.operator_id))
             OR public.is_operator_member(r.operator_id)
             OR public.has_role(auth.uid(), 'admin'))
    )
  );

CREATE POLICY "owners dispatchers manage route stops" ON public.route_stops
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_stops.route_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_stops.route_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  );

CREATE POLICY "service_role bypass route stops" ON public.route_stops
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 4. Reusable fleet vehicles and normalized seat maps
CREATE TABLE IF NOT EXISTS public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  registration_no text NOT NULL,
  fleet_name text,
  bus_type text NOT NULL DEFAULT 'Standard',
  seats_total int NOT NULL CHECK (seats_total BETWEEN 1 AND 100),
  seat_layout text NOT NULL DEFAULT '2x2',
  seat_config jsonb NOT NULL DEFAULT '{"leftCols":2,"rightCols":2,"tiers":[]}'::jsonb,
  amenities text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS vehicles_op_reg_uidx
  ON public.vehicles (operator_id, upper(trim(registration_no)));

CREATE INDEX IF NOT EXISTS vehicles_operator_idx ON public.vehicles (operator_id, active);

CREATE TABLE IF NOT EXISTS public.vehicle_seats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  seat_no int NOT NULL CHECK (seat_no >= 1),
  seat_code text NOT NULL,
  row_label text NOT NULL,
  col_index int NOT NULL CHECK (col_index >= 1),
  tier_id text,
  tier_name text,
  is_accessible boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (vehicle_id, seat_no),
  UNIQUE (vehicle_id, seat_code)
);

CREATE INDEX IF NOT EXISTS vehicle_seats_vehicle_idx ON public.vehicle_seats (vehicle_id, seat_no);

CREATE OR REPLACE FUNCTION public.sync_vehicle_seats(_vehicle_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total int;
  v_cfg jsonb;
  v_left int;
  v_right int;
  v_cols int;
  v_no int;
  v_code text;
  v_row_label text;
  v_col_idx int;
  v_tier jsonb;
  v_tier_id text;
  v_tier_name text;
BEGIN
  SELECT seats_total, seat_config INTO v_total, v_cfg
  FROM public.vehicles WHERE id = _vehicle_id;
  IF v_total IS NULL THEN
    RETURN;
  END IF;

  v_left := greatest(1, coalesce((v_cfg->>'leftCols')::int, 2));
  v_right := greatest(1, coalesce((v_cfg->>'rightCols')::int, 2));
  v_cols := v_left + v_right;

  DELETE FROM public.vehicle_seats WHERE vehicle_id = _vehicle_id AND seat_no > v_total;

  FOR v_no IN 1..v_total LOOP
    v_code := public.format_seat_code(v_no, v_cfg);
    v_row_label := regexp_replace(v_code, '[0-9]+$', '');
    v_col_idx := ((v_no - 1) % v_cols) + 1;
    v_tier_id := NULL;
    v_tier_name := NULL;

    IF v_cfg ? 'tiers' AND jsonb_typeof(v_cfg->'tiers') = 'array' THEN
      FOR v_tier IN SELECT * FROM jsonb_array_elements(v_cfg->'tiers') LOOP
        IF v_tier ? 'rows' AND jsonb_typeof(v_tier->'rows') = 'array' THEN
          IF EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(v_tier->'rows') r
            WHERE upper(r) = upper(v_row_label)
          ) THEN
            v_tier_id := v_tier->>'id';
            v_tier_name := v_tier->>'name';
            EXIT;
          END IF;
        END IF;
      END LOOP;
    END IF;

    INSERT INTO public.vehicle_seats (
      vehicle_id, seat_no, seat_code, row_label, col_index, tier_id, tier_name
    )
    VALUES (_vehicle_id, v_no, v_code, v_row_label, v_col_idx, v_tier_id, v_tier_name)
    ON CONFLICT (vehicle_id, seat_no) DO UPDATE
      SET seat_code = EXCLUDED.seat_code,
          row_label = EXCLUDED.row_label,
          col_index = EXCLUDED.col_index,
          tier_id = EXCLUDED.tier_id,
          tier_name = EXCLUDED.tier_name;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.trigger_sync_vehicle_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.sync_vehicle_seats(NEW.id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sync_vehicle_seats_after_write ON public.vehicles;
CREATE TRIGGER sync_vehicle_seats_after_write
  AFTER INSERT OR UPDATE OF seats_total, seat_config ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_sync_vehicle_seats();

GRANT SELECT ON public.vehicles, public.vehicle_seats TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.vehicles TO authenticated;
GRANT ALL ON public.vehicles, public.vehicle_seats TO service_role;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_seats ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read active vehicles" ON public.vehicles
  FOR SELECT TO anon, authenticated
  USING (
    (active = true AND public.operator_approved(operator_id))
    OR public.is_operator_member(operator_id)
    OR public.has_role(auth.uid(), 'admin')
  );

CREATE POLICY "owners dispatchers manage vehicles" ON public.vehicles
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
  );

CREATE POLICY "service_role bypass vehicles" ON public.vehicles
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "public read vehicle seats" ON public.vehicle_seats
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vehicles v
      WHERE v.id = vehicle_seats.vehicle_id
        AND ((v.active AND public.operator_approved(v.operator_id))
             OR public.is_operator_member(v.operator_id)
             OR public.has_role(auth.uid(), 'admin'))
    )
  );

CREATE POLICY "service_role bypass vehicle seats" ON public.vehicle_seats
  FOR ALL TO service_role USING (true) WITH CHECK (true);
