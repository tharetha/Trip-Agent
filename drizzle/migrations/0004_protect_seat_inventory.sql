-- Legacy count-only reservations still reserve capacity: represent their occupied places without changing their tickets.
DO $$
DECLARE b record; available integer[];
BEGIN
  FOR b IN SELECT * FROM public.bus_bookings WHERE status <> 'cancelled' AND cardinality(seat_numbers)=0 ORDER BY created_at LOOP
    SELECT array_agg(n) INTO available FROM (SELECT n FROM generate_series(1,(SELECT seats_total FROM public.trips WHERE id=b.trip_id)) n WHERE NOT EXISTS (SELECT 1 FROM public.booking_seats s WHERE s.trip_id=b.trip_id AND s.seat_no=n) ORDER BY n LIMIT b.seats) x;
    IF coalesce(cardinality(available),0) <> b.seats THEN RAISE EXCEPTION 'Existing reservations exceed capacity'; END IF;
    INSERT INTO public.booking_seats(trip_id,seat_no,booking_id) SELECT b.trip_id,n,b.id FROM unnest(available) n;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.protect_booking_inventory() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.trip_id <> OLD.trip_id OR NEW.seats <> OLD.seats OR NEW.seat_numbers IS DISTINCT FROM OLD.seat_numbers OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.total <> OLD.total THEN
   RAISE EXCEPTION 'Reservation inventory and fare cannot be changed directly';
 END IF;
 IF OLD.status='cancelled' AND NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'Cancelled reservations cannot be reopened; make a new booking'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_booking_inventory BEFORE UPDATE ON public.bus_bookings FOR EACH ROW EXECUTE FUNCTION public.protect_booking_inventory();
CREATE INDEX IF NOT EXISTS trip_stops_trip_id_idx ON public.trip_stops(trip_id);
CREATE INDEX IF NOT EXISTS trips_operator_depart_idx ON public.trips(operator_id, depart_at);
