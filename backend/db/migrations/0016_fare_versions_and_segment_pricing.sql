-- Migration 0016:
-- 1) Route Fare Versions & Consecutive Segment Fares stored strictly in integer minor units (ngwee)
-- 2) Exact reconciliation check: SUM(consecutive segments) === master_full_route_ngwee
-- 3) Immutability protection once published + deterministic integer ngwee pricing helper

CREATE TABLE IF NOT EXISTS public.route_fare_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  version_number int NOT NULL CHECK (version_number >= 1),
  currency char(3) NOT NULL DEFAULT 'ZMW' CHECK (currency = 'ZMW'),
  master_full_route_ngwee bigint NOT NULL CHECK (master_full_route_ngwee > 0),
  tier_multipliers jsonb NOT NULL DEFAULT '{}'::jsonb,
  effective_from timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (route_id, version_number)
);

CREATE INDEX IF NOT EXISTS route_fare_versions_route_status_idx
  ON public.route_fare_versions (route_id, status, effective_from DESC);

CREATE TABLE IF NOT EXISTS public.route_segment_fares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fare_version_id uuid NOT NULL REFERENCES public.route_fare_versions(id) ON DELETE CASCADE,
  from_stop_sequence int NOT NULL CHECK (from_stop_sequence >= 1),
  to_stop_sequence int NOT NULL CHECK (to_stop_sequence = from_stop_sequence + 1),
  amount_ngwee bigint NOT NULL CHECK (amount_ngwee > 0),
  UNIQUE (fare_version_id, from_stop_sequence, to_stop_sequence)
);

CREATE INDEX IF NOT EXISTS route_segment_fares_lookup_idx
  ON public.route_segment_fares (fare_version_id, from_stop_sequence, to_stop_sequence);

-- Protect published/archived fare versions from historical price mutation
CREATE OR REPLACE FUNCTION public.guard_fare_version_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'published' THEN
    IF NEW.master_full_route_ngwee IS DISTINCT FROM OLD.master_full_route_ngwee
       OR NEW.tier_multipliers IS DISTINCT FROM OLD.tier_multipliers
       OR NEW.route_id IS DISTINCT FROM OLD.route_id
       OR NEW.version_number IS DISTINCT FROM OLD.version_number THEN
      RAISE EXCEPTION 'Published fare versions are immutable; create a new fare version instead';
    END IF;
    IF NEW.status = 'draft' THEN
      RAISE EXCEPTION 'Published fare versions cannot revert to draft';
    END IF;
  ELSIF OLD.status = 'archived' AND NEW.status IS DISTINCT FROM 'archived' THEN
    RAISE EXCEPTION 'Archived fare versions cannot be reopened';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_fare_version_immutability_trig ON public.route_fare_versions;
CREATE TRIGGER guard_fare_version_immutability_trig
  BEFORE UPDATE ON public.route_fare_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_fare_version_immutability();

CREATE OR REPLACE FUNCTION public.guard_segment_fares_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fv_id uuid := coalesce(NEW.fare_version_id, OLD.fare_version_id);
  v_status text;
BEGIN
  SELECT status INTO v_status FROM public.route_fare_versions WHERE id = v_fv_id;
  IF v_status IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'Segment fares on published or archived fare versions cannot be modified';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS guard_segment_fares_immutability_trig ON public.route_segment_fares;
CREATE TRIGGER guard_segment_fares_immutability_trig
  BEFORE INSERT OR UPDATE OR DELETE ON public.route_segment_fares
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_segment_fares_immutability();

-- Atomic publish validation enforcing exact stop contiguity & SUM(segments) === master_full_route_ngwee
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
  v_seg_count int;
  v_seg_sum bigint;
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
    -- Ensure canonical single leg 1->2 matches master_full_route_ngwee
    INSERT INTO public.route_segment_fares (fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee)
    VALUES (v_fv.id, 1, 2, v_fv.master_full_route_ngwee)
    ON CONFLICT (fare_version_id, from_stop_sequence, to_stop_sequence)
    DO UPDATE SET amount_ngwee = EXCLUDED.amount_ngwee;
  END IF;

  -- Verify every consecutive leg k -> k+1 exists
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
    RAISE EXCEPTION 'Missing consecutive segment fare for stop % to stop %', v_missing_seq, v_missing_seq + 1;
  END IF;

  SELECT count(*)::int, coalesce(sum(amount_ngwee), 0)
  INTO v_seg_count, v_seg_sum
  FROM public.route_segment_fares
  WHERE fare_version_id = v_fv.id
    AND from_stop_sequence >= 1
    AND to_stop_sequence <= v_stop_count;

  IF v_seg_count <> (v_stop_count - 1) THEN
    RAISE EXCEPTION 'Unexpected segment fare count (% vs expected %)', v_seg_count, v_stop_count - 1;
  END IF;

  IF v_seg_sum <> v_fv.master_full_route_ngwee THEN
    RAISE EXCEPTION 'Segment fares sum (% ngwee) must strictly equal master full-route fare (% ngwee)', v_seg_sum, v_fv.master_full_route_ngwee;
  END IF;

  UPDATE public.route_fare_versions
  SET status = 'published',
      published_at = now()
  WHERE id = v_fv.id
  RETURNING * INTO v_result;

  RETURN v_result;
END $$;

REVOKE EXECUTE ON FUNCTION public.publish_route_fare_version(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_route_fare_version(uuid) TO authenticated, service_role;

-- Integer minor-currency calculation helper (ngwee)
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

    IF v_master_ngwee IS NOT NULL THEN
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
          -- Prefer explicit integer basis-points multiplier on fare version if present (10000 = 1.00x)
          IF v_tier_multipliers IS NOT NULL AND v_tier_id IS NOT NULL AND (v_tier_multipliers ? v_tier_id) THEN
            v_bps := coalesce((v_tier_multipliers->v_tier_id->>'multiplier_bps')::int, 10000);
            IF v_bps > 0 THEN
              RETURN ((v_seg_ngwee * v_bps) + 5000) / 10000;
            END IF;
          END IF;
          -- Otherwise scale proportionally using explicit tier price from seat_config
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

GRANT SELECT ON public.route_fare_versions, public.route_segment_fares TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.route_fare_versions, public.route_segment_fares TO authenticated;
GRANT ALL ON public.route_fare_versions, public.route_segment_fares TO service_role;
ALTER TABLE public.route_fare_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_segment_fares ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public read route fare versions" ON public.route_fare_versions
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_fare_versions.route_id
        AND ((status = 'published' AND r.active AND public.operator_approved(r.operator_id))
             OR public.is_operator_member(r.operator_id)
             OR public.has_role(auth.uid(), 'admin'))
    )
  );

CREATE POLICY "owners dispatchers manage fare versions" ON public.route_fare_versions
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_fare_versions.route_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.routes r
      WHERE r.id = route_fare_versions.route_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  );

CREATE POLICY "service_role bypass fare versions" ON public.route_fare_versions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "public read route segment fares" ON public.route_segment_fares
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.route_fare_versions fv
      JOIN public.routes r ON r.id = fv.route_id
      WHERE fv.id = route_segment_fares.fare_version_id
        AND ((fv.status = 'published' AND r.active AND public.operator_approved(r.operator_id))
             OR public.is_operator_member(r.operator_id)
             OR public.has_role(auth.uid(), 'admin'))
    )
  );

CREATE POLICY "owners dispatchers manage segment fares" ON public.route_segment_fares
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.route_fare_versions fv
      JOIN public.routes r ON r.id = fv.route_id
      WHERE fv.id = route_segment_fares.fare_version_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.route_fare_versions fv
      JOIN public.routes r ON r.id = fv.route_id
      WHERE fv.id = route_segment_fares.fare_version_id
        AND (public.has_role(auth.uid(), 'admin')
             OR public.has_operator_role(r.operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[]))
    )
  );

CREATE POLICY "service_role bypass segment fares" ON public.route_segment_fares
  FOR ALL TO service_role USING (true) WITH CHECK (true);
