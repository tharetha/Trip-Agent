import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { day, kwacha, liveLabel, paymentLabel, time } from "@/lib/bus";

export const Route = createFileRoute("/ticket/$code")({
  head: () => ({
    meta: [
      { title: "Your bus ticket — Trip Agent" },
      { name: "description", content: "Your Trip Agent bus ticket, live trip status and boarding details." },
      { property: "og:title", content: "Your bus ticket — Trip Agent" },
      { property: "og:description", content: "Ticket and live trip status." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Ticket,
});

function Ticket() {
  const { code } = Route.useParams();
  const q = useQuery({
    queryKey: ["ticket", code],
    refetchInterval: 60000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_ticket", { _code: code });
      if (error) throw error;
      return data?.[0] ?? null;
    },
  });
  if (q.isLoading) return <main className="mx-auto max-w-lg px-4 py-12">Loading…</main>;
  const t = q.data;
  if (!t) return (
    <main className="mx-auto max-w-lg px-4 py-12 text-center">
      <h1 className="text-2xl font-semibold">Ticket not found</h1>
      <Link to="/track" className="mt-4 inline-block underline">Try another code</Link>
    </main>
  );
  const eta = new Date(new Date(t.eta_at).getTime() + t.delay_minutes * 60000).toISOString();
  return (
    <main className="mx-auto max-w-lg px-4 py-10">
      <div className="overflow-hidden rounded-2xl bg-card shadow-lg">
        <div className="bg-primary p-6 text-primary-foreground">
          <p className="text-xs uppercase opacity-80">Ticket code</p>
          <p className="font-display text-4xl tracking-widest">{t.ticket_code}</p>
          <p className="mt-2 text-sm opacity-90">{t.operator_name} · {t.bus_type}{t.bus_name ? ` · ${t.bus_name}` : ""}</p>
        </div>
        <div className="space-y-4 p-6">
          <div className={`rounded-xl p-3 text-sm font-bold ${t.live_status === "delayed" ? "bg-destructive/10 text-destructive" : "bg-secondary"}`}>
            Live status: {liveLabel(t.live_status)}{t.delay_minutes > 0 ? ` · ${t.delay_minutes} min late` : ""}
          </div>
          <div className="flex justify-between">
            <div><p className="text-2xl font-bold">{time(t.depart_at)}</p><p className="text-sm">{t.origin}</p><p className="text-xs text-muted-foreground">{day(t.depart_at)}</p></div>
            <div className="text-right"><p className="text-2xl font-bold">{time(eta)}</p><p className="text-sm">{t.destination}</p><p className="text-xs text-muted-foreground">ETA</p></div>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Item k="Passenger" v={t.passenger_name} />
            <Item k="Seats" v={t.seat_numbers?.length ? t.seat_numbers.join(", ") : String(t.seats)} />
            <Item k="Pick-up" v={t.pickup ? `${t.pickup}${t.pickup_time ? " · " + time(t.pickup_time) : ""}` : "Main station"} />
            <Item k="Drop-off" v={t.dropoff ?? "Main station"} />
            <Item k="Total" v={kwacha(t.total)} />
            <Item k="Payment" v={`${paymentLabel(t.payment_method)} · ${t.payment_status === "paid" ? "Paid ✓" : "Awaiting confirmation"}`} />
          </dl>
          {t.status === "cancelled" && <p className="font-bold text-destructive">This booking was cancelled.</p>}
          <p className="text-xs text-muted-foreground">Show this code when boarding. Questions? Call {t.operator_name} on {t.operator_phone}.</p>
        </div>
      </div>
      <button onClick={() => window.print()} className="mt-4 w-full rounded-xl border py-3 font-semibold">Print / save ticket</button>
    </main>
  );
}

function Item({ k, v }: { k: string; v: string }) {
  return <div><dt className="text-xs uppercase text-muted-foreground">{k}</dt><dd className="font-semibold">{v}</dd></div>;
}
