import { ApiError, apiFetch } from "../lib/api-client";
import {
  getOfflineOutbox,
  removeSyncedOutbox,
  saveOfflineManifest,
  verifyTokenAgainstOfflineManifest,
  type OfflineTripManifest,
} from "../lib/offline-store";

export interface VerifyTripOption {
  id: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  live_status: string;
  fms_status?: string;
  seats_total: number;
  service_mode?: "enroute_segmented" | "direct_express";
  current_stop_sequence?: number;
}

export interface RouteManifestStop {
  id: string;
  stop_sequence: number;
  name: string;
  allow_pickup: boolean;
  allow_dropoff: boolean;
  scheduled_arrival_at: string | null;
  scheduled_departure_at: string | null;
  actual_arrival_at: string | null;
  actual_departure_at: string | null;
  stop_status: string;
}

export interface RouteManifestPassenger {
  ticket_id: string;
  booking_id: string;
  ticket_code: string;
  seat_no: number;
  seat_code: string;
  passenger_name: string;
  passenger_phone: string | null;
  payment_method: string;
  payment_status: string;
  pickup_stop_sequence: number;
  dropoff_stop_sequence: number;
  pickup_stop_name: string;
  dropoff_stop_name: string;
  boarding_status: string;
  boarded_at: string | null;
  disembarked_at: string | null;
  manifest_bucket: string;
}

export interface LiveRouteManifest {
  trip: {
    id: string;
    origin: string;
    destination: string;
    service_mode: "enroute_segmented" | "direct_express";
    current_stop_sequence: number;
  };
  stops: RouteManifestStop[];
  passengers: RouteManifestPassenger[];
}

export const verifyService = {
  async getAssignedTrips(): Promise<VerifyTripOption[]> {
    const data = await apiFetch<{ trips: VerifyTripOption[] }>("/verify/trips");
    return data.trips;
  },

  async downloadOfflineManifest(tripId: string): Promise<OfflineTripManifest> {
    const manifest = await apiFetch<OfflineTripManifest>(
      `/verify/trips/${encodeURIComponent(tripId)}/manifest`,
    );
    await saveOfflineManifest(manifest);
    return manifest;
  },

  async getLiveManifest(tripId: string, stopSequence?: number): Promise<LiveRouteManifest> {
    const qs = stopSequence ? `?stopSequence=${stopSequence}` : "";
    return apiFetch<LiveRouteManifest>(
      `/verify/trips/${encodeURIComponent(tripId)}/manifest-live${qs}`,
    );
  },

  async advanceTripStop(
    tripId: string,
    stopSequence: number,
    event: "arrive" | "boarding" | "depart" | "skip",
  ): Promise<{ ok: boolean; overstayFlagged?: number }> {
    return apiFetch<{ ok: boolean; overstayFlagged?: number }>(
      `/verify/trips/${encodeURIComponent(tripId)}/stops/${stopSequence}/advance`,
      {
        method: "POST",
        body: JSON.stringify({ event }),
      },
    );
  },

  async verifyTicket(input: {
    token: string;
    tripId: string;
    board: boolean;
    action?: "inspect" | "board" | "disembark";
    stopSequence?: number;
  }): Promise<unknown> {
    try {
      return await apiFetch<unknown>("/verify/ticket", {
        method: "POST",
        body: JSON.stringify(input),
      });
    } catch (err) {
      // Only fall back to offline verification on network failures, never on server 4xx rejections
      if (err instanceof ApiError) throw err;
      const offlineResult = await verifyTokenAgainstOfflineManifest(
        input.tripId,
        input.token,
        input.board,
        input.action,
        input.stopSequence,
      );
      if (offlineResult) return offlineResult;
      throw err;
    }
  },

  async syncOfflineOutbox(): Promise<{ synced: number; remaining: number }> {
    const outbox = await getOfflineOutbox();
    if (outbox.length === 0) return { synced: 0, remaining: 0 };

    const data = await apiFetch<{
      results: { tokenHash: string; tripId: string; action?: string; outcome: { result?: string } }[];
    }>("/verify/sync", {
      method: "POST",
      body: JSON.stringify({
        scans: outbox.map((x) => ({
          token: x.token,
          tripId: x.tripId,
          action: x.action ?? "board",
          ...(x.stopSequence ? { stopSequence: x.stopSequence } : {}),
          scannedAt: x.scannedAt,
        })),
      }),
    });

    const syncedKeys = data.results
      .filter((r) => r.outcome.result !== "error")
      .map((r) => ({ tokenHash: r.tokenHash, action: r.action ?? "board" }));
    await removeSyncedOutbox(syncedKeys);
    const remaining = (await getOfflineOutbox()).length;
    return { synced: syncedKeys.length, remaining };
  },
};
