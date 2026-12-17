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
  const token = raw.trim().replace(/^TA1:/, "");
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
