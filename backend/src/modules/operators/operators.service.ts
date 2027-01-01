import { sealQrToken } from "../../utils/qr-crypto.js";
import { randomInt } from "node:crypto";
import { getEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../middleware/error-handler.js";
import { sendStaffWelcomeEmail } from "../../services/brevo.service.js";
import { normalizePhone } from "../auth/auth.schemas.js";
import { hashPassword } from "../auth/auth.service.js";
import { invalidateTripCaches, type SeatMapConfig, type ServiceMode } from "../trips/trips.service.js";
import { cascadeTripStatusToParcels } from "../parcels/parcels.service.js";
import {
  assertFmsAssignmentLocksTx,
  commitBulkFleetRows,
  findDateWindowCrewConflictsTx,
  findWeeklyCrewConflictsTx,
  findWeeklyVehicleConflictsTx,
  getWeeklyBusDecisionReport,
  listFmsVehiclesForScheduleWindow,
  listFmsVehiclesWithActiveTrips,
  previewBulkFleetFile,
  swapTripBusAtomic,
  type BulkVehiclePreviewRow,
  type FleetVehicleStatus,
} from "./fms.service.js";
import {
  createOperatorRoute,
  listOperatorRoutes,
  listOperatorVehicles,
  provisionRouteAndPublishedFareTx,
  publishNewRouteFareVersion,
  upsertVehicleTx,
  type RouteStopInput,
  type SegmentFareInput,
} from "./route-topology.service.js";

export type OperatorStaffRole = "owner" | "dispatcher" | "driver" | "conductor";

export interface OperatorDto {
  id: string;
  name: string;
  phone: string;
  approved: boolean;
  frozen_reason?: string | null;
  created_at: string;
}

function assertOperatorVerified(operator: OperatorDto) {
  if (!operator.approved) {
    throw new ForbiddenError(
      operator.frozen_reason === "kyc_expired"
        ? "Account frozen: an operator verification document has expired. Re-upload the renewed PDF for re-KYC verification."
        : "Account frozen until your business documents are uploaded and approved by Admin.",
    );
  }
}

export interface OperatorTripDto {
  id: string;
  operator_id: string;
  schedule_template_id: string | null;
  route_id: string | null;
  vehicle_id: string | null;
  fare_version_id: string | null;
  service_mode: ServiceMode;
  current_stop_sequence: number;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  price: number;
  seats_total: number;
  bus_name: string | null;
  bus_type: string;
  distance_km: number | null;
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  driver_user_id: string | null;
  driver_name: string | null;
  conductor_user_id: string | null;
  conductor_name: string | null;
  origin_dispatcher_id: string | null;
  origin_dispatcher_name: string | null;
  destination_dispatcher_id: string | null;
  destination_dispatcher_name: string | null;
  halfway_handed_over_at: string | null;
  vehicle_fleet_status: string | null;
  active_started_at: string | null;
  active_ended_at: string | null;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_updated_at: string | null;
  telemetry_heading: number | null;
  telemetry_speed_kmh: number | null;
  telemetry_altitude_m: number | null;
  status: string;
  live_status: string;
  fms_status: string;
  station_arrived_at: string | null;
  start_odometer_km: number | null;
  end_odometer_km: number | null;
  actual_distance_km: number | null;
  odometer_variance_flagged: boolean;
  odometer_variance_pct: number | null;
  delay_minutes: number;
  created_at: string;
  trip_stops: {
    id: string;
    trip_id: string;
    kind: "pickup" | "dropoff";
    name: string;
    stop_time: string | null;
    stop_sequence: number | null;
    allow_pickup: boolean;
    allow_dropoff: boolean;
    stop_status: string;
    actual_arrival_at: string | null;
    actual_departure_at: string | null;
  }[];
  seat_blocks: {
    seat_no: number;
    seat_code: string;
    reason: string;
    note: string | null;
    pickup_stop_sequence: number;
    dropoff_stop_sequence: number | null;
  }[];
}

export interface OperatorBookingDto {
  id: string;
  trip_id: string;
  ticket_code: string;
  passenger_name: string;
  phone: string;
  seats: number;
  seat_numbers: number[];
  seat_codes: string[];
  total: number;
  service_mode: ServiceMode | null;
  pickup_stop_sequence: number | null;
  dropoff_stop_sequence: number | null;
  payment_method: string;
  payment_ref: string | null;
  payment_status: string;
  booking_channel?: "online" | "dispatcher_booth";
  booked_by_user_id?: string | null;
  hold_expires_at: string | null;
  status: string;
  created_at: string;
  trips: {
    origin: string;
    destination: string;
    depart_at: string;
    operator_id: string;
    service_mode: ServiceMode;
  };
  pickup: { name: string } | null;
  dropoff: { name: string } | null;
}

export interface OperatorStaffMemberDto {
  user_id: string;
  role: OperatorStaffRole;
  is_active: boolean;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
  weekly_trips_count: number;
  weekly_hours: number;
  weekly_days: number[];
  recurring_days_count: number;
}

export async function getOperatorProfile(userId: string): Promise<{
  operator: OperatorDto | null;
  role: OperatorStaffRole | null;
  isActive: boolean;
  hasConductors: boolean;
  isAdmin: boolean;
}> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const [memberRows, roleRows] = await Promise.all([
      tx<(OperatorDto & { tpin: string | null; frozen_reason: string | null; logo_data_url: string | null; staff_role: OperatorStaffRole; is_active: boolean; has_conductors: boolean })[]>`
        SELECT
          o.id, o.name, o.phone, o.approved, o.created_at, o.tpin, o.frozen_reason, o.logo_data_url,
          m.role::text AS staff_role,
          m.is_active,
          exists (
            SELECT 1 FROM public.operator_members c
            WHERE c.operator_id = o.id AND c.role = 'conductor' AND c.is_active = true
          ) AS has_conductors
        FROM public.operator_members m
        JOIN public.operators o ON o.id = m.operator_id
        WHERE m.user_id = ${userId}::uuid
        LIMIT 1
      `,
      tx<{ role: string }[]>`
        SELECT role::text AS role FROM public.user_roles WHERE user_id = ${userId}::uuid
      `,
    ]);

    const first = memberRows[0];
    return {
      operator: first
        ? {
          id: first.id,
          name: first.name,
          phone: first.phone,
          approved: first.approved,
          created_at: first.created_at,
          ...(first.tpin ? { tpin: first.tpin } : {}),
          ...(first.frozen_reason ? { frozen_reason: first.frozen_reason } : {}),
          ...(first.logo_data_url ? { logo_data_url: first.logo_data_url } : {}),
        }
        : null,
      role: first?.staff_role ?? null,
      isActive: first?.is_active ?? false,
      hasConductors: first?.has_conductors ?? false,
      isAdmin: roleRows.some((r) => r.role === "admin"),
    };
  });
}

async function requireWebPortalRole(
  userId: string,
  allowedRoles: OperatorStaffRole[],
): Promise<{ operator: OperatorDto; role: OperatorStaffRole }> {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role) {
    throw new NotFoundError("Operator registration not found");
  }
  if (!profile.isActive) {
    throw new ForbiddenError("Your staff account is currently marked Inactive / On Leave");
  }
  if (!allowedRoles.includes(profile.role)) {
    throw new ForbiddenError("You do not have web portal permission for this action");
  }
  return { operator: profile.operator, role: profile.role };
}

function decodeAndValidatePdfBase64(raw: string): { cleanBase64: string; byteLength: number } {
  const clean = raw.replace(/^data:application\/pdf;base64,/i, "").replace(/\s+/g, "");
  const buf = Buffer.from(clean, "base64");
  if (buf.length < 16 || buf.length > 5 * 1024 * 1024) {
    throw new BadRequestError("Each PDF document must be between 1 KB and 5 MB.");
  }
  const header = buf.subarray(0, 5).toString("ascii");
  if (header !== "%PDF-") {
    throw new BadRequestError("Uploaded file is not a valid PDF document.");
  }
  return { cleanBase64: clean, byteLength: buf.length };
}

export async function registerOperator(
  userId: string,
  input: {
    name: string;
    phone: string;
    tpin?: string;
    logoDataUrl?: string;
    documents?: { docLabel: string; fileName: string; mimeType: "application/pdf"; fileBase64: string }[];
  },
): Promise<string> {
  const docs = input.documents ?? [];
  if (docs.length > 5) {
    throw new BadRequestError("You can upload a maximum of 5 legal/business PDF documents.");
  }
  const validatedDocs = docs.map((d) => {
    const { cleanBase64, byteLength } = decodeAndValidatePdfBase64(d.fileBase64);
    return {
      docLabel: d.docLabel.trim(),
      fileName: d.fileName.trim(),
      fileBase64: cleanBase64,
      sizeBytes: byteLength,
    };
  });

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      SELECT public.register_operator(${input.name}, ${input.phone}) AS id
    `;
    const id = rows[0]?.id;
    if (!id) throw new Error("Failed to register operator");

    const tpinVal = input.tpin?.trim() || null;
    if (input.logoDataUrl || tpinVal) {
      await tx`
        UPDATE public.operators
        SET logo_data_url = COALESCE(${input.logoDataUrl ?? null}, logo_data_url),
            tpin = COALESCE(${tpinVal}, tpin)
        WHERE id = ${id}::uuid
      `;
    }

    for (const d of validatedDocs) {
      await tx`
        INSERT INTO public.operator_documents (
          operator_id, doc_label, file_name, mime_type, size_bytes, file_base64
        )
        VALUES (
          ${id}::uuid, ${d.docLabel}, ${d.fileName}, 'application/pdf', ${d.sizeBytes}, ${d.fileBase64}
        )
      `;
    }
    return id;
  });
}

export async function listOwnOperatorDocuments(userId: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator) throw new NotFoundError("Operator registration not found");
  return withDbContext({ role: "service_role" }, async (tx) => {
    return tx`
      SELECT id, doc_label, file_name, mime_type, size_bytes, status, admin_notes, expires_at, reviewed_at, created_at
      FROM public.operator_documents
      WHERE operator_id = ${profile.operator!.id}::uuid
      ORDER BY created_at ASC
    `;
  });
}

export async function addOwnOperatorDocument(
  userId: string,
  doc: { docLabel: string; fileName: string; mimeType: "application/pdf"; fileBase64: string; expiresAt?: string | null },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  const { cleanBase64, byteLength } = decodeAndValidatePdfBase64(doc.fileBase64);

  return withDbContext({ role: "service_role" }, async (tx) => {
    const cntRows = await tx<{ cnt: number }[]>`
      SELECT count(*)::int AS cnt FROM public.operator_documents WHERE operator_id = ${operator.id}::uuid
    `;
    if ((cntRows[0]?.cnt ?? 0) >= 5) {
      throw new BadRequestError("Maximum of 5 verification documents reached. Remove one or re-upload a rejected document.");
    }
    const rows = await tx<{ id: string }[]>`
      INSERT INTO public.operator_documents (
        operator_id, doc_label, file_name, mime_type, size_bytes, file_base64, expires_at
      )
      VALUES (
        ${operator.id}::uuid, ${doc.docLabel.trim()}, ${doc.fileName.trim()}, 'application/pdf', ${byteLength}, ${cleanBase64},
        ${doc.expiresAt || null}::date
      )
      RETURNING id
    `;
    return { id: rows[0]!.id };
  });
}

export async function replaceOwnOperatorDocument(
  userId: string,
  docId: string,
  doc: { docLabel?: string; fileName: string; mimeType: "application/pdf"; fileBase64: string; expiresAt?: string | null },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  const { cleanBase64, byteLength } = decodeAndValidatePdfBase64(doc.fileBase64);

  return withDbContext({ role: "service_role" }, async (tx) => {
    const existingRows = await tx<{ id: string; status: string; doc_label: string }[]>`
      SELECT id, status, doc_label FROM public.operator_documents
      WHERE id = ${docId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const existing = existingRows[0];
    if (!existing) throw new NotFoundError("Document not found");

    // Reset ONLY this document to pending so other already-approved documents remain approved
    await tx`
      UPDATE public.operator_documents
      SET doc_label = coalesce(${doc.docLabel?.trim() || null}, doc_label),
          file_name = ${doc.fileName.trim()},
          size_bytes = ${byteLength},
          file_base64 = ${cleanBase64},
          expires_at = CASE WHEN ${doc.expiresAt !== undefined} THEN ${doc.expiresAt || null}::date ELSE expires_at END,
          status = 'pending',
          admin_notes = NULL,
          reviewed_by = NULL,
          reviewed_at = NULL,
          created_at = now()
      WHERE id = ${docId}::uuid AND operator_id = ${operator.id}::uuid
    `;
    return { id: docId, status: "pending" as const };
  });
}

export async function getOperatorComplianceAlerts(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "service_role" }, async (tx) => {
    const [notifications, expiringVehicles] = await Promise.all([
      tx`
        SELECT id, kind, title, body, meta, read_at, created_at
        FROM public.user_notifications
        WHERE user_id = ${userId}::uuid
          AND kind IN ('vehicle_compliance', 'operator_kyc')
        ORDER BY created_at DESC
        LIMIT 30
      `,
      tx<{
        id: string;
        registration_no: string;
        insurance_expires_at: string | null;
        road_tax_expires_at: string | null;
        fitness_expires_at: string | null;
      }[]>`
        SELECT id, registration_no, insurance_expires_at, road_tax_expires_at, fitness_expires_at
        FROM public.vehicles
        WHERE operator_id = ${operator.id}::uuid
          AND active = true
          AND (
            (insurance_expires_at IS NOT NULL AND insurance_expires_at <= current_date + 30)
            OR (road_tax_expires_at IS NOT NULL AND road_tax_expires_at <= current_date + 30)
            OR (fitness_expires_at IS NOT NULL AND fitness_expires_at <= current_date + 30)
          )
        ORDER BY registration_no ASC
      `,
    ]);
    return { notifications, expiringVehicles };
  });
}

export async function deleteOwnOperatorDocument(userId: string, docId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  return withDbContext({ role: "service_role" }, async (tx) => {
    await tx`
      DELETE FROM public.operator_documents
      WHERE id = ${docId}::uuid AND operator_id = ${operator.id}::uuid
    `;
    return { ok: true as const };
  });
}

export async function updateOwnOperatorLogo(userId: string, logoDataUrl: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  return withDbContext({ role: "service_role" }, async (tx) => {
    await tx`UPDATE public.operators SET logo_data_url = ${logoDataUrl} WHERE id = ${operator.id}::uuid`;
    return { ok: true as const };
  });
}

export async function getOperatorDashboard(
  userId: string,
  operatorId: string,
  page = 0,
  limit = 50,
): Promise<{
  trips: OperatorTripDto[];
  bookings: OperatorBookingDto[];
}> {
  const offset = page * limit;

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const [tripRows, bookingRows] = await Promise.all([
      tx<(Omit<OperatorTripDto, "price" | "distance_km"> & { price: string | number; distance_km: string | number | null })[]>`
        SELECT
          t.id, t.operator_id, t.schedule_template_id, t.route_id, t.vehicle_id, t.fare_version_id,
          t.service_mode, t.current_stop_sequence,
          t.origin, t.destination, t.depart_at, t.eta_at,
          t.price, t.seats_total, t.bus_name, t.bus_type, t.distance_km, t.seat_layout, t.seat_config,
          t.amenities, t.driver_user_id,
          nullif(trim(dp.full_name), '') AS driver_name,
          t.conductor_user_id,
          nullif(trim(cp.full_name), '') AS conductor_name,
          t.origin_dispatcher_id,
          nullif(trim(odp.full_name), '') AS origin_dispatcher_name,
          t.destination_dispatcher_id,
          nullif(trim(ddp.full_name), '') AS destination_dispatcher_name,
          t.halfway_handed_over_at,
          v.fleet_status AS vehicle_fleet_status,
          t.active_started_at,
          t.active_ended_at, t.gps_latitude, t.gps_longitude, t.gps_updated_at,
          t.telemetry_heading, t.telemetry_speed_kmh, t.telemetry_altitude_m,
          t.status, t.live_status, t.fms_status, t.station_arrived_at,
          t.start_odometer_km, t.end_odometer_km, t.actual_distance_km,
          t.odometer_variance_flagged, t.odometer_variance_pct,
          t.delay_minutes, t.created_at,
          coalesce(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'id', s.id,
                  'trip_id', s.trip_id,
                  'kind', s.kind,
                  'name', s.name,
                  'stop_time', s.stop_time,
                  'stop_sequence', s.stop_sequence,
                  'allow_pickup', s.allow_pickup,
                  'allow_dropoff', s.allow_dropoff,
                  'stop_status', s.stop_status,
                  'actual_arrival_at', s.actual_arrival_at,
                  'actual_departure_at', s.actual_departure_at
                )
                ORDER BY coalesce(s.stop_sequence, 999) ASC, s.stop_time ASC NULLS LAST
              )
              FROM public.trip_stops s
              WHERE s.trip_id = t.id
            ),
            '[]'::jsonb
          ) AS trip_stops,
          coalesce(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'seat_no', sb.seat_no,
                  'seat_code', sb.seat_code,
                  'reason', sb.reason,
                  'note', sb.note,
                  'pickup_stop_sequence', sb.pickup_stop_sequence,
                  'dropoff_stop_sequence', sb.dropoff_stop_sequence
                )
                ORDER BY sb.seat_no ASC
              )
              FROM public.seat_blocks sb
              WHERE sb.trip_id = t.id
            ),
            '[]'::jsonb
          ) AS seat_blocks
        FROM public.trips t
        LEFT JOIN public.vehicles v ON v.id = t.vehicle_id
        LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
        LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
        LEFT JOIN public.profiles odp ON odp.id = t.origin_dispatcher_id
        LEFT JOIN public.profiles ddp ON ddp.id = t.destination_dispatcher_id
        WHERE t.operator_id = ${operatorId}::uuid
        ORDER BY t.depart_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `,
      tx<(Omit<OperatorBookingDto, "total"> & { total: string | number })[]>`
        SELECT
          b.id, b.trip_id, b.ticket_code, b.passenger_name, b.phone,
          b.seats, b.seat_numbers, b.seat_codes, b.total,
          coalesce(b.service_mode, t.service_mode) AS service_mode,
          b.pickup_stop_sequence, b.dropoff_stop_sequence,
          b.payment_method, b.payment_ref,
          b.payment_status, b.booking_channel, b.booked_by_user_id, b.hold_expires_at, b.status, b.created_at,
          jsonb_build_object(
            'origin', t.origin,
            'destination', t.destination,
            'depart_at', t.depart_at,
            'operator_id', t.operator_id,
            'service_mode', t.service_mode
          ) AS trips,
          CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('name', p.name) ELSE NULL END AS pickup,
          CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('name', d.name) ELSE NULL END AS dropoff
        FROM public.bus_bookings b
        JOIN public.trips t ON t.id = b.trip_id
        LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
        LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
        WHERE t.operator_id = ${operatorId}::uuid
        ORDER BY b.created_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `,
    ]);

    return {
      trips: tripRows.map((t) => ({
        ...t,
        price: Number(t.price),
        distance_km: t.distance_km !== null ? Number(t.distance_km) : null,
      })),
      bookings: bookingRows.map((b) => ({ ...b, total: Number(b.total) })),
    };
  });
}

async function assertCrewMembers(
  operatorId: string,
  driverUserId?: string | null,
  conductorUserId?: string | null,
  requireDriver = true,
) {
  await withDbContext({ role: "service_role" }, async (tx) => {
    if (requireDriver && !driverUserId) {
      throw new BadRequestError("Assign a driver from your operator team");
    }
    if (driverUserId) {
      const driverRows = await tx<{ user_id: string; is_active: boolean }[]>`
        SELECT user_id, is_active FROM public.operator_members
        WHERE operator_id = ${operatorId}::uuid AND user_id = ${driverUserId}::uuid AND role = 'driver'
        LIMIT 1
      `;
      if (!driverRows[0]) {
        throw new BadRequestError("Assigned driver must belong to your operator team with the driver role");
      }
      if (!driverRows[0].is_active) {
        throw new BadRequestError("Selected driver is currently marked Inactive / On Leave and cannot be assigned");
      }
    }

    if (conductorUserId) {
      const condRows = await tx<{ user_id: string; is_active: boolean }[]>`
        SELECT user_id, is_active FROM public.operator_members
        WHERE operator_id = ${operatorId}::uuid AND user_id = ${conductorUserId}::uuid AND role = 'conductor'
        LIMIT 1
      `;
      if (!condRows[0]) {
        throw new BadRequestError("Assigned conductor must belong to your operator team with the conductor role");
      }
      if (!condRows[0].is_active) {
        throw new BadRequestError("Selected conductor is currently marked Inactive / On Leave and cannot be assigned");
      }
    }
  });
}

function parseHhMmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  return Number(hStr) * 60 + Number(mStr);
}

function normalizeStopsForRouteInput(params: {
  origin: string;
  destination: string;
  serviceMode: ServiceMode;
  durationMinutes: number;
  departMs: number;
  departTimeLocal: string;
  stops: {
    kind?: "pickup" | "dropoff" | undefined;
    name: string;
    stopTime?: string | null | undefined;
    stopTimeLocal?: string | null | undefined;
    offsetMinutes?: number | undefined;
    stopSequence?: number | undefined;
    allowPickup?: boolean | undefined;
    allowDropoff?: boolean | undefined;
    arrivalOffsetMinutes?: number | undefined;
    departureOffsetMinutes?: number | undefined;
  }[];
}): RouteStopInput[] {
  if (params.stops.length === 0) {
    return [
      {
        stopSequence: 1,
        stopName: params.origin.trim(),
        arrivalOffsetMinutes: 0,
        departureOffsetMinutes: 0,
        allowPickup: true,
        allowDropoff: false,
      },
      {
        stopSequence: 2,
        stopName: params.destination.trim(),
        arrivalOffsetMinutes: params.durationMinutes,
        departureOffsetMinutes: params.durationMinutes,
        allowPickup: false,
        allowDropoff: true,
      },
    ];
  }

  const baseDepMin = parseHhMmToMinutes(params.departTimeLocal);

  const raw: RouteStopInput[] = params.stops.map((s, idx) => {
    const seq = s.stopSequence ?? idx + 1;
    let offset = s.arrivalOffsetMinutes ?? s.offsetMinutes;
    if (offset === undefined) {
      if (s.stopTimeLocal) {
        let diff = parseHhMmToMinutes(s.stopTimeLocal) - baseDepMin;
        if (diff < 0) diff += 24 * 60;
        offset = Math.max(0, diff);
      } else if (s.stopTime) {
        offset = Math.max(0, Math.round((new Date(s.stopTime).getTime() - params.departMs) / 60_000));
      } else {
        offset = idx === 0 ? 0 : params.durationMinutes;
      }
    }
    const depOffset = s.departureOffsetMinutes ?? offset;
    const isFirst = idx === 0;
    const isLast = idx === params.stops.length - 1;
    return {
      stopSequence: seq,
      stopName: s.name.trim(),
      arrivalOffsetMinutes: offset,
      departureOffsetMinutes: Math.max(offset, depOffset),
      allowPickup: s.allowPickup ?? (isFirst ? true : isLast ? false : s.kind !== "dropoff"),
      allowDropoff: s.allowDropoff ?? (isFirst ? false : isLast ? true : s.kind === "dropoff" || true),
    };
  });

  if (params.serviceMode === "direct_express" && raw.length > 2) {
    throw new BadRequestError(
      "Direct express trips cannot include intermediate stops (origin and destination only). Switch Service Mode to Enroute (Segmented) to add stops.",
    );
  }

  const sorted = [...raw].sort((a, b) => a.stopSequence - b.stopSequence);
  return sorted.map((s, idx) => ({
    ...s,
    stopSequence: idx + 1,
    allowPickup: idx === 0 ? true : idx === sorted.length - 1 ? false : s.allowPickup,
    allowDropoff: idx === 0 ? false : idx === sorted.length - 1 ? true : s.allowDropoff,
  }));
}

export async function createOperatorTrip(
  userId: string,
  input: {
    operatorId: string;
    routeId?: string | null;
    vehicleId?: string | null;
    fareVersionId?: string | null;
    serviceMode?: ServiceMode;
    origin: string;
    destination: string;
    departAt?: string;
    etaAt?: string;
    departTimeLocal?: string;
    etaTimeLocal?: string;
    durationMinutes?: number;
    price: number;
    seatsTotal: number;
    busType: string;
    busName?: string | null;
    distanceKm?: number | null;
    seatLayout?: string;
    seatConfig?: SeatMapConfig;
    amenities?: string[];
    driverUserId?: string | null;
    conductorUserId?: string | null;
    originDispatcherId?: string | null;
    destinationDispatcherId?: string | null;
    scheduleMode?: "once" | "permanent";
    daysOfWeek?: number[];
    horizonDays?: number;
    stops: {
      kind?: "pickup" | "dropoff";
      name: string;
      stopTime?: string | null;
      stopTimeLocal?: string | null;
      stopSequence?: number;
      allowPickup?: boolean;
      allowDropoff?: boolean;
      arrivalOffsetMinutes?: number;
      departureOffsetMinutes?: number;
    }[];
    segmentFares?: SegmentFareInput[];
  },
): Promise<{ id?: string; templateId?: string; routeId: string; fareVersionId: string; createdCount: number }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  assertOperatorVerified(operator);
  if (operator.id !== input.operatorId) {
    throw new ForbiddenError("Operator mismatch");
  }

  let departMs: number;
  let etaMs: number;
  let durationMinutes: number;
  let departTimeLocal: string;
  let lusakaDate: string;

  if (input.departAt && input.etaAt) {
    departMs = new Date(input.departAt).getTime();
    etaMs = new Date(input.etaAt).getTime();
    if (etaMs <= departMs) {
      throw new BadRequestError("ETA must be after departure");
    }
    durationMinutes = Math.max(15, Math.round((etaMs - departMs) / 60_000));
    const dObj = new Date(departMs);
    lusakaDate = dObj.toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
    departTimeLocal = dObj.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Africa/Lusaka",
    });
  } else if (input.scheduleMode === "permanent" && input.departTimeLocal) {
    departTimeLocal = input.departTimeLocal;
    lusakaDate = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
    departMs = new Date(`${lusakaDate}T${departTimeLocal}:00+02:00`).getTime();
    if (input.durationMinutes) {
      durationMinutes = Math.max(15, input.durationMinutes);
    } else if (input.etaTimeLocal) {
      let diff = parseHhMmToMinutes(input.etaTimeLocal) - parseHhMmToMinutes(departTimeLocal);
      if (diff <= 0) diff += 24 * 60;
      durationMinutes = Math.max(15, diff);
    } else {
      throw new BadRequestError("Arrival time is required");
    }
    etaMs = departMs + durationMinutes * 60_000;
  } else {
    throw new BadRequestError("Departure and arrival date/time are required");
  }

  const serviceMode: ServiceMode = input.serviceMode ?? "direct_express";

  const defaultConfig: SeatMapConfig = input.seatConfig ?? {
    leftCols: 2,
    rightCols: 2,
    tiers: [{ id: "economy", name: "Standard", price: null, rows: [] }],
  };
  const layoutLabel =
    input.seatLayout ?? `${defaultConfig.leftCols}x${defaultConfig.rightCols}`;
  const seatConfigJson = JSON.stringify(defaultConfig);
  const amenitiesCsv = (input.amenities ?? []).join(",");

  const normalizedStops = normalizeStopsForRouteInput({
    origin: input.origin,
    destination: input.destination,
    serviceMode,
    durationMinutes,
    departMs,
    departTimeLocal,
    stops: input.stops,
  });

  const isPermanent = input.scheduleMode === "permanent";
  await assertCrewMembers(operator.id, input.driverUserId, input.conductorUserId, !isPermanent);

  const result = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    // Resolve or provision canonical Vehicle
    let vehicleId = input.vehicleId ?? null;
    if (!vehicleId && input.busName?.trim()) {
      vehicleId = await upsertVehicleTx(tx, {
        operatorId: operator.id,
        registrationNo: input.busName,
        fleetName: input.busName,
        busType: input.busType,
        seatsTotal: input.seatsTotal,
        seatLayout: layoutLabel,
        seatConfig: defaultConfig,
        amenities: input.amenities ?? [],
      });
    }

    // Resolve or provision canonical Route & published Fare Version
    let routeId = input.routeId ?? null;
    let fareVersionId = input.fareVersionId ?? null;
    let orderedStops = normalizedStops;

    if (routeId) {
      const rRows = await tx<{ service_mode: ServiceMode }[]>`
        SELECT service_mode FROM public.routes WHERE id = ${routeId}::uuid AND operator_id = ${operator.id}::uuid LIMIT 1
      `;
      if (!rRows[0]) throw new NotFoundError("Selected route not found");
      if (!fareVersionId) {
        const fvRows = await tx<{ id: string }[]>`
          SELECT id FROM public.route_fare_versions
          WHERE route_id = ${routeId}::uuid AND status = 'published'
          ORDER BY effective_from DESC, version_number DESC
          LIMIT 1
        `;
        fareVersionId = fvRows[0]?.id ?? null;
      }
      const rsRows = await tx<RouteStopInput[]>`
        SELECT
          stop_sequence AS "stopSequence",
          stop_name AS "stopName",
          terminal_id AS "terminalId",
          arrival_offset_minutes AS "arrivalOffsetMinutes",
          departure_offset_minutes AS "departureOffsetMinutes",
          allow_pickup AS "allowPickup",
          allow_dropoff AS "allowDropoff"
        FROM public.route_stops
        WHERE route_id = ${routeId}::uuid
        ORDER BY stop_sequence ASC
      `;
      if (rsRows.length >= 2) {
        orderedStops = rsRows;
      }
    }

    if (!routeId || !fareVersionId) {
      const provisioned = await provisionRouteAndPublishedFareTx(tx, {
        operatorId: operator.id,
        userId,
        origin: input.origin,
        destination: input.destination,
        serviceMode,
        distanceKm: input.distanceKm ?? null,
        durationMinutes,
        stops: orderedStops,
        masterPriceZmw: input.price,
        segmentFares: input.segmentFares,
        seatConfig: defaultConfig,
      });
      routeId = provisioned.routeId;
      fareVersionId = provisioned.fareVersionId;
      orderedStops = provisioned.orderedStops;
    }

    const insertStopsForTrip = async (tripId: string, baseDepartIso: string) => {
      const baseMs = new Date(baseDepartIso).getTime();
      for (let idx = 0; idx < orderedStops.length; idx++) {
        const s = orderedStops[idx]!;
        const arrIso = new Date(baseMs + s.arrivalOffsetMinutes * 60_000).toISOString();
        const depIso = new Date(baseMs + s.departureOffsetMinutes * 60_000).toISOString();
        const legacyKind = idx === orderedStops.length - 1 ? "dropoff" : "pickup";
        await tx`
          INSERT INTO public.trip_stops (
            trip_id, terminal_id, stop_sequence, kind, name, stop_time,
            allow_pickup, allow_dropoff, scheduled_arrival_at, scheduled_departure_at
          )
          VALUES (
            ${tripId}::uuid,
            ${s.terminalId ?? null}::uuid,
            ${s.stopSequence},
            ${legacyKind},
            ${s.stopName},
            ${depIso}::timestamptz,
            ${s.allowPickup},
            ${s.allowDropoff},
            ${arrIso}::timestamptz,
            ${depIso}::timestamptz
          )
        `;
      }
    };

    const templateStops = orderedStops.map((s, idx) => ({
      stopSequence: s.stopSequence,
      kind: idx === orderedStops.length - 1 ? "dropoff" : "pickup",
      name: s.stopName,
      offsetMinutes: s.departureOffsetMinutes,
      allowPickup: s.allowPickup,
      allowDropoff: s.allowDropoff,
    }));

    const daysCsv = (input.daysOfWeek ?? []).join(",");
    const daysOfWeek = input.daysOfWeek ?? [];

    if (input.scheduleMode === "permanent") {
      // Permanent routes start published=false so operators configure Mon-Sun driver/bus rotations in Schedules before activating
      const tplRows = await tx<{ id: string }[]>`
        INSERT INTO public.schedule_templates (
          operator_id, route_id, vehicle_id, fare_version_id, service_mode,
          origin, destination, depart_time_local, duration_minutes,
          price, seats_total, bus_type, bus_name, distance_km,
          driver_user_id, conductor_user_id, is_permanent, published,
          seat_layout, seat_config, amenities, stops, days_of_week
        )
        VALUES (
          ${operator.id}::uuid,
          ${routeId}::uuid,
          ${vehicleId}::uuid,
          ${fareVersionId}::uuid,
          ${serviceMode},
          ${input.origin},
          ${input.destination},
          ${departTimeLocal},
          ${durationMinutes},
          ${input.price},
          ${input.seatsTotal},
          ${input.busType},
          ${input.busName ? input.busName : null},
          ${input.distanceKm ?? null},
          ${null}::uuid,
          ${null}::uuid,
          true,
          false,
          ${layoutLabel},
          ${seatConfigJson}::text::jsonb,
          CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
          ${JSON.stringify(templateStops)}::jsonb,
          string_to_array(${daysCsv}, ',')::int[]
        )
        RETURNING id
      `;
      const templateId = tplRows[0]?.id;
      if (!templateId) throw new Error("Failed to create permanent schedule");

      for (const dow of daysOfWeek) {
        await tx`
          INSERT INTO public.schedule_template_day_assignments (
            schedule_template_id, day_of_week, active, vehicle_id, bus_name, bus_type
          )
          VALUES (
            ${templateId}::uuid, ${dow}, true, ${vehicleId}::uuid,
            ${input.busName ? input.busName : null}, ${input.busType}
          )
          ON CONFLICT (schedule_template_id, day_of_week) DO NOTHING
        `;
      }

      return { templateId, routeId, fareVersionId, createdCount: 0 };
    }

    const departIsoFinal = input.departAt ?? new Date(departMs).toISOString();
    const etaIsoFinal = input.etaAt ?? new Date(etaMs).toISOString();

    // Prevent double-booking vehicles, drivers, or conductors on overlapping time windows (with 30-min turnaround buffer)
    await assertFmsAssignmentLocksTx(tx, {
      operatorId: input.operatorId,
      departAtIso: departIsoFinal,
      etaAtIso: etaIsoFinal,
      ...(vehicleId ? { vehicleId } : {}),
      ...(input.driverUserId ? { driverUserId: input.driverUserId } : {}),
      ...(input.conductorUserId ? { conductorUserId: input.conductorUserId } : {}),
    });

    const tripRows = await tx<{ id: string }[]>`
      INSERT INTO public.trips (
        operator_id, route_id, vehicle_id, fare_version_id, service_mode,
        origin, destination, depart_at, eta_at,
        price, seats_total, bus_type, bus_name, distance_km, seat_layout, seat_config,
        amenities, driver_user_id, conductor_user_id, origin_dispatcher_id, destination_dispatcher_id
      )
      VALUES (
        ${input.operatorId}::uuid,
        ${routeId}::uuid,
        ${vehicleId}::uuid,
        ${fareVersionId}::uuid,
        ${serviceMode},
        ${input.origin},
        ${input.destination},
        ${departIsoFinal}::timestamptz,
        ${etaIsoFinal}::timestamptz,
        ${input.price},
        ${input.seatsTotal},
        ${input.busType},
        ${input.busName ? input.busName : null},
        ${input.distanceKm ?? null},
        ${layoutLabel},
        ${seatConfigJson}::text::jsonb,
        CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
        ${input.driverUserId ?? null}::uuid,
        ${input.conductorUserId ?? null}::uuid,
        ${input.originDispatcherId ?? null}::uuid,
        ${input.destinationDispatcherId ?? null}::uuid
      )
      RETURNING id
    `;

    const trip = tripRows[0];
    if (!trip) throw new Error("Couldn't create trip");
    await insertStopsForTrip(trip.id, departIsoFinal);

    return { id: trip.id, routeId, fareVersionId, createdCount: 1 };
  });

  await invalidateTripCaches(result.id);
  return result;
}

export async function updateOperatorTrip(
  userId: string,
  tripId: string,
  patch: {
    live_status?: string;
    delay_minutes?: number;
    status?: string;
    driver_user_id?: string | null;
    conductor_user_id?: string | null;
    origin_dispatcher_id?: string | null;
    destination_dispatcher_id?: string | null;
    vehicle_id?: string | null;
    bus_name?: string | null;
    bus_type?: string | null;
    distance_km?: number | null;
  },
): Promise<{ id: string }> {
  const { operator, role } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const updated = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const curRows = await tx<{
      depart_at: string;
      eta_at: string;
      origin_dispatcher_id: string | null;
      destination_dispatcher_id: string | null;
      halfway_handed_over_at: string | null;
      depart_date_zm: string;
      today_zm: string;
    }[]>`
      SELECT
        depart_at, eta_at, origin_dispatcher_id, destination_dispatcher_id, halfway_handed_over_at,
        to_char(depart_at AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS depart_date_zm,
        to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS today_zm
      FROM public.trips
      WHERE id = ${tripId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const cur = curRows[0];
    if (!cur) throw new NotFoundError("Trip not found");

    // Dispatchers can only change live status of trips assigned to them and strictly on the same day.
    if (role === "dispatcher" && patch.live_status !== undefined) {
      const assignedToMe =
        cur.origin_dispatcher_id === userId || cur.destination_dispatcher_id === userId;
      if ((cur.origin_dispatcher_id || cur.destination_dispatcher_id) && !assignedToMe) {
        throw new ForbiddenError("You can only change status for trips assigned to you");
      }
      if (cur.depart_date_zm !== cur.today_zm) {
        throw new BadRequestError("You can only change live status for today's departures");
      }
      if (cur.origin_dispatcher_id && cur.destination_dispatcher_id) {
        const isOriginSide = !cur.halfway_handed_over_at;
        if (isOriginSide && cur.origin_dispatcher_id !== userId) {
          throw new ForbiddenError("This trip is still with the Origin Dispatcher until the halfway point");
        }
        if (!isOriginSide && cur.destination_dispatcher_id !== userId) {
          throw new ForbiddenError("This trip has handed over to the Destination Dispatcher");
        }
      }
    }

    if (patch.driver_user_id !== undefined || patch.conductor_user_id !== undefined) {
      await assertCrewMembers(
        operator.id,
        patch.driver_user_id ?? undefined,
        patch.conductor_user_id ?? undefined,
        false,
      );
    }

    if (patch.vehicle_id || patch.driver_user_id || patch.conductor_user_id) {
      await assertFmsAssignmentLocksTx(tx, {
        operatorId: operator.id,
        departAtIso: cur.depart_at,
        etaAtIso: cur.eta_at,
        excludeTripId: tripId,
        ...(patch.vehicle_id ? { vehicleId: patch.vehicle_id } : {}),
        ...(patch.driver_user_id ? { driverUserId: patch.driver_user_id } : {}),
        ...(patch.conductor_user_id ? { conductorUserId: patch.conductor_user_id } : {}),
      });
    }

    let nextBusName = patch.bus_name ?? null;
    let nextBusType = patch.bus_type ?? null;
    if (patch.vehicle_id) {
      const vRows = await tx<{ registration_no: string; make_model: string | null; bus_type: string }[]>`
        SELECT registration_no, make_model, bus_type FROM public.vehicles
        WHERE id = ${patch.vehicle_id}::uuid AND operator_id = ${operator.id}::uuid LIMIT 1
      `;
      if (vRows[0]) {
        nextBusName = nextBusName ?? vRows[0].registration_no;
        nextBusType = nextBusType ?? (vRows[0].make_model || vRows[0].bus_type);
      }
    }

    const rows = await tx<{ id: string }[]>`
      UPDATE public.trips
      SET
        live_status = COALESCE(${patch.live_status ?? null}, live_status),
        delay_minutes = COALESCE(${patch.delay_minutes ?? null}, delay_minutes),
        status = COALESCE(${patch.status ?? null}, status),
        driver_user_id = CASE WHEN ${patch.driver_user_id !== undefined} THEN ${patch.driver_user_id ?? null}::uuid ELSE driver_user_id END,
        conductor_user_id = CASE WHEN ${patch.conductor_user_id !== undefined} THEN ${patch.conductor_user_id ?? null}::uuid ELSE conductor_user_id END,
        origin_dispatcher_id = CASE WHEN ${patch.origin_dispatcher_id !== undefined} THEN ${patch.origin_dispatcher_id ?? null}::uuid ELSE origin_dispatcher_id END,
        destination_dispatcher_id = CASE WHEN ${patch.destination_dispatcher_id !== undefined} THEN ${patch.destination_dispatcher_id ?? null}::uuid ELSE destination_dispatcher_id END,
        vehicle_id = CASE WHEN ${patch.vehicle_id !== undefined} THEN ${patch.vehicle_id ?? null}::uuid ELSE vehicle_id END,
        bus_name = CASE WHEN ${nextBusName !== null} THEN ${nextBusName} ELSE bus_name END,
        bus_type = CASE WHEN ${nextBusType !== null} THEN ${nextBusType} ELSE bus_type END,
        distance_km = CASE WHEN ${patch.distance_km !== undefined} THEN ${patch.distance_km ?? null} ELSE distance_km END
      WHERE id = ${tripId}::uuid
      RETURNING id
    `;

    if (!rows[0]) {
      throw new NotFoundError("Trip not found or not authorized");
    }
    return rows[0];
  });

  await invalidateTripCaches(tripId);
  if (patch.live_status === "departed" || patch.live_status === "arrived") {
    cascadeTripStatusToParcels(tripId, patch.live_status).catch((err) => {
      console.warn("[parcels] cascade from updateOperatorTrip failed:", err);
    });
  }
  return updated;
}

export async function updateTripGps(
  userId: string,
  tripId: string,
  coords: { latitude: number; longitude: number },
): Promise<{ ok: true }> {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`
      SELECT public.update_trip_gps(${tripId}::uuid, ${coords.latitude}, ${coords.longitude})
    `;
  });
  return { ok: true };
}

export async function updateOperatorBooking(
  userId: string,
  bookingId: string,
  patch: { status?: string; payment_status?: string },
): Promise<{ id: string }> {
  await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const updated = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string; trip_id: string; status: string }[]>`
      SELECT id, trip_id, status FROM public.bus_bookings WHERE id = ${bookingId}::uuid LIMIT 1
    `;
    const existing = rows[0];
    if (!existing) {
      throw new NotFoundError("Booking not found or not authorized");
    }
    if (existing.status === "cancelled") {
      throw new BadRequestError("This booking is cancelled and read-only. Create a new booking instead.");
    }

    const updatedRows = await tx<{ id: string; trip_id: string }[]>`
      UPDATE public.bus_bookings
      SET
        status = COALESCE(${patch.status ?? null}, status),
        payment_status = COALESCE(${patch.payment_status ?? null}, payment_status)
      WHERE id = ${bookingId}::uuid
      RETURNING id, trip_id
    `;

    if (!updatedRows[0]) {
      throw new NotFoundError("Booking not found or not authorized");
    }
    return updatedRows[0];
  });

  await invalidateTripCaches(updated.trip_id);
  return { id: updated.id };
}

export async function listOperatorStaff(userId: string): Promise<OperatorStaffMemberDto[]> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<(Omit<OperatorStaffMemberDto, "weekly_hours" | "weekly_days"> & {
      weekly_minutes: number;
      weekly_days: number[] | null;
    })[]>`
      WITH week_bounds AS (
        SELECT
          date_trunc('week', now() AT TIME ZONE 'Africa/Lusaka') AS week_start_local,
          date_trunc('week', now() AT TIME ZONE 'Africa/Lusaka') + interval '7 days' AS week_end_local
      ),
      trip_assignments AS (
        SELECT t.driver_user_id AS uid, t.depart_at, t.eta_at
        FROM public.trips t, week_bounds wb
        WHERE t.operator_id = ${operator.id}::uuid
          AND t.driver_user_id IS NOT NULL
          AND t.status <> 'cancelled'
          AND t.fms_status <> 'CANCELLED'
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') >= wb.week_start_local
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') < wb.week_end_local
        UNION ALL
        SELECT t.conductor_user_id AS uid, t.depart_at, t.eta_at
        FROM public.trips t, week_bounds wb
        WHERE t.operator_id = ${operator.id}::uuid
          AND t.conductor_user_id IS NOT NULL
          AND t.status <> 'cancelled'
          AND t.fms_status <> 'CANCELLED'
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') >= wb.week_start_local
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') < wb.week_end_local
        UNION ALL
        SELECT t.origin_dispatcher_id AS uid, t.depart_at, t.eta_at
        FROM public.trips t, week_bounds wb
        WHERE t.operator_id = ${operator.id}::uuid
          AND t.origin_dispatcher_id IS NOT NULL
          AND t.status <> 'cancelled'
          AND t.fms_status <> 'CANCELLED'
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') >= wb.week_start_local
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') < wb.week_end_local
        UNION ALL
        SELECT t.destination_dispatcher_id AS uid, t.depart_at, t.eta_at
        FROM public.trips t, week_bounds wb
        WHERE t.operator_id = ${operator.id}::uuid
          AND t.destination_dispatcher_id IS NOT NULL
          AND t.destination_dispatcher_id IS DISTINCT FROM t.origin_dispatcher_id
          AND t.status <> 'cancelled'
          AND t.fms_status <> 'CANCELLED'
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') >= wb.week_start_local
          AND (t.depart_at AT TIME ZONE 'Africa/Lusaka') < wb.week_end_local
      ),
      weekly_agg AS (
        SELECT
          uid,
          count(*)::int AS weekly_trips_count,
          coalesce(sum(greatest(15, round(EXTRACT(EPOCH FROM (eta_at - depart_at)) / 60.0))), 0)::int AS weekly_minutes,
          array_agg(DISTINCT EXTRACT(ISODOW FROM (depart_at AT TIME ZONE 'Africa/Lusaka'))::int ORDER BY EXTRACT(ISODOW FROM (depart_at AT TIME ZONE 'Africa/Lusaka'))::int) AS weekly_days
        FROM trip_assignments
        GROUP BY uid
      ),
      rec_agg AS (
        SELECT uid, count(*)::int AS recurring_days_count
        FROM (
          SELECT da.driver_user_id AS uid
          FROM public.schedule_template_day_assignments da
          JOIN public.schedule_templates st ON st.id = da.schedule_template_id
          WHERE st.operator_id = ${operator.id}::uuid AND st.active = true AND da.active = true AND da.driver_user_id IS NOT NULL
          UNION ALL
          SELECT da.conductor_user_id AS uid
          FROM public.schedule_template_day_assignments da
          JOIN public.schedule_templates st ON st.id = da.schedule_template_id
          WHERE st.operator_id = ${operator.id}::uuid AND st.active = true AND da.active = true AND da.conductor_user_id IS NOT NULL
        ) r
        GROUP BY uid
      )
      SELECT
        m.user_id,
        m.role::text AS role,
        m.is_active,
        p.full_name,
        u.email,
        u.phone,
        m.created_at,
        coalesce(w.weekly_trips_count, 0) AS weekly_trips_count,
        coalesce(w.weekly_minutes, 0) AS weekly_minutes,
        w.weekly_days,
        coalesce(ra.recurring_days_count, 0) AS recurring_days_count
      FROM public.operator_members m
      JOIN auth.users u ON u.id = m.user_id
      LEFT JOIN public.profiles p ON p.id = m.user_id
      LEFT JOIN weekly_agg w ON w.uid = m.user_id
      LEFT JOIN rec_agg ra ON ra.uid = m.user_id
      WHERE m.operator_id = ${operator.id}::uuid
      ORDER BY m.created_at ASC
    `;

    return rows.map((r) => ({
      user_id: r.user_id,
      role: r.role,
      is_active: r.is_active,
      full_name: r.full_name,
      email: r.email,
      phone: r.phone,
      created_at: r.created_at,
      weekly_trips_count: r.weekly_trips_count,
      weekly_hours: Math.round((r.weekly_minutes / 60) * 10) / 10,
      weekly_days: r.weekly_days ?? [],
      recurring_days_count: r.recurring_days_count,
    }));
  });
}

export async function updateOperatorStaffMember(
  userId: string,
  targetUserId: string,
  patch: { role?: "dispatcher" | "driver" | "conductor"; isActive?: boolean },
): Promise<{ ok: true }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  if (userId === targetUserId) {
    throw new BadRequestError("Owner cannot change their own role or deactivate themselves");
  }

  await withDbContext({ role: "service_role" }, async (tx) => {
    const existing = await tx<{ role: string }[]>`
      SELECT role::text AS role FROM public.operator_members
      WHERE operator_id = ${operator.id}::uuid AND user_id = ${targetUserId}::uuid
      LIMIT 1
    `;
    if (!existing[0]) {
      throw new NotFoundError("Team member not found");
    }
    if (existing[0].role === "owner") {
      throw new BadRequestError("Cannot modify another owner account");
    }

    await tx`
      UPDATE public.operator_members
      SET role = CASE WHEN ${patch.role !== undefined} THEN ${patch.role ?? "driver"}::public.operator_staff_role ELSE role END,
          is_active = CASE WHEN ${patch.isActive !== undefined} THEN ${patch.isActive ?? true} ELSE is_active END
      WHERE operator_id = ${operator.id}::uuid AND user_id = ${targetUserId}::uuid
    `;
  });

  return { ok: true };
}

export async function getStaffAvailabilityPortal(
  userId: string,
  query: {
    dayOfWeek?: number;
    departTimeLocal?: string;
    durationMinutes?: number;
    departAt?: string;
    etaAt?: string;
    excludeTripId?: string;
    excludeTemplateId?: string;
  },
): Promise<{ conflicts: Record<string, { kind: "inactive" | "schedule" | "trip"; label: string }> }> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    let map;
    if (query.departAt && query.etaAt) {
      map = await findDateWindowCrewConflictsTx(tx, {
        operatorId: operator.id,
        departAtIso: query.departAt,
        etaAtIso: query.etaAt,
        excludeTripId: query.excludeTripId ?? null,
      });
    } else if (query.dayOfWeek && query.departTimeLocal && query.durationMinutes) {
      map = await findWeeklyCrewConflictsTx(tx, {
        operatorId: operator.id,
        dayOfWeek: query.dayOfWeek,
        departTimeLocal: query.departTimeLocal,
        durationMinutes: query.durationMinutes,
        excludeTemplateId: query.excludeTemplateId ?? null,
      });
    } else {
      map = new Map();
    }

    const conflicts: Record<string, { kind: "inactive" | "schedule" | "trip"; label: string }> = {};
    for (const [k, v] of map.entries()) conflicts[k] = v;
    return { conflicts };
  });
}

export async function addOperatorStaffMember(
  userId: string,
  input: {
    fullName?: string;
    phone?: string;
    email?: string;
    identifier?: string;
    role: "dispatcher" | "driver" | "conductor";
  },
): Promise<{
  userId: string;
  role: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  createdNewUser: boolean;
  temporaryPassword: string | null;
  emailSent: boolean;
  firebasePhoneReady: boolean;
}> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  assertOperatorVerified(operator);

  const legacy = input.identifier?.trim() || "";
  const rawEmail = (input.email?.trim() || (legacy.includes("@") ? legacy : "")).toLowerCase();
  const rawPhoneInput = input.phone?.trim() || (!legacy.includes("@") ? legacy : "");
  const normalizedPhone = rawPhoneInput ? normalizePhone(rawPhoneInput) : "";
  const normalizedEmail = rawEmail || "";

  if (!normalizedEmail && !normalizedPhone) {
    throw new BadRequestError("Enter a phone number or email address for the staff member");
  }
  if (normalizedPhone && normalizedPhone.length < 9) {
    throw new BadRequestError("Enter a valid phone number (e.g. 0971234567 or +260971234567)");
  }

  const displayName = input.fullName?.trim() || normalizedPhone || normalizedEmail;

  const outcome = await withDbContext({ role: "service_role" }, async (tx) => {
    const existingUsers = await tx<{
      id: string;
      email: string | null;
      phone: string | null;
      full_name: string | null;
    }[]>`
      SELECT u.id, u.email, u.phone, p.full_name
      FROM auth.users u
      LEFT JOIN public.profiles p ON p.id = u.id
      WHERE (${normalizedEmail} <> '' AND lower(u.email) = ${normalizedEmail})
         OR (${normalizedPhone} <> '' AND u.phone = ${normalizedPhone})
      LIMIT 1
    `;

    let target = existingUsers[0];
    let createdNewUser = false;
    let temporaryPassword: string | null = null;

    if (!target) {
      createdNewUser = true;
      temporaryPassword = String(randomInt(10000, 100000));
      const passwordHash = await hashPassword(temporaryPassword);
      const meta = JSON.stringify({ full_name: displayName, phone: normalizedPhone || undefined });

      const inserted = await tx<{ id: string; email: string | null; phone: string | null }[]>`
        INSERT INTO auth.users (
          email, phone, password_hash, email_verified, phone_verified, must_change_password, raw_user_meta_data
        )
        VALUES (
          ${normalizedEmail || null},
          ${normalizedPhone || null},
          ${passwordHash},
          false,
          false,
          true,
          ${meta}::jsonb
        )
        RETURNING id, email, phone
      `;
      const row = inserted[0];
      if (!row) throw new Error("Failed to create staff user account");

      await tx`
        INSERT INTO public.profiles (id, full_name, phone, job_title)
        VALUES (${row.id}::uuid, ${displayName}, ${normalizedPhone || null}, ${input.role})
        ON CONFLICT (id) DO UPDATE
        SET full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
            phone = COALESCE(EXCLUDED.phone, public.profiles.phone),
            job_title = COALESCE(EXCLUDED.job_title, public.profiles.job_title)
      `;

      target = {
        id: row.id,
        email: row.email,
        phone: row.phone,
        full_name: displayName,
      };
    } else if (input.fullName?.trim() && !target.full_name?.trim()) {
      await tx`
        UPDATE public.profiles
        SET full_name = ${input.fullName.trim()},
            updated_at = now()
        WHERE id = ${target.id}::uuid
      `;
      target.full_name = input.fullName.trim();
    }

    const existingOp = await tx<{ operator_id: string }[]>`
      SELECT operator_id FROM public.operator_members WHERE user_id = ${target.id}::uuid LIMIT 1
    `;
    if (existingOp[0] && existingOp[0].operator_id !== operator.id) {
      throw new BadRequestError("That user already belongs to another bus operator");
    }

    await tx`
      INSERT INTO public.operator_members (user_id, operator_id, role)
      VALUES (${target.id}::uuid, ${operator.id}::uuid, ${input.role}::public.operator_staff_role)
      ON CONFLICT (user_id, operator_id) DO UPDATE
      SET role = EXCLUDED.role
    `;

    return {
      userId: target.id,
      role: input.role,
      fullName: target.full_name ?? displayName,
      phone: target.phone,
      email: target.email,
      createdNewUser,
      temporaryPassword,
    };
  });

  const targetEmail = outcome.email || normalizedEmail || null;
  const emailSent = targetEmail
    ? await sendStaffWelcomeEmail({
      toEmail: targetEmail,
      fullName: outcome.fullName || input.role,
      operatorName: operator.name,
      role: input.role,
      temporaryPassword: outcome.temporaryPassword,
      phone: outcome.phone,
    })
    : false;

  return {
    ...outcome,
    emailSent,
    firebasePhoneReady: Boolean(getEnv().FIREBASE_PROJECT_ID?.trim()),
  };
}

export async function removeOperatorStaffMember(userId: string, targetUserId: string): Promise<{ ok: true }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  if (userId === targetUserId) {
    throw new BadRequestError("Owner cannot remove themselves from the operator");
  }

  await withDbContext({ role: "service_role" }, async (tx) => {
    await tx`
      DELETE FROM public.operator_members
      WHERE operator_id = ${operator.id}::uuid AND user_id = ${targetUserId}::uuid
    `;
  });
  return { ok: true };
}

export async function blockTripSeat(
  userId: string,
  tripId: string,
  input: {
    seatNo: number;
    reason: "walk_in" | "agency" | "maintenance";
    note: string;
    pickupStopSequence?: number;
    dropoffStopSequence?: number;
  },
): Promise<{ seatNo: number; seatCode: string }> {
  await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const trips = await tx<{ seats_total: number; seat_config: SeatMapConfig }[]>`
      SELECT seats_total, seat_config FROM public.trips WHERE id = ${tripId}::uuid LIMIT 1
    `;
    const trip = trips[0];
    if (!trip) throw new NotFoundError("Trip not found");
    if (input.seatNo > trip.seats_total) {
      throw new BadRequestError(`Seat number must be between 1 and ${trip.seats_total}`);
    }

    const bounds = await tx<{ max_seq: number }[]>`
      SELECT greatest(2, coalesce(max(stop_sequence), 2)) AS max_seq
      FROM public.trip_stops WHERE trip_id = ${tripId}::uuid
    `;
    const pSeq = input.pickupStopSequence ?? 1;
    const dSeq = input.dropoffStopSequence ?? bounds[0]?.max_seq ?? 2;
    if (dSeq <= pSeq) {
      throw new BadRequestError("Drop-off stop sequence must follow pick-up stop sequence");
    }

    const conflict = await tx<{ id: string }[]>`
      SELECT id FROM public.seat_allocations
      WHERE trip_id = ${tripId}::uuid
        AND seat_no = ${input.seatNo}
        AND allocation_status IN ('held', 'confirmed')
        AND segment_range && int4range(${pSeq}, ${dSeq}, '[)')
      LIMIT 1
    `;
    if (conflict.length > 0) {
      throw new BadRequestError("Seat is already booked or blocked for overlapping stops");
    }

    const codeRows = await tx<{ code: string }[]>`
      SELECT public.format_seat_code(${input.seatNo}, ${JSON.stringify(trip.seat_config)}::text::jsonb) AS code
    `;
    const seatCode = codeRows[0]?.code ?? String(input.seatNo);

    await tx`
      INSERT INTO public.seat_blocks (
        trip_id, seat_no, seat_code, reason, note,
        pickup_stop_sequence, dropoff_stop_sequence, created_by
      )
      VALUES (
        ${tripId}::uuid, ${input.seatNo}, ${seatCode}, ${input.reason}, ${input.note || null},
        ${pSeq}, ${dSeq}, ${userId}::uuid
      )
    `;

    return { seatNo: input.seatNo, seatCode };
  });

  await invalidateTripCaches(tripId);
  return res;
}

export async function unblockTripSeat(
  userId: string,
  tripId: string,
  seatNo: number,
): Promise<{ ok: true }> {
  await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`
      DELETE FROM public.seat_blocks
      WHERE trip_id = ${tripId}::uuid AND seat_no = ${seatNo}
    `;
  });

  await invalidateTripCaches(tripId);
  return { ok: true };
}

export async function listScheduleTemplates(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ price: string | number; distance_km: string | number | null;[k: string]: unknown }[]>`
      SELECT
        st.*,
        nullif(trim(dp.full_name), '') AS driver_name,
        nullif(trim(cp.full_name), '') AS conductor_name,
        coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', da.id,
                'schedule_template_id', da.schedule_template_id,
                'day_of_week', da.day_of_week,
                'active', da.active,
                'driver_user_id', da.driver_user_id,
                'driver_name', nullif(trim(ddp.full_name), ''),
                'conductor_user_id', da.conductor_user_id,
                'conductor_name', nullif(trim(dcp.full_name), ''),
                'vehicle_id', da.vehicle_id,
                'bus_name', da.bus_name,
                'bus_type', da.bus_type
              )
              ORDER BY da.day_of_week ASC
            )
            FROM public.schedule_template_day_assignments da
            LEFT JOIN public.profiles ddp ON ddp.id = da.driver_user_id
            LEFT JOIN public.profiles dcp ON dcp.id = da.conductor_user_id
            WHERE da.schedule_template_id = st.id
          ),
          '[]'::jsonb
        ) AS day_assignments
      FROM public.schedule_templates st
      LEFT JOIN public.profiles dp ON dp.id = st.driver_user_id
      LEFT JOIN public.profiles cp ON cp.id = st.conductor_user_id
      WHERE st.operator_id = ${operator.id}::uuid
      ORDER BY st.created_at DESC
    `;
    return rows.map((r) => ({
      ...r,
      price: Number(r["price"]),
      distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
    }));
  });
}

export async function updateScheduleTemplateDayAssignment(
  userId: string,
  templateId: string,
  dayOfWeek: number,
  input: {
    active: boolean;
    driverUserId: string | null;
    conductorUserId: string | null;
    vehicleId?: string | null;
    busName?: string | null;
    busType?: string | null;
  },
): Promise<{ ok: true; updatedFutureTrips: number }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  await assertCrewMembers(operator.id, input.driverUserId, input.conductorUserId, false);

  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const tpls = await tx<{
      id: string;
      bus_type: string;
      days_of_week: number[];
      depart_time_local: string;
      duration_minutes: number;
    }[]>`
      SELECT id, bus_type, days_of_week, depart_time_local, duration_minutes FROM public.schedule_templates
      WHERE id = ${templateId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const tpl = tpls[0];
    if (!tpl) throw new NotFoundError("Schedule template not found");

    let resolvedBusName = input.busName ?? null;
    let resolvedBusType = input.busType ?? null;
    if (input.vehicleId) {
      const vRows = await tx<{ registration_no: string; make_model: string | null; bus_type: string; fleet_status: string }[]>`
        SELECT registration_no, make_model, bus_type, fleet_status FROM public.vehicles
        WHERE id = ${input.vehicleId}::uuid AND operator_id = ${operator.id}::uuid LIMIT 1
      `;
      const v = vRows[0];
      if (!v) throw new NotFoundError("Selected vehicle not found");
      if (v.fleet_status === "IN_MAINTENANCE") {
        throw new BadRequestError(`Bus ${v.registration_no} is IN_MAINTENANCE and cannot be assigned`);
      }
      if (input.active) {
        const conflicts = await findWeeklyVehicleConflictsTx(tx, {
          operatorId: operator.id,
          dayOfWeek,
          departTimeLocal: tpl.depart_time_local,
          durationMinutes: tpl.duration_minutes,
          excludeTemplateId: templateId,
          vehicleId: input.vehicleId,
        });
        const conflict = conflicts.get(input.vehicleId);
        if (conflict) {
          throw new BadRequestError(`Bus ${v.registration_no} conflict: ${conflict.label}`);
        }
      }
      resolvedBusName = resolvedBusName ?? v.registration_no;
      resolvedBusType = resolvedBusType ?? (v.make_model || v.bus_type);
    }

    if (input.active && (input.driverUserId || input.conductorUserId)) {
      if (input.driverUserId) {
        const drvConflicts = await findWeeklyCrewConflictsTx(tx, {
          operatorId: operator.id,
          dayOfWeek,
          departTimeLocal: tpl.depart_time_local,
          durationMinutes: tpl.duration_minutes,
          excludeTemplateId: templateId,
          role: "driver",
          userId: input.driverUserId,
        });
        const dc = drvConflicts.get(input.driverUserId);
        if (dc) {
          throw new BadRequestError(`Driver schedule conflict: ${dc.label}`);
        }
      }
      if (input.conductorUserId) {
        const condConflicts = await findWeeklyCrewConflictsTx(tx, {
          operatorId: operator.id,
          dayOfWeek,
          departTimeLocal: tpl.depart_time_local,
          durationMinutes: tpl.duration_minutes,
          excludeTemplateId: templateId,
          role: "conductor",
          userId: input.conductorUserId,
        });
        const cc = condConflicts.get(input.conductorUserId);
        if (cc) {
          throw new BadRequestError(`Conductor schedule conflict: ${cc.label}`);
        }
      }
    }

    await tx`
      INSERT INTO public.schedule_template_day_assignments (
        schedule_template_id, day_of_week, active,
        driver_user_id, conductor_user_id, vehicle_id, bus_name, bus_type, updated_at
      )
      VALUES (
        ${templateId}::uuid, ${dayOfWeek}, ${input.active},
        ${input.driverUserId}::uuid, ${input.conductorUserId}::uuid,
        ${input.vehicleId ?? null}::uuid, ${resolvedBusName}, ${resolvedBusType}, now()
      )
      ON CONFLICT (schedule_template_id, day_of_week) DO UPDATE
      SET active = EXCLUDED.active,
          driver_user_id = EXCLUDED.driver_user_id,
          conductor_user_id = EXCLUDED.conductor_user_id,
          vehicle_id = EXCLUDED.vehicle_id,
          bus_name = EXCLUDED.bus_name,
          bus_type = EXCLUDED.bus_type,
          updated_at = now()
    `;

    // Sync any un-departed trips already generated for this weekday
    const updatedRows = await tx<{ id: string }[]>`
      UPDATE public.trips
      SET driver_user_id = ${input.driverUserId}::uuid,
          conductor_user_id = ${input.conductorUserId}::uuid,
          vehicle_id = ${input.vehicleId ?? null}::uuid,
          bus_name = COALESCE(${resolvedBusName}, bus_name),
          bus_type = COALESCE(${resolvedBusType}, bus_type),
          status = CASE
            WHEN ${!input.active} THEN 'draft'
            WHEN EXISTS (
              SELECT 1 FROM public.schedule_templates st
              WHERE st.id = ${templateId}::uuid AND st.published = true
            ) AND ${input.driverUserId !== null} THEN 'scheduled'
            ELSE status
          END
      WHERE schedule_template_id = ${templateId}::uuid
        AND EXTRACT(ISODOW FROM (depart_at AT TIME ZONE 'Africa/Lusaka'))::int = ${dayOfWeek}
        AND depart_at > now()
        AND fms_status IN ('UNASSIGNED', 'ASSIGNED')
      RETURNING id
    `;

    return { ok: true as const, updatedFutureTrips: updatedRows.length };
  });

  await invalidateTripCaches();
  return res;
}

export async function activateScheduleTemplate(
  userId: string,
  templateId: string,
  published: boolean,
): Promise<{ ok: true; published: boolean; activatedTrips: number }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);

  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const tpls = await tx<{ id: string; days_of_week: number[] }[]>`
      SELECT id, days_of_week FROM public.schedule_templates
      WHERE id = ${templateId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const tpl = tpls[0];
    if (!tpl) throw new NotFoundError("Schedule template not found");

    if (published) {
      const assignedRows = await tx<{ day_of_week: number; driver_user_id: string | null }[]>`
        SELECT day_of_week, driver_user_id
        FROM public.schedule_template_day_assignments
        WHERE schedule_template_id = ${templateId}::uuid AND active = true
      `;
      const readyDays = assignedRows.filter((d) => Boolean(d.driver_user_id));
      if (readyDays.length === 0) {
        throw new BadRequestError("Assign a driver to at least one active weekday card before flagging this schedule active");
      }
    }

    await tx`
      UPDATE public.schedule_templates
      SET published = ${published}
      WHERE id = ${templateId}::uuid
    `;

    let activatedTrips = 0;
    if (published) {
      const todayZm = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
      const startMs = new Date(`${todayZm}T00:00:00+02:00`).getTime();
      for (let i = 0; i < 14; i++) {
        const dStr = new Date(startMs + i * 86400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
        const gen = await tx<{ c: number }[]>`SELECT public.ensure_recurring_trips_for_date(${dStr}::date) AS c`;
        activatedTrips += gen[0]?.c ?? 0;
      }
      const promoted = await tx<{ id: string }[]>`
        UPDATE public.trips
        SET status = 'scheduled'
        WHERE schedule_template_id = ${templateId}::uuid
          AND status = 'draft'
          AND depart_at > now()
          AND driver_user_id IS NOT NULL
        RETURNING id
      `;
      activatedTrips += promoted.length;
    } else {
      await tx`
        UPDATE public.trips
        SET status = 'draft'
        WHERE schedule_template_id = ${templateId}::uuid
          AND status = 'scheduled'
          AND depart_at > now()
          AND fms_status IN ('UNASSIGNED', 'ASSIGNED')
      `;
    }

    return { ok: true as const, published, activatedTrips };
  });

  await invalidateTripCaches();
  return res;
}

export async function createScheduleTemplate(
  userId: string,
  input: {
    routeId?: string | null;
    vehicleId?: string | null;
    fareVersionId?: string | null;
    serviceMode?: ServiceMode;
    origin: string;
    destination: string;
    departTimeLocal: string;
    durationMinutes: number;
    price: number;
    seatsTotal: number;
    busType: string;
    busName?: string | null;
    distanceKm?: number | null;
    driverUserId?: string | null;
    conductorUserId?: string | null;
    isPermanent?: boolean;
    seatLayout?: string;
    seatConfig?: SeatMapConfig;
    amenities?: string[];
    stops: {
      kind?: "pickup" | "dropoff";
      name: string;
      offsetMinutes: number;
      stopSequence?: number;
      allowPickup?: boolean;
      allowDropoff?: boolean;
    }[];
    segmentFares?: SegmentFareInput[];
    daysOfWeek: number[];
  },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  assertOperatorVerified(operator);
  const serviceMode: ServiceMode = input.serviceMode ?? "direct_express";
  const config = input.seatConfig ?? { leftCols: 2, rightCols: 2, tiers: [] };
  const layout = input.seatLayout ?? `${config.leftCols}x${config.rightCols}`;
  const amenitiesCsv = (input.amenities ?? []).join(",");
  const daysCsv = input.daysOfWeek.join(",");

  const normalizedStops = normalizeStopsForRouteInput({
    origin: input.origin,
    destination: input.destination,
    serviceMode,
    durationMinutes: input.durationMinutes,
    departMs: Date.now(),
    departTimeLocal: input.departTimeLocal,
    stops: input.stops,
  });

  await assertCrewMembers(operator.id, input.driverUserId, input.conductorUserId, false);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {

    let vehicleId = input.vehicleId ?? null;
    if (!vehicleId && input.busName?.trim()) {
      vehicleId = await upsertVehicleTx(tx, {
        operatorId: operator.id,
        registrationNo: input.busName,
        fleetName: input.busName,
        busType: input.busType,
        seatsTotal: input.seatsTotal,
        seatLayout: layout,
        seatConfig: config,
        amenities: input.amenities ?? [],
      });
    }

    let routeId = input.routeId ?? null;
    let fareVersionId = input.fareVersionId ?? null;
    if (!routeId || !fareVersionId) {
      const prov = await provisionRouteAndPublishedFareTx(tx, {
        operatorId: operator.id,
        userId,
        origin: input.origin,
        destination: input.destination,
        serviceMode,
        distanceKm: input.distanceKm ?? null,
        durationMinutes: input.durationMinutes,
        stops: normalizedStops,
        masterPriceZmw: input.price,
        segmentFares: input.segmentFares,
        seatConfig: config,
      });
      routeId = prov.routeId;
      fareVersionId = prov.fareVersionId;
    }

    const templateStops = normalizedStops.map((s, idx) => ({
      stopSequence: s.stopSequence,
      kind: idx === normalizedStops.length - 1 ? "dropoff" : "pickup",
      name: s.stopName,
      offsetMinutes: s.departureOffsetMinutes,
      allowPickup: s.allowPickup,
      allowDropoff: s.allowDropoff,
    }));

    const rows = await tx<{ id: string }[]>`
      INSERT INTO public.schedule_templates (
        operator_id, route_id, vehicle_id, fare_version_id, service_mode,
        origin, destination, depart_time_local, duration_minutes,
        price, seats_total, bus_type, bus_name, distance_km,
        driver_user_id, conductor_user_id, is_permanent,
        seat_layout, seat_config, amenities, stops, days_of_week
      )
      VALUES (
        ${operator.id}::uuid,
        ${routeId}::uuid,
        ${vehicleId}::uuid,
        ${fareVersionId}::uuid,
        ${serviceMode},
        ${input.origin},
        ${input.destination},
        ${input.departTimeLocal},
        ${input.durationMinutes},
        ${input.price},
        ${input.seatsTotal},
        ${input.busType},
        ${input.busName ?? null},
        ${input.distanceKm ?? null},
        ${input.driverUserId ?? null}::uuid,
        ${input.conductorUserId ?? null}::uuid,
        ${input.isPermanent ?? true},
        ${layout},
        ${JSON.stringify(config)}::jsonb,
        CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
        ${JSON.stringify(templateStops)}::jsonb,
        string_to_array(${daysCsv}, ',')::int[]
      )
      RETURNING id
    `;
    return rows[0]!;
  });
}

export async function generateTripsFromTemplate(
  userId: string,
  templateId: string,
  input: { startDate: string; daysAhead: number },
): Promise<{ createdCount: number }> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const createdCount = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const templates = await tx<{
      id: string;
      route_id: string | null;
      vehicle_id: string | null;
      fare_version_id: string | null;
      service_mode: ServiceMode;
      origin: string;
      destination: string;
      depart_time_local: string;
      duration_minutes: number;
      price: string | number;
      seats_total: number;
      bus_name: string | null;
      bus_type: string;
      distance_km: string | number | null;
      driver_user_id: string | null;
      conductor_user_id: string | null;
      seat_layout: string;
      seat_config: SeatMapConfig;
      amenities: string[];
      stops: {
        kind?: "pickup" | "dropoff";
        name: string;
        offsetMinutes: number;
        stopSequence?: number;
        allowPickup?: boolean;
        allowDropoff?: boolean;
      }[];
      days_of_week: number[];
    }[]>`
      SELECT * FROM public.schedule_templates
      WHERE id = ${templateId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const tpl = templates[0];
    if (!tpl) throw new NotFoundError("Schedule template not found");

    let count = 0;
    const startMs = new Date(`${input.startDate}T00:00:00+02:00`).getTime();

    for (let offset = 0; offset < input.daysAhead; offset++) {
      const dayDate = new Date(startMs + offset * 86400_000);
      const lusakaDateStr = dayDate.toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
      const jsDay = new Date(`${lusakaDateStr}T12:00:00+02:00`).getUTCDay();
      const isoDay = jsDay === 0 ? 7 : jsDay;

      if (!tpl.days_of_week.includes(isoDay)) continue;

      const departIso = new Date(`${lusakaDateStr}T${tpl.depart_time_local}:00+02:00`).toISOString();
      const etaIso = new Date(
        new Date(departIso).getTime() + tpl.duration_minutes * 60_000,
      ).toISOString();

      const dup = await tx<{ id: string }[]>`
        SELECT id FROM public.trips
        WHERE operator_id = ${operator.id}::uuid
          AND origin = ${tpl.origin}
          AND destination = ${tpl.destination}
          AND depart_at = ${departIso}::timestamptz
        LIMIT 1
      `;
      if (dup.length > 0) continue;

      const amenitiesCsv = (tpl.amenities ?? []).join(",");
      const inserted = await tx<{ id: string }[]>`
        INSERT INTO public.trips (
          operator_id, schedule_template_id, route_id, vehicle_id, fare_version_id, service_mode,
          origin, destination, depart_at, eta_at,
          price, seats_total, bus_type, bus_name, distance_km,
          driver_user_id, conductor_user_id, seat_layout, seat_config, amenities
        )
        VALUES (
          ${operator.id}::uuid,
          ${tpl.id}::uuid,
          ${tpl.route_id}::uuid,
          ${tpl.vehicle_id}::uuid,
          ${tpl.fare_version_id}::uuid,
          ${tpl.service_mode ?? "direct_express"},
          ${tpl.origin},
          ${tpl.destination},
          ${departIso}::timestamptz,
          ${etaIso}::timestamptz,
          ${Number(tpl.price)},
          ${tpl.seats_total},
          ${tpl.bus_type},
          ${tpl.bus_name},
          ${tpl.distance_km !== null ? Number(tpl.distance_km) : null},
          ${tpl.driver_user_id}::uuid,
          ${tpl.conductor_user_id}::uuid,
          ${tpl.seat_layout},
          ${JSON.stringify(tpl.seat_config)}::text::jsonb,
          CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END
        )
        ON CONFLICT (schedule_template_id, depart_at) WHERE schedule_template_id IS NOT NULL DO NOTHING
        RETURNING id
      `;
      const tripId = inserted[0]?.id;
      if (!tripId) continue;

      const tplStops = tpl.stops ?? [];
      for (let idx = 0; idx < tplStops.length; idx++) {
        const s = tplStops[idx]!;
        const stopIso = new Date(
          new Date(departIso).getTime() + (s.offsetMinutes ?? 0) * 60_000,
        ).toISOString();
        const seq = s.stopSequence ?? idx + 1;
        const kind = s.kind ?? (idx === tplStops.length - 1 ? "dropoff" : "pickup");
        await tx`
          INSERT INTO public.trip_stops (
            trip_id, stop_sequence, kind, name, stop_time,
            allow_pickup, allow_dropoff, scheduled_arrival_at, scheduled_departure_at
          )
          VALUES (
            ${tripId}::uuid,
            ${seq},
            ${kind},
            ${s.name},
            ${stopIso}::timestamptz,
            ${s.allowPickup ?? kind === "pickup"},
            ${s.allowDropoff ?? kind === "dropoff"},
            ${stopIso}::timestamptz,
            ${stopIso}::timestamptz
          )
        `;
      }
      count += 1;
    }

    return count;
  });

  if (createdCount > 0) {
    await invalidateTripCaches();
  }
  return { createdCount };
}

export async function getReconciliationLedger(
  userId: string,
  range: { from?: string; to?: string },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  const feePct = getEnv().PLATFORM_FEE_PCT;
  const fromIso = range.from ? `${range.from}T00:00:00+02:00` : null;
  const toIso = range.to ? `${range.to}T23:59:59+02:00` : null;

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      booking_id: string;
      ticket_code: string;
      passenger_name: string;
      origin: string;
      destination: string;
      depart_at: string;
      seats: number;
      total: string | number;
      payment_method: string;
      payment_ref: string | null;
      payment_status: string;
      booking_channel: string;
      booked_by_name: string | null;
      payment_confirmation_source: string | null;
      payment_confirmed_at: string | null;
      status: string;
    }[]>`
      SELECT
        b.id AS booking_id,
        b.ticket_code,
        b.passenger_name,
        t.origin,
        t.destination,
        t.depart_at,
        b.seats,
        b.total,
        b.payment_method,
        b.payment_ref,
        b.payment_status,
        b.booking_channel,
        nullif(trim(bp.full_name), '') AS booked_by_name,
        b.payment_confirmation_source,
        b.payment_confirmed_at,
        b.status
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      LEFT JOIN public.profiles bp ON bp.id = b.booked_by_user_id
      WHERE t.operator_id = ${operator.id}::uuid
        AND (${fromIso}::timestamptz IS NULL OR b.created_at >= ${fromIso}::timestamptz)
        AND (${toIso}::timestamptz IS NULL OR b.created_at <= ${toIso}::timestamptz)
      ORDER BY b.created_at DESC
      LIMIT 500
    `;

    const summary = {
      platformFeePct: feePct,
      grossPaid: 0,
      cashCollected: 0,
      mobileMoneyConfirmed: 0,
      pendingAmount: 0,
      refundedAmount: 0,
      platformCommission: 0,
      netOperatorPayout: 0,
      onlineTotal: 0,
      onlineCount: 0,
      dispatcherTotal: 0,
      dispatcherCount: 0,
      byMethod: {} as Record<string, { count: number; total: number }>,
    };

    const entries = rows.map((r) => {
      const total = Number(r.total);
      const bucket = (summary.byMethod[r.payment_method] ??= { count: 0, total: 0 });

      if (r.payment_status === "paid" && r.status !== "cancelled") {
        summary.grossPaid += total;
        bucket.count += 1;
        bucket.total += total;
        if (r.payment_method === "cash") summary.cashCollected += total;
        else summary.mobileMoneyConfirmed += total;
        if (r.booking_channel === "dispatcher_booth") {
          summary.dispatcherTotal += total;
          summary.dispatcherCount += 1;
        } else {
          summary.onlineTotal += total;
          summary.onlineCount += 1;
        }
      } else if (r.payment_status === "refunded") {
        summary.refundedAmount += total;
      } else if (r.status !== "cancelled") {
        summary.pendingAmount += total;
      }

      return { ...r, total };
    });

    summary.platformCommission = Number(((summary.mobileMoneyConfirmed * feePct) / 100).toFixed(2));
    summary.netOperatorPayout = Number(
      (summary.mobileMoneyConfirmed - summary.platformCommission).toFixed(2),
    );

    return { summary, entries };
  });
}

export async function listDispatchMessages(userId: string, tripId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    return tx<{
      id: string;
      trip_id: string;
      sender_id: string;
      sender_role: string;
      message: string;
      message_kind: string;
      target_audience: string;
      acknowledged_at: string | null;
      escalated_to_operator: boolean;
      created_at: string;
    }[]>`
      SELECT
        id, trip_id, sender_id, sender_role, message,
        message_kind, target_audience, acknowledged_at, escalated_to_operator, created_at
      FROM public.dispatch_messages
      WHERE trip_id = ${tripId}::uuid
      ORDER BY created_at DESC
      LIMIT 100
    `;
  });
}

export async function sendDispatchMessage(
  userId: string,
  tripId: string,
  message: string,
  messageKind: "radio" | "emergency" | "breakdown" | "escalation" = "radio",
  targetAudience: "crew" | "operator" | "both" = "crew",
) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role || !profile.isActive) {
    throw new ForbiddenError("Active operator membership required");
  }

  const effectiveEscalated =
    targetAudience === "operator" ||
    messageKind === "escalation" ||
    messageKind === "emergency" ||
    messageKind === "breakdown";

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const tripRows = await tx<{
      origin_dispatcher_id: string | null;
      destination_dispatcher_id: string | null;
      halfway_handed_over_at: string | null;
    }[]>`
      SELECT origin_dispatcher_id, destination_dispatcher_id, halfway_handed_over_at
      FROM public.trips
      WHERE id = ${tripId}::uuid
      LIMIT 1
    `;
    const tr = tripRows[0];
    const targetDispatcher = tr
      ? tr.halfway_handed_over_at
        ? tr.destination_dispatcher_id ?? tr.origin_dispatcher_id
        : tr.origin_dispatcher_id ?? tr.destination_dispatcher_id
      : null;

    const rows = await tx<{ id: string; created_at: string }[]>`
      INSERT INTO public.dispatch_messages (
        trip_id, operator_id, sender_id, sender_role, message, message_kind,
        target_audience, target_dispatcher_id,
        escalated_to_operator, escalated_at
      )
      VALUES (
        ${tripId}::uuid, ${profile.operator!.id}::uuid, ${userId}::uuid, ${profile.role!},
        ${message}, ${messageKind}, ${targetAudience}, ${targetDispatcher}::uuid,
        ${effectiveEscalated},
        ${effectiveEscalated ? new Date().toISOString() : null}::timestamptz
      )
      RETURNING id, created_at
    `;
    return rows[0]!;
  });
}

export async function getOperatorAlertsPortal(userId: string) {
  const { operator, role } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const [unackRows, breakdownTripRows, openMaintRows] = await Promise.all([
      tx<{
        id: string;
        trip_id: string;
        sender_role: string;
        message: string;
        message_kind: string;
        escalated_to_operator: boolean;
        created_at: string;
        origin: string;
        destination: string;
        depart_at: string;
        bus_name: string | null;
      }[]>`
        SELECT
          dm.id, dm.trip_id, dm.sender_role, dm.message, dm.message_kind,
          dm.escalated_to_operator, dm.created_at,
          t.origin, t.destination, t.depart_at, t.bus_name
        FROM public.dispatch_messages dm
        JOIN public.trips t ON t.id = dm.trip_id
        WHERE dm.operator_id = ${operator.id}::uuid
          AND dm.acknowledged_at IS NULL
          AND (
            (
              ${role} = 'owner'
              AND dm.sender_role <> 'owner'
              AND (
                dm.target_audience IN ('operator', 'both')
                OR dm.escalated_to_operator = true
                OR dm.message_kind IN ('emergency', 'breakdown', 'unauthorized_stop', 'escalation')
              )
            )
            OR (
              ${role} = 'dispatcher'
              AND (dm.target_dispatcher_id = ${userId}::uuid OR dm.target_dispatcher_id IS NULL)
              AND dm.sender_role <> 'dispatcher'
              AND dm.target_audience IN ('crew', 'both')
            )
          )
        ORDER BY
          CASE WHEN dm.message_kind IN ('emergency', 'breakdown', 'unauthorized_stop') THEN 0 ELSE 1 END,
          dm.created_at DESC
        LIMIT 30
      `,
      tx<{
        trip_id: string;
        origin: string;
        destination: string;
        depart_at: string;
        bus_name: string | null;
        vehicle_id: string;
        registration_no: string;
        fms_status: string;
      }[]>`
        SELECT
          t.id AS trip_id, t.origin, t.destination, t.depart_at, t.bus_name,
          v.id AS vehicle_id, v.registration_no, t.fms_status
        FROM public.trips t
        JOIN public.vehicles v ON v.id = t.vehicle_id
        WHERE t.operator_id = ${operator.id}::uuid
          AND v.fleet_status = 'IN_MAINTENANCE'
          AND t.status IN ('scheduled', 'draft')
          AND t.fms_status NOT IN ('ARRIVED', 'CANCELLED')
          AND t.depart_at >= now() - interval '6 hours'
        ORDER BY t.depart_at ASC
      `,
      tx<{ cnt: number }[]>`
        SELECT count(*)::int AS cnt
        FROM public.maintenance_records
        WHERE operator_id = ${operator.id}::uuid
          AND status IN ('open', 'in_progress')
      `,
    ]);

    return {
      unreadMessagesCount: unackRows.length,
      recentMessages: unackRows,
      breakdownTrips: breakdownTripRows,
      openBreakdownsCount: openMaintRows[0]?.cnt ?? 0,
    };
  });
}

export async function acknowledgeDispatchMessagePortal(userId: string, messageId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`
      UPDATE public.dispatch_messages
      SET acknowledged_at = now(), acknowledged_by = ${userId}::uuid
      WHERE id = ${messageId}::uuid AND operator_id = ${operator.id}::uuid
    `;
    return { ok: true as const };
  });
}

export async function acknowledgeAllDispatchMessagesPortal(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await tx`
      UPDATE public.dispatch_messages
      SET acknowledged_at = now(), acknowledged_by = ${userId}::uuid
      WHERE operator_id = ${operator.id}::uuid AND acknowledged_at IS NULL
    `;
    return { ok: true as const };
  });
}

export async function escalateDispatchMessagePortal(userId: string, messageId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ trip_id: string; message: string }[]>`
      UPDATE public.dispatch_messages
      SET escalated_to_operator = true,
          escalated_at = now()
      WHERE id = ${messageId}::uuid AND operator_id = ${operator.id}::uuid
      RETURNING trip_id, message
    `;
    const row = rows[0];
    if (!row) throw new NotFoundError("Message not found");
    await tx`
      INSERT INTO public.dispatch_messages (
        trip_id, operator_id, sender_id, sender_role, message, message_kind,
        escalated_to_operator, escalated_at
      )
      VALUES (
        ${row.trip_id}::uuid, ${operator.id}::uuid, ${userId}::uuid, 'dispatcher',
        ${`ESCALATED TO OPERATOR: ${row.message}`}, 'escalation', true, now()
      )
    `;
    return { ok: true as const };
  });
}

export async function lookupBookingByCodePortal(userId: string, code: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  const normalized = code.trim().toUpperCase();
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      ticket_code: string;
      trip_id: string;
      passenger_name: string;
      phone: string;
      seats: number;
      seat_codes: string[];
      passengers: unknown;
      total: string | number;
      payment_method: string;
      payment_status: string;
      status: string;
      origin: string;
      destination: string;
      depart_at: string;
      bus_name: string | null;
      bus_type: string;
      issued_qr_count: number;
    }[]>`
      SELECT
        b.id, b.ticket_code, b.trip_id, b.passenger_name, b.phone,
        b.seats, b.seat_codes, b.passengers, b.total,
        b.payment_method, b.payment_status, b.status,
        t.origin, t.destination, t.depart_at, t.bus_name, t.bus_type,
        (SELECT count(*)::int FROM public.passenger_tickets pt WHERE pt.booking_id = b.id) AS issued_qr_count
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      WHERE t.operator_id = ${operator.id}::uuid
        AND upper(trim(b.ticket_code)) = ${normalized}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) throw new NotFoundError(`No booking found with code ${normalized}`);
    return { ...row, total: Number(row.total) };
  });
}

export interface PrintableIssuedTicketDto {
  id: string;
  seat_no: number;
  seat_code: string | null;
  passenger_name: string;
  passenger_phone: string | null;
  ticket_code?: string | null;
  unit_price?: number | null;
  verification_token: string;
  used_at: string | null;
  boarding_status: string | null;
  disembarked_at: string | null;
}

export interface BoothTicketReceiptDto {
  ticket_code: string;
  operator_name: string;
  operator_phone: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  delay_minutes: number;
  bus_name: string | null;
  bus_type: string;
  live_status: string;
  service_mode: string;
  pickup: string | null;
  pickup_time: string | null;
  dropoff: string | null;
  dropoff_time: string | null;
  total: number;
  payment_method: string;
  payment_status: string;
  passenger_tickets: PrintableIssuedTicketDto[];
}

async function fetchSealedBookingReceiptTx(
  tx: Parameters<Parameters<typeof withDbContext>[1]>[0],
  bookingId: string,
): Promise<BoothTicketReceiptDto | null> {
  const rows = await tx<{
    ticket_code: string;
    operator_name: string;
    operator_phone: string;
    operator_logo_url: string | null;
    operator_approved: boolean;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    delay_minutes: number;
    bus_name: string | null;
    bus_type: string;
    live_status: string;
    service_mode: string;
    pickup: string | null;
    pickup_time: string | null;
    dropoff: string | null;
    dropoff_time: string | null;
    total: string | number;
    payment_method: string;
    payment_status: string;
  }[]>`
    SELECT
      b.ticket_code,
      o.name AS operator_name,
      o.phone AS operator_phone,
      o.logo_data_url AS operator_logo_url,
      o.approved AS operator_approved,
      t.origin,
      t.destination,
      t.depart_at,
      t.eta_at,
      t.delay_minutes,
      t.bus_name,
      t.bus_type,
      t.live_status,
      coalesce(b.service_mode, t.service_mode) AS service_mode,
      p.name AS pickup,
      coalesce(p.scheduled_departure_at, p.stop_time) AS pickup_time,
      d.name AS dropoff,
      coalesce(d.scheduled_arrival_at, d.stop_time) AS dropoff_time,
      b.total,
      b.payment_method,
      b.payment_status
    FROM public.bus_bookings b
    JOIN public.trips t ON t.id = b.trip_id
    JOIN public.operators o ON o.id = t.operator_id
    LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
    LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
    WHERE b.id = ${bookingId}::uuid
    LIMIT 1
  `;
  const h = rows[0];
  if (!h) return null;

  const tickets = await tx<PrintableIssuedTicketDto[]>`
    SELECT
      id, seat_no, seat_code, ticket_code, unit_price, passenger_name, passenger_phone,
      verification_token, used_at, boarding_status, disembarked_at
    FROM public.passenger_tickets
    WHERE booking_id = ${bookingId}::uuid
    ORDER BY seat_no ASC
  `;

  return {
    ...h,
    total: Number(h.total),
    passenger_tickets: tickets.map((pt) => ({
      ...pt,
      unit_price: pt.unit_price !== null && pt.unit_price !== undefined ? Number(pt.unit_price) : null,
      verification_token: sealQrToken(pt.verification_token),
    })),
  };
}

export async function confirmCashBookingPortal(userId: string, bookingId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      trip_id: string;
      ticket_code: string;
      payment_method: string;
      payment_status: string;
      status: string;
    }[]>`
      SELECT b.id, b.trip_id, b.ticket_code, b.payment_method, b.payment_status, b.status
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      WHERE b.id = ${bookingId}::uuid AND t.operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    const b = rows[0];
    if (!b) throw new NotFoundError("Booking not found");
    if (b.status === "cancelled") {
      throw new BadRequestError(
        `Booking ${b.ticket_code} was cancelled and its seat(s) were released. Payment cannot be confirmed and no QR ticket can be issued.`,
      );
    }
    const alreadyPaid = b.payment_status === "paid";

    if (!alreadyPaid) {
      await tx`
        UPDATE public.bus_bookings
        SET payment_status = 'paid'
        WHERE id = ${bookingId}::uuid
      `;
    }
    const receipt = await fetchSealedBookingReceiptTx(tx, bookingId);
    return {
      ok: true as const,
      alreadyPaid,
      ticketCode: b.ticket_code,
      qrCount: receipt?.passenger_tickets.length ?? 0,
      tripId: b.trip_id,
      receipt,
    };
  });

  await invalidateTripCaches(res.tripId);
  return {
    ok: res.ok,
    alreadyPaid: res.alreadyPaid,
    ticketCode: res.ticketCode,
    qrCount: res.qrCount,
    receipt: res.receipt,
  };
}

export async function createBoothBookingPortal(
  userId: string,
  input: {
    tripId: string;
    passengerName: string;
    phone: string;
    seats: number[];
    passengers?: {
      seatNo: number;
      name: string;
      phone?: string;
      gender?: "male" | "female" | "other" | "prefer_not_to_say";
      ageRange?: "child_teen" | "adult" | "senior";
      hasInfant?: boolean;
      healthNotes?: string;
    }[];
    pickupStopId?: string | null;
    dropoffStopId?: string | null;
    pickupStopSequence?: number;
    dropoffStopSequence?: number;
    paymentMethod: "cash" | "airtel" | "mtn" | "zamtel";
    paymentRef: string;
    markPaid: boolean;
  },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const tripRows = await tx<{ id: string; operator_id: string }[]>`
      SELECT id, operator_id FROM public.trips
      WHERE id = ${input.tripId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    if (!tripRows[0]) {
      throw new ForbiddenError("You can only issue booth tickets for your own operator's trips");
    }

    const seatCsv = input.seats.join(",");
    const passengersJson = JSON.stringify(
      input.passengers && input.passengers.length > 0
        ? input.passengers
        : input.seats.map((seatNo) => ({
            seatNo,
            name: input.passengerName,
            phone: input.phone,
          })),
    );
    const refVal =
      input.paymentRef.trim() ||
      (input.paymentMethod === "cash" ? "BOOTH-CASH" : "");

    const codeRows = await tx<{ ticket_code: string }[]>`
      SELECT public.book_seats(
        ${input.tripId}::uuid,
        ${input.passengerName},
        ${input.phone},
        string_to_array(${seatCsv}, ',')::int[],
        ${input.pickupStopId ?? null}::uuid,
        ${input.dropoffStopId ?? null}::uuid,
        ${input.paymentMethod},
        ${refVal},
        ${passengersJson}::text::jsonb,
        NULL::uuid,
        ${input.pickupStopSequence ?? null}::int,
        ${input.dropoffStopSequence ?? null}::int
      ) AS ticket_code
    `;
    const ticketCode = codeRows[0]?.ticket_code;
    if (!ticketCode) throw new Error("Booth booking failed");

    const bookingRows = await tx<{ id: string }[]>`
      SELECT id FROM public.bus_bookings WHERE ticket_code = ${ticketCode} LIMIT 1
    `;
    const bookingId = bookingRows[0]?.id;
    if (!bookingId) throw new Error("Could not load newly created booth booking");

    await tx`
      UPDATE public.bus_bookings
      SET booking_channel = 'dispatcher_booth',
          booked_by_user_id = ${userId}::uuid,
          payment_status = CASE WHEN ${input.markPaid} THEN 'paid' ELSE payment_status END
      WHERE id = ${bookingId}::uuid
    `;

    const receipt = await fetchSealedBookingReceiptTx(tx, bookingId);
    return {
      ok: true as const,
      bookingId,
      ticketCode,
      paymentStatus: input.markPaid ? "paid" : "pending",
      qrCount: receipt?.passenger_tickets.length ?? 0,
      receipt,
    };
  });

  await invalidateTripCaches(input.tripId);
  return res;
}

export async function getBoothBookingHistoryPortal(userId: string, dateFilter?: string) {
  const { operator, role } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  const validDate = dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) ? dateFilter : null;

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      ticket_code: string;
      trip_id: string;
      passenger_name: string;
      phone: string;
      seats: number;
      seat_codes: string[];
      total: string | number;
      payment_method: string;
      payment_status: string;
      status: string;
      hold_expires_at: string | null;
      created_at: string;
      depart_at: string;
      eta_at: string;
      origin: string;
      destination: string;
      bus_name: string | null;
      live_status: string;
      pickup_name: string | null;
      dropoff_name: string | null;
      is_today: boolean;
      is_past: boolean;
      qr_count: number;
    }[]>`
      SELECT
        b.id,
        b.ticket_code,
        b.trip_id,
        b.passenger_name,
        b.phone,
        b.seats,
        b.seat_codes,
        b.total,
        b.payment_method,
        b.payment_status,
        b.status,
        b.hold_expires_at,
        b.created_at,
        t.depart_at,
        t.eta_at,
        t.origin,
        t.destination,
        t.bus_name,
        t.live_status,
        p.name AS pickup_name,
        d.name AS dropoff_name,
        (
          to_char(coalesce(b.payment_confirmed_at, b.created_at) AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') =
            coalesce(${validDate}::text, to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD'))
          OR to_char(b.created_at AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') =
            coalesce(${validDate}::text, to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD'))
        ) AS is_today,
        (t.eta_at < now()) AS is_past,
        (SELECT count(*)::int FROM public.passenger_tickets pt WHERE pt.booking_id = b.id) AS qr_count
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      LEFT JOIN public.trip_stops p ON p.id = b.pickup_stop_id
      LEFT JOIN public.trip_stops d ON d.id = b.dropoff_stop_id
      WHERE t.operator_id = ${operator.id}::uuid
        AND b.booking_channel = 'dispatcher_booth'
        AND (${role} = 'owner' OR b.booked_by_user_id = ${userId}::uuid)
      ORDER BY b.created_at DESC
      LIMIT 150
    `;

    let todayCount = 0;
    let todayCashCollected = 0;
    let todayMobileMoney = 0;
    let todayPendingAmount = 0;

    let allCount = 0;
    let allCashCollected = 0;
    let allMobileMoney = 0;
    let allPendingAmount = 0;

    const entries = rows.map((r) => {
      const total = Number(r.total);
      const isCash = r.payment_method.toLowerCase().includes("cash");
      if (r.status !== "cancelled") {
        allCount += 1;
        if (r.payment_status === "paid") {
          if (isCash) allCashCollected += total;
          else allMobileMoney += total;
        } else if (r.payment_status === "pending") {
          allPendingAmount += total;
        }

        if (r.is_today) {
          todayCount += 1;
          if (r.payment_status === "paid") {
            if (isCash) todayCashCollected += total;
            else todayMobileMoney += total;
          } else if (r.payment_status === "pending") {
            todayPendingAmount += total;
          }
        }
      }
      return { ...r, total };
    });

    return {
      entries,
      todaySummary: {
        count: todayCount,
        cashCollected: Number(todayCashCollected.toFixed(2)),
        digitalCollected: Number(todayMobileMoney.toFixed(2)),
        pendingCash: Number(todayPendingAmount.toFixed(2)),
        totalSales: Number((todayCashCollected + todayMobileMoney).toFixed(2)),
      },
      allTimeSummary: {
        count: allCount,
        cashCollected: Number(allCashCollected.toFixed(2)),
        digitalCollected: Number(allMobileMoney.toFixed(2)),
        pendingCash: Number(allPendingAmount.toFixed(2)),
        totalSales: Number((allCashCollected + allMobileMoney).toFixed(2)),
      },
    };
  });
}

export async function getBookingReceiptPortal(userId: string, bookingId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const chk = await tx<{ id: string }[]>`
      SELECT b.id FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
      WHERE b.id = ${bookingId}::uuid AND t.operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    if (!chk[0]) throw new NotFoundError("Booking not found");
    const receipt = await fetchSealedBookingReceiptTx(tx, bookingId);
    if (!receipt) throw new NotFoundError("Receipt unavailable");
    return { receipt };
  });
}

export interface FleetBusDto {
  bus_key: string;
  bus_name: string;
  bus_type: string;
  seats_total: number;
  seat_layout: string;
  amenities: string[];
  current_status: string;
  current_route: string | null;
  current_depart_at: string | null;
  completed_trips: number;
  scheduled_trips: number;
  active_trips: number;
  total_km: number;
  total_seats_sold: number;
  current_driver_name: string | null;
  current_conductor_name: string | null;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_updated_at: string | null;
  telemetry_speed_kmh: number | null;
  recent_trips: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    status: string;
    live_status: string;
    distance_km: number | null;
    seats_sold: number;
    driver_name: string | null;
    conductor_name: string | null;
  }[];
}

export async function getOperatorFleet(userId: string): Promise<FleetBusDto[]> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      bus_name: string | null;
      bus_type: string;
      seats_total: number;
      seat_layout: string;
      amenities: string[];
      origin: string;
      destination: string;
      depart_at: string;
      eta_at: string;
      status: string;
      live_status: string;
      distance_km: string | number | null;
      active_started_at: string | null;
      active_ended_at: string | null;
      gps_latitude: number | null;
      gps_longitude: number | null;
      gps_updated_at: string | null;
      telemetry_speed_kmh: number | null;
      driver_name: string | null;
      conductor_name: string | null;
      seats_sold: number;
    }[]>`
      SELECT
        t.id,
        t.bus_name,
        t.bus_type,
        t.seats_total,
        t.seat_layout,
        t.amenities,
        t.origin,
        t.destination,
        t.depart_at,
        t.eta_at,
        t.status,
        t.live_status,
        t.distance_km,
        t.active_started_at,
        t.active_ended_at,
        t.gps_latitude,
        t.gps_longitude,
        t.gps_updated_at,
        t.telemetry_speed_kmh,
        nullif(trim(dp.full_name), '') AS driver_name,
        nullif(trim(cp.full_name), '') AS conductor_name,
        coalesce((SELECT sum(b.seats)::int FROM public.bus_bookings b WHERE b.trip_id = t.id AND b.status <> 'cancelled'), 0) AS seats_sold
      FROM public.trips t
      LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
      LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
      WHERE t.operator_id = ${operator.id}::uuid
      ORDER BY t.depart_at DESC
      LIMIT 300
    `;

    const grouped = new Map<string, FleetBusDto>();

    for (const r of rows) {
      const displayName = r.bus_name?.trim() || `${r.bus_type} Bus`;
      const busKey = `${displayName.toLowerCase()}::${r.bus_type.toLowerCase()}`;
      let entry = grouped.get(busKey);
      if (!entry) {
        entry = {
          bus_key: busKey,
          bus_name: displayName,
          bus_type: r.bus_type,
          seats_total: r.seats_total,
          seat_layout: r.seat_layout,
          amenities: r.amenities ?? [],
          current_status: r.live_status,
          current_route: `${r.origin} → ${r.destination}`,
          current_depart_at: r.depart_at,
          completed_trips: 0,
          scheduled_trips: 0,
          active_trips: 0,
          total_km: 0,
          total_seats_sold: 0,
          current_driver_name: r.driver_name,
          current_conductor_name: r.conductor_name,
          gps_latitude: r.gps_latitude,
          gps_longitude: r.gps_longitude,
          gps_updated_at: r.gps_updated_at,
          telemetry_speed_kmh: r.telemetry_speed_kmh,
          recent_trips: [],
        };
        grouped.set(busKey, entry);
      }

      const dist = r.distance_km !== null ? Number(r.distance_km) : 0;
      const isCompleted = r.live_status === "arrived" || Boolean(r.active_ended_at);
      const isActiveNow =
        !isCompleted &&
        r.status === "scheduled" &&
        (r.live_status === "departed" || r.live_status === "boarding" || Boolean(r.active_started_at));

      if (isCompleted) {
        entry.completed_trips += 1;
        entry.total_km += dist;
      } else if (isActiveNow) {
        entry.active_trips += 1;
        entry.total_km += dist;
        entry.current_status = r.live_status;
        entry.current_route = `${r.origin} → ${r.destination}`;
        entry.current_depart_at = r.depart_at;
        entry.current_driver_name = r.driver_name ?? entry.current_driver_name;
        entry.current_conductor_name = r.conductor_name ?? entry.current_conductor_name;
        if (r.gps_updated_at) {
          entry.gps_latitude = r.gps_latitude;
          entry.gps_longitude = r.gps_longitude;
          entry.gps_updated_at = r.gps_updated_at;
          entry.telemetry_speed_kmh = r.telemetry_speed_kmh;
        }
      } else if (r.status === "scheduled") {
        entry.scheduled_trips += 1;
      }

      entry.total_seats_sold += r.seats_sold;

      if (entry.recent_trips.length < 10) {
        entry.recent_trips.push({
          id: r.id,
          origin: r.origin,
          destination: r.destination,
          depart_at: r.depart_at,
          eta_at: r.eta_at,
          status: r.status,
          live_status: r.live_status,
          distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
          seats_sold: r.seats_sold,
          driver_name: r.driver_name,
          conductor_name: r.conductor_name,
        });
      }
    }

    return [...grouped.values()];
  });
}

export async function getOperatorRoutesList(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return listOperatorRoutes(userId, operator.id);
}

export async function createOperatorRouteWithFares(
  userId: string,
  input: Parameters<typeof createOperatorRoute>[2],
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return createOperatorRoute(userId, operator.id, input);
}

export async function publishOperatorRouteFareVersion(
  userId: string,
  routeId: string,
  input: Parameters<typeof publishNewRouteFareVersion>[3],
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return publishNewRouteFareVersion(userId, operator.id, routeId, input);
}

export async function getOperatorVehiclesList(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return listOperatorVehicles(userId, operator.id);
}

export async function registerOperatorVehicle(
  userId: string,
  input: {
    registrationNo: string;
    fleetName?: string | null | undefined;
    busType: string;
    seatsTotal: number;
    seatLayout?: string | undefined;
    seatConfig?: SeatMapConfig | undefined;
    amenities?: string[] | undefined;
  },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  assertOperatorVerified(operator);
  const cfg = input.seatConfig ?? { leftCols: 2, rightCols: 2, tiers: [] };
  const layout = input.seatLayout ?? `${cfg.leftCols}x${cfg.rightCols}`;
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const id = await upsertVehicleTx(tx, {
      operatorId: operator.id,
      registrationNo: input.registrationNo,
      fleetName: input.fleetName ?? null,
      busType: input.busType,
      seatsTotal: input.seatsTotal,
      seatLayout: layout,
      seatConfig: cfg,
      amenities: input.amenities ?? [],
    });
    return { id };
  });
}

export async function getFmsVehiclesPortal(userId: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return listFmsVehiclesWithActiveTrips(userId, operator.id);
}

export async function getFmsVehiclesAvailabilityPortal(
  userId: string,
  params: {
    dayOfWeek: number;
    departTimeLocal: string;
    durationMinutes: number;
    excludeTemplateId?: string | undefined;
  },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return listFmsVehiclesForScheduleWindow(userId, operator.id, {
    dayOfWeek: params.dayOfWeek,
    departTimeLocal: params.departTimeLocal,
    durationMinutes: params.durationMinutes,
    excludeTemplateId: params.excludeTemplateId ?? null,
  });
}

export async function upsertFmsVehiclePortal(
  userId: string,
  input: {
    id?: string | undefined;
    plateNumber: string;
    makeModel: string;
    yearOfManufacture?: number | null | undefined;
    seatCapacity: number;
    seatLayoutCode: "2x2" | "2x1" | "3x2" | "1x1";
    busType: string;
    initialOdometerKm: number;
    initialEngineHours: number;
    serviceIntervalKm: number;
    currentTerminalCode?: string | null | undefined;
    insuranceIssuedAt?: string | null | undefined;
    insuranceExpiresAt?: string | null | undefined;
    roadTaxIssuedAt?: string | null | undefined;
    roadTaxExpiresAt?: string | null | undefined;
    fitnessIssuedAt?: string | null | undefined;
    fitnessExpiresAt?: string | null | undefined;
    vinChassis?: string | null | undefined;
    notes?: string | null | undefined;
  },
): Promise<{ id: string }> {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  if (!operator.approved) {
    throw new ForbiddenError("Your operator account is frozen until verification documents are approved by Admin.");
  }
  const dims =
    input.seatLayoutCode === "2x1"
      ? { leftCols: 2, rightCols: 1 }
      : input.seatLayoutCode === "3x2"
        ? { leftCols: 3, rightCols: 2 }
        : input.seatLayoutCode === "1x1"
          ? { leftCols: 1, rightCols: 1 }
          : { leftCols: 2, rightCols: 2 };
  const seatConfigJson = JSON.stringify({ leftCols: dims.leftCols, rightCols: dims.rightCols, tiers: [] });
  const plate = input.plateNumber.trim().toUpperCase().replace(/\s+/g, "");

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      INSERT INTO public.vehicles (
        operator_id, registration_no, fleet_name, make_model, year_of_manufacture,
        bus_type, seats_total, seat_layout, seat_config,
        current_odometer_km, engine_hours, service_interval_km, last_service_odometer_km,
        current_terminal_code,
        insurance_issued_at, insurance_expires_at,
        road_tax_issued_at, road_tax_expires_at,
        fitness_issued_at, fitness_expires_at,
        vin_chassis, notes
      )
      VALUES (
        ${operator.id}::uuid, ${plate}, ${plate}, ${input.makeModel}, ${input.yearOfManufacture ?? null},
        ${input.busType || input.makeModel}, ${input.seatCapacity}, ${input.seatLayoutCode}, ${seatConfigJson}::text::jsonb,
        ${input.initialOdometerKm}, ${input.initialEngineHours}, ${input.serviceIntervalKm}, ${input.initialOdometerKm},
        ${input.currentTerminalCode ?? null},
        ${input.insuranceIssuedAt || null}::date, ${input.insuranceExpiresAt || null}::date,
        ${input.roadTaxIssuedAt || null}::date, ${input.roadTaxExpiresAt || null}::date,
        ${input.fitnessIssuedAt || null}::date, ${input.fitnessExpiresAt || null}::date,
        ${input.vinChassis ?? null}, ${input.notes ?? null}
      )
      ON CONFLICT (operator_id, upper(trim(registration_no))) DO UPDATE
      SET make_model = EXCLUDED.make_model,
          year_of_manufacture = EXCLUDED.year_of_manufacture,
          bus_type = EXCLUDED.bus_type,
          seats_total = EXCLUDED.seats_total,
          seat_layout = EXCLUDED.seat_layout,
          seat_config = EXCLUDED.seat_config,
          current_odometer_km = GREATEST(public.vehicles.current_odometer_km, EXCLUDED.current_odometer_km),
          engine_hours = GREATEST(public.vehicles.engine_hours, EXCLUDED.engine_hours),
          service_interval_km = EXCLUDED.service_interval_km,
          current_terminal_code = EXCLUDED.current_terminal_code,
          insurance_issued_at = EXCLUDED.insurance_issued_at,
          insurance_expires_at = EXCLUDED.insurance_expires_at,
          road_tax_issued_at = EXCLUDED.road_tax_issued_at,
          road_tax_expires_at = EXCLUDED.road_tax_expires_at,
          fitness_issued_at = EXCLUDED.fitness_issued_at,
          fitness_expires_at = EXCLUDED.fitness_expires_at,
          vin_chassis = EXCLUDED.vin_chassis,
          notes = EXCLUDED.notes,
          updated_at = now()
      RETURNING id
    `;
    return { id: rows[0]!.id };
  });
}

export async function previewBulkFmsPortal(
  userId: string,
  input: { fileName: string; base64Content: string },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  return previewBulkFleetFile(userId, operator.id, input);
}

export async function commitBulkFmsPortal(userId: string, rows: BulkVehiclePreviewRow[]) {
  const { operator } = await requireWebPortalRole(userId, ["owner"]);
  assertOperatorVerified(operator);
  return commitBulkFleetRows(userId, operator.id, rows);
}

export async function overrideFmsVehicleStatusPortal(
  userId: string,
  vehicleId: string,
  input: { toStatus: FleetVehicleStatus; reasonCode: string; notes?: string },
) {
  const { operator, role } = await requireWebPortalRole(userId, ["owner"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const vRows = await tx<{ registration_no: string; fleet_status: string; current_odometer_km: string | number }[]>`
      SELECT registration_no, fleet_status, current_odometer_km FROM public.vehicles
      WHERE id = ${vehicleId}::uuid AND operator_id = ${operator.id}::uuid
      FOR UPDATE
    `;
    const v = vRows[0];
    if (!v) throw new NotFoundError("Vehicle not found");

    // Once locked in maintenance, NO override anywhere can bypass the Maintenance Log release workflow.
    if (v.fleet_status === "IN_MAINTENANCE") {
      throw new BadRequestError(
        `Bus ${v.registration_no} is locked IN_MAINTENANCE and cannot be overridden. Release it from Maintenance & Breakdowns after service is complete.`,
      );
    }

    await tx`
      UPDATE public.vehicles SET fleet_status = ${input.toStatus}, updated_at = now()
      WHERE id = ${vehicleId}::uuid
    `;
    await tx`
      INSERT INTO public.bus_status_audit_logs (
        operator_id, vehicle_id, from_status, to_status,
        odometer_km, is_override, reason_code, notes, actor_user_id, actor_role
      )
      VALUES (
        ${operator.id}::uuid, ${vehicleId}::uuid, ${v.fleet_status}, ${input.toStatus},
        ${Number(v.current_odometer_km)}, true, ${input.reasonCode}, ${input.notes ?? null},
        ${userId}::uuid, ${role}
      )
    `;
    return { ok: true as const };
  });
}

export async function swapTripBusPortal(
  userId: string,
  tripId: string,
  input: { newVehicleId: string; reasonCode: string; notes?: string },
) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return swapTripBusAtomic(userId, operator.id, { tripId, ...input });
}

export async function listMaintenanceRecordsPortal(userId: string, vehicleId?: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ cost_zmw: string | number; odometer_km: string | number | null;[k: string]: unknown }[]>`
      SELECT
        m.*,
        v.registration_no,
        v.make_model,
        nullif(trim(p.full_name), '') AS reported_by_name
      FROM public.maintenance_records m
      JOIN public.vehicles v ON v.id = m.vehicle_id
      LEFT JOIN public.profiles p ON p.id = m.reported_by
      WHERE m.operator_id = ${operator.id}::uuid
        AND (${vehicleId ?? null}::uuid IS NULL OR m.vehicle_id = ${vehicleId ?? null}::uuid)
      ORDER BY m.started_at DESC
      LIMIT 200
    `;
    return rows.map((r) => ({
      ...r,
      cost_zmw: Number(r.cost_zmw),
      odometer_km: r.odometer_km !== null ? Number(r.odometer_km) : null,
    }));
  });
}

export async function createMaintenanceRecordPortal(
  userId: string,
  input: {
    vehicleId: string;
    tripId?: string | null | undefined;
    recordKind: "routine_service" | "breakdown" | "inspection";
    issueCategory: string;
    description: string;
    costZmw: number;
    odometerKm?: number | null | undefined;
    lockVehicleToMaintenance: boolean;
  },
) {
  const { operator, role } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const vRows = await tx<{ fleet_status: string }[]>`
      SELECT fleet_status FROM public.vehicles
      WHERE id = ${input.vehicleId}::uuid AND operator_id = ${operator.id}::uuid
      LIMIT 1
    `;
    if (!vRows[0]) throw new NotFoundError("Vehicle not found");

    const inserted = await tx<{ id: string }[]>`
      INSERT INTO public.maintenance_records (
        operator_id, vehicle_id, trip_id, record_kind, issue_category,
        description, cost_zmw, odometer_km, status, reported_by
      )
      VALUES (
        ${operator.id}::uuid, ${input.vehicleId}::uuid, ${input.tripId ?? null}::uuid,
        ${input.recordKind}, ${input.issueCategory}, ${input.description || null},
        ${input.costZmw}, ${input.odometerKm ?? null}, 'open', ${userId}::uuid
      )
      RETURNING id
    `;

    if (input.lockVehicleToMaintenance) {
      await tx`
        UPDATE public.vehicles SET fleet_status = 'IN_MAINTENANCE', updated_at = now()
        WHERE id = ${input.vehicleId}::uuid
      `;
      await tx`
        INSERT INTO public.bus_status_audit_logs (
          operator_id, vehicle_id, trip_id, from_status, to_status,
          odometer_km, is_override, reason_code, notes, actor_user_id, actor_role
        )
        VALUES (
          ${operator.id}::uuid, ${input.vehicleId}::uuid, ${input.tripId ?? null}::uuid,
          ${vRows[0].fleet_status}, 'IN_MAINTENANCE',
          ${input.odometerKm ?? null}, true, ${input.issueCategory}, ${input.description || null},
          ${userId}::uuid, ${role}
        )
      `;
    }

    return { id: inserted[0]!.id };
  });
}

export async function resolveMaintenanceRecordPortal(
  userId: string,
  recordId: string,
  input: {
    costZmw?: number | undefined;
    releaseVehicle: boolean;
    decisionOutcome?: "minor_resolved" | "major_maintenance" | undefined;
    notes?: string | undefined;
  },
) {
  const { operator, role } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  const outcome =
    input.decisionOutcome ?? (input.releaseVehicle ? "minor_resolved" : "major_maintenance");
  const isMajor = outcome === "major_maintenance";
  const costVal = input.costZmw !== undefined ? Number(input.costZmw) : null;
  const noteVal = input.notes?.trim() ? input.notes.trim() : null;

  return withDbContext({ role: "service_role" }, async (tx) => {
    const recRows = await tx<{ vehicle_id: string; odometer_km: string | number | null; record_kind: string; status: string }[]>`
      UPDATE public.maintenance_records
      SET status = ${isMajor ? "in_progress" : "resolved"},
          decision_outcome = ${outcome},
          resolved_at = CASE WHEN ${isMajor} THEN NULL ELSE now() END,
          resolved_by = CASE WHEN ${isMajor} THEN NULL ELSE ${userId}::uuid END,
          cost_zmw = COALESCE(${costVal}::numeric, cost_zmw),
          description = CASE
            WHEN ${noteVal}::text IS NOT NULL THEN coalesce(description || ' | ', '') || ${noteVal ?? ""}::text
            ELSE description
          END
      WHERE id = ${recordId}::uuid AND operator_id = ${operator.id}::uuid
      RETURNING vehicle_id, odometer_km, record_kind, status
    `;
    const rec = recRows[0];
    if (!rec) throw new NotFoundError("Maintenance record not found");

    const vRows = await tx<{ fleet_status: string; current_odometer_km: string | number }[]>`
      SELECT fleet_status, current_odometer_km FROM public.vehicles
      WHERE id = ${rec.vehicle_id}::uuid
      LIMIT 1
    `;
    const prevStatus = vRows[0]?.fleet_status ?? "IN_MAINTENANCE";

    if (isMajor) {
      await tx`
        UPDATE public.vehicles
        SET fleet_status = 'IN_MAINTENANCE',
            updated_at = now()
        WHERE id = ${rec.vehicle_id}::uuid
      `;
      await tx`
        INSERT INTO public.bus_status_audit_logs (
          operator_id, vehicle_id, from_status, to_status,
          is_override, reason_code, notes, actor_user_id, actor_role
        )
        VALUES (
          ${operator.id}::uuid, ${rec.vehicle_id}::uuid, ${prevStatus}, 'IN_MAINTENANCE',
          true, 'MAJOR_MAINTENANCE_LOCK', ${noteVal ?? "Flagged major — locked in maintenance log"},
          ${userId}::uuid, ${role}
        )
      `;
    } else if (input.releaseVehicle) {
      const nextSvcOdo =
        rec.odometer_km !== null
          ? Number(rec.odometer_km)
          : Number(vRows[0]?.current_odometer_km ?? 0);
      await tx`
        UPDATE public.vehicles
        SET fleet_status = 'AVAILABLE',
            last_service_odometer_km = CASE
              WHEN ${rec.record_kind} = 'routine_service' THEN ${nextSvcOdo}::numeric
              ELSE last_service_odometer_km
            END,
            updated_at = now()
        WHERE id = ${rec.vehicle_id}::uuid
      `;
      await tx`
        INSERT INTO public.bus_status_audit_logs (
          operator_id, vehicle_id, from_status, to_status,
          is_override, reason_code, notes, actor_user_id, actor_role
        )
        VALUES (
          ${operator.id}::uuid, ${rec.vehicle_id}::uuid, ${prevStatus}, 'AVAILABLE',
          true, 'MAINTENANCE_RESOLVED', ${noteVal ?? "Minor issue resolved / service completed"},
          ${userId}::uuid, ${role}
        )
      `;
    }
    return { ok: true as const, decisionOutcome: outcome };
  });
}

export async function getWeeklyFleetReportPortal(userId: string, startDate: string) {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
  return getWeeklyBusDecisionReport(userId, operator.id, startDate);
}
