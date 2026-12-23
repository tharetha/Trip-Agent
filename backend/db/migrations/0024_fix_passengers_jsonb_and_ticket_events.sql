-- Migration 0024:
-- Fix double-encoded jsonb string scalars in bus_bookings.passengers (caused by ::jsonb on JSON.stringify string)
-- and harden sync_customer_ticket_events() so cash confirmation & QR ticket generation never fail on scalar jsonb.

UPDATE public.bus_bookings
SET passengers = (passengers #>> '{}')::jsonb
WHERE jsonb_typeof(passengers) = 'string'
  AND left(btrim(passengers #>> '{}'), 1) = '[';

CREATE OR REPLACE FUNCTION public.sync_customer_ticket_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_passengers jsonb;
BEGIN
  v_passengers := CASE
    WHEN jsonb_typeof(NEW.passengers) = 'array' THEN NEW.passengers
    WHEN jsonb_typeof(NEW.passengers) = 'string' AND left(btrim(NEW.passengers #>> '{}'), 1) = '['
      THEN (NEW.passengers #>> '{}')::jsonb
    ELSE '[]'::jsonb
  END;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.booking_activity(booking_id, kind, message)
    VALUES (
      NEW.id,
      'booking',
      CASE
        WHEN NEW.hold_expires_at IS NOT NULL THEN 'Booking received. Confirm Mobile Money payment within 15 minutes to keep your seats.'
        ELSE 'Booking received. Pay at the Dispatcher desk (ahead of trip or at boarding) to unlock your QR pass.'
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
          WHEN NEW.payment_status = 'paid' THEN 'Payment confirmed. Digital QR tickets are ready.'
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
          FROM jsonb_array_elements(v_passengers) p
          WHERE (p->>'seatNo')::int = s.seat_no
          LIMIT 1
        ),
        NEW.passenger_name
      ),
      (
        SELECT nullif(trim(p->>'phone'), '')
        FROM jsonb_array_elements(v_passengers) p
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
END $function$;
