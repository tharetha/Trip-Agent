import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import hero from "@/assets/hero-falls.jpg";
import safari from "@/assets/safari.jpg";
import kariba from "@/assets/kariba.jpg";
import zanzibar from "@/assets/zanzibar.jpg";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Trip Agent — Flights, Hotels & Holidays from Zambia" },
      { name: "description", content: "Book cheap flights, hotels and holiday packages from Lusaka, Ndola and Livingstone. Pay with Mobile Money." },
      { property: "og:title", content: "Trip Agent — Your journey starts here" },
      { property: "og:description", content: "Flights, hotels and holidays for Zambian travellers, priced in Kwacha." },
    ],
  }),
  component: Index,
});

const tabs = ["Flights", "Hotels", "Holidays", "Buses", "Visa"] as const;

const deals = [
  { from: "Lusaka", to: "Johannesburg", price: "K 4,850" },
  { from: "Lusaka", to: "Dar es Salaam", price: "K 5,200" },
  { from: "Ndola", to: "Lusaka", price: "K 1,950" },
  { from: "Lusaka", to: "Dubai", price: "K 11,400" },
];

const packages = [
  { img: safari, title: "South Luangwa Safari", nights: "3 nights", price: "K 9,500" },
  { img: kariba, title: "Lake Kariba Houseboat", nights: "2 nights", price: "K 6,800" },
  { img: zanzibar, title: "Zanzibar Beach Escape", nights: "5 nights", price: "K 18,900" },
];

function Index() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Flights");
  return (
    <main>
      <section className="relative">
        <img src={hero} alt="Victoria Falls at sunset" width={1600} height={912} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-hero-overlay" />
        <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-16 md:pt-28">
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight text-primary-foreground md:text-6xl">Your journey starts in Zambia.</h1>
          <p className="mt-3 max-w-lg text-primary-foreground/90">Flights, hotels and holidays priced in Kwacha. Pay with Airtel Money, MTN MoMo or card.</p>

          <div className="mt-8 rounded-2xl bg-card p-4 shadow-2xl md:p-6">
            <div className="flex gap-2 overflow-x-auto pb-3">
              {tabs.map((t) => (
                <button key={t} onClick={() => setTab(t)}
                  className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold ${tab === t ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                  {t}
                </button>
              ))}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                const { error } = await supabase.from("bookings").insert({
                  kind: tab,
                  origin: String(f.get("origin")),
                  destination: String(f.get("destination")),
                  depart_date: String(f.get("depart")) || null,
                  return_date: String(f.get("return")) || null,
                  traveler_name: String(f.get("name")),
                  phone: String(f.get("phone")),
                });
                if (error) { toast.error("Sorry, that didn't go through. Please try again."); return; }
                toast.success("Request received! An agent will confirm with you shortly.");
                form.reset();
              }}
              className="grid gap-3 md:grid-cols-4"
            >
              <Field name="origin" label={tab === "Hotels" ? "City or hotel" : "From"} placeholder={tab === "Hotels" ? "Livingstone" : "Lusaka (LUN)"} />
              <Field name="destination" label={tab === "Hotels" ? "Guests" : "To"} placeholder={tab === "Hotels" ? "2 adults" : "Johannesburg (JNB)"} />
              <Field name="depart" label="Depart" type="date" />
              <Field name="return" label="Return" type="date" required={false} />
              <Field name="name" label="Your name" placeholder="Chanda Mwila" />
              <Field name="phone" label="Phone / WhatsApp" placeholder="+260 97…" type="tel" />
              <button className="rounded-xl bg-accent px-6 py-3 font-bold text-accent-foreground md:col-span-2 md:mt-5">Request booking</button>
            </form>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="text-3xl font-semibold">Hot flight deals</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {deals.map((d) => (
            <div key={d.to} className="rounded-2xl border bg-card p-5">
              <p className="text-sm text-muted-foreground">{d.from} →</p>
              <p className="font-display text-xl">{d.to}</p>
              <p className="mt-3 text-sm">from <span className="text-lg font-bold text-accent">{d.price}</span></p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4">
        <div className="flex items-end justify-between">
          <h2 className="text-3xl font-semibold">Holidays we love</h2>
          <Link to="/holidays" className="text-sm font-bold text-accent">See all →</Link>
        </div>
        <div className="mt-6 grid gap-6 md:grid-cols-3">
          {packages.map((p) => (
            <article key={p.title} className="overflow-hidden rounded-2xl bg-card shadow-sm">
              <img src={p.img} alt={p.title} loading="lazy" width={944} height={704} className="h-52 w-full object-cover" />
              <div className="p-5">
                <h3 className="text-xl">{p.title}</h3>
                <p className="text-sm text-muted-foreground">{p.nights} · per person</p>
                <p className="mt-2 font-bold text-accent">{p.price}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mx-auto mt-14 grid max-w-6xl gap-4 px-4 md:grid-cols-3">
        {[
          ["Pay your way", "Airtel Money, MTN MoMo, Zamtel Kwacha, Visa & Mastercard."],
          ["Local support 24/7", "Real people in Lusaka on phone and WhatsApp."],
          ["Best price promise", "Found it cheaper? We'll match it."],
        ].map(([t, d]) => (
          <div key={t} className="rounded-2xl bg-secondary p-6">
            <h3 className="text-lg font-semibold">{t}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}

function Field({ name, label, placeholder, type = "text", required = true }: { name: string; label: string; placeholder?: string; type?: string; required?: boolean }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-bold uppercase text-muted-foreground">
      {label}
      <input name={name} required={required} type={type} placeholder={placeholder} className="rounded-xl border bg-background px-3 py-3 text-sm font-medium normal-case text-foreground" />
    </label>
  );
}
