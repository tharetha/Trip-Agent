import { createFileRoute, useNavigate } from "@tanstack/react-router";

export const Route = createFileRoute("/track")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Track your bus — Trip Agent" },
      { name: "description", content: "Enter your ticket code to see your booking and live bus status." },
      { property: "og:title", content: "Track your bus — Trip Agent" },
      { property: "og:description", content: "Live status for your bus trip." },
    ],
  }),
  component: Track,
});

function Track() {
  const navigate = useNavigate();
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl font-semibold">Track your bus</h1>
      <p className="mt-2 text-muted-foreground">Enter the ticket code you got when you booked.</p>
      <form className="mt-6 flex gap-2" onSubmit={(e) => { e.preventDefault(); navigate({ to: "/ticket/$code", params: { code: String(new FormData(e.currentTarget).get("code")).trim().toUpperCase() } }); }}>
        <input name="code" required placeholder="e.g. 4F9A2C1B" className="input uppercase" />
        <button className="rounded-xl bg-accent px-5 font-bold text-accent-foreground">Track</button>
      </form>
    </main>
  );
}
