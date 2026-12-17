-- Sessions table for refresh tokens / revocable login sessions + search/lookup performance indexes.

CREATE TABLE IF NOT EXISTS auth.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  refresh_token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth.sessions (user_id);
GRANT ALL ON TABLE auth.sessions TO service_role;

-- Performance indexes for trip search, stop lookups, booking lookups, and operator queries.
CREATE INDEX IF NOT EXISTS trips_scheduled_depart_idx
  ON public.trips (depart_at)
  WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS trip_stops_trip_kind_time_idx
  ON public.trip_stops (trip_id, kind, stop_time);

CREATE INDEX IF NOT EXISTS bus_bookings_trip_status_idx
  ON public.bus_bookings (trip_id, status);

CREATE INDEX IF NOT EXISTS passenger_tickets_booking_idx
  ON public.passenger_tickets (booking_id);

CREATE INDEX IF NOT EXISTS operator_members_user_idx
  ON public.operator_members (user_id);

-- Replace search_trips with an equivalent, index-friendly implementation using CTE aggregation
-- instead of repeated correlated subqueries per row. Preserves exact return signature and filters.
DROP FUNCTION IF EXISTS public.search_trips(text, text, date);
CREATE FUNCTION public.search_trips(_from text, _to text, _date date)
RETURNS TABLE (
  id uuid,
  operator_name text,
  origin text,
  destination text,
  depart_at timestamptz,
  eta_at timestamptz,
  price numeric,
  bus_name text,
  bus_type text,
  seats_left int,
  seats_total int,
  pickups text[],
  dropoffs text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH matched_trips AS (
    SELECT
      t.id,
      o.name AS operator_name,
      t.origin,
      t.destination,
      t.depart_at,
      t.eta_at,
      t.price,
      t.bus_name,
      t.bus_type,
      t.seats_total
    FROM public.trips t
    JOIN public.operators o ON o.id = t.operator_id
    WHERE o.approved
      AND t.status = 'scheduled'
      AND t.depart_at > now()
      AND (coalesce(_from, '') = '' OR t.origin ILIKE '%' || _from || '%')
      AND (coalesce(_to, '') = '' OR t.destination ILIKE '%' || _to || '%')
      AND (_date IS NULL OR (t.depart_at AT TIME ZONE 'Africa/Lusaka')::date = _date)
    ORDER BY t.depart_at
    LIMIT 100
  ),
  seat_counts AS (
    SELECT s.trip_id, count(*)::int AS taken_count
    FROM public.booking_seats s
    JOIN matched_trips mt ON mt.id = s.trip_id
    GROUP BY s.trip_id
  ),
  stop_lists AS (
    SELECT
      ts.trip_id,
      coalesce(array_agg(ts.name ORDER BY ts.stop_time) FILTER (WHERE ts.kind = 'pickup'), '{}') AS pickups,
      coalesce(array_agg(ts.name ORDER BY ts.stop_time) FILTER (WHERE ts.kind = 'dropoff'), '{}') AS dropoffs
    FROM public.trip_stops ts
    JOIN matched_trips mt ON mt.id = ts.trip_id
    GROUP BY ts.trip_id
  )
  SELECT
    mt.id,
    mt.operator_name,
    mt.origin,
    mt.destination,
    mt.depart_at,
    mt.eta_at,
    mt.price,
    mt.bus_name,
    mt.bus_type,
    mt.seats_total - coalesce(sc.taken_count, 0),
    mt.seats_total,
    coalesce(sl.pickups, '{}'),
    coalesce(sl.dropoffs, '{}')
  FROM matched_trips mt
  LEFT JOIN seat_counts sc ON sc.trip_id = mt.id
  LEFT JOIN stop_lists sl ON sl.trip_id = mt.id
  ORDER BY mt.depart_at
$$;

GRANT EXECUTE ON FUNCTION public.search_trips(text, text, date) TO anon, authenticated;
