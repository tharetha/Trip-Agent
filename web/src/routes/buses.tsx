import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BusFront, Gauge, MapPin, Navigation, Repeat, ShieldCheck, Star, UserCheck } from "lucide-react";
import { BusSearch } from "@/components/bus-search";
import { useSession } from "@/hooks/use-session";
import { operatorService } from "@/services/operator.service";
import { tripsService, type SearchTrip } from "@/services/trips.service";
import { day, duration, kwacha, liveLabel, lusakaHour, time, BUS_TYPES } from "@/lib/bus";

type Search = { from: string; to: string; date: string; returnDate?: string };

export const Route = createFileRoute("/buses")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    from: typeof s["from"] === "string" ? s["from"] : "",
    to: typeof s["to"] === "string" ? s["to"] : "",
    date: typeof s["date"] === "string" ? s["date"] : "",
    ...(typeof s["returnDate"] === "string" && s["returnDate"]
      ? { returnDate: s["returnDate"] }
      : {}),
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Search buses — Trip Agent" },
      {
        name: "description",
        content: "Compare intercity bus departures, arrival times, prices and seats left across Zambia.",
      },
      { property: "og:title", content: "Search buses — Trip Agent" },
      { property: "og:description", content: "Compare intercity buses across Zambia." },
    ],
  }),
  component: Buses,
});

const SLOTS = [
  { key: "morning", label: "Before 12:00", test: (h: number) => h < 12 },
  { key: "afternoon", label: "12:00 – 18:00", test: (h: number) => h >= 12 && h < 18 },
  { key: "night", label: "After 18:00", test: (h: number) => h >= 18 },
];

function Buses() {
  const { user } = useSession();
  const isOperatorPortal = user?.operatorRole === "owner" || user?.operatorRole === "dispatcher";
  const [showPublicSearch, setShowPublicSearch] = useState(false);

  if (isOperatorPortal && !showPublicSearch) {
    return <OperatorFleetView onTogglePublic={() => setShowPublicSearch(true)} />;
  }

  return (
    <TravellerBusSearch
      {...(isOperatorPortal ? { onBackToFleet: () => setShowPublicSearch(false) } : {})}
    />
  );
}

function OperatorFleetView({ onTogglePublic }: { onTogglePublic: () => void }) {
  const q = useQuery({
    queryKey: ["operator-fleet"],
    refetchInterval: 30_000,
    queryFn: () => operatorService.getFleet(),
  });

  const fleet = q.data ?? [];
  const totalKm = fleet.reduce((sum, b) => sum + b.total_km, 0);
  const completedTrips = fleet.reduce((sum, b) => sum + b.completed_trips, 0);
  const activeNow = fleet.reduce((sum, b) => sum + b.active_trips, 0);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase text-accent">Operator Fleet Operations</p>
          <h1 className="mt-1 text-3xl font-semibold">Fleet Buses &amp; Activity Logs</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Live bus deployment, completed trips, distance covered, and assigned driver/conductor status.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onTogglePublic}
            className="rounded-full border px-4 py-2 text-xs font-semibold"
          >
            Preview passenger search
          </button>
          <Link
            to="/operator"
            className="rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
          >
            Open dispatch &amp; new trip
          </Link>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Fleet vehicles</p>
          <p className="text-2xl font-bold">{fleet.length}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Active / en route</p>
          <p className="text-2xl font-bold">{activeNow}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Trips completed</p>
          <p className="text-2xl font-bold">{completedTrips}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Distance logged</p>
          <p className="text-2xl font-bold">{totalKm.toLocaleString()} km</p>
        </div>
      </div>

      <div className="mt-8 space-y-4">
        {q.isLoading && <p className="text-muted-foreground">Loading fleet status…</p>}
        {!q.isLoading && fleet.length === 0 && (
          <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
            No fleet activity logged yet. Create a trip under <Link to="/operator" className="underline">Dashboard</Link> with your bus plate/name and distance (km).
          </div>
        )}
        {fleet.map((b) => (
          <article key={b.bus_key} className="rounded-2xl border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <BusFront className="size-5 text-primary" />
                  <h2 className="font-display text-xl font-semibold">{b.bus_name}</h2>
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">
                    {b.bus_type} · {b.seats_total} seats ({b.seat_layout})
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {b.current_route ? `Current/Last route: ${b.current_route}` : "No route history"}
                  {b.current_depart_at ? ` · ${day(b.current_depart_at)} ${time(b.current_depart_at)}` : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <UserCheck className="size-3.5 text-primary" />
                    Driver: <strong>{b.current_driver_name || "Unassigned"}</strong>
                  </span>
                  {b.current_conductor_name && (
                    <span>Conductor: <strong>{b.current_conductor_name}</strong></span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Gauge className="size-3.5 text-primary" />
                    <strong>{b.total_km.toLocaleString()} km</strong> logged ·{" "}
                    <strong>{b.completed_trips}</strong> completed ·{" "}
                    <strong>{b.scheduled_trips}</strong> upcoming
                  </span>
                </div>
              </div>
              <div className="text-right">
                <span className="inline-block rounded-full bg-primary/10 px-3 py-1 text-xs font-bold uppercase text-primary">
                  {liveLabel(b.current_status)}
                </span>
                {b.gps_latitude !== null && b.gps_longitude !== null && b.gps_updated_at && (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700">
                    <Navigation className="size-3" /> GPS {time(b.gps_updated_at)}
                    {b.telemetry_speed_kmh !== null ? ` · ${Math.round(b.telemetry_speed_kmh)} km/h` : ""}
                  </p>
                )}
              </div>
            </div>

            {b.recent_trips.length > 0 && (
              <details className="rounded-xl bg-background p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-primary">
                  Bus activity log ({b.recent_trips.length} recent trips · {b.total_seats_sold} total seats booked)
                </summary>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="border-b text-[11px] uppercase text-muted-foreground">
                      <tr>
                        <th className="py-1.5 pr-3">Route</th>
                        <th className="py-1.5 pr-3">Departure</th>
                        <th className="py-1.5 pr-3">Crew</th>
                        <th className="py-1.5 pr-3">Distance</th>
                        <th className="py-1.5 pr-3">Seats</th>
                        <th className="py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.recent_trips.map((rt) => (
                        <tr key={rt.id} className="border-t">
                          <td className="py-1.5 pr-3 font-medium">{rt.origin} → {rt.destination}</td>
                          <td className="py-1.5 pr-3 text-muted-foreground">{day(rt.depart_at)} {time(rt.depart_at)}</td>
                          <td className="py-1.5 pr-3">
                            {rt.driver_name || "—"}{rt.conductor_name ? ` / ${rt.conductor_name}` : ""}
                          </td>
                          <td className="py-1.5 pr-3">{rt.distance_km ? `${rt.distance_km} km` : "—"}</td>
                          <td className="py-1.5 pr-3">{rt.seats_sold}/{b.seats_total}</td>
                          <td className="py-1.5 font-semibold">{liveLabel(rt.live_status)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}

function TravellerBusSearch({ onBackToFleet }: { onBackToFleet?: () => void }) {
  const s = Route.useSearch();
  const [sort, setSort] = useState<"time" | "price">("time");
  const [slots, setSlots] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [selectedReturnId, setSelectedReturnId] = useState("");

  const q = useQuery({
    queryKey: ["search", s.from, s.to, s.date],
    queryFn: () => tripsService.search({ from: s.from, to: s.to, date: s.date }),
  });

  const returnQ = useQuery({
    queryKey: ["search-return", s.to, s.from, s.returnDate],
    enabled: Boolean(s.returnDate),
    queryFn: () =>
      tripsService.search({ from: s.to, to: s.from, date: s.returnDate ?? "" }),
  });

  const toggle = (arr: string[], v: string, set: (x: string[]) => void) =>
    set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  let list = (q.data ?? []).filter(
    (t) =>
      (slots.length === 0 || SLOTS.some((sl) => slots.includes(sl.key) && sl.test(lusakaHour(t.depart_at)))) &&
      (types.length === 0 || types.includes(t.bus_type)),
  );
  list = [...list].sort((a, b) =>
    sort === "price" ? Number(a.price) - Number(b.price) : a.depart_at.localeCompare(b.depart_at),
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      {onBackToFleet && (
        <div className="mb-3 flex justify-end">
          <button type="button" onClick={onBackToFleet} className="text-xs font-semibold text-primary underline">
            ← Back to Operator Fleet View
          </button>
        </div>
      )}
      <BusSearch initial={s} compact />

      {s.returnDate && (
        <div className="mt-4 rounded-xl border bg-secondary/60 p-4 text-sm">
          <p className="font-bold">
            Round-trip selected · Return leg ({s.to || "Destination"} → {s.from || "Origin"} on{" "}
            {day(`${s.returnDate}T12:00:00+02:00`)})
          </p>
          {returnQ.isLoading ? (
            <p className="mt-1 text-xs text-muted-foreground">Finding return buses…</p>
          ) : (returnQ.data ?? []).length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              No return departures found for that date — you can still book your outbound leg now.
            </p>
          ) : (
            <select
              aria-label="Choose return bus"
              value={selectedReturnId}
              onChange={(e) => setSelectedReturnId(e.target.value)}
              className="input mt-2 max-w-xl"
            >
              <option value="">Optional: pair a return trip at checkout</option>
              {(returnQ.data ?? []).map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.operator_name} · {time(rt.depart_at)} → {time(rt.eta_at)} · {kwacha(rt.price)} ({rt.seats_left} left)
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="mt-6 grid gap-6 md:grid-cols-[220px_1fr]">
        <aside className="space-y-5 text-sm">
          <div>
            <p className="mb-2 font-bold">Sort by</p>
            {(["time", "price"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 py-1">
                <input type="radio" checked={sort === k} onChange={() => setSort(k)} />
                {k === "time" ? "Earliest departure" : "Lowest price"}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Departure time</p>
            {SLOTS.map((sl) => (
              <label key={sl.key} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={slots.includes(sl.key)}
                  onChange={() => toggle(slots, sl.key, setSlots)}
                />
                {sl.label}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Bus type</p>
            {BUS_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={types.includes(t)}
                  onChange={() => toggle(types, t, setTypes)}
                />
                {t}
              </label>
            ))}
          </div>
        </aside>

        <section className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {q.data ? `${list.length} bus${list.length === 1 ? "" : "es"} found` : ""}
          </p>
          <h1 className="text-2xl font-semibold">
            {s.from || "Anywhere"} → {s.to || "Anywhere"}{" "}
            {s.date && (
              <span className="text-base font-normal text-muted-foreground">
                · {day(s.date + "T12:00:00+02:00")}
              </span>
            )}
          </h1>
          {q.isLoading && <p>Finding buses…</p>}
          {q.error && <p className="text-destructive">Couldn't load buses. Please try again.</p>}
          {!q.isLoading && list.length === 0 && (
            <p className="rounded-2xl bg-secondary p-6 text-muted-foreground">
              No buses found for this search. Try another date or leave the date empty.
            </p>
          )}
          {list.map((t) => (
            <TripCard key={t.id} t={t} {...(selectedReturnId ? { returnTripId: selectedReturnId } : {})} />
          ))}
        </section>
      </div>
    </main>
  );
}

function TripCard({ t, returnTripId }: { t: SearchTrip; returnTripId?: string }) {
  const [open, setOpen] = useState(false);
  const full = t.seats_left <= 0;

  return (
    <article className="overflow-hidden rounded-2xl border bg-card transition hover:shadow-sm">
      <div className="grid gap-4 p-5 md:grid-cols-[1fr_auto]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-lg">{t.operator_name}</p>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold">
              {t.bus_type}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                t.service_mode === "enroute_segmented"
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {t.service_mode === "enroute_segmented"
                ? `Enroute · ${t.stops_count ?? 2} stops`
                : "Direct Express"}
            </span>
            {t.seat_layout && (
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                {t.seat_layout}
              </span>
            )}
            {t.bus_name && <span className="text-xs text-muted-foreground">{t.bus_name}</span>}
            {t.rating_avg !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                <Star className="size-3 fill-amber-500 text-amber-500" />
                {t.rating_avg} ({t.rating_count})
              </span>
            )}
            {t.on_time_pct !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="size-3" /> {t.on_time_pct}% on-time
              </span>
            )}
          </div>

          <div className="mt-3 flex items-center gap-4">
            <div>
              <p className="text-2xl font-bold">{time(t.depart_at)}</p>
              <p className="text-xs text-muted-foreground">{t.origin}</p>
            </div>
            <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground">
              <span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold">{time(t.eta_at)}</p>
              <p className="text-xs text-muted-foreground">{t.destination} · ETA</p>
            </div>
          </div>

          {t.amenities?.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {t.amenities.map((a) => (
                <span key={a} className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium">
                  {a}
                </span>
              ))}
            </div>
          )}

          {(t.driver_name || t.conductor_name || t.is_permanent || t.distance_km) && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
              {t.driver_name && (
                <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5 font-medium text-foreground">
                  <UserCheck className="size-3 text-primary" /> Driver: {t.driver_name}
                </span>
              )}
              {t.conductor_name && (
                <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5">
                  Conductor: {t.conductor_name}
                </span>
              )}
              {t.is_permanent && (
                <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-primary font-medium">
                  <Repeat className="size-3" /> Fixed weekly schedule
                </span>
              )}
              {t.distance_km && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3" /> {t.distance_km} km
                </span>
              )}
            </div>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            {day(t.depart_at)} · {t.pickups.length || 1} boarding point
            {t.pickups.length > 1 ? "s" : ""} · {t.dropoffs.length || 1} drop-off point
            {t.dropoffs.length > 1 ? "s" : ""}
          </p>
        </div>

        <div className="flex flex-row items-center justify-between gap-3 border-t pt-3 md:flex-col md:items-end md:border-l md:border-t-0 md:pl-5 md:pt-0">
          <div className="md:text-right">
            <p className="text-xs text-muted-foreground">
              {t.matched_pickup_name &&
              t.matched_dropoff_name &&
              (t.matched_pickup_name !== t.origin || t.matched_dropoff_name !== t.destination)
                ? `${t.matched_pickup_name} → ${t.matched_dropoff_name}`
                : "from"}
            </p>
            <p className="text-2xl font-bold text-accent">{kwacha(t.segment_price ?? t.price)}</p>
            <p
              className={`text-xs ${
                t.seats_left < 10 ? "font-bold text-destructive" : "text-muted-foreground"
              }`}
            >
              {full ? "Sold out" : `${t.seats_left} of ${t.seats_total} seats left`}
            </p>
          </div>
          {full ? (
            <span className="rounded-xl bg-muted px-5 py-3 text-sm font-bold text-muted-foreground">
              Sold out
            </span>
          ) : (
            <Link
              to="/trip/$id"
              params={{ id: t.id }}
              search={{
                ...(returnTripId ? { returnTrip: returnTripId } : {}),
                ...(t.matched_pickup_seq && t.matched_dropoff_seq
                  ? { pickupSeq: t.matched_pickup_seq, dropoffSeq: t.matched_dropoff_seq }
                  : {}),
              }}
              className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground"
            >
              Select seats
            </Link>
          )}
        </div>
      </div>

      <button
        onClick={() => setOpen(!open)}
        className="w-full border-t bg-muted/50 px-5 py-2 text-left text-sm font-semibold text-primary"
      >
        {open ? "Hide" : "Show"} boarding & drop-off points
      </button>
      {open && (
        <div className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-1 font-bold">Boarding points</p>
            {(t.pickups.length ? t.pickups : ["Main bus station"]).map((p) => (
              <p key={p}>• {p}</p>
            ))}
          </div>
          <div>
            <p className="mb-1 font-bold">Drop-off points</p>
            {(t.dropoffs.length ? t.dropoffs : ["Main bus station"]).map((p) => (
              <p key={p}>• {p}</p>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}
