-- Allow server-side service_role scripts (such as seed-admin) to manage user_roles cleanly.
DROP POLICY IF EXISTS "service_role manage user_roles" ON public.user_roles;
CREATE POLICY "service_role manage user_roles"
  ON public.user_roles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
