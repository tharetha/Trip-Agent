import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CITIES, day, duration, kwacha, lusakaHour, time, BUS_TYPES } from "@/lib/bus";

type Search = { from: string; to: string; date: string };

export const Route = createFileRoute("/buses")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    from: typeof s["from"] === "string" ? s["from"] : "",
    to: typeof s["to"] === "string" ? s["to"] : "",
    date: typeof s["date"] === "string" ? s["date"] : "",
  }),
  head: () => ({
    meta: [
      { title: "Search buses — Trip Agent" },
      { name: "description", content: "Compare intercity bus departures, arrival times, prices and seats left across Zambia." },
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
  const s = Route.useSearch();
  const navigate = useNavigate();
  const [sort, setSort] = useState<"time" | "price">("time");
  const [slots, setSlots] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);

  const q = useQuery({
    queryKey: ["search", s],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("search_trips", { _from: s.from, _to: s.to, _date: (s.date || null) as string });
      if (error) throw error;
      return data;
    },
  });

  const toggle = (arr: string[], v: string, set: (x: string[]) => void) => set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  let list = (q.data ?? []).filter((t) =>
    (slots.length === 0 || SLOTS.some((sl) => slots.includes(sl.key) && sl.test(lusakaHour(t.depart_at)))) &&
    (types.length === 0 || types.includes(t.bus_type)));
  list = [...list].sort((a, b) => sort === "price" ? Number(a.price) - Number(b.price) : a.depart_at.localeCompare(b.depart_at));

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <form
        onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); navigate({ to: "/buses", search: { from: String(f.get("from")), to: String(f.get("to")), date: String(f.get("date")) } }); }}
        className="grid gap-3 rounded-2xl bg-card p-4 shadow-sm md:grid-cols-4"
      >
        <datalist id="cities">{CITIES.map((c) => <option key={c} value={c} />)}</datalist>
        <input name="from" list="cities" defaultValue={s.from} placeholder="From" className="input" />
        <input name="to" list="cities" defaultValue={s.to} placeholder="To" className="input" />
        <input name="date" type="date" defaultValue={s.date} className="input" />
        <button className="rounded-xl bg-accent px-6 py-3 font-bold text-accent-foreground">Search</button>
      </form>

      <div className="mt-6 grid gap-6 md:grid-cols-[220px_1fr]">
        <aside className="space-y-5 text-sm">
          <div>
            <p className="mb-2 font-bold">Sort by</p>
            {(["time", "price"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 py-1"><input type="radio" checked={sort === k} onChange={() => setSort(k)} />{k === "time" ? "Earliest departure" : "Lowest price"}</label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Departure time</p>
            {SLOTS.map((sl) => (
              <label key={sl.key} className="flex items-center gap-2 py-1"><input type="checkbox" checked={slots.includes(sl.key)} onChange={() => toggle(slots, sl.key, setSlots)} />{sl.label}</label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Bus type</p>
            {BUS_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 py-1"><input type="checkbox" checked={types.includes(t)} onChange={() => toggle(types, t, setTypes)} />{t}</label>
            ))}
          </div>
        </aside>

        <section className="space-y-4">
          <h1 className="text-2xl font-semibold">
            {s.from || "Anywhere"} → {s.to || "Anywhere"} {s.date && <span className="text-base font-normal text-muted-foreground">· {day(s.date + "T12:00:00+02:00")}</span>}
          </h1>
          {q.isLoading && <p>Finding buses…</p>}
          {q.error && <p className="text-destructive">Couldn't load buses. Please try again.</p>}
          {!q.isLoading && list.length === 0 && <p className="rounded-2xl bg-secondary p-6 text-muted-foreground">No buses found for this search. Try another date or leave the date empty.</p>}
          {list.map((t) => (
            <article key={t.id} className="grid gap-4 rounded-2xl border bg-card p-5 md:grid-cols-[1fr_auto]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-lg">{t.operator_name}</p>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold">{t.bus_type}</span>
                  {t.bus_name && <span className="text-xs text-muted-foreground">{t.bus_name}</span>}
                </div>
                <div className="mt-3 flex items-center gap-4">
                  <div><p className="text-xl font-bold">{time(t.depart_at)}</p><p className="text-xs text-muted-foreground">{t.origin}</p></div>
                  <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground"><span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span></div>
                  <div className="text-right"><p className="text-xl font-bold">{time(t.eta_at)}</p><p className="text-xs text-muted-foreground">{t.destination} (ETA)</p></div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{day(t.depart_at)}</p>
              </div>
              <div className="flex flex-row items-center justify-between gap-3 md:flex-col md:items-end">
                <div className="md:text-right">
                  <p className="text-2xl font-bold text-accent">{kwacha(t.price)}</p>
                  <p className={`text-xs ${t.seats_left < 10 ? "font-bold text-destructive" : "text-muted-foreground"}`}>{t.seats_left} seats left</p>
                </div>
                <Link to="/trip/$id" params={{ id: t.id }} className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground">
                  {t.seats_left > 0 ? "Select" : "Full"}
                </Link>
              </div>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
