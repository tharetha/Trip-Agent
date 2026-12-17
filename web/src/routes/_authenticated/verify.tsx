import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { QrScannerPanel } from "@shared/components/QrScannerPanel";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/verify")({
  head: () => ({
    meta: [
      { title: "Verify boarding tickets — Trip Agent" },
      {
        name: "description",
        content: "Authorized bus staff can securely scan and verify individual boarding tickets.",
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
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Button asChild variant="ghost">
        <Link to="/operator">← Operator dashboard</Link>
      </Button>
      <p className="mt-6 flex items-center gap-2 text-sm font-semibold text-accent">
        <ShieldCheck className="size-4" /> AUTHORIZED BOARDING
      </p>
      <h1 className="mb-6 mt-2 text-3xl">Verify digital tickets</h1>
      <QrScannerPanel />
    </main>
  );
}
