import { createHash, randomInt } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { getEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from "../../middleware/error-handler.js";
import { isBrevoConfigured, sendBrevoEmail } from "../../services/brevo.service.js";
import { normalizePhone } from "../auth/auth.schemas.js";
import { getOperatorProfile } from "../operators/operators.service.js";

const PARCEL_JWT_AUD = "tripagent-parcel-track";

function getSecretBytes() {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

function hashOtp(code: string): string {
  return createHash("sha256")
    .update(`tripagent-parcel-otp:${getEnv().JWT_SECRET}:${code}`, "utf8")
    .digest("hex");
}

function normalizeCode(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  const match = trimmed.match(/TA-\d{4}-\d{6}/);
  return match ? match[0] : trimmed;
}

async function signParcelSession(parcelId: string, trackingCode: string): Promise<string> {
  return new SignJWT({ sub: parcelId, code: trackingCode })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(PARCEL_JWT_AUD)
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(getSecretBytes());
}

export async function verifyParcelSession(token: string): Promise<{ parcelId: string; trackingCode: string }> {
  try {
    const { payload } = await jwtVerify(token, getSecretBytes(), { audience: PARCEL_JWT_AUD });
    if (typeof payload.sub !== "string" || typeof payload["code"] !== "string") {
      throw new Error("Malformed");
    }
    return { parcelId: payload.sub, trackingCode: payload["code"] };
  } catch {
    throw new UnauthorizedError("Parcel tracking session expired. Request a new OTP.");
  }
}

async function notifyParcelEvent(params: {
  parcelId: string;
  trackingCode: string;
  receiverPhone: string;
  receiverEmail: string | null;
  subject: string;
  message: string;
}) {
  await withDbContext({ role: "service_role" }, async (tx) => {
    await tx`
      INSERT INTO public.parcel_notifications (parcel_id, channel, recipient_phone, message, status)
      VALUES (${params.parcelId}::uuid, 'sms', ${params.receiverPhone}, ${params.message}, 'queued')
    `;

    if (params.receiverEmail) {
      let emailStatus: "sent" | "queued" | "failed" = "queued";
      if (isBrevoConfigured()) {
        try {
          await sendBrevoEmail({
            toEmail: params.receiverEmail,
            subject: params.subject,
            textContent: `${params.message}\n\nTrack your parcel at: /track`,
            htmlContent: `<p>${params.message}</p><p><a href="/track">Track on Trip Agent</a></p>`,
          });
          emailStatus = "sent";
        } catch {
          emailStatus = "failed";
        }
      }
      await tx`
        INSERT INTO public.parcel_notifications (parcel_id, channel, recipient_email, message, status)
        VALUES (${params.parcelId}::uuid, 'email', ${params.receiverEmail}, ${params.message}, ${emailStatus})
      `;
    }
  });
}

async function generateAndStorePickupOtp(params: {
  parcelId: string;
  trackingCode: string;
  receiverPhone: string;
  receiverEmail: string | null;
  destinationTerminal: string;
}) {
  const otp = String(randomInt(100000, 1000000));
  const otpHash = hashOtp(otp);
  await withDbContext({ role: "service_role" }, async (tx) => {
    await tx`
      UPDATE public.parcels
      SET pickup_otp_hash = ${otpHash},
          pickup_otp_expires_at = now() + interval '72 hours',
          pickup_otp_sent_at = now(),
          updated_at = now()
      WHERE id = ${params.parcelId}::uuid
    `;
  });

  await notifyParcelEvent({
    parcelId: params.parcelId,
    trackingCode: params.trackingCode,
    receiverPhone: params.receiverPhone,
    receiverEmail: params.receiverEmail,
    subject: `[Trip Agent] Parcel ${params.trackingCode} ready for pickup`,
    message: `Your parcel ${params.trackingCode} has arrived and is ready for pickup at ${params.destinationTerminal}. Present pickup OTP ${otp} to the Dispatcher to verify ownership and collect your parcel.`,
  });
  return otp;
}

export async function cascadeTripStatusToParcels(
  tripId: string,
  newState: "EN_ROUTE" | "ARRIVED" | "departed" | "arrived",
) {
  const isDepart = newState === "EN_ROUTE" || newState === "departed";
  const targetStatus = isDepart ? "in_transit" : "arrived";

  const affected = await withDbContext({ role: "service_role" }, async (tx) => {
    const bindings = await tx<{
      binding_id: string;
      parcel_id: string;
      tracking_code: string;
      receiver_phone: string;
      receiver_email: string | null;
      destination_terminal: string;
      parcel_status: string;
      origin: string;
      destination: string;
      bus_name: string | null;
      gps_latitude: number | null;
      gps_longitude: number | null;
      eta_at: string;
    }[]>`
      SELECT
        pb.id AS binding_id,
        p.id AS parcel_id,
        p.tracking_code,
        p.receiver_phone,
        p.receiver_email,
        p.destination_terminal,
        p.status AS parcel_status,
        t.origin,
        t.destination,
        t.bus_name,
        t.gps_latitude,
        t.gps_longitude,
        t.eta_at
      FROM public.parcel_trip_bindings pb
      JOIN public.parcels p ON p.id = pb.parcel_id
      JOIN public.trips t ON t.id = pb.trip_id
      WHERE pb.trip_id = ${tripId}::uuid
        AND pb.active = true
        AND pb.alighted_at IS NULL
        AND (
          (${isDepart} AND p.status IN ('created', 'loaded'))
          OR (NOT ${isDepart} AND p.status IN ('loaded', 'in_transit'))
        )
    `;

    for (const row of bindings) {
      if (!isDepart) {
        await tx`
          UPDATE public.parcel_trip_bindings
          SET alighted_at = now()
          WHERE id = ${row.binding_id}::uuid
        `;
      }
      await tx`
        UPDATE public.parcels
        SET status = ${targetStatus}, updated_at = now()
        WHERE id = ${row.parcel_id}::uuid
      `;
      await tx`
        INSERT INTO public.parcel_tracking_events (
          parcel_id, event_type, location_lat, location_lng, terminal_name, description, actor_role
        )
        VALUES (
          ${row.parcel_id}::uuid,
          ${targetStatus},
          ${row.gps_latitude},
          ${row.gps_longitude},
          ${isDepart ? row.origin : row.destination_terminal},
          ${isDepart
            ? `Departed ${row.origin} on ${row.bus_name || "assigned bus"} en route to ${row.destination}`
            : `Arrived at ${row.destination_terminal} — awaiting Dispatcher intake scan`},
          'system'
        )
      `;
    }
    return bindings;
  });

  for (const row of affected) {
    await notifyParcelEvent({
      parcelId: row.parcel_id,
      trackingCode: row.tracking_code,
      receiverPhone: row.receiver_phone,
      receiverEmail: row.receiver_email,
      subject: `[Trip Agent] Parcel ${row.tracking_code} ${isDepart ? "is on the road" : "has arrived"}`,
      message: isDepart
        ? `Your parcel ${row.tracking_code} is on the road to ${row.destination_terminal}. Track on Trip Agent.`
        : `Your parcel ${row.tracking_code} has arrived at ${row.destination_terminal}. You'll receive your pickup OTP once the Dispatcher scans it in.`,
    });
  }
}

export async function createParcelStaff(
  userId: string,
  input: {
    tripId: string;
    senderName: string;
    senderPhone: string;
    senderEmail?: string;
    receiverName: string;
    receiverPhone: string;
    receiverEmail?: string;
    originTerminal: string;
    destinationTerminal: string;
    originStopSequence?: number;
    destinationStopSequence?: number;
    weightKg: number;
    dimensions?: string;
    description?: string;
    feeAmount: number;
    paymentModel: "sender_pays" | "receiver_pays";
    codAmount?: number | null;
    paymentMethod?: "cash" | "mobile_money" | "card";
    notes?: string;
  },
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role || !["owner", "dispatcher"].includes(profile.role)) {
    throw new ForbiddenError("Only Dispatchers or Owners can register parcels");
  }

  const senderPhone = normalizePhone(input.senderPhone);
  const receiverPhone = normalizePhone(input.receiverPhone);
  const senderEmail = input.senderEmail?.trim().toLowerCase() || null;
  const receiverEmail = input.receiverEmail?.trim().toLowerCase() || null;
  const isSenderPaid = input.paymentModel === "sender_pays";
  const codAmount = isSenderPaid ? null : (input.codAmount ?? input.feeAmount);

  const created = await withDbContext({ role: "service_role" }, async (tx) => {
    const tripRows = await tx<{
      id: string;
      operator_id: string;
      origin: string;
      destination: string;
      depart_at: string;
      bus_name: string | null;
      bus_type: string;
      service_mode: string;
    }[]>`
      SELECT id, operator_id, origin, destination, depart_at, bus_name, bus_type, service_mode
      FROM public.trips
      WHERE id = ${input.tripId}::uuid AND operator_id = ${profile.operator!.id}::uuid
      LIMIT 1
    `;
    const trip = tripRows[0];
    if (!trip) throw new NotFoundError("Selected bus trip not found for your operator");

    let resolvedOrigin = trip.origin;
    let resolvedDestination = trip.destination;
    let resolvedOriginSeq: number | null = null;
    let resolvedDestSeq: number | null = null;

    if (trip.service_mode === "enroute_segmented") {
      const stopRows = await tx<{ name: string; stop_sequence: number }[]>`
        SELECT name, coalesce(stop_sequence, 0) AS stop_sequence
        FROM public.trip_stops
        WHERE trip_id = ${trip.id}::uuid
        ORDER BY coalesce(stop_sequence, 999) ASC, stop_time ASC NULLS LAST
      `;

      // Build canonical ordered stop list (ensure origin is first and destination is last)
      const ordered: { name: string; seq: number }[] = [];
      const pushUnique = (name: string, seq: number) => {
        const clean = name.trim();
        if (!clean) return;
        const existing = ordered.find((s) => s.name.toLowerCase() === clean.toLowerCase());
        if (!existing) ordered.push({ name: clean, seq });
      };
      if (stopRows.length > 0) {
        for (const s of stopRows) {
          pushUnique(s.name, s.stop_sequence > 0 ? s.stop_sequence : ordered.length + 1);
        }
      }
      if (!ordered.some((s) => s.name.toLowerCase() === trip.origin.trim().toLowerCase())) {
        ordered.unshift({ name: trip.origin.trim(), seq: 0 });
      }
      if (!ordered.some((s) => s.name.toLowerCase() === trip.destination.trim().toLowerCase())) {
        const maxSeq = ordered.reduce((m, s) => Math.max(m, s.seq), 0);
        ordered.push({ name: trip.destination.trim(), seq: maxSeq + 1 });
      }

      const byIdx = ordered.map((s, idx) => ({ name: s.name, seq: idx + 1, rawSeq: s.seq }));

      const originMatch =
        (input.originStopSequence
          ? byIdx.find((s) => s.rawSeq === input.originStopSequence || s.seq === input.originStopSequence)
          : undefined) ??
        byIdx.find((s) => s.name.toLowerCase() === input.originTerminal.trim().toLowerCase());

      const destMatch =
        (input.destinationStopSequence
          ? byIdx.find((s) => s.rawSeq === input.destinationStopSequence || s.seq === input.destinationStopSequence)
          : undefined) ??
        byIdx.find((s) => s.name.toLowerCase() === input.destinationTerminal.trim().toLowerCase());

      if (!originMatch || !destMatch) {
        throw new BadRequestError(
          "Select valid scheduled departure and destination stops from this segmented trip.",
          "INVALID_PARCEL_STOP",
        );
      }

      if (destMatch.seq <= originMatch.seq) {
        throw new BadRequestError(
          `Backward trip error: ${destMatch.name} cannot be selected after ${originMatch.name} on a ${trip.origin} → ${trip.destination} trip. Progress must move forward only.`,
          "BACKWARD_PARCEL_ROUTE",
        );
      }

      resolvedOrigin = originMatch.name;
      resolvedDestination = destMatch.name;
      resolvedOriginSeq = originMatch.seq;
      resolvedDestSeq = destMatch.seq;
    }

    const seqRows = await tx<{ n: string }[]>`SELECT nextval('public.parcel_code_seq')::text AS n`;
    const year = new Date().getFullYear();
    const padded = String(seqRows[0]?.n ?? "1").padStart(6, "0");
    const trackingCode = `TA-${year}-${padded}`;

    const rows = await tx<{ id: string; tracking_code: string; created_at: string }[]>`
      INSERT INTO public.parcels (
        tracking_code, operator_id,
        sender_name, sender_phone, sender_email,
        receiver_name, receiver_phone, receiver_email,
        origin_terminal, destination_terminal,
        origin_stop_sequence, destination_stop_sequence,
        weight_kg, dimensions, description,
        fee_amount, payment_model, cod_amount,
        payment_status, paid_at, paid_by, payment_method,
        status, notes, created_by
      )
      VALUES (
        ${trackingCode}, ${profile.operator!.id}::uuid,
        ${input.senderName}, ${senderPhone}, ${senderEmail},
        ${input.receiverName}, ${receiverPhone}, ${receiverEmail},
        ${resolvedOrigin}, ${resolvedDestination},
        ${resolvedOriginSeq}, ${resolvedDestSeq},
        ${input.weightKg}, ${input.dimensions || null}, ${input.description || null},
        ${input.feeAmount}, ${input.paymentModel}, ${codAmount},
        ${isSenderPaid ? "collected" : "unpaid"},
        ${isSenderPaid ? new Date().toISOString() : null}::timestamptz,
        ${isSenderPaid ? "sender" : null},
        ${isSenderPaid ? (input.paymentMethod ?? "cash") : null},
        'created', ${input.notes || null}, ${userId}::uuid
      )
      RETURNING id, tracking_code, created_at
    `;
    const parcel = rows[0]!;

    await tx`
      INSERT INTO public.parcel_trip_bindings (parcel_id, trip_id)
      VALUES (${parcel.id}::uuid, ${trip.id}::uuid)
    `;

    await tx`
      INSERT INTO public.parcel_tracking_events (
        parcel_id, event_type, terminal_name, description, actor_id, actor_role
      )
      VALUES (
        ${parcel.id}::uuid, 'created', ${resolvedOrigin},
        ${`Parcel registered at ${resolvedOrigin} → ${resolvedDestination} for ${trip.origin} → ${trip.destination} (${trip.bus_name || trip.bus_type})`},
        ${userId}::uuid, ${profile.role!}
      )
    `;

    return {
      parcelId: parcel.id,
      trackingCode: parcel.tracking_code,
      createdAt: parcel.created_at,
      operatorName: profile.operator!.name,
      operatorPhone: profile.operator!.phone,
      resolvedOrigin,
      resolvedDestination,
      trip,
    };
  });

  await notifyParcelEvent({
    parcelId: created.parcelId,
    trackingCode: created.trackingCode,
    receiverPhone,
    receiverEmail,
    subject: `[Trip Agent] Parcel ${created.trackingCode} booked`,
    message: `Your parcel ${created.trackingCode} from ${input.senderName} is booked on ${created.trip.bus_name || created.trip.bus_type} (${created.resolvedOrigin} → ${created.resolvedDestination}). Track: /track`,
  });

  return {
    id: created.parcelId,
    trackingCode: created.trackingCode,
    qrUrl: `/track?parcel=${created.trackingCode}`,
    operatorName: created.operatorName,
    operatorPhone: created.operatorPhone,
    status: "created",
    paymentStatus: isSenderPaid ? "collected" : "unpaid",
    codAmount,
    feeAmount: input.feeAmount,
    paymentModel: input.paymentModel,
    senderName: input.senderName,
    receiverName: input.receiverName,
    receiverPhone,
    receiverEmail,
    originTerminal: created.resolvedOrigin,
    destinationTerminal: created.resolvedDestination,
    weightKg: input.weightKg,
    trip: created.trip,
    createdAt: created.createdAt,
  };
}

export async function listStaffParcels(
  userId: string,
  filters: { status?: string; terminal?: string; from?: string; to?: string },
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role) {
    throw new ForbiddenError("Operator membership required");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<Record<string, unknown>[]>`
      SELECT
        p.*,
        o.name AS operator_name,
        o.phone AS operator_phone,
        t.id AS trip_id,
        t.origin AS trip_origin,
        t.destination AS trip_destination,
        t.depart_at,
        t.eta_at,
        t.bus_name,
        t.bus_type,
        t.live_status AS trip_live_status,
        t.gps_latitude,
        t.gps_longitude,
        t.gps_updated_at,
        (SELECT count(*)::int FROM public.parcel_exceptions pe WHERE pe.parcel_id = p.id AND pe.status <> 'resolved') AS open_exceptions
      FROM public.parcels p
      JOIN public.operators o ON o.id = p.operator_id
      LEFT JOIN LATERAL (
        SELECT pb.trip_id
        FROM public.parcel_trip_bindings pb
        WHERE pb.parcel_id = p.id AND pb.active = true
        ORDER BY pb.created_at DESC
        LIMIT 1
      ) lb ON true
      LEFT JOIN public.trips t ON t.id = lb.trip_id
      WHERE p.operator_id = ${profile.operator!.id}::uuid
        AND (${filters.status ?? null}::text IS NULL OR p.status = ${filters.status ?? null})
        AND (${filters.terminal ?? null}::text IS NULL OR lower(p.destination_terminal) LIKE ${`%${(filters.terminal ?? "").toLowerCase()}%`} OR lower(p.origin_terminal) LIKE ${`%${(filters.terminal ?? "").toLowerCase()}%`})
        AND (${filters.from ?? null}::text IS NULL OR p.created_at >= (${filters.from ?? null} || 'T00:00:00+02:00')::timestamptz)
        AND (${filters.to ?? null}::text IS NULL OR p.created_at <= (${filters.to ?? null} || 'T23:59:59+02:00')::timestamptz)
      ORDER BY p.created_at DESC
      LIMIT 200
    `;
    return rows.map((r) => ({
      ...r,
      weight_kg: Number(r["weight_kg"]),
      fee_amount: Number(r["fee_amount"]),
      cod_amount: r["cod_amount"] !== null ? Number(r["cod_amount"]) : null,
    }));
  });
}

async function fetchParcelDetailById(parcelId: string) {
  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<Record<string, unknown>[]>`
      SELECT
        p.id, p.tracking_code, p.operator_id, p.sender_name, p.sender_phone, p.sender_email,
        p.receiver_name, p.receiver_phone, p.receiver_email,
        p.origin_terminal, p.destination_terminal, p.weight_kg, p.dimensions, p.description,
        p.fee_amount, p.payment_model, p.cod_amount, p.payment_status, p.paid_at, p.paid_by, p.payment_method,
        p.status, p.notes, p.pickup_otp_sent_at, p.created_at, p.updated_at,
        o.name AS operator_name, o.phone AS operator_phone,
        t.id AS trip_id, t.origin AS trip_origin, t.destination AS trip_destination,
        t.depart_at, t.eta_at, t.delay_minutes, t.bus_name, t.bus_type,
        t.live_status AS trip_live_status, t.fms_status AS trip_fms_status,
        t.gps_latitude, t.gps_longitude, t.gps_updated_at,
        t.telemetry_heading, t.telemetry_speed_kmh, t.telemetry_altitude_m, t.active_started_at
      FROM public.parcels p
      JOIN public.operators o ON o.id = p.operator_id
      LEFT JOIN LATERAL (
        SELECT pb.trip_id
        FROM public.parcel_trip_bindings pb
        WHERE pb.parcel_id = p.id AND pb.active = true
        ORDER BY pb.created_at DESC
        LIMIT 1
      ) lb ON true
      LEFT JOIN public.trips t ON t.id = lb.trip_id
      WHERE p.id = ${parcelId}::uuid
      LIMIT 1
    `;
    const parcel = rows[0];
    if (!parcel) return null;

    const [timeline, exceptions] = await Promise.all([
      tx`
        SELECT id, event_type, location_lat, location_lng, terminal_name, description, actor_role, created_at
        FROM public.parcel_tracking_events
        WHERE parcel_id = ${parcelId}::uuid
        ORDER BY created_at ASC
      `,
      tx`
        SELECT id, exception_type, description, status, resolution_notes, resolved_at, created_at
        FROM public.parcel_exceptions
        WHERE parcel_id = ${parcelId}::uuid
        ORDER BY created_at DESC
      `,
    ]);

    return {
      parcel: {
        ...parcel,
        weight_kg: Number(parcel["weight_kg"]),
        fee_amount: Number(parcel["fee_amount"]),
        cod_amount: parcel["cod_amount"] !== null ? Number(parcel["cod_amount"]) : null,
      },
      timeline,
      exceptions,
    };
  });
}

export async function getStaffParcelByCode(userId: string, code: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator) throw new ForbiddenError("Operator membership required");
  const normalized = normalizeCode(code);

  const idRow = await withDbContext({ role: "service_role" }, async (tx) => {
    const r = await tx<{ id: string }[]>`
      SELECT id FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid
        AND upper(tracking_code) = ${normalized}
      LIMIT 1
    `;
    return r[0];
  });
  if (!idRow) throw new NotFoundError(`Parcel ${normalized} not found`);
  return fetchParcelDetailById(idRow.id);
}

export async function scanLoadParcelCrew(userId: string, code: string, tripId?: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role) throw new ForbiddenError("Operator membership required");
  const normalized = normalizeCode(code);

  const parcel = await withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{ id: string; status: string; origin_terminal: string; tracking_code: string }[]>`
      SELECT id, status, origin_terminal, tracking_code FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid
        AND upper(tracking_code) = ${normalized}
      LIMIT 1
    `;
    const p = rows[0];
    if (!p) throw new NotFoundError(`Parcel ${normalized} not found`);
    if (p.status !== "created") {
      throw new BadRequestError(`Parcel ${p.tracking_code} is already ${p.status.replace(/_/g, " ")}`);
    }

    if (tripId) {
      await tx`
        UPDATE public.parcel_trip_bindings SET active = false WHERE parcel_id = ${p.id}::uuid
      `;
      await tx`
        INSERT INTO public.parcel_trip_bindings (parcel_id, trip_id, boarded_at)
        VALUES (${p.id}::uuid, ${tripId}::uuid, now())
      `;
    } else {
      await tx`
        UPDATE public.parcel_trip_bindings
        SET boarded_at = now()
        WHERE parcel_id = ${p.id}::uuid AND active = true
      `;
    }

    await tx`
      UPDATE public.parcels SET status = 'loaded', updated_at = now()
      WHERE id = ${p.id}::uuid
    `;
    await tx`
      INSERT INTO public.parcel_tracking_events (
        parcel_id, event_type, terminal_name, description, actor_id, actor_role
      )
      VALUES (
        ${p.id}::uuid, 'loaded', ${p.origin_terminal},
        'Parcel scanned and loaded onto bus luggage bay',
        ${userId}::uuid, ${profile.role!}
      )
    `;
    return p;
  });

  return { ok: true as const, trackingCode: parcel.tracking_code, status: "loaded" };
}

export async function confirmParcelArrivalDispatcher(userId: string, code: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role || !["owner", "dispatcher"].includes(profile.role)) {
    throw new ForbiddenError("Only Dispatchers or Owners can confirm parcel arrival");
  }
  const normalized = normalizeCode(code);

  const parcel = await withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{
      id: string;
      tracking_code: string;
      status: string;
      receiver_phone: string;
      receiver_email: string | null;
      destination_terminal: string;
    }[]>`
      SELECT id, tracking_code, status, receiver_phone, receiver_email, destination_terminal
      FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid
        AND upper(tracking_code) = ${normalized}
      LIMIT 1
    `;
    const p = rows[0];
    if (!p) throw new NotFoundError(`Parcel ${normalized} not found`);

    await tx`
      UPDATE public.parcels SET status = 'ready_for_pickup', updated_at = now()
      WHERE id = ${p.id}::uuid
    `;
    await tx`
      UPDATE public.parcel_trip_bindings
      SET alighted_at = coalesce(alighted_at, now())
      WHERE parcel_id = ${p.id}::uuid AND active = true
    `;
    await tx`
      INSERT INTO public.parcel_tracking_events (
        parcel_id, event_type, terminal_name, description, actor_id, actor_role
      )
      VALUES (
        ${p.id}::uuid, 'ready_for_pickup', ${p.destination_terminal},
        ${`Parcel scanned at ${p.destination_terminal} — ready for pickup (OTP sent to receiver)`},
        ${userId}::uuid, ${profile.role!}
      )
    `;
    return p;
  });

  const devOtp = await generateAndStorePickupOtp({
    parcelId: parcel.id,
    trackingCode: parcel.tracking_code,
    receiverPhone: parcel.receiver_phone,
    receiverEmail: parcel.receiver_email,
    destinationTerminal: parcel.destination_terminal,
  });

  return {
    ok: true as const,
    trackingCode: parcel.tracking_code,
    status: "ready_for_pickup",
    otpSentToEmail: Boolean(parcel.receiver_email && isBrevoConfigured()),
    ...(getEnv().NODE_ENV !== "production" ? { devPickupOtp: devOtp } : {}),
  };
}

export async function completeParcelPickupDispatcher(
  userId: string,
  code: string,
  input: { pickupOtp: string; paymentMethod?: "cash" | "mobile_money" | "card" },
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role || !["owner", "dispatcher"].includes(profile.role)) {
    throw new ForbiddenError("Only Dispatchers or Owners can release parcels");
  }
  const normalized = normalizeCode(code);

  const parcel = await withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{
      id: string;
      tracking_code: string;
      status: string;
      payment_model: string;
      payment_status: string;
      cod_amount: string | number | null;
      receiver_phone: string;
      receiver_email: string | null;
      destination_terminal: string;
      pickup_otp_hash: string | null;
      pickup_otp_expires_at: string | null;
    }[]>`
      SELECT
        id, tracking_code, status, payment_model, payment_status, cod_amount,
        receiver_phone, receiver_email, destination_terminal,
        pickup_otp_hash, pickup_otp_expires_at
      FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid
        AND upper(tracking_code) = ${normalized}
      LIMIT 1
    `;
    const p = rows[0];
    if (!p) throw new NotFoundError(`Parcel ${normalized} not found`);
    if (p.status === "picked_up") {
      throw new BadRequestError("Parcel has already been picked up");
    }
    if (!p.pickup_otp_hash || !p.pickup_otp_expires_at || new Date(p.pickup_otp_expires_at).getTime() < Date.now()) {
      throw new BadRequestError("No active pickup OTP. Scan arrival first to send a pickup OTP to the receiver.");
    }
    if (hashOtp(input.pickupOtp) !== p.pickup_otp_hash) {
      throw new BadRequestError("Invalid pickup OTP. Verify the 6-digit code with the receiver.");
    }

    await tx`
      UPDATE public.parcels
      SET status = 'picked_up',
          payment_status = CASE WHEN payment_model = 'receiver_pays' THEN 'collected' ELSE payment_status END,
          paid_at = CASE WHEN payment_model = 'receiver_pays' THEN now() ELSE paid_at END,
          paid_by = CASE WHEN payment_model = 'receiver_pays' THEN 'receiver' ELSE paid_by END,
          payment_method = CASE WHEN payment_model = 'receiver_pays' THEN ${input.paymentMethod ?? "cash"} ELSE payment_method END,
          pickup_otp_hash = NULL,
          updated_at = now()
      WHERE id = ${p.id}::uuid
    `;

    await tx`
      INSERT INTO public.parcel_tracking_events (
        parcel_id, event_type, terminal_name, description, actor_id, actor_role
      )
      VALUES (
        ${p.id}::uuid, 'picked_up', ${p.destination_terminal},
        ${p.payment_model === "receiver_pays"
          ? `Parcel picked up by receiver (OTP verified) — COD K ${Number(p.cod_amount ?? 0)} collected`
          : "Parcel picked up by receiver (OTP verified). Thank you!"},
        ${userId}::uuid, ${profile.role!}
      )
    `;
    return p;
  });

  await notifyParcelEvent({
    parcelId: parcel.id,
    trackingCode: parcel.tracking_code,
    receiverPhone: parcel.receiver_phone,
    receiverEmail: parcel.receiver_email,
    subject: `[Trip Agent] Parcel ${parcel.tracking_code} delivered`,
    message: `Parcel ${parcel.tracking_code} has been picked up at ${parcel.destination_terminal}. Thank you for using Trip Agent.`,
  });

  return { ok: true as const, trackingCode: parcel.tracking_code, status: "picked_up" };
}

export async function createParcelExceptionStaff(
  userId: string,
  code: string,
  input: { exceptionType: string; description: string },
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role) throw new ForbiddenError("Operator membership required");
  const normalized = normalizeCode(code);

  const row = await withDbContext({ role: "service_role" }, async (tx) => {
    const pRows = await tx<{ id: string; tracking_code: string; receiver_phone: string; receiver_email: string | null }[]>`
      SELECT id, tracking_code, receiver_phone, receiver_email FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid AND upper(tracking_code) = ${normalized} LIMIT 1
    `;
    const p = pRows[0];
    if (!p) throw new NotFoundError(`Parcel ${normalized} not found`);

    const ex = await tx<{ id: string }[]>`
      INSERT INTO public.parcel_exceptions (parcel_id, exception_type, description, created_by, created_by_role)
      VALUES (${p.id}::uuid, ${input.exceptionType}, ${input.description}, ${userId}::uuid, ${profile.role!})
      RETURNING id
    `;
    await tx`UPDATE public.parcels SET status = 'exception', updated_at = now() WHERE id = ${p.id}::uuid`;
    await tx`
      INSERT INTO public.parcel_tracking_events (parcel_id, event_type, description, actor_id, actor_role)
      VALUES (${p.id}::uuid, 'exception', ${`Issue (${input.exceptionType}): ${input.description}`}, ${userId}::uuid, ${profile.role!})
    `;
    return { exId: ex[0]!.id, ...p };
  });

  await notifyParcelEvent({
    parcelId: row.id,
    trackingCode: row.tracking_code,
    receiverPhone: row.receiver_phone,
    receiverEmail: row.receiver_email,
    subject: `[Trip Agent] Issue reported for parcel ${row.tracking_code}`,
    message: `Issue with parcel ${row.tracking_code}: ${input.description}. Contact: ${profile.operator.phone}`,
  });

  return { id: row.exId, ok: true as const };
}

export async function resolveParcelExceptionStaff(
  userId: string,
  exceptionId: string,
  input: { status: "in_progress" | "resolved"; resolutionNotes: string },
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role || !["owner", "dispatcher"].includes(profile.role)) {
    throw new ForbiddenError("Only Dispatchers or Owners can resolve parcel exceptions");
  }

  const row = await withDbContext({ role: "service_role" }, async (tx) => {
    const updated = await tx<{ parcel_id: string }[]>`
      UPDATE public.parcel_exceptions pe
      SET status = ${input.status},
          resolution_notes = ${input.resolutionNotes},
          resolved_by = ${userId}::uuid,
          resolved_at = CASE WHEN ${input.status} = 'resolved' THEN now() ELSE resolved_at END
      FROM public.parcels p
      WHERE pe.id = ${exceptionId}::uuid
        AND p.id = pe.parcel_id
        AND p.operator_id = ${profile.operator!.id}::uuid
      RETURNING pe.parcel_id
    `;
    const u = updated[0];
    if (!u) throw new NotFoundError("Parcel exception not found");

    const pRows = await tx<{ tracking_code: string; receiver_phone: string; receiver_email: string | null }[]>`
      SELECT tracking_code, receiver_phone, receiver_email FROM public.parcels WHERE id = ${u.parcel_id}::uuid
    `;
    if (input.status === "resolved") {
      await tx`UPDATE public.parcels SET status = 'resolved', updated_at = now() WHERE id = ${u.parcel_id}::uuid`;
      await tx`
        INSERT INTO public.parcel_tracking_events (parcel_id, event_type, description, actor_id, actor_role)
        VALUES (${u.parcel_id}::uuid, 'resolved', ${`Issue resolved: ${input.resolutionNotes}`}, ${userId}::uuid, ${profile.role!})
      `;
    }
    return { parcelId: u.parcel_id, ...pRows[0]! };
  });

  if (input.status === "resolved") {
    await notifyParcelEvent({
      parcelId: row.parcelId,
      trackingCode: row.tracking_code,
      receiverPhone: row.receiver_phone,
      receiverEmail: row.receiver_email,
      subject: `[Trip Agent] Parcel ${row.tracking_code} issue resolved`,
      message: `Issue with parcel ${row.tracking_code} resolved: ${input.resolutionNotes}`,
    });
  }

  return { ok: true as const };
}

export async function getOperatorParcelFinance(userId: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !["owner", "dispatcher"].includes(profile.role ?? "")) {
    throw new ForbiddenError("Owner or Dispatcher access required");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{
      total_parcels: number;
      total_revenue: string | number;
      sender_paid_collected: string | number;
      cod_collected: string | number;
      cod_pending: string | number;
      open_exceptions: number;
    }[]>`
      SELECT
        count(*)::int AS total_parcels,
        coalesce(sum(fee_amount) FILTER (WHERE payment_status = 'collected'), 0) AS total_revenue,
        coalesce(sum(fee_amount) FILTER (WHERE payment_model = 'sender_pays' AND payment_status = 'collected'), 0) AS sender_paid_collected,
        coalesce(sum(coalesce(cod_amount, fee_amount)) FILTER (WHERE payment_model = 'receiver_pays' AND payment_status = 'collected'), 0) AS cod_collected,
        coalesce(sum(coalesce(cod_amount, fee_amount)) FILTER (WHERE payment_model = 'receiver_pays' AND payment_status = 'unpaid'), 0) AS cod_pending,
        (SELECT count(*)::int FROM public.parcel_exceptions pe JOIN public.parcels p2 ON p2.id = pe.parcel_id WHERE p2.operator_id = ${profile.operator!.id}::uuid AND pe.status <> 'resolved') AS open_exceptions
      FROM public.parcels
      WHERE operator_id = ${profile.operator!.id}::uuid
    `;
    const s = rows[0]!;
    return {
      totalParcels: s.total_parcels,
      totalRevenue: Number(s.total_revenue),
      senderPaidCollected: Number(s.sender_paid_collected),
      codCollected: Number(s.cod_collected),
      codPending: Number(s.cod_pending),
      openExceptions: s.open_exceptions,
    };
  });
}

export async function getMyParcels(userId: string) {
  return withDbContext({ role: "service_role" }, async (tx) => {
    const userRows = await tx<{ email: string | null; phone: string | null }[]>`
      SELECT email, phone FROM auth.users WHERE id = ${userId}::uuid LIMIT 1
    `;
    const u = userRows[0];
    if (!u || (!u.email && !u.phone)) return [];
    const email = u.email?.toLowerCase() ?? "";
    const phone = u.phone ?? "";

    const idRows = await tx<{ id: string }[]>`
      SELECT id FROM public.parcels
      WHERE (${phone} <> '' AND (receiver_phone = ${phone} OR sender_phone = ${phone}))
         OR (${email} <> '' AND (lower(receiver_email) = ${email} OR lower(sender_email) = ${email}))
      ORDER BY created_at DESC
      LIMIT 50
    `;

    const details = await Promise.all(idRows.map((r) => fetchParcelDetailById(r.id)));
    return details.filter((d): d is NonNullable<typeof d> => d !== null);
  });
}

export async function requestPublicParcelOtp(input: {
  trackingCode: string;
  channel?: "sms" | "email";
  phone?: string;
  email?: string;
}) {
  const code = normalizeCode(input.trackingCode);
  const rawPhone = input.phone?.trim() ? normalizePhone(input.phone) : "";
  const rawEmail = input.email?.trim().toLowerCase() || "";
  if (!rawPhone && !rawEmail) {
    throw new BadRequestError("Enter your receiver phone number or email address");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    const pRows = await tx<{
      id: string;
      tracking_code: string;
      receiver_phone: string;
      receiver_email: string | null;
    }[]>`
      SELECT id, tracking_code, receiver_phone, receiver_email
      FROM public.parcels
      WHERE upper(tracking_code) = ${code}
      LIMIT 1
    `;
    const p = pRows[0];
    const phoneMatch = Boolean(p && rawPhone && p.receiver_phone === rawPhone);
    const emailMatch = Boolean(p && rawEmail && p.receiver_email?.toLowerCase() === rawEmail);

    // Generic failure response so callers cannot discover which field matched or failed
    if (!p || (!phoneMatch && !emailMatch)) {
      throw new UnauthorizedError("We could not verify those parcel tracking details.");
    }

    const useEmail = (input.channel === "email" && emailMatch) || (!phoneMatch && emailMatch);
    const channel: "sms" | "email" = useEmail ? "email" : "sms";
    const identifier = useEmail ? p.receiver_email! : p.receiver_phone;

    const rateRows = await tx<{ cnt: number }[]>`
      SELECT count(*)::int AS cnt FROM public.parcel_tracking_otps
      WHERE identifier = ${identifier} AND created_at > now() - interval '1 hour'
    `;
    if ((rateRows[0]?.cnt ?? 0) >= 5) {
      throw new BadRequestError("Too many OTP requests. Please try again in an hour.");
    }

    const otp = String(randomInt(100000, 1000000));
    await tx`
      INSERT INTO public.parcel_tracking_otps (parcel_id, channel, identifier, otp_hash, expires_at)
      VALUES (${p.id}::uuid, ${channel}, ${identifier}, ${hashOtp(otp)}, now() + interval '5 minutes')
    `;

    if (channel === "email" && isBrevoConfigured()) {
      await sendBrevoEmail({
        toEmail: identifier,
        subject: `[Trip Agent] Tracking OTP for parcel ${p.tracking_code}`,
        textContent: `Your 6-digit tracking verification code for parcel ${p.tracking_code} is ${otp}. It expires in 5 minutes.`,
        htmlContent: `<p>Your 6-digit tracking code for parcel <strong>${p.tracking_code}</strong> is:</p><h2 style="letter-spacing:6px">${otp}</h2><p>Expires in 5 minutes.</p>`,
      }).catch(() => {});
    }

    return {
      otpSent: true as const,
      channel,
      ...(getEnv().NODE_ENV !== "production" ? { devOtp: otp } : {}),
    };
  });
}

export async function verifyPublicParcelOtp(input: {
  trackingCode: string;
  otp: string;
  phone?: string;
  email?: string;
}) {
  const code = normalizeCode(input.trackingCode);

  return withDbContext({ role: "service_role" }, async (tx) => {
    const pRows = await tx<{ id: string; tracking_code: string }[]>`
      SELECT id, tracking_code FROM public.parcels WHERE upper(tracking_code) = ${code} LIMIT 1
    `;
    const p = pRows[0];
    if (!p) throw new UnauthorizedError("Invalid verification code or parcel details.");

    const attemptRows = await tx<{ total_attempts: number }[]>`
      SELECT coalesce(sum(attempts), 0)::int AS total_attempts
      FROM public.parcel_tracking_otps
      WHERE parcel_id = ${p.id}::uuid AND created_at > now() - interval '1 hour'
    `;
    if ((attemptRows[0]?.total_attempts ?? 0) >= 3) {
      throw new BadRequestError("Maximum verification attempts reached. Try again in an hour.");
    }

    const otpRows = await tx<{ id: string; otp_hash: string; expires_at: string; verified_at: string | null }[]>`
      SELECT id, otp_hash, expires_at, verified_at
      FROM public.parcel_tracking_otps
      WHERE parcel_id = ${p.id}::uuid
      ORDER BY created_at DESC
      LIMIT 1
    `;
    const rec = otpRows[0];
    if (!rec || rec.verified_at || new Date(rec.expires_at).getTime() < Date.now()) {
      throw new UnauthorizedError("Verification code expired or invalid.");
    }

    await tx`
      UPDATE public.parcel_tracking_otps SET attempts = attempts + 1 WHERE id = ${rec.id}::uuid
    `;

    if (hashOtp(input.otp) !== rec.otp_hash) {
      throw new UnauthorizedError("Invalid verification code.");
    }

    await tx`
      UPDATE public.parcel_tracking_otps SET verified_at = now() WHERE id = ${rec.id}::uuid
    `;

    const sessionToken = await signParcelSession(p.id, p.tracking_code);
    return { sessionToken, trackingCode: p.tracking_code };
  });
}

export async function getPublicParcelTracking(sessionToken: string, code: string) {
  const session = await verifyParcelSession(sessionToken);
  if (session.trackingCode !== normalizeCode(code)) {
    throw new ForbiddenError("Tracking token does not match this parcel");
  }
  const detail = await fetchParcelDetailById(session.parcelId);
  if (!detail) throw new NotFoundError("Parcel not found");
  return detail;
}

export async function reportPublicParcelIssue(
  sessionToken: string,
  code: string,
  input: { exceptionType: string; description: string },
) {
  const session = await verifyParcelSession(sessionToken);
  if (session.trackingCode !== normalizeCode(code)) {
    throw new ForbiddenError("Tracking token does not match this parcel");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    const ex = await tx<{ id: string }[]>`
      INSERT INTO public.parcel_exceptions (parcel_id, exception_type, description, created_by_role)
      VALUES (${session.parcelId}::uuid, ${input.exceptionType}, ${input.description}, 'recipient')
      RETURNING id
    `;
    await tx`UPDATE public.parcels SET status = 'exception', updated_at = now() WHERE id = ${session.parcelId}::uuid`;
    await tx`
      INSERT INTO public.parcel_tracking_events (parcel_id, event_type, description, actor_role)
      VALUES (${session.parcelId}::uuid, 'exception', ${`Recipient reported (${input.exceptionType}): ${input.description}`}, 'recipient')
    `;
    return { ticketId: ex[0]!.id, ok: true as const };
  });
}
