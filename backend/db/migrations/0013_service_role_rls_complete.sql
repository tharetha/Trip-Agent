-- Ensure service_role bypasses RLS (or has explicit permissive policies) across all RLS-protected public tables
-- so internal jobs, admin seeders, and operator staff management never hit 42501 while anon/authenticated remain strictly scoped.
DO $$
DECLARE
  tbl record;
BEGIN
  BEGIN
    ALTER ROLE service_role BYPASSRLS;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public' AND rowsecurity = true
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "service_role bypass all" ON public.%I', tbl.tablename);
    EXECUTE format(
      'CREATE POLICY "service_role bypass all" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      tbl.tablename
    );
  END LOOP;
END $$;
