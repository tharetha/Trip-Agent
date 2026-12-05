REVOKE ALL ON public.passenger_tickets, public.booking_activity FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.passenger_tickets, public.booking_activity FROM authenticated;
GRANT SELECT ON public.passenger_tickets, public.booking_activity TO authenticated;
CREATE OR REPLACE FUNCTION public.protect_issued_ticket_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.passenger_tickets WHERE booking_id=OLD.id) AND (NEW.passenger_name IS DISTINCT FROM OLD.passenger_name OR NEW.ticket_code IS DISTINCT FROM OLD.ticket_code) THEN RAISE EXCEPTION 'Issued passenger identity and booking reference cannot be changed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_issued_ticket_identity BEFORE UPDATE ON public.bus_bookings FOR EACH ROW EXECUTE FUNCTION public.protect_issued_ticket_identity();