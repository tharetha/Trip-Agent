import { ApiError, apiFetch } from "../lib/api-client";
import {
  getOfflineFmsOutbox,
  queueOfflineFmsTransition,
  removeSyncedFmsOutbox,
} from "../lib/offline-store";

export interface DriverTrip {
  id: string;
  operator_id: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  vehicle_id?: string | null;
  bus_name: string | null;
  bus_type: string;
  seats_total: number;
  status: string;
  live_status: string;
  fms_status?: "UNASSIGNED" | "ASSIGNED" | "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED" | "CANCELLED";
  station_arrived_at?: string | null;
  start_odometer_km?: number | null;
  end_odometer_km?: number | null;
  vehicle_odometer_km?: number | null;
  distance_km?: number | null;
  odometer_variance_flagged?: boolean;
  origin_dispatcher_id?: string | null;
  destination_dispatcher_id?: string | null;
  halfway_handed_over_at?: string | null;
  service_mode?: "enroute_segmented" | "direct_express";
  current_stop_sequence?: number;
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
  trip_stops?: {
    stop_sequence: number;
    name: string;
    stop_status: string;
    actual_arrival_at: string | null;
    actual_departure_at: string | null;
  }[];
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

  async transitionFmsState(input: {
    tripId: string;
    targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED";
    startOdometerKm?: number;
    endOdometerKm?: number;
    tapLatitude?: number | null;
    tapLongitude?: number | null;
  }): Promise<{ ok: true; queuedOffline?: boolean; varianceFlagged?: boolean }> {
    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${input.tripId}:${input.targetState}:${Date.now()}`;
    const deviceTimestamp = new Date().toISOString();

    try {
      return await apiFetch<{ ok: true; varianceFlagged?: boolean }>(
        `/mobile/driver/trips/${encodeURIComponent(input.tripId)}/fms-transition`,
        {
          method: "POST",
          body: JSON.stringify({
            targetState: input.targetState,
            idempotencyKey,
            deviceTimestamp,
            ...(input.startOdometerKm !== undefined ? { startOdometerKm: input.startOdometerKm } : {}),
            ...(input.endOdometerKm !== undefined ? { endOdometerKm: input.endOdometerKm } : {}),
            ...(input.tapLatitude !== undefined ? { tapLatitude: input.tapLatitude } : {}),
            ...(input.tapLongitude !== undefined ? { tapLongitude: input.tapLongitude } : {}),
          }),
        },
      );
    } catch (err) {
      if (err instanceof ApiError) throw err;
      await queueOfflineFmsTransition({
        idempotencyKey,
        tripId: input.tripId,
        targetState: input.targetState,
        deviceTimestamp,
        ...(input.startOdometerKm !== undefined ? { startOdometerKm: input.startOdometerKm } : {}),
        ...(input.endOdometerKm !== undefined ? { endOdometerKm: input.endOdometerKm } : {}),
        ...(input.tapLatitude !== undefined ? { tapLatitude: input.tapLatitude } : {}),
        ...(input.tapLongitude !== undefined ? { tapLongitude: input.tapLongitude } : {}),
      });
      return { ok: true, queuedOffline: true };
    }
  },

  async syncFmsOutbox(): Promise<{ synced: number; remaining: number }> {
    const items = await getOfflineFmsOutbox();
    if (items.length === 0) return { synced: 0, remaining: 0 };
    const res = await apiFetch<{ syncedKeys: string[] }>("/mobile/driver/fms-sync", {
      method: "POST",
      body: JSON.stringify({ transitions: items }),
    });
    await removeSyncedFmsOutbox(res.syncedKeys);
    const remaining = (await getOfflineFmsOutbox()).length;
    return { synced: res.syncedKeys.length, remaining };
  },

  reportEmergencyBreakdown(
    tripId: string,
    input: {
      issueCategory: string;
      description: string;
      odometerKm?: number;
      tapLatitude?: number | null;
      tapLongitude?: number | null;
    },
  ): Promise<{ ok: true; recordId: string }> {
    return apiFetch(`/mobile/driver/trips/${encodeURIComponent(tripId)}/breakdown`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  sendEmergencyMessage(
    tripId: string,
    input: {
      message: string;
      tapLatitude?: number | null;
      tapLongitude?: number | null;
    },
  ): Promise<{ ok: true; messageId: string | null }> {
    return apiFetch(`/mobile/driver/trips/${encodeURIComponent(tripId)}/emergency`, {
      method: "POST",
      body: JSON.stringify(input),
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
