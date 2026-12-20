/**
 * Offline PWA IndexedDB store for:
 * 1) Traveller My Trips & issued digital QR tickets
 * 2) Conductor/Driver signed trip manifests (SHA-256 token hashes, zero raw tokens)
 * 3) Offline boarding & disembarkation scan outbox for automatic sync when connectivity returns
 */

export interface OfflineManifestStop {
  stop_sequence: number;
  name: string;
  allow_pickup: boolean;
  allow_dropoff: boolean;
  stop_status: string;
}

export interface OfflineManifestEntry {
  tokenHash: string;
  passengerName: string;
  passengerPhone: string | null;
  seatNo: number;
  seatCode: string;
  ticketCode: string;
  paymentMethod: string;
  paymentStatus: string;
  bookingStatus: string;
  pickupStopSequence?: number;
  dropoffStopSequence?: number;
  pickupStopName?: string;
  destination: string;
  boardingStatus?: string;
  usedAt: string | null;
  boardedAt?: string | null;
  disembarkedAt?: string | null;
}

export interface OfflineTripManifest {
  trip: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    status: string;
    service_mode?: "enroute_segmented" | "direct_express";
    current_stop_sequence?: number;
  };
  stops?: OfflineManifestStop[];
  entries: OfflineManifestEntry[];
  generatedAt: string;
  signatureBase64: string;
  publicKeyPem: string;
}

export interface OutboxBoardingScan {
  id: string;
  tripId: string;
  token: string;
  tokenHash: string;
  action: "board" | "disembark";
  stopSequence?: number;
  scannedAt: string;
}

const DB_NAME = "tripagent-offline";
const DB_VERSION = 1;
const STORE_KV = "kv";

const memoryFallback = new Map<string, unknown>();

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openIdb();
  if (!db) return (memoryFallback.get(key) as T | undefined) ?? null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, "readonly");
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve((memoryFallback.get(key) as T | undefined) ?? null);
    } catch {
      resolve((memoryFallback.get(key) as T | undefined) ?? null);
    }
  });
}

async function kvSet(key: string, value: unknown): Promise<void> {
  memoryFallback.set(key, value);
  const db = await openIdb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, "readwrite");
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function sha256HexBrowser(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function saveOfflineMyTrips(userId: string, bookings: unknown[]): Promise<void> {
  await kvSet(`my-trips:${userId}`, { savedAt: new Date().toISOString(), bookings });
}

export async function getOfflineMyTrips<T>(userId: string): Promise<T[] | null> {
  const rec = await kvGet<{ bookings: T[] }>(`my-trips:${userId}`);
  return rec?.bookings ?? null;
}

export async function saveOfflineTicket(userId: string, code: string, ticket: unknown): Promise<void> {
  await kvSet(`ticket:${userId}:${code.toUpperCase()}`, ticket);
}

export async function getOfflineTicket<T>(userId: string, code: string): Promise<T | null> {
  return kvGet<T>(`ticket:${userId}:${code.toUpperCase()}`);
}

export async function saveOfflineManifest(manifest: OfflineTripManifest): Promise<void> {
  await kvSet(`manifest:${manifest.trip.id}`, manifest);
}

export async function getOfflineManifest(tripId: string): Promise<OfflineTripManifest | null> {
  return kvGet<OfflineTripManifest>(`manifest:${tripId}`);
}

export async function getOfflineOutbox(): Promise<OutboxBoardingScan[]> {
  const rows = await kvGet<OutboxBoardingScan[]>("verify-outbox");
  return (rows ?? []).map((r) => ({
    ...r,
    action: r.action ?? "board",
  }));
}

export async function queueOfflineScan(scan: OutboxBoardingScan): Promise<void> {
  const existing = await getOfflineOutbox();
  if (
    existing.some(
      (x) =>
        x.tripId === scan.tripId &&
        x.tokenHash === scan.tokenHash &&
        (x.action ?? "board") === scan.action,
    )
  ) {
    return;
  }
  await kvSet("verify-outbox", [...existing, scan]);
}

export async function removeSyncedOutbox(syncedKeys: { tokenHash: string; action?: string }[]): Promise<void> {
  const keySet = new Set(syncedKeys.map((k) => `${k.tokenHash}:${k.action ?? "board"}`));
  const existing = await getOfflineOutbox();
  await kvSet(
    "verify-outbox",
    existing.filter((x) => !keySet.has(`${x.tokenHash}:${x.action ?? "board"}`)),
  );
}

export interface OfflineScanCheckResult {
  result:
  | "valid"
  | "boarded"
  | "disembarked"
  | "invalid"
  | "cancelled"
  | "unpaid"
  | "already_used"
  | "already_boarded"
  | "already_disembarked"
  | "not_yet_boarded"
  | "expired";
  passenger?: string;
  seat?: number;
  seat_code?: string;
  reference?: string;
  payment_method?: string;
  origin?: string;
  destination?: string;
  depart_at?: string;
  used_at?: string;
  disembarked_at?: string;
  service_mode?: string;
  boarding_status?: string;
  pickup_stop_sequence?: number;
  dropoff_stop_sequence?: number;
  overstay_warning?: string | null;
  offline: true;
}

export async function verifyTokenAgainstOfflineManifest(
  tripId: string,
  token: string,
  board: boolean,
  action?: "inspect" | "board" | "disembark",
  stopSequence?: number,
): Promise<OfflineScanCheckResult | null> {
  const manifest = await getOfflineManifest(tripId);
  if (!manifest) return null;

  const tokenHash = await sha256HexBrowser(token);
  const entry = manifest.entries.find((e) => e.tokenHash === tokenHash);
  if (!entry) {
    return { result: "invalid", offline: true };
  }

  if (entry.bookingStatus === "cancelled" || manifest.trip.status === "cancelled") {
    return { result: "cancelled", offline: true };
  }
  if (entry.paymentStatus !== "paid") {
    return { result: "unpaid", offline: true };
  }
  if (Date.now() > new Date(manifest.trip.eta_at).getTime() + 12 * 3600_000) {
    return { result: "expired", offline: true };
  }

  const outbox = await getOfflineOutbox();
  const localBoard = outbox.find(
    (x) => x.tripId === tripId && x.tokenHash === tokenHash && (x.action ?? "board") === "board",
  );
  const localDisembark = outbox.find(
    (x) => x.tripId === tripId && x.tokenHash === tokenHash && x.action === "disembark",
  );

  const effectiveBoardedAt = entry.boardedAt ?? entry.usedAt ?? localBoard?.scannedAt ?? null;
  const effectiveDisembarkedAt = entry.disembarkedAt ?? localDisembark?.scannedAt ?? null;
  const resolvedAction = action ?? (board ? "board" : "inspect");

  const baseInfo = {
    passenger: entry.passengerName,
    seat: entry.seatNo,
    seat_code: entry.seatCode,
    reference: entry.ticketCode,
    payment_method: entry.paymentMethod,
    origin: entry.pickupStopName ?? manifest.trip.origin,
    destination: entry.destination,
    depart_at: manifest.trip.depart_at,
    ...(manifest.trip.service_mode ? { service_mode: manifest.trip.service_mode } : {}),
    ...(entry.pickupStopSequence ? { pickup_stop_sequence: entry.pickupStopSequence } : {}),
    ...(entry.dropoffStopSequence ? { dropoff_stop_sequence: entry.dropoffStopSequence } : {}),
    offline: true as const,
  };

  if (resolvedAction === "inspect") {
    if (effectiveDisembarkedAt) {
      return {
        ...baseInfo,
        result: "already_disembarked",
        disembarked_at: effectiveDisembarkedAt,
        boarding_status: "disembarked",
      };
    }
    if (effectiveBoardedAt) {
      return {
        ...baseInfo,
        result: "already_boarded",
        used_at: effectiveBoardedAt,
        boarding_status: "boarded",
      };
    }
    return { ...baseInfo, result: "valid", boarding_status: "issued" };
  }

  if (resolvedAction === "board") {
    if (effectiveDisembarkedAt) {
      return { ...baseInfo, result: "already_disembarked", disembarked_at: effectiveDisembarkedAt };
    }
    if (effectiveBoardedAt) {
      return { ...baseInfo, result: "already_used", used_at: effectiveBoardedAt };
    }

    let overstayWarning: string | null = null;
    if (manifest.trip.service_mode === "enroute_segmented") {
      const priorOverstay = manifest.entries.find((other) => {
        if (other.seatNo !== entry.seatNo || other.tokenHash === entry.tokenHash) return false;
        const otherBoarded =
          other.boardedAt ||
          other.usedAt ||
          outbox.some((x) => x.tripId === tripId && x.tokenHash === other.tokenHash && (x.action ?? "board") === "board");
        const otherDisembarked =
          other.disembarkedAt ||
          outbox.some((x) => x.tripId === tripId && x.tokenHash === other.tokenHash && x.action === "disembark");
        return (
          Boolean(otherBoarded) &&
          !otherDisembarked &&
          (other.dropoffStopSequence ?? 2) <= (entry.pickupStopSequence ?? 1)
        );
      });
      if (priorOverstay) {
        overstayWarning = priorOverstay.passengerName;
      }
    }

    const scannedAt = new Date().toISOString();
    await queueOfflineScan({
      id: `${tripId}:${tokenHash}:board`,
      tripId,
      token,
      tokenHash,
      action: "board",
      ...(stopSequence !== undefined ? { stopSequence } : {}),
      scannedAt,
    });
    return {
      ...baseInfo,
      result: "boarded",
      boarding_status: "boarded",
      ...(overstayWarning ? { overstay_warning: overstayWarning } : {}),
    };
  }

  // resolvedAction === "disembark"
  if (!effectiveBoardedAt) {
    return { ...baseInfo, result: "not_yet_boarded", boarding_status: "issued" };
  }
  if (effectiveDisembarkedAt) {
    return { ...baseInfo, result: "already_disembarked", disembarked_at: effectiveDisembarkedAt };
  }

  const scannedAt = new Date().toISOString();
  await queueOfflineScan({
    id: `${tripId}:${tokenHash}:disembark`,
    tripId,
    token,
    tokenHash,
    action: "disembark",
    ...(stopSequence !== undefined ? { stopSequence } : {}),
    scannedAt,
  });
  return {
    ...baseInfo,
    result: "disembarked",
    boarding_status: "disembarked",
  };
}

export interface OutboxFmsTransition {
  idempotencyKey: string;
  tripId: string;
  targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED";
  deviceTimestamp: string;
  startOdometerKm?: number;
  endOdometerKm?: number;
  tapLatitude?: number | null;
  tapLongitude?: number | null;
}

export async function getOfflineFmsOutbox(): Promise<OutboxFmsTransition[]> {
  return (await kvGet<OutboxFmsTransition[]>("fms-outbox")) ?? [];
}

export async function queueOfflineFmsTransition(item: OutboxFmsTransition): Promise<void> {
  const existing = await getOfflineFmsOutbox();
  if (existing.some((x) => x.idempotencyKey === item.idempotencyKey)) return;
  await kvSet("fms-outbox", [...existing, item]);
}

export async function removeSyncedFmsOutbox(syncedKeys: string[]): Promise<void> {
  const set = new Set(syncedKeys);
  const existing = await getOfflineFmsOutbox();
  await kvSet(
    "fms-outbox",
    existing.filter((x) => !set.has(x.idempotencyKey)),
  );
}
