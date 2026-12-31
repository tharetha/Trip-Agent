import { randomUUID } from "node:crypto";
import { withDbContext } from "../../db/client.js";
import { BadRequestError, NotFoundError } from "../../middleware/error-handler.js";
import { sealQrToken } from "../../utils/qr-crypto.js";
import { invalidateTripCaches } from "../trips/trips.service.js";

export interface PassengerDetailInput {
  seatNo: number;
  name: string;
  phone?: string;
  gender?: "male" | "female" | "other" | "prefer_not_to_say";
  ageRange?: "child_teen" | "adult" | "senior";
  hasInfant?: boolean;
  healthNotes?: string;
}

export interface CreateBookingInput {
  tripId: string;
  passengerName: string;
  phone: string;
  seats: number[];
  passengers?: PassengerDetailInput[];
  pickupStopId?: string | null;
  dropoffStopId?: string | null;
  pickupStopSequence?: number | null;
  dropoffStopSequence?: number | null;
  paymentMethod: "airtel" | "mtn" | "zamtel" | "cash";
  paymentRef: string;
}

export interface MyTripRowDto {
  id: string;
  ticket_code: string;
  passenger_name: string;
  seat_numbers: number[];
  seat_codes: string[];
  seats: number;
  payment_status: string;
  status: string;
  total: number;
  service_mode: string | null;
  pickup_stop_sequence: number | null;
  dropoff_stop_sequence: number | null;
  hold_expires_at: string | null;
  booking_group_id: string | null;
  my_rating: number | null;
  trips: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    live_status: string;
    delay_minutes: number;
    status: string;
    operators: { name: string } | null;
  };
  pickup: { name: string; stop_time: string | null } | null;
  dropoff: { name: string } | null;
}

export interface TicketDetailsDto {
  ticket_code: string;
  passenger_name: string;
  seats: number;
  seat_numbers: number[];
  seat_codes: string[];
  total: number;
  payment_method: string;
  payment_status: string;
  status: string;
  hold_expires_at: string | null;
  operator_name: string;
  operator_phone: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  bus_name: string | null;
  bus_type: string;
  live_status: string;
  delay_minutes: number;
  pickup: string | null;
  pickup_time: string | null;
  dropoff: string | null;
  dropoff_time: string | null;
  service_mode: string;
  pickup_stop_sequence: number | null;
  dropoff_stop_sequence: number | null;
  booking: {
    id: string;
    trip_id: string;
    seat_codes: string[];
    hold_expires_at: string | null;
    passenger_tickets: {
      id: string;
      booking_id: string;
      trip_id: string;
      seat_no: number;
      seat_code: string | null;
      passenger_name: string;
      passenger_phone: string | null;
      ticket_code?: string | null;
  unit_price?: number | null;
  verification_token: string;
      issued_at: string;
      used_at: string | null;
      used_by: string | null;
      pickup_stop_sequence: number | null;
      dropoff_stop_sequence: number | null;
      boarding_status: string | null;
      boarded_at: string | null;
      disembarked_at: string | null;
    }[];
    trips: {
      gps_latitude: number | null;
      gps_longitude: number | null;
      gps_updated_at: string | null;
      telemetry_heading: number | null;
      telemetry_speed_kmh: number | null;
      telemetry_altitude_m: number | null;
      active_started_at: string | null;
      live_status: string;
      eta_at: string;
      delay_minutes: number;
      status: string;
    } | null;
  } | null;
  updates: {
    id: string;
    kind: string;
    message: string;
    created_at: string;
  }[];
}

export async function bookSeats(userId: string, input: CreateBookingInput): Promise<string> {
  const result = await bookItinerary(userId, { outbound: input });
  return result.ticketCode;
}

export async function bookItinerary(
  userId: string,
  input: { outbound: CreateBookingInput; returnTrip?: CreateBookingInput },
): Promise<{ ticketCode: string; returnTicketCode?: string; bookingGroupId?: string }> {
  const groupId = input.returnTrip ? randomUUID() : null;

  const result = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const bookOne = async (leg: CreateBookingInput) => {
      const seatCsv = leg.seats.join(",");
      const pickup = leg.pickupStopId ?? null;
      const dropoff = leg.dropoffStopId ?? null;
      const pickupSeq = leg.pickupStopSequence ?? null;
      const dropoffSeq = leg.dropoffStopSequence ?? null;
      const passengersJson = JSON.stringify(leg.passengers ?? []);
      const rows = await tx<{ ticket_code: string }[]>`
        SELECT public.book_seats(
          ${leg.tripId}::uuid,
          ${leg.passengerName},
          ${leg.phone},
          string_to_array(${seatCsv}, ',')::int[],
          ${pickup}::uuid,
          ${dropoff}::uuid,
          ${leg.paymentMethod},
          ${leg.paymentRef},
          ${passengersJson}::text::jsonb,
          ${groupId}::uuid,
          ${pickupSeq}::int,
          ${dropoffSeq}::int
        ) AS ticket_code
      `;
      const code = rows[0]?.ticket_code;
      if (!code) throw new Error("Booking failed");
      return code;
    };

    const ticketCode = await bookOne(input.outbound);
    let returnTicketCode: string | undefined;
    if (input.returnTrip) {
      returnTicketCode = await bookOne(input.returnTrip);
    }

    return {
      ticketCode,
      ...(returnTicketCode ? { returnTicketCode } : {}),
      ...(groupId ? { bookingGroupId: groupId } : {}),
    };
  });

  await invalidateTripCaches(input.outbound.tripId);
  if (input.returnTrip) {
    await invalidateTripCaches(input.returnTrip.tripId);
  }
  return result;
}

export async function getMyTrips(userId: string, page: number): Promise<MyTripRowDto[]> {
  const offset = page * 50;

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<(Omit<MyTripRowDto, "total"> & { total: string | number })[]>`
      SELECT
        b.id,
        b.ticket_code,
        b.passenger_name,
        b.seat_numbers,
        b.seat_codes,
        b.seats,
        b.payment_status,
        b.status,
        b.total,
        coalesce(b.service_mode, t.service_mode) AS service_mode,
        b.pickup_stop_sequence,
        b.dropoff_stop_sequence,
        b.hold_expires_at,
        b.booking_group_id,
        r.rating AS my_rating,
        jsonb_build_object(
          'id', t.id,
          'origin', t.origin,
          'destination', t.destination,
          'depart_at', t.depart_at,
          'eta_at', t.eta_at,
          'live_status', t.live_status,
          'delay_minutes', t.delay_minutes,
          'status', t.status,
          'operators', jsonb_build_object('name', o.name)
        ) AS trips,
        CASE
          WHEN p.id IS NOT NULL THEN jsonb_build_object('name', p.name, 'stop_time', p.stop_time)
          ELSE NULL
        END AS pickup,
        CASE
          WHEN d.id IS NOT NULL THEN jsonb_build_object('name', d.name)
          ELSE NULL
        END AS dropoff
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      LEFT JOIN public.operators o ON o.id = t.operator_id
      LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
      LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
      LEFT JOIN public.trip_ratings r ON r.booking_id = b.id
      WHERE b.user_id = ${userId}::uuid
      ORDER BY b.created_at DESC
      LIMIT 50
      OFFSET ${offset}
    `;

    return rows.map((r) => ({
      ...r,
      total: Number(r.total),
    }));
  });
}

export async function rateBooking(
  userId: string,
  bookingId: string,
  input: { rating: number; comment: string },
): Promise<{ ok: true }> {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string; trip_id: string; operator_id: string }[]>`
      SELECT b.id, b.trip_id, t.operator_id
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      WHERE b.id = ${bookingId}::uuid AND b.user_id = ${userId}::uuid
      LIMIT 1
    `;
    const booking = rows[0];
    if (!booking) throw new NotFoundError("Booking not found");

    await tx`
      INSERT INTO public.trip_ratings (booking_id, trip_id, operator_id, user_id, rating, comment)
      VALUES (
        ${booking.id}::uuid,
        ${booking.trip_id}::uuid,
        ${booking.operator_id}::uuid,
        ${userId}::uuid,
        ${input.rating},
        ${input.comment || null}
      )
      ON CONFLICT (booking_id) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment
    `;
  });

  await invalidateTripCaches();
  return { ok: true };
}

export async function cancelMyBooking(userId: string, bookingId: string): Promise<{ ok: true }> {
  const cancelledTripId = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      trip_id: string;
      status: string;
      live_status: string;
      fms_status: string;
    }[]>`
      SELECT b.id, b.trip_id, b.status, t.live_status, t.fms_status
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      WHERE b.id = ${bookingId}::uuid AND b.user_id = ${userId}::uuid
      LIMIT 1
    `;
    const booking = rows[0];
    if (!booking) throw new NotFoundError("Booking not found");
    if (booking.status === "cancelled") return booking.trip_id;
    if (booking.status === "boarded") {
      throw new BadRequestError("Cannot cancel a ticket that has already boarded");
    }
    if (booking.fms_status === "ARRIVED" || booking.live_status === "arrived") {
      throw new BadRequestError("Cannot cancel a completed trip");
    }
    if (booking.fms_status === "EN_ROUTE" || booking.live_status === "departed") {
      throw new BadRequestError("Cannot cancel a trip that has already departed");
    }

    await tx`
      UPDATE public.bus_bookings
      SET status = 'cancelled'
      WHERE id = ${bookingId}::uuid AND user_id = ${userId}::uuid
    `;
    return booking.trip_id;
  });

  await invalidateTripCaches(cancelledTripId);
  return { ok: true };
}

export async function getTicketDetails(
  userId: string,
  code: string,
): Promise<TicketDetailsDto | null> {
  const normalizedCode = code.trim().toUpperCase();

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const ticketRows = await tx<
      (Omit<TicketDetailsDto, "total" | "booking" | "updates" | "seat_codes" | "hold_expires_at"> & {
        total: string | number;
      })[]
    >`
      SELECT
        ticket_code, passenger_name, seats, seat_numbers, total, payment_method,
        payment_status, status, operator_name, operator_phone, origin, destination,
        depart_at, eta_at, bus_name, bus_type, live_status, delay_minutes,
        pickup, pickup_time, dropoff
      FROM public.get_ticket(${normalizedCode})
      LIMIT 1
    `;

    const ticket = ticketRows[0];
    if (!ticket) return null;

    const bookingRows = await tx<
      {
        id: string;
        trip_id: string;
        seat_codes: string[];
        hold_expires_at: string | null;
        service_mode: string | null;
        pickup_stop_sequence: number | null;
        dropoff_stop_sequence: number | null;
        pickup_time: string | null;
        dropoff_time: string | null;
        trips: NonNullable<TicketDetailsDto["booking"]>["trips"];
      }[]
    >`
      SELECT
        b.id,
        b.trip_id,
        b.seat_codes,
        b.hold_expires_at,
        coalesce(b.service_mode, t.service_mode) AS service_mode,
        b.pickup_stop_sequence,
        b.dropoff_stop_sequence,
        coalesce(p.scheduled_departure_at, p.stop_time) AS pickup_time,
        coalesce(d.scheduled_arrival_at, d.stop_time) AS dropoff_time,
        jsonb_build_object(
          'gps_latitude', t.gps_latitude,
          'gps_longitude', t.gps_longitude,
          'gps_updated_at', t.gps_updated_at,
          'telemetry_heading', t.telemetry_heading,
          'telemetry_speed_kmh', t.telemetry_speed_kmh,
          'telemetry_altitude_m', t.telemetry_altitude_m,
          'active_started_at', t.active_started_at,
          'live_status', t.live_status,
          'eta_at', t.eta_at,
          'delay_minutes', t.delay_minutes,
          'status', t.status
        ) AS trips
      FROM public.bus_bookings b
      LEFT JOIN public.trips t ON t.id = b.trip_id
      LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
      LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
      WHERE b.ticket_code = ${normalizedCode}
      LIMIT 1
    `;

    const bookingRow = bookingRows[0] ?? null;

    if (!bookingRow) {
      return {
        ...ticket,
        seat_codes: [],
        hold_expires_at: null,
        dropoff_time: null,
        service_mode: "direct_express",
        pickup_stop_sequence: null,
        dropoff_stop_sequence: null,
        total: Number(ticket.total),
        booking: null,
        updates: [],
      };
    }

    const isCancelled = ticket.status === "cancelled";

    const [passengerTickets, updates] = await Promise.all([
      isCancelled
        ? Promise.resolve([] as NonNullable<TicketDetailsDto["booking"]>["passenger_tickets"])
        : tx<NonNullable<TicketDetailsDto["booking"]>["passenger_tickets"]>`
            SELECT id, booking_id, trip_id, seat_no, seat_code, ticket_code, unit_price,
                   passenger_name, passenger_phone,
                   verification_token, issued_at, used_at, used_by,
                   pickup_stop_sequence, dropoff_stop_sequence, boarding_status,
                   boarded_at, disembarked_at
            FROM public.passenger_tickets
            WHERE booking_id = ${bookingRow.id}
            ORDER BY seat_no ASC
          `,
      tx<TicketDetailsDto["updates"]>`
        SELECT id, kind, message, created_at
        FROM public.booking_activity
        WHERE booking_id = ${bookingRow.id}
        ORDER BY created_at DESC
        LIMIT 20
      `,
    ]);

    return {
      ...ticket,
      pickup_time: bookingRow.pickup_time ?? ticket.pickup_time,
      dropoff_time: bookingRow.dropoff_time ?? null,
      service_mode: bookingRow.service_mode ?? "direct_express",
      pickup_stop_sequence: bookingRow.pickup_stop_sequence ?? null,
      dropoff_stop_sequence: bookingRow.dropoff_stop_sequence ?? null,
      seat_codes: bookingRow.seat_codes ?? [],
      hold_expires_at: isCancelled ? null : (bookingRow.hold_expires_at ?? null),
      total: Number(ticket.total),
      booking: {
        id: bookingRow.id,
        trip_id: bookingRow.trip_id,
        seat_codes: bookingRow.seat_codes ?? [],
        hold_expires_at: isCancelled ? null : (bookingRow.hold_expires_at ?? null),
        passenger_tickets: passengerTickets.map((pt) => ({
          ...pt,
          unit_price: pt.unit_price !== null && pt.unit_price !== undefined ? Number(pt.unit_price) : null,
          // Seal raw bearer token into AES-256-GCM + Ed25519 opaque QR payload
          verification_token: sealQrToken(pt.verification_token),
        })),
        // Never expose live GPS telemetry for cancelled tickets
        trips: isCancelled ? null : bookingRow.trips,
      },
      updates,
    };
  });
}
