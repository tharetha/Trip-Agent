import { createFileRoute } from "@tanstack/react-router";
import safari from "@/assets/safari.jpg";
import kariba from "@/assets/kariba.jpg";
import zanzibar from "@/assets/zanzibar.jpg";
import falls from "@/assets/hero-falls.jpg";

export const Route = createFileRoute("/holidays")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Holiday Packages from Zambia — Trip Agent" },
      { name: "description", content: "Safaris, Victoria Falls, Lake Kariba and beach holidays from Lusaka, all-inclusive and priced in Kwacha." },
      { property: "og:title", content: "Holiday Packages — Trip Agent" },
      { property: "og:description", content: "Local and regional holidays for Zambian travellers." },
    ],
  }),
  component: Holidays,
});

const list = [
  { img: falls, title: "Victoria Falls Weekend", where: "Livingstone", nights: 2, price: "K 5,400" },
  { img: safari, title: "South Luangwa Safari", where: "Mfuwe", nights: 3, price: "K 9,500" },
  { img: kariba, title: "Lake Kariba Houseboat", where: "Siavonga", nights: 2, price: "K 6,800" },
  { img: zanzibar, title: "Zanzibar Beach Escape", where: "Tanzania", nights: 5, price: "K 18,900" },
];

function Holidays() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-4xl font-semibold">Holiday packages</h1>
      <p className="mt-2 text-muted-foreground">Flights or transfers, stays and activities — sorted.</p>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        {list.map((p) => (
          <article key={p.title} className="overflow-hidden rounded-2xl bg-card shadow-sm">
            <img src={p.img} alt={p.title} loading="lazy" width={944} height={704} className="h-56 w-full object-cover" />
            <div className="flex items-end justify-between p-5">
              <div>
                <h2 className="text-xl">{p.title}</h2>
                <p className="text-sm text-muted-foreground">{p.where} · {p.nights} nights</p>
              </div>
              <div className="text-right">
                <p className="font-bold text-accent">{p.price}</p>
                <a href={`https://wa.me/260970000000?text=${encodeURIComponent("I'm interested in " + p.title)}`} className="text-sm font-bold text-primary underline">Enquire</a>
              </div>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
