CREATE TABLE public.passenger_tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bus_bookings(id) ON DELETE CASCADE,
 trip_id uuid NOT NULL REFERENCES public.trips(id),
 seat_no integer NOT NULL,
 passenger_name text NOT NULL,
 verification_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
 issued_at timestamptz NOT NULL DEFAULT now(),
 used_at timestamptz,
 used_by uuid,
 UNIQUE(booking_id,seat_no)
);
GRANT SELECT ON public.passenger_tickets TO authenticated;
GRANT ALL ON public.passenger_tickets TO service_role;
ALTER TABLE public.passenger_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners and assigned staff read tickets" ON public.passenger_tickets FOR SELECT TO authenticated USING (booking_id IN (SELECT id FROM public.bus_bookings WHERE user_id=(select auth.uid())) OR public.is_trip_member(trip_id));
CREATE INDEX passenger_tickets_trip_idx ON public.passenger_tickets(trip_id);
CREATE TABLE public.booking_activity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bus_bookings(id) ON DELETE CASCADE,
 kind text NOT NULL,
 message text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.booking_activity TO authenticated;
GRANT ALL ON public.booking_activity TO service_role;
ALTER TABLE public.booking_activity ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners read booking updates" ON public.booking_activity FOR SELECT TO authenticated USING (booking_id IN (SELECT id FROM public.bus_bookings WHERE user_id=(select auth.uid())));
CREATE INDEX booking_activity_booking_time_idx ON public.booking_activity(booking_id,created_at DESC);
ALTER TABLE public.trips ADD COLUMN gps_latitude double precision, ADD COLUMN gps_longitude double precision, ADD COLUMN gps_updated_at timestamptz;
ALTER TABLE public.trips ADD CONSTRAINT trips_gps_coordinates CHECK ((gps_latitude IS NULL AND gps_longitude IS NULL AND gps_updated_at IS NULL) OR (gps_latitude BETWEEN -90 AND 90 AND gps_longitude BETWEEN -180 AND 180 AND gps_latitude IS NOT NULL AND gps_longitude IS NOT NULL AND gps_updated_at IS NOT NULL));
CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO public.booking_activity(booking_id,kind,message) VALUES(NEW.id,'booking','Booking received. Payment awaits operator confirmation.');
 ELSE
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
   INSERT INTO public.booking_activity(booking_id,kind,message) VALUES(NEW.id,CASE WHEN NEW.payment_status='paid' THEN 'ticket_confirmation' WHEN NEW.payment_status='refunded' THEN 'refund' ELSE 'payment' END,CASE WHEN NEW.payment_status='paid' THEN 'Payment confirmed. Digital tickets are ready.' WHEN NEW.payment_status='refunded' THEN 'Operator marked your payment as refunded. Contact them for the transfer details.' ELSE 'Payment status changed to ' || NEW.payment_status || '.' END);
  END IF;
  IF NEW.status='cancelled' AND OLD.status <> 'cancelled' THEN INSERT INTO public.booking_activity(booking_id,kind,message) VALUES(NEW.id,'cancellation','Your booking was cancelled. Any issued tickets are no longer valid.'); END IF;
 END IF;
 IF NEW.payment_status='paid' AND NEW.status <> 'cancelled' THEN
  INSERT INTO public.passenger_tickets(booking_id,trip_id,seat_no,passenger_name,used_at)
  SELECT NEW.id,NEW.trip_id,s.seat_no,NEW.passenger_name,CASE WHEN NEW.status='boarded' THEN now() END FROM public.booking_seats s WHERE s.booking_id=NEW.id
  ON CONFLICT(booking_id,seat_no) DO NOTHING;
 END IF;
 IF NEW.status='boarded' THEN UPDATE public.passenger_tickets SET used_at=coalesce(used_at,now()),used_by=coalesce(used_by,auth.uid()) WHERE booking_id=NEW.id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER customer_ticket_events AFTER INSERT OR UPDATE OF payment_status,status ON public.bus_bookings FOR EACH ROW EXECUTE FUNCTION public.sync_customer_ticket_events();
INSERT INTO public.passenger_tickets(booking_id,trip_id,seat_no,passenger_name,used_at) SELECT b.id,b.trip_id,s.seat_no,b.passenger_name,CASE WHEN b.status='boarded' THEN now() END FROM public.bus_bookings b JOIN public.booking_seats s ON s.booking_id=b.id WHERE b.payment_status='paid' AND b.status <> 'cancelled';
CREATE OR REPLACE FUNCTION public.trip_customer_updates() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.depart_at IS DISTINCT FROM OLD.depart_at OR NEW.eta_at IS DISTINCT FROM OLD.eta_at OR NEW.live_status IS DISTINCT FROM OLD.live_status OR NEW.delay_minutes IS DISTINCT FROM OLD.delay_minutes OR NEW.status IS DISTINCT FROM OLD.status THEN
 INSERT INTO public.booking_activity(booking_id,kind,message) SELECT id,'trip_change',CASE WHEN NEW.status='cancelled' THEN 'The operator cancelled this trip. Contact them about your refund.' ELSE 'Your trip schedule or travel status changed. Check the latest departure and arrival details.' END FROM public.bus_bookings WHERE trip_id=NEW.id AND status <> 'cancelled';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trip_customer_updates AFTER UPDATE ON public.trips FOR EACH ROW EXECUTE FUNCTION public.trip_customer_updates();
CREATE OR REPLACE FUNCTION public.get_ticket(_code text)
RETURNS TABLE(ticket_code text, passenger_name text, seats integer, seat_numbers integer[], total numeric, payment_method text, payment_status text, status text, operator_name text, operator_phone text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, bus_name text, bus_type text, live_status text, delay_minutes integer, pickup text, pickup_time timestamptz, dropoff text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT b.ticket_code,b.passenger_name,b.seats,b.seat_numbers,b.total,b.payment_method,b.payment_status,b.status,o.name,o.phone,t.origin,t.destination,t.depart_at,t.eta_at,t.bus_name,t.bus_type,t.live_status,t.delay_minutes,p.name,p.stop_time,d.name
 FROM public.bus_bookings b JOIN public.trips t ON t.id=b.trip_id JOIN public.operators o ON o.id=t.operator_id LEFT JOIN public.trip_stops p ON p.id=b.pickup_stop_id LEFT JOIN public.trip_stops d ON d.id=b.dropoff_stop_id
 WHERE b.ticket_code=upper(trim(_code)) AND (b.user_id=(select auth.uid()) OR public.is_trip_member(b.trip_id))
$$;
REVOKE EXECUTE ON FUNCTION public.get_ticket(text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.get_ticket(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.verify_passenger_ticket(_token text,_trip uuid,_board boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE pt public.passenger_tickets; b public.bus_bookings; t public.trips;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_trip_member(_trip) THEN RAISE EXCEPTION 'Not authorized to verify this trip'; END IF;
 IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('result','invalid'); END IF;
 SELECT * INTO pt FROM public.passenger_tickets WHERE verification_token=_token;
 IF NOT FOUND THEN RETURN jsonb_build_object('result','invalid'); END IF;
 IF pt.trip_id <> _trip THEN RETURN jsonb_build_object('result','wrong_trip'); END IF;
 SELECT * INTO t FROM public.trips WHERE id=_trip FOR SHARE;
 SELECT * INTO b FROM public.bus_bookings WHERE id=pt.booking_id FOR UPDATE;
 SELECT * INTO pt FROM public.passenger_tickets WHERE id=pt.id FOR UPDATE;
 IF b.status='cancelled' OR t.status='cancelled' THEN RETURN jsonb_build_object('result','cancelled'); END IF;
 IF b.payment_status <> 'paid' THEN RETURN jsonb_build_object('result','unpaid'); END IF;
 IF pt.used_at IS NOT NULL THEN RETURN jsonb_build_object('result','already_used','used_at',pt.used_at); END IF;
 IF now() > t.eta_at + interval '12 hours' THEN RETURN jsonb_build_object('result','expired'); END IF;
 IF _board THEN
  UPDATE public.passenger_tickets SET used_at=now(),used_by=auth.uid() WHERE id=pt.id AND used_at IS NULL;
  IF NOT EXISTS(SELECT 1 FROM public.passenger_tickets WHERE booking_id=b.id AND used_at IS NULL) THEN UPDATE public.bus_bookings SET status='boarded' WHERE id=b.id; END IF;
 END IF;
 RETURN jsonb_build_object('result',CASE WHEN _board THEN 'boarded' ELSE 'valid' END,'passenger',pt.passenger_name,'seat',pt.seat_no,'reference',b.ticket_code,'origin',t.origin,'destination',t.destination,'depart_at',t.depart_at);
END $$;
REVOKE EXECUTE ON FUNCTION public.verify_passenger_ticket(text,uuid,boolean) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.verify_passenger_ticket(text,uuid,boolean) TO authenticated;
CREATE OR REPLACE FUNCTION public.update_trip_gps(_trip uuid,_latitude double precision,_longitude double precision) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_trip_member(_trip) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF _latitude IS NULL OR _longitude IS NULL OR NOT (_latitude BETWEEN -90 AND 90) OR NOT (_longitude BETWEEN -180 AND 180) THEN RAISE EXCEPTION 'Invalid GPS coordinates'; END IF;
 UPDATE public.trips SET gps_latitude=_latitude,gps_longitude=_longitude,gps_updated_at=now() WHERE id=_trip;
END $$;
REVOKE EXECUTE ON FUNCTION public.update_trip_gps(uuid,double precision,double precision) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.update_trip_gps(uuid,double precision,double precision) TO authenticated;
COMMENT ON FUNCTION public.update_trip_gps(uuid,double precision,double precision) IS 'GPS adapter entry point. Call only with real provider/driver telemetry as an assigned operator. No location is synthesized.';