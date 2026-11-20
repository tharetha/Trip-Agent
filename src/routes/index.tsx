import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import hero from "@/assets/hero-falls.jpg";
import { CITIES } from "@/lib/bus";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Trip Agent — Book Bus Tickets Across Zambia" },
      { name: "description", content: "Compare intercity buses from Lusaka, Ndola, Kitwe, Livingstone and more. See times, prices and pick-up points, and pay with Mobile Money." },
      { property: "og:title", content: "Trip Agent — Bus tickets across Zambia" },
      { property: "og:description", content: "Compare buses, choose your pick-up point and pay with Mobile Money." },
    ],
  }),
  component: Index,
});

const popular = [
  ["Lusaka", "Livingstone"], ["Lusaka", "Kitwe"], ["Lusaka", "Chipata"], ["Ndola", "Lusaka"],
] as const;

function Index() {
  const navigate = useNavigate();
  const today = new Date().toISOString().slice(0, 10);
  return (
    <main>
      <section className="relative">
        <img src={hero} alt="Road towards Victoria Falls" width={1600} height={912} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-hero-overlay" />
        <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-16 md:pt-28">
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight text-primary-foreground md:text-6xl">Bus tickets across Zambia, in minutes.</h1>
          <p className="mt-3 max-w-lg text-primary-foreground/90">Compare operators, departure times and prices. Pay with Airtel Money, MTN MoMo, Zamtel Kwacha or cash.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              navigate({ to: "/buses", search: { from: String(f.get("from")), to: String(f.get("to")), date: String(f.get("date")) } });
            }}
            className="mt-8 grid gap-3 rounded-2xl bg-card p-4 shadow-2xl md:grid-cols-4 md:p-6"
          >
            <datalist id="cities">{CITIES.map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="From"><input name="from" list="cities" required placeholder="Lusaka" className="input" /></Field>
            <Field label="To"><input name="to" list="cities" required placeholder="Livingstone" className="input" /></Field>
            <Field label="Travel date"><input name="date" type="date" min={today} defaultValue={today} required className="input" /></Field>
            <button className="rounded-xl bg-accent px-6 py-3 font-bold text-accent-foreground md:mt-5">Find buses</button>
          </form>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-3xl font-semibold">Popular routes</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {popular.map(([a, b]) => (
            <Link key={a + b} to="/buses" search={{ from: a, to: b, date: "" }} className="rounded-2xl border bg-card p-5 hover:border-accent">
              <p className="text-sm text-muted-foreground">{a} →</p>
              <p className="font-display text-xl">{b}</p>
              <p className="mt-3 text-sm font-bold text-accent">See buses →</p>
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-4 md:grid-cols-3">
        {[
          ["Pick-up where it suits you", "Choose the boarding point and drop-off that work for you."],
          ["Know when you'll arrive", "Every trip shows departure time and estimated arrival."],
          ["Your ticket on your phone", "Get a ticket code instantly — show it when you board."],
        ].map(([t, d]) => (
          <div key={t} className="rounded-2xl bg-secondary p-6">
            <h3 className="text-lg font-semibold">{t}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{d}</p>
          </div>
        ))}
      </section>

      <section className="mx-auto mt-14 max-w-6xl px-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-primary p-8 text-primary-foreground">
          <div>
            <h2 className="text-2xl font-semibold">Run a bus company?</h2>
            <p className="mt-1 opacity-90">List your trips, sell seats online and manage passengers from one dashboard.</p>
          </div>
          <Link to="/operator" className="rounded-full bg-accent px-5 py-3 font-bold text-accent-foreground">Operator sign in</Link>
        </div>
      </section>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs font-bold uppercase text-muted-foreground">{label}{children}</label>;
}
