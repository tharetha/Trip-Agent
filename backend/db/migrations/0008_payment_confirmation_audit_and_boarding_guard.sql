ALTER TABLE public.bus_bookings ADD COLUMN payment_confirmed_at timestamptz, ADD COLUMN payment_confirmed_by uuid, ADD COLUMN payment_confirmation_source text CHECK (payment_confirmation_source IN ('operator','gateway'));
CREATE OR REPLACE FUNCTION public.guard_payment_confirmation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.payment_status='paid' THEN RAISE EXCEPTION 'Bookings must await payment confirmation'; END IF;
  NEW.payment_confirmed_at := NULL; NEW.payment_confirmed_by := NULL; NEW.payment_confirmation_source := NULL;
 ELSE
  IF NEW.payment_status='paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
   IF auth.role()='service_role' THEN
    NEW.payment_confirmation_source := 'gateway'; NEW.payment_confirmed_by := NULL;
   ELSIF auth.uid() IS NOT NULL AND public.is_trip_member(NEW.trip_id) THEN
    NEW.payment_confirmation_source := 'operator'; NEW.payment_confirmed_by := auth.uid();
   ELSE RAISE EXCEPTION 'Assigned operator confirmation required'; END IF;
   NEW.payment_confirmed_at := now();
  ELSE
   NEW.payment_confirmed_at := OLD.payment_confirmed_at; NEW.payment_confirmed_by := OLD.payment_confirmed_by; NEW.payment_confirmation_source := OLD.payment_confirmation_source;
  END IF;
 END IF;
 IF NEW.status='boarded' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'boarded') THEN
  IF NEW.payment_status<>'paid' THEN RAISE EXCEPTION 'Payment must be confirmed before boarding'; END IF;
  PERFORM 1 FROM public.trips WHERE id=NEW.trip_id AND status<>'cancelled' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cancelled trip cannot board'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_payment_confirmation BEFORE INSERT OR UPDATE ON public.bus_bookings FOR EACH ROW EXECUTE FUNCTION public.guard_payment_confirmation();
REVOKE EXECUTE ON FUNCTION public.guard_payment_confirmation() FROM PUBLIC, anon, authenticated;
COMMENT ON COLUMN public.bus_bookings.payment_confirmed_at IS 'Recorded on new payment confirmation only. NULL on legacy paid bookings means historical confirmation audit is unavailable.';
COMMENT ON COLUMN public.bus_bookings.payment_confirmation_source IS 'operator for assigned staff confirmation; gateway reserved for a verified privileged gateway handler, not proof of provider settlement by itself.';
REVOKE EXECUTE ON FUNCTION public.has_role(uuid,public.app_role) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role) TO authenticated,service_role;