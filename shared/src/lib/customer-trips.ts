export type TripGroup = "upcoming" | "completed" | "cancelled";

export function tripGroup(
  status: string,
  tripStatus: string,
  eta: string,
  live: string,
  now = Date.now(),
): TripGroup {
  if (status === "cancelled" || tripStatus === "cancelled") return "cancelled";
  return live === "arrived" || new Date(eta).getTime() <= now ? "completed" : "upcoming";
}

export function gpsIsFresh(updated: string | null, now = Date.now()) {
  if (!updated) return false;
  const age = now - new Date(updated).getTime();
  return age >= 0 && age <= 5 * 60 * 1000;
}

export function qrToken(raw: string): string | null {
  const trimmed = raw.trim();
  // Opaque Trip Agent AES-256-GCM + Ed25519 sealed QR payload (no readable prefix or PII)
  return /^[A-Za-z0-9_-]{140,260}$/.test(trimmed) ? trimmed : null;
}
