import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PAYMENT_METHODS, day, duration, kwacha, time } from "@/lib/bus";

export const Route = createFileRoute("/trip/$id")({
  head: () => ({
    meta: [
      { title: "Book your bus seat — Trip Agent" },
      { name: "description", content: "Choose your pick-up and drop-off points, number of seats and payment method." },
      { property: "og:title", content: "Book your bus seat — Trip Agent" },
      { property: "og:description", content: "Pick-up points, prices and arrival times for this trip." },
    ],
  }),
  component: Trip,
});

function Trip() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [seats, setSeats] = useState(1);
  const [method, setMethod] = useState("airtel");
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ["trip", id],
    queryFn: async () => {
      const [{ data: trip, error }, { data: stops }, { data: left }] = await Promise.all([
        supabase.from("trips").select("*, operators(name, phone)").eq("id", id).maybeSingle(),
        supabase.from("trip_stops").select("*").eq("trip_id", id).order("stop_time"),
        supabase.rpc("seats_left", { _trip: id }),
      ]);
      if (error) throw error;
      return { trip, stops: stops ?? [], left: left ?? 0 };
    },
  });

  if (q.isLoading) return <main className="mx-auto max-w-4xl px-4 py-12">Loading…</main>;
  const t = q.data?.trip;
  if (!t) return <main className="mx-auto max-w-4xl px-4 py-12">This trip isn't available.</main>;
  const pickups = q.data!.stops.filter((s) => s.kind === "pickup");
  const drops = q.data!.stops.filter((s) => s.kind === "dropoff");
  const left = q.data!.left;

  async function book(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const { data: code, error } = await supabase.rpc("book_trip", {
      _trip: id, _name: String(f.get("name")), _phone: String(f.get("phone")), _seats: seats,
      _pickup: (String(f.get("pickup") || "") || null) as string, _dropoff: (String(f.get("dropoff") || "") || null) as string,
      _method: method, _ref: String(f.get("ref") ?? ""),
    });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    navigate({ to: "/ticket/$code", params: { code: code as string } });
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:grid-cols-[1fr_360px]">
      <section>
        <p className="text-sm text-muted-foreground">{t.operators?.name} · {t.bus_type}{t.bus_name ? ` · ${t.bus_name}` : ""}</p>
        <h1 className="mt-1 text-3xl font-semibold">{t.origin} → {t.destination}</h1>
        <div className="mt-4 flex items-center gap-4 rounded-2xl bg-card p-5">
          <div><p className="text-2xl font-bold">{time(t.depart_at)}</p><p className="text-xs text-muted-foreground">Departs {day(t.depart_at)}</p></div>
          <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground"><span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span></div>
          <div className="text-right"><p className="text-2xl font-bold">{time(t.eta_at)}</p><p className="text-xs text-muted-foreground">ETA {day(t.eta_at)}</p></div>
        </div>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <StopList title="Pick-up points" stops={pickups} />
          <StopList title="Drop-off points" stops={drops} />
        </div>
      </section>

      <form onSubmit={book} className="h-fit space-y-3 rounded-2xl bg-card p-6 shadow-sm">
        <p className="text-2xl font-bold text-accent">{kwacha(t.price)} <span className="text-sm font-normal text-muted-foreground">per seat</span></p>
        <p className="text-sm text-muted-foreground">{left} seats left</p>
        <input name="name" required placeholder="Passenger full name" className="input" />
        <input name="phone" required minLength={9} type="tel" placeholder="Phone (e.g. 0971234567)" className="input" />
        <label className="block text-xs font-bold uppercase text-muted-foreground">Seats
          <input type="number" min={1} max={Math.min(10, left)} value={seats} onChange={(e) => setSeats(Number(e.target.value))} className="input mt-1" />
        </label>
        {pickups.length > 0 && (
          <select name="pickup" required className="input"><option value="">Choose pick-up point</option>{pickups.map((s) => <option key={s.id} value={s.id}>{s.name}{s.stop_time ? ` · ${time(s.stop_time)}` : ""}</option>)}</select>
        )}
        {drops.length > 0 && (
          <select name="dropoff" required className="input"><option value="">Choose drop-off point</option>{drops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        )}
        <p className="pt-2 text-xs font-bold uppercase text-muted-foreground">Payment</p>
        <div className="grid grid-cols-2 gap-2">
          {PAYMENT_METHODS.map((m) => (
            <button type="button" key={m.value} onClick={() => setMethod(m.value)}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${method === m.value ? "border-accent bg-accent/10" : ""}`}>{m.label}</button>
          ))}
        </div>
        {method !== "cash" && (
          <>
            <p className="text-xs text-muted-foreground">Send {kwacha(Number(t.price) * seats)} to the operator on {t.operators?.phone}, then enter the transaction ID.</p>
            <input name="ref" required placeholder="Transaction ID" className="input" />
          </>
        )}
        <div className="flex justify-between border-t pt-3 font-bold"><span>Total</span><span>{kwacha(Number(t.price) * seats)}</span></div>
        <button disabled={busy || left < 1} className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-60">
          {left < 1 ? "Sold out" : busy ? "Booking…" : "Confirm booking"}
        </button>
      </form>
    </main>
  );
}

function StopList({ title, stops }: { title: string; stops: { id: string; name: string; stop_time: string | null }[] }) {
  return (
    <div>
      <h2 className="mb-2 font-semibold">{title}</h2>
      {stops.length === 0 ? <p className="text-sm text-muted-foreground">Main bus station</p> : (
        <ul className="space-y-2 border-l-2 border-accent pl-4 text-sm">
          {stops.map((s) => <li key={s.id}><b>{time(s.stop_time)}</b> · {s.name}</li>)}
        </ul>
      )}
    </div>
  );
}
