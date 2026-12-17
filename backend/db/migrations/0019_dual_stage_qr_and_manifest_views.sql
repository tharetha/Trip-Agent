-- Migration 0019:
-- 1) Dual-stage QR verification (board + mandatory disembark for enroute_segmented)
-- 2) Append-only ticket_scan_events audit log + overstay detection
-- 3) Stop progression RPC (advance_trip_stop) & stop-by-stop Route Passenger Manifest

-- 1. Extend passenger_tickets with boarding & disembarkation timestamps and stop bounds
ALTER TABLE public.passenger_tickets
  ADD COLUMN IF NOT EXISTS pickup_stop_sequence int,
  ADD COLUMN IF NOT EXISTS dropoff_stop_sequence int,
  ADD COLUMN IF NOT EXISTS boarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS boarded_by uuid,
  ADD COLUMN IF NOT EXISTS disembarked_at timestamptz,
  ADD COLUMN IF NOT EXISTS disembarked_by uuid,
  ADD COLUMN IF NOT EXISTS boarding_status text NOT NULL DEFAULT 'issued'
    CHECK (boarding_status IN ('issued', 'boarded', 'disembarked', 'no_show', 'overstay'));

UPDATE public.passenger_tickets pt
SET
  pickup_stop_sequence = coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1),
  dropoff_stop_sequence = coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2),
  boarded_at = coalesce(pt.boarded_at, pt.used_at),
  boarded_by = coalesce(pt.boarded_by, pt.used_by),
  boarding_status = CASE WHEN pt.used_at IS NOT NULL THEN 'boarded' ELSE 'issued' END
FROM public.bus_bookings b
WHERE b.id = pt.booking_id
  AND (pt.pickup_stop_sequence IS NULL OR pt.dropoff_stop_sequence IS NULL);

-- 2. Append-only scan audit log
CREATE TABLE IF NOT EXISTS public.ticket_scan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passenger_ticket_id uuid NOT NULL REFERENCES public.passenger_tickets(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  staff_user_id uuid NOT NULL,
  scan_action text NOT NULL CHECK (scan_action IN ('board', 'disembark')),
  stop_sequence int,
  scan_source text NOT NULL DEFAULT 'online' CHECK (scan_source IN ('online', 'offline_sync')),
  scanned_at timestamptz NOT NULL DEFAULT now(),
  notes text
);

CREATE INDEX IF NOT EXISTS ticket_scan_events_ticket_idx ON public.ticket_scan_events (passenger_ticket_id, scanned_at DESC);
CREATE INDEX IF NOT EXISTS ticket_scan_events_trip_idx ON public.ticket_scan_events (trip_id, scanned_at DESC);

GRANT SELECT ON public.ticket_scan_events TO authenticated;
GRANT ALL ON public.ticket_scan_events TO service_role;
ALTER TABLE public.ticket_scan_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "assigned crew and owners read scan events" ON public.ticket_scan_events
  FOR SELECT TO authenticated
  USING (
    public.can_verify_trip(trip_id)
    OR public.is_trip_member(trip_id)
    OR public.has_role(auth.uid(), 'admin')
  );

CREATE POLICY "service_role bypass scan events" ON public.ticket_scan_events
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 3. Update sync_customer_ticket_events() to copy segment sequences and promote seat_allocations on payment
CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.booking_activity(booking_id, kind, message)
    VALUES (
      NEW.id,
      'booking',
      CASE
        WHEN NEW.hold_expires_at IS NOT NULL THEN 'Booking received. Confirm Mobile Money payment within 15 minutes to keep your seats.'
        ELSE 'Booking received. Payment awaits operator confirmation.'
      END
    );
  ELSE
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      INSERT INTO public.booking_activity(booking_id, kind, message)
      VALUES (
        NEW.id,
        CASE
          WHEN NEW.payment_status = 'paid' THEN 'ticket_confirmation'
          WHEN NEW.payment_status = 'refunded' THEN 'refund'
          ELSE 'payment'
        END,
        CASE
          WHEN NEW.payment_status = 'paid' THEN 'Payment confirmed. Digital tickets are ready.'
          WHEN NEW.payment_status = 'refunded' THEN 'Operator marked your payment as refunded. Contact them for the transfer details.'
          ELSE 'Payment status changed to ' || NEW.payment_status || '.'
        END
      );
    END IF;
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      INSERT INTO public.booking_activity(booking_id, kind, message)
      VALUES (NEW.id, 'cancellation', 'Your booking was cancelled. Any issued tickets are no longer valid.');
    END IF;
  END IF;

  IF NEW.payment_status = 'paid' AND NEW.status <> 'cancelled' THEN
    UPDATE public.seat_allocations
    SET allocation_status = 'confirmed',
        expires_at = NULL
    WHERE booking_id = NEW.id
      AND allocation_status = 'held';

    INSERT INTO public.passenger_tickets(
      booking_id, trip_id, seat_no, seat_code, passenger_name, passenger_phone,
      pickup_stop_sequence, dropoff_stop_sequence, used_at, boarded_at, boarding_status
    )
    SELECT
      NEW.id,
      NEW.trip_id,
      s.seat_no,
      s.seat_code,
      coalesce(
        (
          SELECT nullif(trim(p->>'name'), '')
          FROM jsonb_array_elements(coalesce(NEW.passengers, '[]'::jsonb)) p
          WHERE (p->>'seatNo')::int = s.seat_no
          LIMIT 1
        ),
        NEW.passenger_name
      ),
      (
        SELECT nullif(trim(p->>'phone'), '')
        FROM jsonb_array_elements(coalesce(NEW.passengers, '[]'::jsonb)) p
        WHERE (p->>'seatNo')::int = s.seat_no
        LIMIT 1
      ),
      coalesce(NEW.pickup_stop_sequence, 1),
      coalesce(NEW.dropoff_stop_sequence, 2),
      CASE WHEN NEW.status = 'boarded' THEN now() END,
      CASE WHEN NEW.status = 'boarded' THEN now() END,
      CASE WHEN NEW.status = 'boarded' THEN 'boarded' ELSE 'issued' END
    FROM public.booking_seats s
    WHERE s.booking_id = NEW.id
    ON CONFLICT (booking_id, seat_no) DO NOTHING;
  END IF;

  IF NEW.status = 'boarded' THEN
    UPDATE public.passenger_tickets
    SET used_at = coalesce(used_at, now()),
        used_by = coalesce(used_by, auth.uid()),
        boarded_at = coalesce(boarded_at, now()),
        boarded_by = coalesce(boarded_by, auth.uid()),
        boarding_status = CASE WHEN boarding_status = 'issued' THEN 'boarded' ELSE boarding_status END
    WHERE booking_id = NEW.id;
  END IF;

  RETURN NEW;
END $$;

-- 4. Dual-stage QR Verification RPC (supports _action = 'board' | 'disembark', plus backwards-compatible _board flag)
DROP FUNCTION IF EXISTS public.verify_passenger_ticket(text, uuid, boolean);
CREATE FUNCTION public.verify_passenger_ticket(
  _token text,
  _trip uuid,
  _board boolean DEFAULT false,
  _action text DEFAULT NULL,
  _stop_sequence int DEFAULT NULL,
  _scan_source text DEFAULT 'online'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pt public.passenger_tickets;
  b public.bus_bookings;
  t public.trips;
  p_name text;
  d_name text;
  v_action text;
  v_overstay_passenger text;
  v_active_stop int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_verify_trip(_trip) THEN
    RAISE EXCEPTION 'Not authorized to verify this trip';
  END IF;
  IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('result', 'invalid');
  END IF;

  v_action := CASE
    WHEN _action IN ('board', 'disembark') THEN _action
    WHEN _board THEN 'board'
    ELSE 'inspect'
  END;

  SELECT * INTO pt FROM public.passenger_tickets WHERE verification_token = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'invalid'); END IF;
  IF pt.trip_id <> _trip THEN RETURN jsonb_build_object('result', 'wrong_trip'); END IF;

  SELECT * INTO t FROM public.trips WHERE id = _trip FOR SHARE;
  SELECT * INTO b FROM public.bus_bookings WHERE id = pt.booking_id FOR UPDATE;
  SELECT * INTO pt FROM public.passenger_tickets WHERE id = pt.id FOR UPDATE;

  IF b.status = 'cancelled' OR t.status = 'cancelled' THEN
    RETURN jsonb_build_object('result', 'cancelled');
  END IF;
  IF b.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('result', 'unpaid');
  END IF;
  IF now() > t.eta_at + interval '12 hours' THEN
    RETURN jsonb_build_object('result', 'expired');
  END IF;

  SELECT name INTO p_name FROM public.trip_stops
  WHERE trip_id = _trip AND (id = b.pickup_stop_id OR stop_sequence = pt.pickup_stop_sequence)
  ORDER BY (id = b.pickup_stop_id) DESC LIMIT 1;

  SELECT name INTO d_name FROM public.trip_stops
  WHERE trip_id = _trip AND (id = b.dropoff_stop_id OR stop_sequence = pt.dropoff_stop_sequence)
  ORDER BY (id = b.dropoff_stop_id) DESC LIMIT 1;

  v_active_stop := coalesce(_stop_sequence, t.current_stop_sequence, pt.pickup_stop_sequence, 1);

  IF v_action = 'inspect' THEN
    RETURN jsonb_build_object(
      'result', CASE
        WHEN pt.disembarked_at IS NOT NULL THEN 'already_disembarked'
        WHEN pt.boarded_at IS NOT NULL THEN 'already_boarded'
        ELSE 'valid'
      END,
      'passenger', pt.passenger_name,
      'seat', pt.seat_no,
      'seat_code', coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)),
      'reference', b.ticket_code,
      'payment_method', b.payment_method,
      'origin', coalesce(p_name, t.origin),
      'destination', coalesce(d_name, t.destination),
      'depart_at', t.depart_at,
      'service_mode', t.service_mode,
      'boarding_status', pt.boarding_status,
      'pickup_stop_sequence', coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1),
      'dropoff_stop_sequence', coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2),
      'boarded_at', pt.boarded_at,
      'disembarked_at', pt.disembarked_at
    );
  END IF;

  IF v_action = 'board' THEN
    IF pt.disembarked_at IS NOT NULL THEN
      RETURN jsonb_build_object('result', 'already_disembarked', 'disembarked_at', pt.disembarked_at);
    END IF;
    IF pt.boarded_at IS NOT NULL OR pt.used_at IS NOT NULL THEN
      RETURN jsonb_build_object('result', 'already_used', 'used_at', coalesce(pt.boarded_at, pt.used_at));
    END IF;

    -- Check if an earlier segment passenger on the same physical seat failed to scan off before this pickup stop
    IF t.service_mode = 'enroute_segmented' THEN
      SELECT prev.passenger_name INTO v_overstay_passenger
      FROM public.passenger_tickets prev
      WHERE prev.trip_id = _trip
        AND prev.seat_no = pt.seat_no
        AND prev.id <> pt.id
        AND prev.boarded_at IS NOT NULL
        AND prev.disembarked_at IS NULL
        AND coalesce(prev.dropoff_stop_sequence, 2) <= coalesce(pt.pickup_stop_sequence, 1)
      LIMIT 1;

      IF v_overstay_passenger IS NOT NULL THEN
        UPDATE public.passenger_tickets
        SET boarding_status = 'overstay'
        WHERE trip_id = _trip
          AND seat_no = pt.seat_no
          AND id <> pt.id
          AND boarded_at IS NOT NULL
          AND disembarked_at IS NULL
          AND coalesce(dropoff_stop_sequence, 2) <= coalesce(pt.pickup_stop_sequence, 1);
      END IF;
    END IF;

    UPDATE public.passenger_tickets
    SET boarded_at = now(),
        boarded_by = auth.uid(),
        used_at = coalesce(used_at, now()),
        used_by = coalesce(used_by, auth.uid()),
        boarding_status = 'boarded'
    WHERE id = pt.id;

    INSERT INTO public.ticket_scan_events (
      passenger_ticket_id, trip_id, staff_user_id, scan_action, stop_sequence, scan_source, notes
    )
    VALUES (
      pt.id, _trip, auth.uid(), 'board', v_active_stop,
      coalesce(nullif(_scan_source, ''), 'online'),
      CASE WHEN v_overstay_passenger IS NOT NULL THEN 'Prior passenger overstay flagged: ' || v_overstay_passenger ELSE NULL END
    );

    IF NOT EXISTS (SELECT 1 FROM public.passenger_tickets WHERE booking_id = b.id AND boarded_at IS NULL) THEN
      UPDATE public.bus_bookings SET status = 'boarded' WHERE id = b.id;
    END IF;

    RETURN jsonb_build_object(
      'result', 'boarded',
      'passenger', pt.passenger_name,
      'seat', pt.seat_no,
      'seat_code', coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)),
      'reference', b.ticket_code,
      'payment_method', b.payment_method,
      'origin', coalesce(p_name, t.origin),
      'destination', coalesce(d_name, t.destination),
      'depart_at', t.depart_at,
      'service_mode', t.service_mode,
      'boarding_status', 'boarded',
      'pickup_stop_sequence', coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1),
      'dropoff_stop_sequence', coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2),
      'overstay_warning', v_overstay_passenger
    );
  END IF;

  -- v_action = 'disembark'
  IF pt.boarded_at IS NULL AND pt.used_at IS NULL THEN
    RETURN jsonb_build_object(
      'result', 'not_yet_boarded',
      'passenger', pt.passenger_name,
      'seat', pt.seat_no,
      'seat_code', coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config))
    );
  END IF;
  IF pt.disembarked_at IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'already_disembarked', 'disembarked_at', pt.disembarked_at);
  END IF;

  UPDATE public.passenger_tickets
  SET disembarked_at = now(),
      disembarked_by = auth.uid(),
      boarding_status = 'disembarked'
  WHERE id = pt.id;

  -- Mark only this seat's allocation as disembarked so downstream audit & remaining segments stay accurate
  UPDATE public.seat_allocations
  SET allocation_status = 'disembarked'
  WHERE booking_id = pt.booking_id
    AND seat_no = pt.seat_no
    AND allocation_status IN ('held', 'confirmed');

  INSERT INTO public.ticket_scan_events (
    passenger_ticket_id, trip_id, staff_user_id, scan_action, stop_sequence, scan_source
  )
  VALUES (
    pt.id, _trip, auth.uid(), 'disembark', coalesce(_stop_sequence, t.current_stop_sequence, pt.dropoff_stop_sequence),
    coalesce(nullif(_scan_source, ''), 'online')
  );

  INSERT INTO public.booking_activity (booking_id, kind, message)
  VALUES (
    b.id,
    'disembarked',
    'Seat ' || coalesce(pt.seat_code, pt.seat_no::text) || ' disembarkation verified at ' || coalesce(d_name, t.destination) || '.'
  );

  RETURN jsonb_build_object(
    'result', 'disembarked',
    'passenger', pt.passenger_name,
    'seat', pt.seat_no,
    'seat_code', coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)),
    'reference', b.ticket_code,
    'payment_method', b.payment_method,
    'origin', coalesce(p_name, t.origin),
    'destination', coalesce(d_name, t.destination),
    'depart_at', t.depart_at,
    'service_mode', t.service_mode,
    'boarding_status', 'disembarked',
    'pickup_stop_sequence', coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1),
    'dropoff_stop_sequence', coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2)
  );
END $$;

REVOKE EXECUTE ON FUNCTION public.verify_passenger_ticket(text, uuid, boolean, text, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_passenger_ticket(text, uuid, boolean, text, int, text) TO authenticated;

-- 5. Stop progression RPC (operator / assigned crew records actual arrival or departure at a stop)
CREATE OR REPLACE FUNCTION public.advance_trip_stop(
  _trip uuid,
  _stop_sequence int,
  _event text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_seq int;
  v_mode text;
  v_overstay_count int := 0;
  v_stop record;
BEGIN
  IF auth.uid() IS NULL OR (NOT public.is_trip_member(_trip) AND NOT public.has_role(auth.uid(), 'admin')) THEN
    RAISE EXCEPTION 'Not authorized to update trip stop progression';
  END IF;
  IF _event NOT IN ('arrive', 'depart', 'skip') THEN
    RAISE EXCEPTION 'Invalid stop progression event';
  END IF;

  SELECT service_mode INTO v_mode FROM public.trips WHERE id = _trip FOR UPDATE;
  IF v_mode IS NULL THEN
    RAISE EXCEPTION 'Trip not found';
  END IF;

  SELECT max(stop_sequence) INTO v_max_seq FROM public.trip_stops WHERE trip_id = _trip;

  SELECT * INTO v_stop FROM public.trip_stops
  WHERE trip_id = _trip AND stop_sequence = _stop_sequence
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip stop sequence % not found', _stop_sequence;
  END IF;

  IF _event = 'arrive' THEN
    UPDATE public.trip_stops
    SET actual_arrival_at = coalesce(actual_arrival_at, now()),
        stop_status = 'arrived'
    WHERE id = v_stop.id;

    UPDATE public.trips
    SET current_stop_sequence = _stop_sequence,
        active_started_at = coalesce(active_started_at, now()),
        live_status = CASE WHEN _stop_sequence >= coalesce(v_max_seq, 2) THEN 'arrived' ELSE 'departed' END,
        active_ended_at = CASE WHEN _stop_sequence >= coalesce(v_max_seq, 2) THEN now() ELSE active_ended_at END
    WHERE id = _trip;
  ELSIF _event = 'depart' THEN
    UPDATE public.trip_stops
    SET actual_arrival_at = coalesce(actual_arrival_at, now()),
        actual_departure_at = coalesce(actual_departure_at, now()),
        stop_status = 'departed'
    WHERE id = v_stop.id;

    UPDATE public.trips
    SET current_stop_sequence = least(coalesce(v_max_seq, _stop_sequence), _stop_sequence + 1),
        active_started_at = coalesce(active_started_at, now()),
        live_status = 'departed'
    WHERE id = _trip;

    -- Flag overstay if bus departs a stop where enroute passengers were supposed to disembark without scanning off
    IF v_mode = 'enroute_segmented' THEN
      WITH flagged AS (
        UPDATE public.passenger_tickets
        SET boarding_status = 'overstay'
        WHERE trip_id = _trip
          AND boarded_at IS NOT NULL
          AND disembarked_at IS NULL
          AND boarding_status = 'boarded'
          AND coalesce(dropoff_stop_sequence, 2) <= _stop_sequence
        RETURNING id
      )
      SELECT count(*)::int INTO v_overstay_count FROM flagged;
    END IF;
  ELSE
    UPDATE public.trip_stops
    SET stop_status = 'skipped'
    WHERE id = v_stop.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tripId', _trip,
    'stopSequence', _stop_sequence,
    'event', _event,
    'overstayFlagged', v_overstay_count
  );
END $$;

REVOKE EXECUTE ON FUNCTION public.advance_trip_stop(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_trip_stop(uuid, int, text) TO authenticated;

-- 6. Stop-by-stop Route Passenger Manifest RPC
CREATE OR REPLACE FUNCTION public.get_route_passenger_manifest(
  _trip uuid,
  _stop_sequence int DEFAULT NULL
)
RETURNS TABLE (
  ticket_id uuid,
  booking_id uuid,
  ticket_code text,
  seat_no int,
  seat_code text,
  passenger_name text,
  passenger_phone text,
  payment_method text,
  payment_status text,
  pickup_stop_sequence int,
  dropoff_stop_sequence int,
  pickup_stop_name text,
  dropoff_stop_name text,
  boarding_status text,
  boarded_at timestamptz,
  disembarked_at timestamptz,
  manifest_bucket text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pt.id AS ticket_id,
    pt.booking_id,
    b.ticket_code,
    pt.seat_no,
    coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)) AS seat_code,
    pt.passenger_name,
    coalesce(pt.passenger_phone, b.phone) AS passenger_phone,
    b.payment_method,
    b.payment_status,
    coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1) AS pickup_stop_sequence,
    coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2) AS dropoff_stop_sequence,
    coalesce(ps.name, t.origin) AS pickup_stop_name,
    coalesce(ds.name, t.destination) AS dropoff_stop_name,
    pt.boarding_status,
    pt.boarded_at,
    pt.disembarked_at,
    CASE
      WHEN pt.disembarked_at IS NOT NULL THEN 'disembarked'
      WHEN pt.boarding_status = 'overstay' THEN 'overstay'
      WHEN _stop_sequence IS NOT NULL AND pt.boarded_at IS NOT NULL AND coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2) = _stop_sequence THEN 'due_to_disembark'
      WHEN _stop_sequence IS NOT NULL AND pt.boarded_at IS NOT NULL AND coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2) < _stop_sequence THEN 'overstay'
      WHEN pt.boarded_at IS NOT NULL THEN 'onboard'
      WHEN _stop_sequence IS NOT NULL AND coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1) = _stop_sequence THEN 'due_to_board'
      ELSE 'awaiting_boarding'
    END AS manifest_bucket
  FROM public.passenger_tickets pt
  JOIN public.bus_bookings b ON b.id = pt.booking_id
  JOIN public.trips t ON t.id = pt.trip_id
  LEFT JOIN public.trip_stops ps ON ps.trip_id = pt.trip_id AND ps.stop_sequence = coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1)
  LEFT JOIN public.trip_stops ds ON ds.trip_id = pt.trip_id AND ds.stop_sequence = coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2)
  WHERE pt.trip_id = _trip
    AND b.status <> 'cancelled'
    AND (public.can_verify_trip(_trip) OR public.is_trip_member(_trip) OR public.has_role(auth.uid(), 'admin'))
  ORDER BY pt.seat_no ASC, coalesce(pt.pickup_stop_sequence, 1) ASC
$$;

REVOKE EXECUTE ON FUNCTION public.get_route_passenger_manifest(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_route_passenger_manifest(uuid, int) TO authenticated;
