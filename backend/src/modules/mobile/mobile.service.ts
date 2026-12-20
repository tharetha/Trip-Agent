import { withDbContext } from "../../db/client.js";
import { NotFoundError } from "../../middleware/error-handler.js";
import { executeCrewFmsTransition } from "../operators/fms.service.js";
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
      vehicle_id: string | null;
      bus_name: string | null;
      bus_type: string;
      seats_total: number;
      status: string;
      live_status: string;
      fms_status: string;
      station_arrived_at: string | null;
      start_odometer_km: number | null;
      end_odometer_km: number | null;
      vehicle_odometer_km: number | null;
      distance_km: number | null;
      odometer_variance_flagged: boolean;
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
        t.vehicle_id,
        t.bus_name,
        t.bus_type,
        t.seats_total,
        t.status,
        t.live_status,
        t.fms_status,
        t.station_arrived_at,
        t.start_odometer_km::float8 AS start_odometer_km,
        t.end_odometer_km::float8 AS end_odometer_km,
        v.current_odometer_km::float8 AS vehicle_odometer_km,
        t.distance_km::float8 AS distance_km,
        t.odometer_variance_flagged,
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
      LEFT JOIN public.vehicles v ON v.id = t.vehicle_id
      JOIN public.operator_members m ON m.operator_id = t.operator_id
      WHERE m.user_id = ${userId}::uuid
        AND t.status <> 'draft'
        AND (
          t.driver_user_id = ${userId}::uuid
          OR t.conductor_user_id = ${userId}::uuid
          OR m.role IN ('owner', 'dispatcher')
        )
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

export async function runCrewFmsTransition(
  userId: string,
  input: {
    tripId: string;
    targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED";
    idempotencyKey: string;
    deviceTimestamp: string;
    startOdometerKm?: number;
    endOdometerKm?: number;
    tapLatitude?: number | null;
    tapLongitude?: number | null;
  },
) {
  return executeCrewFmsTransition(userId, input);
}

export async function syncCrewFmsQueue(
  userId: string,
  transitions: {
    tripId: string;
    targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED";
    idempotencyKey: string;
    deviceTimestamp: string;
    startOdometerKm?: number;
    endOdometerKm?: number;
    tapLatitude?: number | null;
    tapLongitude?: number | null;
  }[],
) {
  const ordered = [...transitions].sort((a, b) => a.deviceTimestamp.localeCompare(b.deviceTimestamp));
  const syncedKeys: string[] = [];
  for (const t of ordered) {
    try {
      await executeCrewFmsTransition(userId, t);
      syncedKeys.push(t.idempotencyKey);
    } catch {
      break;
    }
  }
  return { syncedKeys };
}

export async function reportCrewEmergencyBreakdown(
  userId: string,
  tripId: string,
  input: {
    issueCategory: string;
    description: string;
    odometerKm?: number;
    tapLatitude?: number | null;
    tapLongitude?: number | null;
  },
) {
  return withDbContext({ role: "service_role" }, async (tx) => {
    // const tRows = await tx<{ operator_id: string; vehicle_id: string | null; origin: string; destination: string }[]>`
    //   SELECT operator_id, vehicle_id, origin, destination FROM public.trips
    //   WHERE id = ${tripId}::uuid LIMIT 1
    // `;
    // const trip = tRows[0];
    // if (!trip || !trip.vehicle_id) throw new NotFoundError("Assigned trip/vehicle not found");
    const tRows = await tx<{ id: string; operator_id: string; vehicle_id: string | null; origin: string; destination: string }[]>`
      SELECT id, operator_id, vehicle_id, origin, destination FROM public.trips
      WHERE id = ${tripId}::uuid LIMIT 1
    `;
    const trip = tRows[0];
    if (!trip || !trip.vehicle_id) throw new NotFoundError("Assigned trip/vehicle not found");


    const recRows = await tx<{ id: string }[]>`
      INSERT INTO public.maintenance_records (
        operator_id, vehicle_id, trip_id, record_kind, issue_category,
        description, odometer_km, status, reported_by
      )
      VALUES (
        ${trip.operator_id}::uuid, ${trip.vehicle_id}::uuid, ${trip.id}::uuid,
        'emergency_alert', ${input.issueCategory}, ${input.description || null},
        ${input.odometerKm ?? null}, 'open', ${userId}::uuid
      )
      RETURNING id
    `;

    await tx`UPDATE public.vehicles SET fleet_status = 'IN_MAINTENANCE' WHERE id = ${trip.vehicle_id}::uuid`;
    await tx`
      INSERT INTO public.dispatch_messages (trip_id, operator_id, sender_id, sender_role, message)
      VALUES (
        ${trip.id}::uuid, ${trip.operator_id}::uuid, ${userId}::uuid, 'driver',
        ${`EMERGENCY BREAKDOWN (${input.issueCategory}): ${input.description || 'Immediate dispatch assistance needed'}`}
      )
    `;
    await tx`
      INSERT INTO public.bus_status_audit_logs (
        operator_id, vehicle_id, trip_id, from_status, to_status,
        odometer_km, tap_latitude, tap_longitude, is_override, reason_code, notes, actor_user_id, actor_role
      )
      VALUES (
        ${trip.operator_id}::uuid, ${trip.vehicle_id}::uuid, ${trip.id}::uuid,
        'EN_ROUTE', 'IN_MAINTENANCE', ${input.odometerKm ?? null},
        ${input.tapLatitude ?? null}, ${input.tapLongitude ?? null}, true,
        'emergency_breakdown', ${input.description || null}, ${userId}::uuid, 'driver'
      )
    `;
    const rec = recRows[0];
    if (!rec) throw new Error("Failed to create maintenance record");
    return { ok: true, recordId: rec.id };
    //return { ok: true, recordId: recRows[0].id };
  });
}
