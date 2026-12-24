-- Migration 0025:
-- Unwrap double/triple-encoded jsonb string scalars in seat_config on trips, vehicles, and schedule_templates
-- caused by passing JSON.stringify() strings to ${val}::jsonb instead of ${val}::text::jsonb.

DO $$
DECLARE
  v_iter int;
BEGIN
  FOR v_iter IN 1..4 LOOP
    UPDATE public.trips
    SET seat_config = (seat_config #>> '{}')::jsonb
    WHERE jsonb_typeof(seat_config) = 'string'
      AND left(btrim(seat_config #>> '{}'), 1) IN ('{', '"');

    UPDATE public.vehicles
    SET seat_config = (seat_config #>> '{}')::jsonb
    WHERE jsonb_typeof(seat_config) = 'string'
      AND left(btrim(seat_config #>> '{}'), 1) IN ('{', '"');

    UPDATE public.schedule_templates
    SET seat_config = (seat_config #>> '{}')::jsonb
    WHERE jsonb_typeof(seat_config) = 'string'
      AND left(btrim(seat_config #>> '{}'), 1) IN ('{', '"');
  END LOOP;
END $$;
