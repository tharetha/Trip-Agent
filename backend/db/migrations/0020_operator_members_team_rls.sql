-- Migration 0020:
-- Allow operator owners & dispatchers to read their own company's team rows in public.operator_members
-- (Fixes RLS failure inside authenticated transactions checking assigned driver/conductor membership)

DROP POLICY IF EXISTS "owners dispatchers read team memberships" ON public.operator_members;
CREATE POLICY "owners dispatchers read team memberships" ON public.operator_members
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_operator_role(operator_id, ARRAY['owner','dispatcher']::public.operator_staff_role[])
    OR public.has_role(auth.uid(), 'admin')
  );
