import { withDbContext } from "../../db/client.js";
import { invalidateTripCaches } from "../trips/trips.service.js";

export async function getDriverTrips(userId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      operator_id: string;
      origin: string;
      destination: string;
      depart_at: string;
      eta_at: string;
      bus_name: string | null;
      bus_type: string;
      seats_total: number;
      status: string;
      live_status: string;
      active_started_at: string | null;
      active_ended_at: string | null;
      gps_latitude: number | null;
      gps_longitude: number | null;
      gps_updated_at: string | null;
      telemetry_heading: number | null;
      telemetry_speed_kmh: number | null;
      telemetry_altitude_m: number | null;
      can_verify: boolean;
      booked_seats: number;
      boarded_count: number;
      total_issued_tickets: number;
      passengers: {
        ticket_code: string;
        passenger_name: string;
        phone: string;
        seats: number;
        seat_codes: string[];
        payment_status: string;
        status: string;
        pickup_name: string | null;
      }[];
    }[]>`
      SELECT
        t.id,
        t.operator_id,
        t.origin,
        t.destination,
        t.depart_at,
        t.eta_at,
        t.bus_name,
        t.bus_type,
        t.seats_total,
        t.status,
        t.live_status,
        t.active_started_at,
        t.active_ended_at,
        t.gps_latitude,
        t.gps_longitude,
        t.gps_updated_at,
        t.telemetry_heading,
        t.telemetry_speed_kmh,
        t.telemetry_altitude_m,
        public.can_verify_trip(t.id) AS can_verify,
        coalesce((SELECT sum(b.seats)::int FROM public.bus_bookings b WHERE b.trip_id = t.id AND b.status <> 'cancelled'), 0) AS booked_seats,
        coalesce((SELECT count(*)::int FROM public.passenger_tickets pt WHERE pt.trip_id = t.id AND pt.used_at IS NOT NULL), 0) AS boarded_count,
        coalesce((SELECT count(*)::int FROM public.passenger_tickets pt WHERE pt.trip_id = t.id), 0) AS total_issued_tickets,
        coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'ticket_code', b.ticket_code,
                'passenger_name', b.passenger_name,
                'phone', b.phone,
                'seats', b.seats,
                'seat_codes', b.seat_codes,
                'payment_status', b.payment_status,
                'status', b.status,
                'pickup_name', p.name
              )
              ORDER BY b.created_at ASC
            )
            FROM public.bus_bookings b
            LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
            WHERE b.trip_id = t.id AND b.status <> 'cancelled'
          ),
          '[]'::jsonb
        ) AS passengers
      FROM public.trips t
      JOIN public.operator_members m ON m.operator_id = t.operator_id
      WHERE m.user_id = ${userId}::uuid
        AND (t.driver_user_id IS NULL OR t.driver_user_id = ${userId}::uuid OR m.role IN ('owner', 'dispatcher', 'conductor'))
      ORDER BY t.depart_at DESC
      LIMIT 50
    `;
    return rows;
  });
}

export async function setDriverTripState(
  userId: string,
  tripId: string,
  action: "start" | "end",
): Promise<{ ok: true }> {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`SELECT public.set_trip_active_state(${tripId}::uuid, ${action})`;
  });
  await invalidateTripCaches(tripId);
  return { ok: true };
}

export async function pushDriverTelemetry(
  userId: string,
  tripId: string,
  input: {
    latitude: number;
    longitude: number;
    heading?: number | null;
    speedKmh?: number | null;
    altitudeM?: number | null;
  },
): Promise<{ ok: true }> {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`
      SELECT public.update_trip_telemetry(
        ${tripId}::uuid,
        ${input.latitude},
        ${input.longitude},
        ${input.heading ?? null},
        ${input.speedKmh ?? null},
        ${input.altitudeM ?? null}
      )
    `;
  });
  return { ok: true };
}
