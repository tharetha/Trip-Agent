export const PAYMENT_METHODS = [
  { value: "airtel", label: "Airtel Money" },
  { value: "mtn", label: "MTN MoMo" },
  { value: "zamtel", label: "Zamtel Kwacha" },
  { value: "cash", label: "Cash at boarding" },
] as const;

export function paymentLabel(v: string) {
  return PAYMENT_METHODS.find((m) => m.value === v)?.label ?? v;
}

export function kwacha(n: number | string) {
  return `K ${Number(n).toLocaleString("en-ZM", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

const TZ = "Africa/Lusaka";
export function time(d: string | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
}
export function day(d: string) {
  return new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
}
export function duration(a: string, b: string) {
  const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
/** Convert a datetime-local value (Lusaka time) to ISO. */
export function lusakaToIso(local: string) {
  return new Date(`${local}:00+02:00`).toISOString();
}

export const CITIES = ["Lusaka", "Ndola", "Kitwe", "Livingstone", "Chipata", "Kabwe", "Solwezi", "Kasama", "Mansa", "Chingola"];

export const BUS_TYPES = ["Standard", "Luxury", "Executive", "Sleeper"];
export const LIVE_STATUSES = [
  { value: "on_time", label: "On time" },
  { value: "delayed", label: "Delayed" },
  { value: "boarding", label: "Boarding" },
  { value: "departed", label: "On the road" },
  { value: "arrived", label: "Arrived" },
] as const;
export function liveLabel(v: string) {
  return LIVE_STATUSES.find((s) => s.value === v)?.label ?? v;
}
export function lusakaHour(d: string) {
  return Number(new Date(d).toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Lusaka" }));
}
