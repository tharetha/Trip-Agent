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
  created_at: string;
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
  full_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
}

export async function getOperatorProfile(userId: string): Promise<{
  operator: OperatorDto | null;
  role: OperatorStaffRole | null;
  hasConductors: boolean;
  isAdmin: boolean;
}> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const [memberRows, roleRows] = await Promise.all([
      tx<(OperatorDto & { staff_role: OperatorStaffRole; has_conductors: boolean })[]>`
        SELECT
          o.id, o.name, o.phone, o.approved, o.created_at,
          m.role::text AS staff_role,
          exists (
            SELECT 1 FROM public.operator_members c
            WHERE c.operator_id = o.id AND c.role = 'conductor'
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
          }
        : null,
      role: first?.staff_role ?? null,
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
  if (!allowedRoles.includes(profile.role)) {
    throw new ForbiddenError("You do not have web portal permission for this action");
  }
  return { operator: profile.operator, role: profile.role };
}

export async function registerOperator(
  userId: string,
  input: { name: string; phone: string },
): Promise<string> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      SELECT public.register_operator(${input.name}, ${input.phone}) AS id
    `;
    const id = rows[0]?.id;
    if (!id) throw new Error("Failed to register operator");
    return id;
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
          t.active_started_at,
          t.active_ended_at, t.gps_latitude, t.gps_longitude, t.gps_updated_at,
          t.telemetry_heading, t.telemetry_speed_kmh, t.telemetry_altitude_m,
          t.status, t.live_status, t.delay_minutes, t.created_at,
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
        LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
        LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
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
          b.payment_status, b.hold_expires_at, b.status, b.created_at,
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
  driverUserId: string,
  conductorUserId?: string | null,
) {
  await withDbContext({ role: "service_role" }, async (tx) => {
    const driverRows = await tx<{ user_id: string }[]>`
      SELECT user_id FROM public.operator_members
      WHERE operator_id = ${operatorId}::uuid AND user_id = ${driverUserId}::uuid AND role = 'driver'
      LIMIT 1
    `;
    if (!driverRows[0]) {
      throw new BadRequestError("Assigned driver must belong to your operator team with the driver role");
    }

    if (conductorUserId) {
      const condRows = await tx<{ user_id: string }[]>`
        SELECT user_id FROM public.operator_members
        WHERE operator_id = ${operatorId}::uuid AND user_id = ${conductorUserId}::uuid AND role = 'conductor'
        LIMIT 1
      `;
      if (!condRows[0]) {
        throw new BadRequestError("Assigned conductor must belong to your operator team with the conductor role");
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
    driverUserId: string;
    conductorUserId?: string | null;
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
): Promise<{ id: string; templateId?: string; routeId: string; fareVersionId: string; createdCount: number }> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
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

  await assertCrewMembers(operator.id, input.driverUserId, input.conductorUserId);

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

    if (input.scheduleMode === "permanent") {
      const jsDay = new Date(`${lusakaDate}T12:00:00+02:00`).getUTCDay();
      const defaultIsoDow = jsDay === 0 ? 7 : jsDay;
      const daysOfWeek =
        input.daysOfWeek && input.daysOfWeek.length > 0 ? input.daysOfWeek : [defaultIsoDow];
      const templateStops = orderedStops.map((s, idx) => ({
        stopSequence: s.stopSequence,
        kind: idx === orderedStops.length - 1 ? "dropoff" : "pickup",
        name: s.stopName,
        offsetMinutes: s.departureOffsetMinutes,
        allowPickup: s.allowPickup,
        allowDropoff: s.allowDropoff,
      }));
      const daysCsv = daysOfWeek.join(",");

      const tplRows = await tx<{ id: string }[]>`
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
          ${departTimeLocal},
          ${durationMinutes},
          ${input.price},
          ${input.seatsTotal},
          ${input.busType},
          ${input.busName ? input.busName : null},
          ${input.distanceKm ?? null},
          ${input.driverUserId}::uuid,
          ${input.conductorUserId ?? null}::uuid,
          true,
          ${layoutLabel},
          ${seatConfigJson}::jsonb,
          CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
          ${JSON.stringify(templateStops)}::jsonb,
          string_to_array(${daysCsv}, ',')::int[]
        )
        RETURNING id
      `;
      const templateId = tplRows[0]?.id;
      if (!templateId) throw new Error("Failed to create permanent schedule");

      const horizonDays = input.horizonDays ?? 30;
      const startMs = new Date(`${lusakaDate}T00:00:00+02:00`).getTime();
      let firstTripId: string | undefined;
      let createdCount = 0;

      for (let offset = 0; offset < horizonDays; offset++) {
        const curDateStr = new Date(startMs + offset * 86400_000).toLocaleDateString("en-CA", {
          timeZone: "Africa/Lusaka",
        });
        const curIsoDow = (() => {
          const d = new Date(`${curDateStr}T12:00:00+02:00`).getUTCDay();
          return d === 0 ? 7 : d;
        })();
        if (!daysOfWeek.includes(curIsoDow)) continue;

        const curDepartIso = new Date(`${curDateStr}T${departTimeLocal}:00+02:00`).toISOString();
        if (new Date(curDepartIso).getTime() <= Date.now() - 60_000) continue;
        const curEtaIso = new Date(
          new Date(curDepartIso).getTime() + durationMinutes * 60_000,
        ).toISOString();

        const inserted = await tx<{ id: string }[]>`
          INSERT INTO public.trips (
            operator_id, schedule_template_id, route_id, vehicle_id, fare_version_id, service_mode,
            origin, destination, depart_at, eta_at,
            price, seats_total, bus_type, bus_name, distance_km, seat_layout, seat_config,
            amenities, driver_user_id, conductor_user_id
          )
          VALUES (
            ${operator.id}::uuid,
            ${templateId}::uuid,
            ${routeId}::uuid,
            ${vehicleId}::uuid,
            ${fareVersionId}::uuid,
            ${serviceMode},
            ${input.origin},
            ${input.destination},
            ${curDepartIso}::timestamptz,
            ${curEtaIso}::timestamptz,
            ${input.price},
            ${input.seatsTotal},
            ${input.busType},
            ${input.busName ? input.busName : null},
            ${input.distanceKm ?? null},
            ${layoutLabel},
            ${seatConfigJson}::jsonb,
            CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
            ${input.driverUserId}::uuid,
            ${input.conductorUserId ?? null}::uuid
          )
          ON CONFLICT (schedule_template_id, depart_at) WHERE schedule_template_id IS NOT NULL DO NOTHING
          RETURNING id
        `;
        const tripId = inserted[0]?.id;
        if (!tripId) continue;

        if (!firstTripId) firstTripId = tripId;
        createdCount += 1;
        await insertStopsForTrip(tripId, curDepartIso);
      }

      if (!firstTripId) {
        throw new BadRequestError("No future departures matched your selected weekdays/time");
      }
      return { id: firstTripId, templateId, routeId, fareVersionId, createdCount };
    }

    const departIsoFinal = input.departAt ?? new Date(departMs).toISOString();
    const etaIsoFinal = input.etaAt ?? new Date(etaMs).toISOString();

    const tripRows = await tx<{ id: string }[]>`
      INSERT INTO public.trips (
        operator_id, route_id, vehicle_id, fare_version_id, service_mode,
        origin, destination, depart_at, eta_at,
        price, seats_total, bus_type, bus_name, distance_km, seat_layout, seat_config,
        amenities, driver_user_id, conductor_user_id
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
        ${seatConfigJson}::jsonb,
        CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END,
        ${input.driverUserId}::uuid,
        ${input.conductorUserId ?? null}::uuid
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
    distance_km?: number | null;
  },
): Promise<{ id: string }> {
  await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  const updated = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      UPDATE public.trips
      SET
        live_status = COALESCE(${patch.live_status ?? null}, live_status),
        delay_minutes = COALESCE(${patch.delay_minutes ?? null}, delay_minutes),
        status = COALESCE(${patch.status ?? null}, status),
        driver_user_id = CASE WHEN ${patch.driver_user_id !== undefined} THEN ${patch.driver_user_id ?? null}::uuid ELSE driver_user_id END,
        conductor_user_id = CASE WHEN ${patch.conductor_user_id !== undefined} THEN ${patch.conductor_user_id ?? null}::uuid ELSE conductor_user_id END,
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
    const rows = await tx<{ id: string; trip_id: string }[]>`
      UPDATE public.bus_bookings
      SET
        status = COALESCE(${patch.status ?? null}, status),
        payment_status = COALESCE(${patch.payment_status ?? null}, payment_status)
      WHERE id = ${bookingId}::uuid
      RETURNING id, trip_id
    `;

    if (!rows[0]) {
      throw new NotFoundError("Booking not found or not authorized");
    }
    return rows[0];
  });

  await invalidateTripCaches(updated.trip_id);
  return { id: updated.id };
}

export async function listOperatorStaff(userId: string): Promise<OperatorStaffMemberDto[]> {
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);

  return withDbContext({ role: "service_role" }, async (tx) => {
    return tx<OperatorStaffMemberDto[]>`
      SELECT
        m.user_id,
        m.role::text AS role,
        p.full_name,
        u.email,
        u.phone,
        m.created_at
      FROM public.operator_members m
      JOIN auth.users u ON u.id = m.user_id
      LEFT JOIN public.profiles p ON p.id = m.user_id
      WHERE m.operator_id = ${operator.id}::uuid
      ORDER BY m.created_at ASC
    `;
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
      SELECT public.format_seat_code(${input.seatNo}, ${JSON.stringify(trip.seat_config)}::jsonb) AS code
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
    const rows = await tx<{ price: string | number; distance_km: string | number | null; [k: string]: unknown }[]>`
      SELECT
        st.*,
        nullif(trim(dp.full_name), '') AS driver_name,
        nullif(trim(cp.full_name), '') AS conductor_name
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
    driverUserId: string;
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
  const { operator } = await requireWebPortalRole(userId, ["owner", "dispatcher"]);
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

  await assertCrewMembers(operator.id, input.driverUserId, input.conductorUserId);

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
        ${input.driverUserId}::uuid,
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
          ${JSON.stringify(tpl.seat_config)}::jsonb,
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
        b.payment_confirmation_source,
        b.payment_confirmed_at,
        b.status
      FROM public.bus_bookings b
      JOIN public.trips t ON t.id = b.trip_id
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
      created_at: string;
    }[]>`
      SELECT id, trip_id, sender_id, sender_role, message, created_at
      FROM public.dispatch_messages
      WHERE trip_id = ${tripId}::uuid
      ORDER BY created_at DESC
      LIMIT 100
    `;
  });
}

export async function sendDispatchMessage(userId: string, tripId: string, message: string) {
  const profile = await getOperatorProfile(userId);
  if (!profile.operator || !profile.role) {
    throw new ForbiddenError("Operator membership required");
  }

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{ id: string; created_at: string }[]>`
      INSERT INTO public.dispatch_messages (trip_id, operator_id, sender_id, sender_role, message)
      VALUES (${tripId}::uuid, ${profile.operator!.id}::uuid, ${userId}::uuid, ${profile.role!}, ${message})
      RETURNING id, created_at
    `;
    return rows[0]!;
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
