import { createFileRoute, Link } from "@tanstack/react-router";
import hero from "@/assets/hero-falls.jpg";
import { BusSearch } from "@/components/bus-search";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Trip Agent — Book Bus Tickets Across Zambia" },
      { name: "description", content: "Compare intercity buses from Lusaka, Ndola, Kitwe, Livingstone and more. Pick your seat, choose your boarding point and pay with Mobile Money." },
      { property: "og:title", content: "Trip Agent — Bus tickets across Zambia" },
      { property: "og:description", content: "Compare buses, pick your seat and pay with Mobile Money." },
    ],
  }),
  component: Index,
});

const popular = [
  ["Lusaka", "Livingstone", "6h 30m"], ["Lusaka", "Kitwe", "5h"], ["Lusaka", "Chipata", "7h"], ["Ndola", "Lusaka", "4h 30m"],
  ["Lusaka", "Solwezi", "8h"], ["Kitwe", "Livingstone", "11h"],
] as const;

function Index() {
  return (
    <main>
      <section className="relative overflow-hidden">
        <img src={hero} alt="Road towards Victoria Falls" width={1600} height={912} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-hero-overlay" />
        <div className="relative mx-auto max-w-6xl px-4 pb-12 pt-6 md:pb-28 md:pt-20">
          <div className="mb-6 flex gap-2 text-sm font-bold">
            <span className="rounded-full bg-card px-4 py-2 text-primary">🚌 Bus tickets</span>
            <Link to="/holidays" className="rounded-full bg-card/20 px-4 py-2 text-primary-foreground backdrop-blur">🌴 Holidays</Link>
          </div>
          <h1 className="max-w-3xl text-3xl font-semibold leading-tight text-primary-foreground md:text-6xl">Book intercity buses across Zambia.</h1>
          <p className="mt-3 max-w-xl text-primary-foreground/90">Compare operators, pick your exact seat and board where it suits you. Pay with Airtel Money, MTN MoMo, Zamtel Kwacha or cash.</p>
          <div className="mt-8"><BusSearch /></div>
        </div>
      </section>

      <section className="mx-auto -mt-8 max-w-6xl px-4">
        <div className="grid gap-3 rounded-2xl bg-card p-4 shadow-sm sm:grid-cols-2 md:grid-cols-4">
          {[["💺", "Choose your seat", "Live seat map, no double-booking"], ["📍", "Board nearby", "Multiple pick-up points"], ["⏱️", "Know your ETA", "Live on-time status"], ["📱", "Ticket on your phone", "Show your code to board"]].map(([i, t, d]) => (
            <div key={t} className="flex items-start gap-3 p-2">
              <span className="text-2xl">{i}</span>
              <div><p className="font-bold">{t}</p><p className="text-sm text-muted-foreground">{d}</p></div>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-3xl font-semibold">Popular routes</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {popular.map(([a, b, dur]) => (
            <Link key={a + b} to="/buses" search={{ from: a, to: b, date: "" }} className="group flex items-center justify-between rounded-2xl border bg-card p-5 transition hover:border-accent hover:shadow-sm">
              <div>
                <p className="font-display text-xl">{a} → {b}</p>
                <p className="text-sm text-muted-foreground">About {dur}</p>
              </div>
              <span className="text-xl text-accent transition group-hover:translate-x-1">→</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4">
        <div className="grid gap-6 bg-primary p-8 text-primary-foreground md:grid-cols-[1fr_auto] md:items-center md:p-10">
          <div>
            <h2 className="text-3xl font-semibold">Already booked?</h2>
            <p className="mt-1 opacity-90">Check your ticket, seat numbers and live bus status with your ticket code.</p>
          </div>
          <Link to="/track" className="rounded-full bg-card px-6 py-3 text-center font-bold text-primary">Track my bus</Link>
        </div>
      </section>

      <section className="mx-auto mt-14 max-w-6xl px-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-8">
          <div>
            <h2 className="text-2xl font-semibold">Run a bus company?</h2>
            <p className="mt-1 text-muted-foreground">List your trips, sell seats online and manage passengers from one dashboard.</p>
          </div>
          <Link to="/operator" className="rounded-full bg-accent px-5 py-3 font-bold text-accent-foreground">Operator sign in</Link>
        </div>
      </section>
    </main>
  );
}
