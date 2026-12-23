import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { QrScannerPanel } from "@shared/components/QrScannerPanel";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";

export const Route = createFileRoute("/_authenticated/verify")({
  head: () => ({
    meta: [
      { title: "Verify boarding tickets — Trip Agent" },
      {
        name: "description",
        content: "Authorized bus crew can securely scan and verify individual boarding tickets.",
      },
      { property: "og:title", content: "Verify tickets — Trip Agent" },
      { property: "og:description", content: "Secure, single-use passenger boarding." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Verify,
});

function Verify() {
  const { user, ready } = useSession();
  const role = user?.operatorRole ?? null;
  const isCrew = role === "driver" || role === "conductor";

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Button asChild variant="ghost">
        <Link to="/operator">← Operator dashboard</Link>
      </Button>
      {!ready ? (
        <p className="mt-6 text-sm text-muted-foreground">Checking crew permissions…</p>
      ) : !isCrew ? (
        <section className="mt-6 space-y-3 rounded-2xl border border-amber-500/40 bg-amber-50 p-6 text-amber-950">
          <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide">
            <ShieldAlert className="size-5 text-amber-700" /> Crew Only Feature
          </p>
          <h1 className="font-display text-2xl font-semibold">
            QR Ticket Scanning is Meant for the Crew
          </h1>
          <p className="text-sm text-amber-900">
            Only assigned <strong>Drivers</strong> and <strong>Conductors</strong> using the{" "}
            <strong>Trip Agent Crew App</strong> can scan passenger QR codes for boarding and
            disembarking. Operators and Dispatchers manage trips, buses, and cash payment
            verification from the dashboard.
          </p>
          <div className="pt-2">
            <Button asChild>
              <Link to="/operator">Return to Operator Dashboard</Link>
            </Button>
          </div>
        </section>
      ) : (
        <>
          <p className="mt-6 flex items-center gap-2 text-sm font-semibold text-accent">
            <ShieldCheck className="size-4" /> AUTHORIZED CREW BOARDING
          </p>
          <h1 className="mb-6 mt-2 text-3xl">Verify digital tickets</h1>
          <QrScannerPanel />
        </>
      )}
    </main>
  );
}
