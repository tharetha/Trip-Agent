import { apiFetch } from "../lib/api-client";
import type { SeatMapConfig } from "../lib/bus";

export type ServiceMode = "enroute_segmented" | "direct_express";

export interface SearchTrip {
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
  service_mode?: ServiceMode;
  matched_pickup_seq?: number;
  matched_dropoff_seq?: number;
  matched_pickup_name?: string;
  matched_dropoff_name?: string;
  segment_price?: number;
  stops_count?: number;
  rating_avg: number | null;
  rating_count: number;
  on_time_pct: number | null;
  seats_left: number;
  seats_total: number;
  pickups: string[];
  dropoffs: string[];
}

export interface TripStop {
  id: string;
  trip_id: string;
  kind: "pickup" | "dropoff";
  name: string;
  stop_time: string | null;
  stop_sequence?: number | null;
  allow_pickup?: boolean;
  allow_dropoff?: boolean;
  scheduled_arrival_at?: string | null;
  scheduled_departure_at?: string | null;
  actual_arrival_at?: string | null;
  actual_departure_at?: string | null;
  stop_status?: string;
}

export interface TripDetails {
  trip: {
    id: string;
    operator_id: string;
    route_id?: string | null;
    vehicle_id?: string | null;
    fare_version_id?: string | null;
    service_mode?: ServiceMode;
    current_stop_sequence?: number;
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
    operators: {
      name: string;
      phone: string;
      logo_data_url?: string | null;
      approved?: boolean;
    } | null;
  } | null;
  stops: TripStop[];
  left: number;
  taken: number[];
}

export interface SegmentQuote {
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

export interface SearchTripsPage {
  trips: SearchTrip[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export const tripsService = {
  async search(params: { from: string; to: string; date: string; page?: number; limit?: number }): Promise<SearchTrip[]> {
    const res = await this.searchPaged(params);
    return res.trips;
  },

  async searchPaged(params: {
    from: string;
    to: string;
    date: string;
    page?: number;
    limit?: number;
    operatorId?: string;
  }): Promise<SearchTripsPage> {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.date) qs.set("date", params.date);
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.operatorId) qs.set("operatorId", params.operatorId);
    return apiFetch<SearchTripsPage>(`/trips/search?${qs.toString()}`, {
      auth: false,
    });
  },

  async getDetails(id: string, pickupSeq?: number, dropoffSeq?: number): Promise<TripDetails> {
    const qs = new URLSearchParams();
    if (pickupSeq) qs.set("pickupSeq", String(pickupSeq));
    if (dropoffSeq) qs.set("dropoffSeq", String(dropoffSeq));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<TripDetails>(`/trips/${encodeURIComponent(id)}${suffix}`, { auth: false });
  },

  async getQuote(id: string, pickupSeq?: number, dropoffSeq?: number): Promise<SegmentQuote> {
    const qs = new URLSearchParams();
    if (pickupSeq) qs.set("pickupSeq", String(pickupSeq));
    if (dropoffSeq) qs.set("dropoffSeq", String(dropoffSeq));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await apiFetch<{ quote: SegmentQuote }>(
      `/trips/${encodeURIComponent(id)}/quote${suffix}`,
      { auth: false },
    );
    return data.quote;
  },
};
