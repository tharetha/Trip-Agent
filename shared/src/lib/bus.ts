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
/** Convert a datetime-local value (Lusaka time) to ISO safely (accepts HH:MM or HH:MM:SS). */
export function lusakaToIso(local: string) {
  const clean = local.trim();
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean) ? `${clean}:00` : clean;
  const isoInput = /[zZ]$|[+-]\d{2}:\d{2}$/.test(withSeconds) ? withSeconds : `${withSeconds}+02:00`;
  const d = new Date(isoInput);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date/time value: ${local}`);
  }
  return d.toISOString();
}

export const CITIES = ["Lusaka", "Ndola", "Kitwe", "Livingstone", "Chipata", "Kabwe", "Solwezi", "Kasama", "Mansa", "Chingola"];

export const BUS_TYPES = ["Standard", "Luxury", "Executive", "Sleeper"];
export const AMENITY_OPTIONS = ["AC", "Wi-Fi", "USB Charging", "Reclining Seats", "Extra Luggage", "Toilet"] as const;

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

export function rowLetter(rowIdx: number): string {
  if (rowIdx < 26) return String.fromCharCode(65 + rowIdx);
  return String.fromCharCode(65 + Math.floor(rowIdx / 26) - 1) + String.fromCharCode(65 + (rowIdx % 26));
}

export function formatSeatCode(seatNo: number, config?: SeatMapConfig | null): string {
  const leftCols = Math.max(1, config?.leftCols ?? 2);
  const rightCols = Math.max(1, config?.rightCols ?? 2);
  const colsPerRow = leftCols + rightCols;
  const rowIdx = Math.floor((seatNo - 1) / colsPerRow);
  const colIdx = ((seatNo - 1) % colsPerRow) + 1;
  return `${rowLetter(rowIdx)}${colIdx}`;
}

export function seatTierForSeatNo(
  seatNo: number,
  basePrice: number,
  config?: SeatMapConfig | null,
): { name: string; price: number } {
  const code = formatSeatCode(seatNo, config);
  const row = code.replace(/[0-9]+$/, "").toUpperCase();
  for (const tier of config?.tiers ?? []) {
    if (tier.rows.some((r) => r.trim().toUpperCase() === row)) {
      return {
        name: tier.name,
        price: tier.price !== null && tier.price > 0 ? Number(tier.price) : Number(basePrice),
      };
    }
  }
  return { name: "Standard", price: Number(basePrice) };
}
