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
      origin_dispatcher_id: string | null;
      destination_dispatcher_id: string | null;
      halfway_handed_over_at: string | null;
      service_mode: string;
      current_stop_sequence: number;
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
      trip_stops: {
        stop_sequence: number;
        name: string;
        stop_status: string;
        actual_arrival_at: string | null;
        actual_departure_at: string | null;
      }[];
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
        t.origin_dispatcher_id,
        t.destination_dispatcher_id,
        t.halfway_handed_over_at,
        t.service_mode,
        t.current_stop_sequence,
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
                'stop_sequence', coalesce(ts.stop_sequence, 1),
                'name', ts.name,
                'stop_status', coalesce(ts.stop_status, 'upcoming'),
                'actual_arrival_at', ts.actual_arrival_at,
                'actual_departure_at', ts.actual_departure_at
              )
              ORDER BY coalesce(ts.stop_sequence, 999) ASC, ts.stop_time ASC NULLS LAST
            )
            FROM public.trip_stops ts
            WHERE ts.trip_id = t.id
          ),
          '[]'::jsonb
        ) AS trip_stops,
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
        AND m.is_active = true
        AND t.status <> 'draft'
        AND (
          t.driver_user_id = ${userId}::uuid
          OR t.conductor_user_id = ${userId}::uuid
          OR t.origin_dispatcher_id = ${userId}::uuid
          OR t.destination_dispatcher_id = ${userId}::uuid
          OR (m.role = 'dispatcher' AND t.origin_dispatcher_id IS NULL AND t.destination_dispatcher_id IS NULL)
          OR m.role = 'owner'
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

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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
): Promise<{ ok: true; handedOver?: boolean; unauthorizedStopAlert?: boolean }> {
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

  // Check halfway handover threshold & 30-min unauthorized stop detection
  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{
      id: string;
      operator_id: string;
      origin: string;
      destination: string;
      bus_name: string | null;
      fms_status: string;
      depart_at: string;
      eta_at: string;
      active_started_at: string | null;
      origin_dispatcher_id: string | null;
      destination_dispatcher_id: string | null;
      halfway_handed_over_at: string | null;
      gps_stationary_since: string | null;
      last_stationary_lat: number | null;
      last_stationary_lng: number | null;
      unauthorized_stop_alerted_at: string | null;
    }[]>`
      SELECT
        id, operator_id, origin, destination, bus_name, fms_status,
        depart_at, eta_at, active_started_at,
        origin_dispatcher_id, destination_dispatcher_id, halfway_handed_over_at,
        gps_stationary_since, last_stationary_lat, last_stationary_lng, unauthorized_stop_alerted_at
      FROM public.trips
      WHERE id = ${tripId}::uuid
      LIMIT 1
    `;
    const tr = rows[0];
    if (!tr || tr.fms_status !== "EN_ROUTE") return { ok: true as const };

    let handedOver = false;
    let unauthorizedStopAlert = false;

    // 1. Halfway handover threshold (time elapsed >= 50% of scheduled trip duration)
    if (!tr.halfway_handed_over_at && tr.destination_dispatcher_id) {
      const startMs = new Date(tr.active_started_at ?? tr.depart_at).getTime();
      const totalMs = Math.max(10 * 60_000, new Date(tr.eta_at).getTime() - new Date(tr.depart_at).getTime());
      if (Date.now() - startMs >= totalMs * 0.5) {
        handedOver = true;
        await tx`
          UPDATE public.trips
          SET halfway_handed_over_at = now()
          WHERE id = ${tripId}::uuid AND halfway_handed_over_at IS NULL
        `;
        await tx`
          INSERT INTO public.dispatch_messages (
            trip_id, operator_id, sender_id, sender_role, message, message_kind, target_dispatcher_id
          )
          VALUES (
            ${tripId}::uuid, ${tr.operator_id}::uuid, ${userId}::uuid, 'system',
            ${`HALFWAY HANDOVER: ${tr.bus_name || "Bus"} (${tr.origin} → ${tr.destination}) has passed the halfway threshold and is now assigned to the Destination Dispatcher.`},
            'handover',
            ${tr.destination_dispatcher_id}::uuid
          )
        `;
      }
    }

    // 2. Unauthorized stop detection: stationary within 150m (or speed <= 5 km/h) for >= 30 minutes
    const isMoving =
      (input.speedKmh !== null && input.speedKmh !== undefined && input.speedKmh > 5) ||
      (tr.last_stationary_lat !== null &&
        tr.last_stationary_lng !== null &&
        haversineMeters(tr.last_stationary_lat, tr.last_stationary_lng, input.latitude, input.longitude) > 150);

    if (isMoving || !tr.gps_stationary_since) {
      await tx`
        UPDATE public.trips
        SET gps_stationary_since = now(),
            last_stationary_lat = ${input.latitude},
            last_stationary_lng = ${input.longitude}
        WHERE id = ${tripId}::uuid
      `;
    } else {
      const stoppedMs = Date.now() - new Date(tr.gps_stationary_since).getTime();
      const cooldownMs = tr.unauthorized_stop_alerted_at
        ? Date.now() - new Date(tr.unauthorized_stop_alerted_at).getTime()
        : Number.POSITIVE_INFINITY;

      if (stoppedMs >= 30 * 60_000 && cooldownMs >= 30 * 60_000) {
        // Check proximity to any authorized terminal stop coordinates (1 km radius)
        const nearStopRows = await tx<{ lat: number; lng: number }[]>`
          SELECT tm.latitude AS lat, tm.longitude AS lng
          FROM public.trip_stops ts
          JOIN public.terminals tm ON tm.id = ts.terminal_id
          WHERE ts.trip_id = ${tripId}::uuid
            AND tm.latitude IS NOT NULL
            AND tm.longitude IS NOT NULL
        `;
        const atAuthorizedStop = nearStopRows.some(
          (st) => haversineMeters(st.lat, st.lng, input.latitude, input.longitude) <= 1000,
        );

        if (!atAuthorizedStop) {
          unauthorizedStopAlert = true;
          const activeDispatcher = tr.halfway_handed_over_at
            ? tr.destination_dispatcher_id ?? tr.origin_dispatcher_id
            : tr.origin_dispatcher_id ?? tr.destination_dispatcher_id;
          const minsStopped = Math.round(stoppedMs / 60_000);

          await tx`
            UPDATE public.trips SET unauthorized_stop_alerted_at = now()
            WHERE id = ${tripId}::uuid
          `;
          await tx`
            INSERT INTO public.dispatch_messages (
              trip_id, operator_id, sender_id, sender_role, message, message_kind,
              target_dispatcher_id, escalated_to_operator, escalated_at
            )
            VALUES (
              ${tripId}::uuid, ${tr.operator_id}::uuid, ${userId}::uuid, 'system',
              ${`UNAUTHORISED STOP ALERT: ${tr.bus_name || "Bus"} (${tr.origin} → ${tr.destination}) has been stopped for ${minsStopped} min at (${input.latitude.toFixed(4)}, ${input.longitude.toFixed(4)}). Please call or message the driver/conductor immediately.`},
              'unauthorized_stop',
              ${activeDispatcher}::uuid,
              true,
              now()
            )
          `;
        }
      }
    }

    return { ok: true as const, handedOver, unauthorizedStopAlert };
  });
}

export async function sendCrewEmergencyMessage(
  userId: string,
  tripId: string,
  input: { message: string; tapLatitude?: number | null; tapLongitude?: number | null },
) {
  return withDbContext({ role: "service_role" }, async (tx) => {
    const tRows = await tx<{
      id: string;
      operator_id: string;
      origin: string;
      destination: string;
      bus_name: string | null;
      origin_dispatcher_id: string | null;
      destination_dispatcher_id: string | null;
      halfway_handed_over_at: string | null;
    }[]>`
      SELECT
        id, operator_id, origin, destination, bus_name,
        origin_dispatcher_id, destination_dispatcher_id, halfway_handed_over_at
      FROM public.trips
      WHERE id = ${tripId}::uuid
      LIMIT 1
    `;
    const trip = tRows[0];
    if (!trip) throw new NotFoundError("Trip not found");

    const activeDispatcher = trip.halfway_handed_over_at
      ? trip.destination_dispatcher_id ?? trip.origin_dispatcher_id
      : trip.origin_dispatcher_id ?? trip.destination_dispatcher_id;

    const locText =
      input.tapLatitude !== undefined &&
      input.tapLatitude !== null &&
      input.tapLongitude !== undefined &&
      input.tapLongitude !== null
        ? ` [GPS: ${input.tapLatitude.toFixed(4)}, ${input.tapLongitude.toFixed(4)}]`
        : "";

    const inserted = await tx<{ id: string }[]>`
      INSERT INTO public.dispatch_messages (
        trip_id, operator_id, sender_id, sender_role, message, message_kind,
        target_dispatcher_id, escalated_to_operator, escalated_at
      )
      VALUES (
        ${trip.id}::uuid, ${trip.operator_id}::uuid, ${userId}::uuid, 'driver',
        ${`EMERGENCY (${trip.bus_name || "Bus"}): ${input.message}${locText}`},
        'emergency',
        ${activeDispatcher}::uuid,
        true,
        now()
      )
      RETURNING id
    `;
    return { ok: true as const, messageId: inserted[0]?.id ?? null };
  });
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
      INSERT INTO public.dispatch_messages (
        trip_id, operator_id, sender_id, sender_role, message, message_kind,
        escalated_to_operator, escalated_at
      )
      VALUES (
        ${trip.id}::uuid, ${trip.operator_id}::uuid, ${userId}::uuid, 'driver',
        ${`EMERGENCY BREAKDOWN (${input.issueCategory}): ${input.description || 'Immediate dispatch assistance needed'}`},
        'breakdown', true, now()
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
