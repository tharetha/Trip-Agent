import { cacheDel, cacheDelByPrefix, cacheGetJson, cacheSetJson } from "../../cache/redis.js";
import { withDbContext, type DbAuthContext } from "../../db/client.js";
import { BadRequestError, NotFoundError } from "../../middleware/error-handler.js";

export interface SeatTierConfig {
  id: string;
  name: string;
  price: number | null;
  rows: string[];
}

export interface SeatMapConfig {
  leftCols: number;
  rightCols: number;
  tiers: SeatTierConfig[];
}

export type ServiceMode = "enroute_segmented" | "direct_express";

export interface SearchTripResult {
  id: string;
  operator_name: string;
  operator_logo_url?: string | null;
  operator_approved?: boolean;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  price: number;
  bus_name: string | null;
  bus_type: string;
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  driver_name: string | null;
  conductor_name: string | null;
  distance_km: number | null;
  is_permanent: boolean;
  service_mode: ServiceMode;
  matched_pickup_seq: number;
  matched_dropoff_seq: number;
  matched_pickup_name: string;
  matched_dropoff_name: string;
  segment_price: number;
  stops_count: number;
  rating_avg: number | null;
  rating_count: number;
  on_time_pct: number | null;
  seats_left: number;
  seats_total: number;
  pickups: string[];
  dropoffs: string[];
}

export interface TripStopDto {
  id: string;
  trip_id: string;
  kind: "pickup" | "dropoff";
  name: string;
  stop_time: string | null;
  stop_sequence: number | null;
  allow_pickup: boolean;
  allow_dropoff: boolean;
  scheduled_arrival_at: string | null;
  scheduled_departure_at: string | null;
  actual_arrival_at: string | null;
  actual_departure_at: string | null;
  stop_status: string;
}

export interface TripDetailDto {
  id: string;
  operator_id: string;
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
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  driver_name: string | null;
  conductor_name: string | null;
  distance_km: number | null;
  is_permanent: boolean;
  status: string;
  live_status: string;
  delay_minutes: number;
  operators: { name: string; phone: string; logo_data_url?: string | null; approved?: boolean } | null;
}

export interface SegmentQuoteDto {
  tripId: string;
  serviceMode: ServiceMode;
  pickupSeq: number;
  dropoffSeq: number;
  pickupStopName: string;
  dropoffStopName: string;
  basePriceZmw: number;
  baseAmountNgwee: number;
  seatsLeft: number;
  takenSeats: number[];
  tierPrices: Record<string, { priceZmw: number; amountNgwee: number }>;
}

const TRIP_CACHE_TTL_SEC = 15;

export async function invalidateTripCaches(tripId?: string): Promise<void> {
  await Promise.all([
    cacheDelByPrefix("trips:search:"),
    tripId ? cacheDelByPrefix(`trips:detail:${tripId}`) : cacheDelByPrefix("trips:detail:"),
  ]);
}

export interface SearchTripsPageResult {
  trips: SearchTripResult[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export async function searchTrips(
  ctx: DbAuthContext,
  params: { from: string; to: string; date: string; page?: number; limit?: number; operatorId?: string },
): Promise<SearchTripsPageResult> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 10));
  const offset = (page - 1) * limit;
  const opKey = params.operatorId ?? "all";
  const cacheKey = `trips:search:${opKey}:${params.from.trim().toLowerCase()}:${params.to.trim().toLowerCase()}:${params.date}:p${page}:l${limit}`;
  const cached = await cacheGetJson<SearchTripsPageResult>(cacheKey);
  if (cached) return cached;

  const dateArg = params.date ? params.date : null;
  const opId = params.operatorId ?? null;

  const result = await withDbContext(ctx, async (tx) => {
    // Materialize permanent weekly routes on-demand for the requested future date
    if (dateArg) {
      await tx`SELECT public.ensure_recurring_trips_for_date(${dateArg}::date)`;
    }

    const rows = await tx<
      (Omit<SearchTripResult, "price" | "segment_price" | "rating_avg" | "distance_km"> & {
        price: string | number;
        segment_price: string | number;
        rating_avg: string | number | null;
        distance_km: string | number | null;
        _total_count: number;
      })[]
    >`
      SELECT s.id, s.operator_name, s.operator_logo_url, s.operator_approved,
             s.origin, s.destination, s.depart_at, s.eta_at,
             s.price, s.bus_name, s.bus_type, s.seat_layout, s.seat_config, s.amenities,
             s.driver_name, s.conductor_name, s.distance_km, s.is_permanent,
             s.service_mode, s.matched_pickup_seq, s.matched_dropoff_seq,
             s.matched_pickup_name, s.matched_dropoff_name, s.segment_price, s.stops_count,
             s.rating_avg, s.rating_count, s.on_time_pct,
             s.seats_left, s.seats_total, s.pickups, s.dropoffs,
             COUNT(*) OVER()::int AS _total_count
      FROM public.search_trips(${params.from}, ${params.to}, ${dateArg}::date) s
      JOIN public.trips t ON t.id = s.id
      WHERE (${opId}::uuid IS NULL OR t.operator_id = ${opId}::uuid)
      ORDER BY s.depart_at ASC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const total = rows[0]?._total_count ?? 0;
    const trips = rows.map(({ _total_count: _ignored, ...r }) => ({
      ...r,
      price: Number(r.price),
      segment_price: Number(r.segment_price),
      rating_avg: r.rating_avg !== null ? Number(r.rating_avg) : null,
      distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
    }));

    return {
      trips,
      total,
      page,
      limit,
      hasMore: offset + trips.length < total,
    };
  });

  await cacheSetJson(cacheKey, result, TRIP_CACHE_TTL_SEC);
  return result;
}

export async function getTripDetails(
  ctx: DbAuthContext,
  tripId: string,
  segment?: { pickupSeq?: number; dropoffSeq?: number },
): Promise<{
  trip: TripDetailDto | null;
  stops: TripStopDto[];
  left: number;
  taken: number[];
}> {
  const segKey =
    segment?.pickupSeq && segment?.dropoffSeq
      ? `:${segment.pickupSeq}-${segment.dropoffSeq}`
      : "";
  const cacheKey = `trips:detail:${tripId}${segKey}`;
  if (ctx.role === "anon") {
    const cached = await cacheGetJson<{
      trip: TripDetailDto | null;
      stops: TripStopDto[];
      left: number;
      taken: number[];
    }>(cacheKey);
    if (cached) return cached;
  }

  const pSeq = segment?.pickupSeq ?? null;
  const dSeq = segment?.dropoffSeq ?? null;

  const result = await withDbContext(ctx, async (tx) => {
    const tripRows = await tx<
      (Omit<TripDetailDto, "price" | "distance_km"> & {
        price: string | number;
        distance_km: string | number | null;
      })[]
    >`
      SELECT * FROM public.get_public_trip_detail(${tripId}::uuid)
    `;

    const tripRow = tripRows[0];
    if (!tripRow) {
      return { trip: null, stops: [], left: 0, taken: [] };
    }

    const [stops, leftRows, takenRows] = await Promise.all([
      tx<TripStopDto[]>`
        SELECT
          id, trip_id, kind, name, stop_time,
          stop_sequence, allow_pickup, allow_dropoff,
          scheduled_arrival_at, scheduled_departure_at,
          actual_arrival_at, actual_departure_at, stop_status
        FROM public.trip_stops
        WHERE trip_id = ${tripId}
        ORDER BY coalesce(stop_sequence, 999) ASC, stop_time ASC NULLS LAST
      `,
      tx<{ seats_left: number | null }[]>`
        SELECT public.seats_left(${tripId}::uuid, ${pSeq}::int, ${dSeq}::int) AS seats_left
      `,
      tx<{ taken_seats: number[] | null }[]>`
        SELECT public.taken_seats(${tripId}::uuid, ${pSeq}::int, ${dSeq}::int) AS taken_seats
      `,
    ]);

    return {
      trip: {
        ...tripRow,
        price: Number(tripRow.price),
        distance_km: tripRow.distance_km !== null ? Number(tripRow.distance_km) : null,
      },
      stops,
      left: leftRows[0]?.seats_left ?? 0,
      taken: takenRows[0]?.taken_seats ?? [],
    };
  });

  if (ctx.role === "anon" && result.trip) {
    await cacheSetJson(cacheKey, result, TRIP_CACHE_TTL_SEC);
  }
  return result;
}

export async function getSegmentQuote(
  ctx: DbAuthContext,
  tripId: string,
  pickupSeq?: number,
  dropoffSeq?: number,
): Promise<SegmentQuoteDto> {
  return withDbContext(ctx, async (tx) => {
    const tripRows = await tx<{
      id: string;
      service_mode: ServiceMode;
      price: string | number;
      fare_version_id: string | null;
      seats_total: number;
      seat_config: SeatMapConfig;
      origin: string;
      destination: string;
    }[]>`
      SELECT id, service_mode, price, fare_version_id, seats_total, seat_config, origin, destination
      FROM public.trips
      WHERE id = ${tripId}::uuid
      LIMIT 1
    `;
    const trip = tripRows[0];
    if (!trip) throw new NotFoundError("Trip not found");

    const stops = await tx<{
      stop_sequence: number;
      name: string;
      allow_pickup: boolean;
      allow_dropoff: boolean;
    }[]>`
      SELECT coalesce(stop_sequence, 1) AS stop_sequence, name, allow_pickup, allow_dropoff
      FROM public.trip_stops
      WHERE trip_id = ${tripId}::uuid
      ORDER BY coalesce(stop_sequence, 1) ASC
    `;

    const minSeq = stops[0]?.stop_sequence ?? 1;
    const maxSeq = stops[stops.length - 1]?.stop_sequence ?? 2;
    const pSeq = pickupSeq ?? minSeq;
    const dSeq = dropoffSeq ?? maxSeq;

    if (dSeq <= pSeq) {
      throw new BadRequestError("Drop-off stop must follow pick-up stop");
    }
    if (trip.service_mode === "direct_express" && (pSeq !== minSeq || dSeq !== maxSeq)) {
      throw new BadRequestError("Direct express routes only allow full-route bookings");
    }

    const pStop = stops.find((s) => s.stop_sequence === pSeq);
    const dStop = stops.find((s) => s.stop_sequence === dSeq);
    if (stops.length > 0 && (!pStop || !pStop.allow_pickup)) {
      throw new BadRequestError("Selected stop does not allow passenger boarding");
    }
    if (stops.length > 0 && (!dStop || !dStop.allow_dropoff)) {
      throw new BadRequestError("Selected stop does not allow passenger drop-off");
    }

    let parsedCfg: SeatMapConfig = { leftCols: 2, rightCols: 2, tiers: [] };
    let curCfg: unknown = trip.seat_config;
    for (let i = 0; i < 3 && typeof curCfg === "string"; i++) {
      try {
        curCfg = JSON.parse(curCfg);
      } catch {
        curCfg = null;
      }
    }
    if (curCfg && typeof curCfg === "object" && !Array.isArray(curCfg)) {
      const c = curCfg as Partial<SeatMapConfig>;
      parsedCfg = {
        leftCols: Math.max(1, c.leftCols ?? 2),
        rightCols: Math.max(1, c.rightCols ?? 2),
        tiers: Array.isArray(c.tiers) ? c.tiers : [],
      };
    }
    const seatCfgJson = JSON.stringify(parsedCfg);

    const [baseRows, leftRows, takenRows] = await Promise.all([
      tx<{ ngwee: string }[]>`
        SELECT public.calculate_segment_fare_ngwee(
          ${trip.fare_version_id}::uuid,
          ${pSeq}::int,
          ${dSeq}::int,
          NULL::int,
          ${seatCfgJson}::text::jsonb,
          ${Number(trip.price)}::numeric
        ) AS ngwee
      `,
      tx<{ left_cnt: number }[]>`
        SELECT public.seats_left(${tripId}::uuid, ${pSeq}::int, ${dSeq}::int) AS left_cnt
      `,
      tx<{ taken: number[] }[]>`
        SELECT public.taken_seats(${tripId}::uuid, ${pSeq}::int, ${dSeq}::int) AS taken
      `,
    ]);

    const baseAmountNgwee = Number(baseRows[0]?.ngwee ?? Math.round(Number(trip.price) * 100));
    const tierPrices: Record<string, { priceZmw: number; amountNgwee: number }> = {};

    const tiers = parsedCfg.tiers ?? [];
    const colsPerRow = parsedCfg.leftCols + parsedCfg.rightCols;

    for (const tier of tiers) {
      const firstRow = tier.rows?.[0];
      if (!firstRow) continue;
      const rowCode = firstRow.toUpperCase();
      let rowIdx = 0;
      if (rowCode.length === 1) {
        rowIdx = rowCode.charCodeAt(0) - 65;
      } else if (rowCode.length === 2) {
        rowIdx = (rowCode.charCodeAt(0) - 65 + 1) * 26 + (rowCode.charCodeAt(1) - 65);
      }
      const sampleSeatNo = rowIdx * colsPerRow + 1;
      if (sampleSeatNo < 1 || sampleSeatNo > trip.seats_total) continue;

      const tRows = await tx<{ ngwee: string }[]>`
        SELECT public.calculate_segment_fare_ngwee(
          ${trip.fare_version_id}::uuid,
          ${pSeq}::int,
          ${dSeq}::int,
          ${sampleSeatNo}::int,
          ${seatCfgJson}::text::jsonb,
          ${Number(trip.price)}::numeric
        ) AS ngwee
      `;
      const tierNgwee = Number(tRows[0]?.ngwee ?? baseAmountNgwee);
      tierPrices[tier.id] = {
        amountNgwee: tierNgwee,
        priceZmw: Math.round(tierNgwee) / 100,
      };
    }

    return {
      tripId,
      serviceMode: trip.service_mode,
      pickupSeq: pSeq,
      dropoffSeq: dSeq,
      pickupStopName: pStop?.name ?? trip.origin,
      dropoffStopName: dStop?.name ?? trip.destination,
      basePriceZmw: Math.round(baseAmountNgwee) / 100,
      baseAmountNgwee,
      seatsLeft: leftRows[0]?.left_cnt ?? 0,
      takenSeats: takenRows[0]?.taken ?? [],
      tierPrices,
    };
  });
}
