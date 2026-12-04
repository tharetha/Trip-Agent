import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { BUS_TYPES, LIVE_STATUSES, day, kwacha, lusakaToIso, paymentLabel, time } from "@/lib/bus";
import { Button } from '@/components/ui/button';
import { ScanLine } from 'lucide-react';

export const Route = createFileRoute("/_authenticated/operator")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Operator dashboard — Trip Agent" },
      { name: "description", content: "Manage bus trips, stops, prices and passenger bookings." },
      { property: "og:title", content: "Operator dashboard — Trip Agent" },
      { property: "og:description", content: "Bus operator dashboard." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Operator,
});

function Operator() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["op-me"],
    queryFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error('Please sign in');
      const uid = u.user.id;
      const [{ data: m }, { data: roles }] = await Promise.all([
        supabase.from("operator_members").select("operator_id, operators(*)").eq("user_id", uid).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", uid),
      ]);
      return { operator: m?.operators ?? null, isAdmin: !!roles?.some((r) => r.role === "admin") };
    },
  });

  async function signOut() {
    await qc.cancelQueries(); qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
  }

  if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
  const op = me.data?.operator;

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{op ? op.name : "Operator dashboard"}</h1>
          {op && <p className={`text-sm ${op.approved ? "text-muted-foreground" : "font-bold text-destructive"}`}>{op.approved ? "Approved · trips are live" : "Waiting for approval — your trips won't show to travellers yet"}</p>}
        </div>
        <div className="flex gap-2">
          {op && <Button asChild variant="outline"><Link to="/verify"><ScanLine className="size-4"/> Verify tickets</Link></Button>}
          {me.data?.isAdmin && <Link to="/admin" className="rounded-full border px-4 py-2 text-sm font-semibold">Owner dashboard</Link>}
          <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">Sign out</button>
        </div>
      </div>
      {op ? <Dashboard operatorId={op.id} /> : <Register onDone={() => qc.invalidateQueries({ queryKey: ["op-me"] })} />}
    </main>
  );
}

function Register({ onDone }: { onDone: () => void }) {
  return (
    <form className="mt-8 max-w-md space-y-3 rounded-2xl bg-card p-6 shadow-sm" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const { error } = await supabase.rpc("register_operator", { _name: String(f.get("name")), _phone: String(f.get("phone")) });
      if (error) { toast.error(error.message); return; }
      toast.success("Company registered. We'll review it shortly.");
      onDone();
    }}>
      <h2 className="text-xl font-semibold">Register your bus company</h2>
      <input name="name" required placeholder="Company name (e.g. Mazhandu Family Bus)" className="input" />
      <input name="phone" required placeholder="Mobile Money / contact number" className="input" />
      <p className="text-xs text-muted-foreground">Travellers send Mobile Money payments to this number.</p>
      <button className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground">Register</button>
    </form>
  );
}

function Dashboard({ operatorId }: { operatorId: string }) {
  const [tab, setTab] = useState<"today" | "trips" | "bookings" | "new">("today");
  const qc = useQueryClient();
  const trips = useQuery({
    queryKey: ["op-trips", operatorId],
    queryFn: async () => {
      const { data, error } = await supabase.from("trips").select("*, trip_stops(*)").eq("operator_id", operatorId).order("depart_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const bookings = useQuery({
    queryKey: ["op-bookings", operatorId],
    queryFn: async () => {
      const { data, error } = await supabase.from("bus_bookings").select("*, trips!inner(origin, destination, depart_at, operator_id), pickup:trip_stops!bus_bookings_pickup_stop_id_fkey(name), dropoff:trip_stops!bus_bookings_dropoff_stop_id_fkey(name)").eq("trips.operator_id", operatorId).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["op-trips"] }); qc.invalidateQueries({ queryKey: ["op-bookings"] }); };

  const all = bookings.data ?? [];
  const active = all.filter((b) => b.status !== "cancelled");
  const revenue = active.filter((b) => b.payment_status === "paid").reduce((s, b) => s + Number(b.total), 0);
  const pending = active.filter((b) => b.payment_status !== "paid").length;
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const todayTrips = (trips.data ?? []).filter((t) => new Date(t.depart_at).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }) === todayStr);

  async function updBooking(id: string, patch: { status?: string; payment_status?: string }) {
    const { error } = await supabase.from("bus_bookings").update(patch).eq("id", id);
    if (error) toast.error("Couldn't save"); else { toast.success("Saved"); refresh(); }
  }
  async function updTrip(id: string, patch: { live_status?: string; delay_minutes?: number; status?: string }) {
    const { error } = await supabase.from("trips").update(patch).eq("id", id);
    if (error) toast.error("Couldn't save"); else { toast.success("Saved"); refresh(); }
  }

  return (
    <>
      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <Stat k="Seats sold" v={String(active.reduce((s, b) => s + b.seats, 0))} />
        <Stat k="Confirmed revenue" v={kwacha(revenue)} />
        <Stat k="Payments to confirm" v={String(pending)} />
        <Stat k="Trips today" v={String(todayTrips.length)} />
      </div>
      <div className="mt-6 flex flex-wrap gap-2">
        {([["today", "Today's departures"], ["bookings", "Bookings"], ["trips", "All trips"], ["new", "+ New trip"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-2 text-sm font-bold ${tab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{l}</button>
        ))}
      </div>

      {tab === "new" && <NewTrip operatorId={operatorId} onDone={() => { refresh(); setTab("trips"); }} />}

      {(tab === "trips" || tab === "today") && (
        <div className="mt-6 space-y-4">
          {(tab === "today" ? todayTrips : trips.data ?? []).length === 0 && <p className="text-muted-foreground">No trips here yet.</p>}
          {(tab === "today" ? todayTrips : trips.data ?? []).map((t) => {
            const pax = active.filter((b) => b.trip_id === t.id);
            return (
              <article key={t.id} className="rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-lg">{t.origin} → {t.destination}</p>
                    <p className="text-sm text-muted-foreground">{day(t.depart_at)} · {time(t.depart_at)} → ETA {time(t.eta_at)} · {kwacha(t.price)} · {t.bus_type}{t.bus_name ? ` · ${t.bus_name}` : ""}</p>
                    <p className="text-sm">{pax.reduce((s, b) => s + b.seats, 0)} / {t.seats_total} seats booked</p>
                    <p className="mt-1 text-xs text-muted-foreground">Pick-up: {t.trip_stops.filter((s) => s.kind === "pickup").map((s) => s.name).join(", ") || "—"} · Drop-off: {t.trip_stops.filter((s) => s.kind === "dropoff").map((s) => s.name).join(", ") || "—"}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="Live status" value={t.live_status} onChange={(e) => updTrip(t.id, { live_status: e.target.value })} className="rounded-xl border bg-background px-3 py-2 text-sm">
                      {LIVE_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                    <input aria-label="Delay minutes" type="number" min={0} defaultValue={t.delay_minutes} onBlur={(e) => Number(e.target.value) !== t.delay_minutes && updTrip(t.id, { delay_minutes: Number(e.target.value) })} className="w-24 rounded-xl border bg-background px-3 py-2 text-sm" placeholder="Delay min" />
                    <select aria-label="Trip status" value={t.status} onChange={(e) => updTrip(t.id, { status: e.target.value })} className="rounded-xl border bg-background px-3 py-2 text-sm">
                      <option value="scheduled">On sale</option><option value="closed">Sales closed</option><option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>
                {tab === "today" && pax.length > 0 && (
                  <table className="mt-4 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-muted-foreground"><tr><th>Passenger</th><th>Seats</th><th>Pick-up</th><th>Paid</th><th>Boarded</th></tr></thead>
                    <tbody>{pax.map((b) => (
                      <tr key={b.id} className="border-t">
                        <td className="py-2">{b.passenger_name}<br /><span className="text-xs text-muted-foreground">{b.ticket_code} · {b.phone}</span></td>
                        <td>{b.seats}</td><td>{b.pickup?.name ?? "—"}</td>
                        <td>{b.payment_status === "paid" ? "✓" : "—"}</td>
                        <td>{b.status === 'boarded' ? 'Boarded' : <Link to="/verify" className="underline">Verify QR</Link>}</td>
                      </tr>))}</tbody>
                  </table>
                )}
              </article>
            );
          })}
        </div>
      )}

      {tab === "bookings" && (
        <div className="mt-6 space-y-3">
          {all.length === 0 && <p className="text-muted-foreground">No bookings yet.</p>}
          {all.map((b) => (
            <article key={b.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
              <div>
                <p className="font-semibold">{b.passenger_name} · <a href={`tel:${b.phone}`} className="underline">{b.phone}</a></p>
                <p className="text-sm text-muted-foreground">{b.trips.origin} → {b.trips.destination} · {day(b.trips.depart_at)} {time(b.trips.depart_at)} · {b.seats} seat(s) · {kwacha(b.total)}</p>
                <p className="text-xs text-muted-foreground">Ticket {b.ticket_code} · {paymentLabel(b.payment_method)}{b.payment_ref ? ` · Ref ${b.payment_ref}` : ""} · {b.pickup?.name ?? "—"} → {b.dropoff?.name ?? "—"}</p>
              </div>
              <div className="flex gap-2">
                <select aria-label="Payment" value={b.payment_status} onChange={(e) => updBooking(b.id, { payment_status: e.target.value })} className="rounded-xl border bg-background px-3 py-2 text-sm">
                  <option value="pending">Payment pending</option><option value="paid">Paid</option><option value="refunded">Refunded</option>
                </select>
                <select aria-label="Booking status" value={b.status} onChange={(e) => updBooking(b.id, { status: e.target.value })} className="rounded-xl border bg-background px-3 py-2 text-sm">
                  <option value="booked">Booked</option>{b.status==='boarded' && <option value="boarded">Boarded</option>}<option value="no_show">No-show</option><option value="cancelled">Cancelled</option>
                </select>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div className="rounded-2xl bg-secondary p-4"><p className="text-xs uppercase text-muted-foreground">{k}</p><p className="text-2xl font-bold">{v}</p></div>;
}

type Stop = { kind: "pickup" | "dropoff"; name: string; time: string };

function NewTrip({ operatorId, onDone }: { operatorId: string; onDone: () => void }) {
  const [stops, setStops] = useState<Stop[]>([{ kind: "pickup", name: "", time: "" }, { kind: "dropoff", name: "", time: "" }]);
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-6 grid gap-3 rounded-2xl bg-card p-6 shadow-sm md:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const depart = lusakaToIso(String(f.get("depart"))), eta = lusakaToIso(String(f.get("eta")));
      if (eta <= depart) { toast.error("ETA must be after departure"); return; }
      setBusy(true);
      const { data: trip, error } = await supabase.from("trips").insert({
        operator_id: operatorId, origin: String(f.get("origin")), destination: String(f.get("destination")),
        depart_at: depart, eta_at: eta, price: Number(f.get("price")), seats_total: Number(f.get("seats")),
        bus_type: String(f.get("bus_type")), bus_name: String(f.get("bus_name")) || null,
      }).select("id").single();
      if (error || !trip) { setBusy(false); toast.error("Couldn't create trip"); return; }
      const rows = stops.filter((s) => s.name.trim()).map((s) => ({ trip_id: trip.id, kind: s.kind, name: s.name.trim(), stop_time: s.time ? lusakaToIso(s.time) : null }));
      if (rows.length) await supabase.from("trip_stops").insert(rows);
      setBusy(false);
      toast.success("Trip created");
      onDone();
    }}>
      <h2 className="text-xl font-semibold md:col-span-2">New trip</h2>
      <input name="origin" required placeholder="From (e.g. Lusaka)" className="input" />
      <input name="destination" required placeholder="To (e.g. Livingstone)" className="input" />
      <label className="text-xs font-bold uppercase text-muted-foreground">Departure<input name="depart" type="datetime-local" required className="input mt-1" /></label>
      <label className="text-xs font-bold uppercase text-muted-foreground">ETA (arrival)<input name="eta" type="datetime-local" required className="input mt-1" /></label>
      <input name="price" type="number" min={1} step="0.01" required placeholder="Price per seat (K)" className="input" />
      <input name="seats" type="number" min={1} max={100} defaultValue={60} required placeholder="Seats" className="input" />
      <select name="bus_type" className="input">{BUS_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
      <input name="bus_name" placeholder="Bus name / plate (optional)" className="input" />
      <div className="space-y-2 md:col-span-2">
        <p className="text-sm font-bold">Pick-up and drop-off points</p>
        {stops.map((s, i) => (
          <div key={i} className="grid grid-cols-[120px_1fr_200px_auto] gap-2">
            <select value={s.kind} onChange={(e) => setStops(stops.map((x, j) => j === i ? { ...x, kind: e.target.value as Stop["kind"] } : x))} className="input"><option value="pickup">Pick-up</option><option value="dropoff">Drop-off</option></select>
            <input value={s.name} onChange={(e) => setStops(stops.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} placeholder="e.g. Intercity Bus Terminus" className="input" />
            <input type="datetime-local" value={s.time} onChange={(e) => setStops(stops.map((x, j) => j === i ? { ...x, time: e.target.value } : x))} className="input" />
            <button type="button" onClick={() => setStops(stops.filter((_, j) => j !== i))} className="px-2 text-muted-foreground" aria-label="Remove stop">✕</button>
          </div>
        ))}
        <button type="button" onClick={() => setStops([...stops, { kind: "pickup", name: "", time: "" }])} className="text-sm font-bold text-accent">+ Add stop</button>
      </div>
      <button disabled={busy} className="rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-60 md:col-span-2">{busy ? "Saving…" : "Create trip"}</button>
    </form>
  );
}
