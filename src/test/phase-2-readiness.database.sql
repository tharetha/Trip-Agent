-- Run using a privileged database connection. All fixtures and confirmations
-- are isolated inside this transaction and rolled back; no real booking changes.
BEGIN;
DO $$
DECLARE
 operator_id uuid := gen_random_uuid();
 staff_id uuid := gen_random_uuid();
 customer_id uuid := gen_random_uuid();
 trip_id uuid := gen_random_uuid();
 other_trip uuid := gen_random_uuid();
 code text; v_booking_id uuid; token text; result jsonb; rejected boolean;
BEGIN
 INSERT INTO public.operators(id,name,phone,approved) VALUES(operator_id,'Readiness rollback fixture','000000000',true);
 INSERT INTO public.operator_members(user_id,operator_id) VALUES(staff_id,operator_id);
 INSERT INTO public.trips(id,operator_id,origin,destination,depart_at,eta_at,price,seats_total)
 VALUES(trip_id,operator_id,'Readiness origin','Readiness destination',now()+interval '1 day',now()+interval '2 days',100,10),
 (other_trip,operator_id,'Other origin','Other destination',now()+interval '1 day',now()+interval '2 days',100,10);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',customer_id,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',customer_id::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 SET LOCAL ROLE authenticated;
 code := public.book_seats(trip_id,'Readiness passenger','000000000',ARRAY[1,2],NULL,NULL,'cash',NULL);
 SELECT id INTO v_booking_id FROM public.bus_bookings WHERE ticket_code=code;
 IF v_booking_id IS NULL THEN RAISE EXCEPTION 'Booking not created'; END IF;
 IF (SELECT count(*) FROM public.passenger_tickets WHERE passenger_tickets.booking_id=v_booking_id)<>0 THEN RAISE EXCEPTION 'Pending payment issued QR tickets'; END IF;
 rejected := false;
 BEGIN PERFORM public.book_seats(trip_id,'Duplicate passenger','000000000',ARRAY[1],NULL,NULL,'cash',NULL);
 EXCEPTION WHEN OTHERS THEN rejected := position('taken' in SQLERRM)>0; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Duplicate seat booking was not rejected'; END IF;
 UPDATE public.bus_bookings SET payment_status='paid' WHERE id=v_booking_id;
 IF (SELECT payment_status FROM public.bus_bookings WHERE id=v_booking_id) IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Customer changed payment status'; END IF;
 RESET ROLE;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',staff_id::text,true);
 SET LOCAL ROLE authenticated;
 rejected := false;
 BEGIN UPDATE public.bus_bookings SET status='boarded' WHERE id=v_booking_id;
 EXCEPTION WHEN OTHERS THEN rejected := position('Payment must be confirmed' in SQLERRM)>0; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Legacy unpaid boarding was not rejected'; END IF;
 UPDATE public.bus_bookings SET payment_status='paid' WHERE id=v_booking_id;
 IF NOT EXISTS(SELECT 1 FROM public.bus_bookings WHERE id=v_booking_id AND payment_confirmed_by=staff_id AND payment_confirmed_at IS NOT NULL AND payment_confirmation_source='operator') THEN RAISE EXCEPTION 'Operator confirmation audit missing'; END IF;
 IF (SELECT count(*) FROM public.passenger_tickets WHERE passenger_tickets.booking_id=v_booking_id)<>2 THEN RAISE EXCEPTION 'Expected exactly two seat tickets'; END IF;
 SELECT verification_token INTO token FROM public.passenger_tickets WHERE passenger_tickets.booking_id=v_booking_id AND seat_no=1;
 result := public.verify_passenger_ticket(token,other_trip,false);
 IF result->>'result' IS DISTINCT FROM 'wrong_trip' THEN RAISE EXCEPTION 'Wrong trip accepted'; END IF;
 UPDATE public.bus_bookings SET payment_status='refunded' WHERE id=v_booking_id;
 result := public.verify_passenger_ticket(token,trip_id,true);
 IF result->>'result' IS DISTINCT FROM 'unpaid' THEN RAISE EXCEPTION 'Refunded ticket accepted'; END IF;
 UPDATE public.bus_bookings SET payment_status='paid' WHERE id=v_booking_id;
 result := public.verify_passenger_ticket(token,trip_id,true);
 IF result->>'result' IS DISTINCT FROM 'boarded' THEN RAISE EXCEPTION 'Paid ticket failed boarding'; END IF;
 result := public.verify_passenger_ticket(token,trip_id,true);
 IF result->>'result' IS DISTINCT FROM 'already_used' THEN RAISE EXCEPTION 'Duplicate boarding accepted'; END IF;
 UPDATE public.bus_bookings SET status='cancelled' WHERE id=v_booking_id;
 result := public.verify_passenger_ticket(token,trip_id,true);
 IF result->>'result' IS DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION 'Cancelled ticket accepted'; END IF;
 RESET ROLE;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',(gen_random_uuid())::text,true);
 SET LOCAL ROLE authenticated;
 IF EXISTS(SELECT 1 FROM public.get_ticket(code)) THEN RAISE EXCEPTION 'Other customer read ticket'; END IF;
 IF EXISTS(SELECT 1 FROM public.passenger_tickets WHERE passenger_tickets.booking_id=v_booking_id) THEN RAISE EXCEPTION 'Other customer read QR tokens'; END IF;
 rejected := false;
 BEGIN PERFORM public.verify_passenger_ticket(token,trip_id,true);
 EXCEPTION WHEN OTHERS THEN rejected := position('Not authorized' in SQLERRM)>0; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Unassigned customer boarded passenger'; END IF;
 RESET ROLE;
 RAISE NOTICE 'PASS: pending activation, duplicate seats, ownership, operator audit, unpaid legacy boarding, wrong trip, refund, paid boarding, duplicate boarding, cancellation, unauthorized boarding';
END $$;
ROLLBACK;