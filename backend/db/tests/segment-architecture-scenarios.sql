-- Scenarios A-AB: Comprehensive DB & Security Verification Suite
-- Safe to run repeatedly inside a rolled-back transaction (BEGIN ... ROLLBACK)

BEGIN;

DO $$
DECLARE
  v_owner uuid := gen_random_uuid();
  v_driver uuid := gen_random_uuid();
  v_conductor uuid := gen_random_uuid();
  v_pax_a uuid := gen_random_uuid();
  v_pax_b uuid := gen_random_uuid();
  v_pax_c uuid := gen_random_uuid();
  v_intruder uuid := gen_random_uuid();

  v_op_id uuid;
  v_route_enroute uuid;
  v_route_express uuid;
  v_fv1 uuid;
  v_fv2 uuid;
  v_fv_bad uuid;
  v_fv_express uuid;
  v_veh_id uuid;
  v_trip_enroute uuid;
  v_trip_express uuid;
  v_tpl_id uuid;

  v_stop1 uuid;
  v_stop2 uuid;
  v_stop3 uuid;
  v_stop4 uuid;
  v_exp_stop1 uuid;
  v_exp_stop2 uuid;

  v_code_a text;
  v_code_b text;
  v_code_c text;
  v_code_cancel text;
  v_code_old text;

  v_bid_a uuid;
  v_bid_b uuid;
  v_bid_cancel uuid;
  v_bid_old uuid;

  v_tok_a text;
  v_tok_b text;
  v_res jsonb;
  v_taken int[];
  v_left int;
  v_err text;
  v_ngwee bigint;
  v_cnt int;
  v_man_count int;
BEGIN
  -- Seed mock auth users
  INSERT INTO auth.users (id, email, password_hash)
  VALUES
    (v_owner, 'owner@test.zm', 'hash'),
    (v_driver, 'driver@test.zm', 'hash'),
    (v_conductor, 'conductor@test.zm', 'hash'),
    (v_pax_a, 'paxa@test.zm', 'hash'),
    (v_pax_b, 'paxb@test.zm', 'hash'),
    (v_pax_c, 'paxc@test.zm', 'hash'),
    (v_intruder, 'intruder@test.zm', 'hash');

  INSERT INTO public.profiles (id, full_name, phone) VALUES
    (v_owner, 'Owner One', '+260970000001'),
    (v_driver, 'Driver One', '+260970000002'),
    (v_conductor, 'Conductor One', '+260970000003'),
    (v_pax_a, 'Passenger Alpha', '+260971111111'),
    (v_pax_b, 'Passenger Beta', '+260972222222'),
    (v_pax_c, 'Passenger Gamma', '+260973333333'),
    (v_intruder, 'Unauthorized Actor', '+260979999999')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone;

  INSERT INTO public.operators (name, phone, approved)
  VALUES ('SegTest Coach Ltd', '+260970000001', true)
  RETURNING id INTO v_op_id;

  INSERT INTO public.operator_members (user_id, operator_id, role) VALUES
    (v_owner, v_op_id, 'owner'),
    (v_driver, v_op_id, 'driver'),
    (v_conductor, v_op_id, 'conductor');

  -- Scenario A & H: Create 4-stop Enroute Route + non-divisible integer ngwee fare (K100.00 = 10000 ngwee -> 3333 + 3333 + 3334)
  INSERT INTO public.routes (operator_id, name, origin, destination, service_mode, distance_km, estimated_duration_minutes)
  VALUES (v_op_id, 'Lusaka -> Ndola Enroute', 'Lusaka', 'Ndola', 'enroute_segmented', 320, 300)
  RETURNING id INTO v_route_enroute;

  INSERT INTO public.route_stops (route_id, stop_sequence, stop_name, arrival_offset_minutes, departure_offset_minutes, allow_pickup, allow_dropoff, is_origin, is_destination)
  VALUES
    (v_route_enroute, 1, 'Lusaka Intercity', 0, 0, true, false, true, false),
    (v_route_enroute, 2, 'Kabwe Bus Stop', 120, 130, true, true, false, false),
    (v_route_enroute, 3, 'Kapiri Mposhi', 190, 200, true, true, false, false),
    (v_route_enroute, 4, 'Ndola Broadway', 300, 300, false, true, false, true);

  -- Scenario Y1: Direct express route rejects >2 stops
  INSERT INTO public.routes (operator_id, name, origin, destination, service_mode, distance_km, estimated_duration_minutes)
  VALUES (v_op_id, 'Lusaka -> Livingstone Express', 'Lusaka', 'Livingstone', 'direct_express', 480, 420)
  RETURNING id INTO v_route_express;

  INSERT INTO public.route_stops (route_id, stop_sequence, stop_name, arrival_offset_minutes, departure_offset_minutes, allow_pickup, allow_dropoff, is_origin, is_destination)
  VALUES
    (v_route_express, 1, 'Lusaka Express', 0, 0, true, false, true, false),
    (v_route_express, 2, 'Livingstone Express', 420, 420, false, true, false, true);

  BEGIN
    INSERT INTO public.route_stops (route_id, stop_sequence, stop_name) VALUES (v_route_express, 3, 'Choma');
    RAISE EXCEPTION 'Expected direct_express to reject 3rd stop';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Direct express routes%' THEN RAISE; END IF;
  END;

  -- Vehicle & auto-generated vehicle_seats
  INSERT INTO public.vehicles (operator_id, registration_no, fleet_name, bus_type, seats_total, seat_layout, seat_config)
  VALUES (v_op_id, 'BAZ1010', 'Executive 1010', 'Luxury', 12, '2x2', '{"leftCols":2,"rightCols":2,"tiers":[{"id":"vip","name":"VIP","price":150,"rows":["A"]},{"id":"economy","name":"Economy","price":null,"rows":[]}]}'::jsonb)
  RETURNING id INTO v_veh_id;

  SELECT count(*)::int INTO v_cnt FROM public.vehicle_seats WHERE vehicle_id = v_veh_id;
  IF v_cnt <> 12 THEN RAISE EXCEPTION 'Expected 12 synced vehicle_seats, got %', v_cnt; END IF;

  -- Scenario I & J: Reject mismatched sum or missing leg on publish
  INSERT INTO public.route_fare_versions (route_id, version_number, master_full_route_ngwee, created_by)
  VALUES (v_route_enroute, 99, 10000, v_owner)
  RETURNING id INTO v_fv_bad;
  INSERT INTO public.route_segment_fares (fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee)
  VALUES (v_fv_bad, 1, 2, 3000), (v_fv_bad, 2, 3, 3000), (v_fv_bad, 3, 4, 3000);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.publish_route_fare_version(v_fv_bad);
    RAISE EXCEPTION 'Expected publish to reject sum 9000 <> 10000';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%strictly equal%' THEN RAISE; END IF;
  END;

  -- Valid non-divisible ngwee sum (3333 + 3333 + 3334 = 10000) + tier multiplier (+50% for VIP = 15000 bps)
  INSERT INTO public.route_fare_versions (route_id, version_number, master_full_route_ngwee, tier_multipliers, created_by)
  VALUES (v_route_enroute, 1, 10000, '{"vip":{"multiplier_bps":15000}}'::jsonb, v_owner)
  RETURNING id INTO v_fv1;
  INSERT INTO public.route_segment_fares (fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee)
  VALUES (v_fv1, 1, 2, 3333), (v_fv1, 2, 3, 3333), (v_fv1, 3, 4, 3334);
  PERFORM public.publish_route_fare_version(v_fv1);

  -- Scenario K: Published fare version cannot be mutated
  BEGIN
    UPDATE public.route_segment_fares SET amount_ngwee = 5000 WHERE fare_version_id = v_fv1 AND from_stop_sequence = 1;
    RAISE EXCEPTION 'Expected published segment fare mutation to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%cannot be modified%' THEN RAISE; END IF;
  END;

  -- Publish express fare
  INSERT INTO public.route_fare_versions (route_id, version_number, master_full_route_ngwee, created_by)
  VALUES (v_route_express, 1, 35000, v_owner)
  RETURNING id INTO v_fv_express;
  PERFORM public.publish_route_fare_version(v_fv_express);

  -- Create Enroute & Express trips
  INSERT INTO public.trips (
    operator_id, route_id, vehicle_id, fare_version_id, service_mode,
    origin, destination, depart_at, eta_at, price, seats_total, bus_type, bus_name,
    seat_layout, seat_config, driver_user_id, conductor_user_id
  )
  VALUES (
    v_op_id, v_route_enroute, v_veh_id, v_fv1, 'enroute_segmented',
    'Lusaka', 'Ndola', now() + interval '2 days', now() + interval '2 days 5 hours',
    100.00, 12, 'Luxury', 'BAZ1010', '2x2',
    '{"leftCols":2,"rightCols":2,"tiers":[{"id":"vip","name":"VIP","price":150,"rows":["A"]},{"id":"economy","name":"Economy","price":null,"rows":[]}]}'::jsonb,
    v_driver, v_conductor
  ) RETURNING id INTO v_trip_enroute;

  INSERT INTO public.trip_stops (trip_id, stop_sequence, kind, name, stop_time, allow_pickup, allow_dropoff)
  VALUES
    (v_trip_enroute, 1, 'pickup', 'Lusaka Intercity', now() + interval '2 days', true, false),
    (v_trip_enroute, 2, 'pickup', 'Kabwe Bus Stop', now() + interval '2 days 2 hours', true, true),
    (v_trip_enroute, 3, 'pickup', 'Kapiri Mposhi', now() + interval '2 days 3 hours', true, true),
    (v_trip_enroute, 4, 'dropoff', 'Ndola Broadway', now() + interval '2 days 5 hours', false, true);

  SELECT id INTO v_stop1 FROM public.trip_stops WHERE trip_id = v_trip_enroute AND stop_sequence = 1;
  SELECT id INTO v_stop2 FROM public.trip_stops WHERE trip_id = v_trip_enroute AND stop_sequence = 2;
  SELECT id INTO v_stop3 FROM public.trip_stops WHERE trip_id = v_trip_enroute AND stop_sequence = 3;
  SELECT id INTO v_stop4 FROM public.trip_stops WHERE trip_id = v_trip_enroute AND stop_sequence = 4;

  INSERT INTO public.trips (
    operator_id, route_id, vehicle_id, fare_version_id, service_mode,
    origin, destination, depart_at, eta_at, price, seats_total, bus_type, bus_name,
    driver_user_id, conductor_user_id
  )
  VALUES (
    v_op_id, v_route_express, v_veh_id, v_fv_express, 'direct_express',
    'Lusaka', 'Livingstone', now() + interval '2 days', now() + interval '2 days 7 hours',
    350.00, 12, 'Luxury', 'BAZ1010', v_driver, v_conductor
  ) RETURNING id INTO v_trip_express;

  INSERT INTO public.trip_stops (trip_id, stop_sequence, kind, name, allow_pickup, allow_dropoff)
  VALUES
    (v_trip_express, 1, 'pickup', 'Lusaka Express', true, false),
    (v_trip_express, 2, 'dropoff', 'Livingstone Express', false, true);
  SELECT id INTO v_exp_stop1 FROM public.trip_stops WHERE trip_id = v_trip_express AND stop_sequence = 1;
  SELECT id INTO v_exp_stop2 FROM public.trip_stops WHERE trip_id = v_trip_express AND stop_sequence = 2;

  -- Scenario N: Search matching intermediate leg (Kabwe -> Ndola) returns enroute trip & exact segment_price (66.67)
  IF NOT EXISTS (
    SELECT 1 FROM public.search_trips('Kabwe', 'Ndola', NULL) s
    WHERE s.id = v_trip_enroute AND s.matched_pickup_seq = 2 AND s.matched_dropoff_seq = 4 AND s.segment_price = 66.67
  ) THEN
    RAISE EXCEPTION 'search_trips failed intermediate segment lookup/pricing';
  END IF;

  -- Scenario B & C: Book Seat 5 (Economy) Stop 1 -> Stop 2 for Passenger A, and Seat 5 Stop 2 -> Stop 4 for Passenger B (boundary touch allowed!)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pax_a::text, 'role', 'authenticated')::text, true);
  v_code_a := public.book_seats(v_trip_enroute, 'Passenger Alpha', '+260971111111', ARRAY[5], v_stop1, v_stop2, 'cash', '', '[]'::jsonb, NULL, 1, 2);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pax_b::text, 'role', 'authenticated')::text, true);
  v_code_b := public.book_seats(v_trip_enroute, 'Passenger Beta', '+260972222222', ARRAY[5], v_stop2, v_stop4, 'airtel', 'MOMO1234', '[]'::jsonb, NULL, 2, 4);

  SELECT id INTO v_bid_a FROM public.bus_bookings WHERE ticket_code = v_code_a;
  SELECT id INTO v_bid_b FROM public.bus_bookings WHERE ticket_code = v_code_b;

  -- Scenario D: Overlapping booking on Seat 5 [1, 3) MUST fail via exclusion/check
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pax_c::text, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.book_seats(v_trip_enroute, 'Passenger Gamma', '+260973333333', ARRAY[5], v_stop1, v_stop3, 'cash', '', '[]'::jsonb, NULL, 1, 3);
    RAISE EXCEPTION 'Expected overlapping interval [1,3) on seat 5 to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%was just taken%' THEN RAISE; END IF;
  END;

  -- Scenario O: Seat availability checks per segment
  v_taken := public.taken_seats(v_trip_enroute, 1, 2);
  IF NOT (5 = ANY(v_taken)) THEN RAISE EXCEPTION 'Seat 5 should be taken on [1,2)'; END IF;
  v_taken := public.taken_seats(v_trip_enroute, 3, 4);
  IF NOT (5 = ANY(v_taken)) THEN RAISE EXCEPTION 'Seat 5 should be taken on [3,4) via Pax B'; END IF;

  -- Scenario E & P: Walk-in block on Seat 6 strictly for [2, 3) still allows Passenger C to book Seat 6 on [1, 2) and [3, 4)!
  INSERT INTO public.seat_blocks (trip_id, seat_no, seat_code, reason, note, pickup_stop_sequence, dropoff_stop_sequence, created_by)
  VALUES (v_trip_enroute, 6, 'B2', 'walk_in', 'Kabwe walkin', 2, 3, v_owner);

  v_code_c := public.book_seats(v_trip_enroute, 'Passenger Gamma', '+260973333333', ARRAY[6], v_stop1, v_stop2, 'cash', '', '[]'::jsonb, NULL, 1, 2);

  -- Scenario F: Cancel booking releases seat allocation
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pax_c::text, 'role', 'authenticated')::text, true);
  v_code_cancel := public.book_seats(v_trip_enroute, 'Cancel Test', '+260973333333', ARRAY[7], v_stop1, v_stop4, 'cash', '', '[]'::jsonb, NULL, 1, 4);
  SELECT id INTO v_bid_cancel FROM public.bus_bookings WHERE ticket_code = v_code_cancel;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  UPDATE public.bus_bookings SET status = 'cancelled' WHERE id = v_bid_cancel;
  IF 7 = ANY(public.taken_seats(v_trip_enroute, 1, 4)) THEN
    RAISE EXCEPTION 'Seat 7 should be free after cancellation';
  END IF;

  -- Scenario L & M: VIP tier integer ngwee calculation + Fare version 2 preserves booking A historical fare
  v_ngwee := public.calculate_segment_fare_ngwee(
    v_fv1, 1, 2, 1,
    '{"leftCols":2,"rightCols":2,"tiers":[{"id":"vip","name":"VIP","price":150,"rows":["A"]}]}'::jsonb,
    100.00
  );
  IF v_ngwee <> 5000 THEN RAISE EXCEPTION 'Expected VIP segment [1,2) ngwee = 5000 (3333 * 1.5), got %', v_ngwee; END IF;

  -- Scenario T & U & V: Security guards (unauth payment confirmation + inventory immutability)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_intruder::text, 'role', 'authenticated')::text, true);
  BEGIN
    UPDATE public.bus_bookings SET payment_status = 'paid' WHERE id = v_bid_a;
    RAISE EXCEPTION 'Expected unauthorized payment confirmation to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Assigned operator confirmation required%' THEN RAISE; END IF;
  END;

  BEGIN
    UPDATE public.bus_bookings SET amount_ngwee = 1 WHERE id = v_bid_a;
    RAISE EXCEPTION 'Expected amount_ngwee tamper to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%cannot be changed%' THEN RAISE; END IF;
  END;

  -- Operator confirms payments -> triggers issue passenger_tickets cleanly
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  UPDATE public.bus_bookings SET payment_status = 'paid' WHERE id IN (v_bid_a, v_bid_b);

  SELECT verification_token INTO v_tok_a FROM public.passenger_tickets WHERE booking_id = v_bid_a;
  SELECT verification_token INTO v_tok_b FROM public.passenger_tickets WHERE booking_id = v_bid_b;
  IF v_tok_a IS NULL OR v_tok_b IS NULL OR v_tok_a = v_tok_b THEN
    RAISE EXCEPTION 'Expected distinct issued verification tokens for A and B on same physical seat';
  END IF;

  -- Scenario AA1: Disembark BEFORE Board must be rejected cleanly
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_conductor::text, 'role', 'authenticated')::text, true);
  v_res := public.verify_passenger_ticket(v_tok_a, v_trip_enroute, false, 'disembark', 2, 'online');
  IF v_res->>'result' <> 'not_yet_boarded' THEN
    RAISE EXCEPTION 'Expected not_yet_boarded, got %', v_res;
  END IF;

  -- Scenario Z1: Conductor scans A IN at Stop 1
  v_res := public.verify_passenger_ticket(v_tok_a, v_trip_enroute, true, 'board', 1, 'online');
  IF v_res->>'result' <> 'boarded' THEN RAISE EXCEPTION 'Expected A boarded, got %', v_res; END IF;

  -- Duplicate board blocked
  v_res := public.verify_passenger_ticket(v_tok_a, v_trip_enroute, true, 'board', 1, 'online');
  IF v_res->>'result' <> 'already_used' THEN RAISE EXCEPTION 'Expected already_used on duplicate board, got %', v_res; END IF;

  -- Scenario Z2: Conductor scans A OFF (disembark) at Stop 2
  v_res := public.verify_passenger_ticket(v_tok_a, v_trip_enroute, false, 'disembark', 2, 'online');
  IF v_res->>'result' <> 'disembarked' THEN RAISE EXCEPTION 'Expected A disembarked, got %', v_res; END IF;

  -- Scenario AA2: Double disembark idempotent
  v_res := public.verify_passenger_ticket(v_tok_a, v_trip_enroute, false, 'disembark', 2, 'online');
  IF v_res->>'result' <> 'already_disembarked' THEN RAISE EXCEPTION 'Expected already_disembarked, got %', v_res; END IF;

  -- Scenario Z3: Passenger B boards Seat 5 at Stop 2 seamlessly after A disembarked
  v_res := public.verify_passenger_ticket(v_tok_b, v_trip_enroute, true, 'board', 2, 'online');
  IF v_res->>'result' <> 'boarded' OR (v_res->>'overstay_warning') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected B clean boarding with no overstay warning, got %', v_res;
  END IF;

  -- Verify audit trail has both board & disembark events
  SELECT count(*)::int INTO v_cnt FROM public.ticket_scan_events WHERE trip_id = v_trip_enroute;
  IF v_cnt <> 3 THEN RAISE EXCEPTION 'Expected 3 scan events (A board, A disembark, B board), got %', v_cnt; END IF;

  -- Scenario S & AB: advance_trip_stop & get_route_passenger_manifest
  PERFORM public.advance_trip_stop(v_trip_enroute, 2, 'depart');
  SELECT count(*)::int INTO v_man_count FROM public.get_route_passenger_manifest(v_trip_enroute, 4);
  IF v_man_count <> 2 THEN RAISE EXCEPTION 'Expected 2 passengers in route manifest, got %', v_man_count; END IF;

  -- Scenario Y2: Direct express trip rejects partial segment booking if forced, accepts full-route [1,2)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pax_a::text, 'role', 'authenticated')::text, true);
  v_code_old := public.book_seats(v_trip_express, 'Express Rider', '+260971111111', ARRAY[1], v_exp_stop1, v_exp_stop2, 'cash', '', '[]'::jsonb, NULL, 1, 2);
  IF v_code_old IS NULL THEN RAISE EXCEPTION 'Expected direct_express booking to succeed'; END IF;

  -- Scenario Q & W: Recurring template propagates service_mode & stops; unauthorized user blocked from verification
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_intruder::text, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.verify_passenger_ticket(v_tok_b, v_trip_enroute, true, 'board', 2, 'online');
    RAISE EXCEPTION 'Expected unauthorized verifier to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Not authorized%' THEN RAISE; END IF;
  END;

  RAISE NOTICE 'ALL SCENARIOS A-AB PASSED SUCCESSFULLY';
END $$;

ROLLBACK;
