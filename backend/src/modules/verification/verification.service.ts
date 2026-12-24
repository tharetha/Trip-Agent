import { withDbContext } from "../../db/client.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../middleware/error-handler.js";
import { invalidateTripCaches } from "../trips/trips.service.js";
import { openQrToken, sealQrToken, sha256Hex, signOfflineManifest } from "../../utils/qr-crypto.js";

export interface AssignedTripDto {
  id: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  live_status: string;
  fms_status: string;
  seats_total: number;
  service_mode: "enroute_segmented" | "direct_express";
  current_stop_sequence: number;
}

export async function getAssignedTripsForStaff(userId: string): Promise<AssignedTripDto[]> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    return tx<AssignedTripDto[]>`
      SELECT
        t.id, t.origin, t.destination, t.depart_at, t.eta_at,
        t.live_status, t.fms_status, t.seats_total, t.service_mode, t.current_stop_sequence
      FROM public.trips t
      WHERE public.can_verify_trip(t.id)
        AND t.status <> 'draft'
      ORDER BY t.depart_at DESC
      LIMIT 200
    `;
  });
}

export async function verifyPassengerTicket(
  userId: string,
  input: {
    token: string;
    tripId: string;
    board: boolean;
    action?: "inspect" | "board" | "disembark" | undefined;
    stopSequence?: number | undefined;
    scanSource?: "online" | "offline_sync" | undefined;
  },
): Promise<unknown> {
  const verifiedTokenHex = openQrToken(input.token);
  if (!verifiedTokenHex) {
    return { result: "invalid" };
  }

  const effectiveAction = input.action ?? (input.board ? "board" : "inspect");
  if (effectiveAction === "board") {
    const gate = await withDbContext({ role: "authenticated", userId }, async (tx) => {
      const rows = await tx<{
        fms_status: string;
        live_status: string;
        depart_date_zm: string;
        today_zm: string;
      }[]>`
        SELECT
          t.fms_status,
          t.live_status,
          to_char(t.depart_at AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS depart_date_zm,
          to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS today_zm
        FROM public.trips t
        WHERE t.id = ${input.tripId}::uuid
        LIMIT 1
      `;
      return rows[0] ?? null;
    });

    if (gate) {
      const isToday = gate.depart_date_zm === gate.today_zm || gate.fms_status === "EN_ROUTE";
      const readyStatus =
        gate.fms_status === "AT_DEPARTURE_STATION" ||
        gate.fms_status === "EN_ROUTE" ||
        gate.live_status === "boarding" ||
        gate.live_status === "departed";
      if (!isToday) {
        throw new BadRequestError("QR boarding only opens on the trip day.");
      }
      if (!readyStatus) {
        throw new BadRequestError(
          "QR boarding only opens once the trip is flagged At Departure Station.",
        );
      }
    }
  }

  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ result: unknown }[]>`
      SELECT public.verify_passenger_ticket(
        ${verifiedTokenHex},
        ${input.tripId}::uuid,
        ${input.board},
        ${input.action ?? null},
        ${input.stopSequence ?? null}::int,
        ${input.scanSource ?? "online"}
      ) AS result
    `;
    return rows[0]?.result ?? { result: "invalid" };
  });

  if (input.action === "disembark") {
    await invalidateTripCaches(input.tripId);
  }
  return res;
}

export async function getRoutePassengerManifest(
  userId: string,
  tripId: string,
  stopSequence?: number,
) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const tripRows = await tx<{
      id: string;
      origin: string;
      destination: string;
      service_mode: string;
      current_stop_sequence: number;
    }[]>`
      SELECT id, origin, destination, service_mode, current_stop_sequence
      FROM public.trips
      WHERE id = ${tripId}::uuid
        AND (public.can_verify_trip(id) OR public.is_trip_member(id))
      LIMIT 1
    `;
    const trip = tripRows[0];
    if (!trip) throw new ForbiddenError("Not authorized to view manifest for this trip");

    const [stops, passengers] = await Promise.all([
      tx<{
        id: string;
        stop_sequence: number;
        name: string;
        allow_pickup: boolean;
        allow_dropoff: boolean;
        scheduled_arrival_at: string | null;
        scheduled_departure_at: string | null;
        actual_arrival_at: string | null;
        actual_departure_at: string | null;
        stop_status: string;
      }[]>`
        SELECT
          id, coalesce(stop_sequence, 1) AS stop_sequence, name,
          allow_pickup, allow_dropoff,
          scheduled_arrival_at, scheduled_departure_at,
          actual_arrival_at, actual_departure_at, stop_status
        FROM public.trip_stops
        WHERE trip_id = ${tripId}::uuid
        ORDER BY coalesce(stop_sequence, 1) ASC
      `,
      tx<{
        ticket_id: string;
        booking_id: string;
        ticket_code: string;
        seat_no: number;
        seat_code: string;
        passenger_name: string;
        passenger_phone: string | null;
        payment_method: string;
        payment_status: string;
        pickup_stop_sequence: number;
        dropoff_stop_sequence: number;
        pickup_stop_name: string;
        dropoff_stop_name: string;
        boarding_status: string;
        boarded_at: string | null;
        disembarked_at: string | null;
        manifest_bucket: string;
      }[]>`
        SELECT * FROM public.get_route_passenger_manifest(${tripId}::uuid, ${stopSequence ?? null}::int)
      `,
    ]);

    return { trip, stops, passengers };
  });
}

export async function advanceTripStop(
  userId: string,
  tripId: string,
  stopSequence: number,
  event: "arrive" | "boarding" | "depart" | "skip",
) {
  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ res: unknown }[]>`
      SELECT public.advance_trip_stop(${tripId}::uuid, ${stopSequence}::int, ${event}) AS res
    `;
    return rows[0]?.res ?? { ok: true };
  });
  await invalidateTripCaches(tripId);
  return res;
}

export async function getOfflineTripManifest(userId: string, tripId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const authRows = await tx<{ ok: boolean }[]>`
      SELECT public.can_verify_trip(${tripId}::uuid) AS ok
    `;
    if (!authRows[0]?.ok) {
      throw new ForbiddenError("Not authorized to download boarding manifest for this trip");
    }

    const tripRows = await tx<{
      id: string;
      origin: string;
      destination: string;
      depart_at: string;
      eta_at: string;
      status: string;
      service_mode: "enroute_segmented" | "direct_express";
      current_stop_sequence: number;
    }[]>`
      SELECT id, origin, destination, depart_at, eta_at, status, service_mode, current_stop_sequence
      FROM public.trips
      WHERE id = ${tripId}::uuid
      LIMIT 1
    `;
    const trip = tripRows[0];
    if (!trip) throw new NotFoundError("Trip not found");

    const [stops, rows] = await Promise.all([
      tx<{
        stop_sequence: number;
        name: string;
        allow_pickup: boolean;
        allow_dropoff: boolean;
        stop_status: string;
      }[]>`
        SELECT coalesce(stop_sequence, 1) AS stop_sequence, name, allow_pickup, allow_dropoff, stop_status
        FROM public.trip_stops
        WHERE trip_id = ${tripId}::uuid
        ORDER BY coalesce(stop_sequence, 1) ASC
      `,
      tx<{
        verification_token: string;
        passenger_name: string;
        passenger_phone: string | null;
        seat_no: number;
        seat_code: string | null;
        ticket_code: string;
        payment_method: string;
        payment_status: string;
        booking_status: string;
        pickup_stop_sequence: number;
        dropoff_stop_sequence: number;
        pickup_name: string | null;
        dropoff_name: string | null;
        boarding_status: string;
        used_at: string | null;
        boarded_at: string | null;
        disembarked_at: string | null;
      }[]>`
        SELECT
          pt.verification_token,
          pt.passenger_name,
          pt.passenger_phone,
          pt.seat_no,
          coalesce(pt.seat_code, public.format_seat_code(pt.seat_no, t.seat_config)) AS seat_code,
          b.ticket_code,
          b.payment_method,
          b.payment_status,
          b.status AS booking_status,
          coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1) AS pickup_stop_sequence,
          coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2) AS dropoff_stop_sequence,
          coalesce(ps.name, p.name) AS pickup_name,
          coalesce(ds.name, d.name) AS dropoff_name,
          pt.boarding_status,
          pt.used_at,
          pt.boarded_at,
          pt.disembarked_at
        FROM public.passenger_tickets pt
        JOIN public.bus_bookings b ON b.id = pt.booking_id
        JOIN public.trips t ON t.id = pt.trip_id
        LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
        LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
        LEFT JOIN public.trip_stops ps ON ps.trip_id = pt.trip_id AND ps.stop_sequence = coalesce(pt.pickup_stop_sequence, b.pickup_stop_sequence, 1)
        LEFT JOIN public.trip_stops ds ON ds.trip_id = pt.trip_id AND ds.stop_sequence = coalesce(pt.dropoff_stop_sequence, b.dropoff_stop_sequence, 2)
        WHERE pt.trip_id = ${tripId}::uuid
        ORDER BY pt.seat_no ASC, coalesce(pt.pickup_stop_sequence, 1) ASC
      `,
    ]);

    // Never store raw bearer tokens or encryption keys in the offline manifest—
    // hash the sealed encrypted QR payload with SHA-256 so stolen device storage
    // cannot reconstruct valid QR codes or forge new signatures.
    const entries = rows.map((r) => ({
      tokenHash: sha256Hex(sealQrToken(r.verification_token)),
      passengerName: r.passenger_name,
      passengerPhone: r.passenger_phone,
      seatNo: r.seat_no,
      seatCode: r.seat_code ?? String(r.seat_no),
      ticketCode: r.ticket_code,
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      bookingStatus: r.booking_status,
      pickupStopSequence: r.pickup_stop_sequence,
      dropoffStopSequence: r.dropoff_stop_sequence,
      pickupStopName: r.pickup_name || trip.origin,
      destination: r.dropoff_name || trip.destination,
      boardingStatus: r.boarding_status,
      usedAt: r.used_at,
      boardedAt: r.boarded_at,
      disembarkedAt: r.disembarked_at,
    }));

    const payload = {
      trip,
      stops,
      entries,
      generatedAt: new Date().toISOString(),
    };
    const { signatureBase64, publicKeyPem } = signOfflineManifest(JSON.stringify(payload));

    return {
      ...payload,
      signatureBase64,
      publicKeyPem,
    };
  });
}

export async function syncOfflineScans(
  userId: string,
  scans: {
    token: string;
    tripId: string;
    action?: "board" | "disembark";
    stopSequence?: number | undefined;
    scannedAt?: string | undefined;
  }[],
) {
  const results = [];
  for (const scan of scans) {
    try {
      const scanAction = scan.action ?? "board";
      const outcome = await verifyPassengerTicket(userId, {
        token: scan.token,
        tripId: scan.tripId,
        board: scanAction === "board",
        action: scanAction,
        stopSequence: scan.stopSequence,
        scanSource: "offline_sync",
      });
      results.push({
        tokenHash: sha256Hex(scan.token),
        tripId: scan.tripId,
        action: scanAction,
        outcome,
      });
    } catch (err) {
      results.push({
        tokenHash: sha256Hex(scan.token),
        tripId: scan.tripId,
        action: scan.action ?? "board",
        outcome: { result: "error", message: err instanceof Error ? err.message : "Sync failed" },
      });
    }
  }
  return results;
}
