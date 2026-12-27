-- Migration 0029:
-- 1) Add blind offline OTP verifier columns on parcels (salted SHA-256 hash — NEVER plaintext OTP)
-- 2) Create user_notifications table for in-app push notifications (parcel booked, ready for pickup + OTP, etc.)

ALTER TABLE public.parcels
  ADD COLUMN IF NOT EXISTS pickup_otp_salt text,
  ADD COLUMN IF NOT EXISTS pickup_otp_offline_hash text;

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  recipient_phone text,
  recipient_email text,
  kind text NOT NULL DEFAULT 'parcel_update',
  title text NOT NULL,
  body text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_notifications_user_idx
  ON public.user_notifications (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_notifications_phone_idx
  ON public.user_notifications (recipient_phone, created_at DESC) WHERE recipient_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_notifications_email_idx
  ON public.user_notifications (lower(recipient_email), created_at DESC) WHERE recipient_email IS NOT NULL;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role bypass all" ON public.user_notifications;
CREATE POLICY "service_role bypass all" ON public.user_notifications
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "users read own notifications" ON public.user_notifications;
CREATE POLICY "users read own notifications" ON public.user_notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "users update own notifications" ON public.user_notifications;
CREATE POLICY "users update own notifications" ON public.user_notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

GRANT ALL ON TABLE public.user_notifications TO service_role;
GRANT SELECT, UPDATE ON TABLE public.user_notifications TO authenticated;
