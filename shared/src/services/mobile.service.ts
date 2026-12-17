import { apiFetch } from "../lib/api-client";

export interface DriverTrip {
  id: string;
  operator_id: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  bus_name: string | null;
  bus_type: string;
  seats_total: number;
  status: string;
  live_status: string;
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
}

export const mobileService = {
  async getDriverTrips(): Promise<DriverTrip[]> {
    const data = await apiFetch<{ trips: DriverTrip[] }>("/mobile/driver/trips");
    return data.trips;
  },

  setTripState(tripId: string, action: "start" | "end"): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/mobile/driver/trips/${encodeURIComponent(tripId)}/state`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
  },

  pushTelemetry(
    tripId: string,
    coords: {
      latitude: number;
      longitude: number;
      heading?: number | null;
      speedKmh?: number | null;
      altitudeM?: number | null;
    },
  ): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/mobile/driver/trips/${encodeURIComponent(tripId)}/telemetry`, {
      method: "POST",
      body: JSON.stringify(coords),
    });
  },
};
