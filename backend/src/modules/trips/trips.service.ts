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
  operators: { name: string; phone: string } | null;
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

export async function searchTrips(
  ctx: DbAuthContext,
  params: { from: string; to: string; date: string },
): Promise<SearchTripResult[]> {
  const cacheKey = `trips:search:${params.from.trim().toLowerCase()}:${params.to.trim().toLowerCase()}:${params.date}`;
  const cached = await cacheGetJson<SearchTripResult[]>(cacheKey);
  if (cached) return cached;

  const dateArg = params.date ? params.date : null;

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
      })[]
    >`
      SELECT id, operator_name, origin, destination, depart_at, eta_at,
             price, bus_name, bus_type, seat_layout, seat_config, amenities,
             driver_name, conductor_name, distance_km, is_permanent,
             service_mode, matched_pickup_seq, matched_dropoff_seq,
             matched_pickup_name, matched_dropoff_name, segment_price, stops_count,
             rating_avg, rating_count, on_time_pct,
             seats_left, seats_total, pickups, dropoffs
      FROM public.search_trips(${params.from}, ${params.to}, ${dateArg}::date)
    `;

    return rows.map((r) => ({
      ...r,
      price: Number(r.price),
      segment_price: Number(r.segment_price),
      rating_avg: r.rating_avg !== null ? Number(r.rating_avg) : null,
      distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
    }));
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
      SELECT
        t.id, t.operator_id, t.route_id, t.vehicle_id, t.fare_version_id,
        t.service_mode, t.current_stop_sequence,
        t.origin, t.destination, t.depart_at, t.eta_at,
        t.price, t.seats_total, t.bus_name, t.bus_type, t.seat_layout, t.seat_config,
        t.amenities,
        nullif(trim(dp.full_name), '') AS driver_name,
        nullif(trim(cp.full_name), '') AS conductor_name,
        t.distance_km,
        (t.schedule_template_id IS NOT NULL) AS is_permanent,
        t.status, t.live_status, t.delay_minutes,
        jsonb_build_object('name', o.name, 'phone', o.phone) AS operators
      FROM public.trips t
      JOIN public.operators o ON o.id = t.operator_id
      LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
      LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
      WHERE t.id = ${tripId}
      LIMIT 1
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

    const seatCfgJson = JSON.stringify(trip.seat_config ?? { leftCols: 2, rightCols: 2, tiers: [] });

    const [baseRows, leftRows, takenRows] = await Promise.all([
      tx<{ ngwee: string }[]>`
        SELECT public.calculate_segment_fare_ngwee(
          ${trip.fare_version_id}::uuid,
          ${pSeq}::int,
          ${dSeq}::int,
          NULL::int,
          ${seatCfgJson}::jsonb,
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

    const tiers = trip.seat_config?.tiers ?? [];
    const colsPerRow =
      Math.max(1, trip.seat_config?.leftCols ?? 2) +
      Math.max(1, trip.seat_config?.rightCols ?? 2);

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
          ${seatCfgJson}::jsonb,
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
