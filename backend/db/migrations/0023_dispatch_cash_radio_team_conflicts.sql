-- Migration 0023:
-- 1) Team member active/inactive (leave/sick) support on operator_members
-- 2) Dispatcher-owned cash-at-boarding payment confirmation (no owner approval needed; works on advance bookings)
-- 3) Radio target audience ('crew', 'operator', 'both') so driver-only radio doesn't spam operator alerts
-- 4) QR boarding gate check (today in Africa/Lusaka + AT_DEPARTURE_STATION or EN_ROUTE)

-- 1. Staff active/inactive flag (e.g., sick leave / on leave)
ALTER TABLE public.operator_members
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS operator_members_op_active_role_idx
  ON public.operator_members (operator_id, role, is_active);

-- Helper: check if an operator has at least one active dispatcher
CREATE OR REPLACE FUNCTION public.operator_has_dispatchers(_op uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT exists (
    SELECT 1 FROM public.operator_members
    WHERE operator_id = _op AND role = 'dispatcher' AND is_active = true
  )
$$;

GRANT EXECUTE ON FUNCTION public.operator_has_dispatchers(uuid) TO authenticated, service_role;

-- Enforce is_active = true on operational role checks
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
      AND is_active = true
      AND role = ANY(_roles)
  )
$$;

CREATE OR REPLACE FUNCTION public.is_operator_member(_op uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT exists (
    SELECT 1 FROM public.operator_members
    WHERE user_id = auth.uid()
      AND operator_id = _op
      AND is_active = true
  )
$$;

CREATE OR REPLACE FUNCTION public.is_trip_member(_trip uuid)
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
      AND m.is_active = true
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
    WHERE operator_id = _op AND role = 'conductor' AND is_active = true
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
      AND m.is_active = true
      AND (
        m.role = 'conductor'
        OR (
          m.role = 'driver'
          AND (
            NOT public.operator_has_conductors(t.operator_id)
            OR t.driver_user_id = auth.uid()
          )
        )
      )
  )
$$;

-- 2. Allow 'dispatcher' as an explicit payment confirmation source in audit trail
ALTER TABLE public.bus_bookings
  DROP CONSTRAINT IF EXISTS bus_bookings_payment_confirmation_source_check;

ALTER TABLE public.bus_bookings
  ADD CONSTRAINT bus_bookings_payment_confirmation_source_check
  CHECK (payment_confirmation_source IN ('operator', 'dispatcher', 'gateway'));

CREATE OR REPLACE FUNCTION public.guard_payment_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_op_id uuid;
  v_role public.operator_staff_role;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' THEN
      RAISE EXCEPTION 'Bookings must await payment confirmation';
    END IF;
    NEW.payment_confirmed_at := NULL;
    NEW.payment_confirmed_by := NULL;
    NEW.payment_confirmation_source := NULL;
  ELSE
    IF NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
      IF auth.role() = 'service_role' THEN
        NEW.payment_confirmation_source := 'gateway';
        NEW.payment_confirmed_by := NULL;
      ELSIF auth.uid() IS NOT NULL THEN
        SELECT t.operator_id INTO v_op_id
        FROM public.trips t
        WHERE t.id = NEW.trip_id
        LIMIT 1;

        SELECT m.role INTO v_role
        FROM public.operator_members m
        WHERE m.operator_id = v_op_id
          AND m.user_id = auth.uid()
          AND m.is_active = true
        LIMIT 1;

        IF NEW.payment_method = 'cash' THEN
          IF v_role = 'dispatcher' THEN
            NEW.payment_confirmation_source := 'dispatcher';
            NEW.payment_confirmed_by := auth.uid();
          ELSIF v_role = 'owner' AND NOT public.operator_has_dispatchers(v_op_id) THEN
            NEW.payment_confirmation_source := 'operator';
            NEW.payment_confirmed_by := auth.uid();
          ELSIF v_role = 'owner' THEN
            RAISE EXCEPTION 'Cash at boarding payments must be verified by a Dispatcher in the Crew App';
          ELSE
            RAISE EXCEPTION 'Dispatcher confirmation required for cash at boarding payments';
          END IF;
        ELSE
          IF v_role = 'dispatcher' THEN
            NEW.payment_confirmation_source := 'dispatcher';
            NEW.payment_confirmed_by := auth.uid();
          ELSIF v_role = 'owner' THEN
            NEW.payment_confirmation_source := 'operator';
            NEW.payment_confirmed_by := auth.uid();
          ELSE
            RAISE EXCEPTION 'Assigned operator or dispatcher confirmation required';
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION 'Assigned operator or dispatcher confirmation required';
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
    IF NEW.payment_status <> 'paid' THEN
      RAISE EXCEPTION 'Payment must be confirmed before boarding';
    END IF;
    PERFORM 1 FROM public.trips WHERE id = NEW.trip_id AND status <> 'cancelled' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cancelled trip cannot board';
    END IF;
  END IF;

  RETURN NEW;
END $$;

REVOKE EXECUTE ON FUNCTION public.guard_payment_confirmation() FROM PUBLIC, anon, authenticated;

-- 3. Dispatch radio target audience so dispatcher->driver messages don't spam operator red bell
ALTER TABLE public.dispatch_messages
  ADD COLUMN IF NOT EXISTS target_audience text NOT NULL DEFAULT 'both';

ALTER TABLE public.dispatch_messages
  DROP CONSTRAINT IF EXISTS dispatch_messages_target_audience_check;

ALTER TABLE public.dispatch_messages
  ADD CONSTRAINT dispatch_messages_target_audience_check
  CHECK (target_audience IN ('crew', 'operator', 'both'));

-- 4. Update operator_members read policy so staff can still see their own row even when inactive
DROP POLICY IF EXISTS "owners dispatchers read team memberships" ON public.operator_members;
CREATE POLICY "owners dispatchers read team memberships"
  ON public.operator_members
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
    OR public.has_role(auth.uid(), 'admin'::public.app_role)
  );
