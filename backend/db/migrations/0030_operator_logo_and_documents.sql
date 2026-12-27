-- Migration 0030:
-- Operator company logo and up to 5 legal/business PDF verification documents
-- reviewed in the Admin Command Center before activating the operator account.

ALTER TABLE public.operators
  ADD COLUMN IF NOT EXISTS logo_data_url text;

CREATE TABLE IF NOT EXISTS public.operator_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  doc_label text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (mime_type = 'application/pdf'),
  size_bytes int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  file_base64 text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_notes text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS operator_documents_op_idx
  ON public.operator_documents (operator_id, created_at DESC);

ALTER TABLE public.operator_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role bypass all" ON public.operator_documents;
CREATE POLICY "service_role bypass all" ON public.operator_documents
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "operator owners read own docs" ON public.operator_documents;
CREATE POLICY "operator owners read own docs" ON public.operator_documents
  FOR SELECT TO authenticated
  USING (public.is_operator_member(operator_id) OR public.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "operator owners insert own docs" ON public.operator_documents;
CREATE POLICY "operator owners insert own docs" ON public.operator_documents
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operator_member(operator_id));

DROP POLICY IF EXISTS "admin manage operator docs" ON public.operator_documents;
CREATE POLICY "admin manage operator docs" ON public.operator_documents
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

GRANT ALL ON TABLE public.operator_documents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.operator_documents TO authenticated;
