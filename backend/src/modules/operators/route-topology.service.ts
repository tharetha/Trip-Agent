import { withDbContext } from "../../db/client.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../middleware/error-handler.js";
import type { SeatMapConfig, ServiceMode } from "../trips/trips.service.js";

export interface RouteStopInput {
  stopSequence: number;
  stopName: string;
  terminalId?: string | null;
  arrivalOffsetMinutes: number;
  departureOffsetMinutes: number;
  allowPickup: boolean;
  allowDropoff: boolean;
}

export interface SegmentFareInput {
  fromStopSequence: number;
  toStopSequence: number;
  amountZmw: number;
}

export interface RouteDto {
  id: string;
  operator_id: string;
  name: string;
  origin: string;
  destination: string;
  service_mode: ServiceMode;
  distance_km: number | null;
  estimated_duration_minutes: number | null;
  active: boolean;
  created_at: string;
  stops: {
    id: string;
    stop_sequence: number;
    stop_name: string;
    arrival_offset_minutes: number;
    departure_offset_minutes: number;
    allow_pickup: boolean;
    allow_dropoff: boolean;
    is_origin: boolean;
    is_destination: boolean;
  }[];
  active_fare_version: {
    id: string;
    version_number: number;
    master_full_route_ngwee: number;
    master_full_route_zmw: number;
    segments: {
      from_stop_sequence: number;
      to_stop_sequence: number;
      amount_ngwee: number;
      amount_zmw: number;
    }[];
  } | null;
}

export interface VehicleDto {
  id: string;
  operator_id: string;
  registration_no: string;
  fleet_name: string | null;
  bus_type: string;
  seats_total: number;
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  active: boolean;
  created_at: string;
}

type TxClient = Parameters<Parameters<typeof withDbContext>[1]>[0];

export function toNgwee(zmw: number): number {
  if (!Number.isFinite(zmw) || zmw <= 0) {
    throw new BadRequestError("Fare amount must be greater than zero");
  }
  return Math.round(zmw * 100);
}

export function validateNormalizedStopsForMode(
  serviceMode: ServiceMode,
  stops: RouteStopInput[],
): RouteStopInput[] {
  const sorted = [...stops].sort((a, b) => a.stopSequence - b.stopSequence);
  if (sorted.length < 2) {
    throw new BadRequestError("A route must have at least an origin stop and a destination stop");
  }
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i]!.stopSequence !== i + 1) {
      throw new BadRequestError("Route stop sequences must be contiguous starting at 1");
    }
  }
  if (serviceMode === "direct_express" && sorted.length !== 2) {
    throw new BadRequestError(
      "Direct express routes cannot have intermediate stops (only origin stop 1 and destination stop 2)",
    );
  }
  return sorted.map((s, idx) => ({
    ...s,
    allowPickup: idx === 0 ? true : idx === sorted.length - 1 ? false : s.allowPickup,
    allowDropoff: idx === 0 ? false : idx === sorted.length - 1 ? true : s.allowDropoff,
  }));
}

export async function provisionRouteAndPublishedFareTx(
  tx: TxClient,
  params: {
    operatorId: string;
    userId: string;
    origin: string;
    destination: string;
    serviceMode: ServiceMode;
    distanceKm?: number | null;
    durationMinutes?: number | null;
    stops: RouteStopInput[];
    masterPriceZmw: number;
    segmentFares?: SegmentFareInput[];
    seatConfig?: SeatMapConfig;
  },
): Promise<{
  routeId: string;
  fareVersionId: string;
  orderedStops: RouteStopInput[];
}> {
  const orderedStops = validateNormalizedStopsForMode(params.serviceMode, params.stops);
  const masterNgwee = toNgwee(params.masterPriceZmw);

  // Build tier multipliers in basis points if seat_config sets tier prices so segment fares scale proportionally
  const tierMultipliers: Record<string, { multiplier_bps: number }> = {};
  for (const tier of params.seatConfig?.tiers ?? []) {
    if (tier.price && tier.price > 0) {
      const tierNgwee = toNgwee(tier.price);
      tierMultipliers[tier.id] = {
        multiplier_bps: Math.max(100, Math.round((tierNgwee * 10000) / masterNgwee)),
      };
    }
  }

  const routeName = `${params.origin.trim()} → ${params.destination.trim()} (${
    params.serviceMode === "direct_express" ? "Direct Express" : "Enroute"
  })`;

  const routeRows = await tx<{ id: string }[]>`
    INSERT INTO public.routes (
      operator_id, name, origin, destination, service_mode, distance_km, estimated_duration_minutes
    )
    VALUES (
      ${params.operatorId}::uuid,
      ${routeName},
      ${params.origin.trim()},
      ${params.destination.trim()},
      ${params.serviceMode},
      ${params.distanceKm ?? null},
      ${params.durationMinutes ?? null}
    )
    RETURNING id
  `;
  const routeId = routeRows[0]?.id;
  if (!routeId) throw new Error("Failed to create route");

  for (let i = 0; i < orderedStops.length; i++) {
    const s = orderedStops[i]!;
    await tx`
      INSERT INTO public.route_stops (
        route_id, terminal_id, stop_sequence, stop_name,
        arrival_offset_minutes, departure_offset_minutes,
        allow_pickup, allow_dropoff, is_origin, is_destination
      )
      VALUES (
        ${routeId}::uuid,
        ${s.terminalId ?? null}::uuid,
        ${s.stopSequence},
        ${s.stopName},
        ${s.arrivalOffsetMinutes},
        ${Math.max(s.arrivalOffsetMinutes, s.departureOffsetMinutes)},
        ${s.allowPickup},
        ${s.allowDropoff},
        ${i === 0},
        ${i === orderedStops.length - 1}
      )
    `;
  }

  const fvRows = await tx<{ id: string }[]>`
    INSERT INTO public.route_fare_versions (
      route_id, version_number, master_full_route_ngwee, tier_multipliers, created_by
    )
    VALUES (
      ${routeId}::uuid,
      1,
      ${masterNgwee},
      ${JSON.stringify(tierMultipliers)}::jsonb,
      ${params.userId}::uuid
    )
    RETURNING id
  `;
  const fareVersionId = fvRows[0]?.id;
  if (!fareVersionId) throw new Error("Failed to create fare version");

  if (params.serviceMode === "direct_express") {
    await tx`
      INSERT INTO public.route_segment_fares (
        fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee
      )
      VALUES (${fareVersionId}::uuid, 1, 2, ${masterNgwee})
    `;
  } else {
    const expectedLegCount = orderedStops.length - 1;
    const provided = params.segmentFares ?? [];
    let resolvedLegs: { from: number; to: number; ngwee: number }[] = [];

    if (provided.length > 0) {
      if (provided.length !== expectedLegCount) {
        throw new BadRequestError(
          `Provide exactly ${expectedLegCount} consecutive segment fares matching your ${orderedStops.length} route stops`,
        );
      }
      resolvedLegs = provided.map((seg) => ({
        from: seg.fromStopSequence,
        to: seg.toStopSequence,
        ngwee: toNgwee(seg.amountZmw),
      }));
    } else {
      // Auto-split master fare evenly in integer ngwee if operator only enters master price
      const baseLeg = Math.floor(masterNgwee / expectedLegCount);
      const remainder = masterNgwee - baseLeg * expectedLegCount;
      for (let seq = 1; seq <= expectedLegCount; seq++) {
        resolvedLegs.push({
          from: seq,
          to: seq + 1,
          ngwee: seq === expectedLegCount ? baseLeg + remainder : baseLeg,
        });
      }
    }

    const sumNgwee = resolvedLegs.reduce((acc, l) => acc + l.ngwee, 0);
    if (sumNgwee !== masterNgwee) {
      throw new BadRequestError(
        `Consecutive segment fares total K${(sumNgwee / 100).toFixed(2)} must equal the full-route master fare K${(masterNgwee / 100).toFixed(2)}`,
      );
    }

    for (const leg of resolvedLegs) {
      if (leg.to !== leg.from + 1) {
        throw new BadRequestError("Segment fares must be defined between consecutive stops (i -> i+1)");
      }
      await tx`
        INSERT INTO public.route_segment_fares (
          fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee
        )
        VALUES (${fareVersionId}::uuid, ${leg.from}, ${leg.to}, ${leg.ngwee})
      `;
    }
  }

  await tx`SELECT public.publish_route_fare_version(${fareVersionId}::uuid)`;

  return { routeId, fareVersionId, orderedStops };
}

export async function upsertVehicleTx(
  tx: TxClient,
  params: {
    operatorId: string;
    registrationNo: string;
    fleetName?: string | null;
    busType: string;
    seatsTotal: number;
    seatLayout: string;
    seatConfig: SeatMapConfig;
    amenities: string[];
  },
): Promise<string> {
  const regNo = params.registrationNo.trim().toUpperCase();
  const amenitiesCsv = params.amenities.join(",");
  const rows = await tx<{ id: string }[]>`
    INSERT INTO public.vehicles (
      operator_id, registration_no, fleet_name, bus_type,
      seats_total, seat_layout, seat_config, amenities
    )
    VALUES (
      ${params.operatorId}::uuid,
      ${regNo},
      ${params.fleetName ?? params.registrationNo},
      ${params.busType},
      ${params.seatsTotal},
      ${params.seatLayout},
      ${JSON.stringify(params.seatConfig)}::jsonb,
      CASE WHEN ${amenitiesCsv} = '' THEN '{}'::text[] ELSE string_to_array(${amenitiesCsv}, ',') END
    )
    ON CONFLICT (operator_id, upper(trim(registration_no))) DO UPDATE
    SET
      fleet_name = coalesce(EXCLUDED.fleet_name, vehicles.fleet_name),
      bus_type = EXCLUDED.bus_type,
      seats_total = EXCLUDED.seats_total,
      seat_layout = EXCLUDED.seat_layout,
      seat_config = EXCLUDED.seat_config,
      amenities = EXCLUDED.amenities,
      updated_at = now()
    RETURNING id
  `;
  const id = rows[0]?.id;
  if (!id) throw new Error("Failed to register vehicle");
  return id;
}

export async function listOperatorRoutes(userId: string, operatorId: string): Promise<RouteDto[]> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const rows = await tx<{
      id: string;
      operator_id: string;
      name: string;
      origin: string;
      destination: string;
      service_mode: ServiceMode;
      distance_km: string | number | null;
      estimated_duration_minutes: number | null;
      active: boolean;
      created_at: string;
      stops: RouteDto["stops"];
      active_fare_version: {
        id: string;
        version_number: number;
        master_full_route_ngwee: number;
        segments: {
          from_stop_sequence: number;
          to_stop_sequence: number;
          amount_ngwee: number;
        }[];
      } | null;
    }[]>`
      SELECT
        r.id, r.operator_id, r.name, r.origin, r.destination, r.service_mode,
        r.distance_km, r.estimated_duration_minutes, r.active, r.created_at,
        coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', rs.id,
                'stop_sequence', rs.stop_sequence,
                'stop_name', rs.stop_name,
                'arrival_offset_minutes', rs.arrival_offset_minutes,
                'departure_offset_minutes', rs.departure_offset_minutes,
                'allow_pickup', rs.allow_pickup,
                'allow_dropoff', rs.allow_dropoff,
                'is_origin', rs.is_origin,
                'is_destination', rs.is_destination
              )
              ORDER BY rs.stop_sequence ASC
            )
            FROM public.route_stops rs
            WHERE rs.route_id = r.id
          ),
          '[]'::jsonb
        ) AS stops,
        (
          SELECT jsonb_build_object(
            'id', fv.id,
            'version_number', fv.version_number,
            'master_full_route_ngwee', fv.master_full_route_ngwee,
            'segments', coalesce(
              (
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'from_stop_sequence', sf.from_stop_sequence,
                    'to_stop_sequence', sf.to_stop_sequence,
                    'amount_ngwee', sf.amount_ngwee
                  )
                  ORDER BY sf.from_stop_sequence ASC
                )
                FROM public.route_segment_fares sf
                WHERE sf.fare_version_id = fv.id
              ),
              '[]'::jsonb
            )
          )
          FROM public.route_fare_versions fv
          WHERE fv.route_id = r.id AND fv.status = 'published'
          ORDER BY fv.effective_from DESC, fv.version_number DESC
          LIMIT 1
        ) AS active_fare_version
      FROM public.routes r
      WHERE r.operator_id = ${operatorId}::uuid
      ORDER BY r.created_at DESC
    `;

    return rows.map((r) => ({
      id: r.id,
      operator_id: r.operator_id,
      name: r.name,
      origin: r.origin,
      destination: r.destination,
      service_mode: r.service_mode,
      distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
      estimated_duration_minutes: r.estimated_duration_minutes,
      active: r.active,
      created_at: r.created_at,
      stops: r.stops ?? [],
      active_fare_version: r.active_fare_version
        ? {
            id: r.active_fare_version.id,
            version_number: r.active_fare_version.version_number,
            master_full_route_ngwee: Number(r.active_fare_version.master_full_route_ngwee),
            master_full_route_zmw:
              Math.round(Number(r.active_fare_version.master_full_route_ngwee)) / 100,
            segments: (r.active_fare_version.segments ?? []).map((s) => ({
              ...s,
              amount_ngwee: Number(s.amount_ngwee),
              amount_zmw: Math.round(Number(s.amount_ngwee)) / 100,
            })),
          }
        : null,
    }));
  });
}

export async function listOperatorVehicles(userId: string, operatorId: string): Promise<VehicleDto[]> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    return tx<VehicleDto[]>`
      SELECT
        id, operator_id, registration_no, fleet_name, bus_type,
        seats_total, seat_layout, seat_config, amenities, active, created_at
      FROM public.vehicles
      WHERE operator_id = ${operatorId}::uuid
      ORDER BY created_at DESC
    `;
  });
}

export async function createOperatorRoute(
  userId: string,
  operatorId: string,
  input: {
    origin: string;
    destination: string;
    serviceMode: ServiceMode;
    distanceKm?: number | null | undefined;
    estimatedDurationMinutes?: number | null | undefined;
    stops: RouteStopInput[];
    masterPriceZmw: number;
    segmentFares?: SegmentFareInput[] | undefined;
  },
): Promise<{ routeId: string; fareVersionId: string }> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const res = await provisionRouteAndPublishedFareTx(tx, {
      operatorId,
      userId,
      origin: input.origin,
      destination: input.destination,
      serviceMode: input.serviceMode,
      distanceKm: input.distanceKm ?? null,
      durationMinutes: input.estimatedDurationMinutes ?? null,
      stops: input.stops,
      masterPriceZmw: input.masterPriceZmw,
      segmentFares: input.segmentFares,
    });
    return { routeId: res.routeId, fareVersionId: res.fareVersionId };
  });
}

export async function publishNewRouteFareVersion(
  userId: string,
  operatorId: string,
  routeId: string,
  input: {
    masterPriceZmw: number;
    segmentFares: SegmentFareInput[];
    effectiveFrom?: string | undefined;
  },
): Promise<{ fareVersionId: string; versionNumber: number }> {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const routes = await tx<{
      id: string;
      operator_id: string;
      service_mode: ServiceMode;
    }[]>`
      SELECT id, operator_id, service_mode FROM public.routes WHERE id = ${routeId}::uuid LIMIT 1
    `;
    const route = routes[0];
    if (!route) throw new NotFoundError("Route not found");
    if (route.operator_id !== operatorId) throw new ForbiddenError("Operator mismatch");

    const verRows = await tx<{ next_ver: number }[]>`
      SELECT coalesce(max(version_number), 0)::int + 1 AS next_ver
      FROM public.route_fare_versions
      WHERE route_id = ${routeId}::uuid
    `;
    const nextVer = verRows[0]?.next_ver ?? 1;
    const masterNgwee = toNgwee(input.masterPriceZmw);

    const fvRows = await tx<{ id: string }[]>`
      INSERT INTO public.route_fare_versions (
        route_id, version_number, master_full_route_ngwee, effective_from, created_by
      )
      VALUES (
        ${routeId}::uuid,
        ${nextVer},
        ${masterNgwee},
        ${input.effectiveFrom ? input.effectiveFrom : new Date().toISOString()}::timestamptz,
        ${userId}::uuid
      )
      RETURNING id
    `;
    const fvId = fvRows[0]?.id;
    if (!fvId) throw new Error("Failed to create fare version");

    for (const seg of input.segmentFares) {
      await tx`
        INSERT INTO public.route_segment_fares (
          fare_version_id, from_stop_sequence, to_stop_sequence, amount_ngwee
        )
        VALUES (${fvId}::uuid, ${seg.fromStopSequence}, ${seg.toStopSequence}, ${toNgwee(seg.amountZmw)})
      `;
    }

    await tx`SELECT public.publish_route_fare_version(${fvId}::uuid)`;
    return { fareVersionId: fvId, versionNumber: nextVer };
  });
}
