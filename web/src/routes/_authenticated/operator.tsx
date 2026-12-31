import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bell,
  BusFront,
  CheckCircle2,
  ClipboardList,
  Download,
  Lock,
  MessageSquare,
  Navigation,
  Package,
  ScanLine,
  Search,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { parcelsService } from "@shared/services/parcels.service";
import {
  AMENITY_OPTIONS,
  BUS_TYPES,
  LIVE_STATUSES,
  day,
  formatSeatCode,
  kwacha,
  lusakaToIso,
  paymentLabel,
  time,
  type SeatMapConfig,
  type SeatTierConfig,
} from "@/lib/bus";
import { Button } from "@/components/ui/button";
import { VerifiedBadge } from "@shared/components/VerifiedBadge";
import {
  OperatorDocUploads,
  readFileAsDataUrl,
  type StagedOperatorDoc,
} from "@/components/operator-doc-uploads";
import { authService } from "@/services/auth.service";
import { operatorService, type OperatorStaffMember } from "@/services/operator.service";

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
    queryFn: () => operatorService.getMe(),
  });

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await authService.logout();
    navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
  }

  if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
  const op = me.data?.operator;
  const role = me.data?.role;

  if (op && (role === "dispatcher" || role === "driver" || role === "conductor")) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-amber-500/40 bg-card p-8 shadow-sm">
          <Lock className="mx-auto mb-3 size-10 text-amber-600" />
          <h1 className="text-3xl font-semibold">Crew App account ({role})</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            The <strong>Operator Web Portal</strong> is strictly for bus company{" "}
            <strong>Owners</strong>.{" "}
            {role === "dispatcher"
              ? "Dispatchers must sign in on the Trip Agent Crew App to manage departures, cash payments, walk-in bookings, parcels, and alerts."
              : "Drivers and Conductors must sign in on the Trip Agent Crew App for trip operations, GPS tracking, and QR boarding."}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button variant="outline" onClick={signOut}>
              Sign out &amp; switch account
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          {op?.logo_data_url && (
            <img
              src={op.logo_data_url}
              alt={`${op.name} logo`}
              className="size-12 rounded-xl border bg-white object-contain p-1"
            />
          )}
          <div>
            <h1 className="flex flex-wrap items-center gap-2 text-3xl font-semibold">
              <span>{op ? op.name : "Operator dashboard"}</span>
              {op?.approved && <VerifiedBadge size="md" />}
            </h1>
            {op && (
              <p
                className={`text-sm ${op.approved ? "text-muted-foreground" : "font-bold text-destructive"
                  }`}
              >
                {op.approved
                  ? `Approved · ${role === "owner" ? "Owner Web Portal" : "Dispatcher Scoped Portal"}`
                  : op.frozen_reason === "kyc_expired"
                    ? "Account frozen (Re-KYC required) — renew expired document(s) below to reactivate"
                    : "Account frozen pending Admin verification — upload your company logo & legal PDFs below"}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {op && (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                toast.info(
                  "QR ticket scanning is strictly for Drivers and Conductors using the Trip Agent Crew App.",
                )
              }
            >
              <ScanLine className="size-4" /> Verify tickets (Crew only)
            </Button>
          )}
          {me.data?.isAdmin && (
            <Link to="/admin" className="rounded-full border px-4 py-2 text-sm font-semibold">
              Owner dashboard
            </Link>
          )}
          <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">
            Sign out
          </button>
        </div>
      </div>
      {op && role === "owner" ? (
        <>
          {!op.approved && (
            <PendingVerificationDocsPanel
              frozenReason={op.frozen_reason ?? null}
              approved={false}
              onUpdated={() => qc.invalidateQueries({ queryKey: ["op-me"] })}
            />
          )}
          <Dashboard
            operatorId={op.id}
            role="owner"
            frozen={!op.approved}
            frozenReason={op.frozen_reason ?? null}
            onDocsUpdated={() => qc.invalidateQueries({ queryKey: ["op-me"] })}
          />
        </>
      ) : (
        <Register onDone={() => qc.invalidateQueries({ queryKey: ["op-me"] })} />
      )}
    </main>
  );
}

const DOC_PRESET_LABELS = [
  "PACRA Certificate of Incorporation",
  "RTSA Road Service License",
  "ZRA Tax Clearance Certificate",
  "Fleet Insurance Policy",
  "Director NRC / Business Permit",
] as const;

function PendingVerificationDocsPanel({
  onUpdated,
  frozenReason,
  approved = false,
}: {
  onUpdated: () => void;
  frozenReason?: string | null;
  approved?: boolean;
}) {
  const qc = useQueryClient();
  const [docLabel, setDocLabel] = useState<string>(DOC_PRESET_LABELS[0]);
  const [docExpiresAt, setDocExpiresAt] = useState<string>("");
  const [pdfDrag, setPdfDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);

  const docsQ = useQuery({
    queryKey: ["op-own-docs"],
    queryFn: () => operatorService.listDocuments(),
  });
  const docs = docsQ.data ?? [];
  const approvedCount = docs.filter((d) => d.status === "approved").length;

  async function onPickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type) || file.size > 2 * 1024 * 1024) {
      toast.error("Choose a PNG/JPG/WebP logo under 2 MB.");
      return;
    }
    setBusy(true);
    try {
      const logoDataUrl = await readFileAsDataUrl(file);
      await operatorService.updateLogo(logoDataUrl);
      toast.success("Company logo updated.");
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload logo");
    } finally {
      setBusy(false);
    }
  }

  async function handleReplaceDoc(docId: string, label: string, file: File) {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Only PDF files are allowed.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("PDF must be 5 MB or smaller.");
      return;
    }
    setReplacingId(docId);
    try {
      const fileBase64 = await readFileAsDataUrl(file);
      await operatorService.replaceDocument(docId, {
        docLabel: label,
        fileName: file.name,
        mimeType: "application/pdf",
        fileBase64,
        expiresAt: docExpiresAt || null,
      });
      toast.success(`Re-uploaded "${label}" for Admin re-review. Already approved documents remain approved.`);
      qc.invalidateQueries({ queryKey: ["op-own-docs"] });
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not re-upload PDF");
    } finally {
      setReplacingId(null);
    }
  }

  async function uploadPdfFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    const remaining = 5 - docs.length;
    if (remaining <= 0) {
      toast.error("Maximum of 5 legal PDF documents reached. Use Re-upload on a rejected/expired document.");
      return;
    }
    setBusy(true);
    try {
      let uploaded = 0;
      for (const file of incoming.slice(0, remaining)) {
        if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
          toast.error(`${file.name}: Only PDF files are allowed.`);
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          toast.error(`${file.name}: PDF must be 5 MB or smaller.`);
          continue;
        }
        const fileBase64 = await readFileAsDataUrl(file);
        await operatorService.uploadDocument({
          docLabel:
            uploaded === 0 && docLabel.trim()
              ? docLabel.trim()
              : DOC_PRESET_LABELS[Math.min(docs.length + uploaded, DOC_PRESET_LABELS.length - 1)],
          fileName: file.name,
          mimeType: "application/pdf",
          fileBase64,
          expiresAt: docExpiresAt || null,
        });
        uploaded += 1;
      }
      if (uploaded > 0) {
        toast.success(`Uploaded ${uploaded} PDF(s) for Admin review.`);
        qc.invalidateQueries({ queryKey: ["op-own-docs"] });
        onUpdated();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload PDF");
    } finally {
      setBusy(false);
    }
  }

  const isExpiredFreeze = !approved && frozenReason === "kyc_expired";

  return (
    <section
      className={`mt-6 space-y-3 rounded-2xl border p-4 text-xs ${isExpiredFreeze
        ? "border-destructive/50 bg-destructive/10"
        : approved
          ? "border-border bg-card"
          : "border-amber-500/40 bg-amber-50/70"
        }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className={`text-sm font-bold ${isExpiredFreeze ? "text-destructive" : approved ? "text-foreground" : "text-amber-950"}`}>
            {isExpiredFreeze
              ? "Account Frozen — Re-KYC Required"
              : approved
                ? `Verification Documents (${approvedCount}/${docs.length} approved)`
                : `Account Frozen Pending Verification (${approvedCount}/${docs.length} approved · ${docs.length}/5 PDF)`}
          </p>
          <p className={isExpiredFreeze ? "text-destructive/90" : approved ? "text-muted-foreground" : "text-amber-900"}>
            {isExpiredFreeze
              ? "One or more compliance documents have expired. Re-upload updated PDF(s) below so Admin can re-verify and unlock your account."
              : approved
                ? "Your account is active. You can monitor document expiry dates and update your company logo here."
                : "Creating trips, adding crew, and registering buses are locked until Admin verifies all uploaded documents. Already-approved documents stay approved if another document is rejected."}
          </p>
        </div>
        <label className="cursor-pointer rounded-xl border border-amber-700/30 bg-white px-3 py-1.5 font-semibold text-amber-950">
          Update Logo
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={onPickLogo} className="hidden" />
        </label>
      </div>

      {docs.length < 5 && (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_200px]">
            <input
              value={docLabel}
              onChange={(e) => setDocLabel(e.target.value)}
              placeholder="Document label (e.g. PACRA Certificate)"
              className="input bg-white text-xs"
            />
            <input
              type="date"
              value={docExpiresAt}
              onChange={(e) => setDocExpiresAt(e.target.value)}
              title="Optional document expiry date"
              className="input bg-white text-xs"
            />
          </div>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              if (docs.length < 5 && !busy) setPdfDrag(true);
            }}
            onDragLeave={() => setPdfDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setPdfDrag(false);
              void uploadPdfFiles(e.dataTransfer.files);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed bg-white px-4 py-4 text-center transition ${busy
              ? "pointer-events-none opacity-50"
              : pdfDrag
                ? "cursor-pointer border-primary bg-primary/5"
                : "cursor-pointer border-amber-700/30 hover:border-primary"
              }`}
          >
            <span className="font-bold text-amber-950">
              Drag &amp; drop PDF(s) here or click to browse
            </span>
            <span className="mt-0.5 text-[11px] text-muted-foreground">
              PDF only · max 5 MB per file · up to 5 documents
            </span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              multiple
              disabled={busy}
              onChange={(e) => {
                if (e.target.files) void uploadPdfFiles(e.target.files);
                e.target.value = "";
              }}
              className="hidden"
            />
          </label>
        </>
      )}

      {docs.length > 0 && (
        <ul className="space-y-2">
          {docs.map((d) => {
            const isBad = d.status === "rejected" || d.status === "expired";
            const isGood = d.status === "approved";
            return (
              <li
                key={d.id}
                className={`space-y-1.5 rounded-lg border bg-white px-3 py-2.5 ${isBad ? "border-destructive/50" : isGood ? "border-emerald-500/40" : ""
                  }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-foreground">{d.doc_label}</strong>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${isGood
                        ? "bg-emerald-600 text-white"
                        : isBad
                          ? "bg-destructive text-destructive-foreground"
                          : "bg-amber-200 text-amber-950"
                        }`}
                    >
                      {d.status === "approved"
                        ? "✓ Approved"
                        : d.status === "rejected"
                          ? "Rejected"
                          : d.status === "expired"
                            ? "Expired"
                            : "Pending Review"}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {d.file_name} ({(d.size_bytes / 1024).toFixed(0)} KB)
                      {d.expires_at ? ` · Expires ${d.expires_at}` : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isBad && (
                      <label className="cursor-pointer rounded-lg bg-primary px-2.5 py-1 text-[11px] font-bold text-primary-foreground">
                        {replacingId === d.id ? "Uploading…" : "Re-upload PDF"}
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          disabled={replacingId === d.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void handleReplaceDoc(d.id, d.doc_label, f);
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                    {d.status === "pending" && (
                      <button
                        type="button"
                        onClick={async () => {
                          await operatorService.deleteDocument(d.id);
                          qc.invalidateQueries({ queryKey: ["op-own-docs"] });
                        }}
                        className="text-[11px] font-semibold text-destructive underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                {isBad && d.admin_notes && (
                  <p className="rounded bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                    <strong>Reason:</strong> {d.admin_notes}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Register({ onDone }: { onDone: () => void }) {
  const [logoDataUrl, setLogoDataUrl] = useState<string>("");
  const [docs, setDocs] = useState<StagedOperatorDoc[]>([]);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mt-8 max-w-xl space-y-4 rounded-2xl border bg-card p-6 shadow-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await operatorService.register({
            name: String(f.get("name")),
            phone: String(f.get("phone")),
            tpin: String(f.get("tpin") || "").trim(),
            ...(logoDataUrl ? { logoDataUrl } : {}),
            documents: docs.map(({ docLabel: l, fileName, mimeType, fileBase64 }) => ({
              docLabel: l,
              fileName,
              mimeType,
              fileBase64,
            })),
          });
          toast.success("Company registered! Your logo & documents are queued for Admin verification.");
          onDone();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Registration failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <h2 className="text-xl font-semibold">Register your bus company</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Enter your business details and TPIN. Uploading your company logo and up to 5 legal PDF
          documents is <strong>optional at signup</strong> — you can upload them later inside your
          dashboard, though your account will stay frozen until Admin verifies them.
        </p>
      </div>

      <input name="name" required placeholder="Business Name (e.g. Mazhandu Family Bus)" className="input" />
      <div className="grid gap-3 sm:grid-cols-2">
        <input name="phone" required placeholder="Phone Number (Mobile Money)" className="input" />
        <input name="tpin" required minLength={4} maxLength={40} placeholder="TPIN (Tax Payer ID)" className="input uppercase" />
      </div>

      <OperatorDocUploads
        logoDataUrl={logoDataUrl}
        onLogoChange={setLogoDataUrl}
        docs={docs}
        onDocsChange={setDocs}
      />

      <p className="text-xs text-muted-foreground">
        Travellers send Mobile Money payments to this number. Your account becomes the company Owner.
      </p>
      <button
        disabled={busy}
        className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-50"
      >
        {busy ? "Submitting registration…" : "Register & Submit for Verification"}
      </button>
    </form>
  );
}

type DashTab = "today" | "bookings" | "trips" | "new" | "templates" | "team" | "ledger" | "parcels" | "docs";

function Dashboard({
  operatorId,
  role,
  frozen = false,
  frozenReason = null,
  onDocsUpdated,
}: {
  operatorId: string;
  role: "owner" | "dispatcher";
  frozen?: boolean;
  frozenReason?: string | null;
  onDocsUpdated?: () => void;
}) {
  const [tab, setTab] = useState<DashTab>("today");
  const [expandedDayKey, setExpandedDayKey] = useState<string | null>(null);
  const [focusedTripId, setFocusedTripId] = useState<string | null>(null);
  const [activeCommsTrip, setActiveCommsTrip] = useState<string | null>(null);
  const [activeBlocksTrip, setActiveBlocksTrip] = useState<string | null>(null);
  const [activeManifestTrip, setActiveManifestTrip] = useState<string | null>(null);
  const [showAlertsDrawer, setShowAlertsDrawer] = useState(false);
  const qc = useQueryClient();

  const dashboard = useQuery({
    queryKey: ["op-dashboard", operatorId],
    refetchInterval: 30_000,
    queryFn: () => operatorService.getDashboard(0),
  });

  const alertsQ = useQuery({
    queryKey: ["op-alerts", operatorId],
    refetchInterval: 15_000,
    queryFn: () => operatorService.getAlerts(),
  });

  const staffQ = useQuery({
    queryKey: ["op-staff", operatorId],
    queryFn: () => operatorService.listStaff(),
  });

  const vehiclesQ = useQuery({
    queryKey: ["op-fms-vehicles", operatorId],
    queryFn: () => operatorService.listFmsVehicles(),
  });

  const complianceQ = useQuery({
    queryKey: ["operator-compliance-alerts", operatorId],
    refetchInterval: 60_000,
    queryFn: () => operatorService.getComplianceAlerts(),
  });

  const trips = dashboard.data?.trips ?? [];
  const all = dashboard.data?.bookings ?? [];
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["op-dashboard", operatorId] });
    qc.invalidateQueries({ queryKey: ["op-staff", operatorId] });
  };

  const active = all.filter((b) => b.status !== "cancelled");
  const revenue = active
    .filter((b) => b.payment_status === "paid")
    .reduce((s, b) => s + Number(b.total), 0);
  const pending = active.filter((b) => b.payment_status !== "paid").length;
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const todayTrips = trips.filter(
    (t) => new Date(t.depart_at).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }) === todayStr,
  );

  async function updBooking(id: string, patch: { status?: string; payment_status?: string }) {
    try {
      await operatorService.updateBooking(id, patch);
      toast.success("Saved");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    }
  }

  async function updTrip(
    id: string,
    patch: {
      live_status?: string;
      delay_minutes?: number;
      status?: string;
      driver_user_id?: string | null;
      conductor_user_id?: string | null;
      vehicle_id?: string | null;
      bus_name?: string | null;
      bus_type?: string | null;
    },
  ) {
    try {
      await operatorService.updateTrip(id, patch);
      toast.success("Saved");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    }
  }

  const tabs: readonly [DashTab, string][] =
    role === "owner"
      ? [
        ["today", "Today's departures"],
        ["bookings", "Bookings"],
        ["trips", "All trips & dispatch"],
        ["new", frozen ? "🔒 + New trip" : "+ New trip"],
        ["templates", "Schedules"],
        ["parcels", "Parcels"],
        ["team", "Team"],
        ["ledger", "Reconciliation"],
        ["docs", "Verification Docs"],
      ]
      : [
        ["today", "Today's departures"],
        ["bookings", "Bookings"],
        ["trips", "All trips & dispatch"],
        ["new", frozen ? "🔒 + New trip" : "+ New trip"],
        ["templates", "Schedules"],
        ["parcels", "Parcels"],
      ];

  const drivers = (staffQ.data ?? []).filter((s) => s.role === "driver" && s.is_active !== false);
  const conductors = (staffQ.data ?? []).filter((s) => s.role === "conductor" && s.is_active !== false);
  const dispatchers = (staffQ.data ?? []).filter((s) => s.role === "dispatcher" && s.is_active !== false);
  const unreadAlerts = alertsQ.data?.unreadMessagesCount ?? 0;
  const breakdownTrips = alertsQ.data?.breakdownTrips ?? [];
  const openBreakdowns = alertsQ.data?.openBreakdownsCount ?? 0;
  const urgentMessages = (alertsQ.data?.recentMessages ?? []).filter(
    (m) => m.message_kind === "emergency" || m.message_kind === "breakdown" || m.message_kind === "unauthorized_stop",
  );

  return (
    <>
      {/* Red Bell Message & Breakdown Alert Bar */}
      <div className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3.5 shadow-sm">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowAlertsDrawer((v) => !v)}
              className={`relative inline-flex size-10 items-center justify-center rounded-full border transition ${unreadAlerts > 0
                ? "border-destructive/50 bg-destructive/10 text-destructive"
                : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              aria-label="Toggle message alerts"
            >
              <Bell className={`size-5 ${unreadAlerts > 0 ? "animate-pulse" : ""}`} />
              {unreadAlerts > 0 && (
                <span className="absolute -right-1 -top-1 flex min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
                  {unreadAlerts > 99 ? "99+" : unreadAlerts}
                </span>
              )}
            </button>
            <div>
              <p className="text-sm font-bold">
                {unreadAlerts > 0
                  ? `${unreadAlerts} pending message${unreadAlerts === 1 ? "" : "s"} from crew / dispatchers`
                  : "No pending crew or dispatcher messages"}
              </p>
              <p className="text-xs text-muted-foreground">
                {urgentMessages.length > 0
                  ? `${urgentMessages.length} urgent alert${urgentMessages.length === 1 ? "" : "s"} require attention`
                  : openBreakdowns > 0
                    ? `${openBreakdowns} open breakdown / maintenance record${openBreakdowns === 1 ? "" : "s"}`
                    : "All clear — radio and fleet alerts update every 15 seconds."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {unreadAlerts > 0 && (
              <button
                type="button"
                onClick={() => setShowAlertsDrawer((v) => !v)}
                className="rounded-full bg-destructive px-3.5 py-1.5 text-xs font-bold text-destructive-foreground"
              >
                {showAlertsDrawer ? "Hide alerts" : `View messages (${unreadAlerts})`}
              </button>
            )}
            {openBreakdowns > 0 && (
              <Link
                to="/buses"
                className="rounded-full border border-destructive/40 bg-destructive/10 px-3.5 py-1.5 text-xs font-bold text-destructive"
              >
                Maintenance ({openBreakdowns}) →
              </Link>
            )}
          </div>
        </div>

        {/* Breakdown Impact Banner across ALL affected scheduled trips */}
        {breakdownTrips.length > 0 && (
          <div className="space-y-2 rounded-2xl border-2 border-destructive/50 bg-destructive/10 p-4 text-xs text-destructive">
            <p className="flex items-center gap-2 text-sm font-bold">
              <AlertTriangle className="size-4" />
              Bus Breakdown Alert — {breakdownTrips.length} scheduled trip
              {breakdownTrips.length === 1 ? "" : "s"} assigned to bus(es) locked IN MAINTENANCE
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {breakdownTrips.map((bt) => (
                <div
                  key={bt.trip_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-card px-3 py-2 text-foreground"
                >
                  <div>
                    <p className="font-bold">
                      {bt.registration_no} · {bt.origin} → {bt.destination}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {day(bt.depart_at)} {time(bt.depart_at)} · Status: {bt.fms_status}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedTripId(bt.trip_id);
                      setTab("templates");
                    }}
                    className="rounded-lg bg-destructive px-2.5 py-1.5 text-[11px] font-bold text-destructive-foreground"
                  >
                    Swap bus →
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Expandable Pending Messages Drawer */}
        {showAlertsDrawer && (
          <div className="space-y-2 rounded-2xl border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Pending Radio &amp; Alert Messages</h3>
              {unreadAlerts > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await operatorService.acknowledgeAllMessages();
                    toast.success("All messages marked acknowledged");
                    qc.invalidateQueries({ queryKey: ["op-alerts", operatorId] });
                  }}
                  className="rounded-full border px-3 py-1 text-xs font-semibold"
                >
                  Mark all read
                </button>
              )}
            </div>
            {(alertsQ.data?.recentMessages ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No unread messages right now.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {(alertsQ.data?.recentMessages ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border p-3 text-xs ${m.message_kind === "emergency" ||
                      m.message_kind === "breakdown" ||
                      m.message_kind === "unauthorized_stop"
                      ? "border-destructive/40 bg-destructive/5"
                      : "bg-background"
                      }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-bold">
                        <span className="uppercase">{m.message_kind.replace(/_/g, " ")}</span> ·{" "}
                        {m.origin} → {m.destination} ({m.bus_name || "No plate"})
                      </p>
                      <p>{m.message}</p>
                      <p className="text-[11px] text-muted-foreground">
                        From <strong className="uppercase">{m.sender_role}</strong> ·{" "}
                        {day(m.created_at)} {time(m.created_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setFocusedTripId(m.trip_id);
                          setTab("templates");
                          setShowAlertsDrawer(false);
                        }}
                        className="rounded-lg border px-2.5 py-1 font-semibold"
                      >
                        Open trip
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await operatorService.acknowledgeMessage(m.id);
                          qc.invalidateQueries({ queryKey: ["op-alerts", operatorId] });
                        }}
                        className="rounded-lg bg-primary px-2.5 py-1 font-bold text-primary-foreground"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {(complianceQ.data?.expiringVehicles.length ?? 0) > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/50 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
          <p>
            <strong>Compliance Reminder:</strong>{" "}
            {complianceQ.data!.expiringVehicles.length} bus
            {complianceQ.data!.expiringVehicles.length === 1 ? " has" : "es have"} Insurance, Road
            Tax, or Fitness expiring within 30 days (or already expired).
          </p>
          <Link to="/buses" className="font-bold text-primary underline">
            Review fleet docs →
          </Link>
        </div>
      )}

      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <Stat k="Seats sold" v={String(active.reduce((s, b) => s + b.seats, 0))} />
        <Stat k="Confirmed revenue" v={kwacha(revenue)} />
        <Stat k="Payments to confirm" v={String(pending)} />
        <Stat k="Trips today" v={String(todayTrips.length)} />
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`rounded-full px-4 py-2 text-sm font-bold ${tab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "new" &&
        (frozen ? (
          <div className="mt-6 rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-sm">
            <p className="flex items-center gap-2 font-bold text-destructive">
              <Lock className="size-4" /> Account frozen — trip creation disabled
            </p>
            <p className="mt-1 text-muted-foreground">
              {frozenReason === "kyc_expired"
                ? "One or more operator compliance documents have expired. Re-upload them above so Admin can re-verify your account."
                : "Upload your legal PDF documents above and wait for Admin Command Center verification before creating trips, adding staff, or onboarding buses."}
            </p>
          </div>
        ) : (
          <NewTrip
            operatorId={operatorId}
            role={role}
            drivers={drivers}
            conductors={conductors}
            dispatchers={dispatchers}
            vehicles={vehiclesQ.data ?? []}
            onGoToTeam={() => setTab("team")}
            onDone={(msg, targetTab) => {
              if (msg) toast.success(msg);
              refresh();
              setTab(targetTab ?? "trips");
            }}
          />
        ))}

      {tab === "templates" &&
        (frozen ? (
          <div className="mt-6 rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-sm">
            <p className="flex items-center gap-2 font-bold text-destructive">
              <Lock className="size-4" /> Account frozen — schedules disabled until verified
            </p>
          </div>
        ) : (
          <ScheduleTemplatesPanel
            drivers={drivers}
            conductors={conductors}
            dispatchers={dispatchers}
            vehicles={vehiclesQ.data ?? []}
            trips={trips}
            focusedTripId={focusedTripId}
            onClearFocusedTrip={() => setFocusedTripId(null)}
            onUpdateTrip={updTrip}
            onGenerated={refresh}
          />
        ))}

      {tab === "team" &&
        role === "owner" &&
        (frozen ? (
          <div className="mt-6 rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-sm">
            <p className="flex items-center gap-2 font-bold text-destructive">
              <Lock className="size-4" /> Account frozen — adding team members disabled until verified
            </p>
          </div>
        ) : (
          <TeamPanel staff={staffQ.data ?? []} onChanged={refresh} />
        ))}

      {tab === "docs" && role === "owner" && (
        <PendingVerificationDocsPanel
          approved={!frozen}
          frozenReason={frozenReason}
          onUpdated={() => {
            qc.invalidateQueries({ queryKey: ["op-own-docs"] });
            onDocsUpdated?.();
          }}
        />
      )}

      {tab === "ledger" && role === "owner" && <ReconciliationPanel />}

      {tab === "parcels" && <ParcelsPanel role={role} />}

      {tab === "trips" && (
        <DayGroupedTripsView
          trips={trips}
          bookings={active}
          expandedDayKey={expandedDayKey}
          onToggleDay={(k) => setExpandedDayKey(expandedDayKey === k ? null : k)}
          onSelectTrip={(tripId) => {
            setFocusedTripId(tripId);
            setTab("templates");
          }}
        />
      )}

      {tab === "today" && (
        <div className="mt-6 space-y-4">
          {todayTrips.length === 0 && (
            <p className="text-muted-foreground">No trips here yet.</p>
          )}
          {todayTrips.map((t) => {
            const pax = active.filter((b) => b.trip_id === t.id);
            return (
              <article key={t.id} className="rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-lg">
                      {t.origin} → {t.destination}
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 align-middle font-sans text-[11px] font-bold ${t.service_mode === "enroute_segmented"
                          ? "bg-primary/10 text-primary"
                          : "bg-muted text-muted-foreground"
                          }`}
                      >
                        {t.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
                      </span>
                      {t.schedule_template_id && (
                        <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 align-middle font-sans text-[11px] font-bold text-primary">
                          Weekly
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {day(t.depart_at)} · {time(t.depart_at)} → ETA {time(t.eta_at)} ·{" "}
                      {kwacha(t.price)} · {t.bus_type}
                      {t.bus_name ? ` · ${t.bus_name}` : ""}
                      {t.distance_km ? ` · ${t.distance_km} km` : ""}
                    </p>
                    <p className="text-sm">
                      {pax.reduce((s, b) => s + b.seats, 0)} booked + {t.seat_blocks?.length ?? 0}{" "}
                      blocked / {t.seats_total} seats
                    </p>
                    {t.gps_updated_at && (
                      <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <Navigation className="size-3.5" />
                        Telemetry ({time(t.gps_updated_at)}):{" "}
                        {t.gps_latitude?.toFixed(4)}, {t.gps_longitude?.toFixed(4)}
                        {typeof t.telemetry_speed_kmh === "number" &&
                          ` · ${Math.round(t.telemetry_speed_kmh)} km/h`}
                        {typeof t.telemetry_heading === "number" &&
                          ` · ${Math.round(t.telemetry_heading)}°`}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Pick-up:{" "}
                      {t.trip_stops
                        .filter((s) => s.kind === "pickup")
                        .map((s) => s.name)
                        .join(", ") || "—"}{" "}
                      · Drop-off:{" "}
                      {t.trip_stops
                        .filter((s) => s.kind === "dropoff")
                        .map((s) => s.name)
                        .join(", ") || "—"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Live status"
                      value={t.live_status}
                      onChange={(e) => updTrip(t.id, { live_status: e.target.value })}
                      className="rounded-xl border bg-background px-3 py-2 text-sm"
                    >
                      {LIVE_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="Delay minutes"
                      type="number"
                      min={0}
                      defaultValue={t.delay_minutes}
                      onBlur={(e) =>
                        Number(e.target.value) !== t.delay_minutes &&
                        updTrip(t.id, { delay_minutes: Number(e.target.value) })
                      }
                      className="w-24 rounded-xl border bg-background px-3 py-2 text-sm"
                      placeholder="Delay min"
                    />
                    <select
                      aria-label="Trip status"
                      value={t.status}
                      onChange={(e) => updTrip(t.id, { status: e.target.value })}
                      className="rounded-xl border bg-background px-3 py-2 text-sm"
                    >
                      <option value="scheduled">On sale</option>
                      <option value="closed">Sales closed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-xs">
                  {drivers.length > 0 && (
                    <select
                      aria-label="Assigned driver"
                      value={t.driver_user_id ?? ""}
                      onChange={(e) =>
                        updTrip(t.id, { driver_user_id: e.target.value || null })
                      }
                      className="rounded-lg border bg-background px-2.5 py-1.5"
                    >
                      <option value="">Any driver</option>
                      {drivers.map((d) => (
                        <option key={d.user_id} value={d.user_id}>
                          Driver: {d.full_name || d.phone || d.email}
                        </option>
                      ))}
                    </select>
                  )}
                  {conductors.length > 0 && (
                    <select
                      aria-label="Assigned conductor"
                      value={t.conductor_user_id ?? ""}
                      onChange={(e) =>
                        updTrip(t.id, { conductor_user_id: e.target.value || null })
                      }
                      className="rounded-lg border bg-background px-2.5 py-1.5"
                    >
                      <option value="">Any conductor</option>
                      {conductors.map((c) => (
                        <option key={c.user_id} value={c.user_id}>
                          Conductor: {c.full_name || c.phone || c.email}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveBlocksTrip(activeBlocksTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <Lock className="size-3.5" /> Seat blocks ({t.seat_blocks?.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveCommsTrip(activeCommsTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <MessageSquare className="size-3.5" /> Dispatch radio
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveManifestTrip(activeManifestTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <ClipboardList className="size-3.5" /> Passenger manifest
                  </button>
                </div>

                {activeManifestTrip === t.id && (
                  <OperatorTripManifestPanel tripId={t.id} onStopUpdated={refresh} />
                )}

                {activeBlocksTrip === t.id && (
                  <SeatBlockManager
                    tripId={t.id}
                    seatsTotal={t.seats_total}
                    seatConfig={t.seat_config}
                    blocks={t.seat_blocks ?? []}
                    onChanged={refresh}
                  />
                )}

                {activeCommsTrip === t.id && <DispatchCommsPanel tripId={t.id} />}

                {tab === "today" && pax.length > 0 && (
                  <table className="mt-4 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-muted-foreground">
                      <tr>
                        <th>Passenger</th>
                        <th>Seats</th>
                        <th>Pick-up</th>
                        <th>Paid</th>
                        <th>Boarded</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pax.map((b) => (
                        <tr key={b.id} className="border-t">
                          <td className="py-2">
                            {b.passenger_name}
                            <br />
                            <span className="text-xs text-muted-foreground">
                              {b.ticket_code} · {b.phone}
                            </span>
                          </td>
                          <td>
                            {b.seat_codes?.length ? b.seat_codes.join(", ") : b.seats}
                          </td>
                          <td>{b.pickup?.name ?? "—"}</td>
                          <td>{b.payment_status === "paid" ? "✓" : "—"}</td>
                          <td>
                            {b.status === "boarded" ? (
                              "Boarded"
                            ) : (
                              <Link to="/verify" className="underline">
                                Verify QR
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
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
          {all.map((b) => {
            const isCancelled = b.status === "cancelled";
            return (
              <article
                key={b.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 ${isCancelled ? "border-destructive/40 bg-destructive/5" : ""
                  }`}
              >
                <div>
                  <p className="font-semibold">
                    {b.passenger_name} ·{" "}
                    <a href={`tel:${b.phone}`} className="underline">
                      {b.phone}
                    </a>{" "}
                    <span
                      className={`ml-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${b.booking_channel === "dispatcher_booth"
                        ? "bg-primary/10 text-primary"
                        : "bg-secondary text-muted-foreground"
                        }`}
                    >
                      {b.booking_channel === "dispatcher_booth" ? "Dispatcher Booth" : "Online"}
                    </span>
                    {isCancelled && (
                      <span className="ml-1 inline-flex rounded-full bg-destructive px-2 py-0.5 text-[10px] font-bold uppercase text-destructive-foreground">
                        Cancelled
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {b.trips.origin} → {b.trips.destination} · {day(b.trips.depart_at)}{" "}
                    {time(b.trips.depart_at)} ·{" "}
                    {b.seat_codes?.length ? b.seat_codes.join(", ") : `${b.seats} seat(s)`} ·{" "}
                    {kwacha(b.total)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Ticket {b.ticket_code} · {paymentLabel(b.payment_method)}
                    {b.payment_ref ? ` · Ref ${b.payment_ref}` : ""} · {b.pickup?.name ?? "—"} →{" "}
                    {b.dropoff?.name ?? "—"}
                    {b.hold_expires_at && b.payment_status === "pending" && b.status === "booked"
                      ? ` · Hold expires ${time(b.hold_expires_at)}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isCancelled ? (
                    <span className="rounded-xl border border-destructive/40 bg-white px-3 py-2 text-xs font-bold text-destructive">
                      Cancelled · Seats released (read-only)
                    </span>
                  ) : (
                    <>
                      {b.payment_method === "cash" &&
                        b.payment_status === "pending" &&
                        role === "owner" &&
                        dispatchers.length > 0 ? (
                        <span
                          className="rounded-xl border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900"
                          title="Cash at boarding payments are verified directly by your Dispatcher in the Crew App"
                        >
                          Cash · Dispatcher confirms
                        </span>
                      ) : (
                        <select
                          aria-label="Payment"
                          value={b.payment_status}
                          onChange={(e) => updBooking(b.id, { payment_status: e.target.value })}
                          className="rounded-xl border bg-background px-3 py-2 text-sm"
                        >
                          <option value="pending">Payment pending</option>
                          <option value="paid">Paid</option>
                          <option value="refunded">Refunded</option>
                        </select>
                      )}
                      <select
                        aria-label="Booking status"
                        value={b.status}
                        onChange={(e) => updBooking(b.id, { status: e.target.value })}
                        className="rounded-xl border bg-background px-3 py-2 text-sm"
                      >
                        <option value="booked">Booked</option>
                        {b.status === "boarded" && <option value="boarded">Boarded</option>}
                        <option value="no_show">No-show</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

function OperatorTripManifestPanel({
  tripId,
  onStopUpdated,
}: {
  tripId: string;
  onStopUpdated: () => void;
}) {
  const [selectedStopSeq, setSelectedStopSeq] = useState<number | undefined>(undefined);
  const q = useQuery({
    queryKey: ["op-trip-manifest", tripId, selectedStopSeq ?? 0],
    refetchInterval: 20_000,
    queryFn: () => operatorService.getTripManifest(tripId, selectedStopSeq),
  });

  if (q.isLoading) return <p className="mt-3 text-xs text-muted-foreground">Loading passenger manifest…</p>;
  if (!q.data) return null;

  const { trip, stops, passengers } = q.data;
  const activeSeq = selectedStopSeq ?? trip.current_stop_sequence ?? 1;

  async function advance(event: "arrive" | "depart") {
    try {
      const res = await operatorService.advanceTripStop(tripId, activeSeq, event);
      toast.success(
        event === "arrive"
          ? `Marked arrived at Stop #${activeSeq}`
          : `Marked departed Stop #${activeSeq}${res.overstayFlagged ? ` (${res.overstayFlagged} overstay alert flagged)` : ""
          }`,
      );
      await q.refetch();
      onStopUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not advance stop");
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border bg-background p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-bold">
            Route Passenger Manifest · {trip.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
          </p>
          <p className="text-muted-foreground">
            Filter by stop to audit Due-to-Board, Onboard, Due-to-Disembark, Disembarked, and Overstay status.
          </p>
        </div>
        {stops.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeSeq}
              onChange={(e) => setSelectedStopSeq(Number(e.target.value))}
              className="rounded-lg border bg-card px-2.5 py-1 text-xs"
            >
              {stops.map((s) => (
                <option key={s.id} value={s.stop_sequence}>
                  #{s.stop_sequence} {s.name} ({s.stop_status})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => advance("arrive")}
              className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
            >
              Mark arrived
            </button>
            <button
              type="button"
              onClick={() => advance("depart")}
              className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
            >
              Mark departed
            </button>
          </div>
        )}
      </div>

      {passengers.length === 0 ? (
        <p className="text-muted-foreground">No confirmed digital tickets issued yet for this departure.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-1.5 pr-3">Seat</th>
                <th className="py-1.5 pr-3">Passenger</th>
                <th className="py-1.5 pr-3">Leg</th>
                <th className="py-1.5 pr-3">Status</th>
                <th className="py-1.5">Ref</th>
              </tr>
            </thead>
            <tbody>
              {passengers.map((p) => (
                <tr key={p.ticket_id} className="border-b last:border-0">
                  <td className="py-1.5 pr-3 font-bold">{p.seat_code}</td>
                  <td className="py-1.5 pr-3">{p.passenger_name}</td>
                  <td className="py-1.5 pr-3">
                    #{p.pickup_stop_sequence} {p.pickup_stop_name} → #{p.dropoff_stop_sequence} {p.dropoff_stop_name}
                  </td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${p.manifest_bucket === "overstay"
                        ? "bg-destructive/15 text-destructive"
                        : p.manifest_bucket === "disembarked"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-secondary text-foreground"
                        }`}
                    >
                      {p.manifest_bucket.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-1.5 font-mono">{p.ticket_code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-2xl bg-secondary p-4">
      <p className="text-xs uppercase text-muted-foreground">{k}</p>
      <p className="text-2xl font-bold">{v}</p>
    </div>
  );
}

function SeatBlockManager({
  tripId,
  seatsTotal,
  seatConfig,
  blocks,
  onChanged,
}: {
  tripId: string;
  seatsTotal: number;
  seatConfig: SeatMapConfig;
  blocks: { seat_no: number; seat_code: string; reason: string; note: string | null }[];
  onChanged: () => void;
}) {
  const [seatNo, setSeatNo] = useState(1);
  const [reason, setReason] = useState<"walk_in" | "agency" | "maintenance">("walk_in");
  const [note, setNote] = useState("");

  async function addBlock(e: React.FormEvent) {
    e.preventDefault();
    try {
      await operatorService.blockSeat(tripId, { seatNo, reason, note });
      toast.success("Seat blocked");
      setNote("");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not block seat");
    }
  }

  async function removeBlock(no: number) {
    try {
      await operatorService.unblockSeat(tripId, no);
      toast.success("Seat unblocked");
      onChanged();
    } catch {
      toast.error("Could not unblock seat");
    }
  }

  return (
    <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
      <p className="font-bold">Dynamic Seat Blocks (Walk-in / Agency / Maintenance)</p>
      <form onSubmit={addBlock} className="mt-2 flex flex-wrap gap-2">
        <select
          value={seatNo}
          onChange={(e) => setSeatNo(Number(e.target.value))}
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        >
          {Array.from({ length: seatsTotal }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {formatSeatCode(n, seatConfig)} (#{n})
            </option>
          ))}
        </select>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as "walk_in" | "agency" | "maintenance")}
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        >
          <option value="walk_in">Walk-in</option>
          <option value="agency">Agency hold</option>
          <option value="maintenance">Maintenance</option>
        </select>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note"
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
          Block seat
        </button>
      </form>
      {blocks.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {blocks.map((b) => (
            <span
              key={b.seat_no}
              className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-1 text-xs"
            >
              <strong>{b.seat_code}</strong> ({b.reason}
              {b.note ? ` · ${b.note}` : ""})
              <button
                type="button"
                onClick={() => removeBlock(b.seat_no)}
                className="font-bold text-destructive"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DispatchCommsPanel({ tripId }: { tripId: string }) {
  const [msg, setMsg] = useState("");
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["dispatch-msgs", tripId],
    refetchInterval: 10_000,
    queryFn: () => operatorService.listDispatchMessages(tripId),
  });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!msg.trim()) return;
    try {
      await operatorService.sendDispatchMessage(tripId, msg.trim());
      setMsg("");
      qc.invalidateQueries({ queryKey: ["dispatch-msgs", tripId] });
    } catch {
      toast.error("Failed to send message");
    }
  }

  return (
    <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
      <p className="font-bold">Dispatcher ↔ Bus Radio Log</p>
      <form onSubmit={send} className="mt-2 flex gap-2">
        <input
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Message driver / conductor…"
          className="flex-1 rounded-lg border bg-card px-3 py-1.5 text-xs"
        />
        <button className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground">
          Send
        </button>
      </form>
      <ul className="mt-3 max-h-40 space-y-1.5 overflow-y-auto text-xs">
        {(q.data ?? []).map((m) => (
          <li key={m.id} className="rounded bg-card px-2.5 py-1.5">
            <strong className="uppercase">{m.sender_role}</strong> ({time(m.created_at)}): {m.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamPanel({
  staff,
  onChanged,
}: {
  staff: OperatorStaffMember[];
  onChanged: () => void;
}) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"dispatcher" | "driver" | "conductor">("driver");
  const [busy, setBusy] = useState(false);
  const [lastProvisioned, setLastProvisioned] = useState<{
    fullName: string | null;
    role: string;
    phone: string | null;
    email: string | null;
    createdNewUser: boolean;
    temporaryPassword: string | null;
    emailSent: boolean;
    firebasePhoneReady: boolean;
  } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim() && !email.trim()) {
      toast.error("Enter a phone number or email address for the staff member");
      return;
    }
    setBusy(true);
    try {
      const res = await operatorService.addStaff({
        fullName: fullName.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        role,
      });
      setLastProvisioned(res);
      toast.success(
        res.createdNewUser
          ? `Added ${res.fullName || role} with 5-digit temporary PIN`
          : `Added ${res.fullName || role} to your team`,
      );
      setFullName("");
      setPhone("");
      setEmail("");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add staff member");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <form onSubmit={add} className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="size-5" /> Add team member (Owner only)
        </h2>
        <p className="text-xs text-muted-foreground">
          Add drivers, conductors, or dispatchers directly using their phone number (Firebase Phone
          OTP ready) and/or email (Brevo welcome email). New staff accounts receive a 5-digit
          temporary PIN so they can sign into the Crew App right away and update their credentials
          in Profile.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Full name (e.g. John Banda)"
            className="input"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as "dispatcher" | "driver" | "conductor")}
            className="input"
          >
            <option value="driver">Driver</option>
            <option value="conductor">Conductor</option>
            <option value="dispatcher">Dispatcher</option>
          </select>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number (e.g. 0766738617)"
            className="input"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address (optional if phone set)"
            className="input"
          />
        </div>
        <button
          disabled={busy}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
        >
          {busy ? "Adding…" : "Add staff & generate PIN"}
        </button>

        {lastProvisioned && (
          <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-50/70 p-4 text-xs space-y-1.5">
            <p className="font-bold text-emerald-950">
              {lastProvisioned.fullName || "Staff member"} ({lastProvisioned.role.toUpperCase()}) added to team
            </p>
            {lastProvisioned.temporaryPassword ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>5-digit temporary PIN:</span>
                <code className="rounded bg-white px-2.5 py-1 text-sm font-bold tracking-widest text-primary border">
                  {lastProvisioned.temporaryPassword}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(lastProvisioned.temporaryPassword ?? "");
                    toast.success("Temporary PIN copied");
                  }}
                  className="rounded border bg-white px-2 py-0.5 font-semibold text-primary"
                >
                  Copy
                </button>
              </div>
            ) : (
              <p className="text-muted-foreground">
                Existing account linked — they can sign in with their current password, Phone OTP, or Email OTP.
              </p>
            )}
            <p className="text-emerald-900">
              {lastProvisioned.emailSent
                ? `Welcome email + credentials sent via Brevo to ${lastProvisioned.email}.`
                : lastProvisioned.email
                  ? `Email (${lastProvisioned.email}) linked — configure Brevo API keys to auto-send welcome emails.`
                  : "No email entered; share the 5-digit PIN or have them use Phone OTP."}
              {lastProvisioned.phone
                ? ` Phone (${lastProvisioned.phone}) is ${lastProvisioned.firebasePhoneReady ? "ready for Firebase Phone OTP sign-in." : "enabled for 5-digit PIN sign-in."}`
                : ""}
            </p>
          </div>
        )}
      </form>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-foreground">
            Team roster &amp; weekly workload ({staff.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Change roles, pause staff on sick/annual leave, and balance weekly driving hours.
          </p>
        </div>

        {staff.map((m) => {
          const isActive = m.is_active !== false;
          const tripsCount = m.weekly_trips_count ?? 0;
          const hours = m.weekly_hours ?? 0;
          const recDays = m.recurring_days_count ?? 0;
          const dayLabels = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
          const activeDays = (m.weekly_days ?? []).map((d) => dayLabels[d] ?? "").filter(Boolean);
          const loadPct = Math.min(100, Math.round((hours / 48) * 100));
          const loadColor =
            hours >= 45 ? "bg-destructive" : hours >= 32 ? "bg-amber-500" : "bg-emerald-500";

          return (
            <div
              key={m.user_id}
              className={`rounded-2xl border bg-card p-4 text-sm transition ${isActive ? "" : "border-amber-500/40 bg-amber-50/30 opacity-85"
                }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{m.full_name || m.phone || m.email}</p>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-bold uppercase">
                      {m.role}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${isActive
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                        }`}
                    >
                      {isActive ? "Active" : "Inactive / Leave"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[m.phone, m.email].filter(Boolean).join(" · ")}
                  </p>
                </div>

                {m.role !== "owner" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Change role for ${m.full_name || m.phone || m.email}`}
                      value={m.role}
                      onChange={async (e) => {
                        const nextRole = e.target.value as "dispatcher" | "driver" | "conductor";
                        try {
                          await operatorService.updateStaff(m.user_id, { role: nextRole });
                          toast.success(`Updated role to ${nextRole}`);
                          onChanged();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not change role");
                        }
                      }}
                      className="rounded-lg border bg-background px-2.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="driver">Driver</option>
                      <option value="conductor">Conductor</option>
                      <option value="dispatcher">Dispatcher</option>
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await operatorService.updateStaff(m.user_id, { isActive: !isActive });
                          toast.success(
                            isActive
                              ? `${m.full_name || "Staff"} marked Inactive / On Leave`
                              : `${m.full_name || "Staff"} reactivated`,
                          );
                          onChanged();
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Could not update status",
                          );
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${isActive
                        ? "border-amber-500/50 text-amber-900 hover:bg-amber-50"
                        : "border-emerald-500/50 text-emerald-800 hover:bg-emerald-50"
                        }`}
                    >
                      {isActive ? "Mark Leave / Inactive" : "Reactivate"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await operatorService.removeStaff(m.user_id);
                          toast.success("Removed");
                          onChanged();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not remove");
                        }
                      }}
                      className="text-xs font-semibold text-destructive underline"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {m.role !== "owner" && (
                <div className="mt-3 space-y-1.5 border-t pt-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      This week: <strong className="text-foreground">{tripsCount}</strong> trip
                      {tripsCount === 1 ? "" : "s"} ·{" "}
                      <strong className="text-foreground">{hours}h</strong> scheduled
                      {activeDays.length > 0 ? ` (${activeDays.join(", ")})` : ""}
                      {recDays > 0 ? ` · ${recDays} recurring day${recDays === 1 ? "" : "s"}` : ""}
                    </span>
                    <span
                      className={`font-bold ${hours >= 45
                        ? "text-destructive"
                        : hours >= 32
                          ? "text-amber-700"
                          : "text-emerald-700"
                        }`}
                    >
                      {hours >= 45 ? "High load" : hours >= 32 ? "Moderate" : "Available"}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full transition-all ${loadColor}`}
                      style={{ width: `${Math.max(tripsCount > 0 ? 4 : 0, loadPct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DayGroupedTripsView({
  trips,
  bookings,
  expandedDayKey,
  onToggleDay,
  onSelectTrip,
}: {
  trips: import("@/services/operator.service").OperatorTrip[];
  bookings: import("@/services/operator.service").OperatorBooking[];
  expandedDayKey: string | null;
  onToggleDay: (k: string) => void;
  onSelectTrip: (tripId: string) => void;
}) {
  const groups = new Map<
    string,
    {
      dateKey: string;
      label: string;
      trips: typeof trips;
      upcoming: number;
      enRoute: number;
      arrived: number;
    }
  >();

  for (const t of trips) {
    const dateKey = new Date(t.depart_at).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
    let g = groups.get(dateKey);
    if (!g) {
      g = {
        dateKey,
        label: day(t.depart_at),
        trips: [],
        upcoming: 0,
        enRoute: 0,
        arrived: 0,
      };
      groups.set(dateKey, g);
    }
    g.trips.push(t);
    const fms = t.fms_status ?? "";
    if (fms === "ARRIVED" || t.live_status === "arrived") {
      g.arrived += 1;
    } else if (fms === "EN_ROUTE" || t.live_status === "departed") {
      g.enRoute += 1;
    } else {
      g.upcoming += 1;
    }
  }

  const dayCards = [...groups.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  return (
    <div className="mt-6 space-y-4">
      {dayCards.length === 0 && <p className="text-muted-foreground">No trips scheduled yet.</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {dayCards.map((g) => {
          const isOpen = expandedDayKey === g.dateKey;
          return (
            <button
              key={g.dateKey}
              type="button"
              onClick={() => onToggleDay(g.dateKey)}
              className={`rounded-2xl border p-4 text-left transition ${isOpen ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card hover:border-accent"
                }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-display text-lg font-semibold">{g.label}</p>
                <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">
                  {g.trips.length} trip{g.trips.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-xl bg-background p-2">
                  <p className="text-muted-foreground">Total</p>
                  <p className="text-base font-bold">{g.trips.length}</p>
                </div>
                <div className="rounded-xl bg-background p-2">
                  <p className="text-muted-foreground">Upcoming</p>
                  <p className="text-base font-bold text-primary">{g.upcoming}</p>
                </div>
                <div className="rounded-xl bg-background p-2">
                  <p className="text-muted-foreground">En route</p>
                  <p className="text-base font-bold text-accent">{g.enRoute}</p>
                </div>
                <div className="rounded-xl bg-background p-2">
                  <p className="text-muted-foreground">Arrived</p>
                  <p className="text-base font-bold text-emerald-700">{g.arrived}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {expandedDayKey && groups.has(expandedDayKey) && (
        <div className="space-y-2 rounded-2xl border bg-card p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold">
              Departures on {groups.get(expandedDayKey)!.label}
            </h3>
            <span className="text-xs text-muted-foreground">
              Click any trip to open &amp; edit in Schedules
            </span>
          </div>
          <div className="divide-y">
            {groups.get(expandedDayKey)!.trips.map((t) => {
              const bookedSeats = bookings
                .filter((b) => b.trip_id === t.id)
                .reduce((sum, b) => sum + b.seats, 0);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTrip(t.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 py-3 text-left text-sm transition hover:bg-muted/40 px-2 rounded-lg"
                >
                  <div>
                    <p className="font-semibold">
                      {time(t.depart_at)} → {time(t.eta_at)} · {t.origin} → {t.destination}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t.bus_name || "No plate"} ({t.bus_type}) · Driver:{" "}
                      {t.driver_name || "Unassigned"} · {bookedSeats}/{t.seats_total} seats
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span className="rounded-full bg-secondary px-2.5 py-0.5">
                      {LIVE_STATUSES.find((status) => status.value === t.live_status)?.label ?? t.live_status}
                    </span>
                    <span className="text-primary underline">Manage →</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const WEEKDAY_FULL = [
  { n: 1, name: "Monday" },
  { n: 2, name: "Tuesday" },
  { n: 3, name: "Wednesday" },
  { n: 4, name: "Thursday" },
  { n: 5, name: "Friday" },
  { n: 6, name: "Saturday" },
  { n: 7, name: "Sunday" },
] as const;

function ScheduleTemplatesPanel({
  drivers,
  conductors,
  dispatchers,
  vehicles,
  trips,
  focusedTripId,
  onClearFocusedTrip,
  onUpdateTrip,
  onGenerated,
}: {
  drivers: OperatorStaffMember[];
  conductors: OperatorStaffMember[];
  dispatchers: OperatorStaffMember[];
  vehicles: import("@/services/operator.service").FmsVehicle[];
  trips: import("@/services/operator.service").OperatorTrip[];
  focusedTripId: string | null;
  onClearFocusedTrip: () => void;
  onUpdateTrip: (
    id: string,
    patch: {
      live_status?: string;
      delay_minutes?: number;
      status?: string;
      driver_user_id?: string | null;
      conductor_user_id?: string | null;
      origin_dispatcher_id?: string | null;
      destination_dispatcher_id?: string | null;
      vehicle_id?: string | null;
      bus_name?: string | null;
      bus_type?: string | null;
    },
  ) => Promise<void>;
  onGenerated: () => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["op-templates"],
    queryFn: () => operatorService.listTemplates(),
  });
  const [selectedTplId, setSelectedTplId] = useState<string | null>(null);
  const [dayDrafts, setDayDrafts] = useState<
    Record<
      number,
      {
        active: boolean;
        driverUserId: string;
        conductorUserId: string;
        vehicleId: string;
        busName: string;
        busType: string;
      }
    >
  >({});
  const [swapVehicleId, setSwapVehicleId] = useState("");
  const [swapReason, setSwapReason] = useState("MECHANICAL_ISSUE");
  const [showFocusedSeatBlocks, setShowFocusedSeatBlocks] = useState(false);
  const [showFocusedComms, setShowFocusedComms] = useState(false);
  const [showFocusedManifest, setShowFocusedManifest] = useState(false);
  const [busPickerTarget, setBusPickerTarget] = useState<{
    template: import("@/services/operator.service").ScheduleTemplate;
    dayOfWeek: number;
    dayName: string;
  } | null>(null);

  const focusedTrip = focusedTripId ? trips.find((t) => t.id === focusedTripId) : null;
  const focusedCrewAvailQ = useQuery({
    queryKey: ["crew-avail-trip", focusedTrip?.id, focusedTrip?.depart_at, focusedTrip?.eta_at],
    enabled: Boolean(focusedTrip),
    queryFn: () =>
      operatorService.getStaffAvailability({
        departAt: focusedTrip!.depart_at,
        etaAt: focusedTrip!.eta_at,
        excludeTripId: focusedTrip!.id,
      }),
  });
  const focusedConflicts = focusedCrewAvailQ.data?.conflicts ?? {};

  function openTemplate(tpl: import("@/services/operator.service").ScheduleTemplate) {
    if (selectedTplId === tpl.id) {
      setSelectedTplId(null);
      return;
    }
    const next: typeof dayDrafts = {};
    for (const d of WEEKDAY_FULL) {
      const existing = tpl.day_assignments?.find((a) => a.day_of_week === d.n);
      const isEnabledDay = tpl.days_of_week.includes(d.n);
      next[d.n] = {
        active: existing ? existing.active : isEnabledDay,
        driverUserId: existing?.driver_user_id ?? "",
        conductorUserId: existing?.conductor_user_id ?? "",
        vehicleId: existing?.vehicle_id ?? "",
        busName: existing?.bus_name ?? tpl.bus_name ?? "",
        busType: existing?.bus_type ?? tpl.bus_type,
      };
    }
    setDayDrafts(next);
    setSelectedTplId(tpl.id);
  }

  async function saveDayCard(templateId: string, dayOfWeek: number) {
    const draft = dayDrafts[dayOfWeek];
    if (!draft) return;
    try {
      const res = await operatorService.updateTemplateDay(templateId, dayOfWeek, {
        active: draft.active,
        driverUserId: draft.driverUserId || null,
        conductorUserId: draft.conductorUserId || null,
        vehicleId: draft.vehicleId || null,
        busName: draft.busName.trim() || null,
        busType: draft.busType || null,
      });
      toast.success(
        `Saved day rotation${res.updatedFutureTrips ? ` (${res.updatedFutureTrips} upcoming trips updated)` : ""}`,
      );
      qc.invalidateQueries({ queryKey: ["op-templates"] });
      onGenerated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update weekday rotation");
    }
  }

  async function toggleActivate(tpl: import("@/services/operator.service").ScheduleTemplate) {
    const nextPub = !tpl.published;
    try {
      const res = await operatorService.activateTemplate(tpl.id, nextPub);
      toast.success(
        nextPub
          ? `Schedule flagged ACTIVE (${res.activatedTrips} departures now live for Travellers & Crew)`
          : "Schedule paused to Draft (hidden from Travellers)",
      );
      qc.invalidateQueries({ queryKey: ["op-templates"] });
      onGenerated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Activation failed");
    }
  }

  return (
    <div className="mt-6 space-y-6">
      {focusedTrip && (
        <section className="space-y-4 rounded-2xl border-2 border-primary bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase text-primary">Selected Departure Editor</p>
              <h2 className="font-display text-xl font-semibold">
                {focusedTrip.origin} → {focusedTrip.destination} · {day(focusedTrip.depart_at)}{" "}
                {time(focusedTrip.depart_at)}
              </h2>
              <p className="text-xs text-muted-foreground">
                Plate: {focusedTrip.bus_name || "Unassigned"} · {focusedTrip.bus_type} · FMS:{" "}
                <strong>{focusedTrip.fms_status}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={onClearFocusedTrip}
              className="rounded-full border px-3 py-1 text-xs font-semibold"
            >
              Close trip editor
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="font-semibold">
              Driver
              <select
                value={focusedTrip.driver_user_id ?? ""}
                onChange={(e) => onUpdateTrip(focusedTrip.id, { driver_user_id: e.target.value || null })}
                className="input mt-1"
              >
                <option value="">Unassigned</option>
                {drivers.map((d) => {
                  const cf = focusedConflicts[d.user_id];
                  const isCurrent = focusedTrip.driver_user_id === d.user_id;
                  return (
                    <option key={d.user_id} value={d.user_id} disabled={Boolean(cf && !isCurrent)}>
                      {d.full_name || d.phone || d.email}
                      {cf && !isCurrent ? ` — ${cf.label}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="font-semibold">
              Conductor
              <select
                value={focusedTrip.conductor_user_id ?? ""}
                onChange={(e) =>
                  onUpdateTrip(focusedTrip.id, { conductor_user_id: e.target.value || null })
                }
                className="input mt-1"
              >
                <option value="">None (Driver scans QR)</option>
                {conductors.map((c) => {
                  const cf = focusedConflicts[c.user_id];
                  const isCurrent = focusedTrip.conductor_user_id === c.user_id;
                  return (
                    <option key={c.user_id} value={c.user_id} disabled={Boolean(cf && !isCurrent)}>
                      {c.full_name || c.phone || c.email}
                      {cf && !isCurrent ? ` — ${cf.label}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="font-semibold">
              Live status
              <select
                value={focusedTrip.live_status}
                onChange={(e) => onUpdateTrip(focusedTrip.id, { live_status: e.target.value })}
                className="input mt-1"
              >
                {LIVE_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="font-semibold">
              Visibility
              <select
                value={focusedTrip.status}
                onChange={(e) => onUpdateTrip(focusedTrip.id, { status: e.target.value })}
                className="input mt-1"
              >
                <option value="draft">Draft (Hidden)</option>
                <option value="scheduled">Active / On sale</option>
                <option value="closed">Sales closed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label className="font-semibold">
              Delay (minutes)
              <input
                type="number"
                min={0}
                defaultValue={focusedTrip.delay_minutes}
                onBlur={(e) =>
                  Number(e.target.value) !== focusedTrip.delay_minutes &&
                  onUpdateTrip(focusedTrip.id, { delay_minutes: Number(e.target.value) })
                }
                className="input mt-1"
              />
            </label>
            <label className="font-semibold">
              Bus plate / name
              <input
                defaultValue={focusedTrip.bus_name ?? ""}
                onBlur={(e) =>
                  e.target.value !== (focusedTrip.bus_name ?? "") &&
                  onUpdateTrip(focusedTrip.id, { bus_name: e.target.value.trim() || null })
                }
                className="input mt-1"
              />
            </label>
            <label className="font-semibold">
              Bus type
              <input
                defaultValue={focusedTrip.bus_type ?? ""}
                onBlur={(e) =>
                  e.target.value !== (focusedTrip.bus_type ?? "") &&
                  onUpdateTrip(focusedTrip.id, { bus_type: e.target.value.trim() || null })
                }
                className="input mt-1"
              />
            </label>
            <label className="font-semibold">
              Origin Dispatcher
              <select
                value={focusedTrip.origin_dispatcher_id ?? ""}
                onChange={(e) =>
                  onUpdateTrip(focusedTrip.id, { origin_dispatcher_id: e.target.value || null })
                }
                className="input mt-1"
              >
                <option value="">Unassigned (any dispatcher)</option>
                {dispatchers.map((dp) => (
                  <option key={dp.user_id} value={dp.user_id}>
                    {dp.full_name || dp.phone || dp.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="font-semibold">
              Destination Dispatcher (after halfway)
              <select
                value={focusedTrip.destination_dispatcher_id ?? ""}
                onChange={(e) =>
                  onUpdateTrip(focusedTrip.id, { destination_dispatcher_id: e.target.value || null })
                }
                className="input mt-1"
              >
                <option value="">Unassigned (any dispatcher)</option>
                {dispatchers.map((dp) => (
                  <option key={dp.user_id} value={dp.user_id}>
                    {dp.full_name || dp.phone || dp.email}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2 border-t pt-3 text-xs">
            <button
              type="button"
              onClick={() => setShowFocusedSeatBlocks((v) => !v)}
              className="rounded-lg border px-3 py-2 font-semibold"
            >
              <Lock className="mr-1 inline size-3.5" /> Seat blocks ({focusedTrip.seat_blocks?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setShowFocusedComms((v) => !v)}
              className="rounded-lg border px-3 py-2 font-semibold"
            >
              <MessageSquare className="mr-1 inline size-3.5" /> Dispatch radio
            </button>
            <button
              type="button"
              onClick={() => setShowFocusedManifest((v) => !v)}
              className="rounded-lg border px-3 py-2 font-semibold"
            >
              <ClipboardList className="mr-1 inline size-3.5" /> Passenger manifest
            </button>
          </div>
          {showFocusedManifest && (
            <OperatorTripManifestPanel tripId={focusedTrip.id} onStopUpdated={onGenerated} />
          )}
          {showFocusedSeatBlocks && (
            <SeatBlockManager
              tripId={focusedTrip.id}
              seatsTotal={focusedTrip.seats_total}
              seatConfig={focusedTrip.seat_config}
              blocks={focusedTrip.seat_blocks ?? []}
              onChanged={onGenerated}
            />
          )}
          {showFocusedComms && <DispatchCommsPanel tripId={focusedTrip.id} />}

          {vehicles.length > 0 && (
            <div className="flex flex-wrap items-end gap-2 border-t pt-3 text-xs">
              <label className="font-semibold">
                Atomic Bus Swap (transfers all booked seats cleanly)
                <select
                  value={swapVehicleId}
                  onChange={(e) => setSwapVehicleId(e.target.value)}
                  className="input mt-1 w-56"
                >
                  <option value="">Choose replacement bus…</option>
                  {vehicles
                    .filter((v) => v.fleet_status !== "IN_MAINTENANCE" && v.id !== focusedTrip.vehicle_id)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.registration_no} · {v.make_model || v.bus_type} ({v.seats_total} seats)
                      </option>
                    ))}
                </select>
              </label>
              <input
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
                placeholder="Reason code (e.g. MAINTENANCE)"
                className="input w-48"
              />
              <button
                type="button"
                disabled={!swapVehicleId}
                onClick={async () => {
                  try {
                    const res = await operatorService.swapTripBus(focusedTrip.id, {
                      newVehicleId: swapVehicleId,
                      reasonCode: swapReason || "BUS_SWAP",
                    });
                    toast.success(`Bus swapped atomically to ${res.swappedToPlate}`);
                    setSwapVehicleId("");
                    onGenerated();
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not swap bus");
                  }
                }}
                className="rounded-xl bg-accent px-4 py-2 font-bold text-accent-foreground disabled:opacity-50"
              >
                Swap Bus
              </button>
            </div>
          )}
        </section>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Permanent Weekly Routes (Click to assign Mon–Sun crew &amp; buses)</h2>
            <p className="text-xs text-muted-foreground">
              Click any permanent route card to configure each weekday&apos;s driver, conductor, and bus plate/type, then flag it Active so it goes live to Travellers and Crew.
            </p>
          </div>
        </div>

        {(q.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">
            No permanent routes yet. Use <strong>+ New trip → Permanent fixed weekly route</strong> to create one.
          </p>
        )}

        {(q.data ?? []).map((tpl) => {
          const isExpanded = selectedTplId === tpl.id;
          return (
            <div key={tpl.id} className="rounded-2xl border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openTemplate(tpl)}
                  className="text-left flex-1"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-display text-lg font-semibold">
                      {tpl.origin} → {tpl.destination} · {tpl.depart_time_local} ({tpl.duration_minutes} min)
                    </p>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${tpl.published
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                        }`}
                    >
                      {tpl.published ? "ACTIVE (Live)" : "DRAFT (Assign weekdays & activate)"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {kwacha(tpl.price)} · {tpl.bus_type} · {tpl.seats_total} seats · Click to expand Mon–Sun rotation cards
                  </p>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openTemplate(tpl)}
                    className="rounded-xl border px-3 py-2 text-xs font-semibold"
                  >
                    {isExpanded ? "Hide Mon–Sun" : "Edit Mon–Sun Crew"}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleActivate(tpl)}
                    className={`rounded-xl px-4 py-2 text-xs font-bold ${tpl.published
                      ? "border bg-background text-foreground"
                      : "bg-primary text-primary-foreground"
                      }`}
                  >
                    {tpl.published ? "Pause Schedule" : "Flag Active (Publish)"}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
                  {WEEKDAY_FULL.map((wd) => {
                    const draft = dayDrafts[wd.n] ?? {
                      active: false,
                      driverUserId: "",
                      conductorUserId: "",
                      vehicleId: "",
                      busName: tpl.bus_name ?? "",
                      busType: tpl.bus_type,
                    };
                    return (
                      <div
                        key={wd.n}
                        className={`space-y-2 rounded-xl border p-3 text-xs ${draft.active ? "bg-background" : "bg-muted/40 opacity-70"
                          }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold">{wd.name}</span>
                          <label className="inline-flex items-center gap-1 font-semibold">
                            <input
                              type="checkbox"
                              checked={draft.active}
                              onChange={(e) =>
                                setDayDrafts({
                                  ...dayDrafts,
                                  [wd.n]: { ...draft, active: e.target.checked },
                                })
                              }
                            />{" "}
                            Runs
                          </label>
                        </div>

                        <select
                          value={draft.driverUserId}
                          onChange={(e) =>
                            setDayDrafts({
                              ...dayDrafts,
                              [wd.n]: { ...draft, driverUserId: e.target.value },
                            })
                          }
                          className="input"
                        >
                          <option value="">Select driver…</option>
                          {drivers.map((d) => (
                            <option key={d.user_id} value={d.user_id}>
                              Driver: {d.full_name || d.phone || d.email}
                            </option>
                          ))}
                        </select>

                        <select
                          value={draft.conductorUserId}
                          onChange={(e) =>
                            setDayDrafts({
                              ...dayDrafts,
                              [wd.n]: { ...draft, conductorUserId: e.target.value },
                            })
                          }
                          className="input"
                        >
                          <option value="">Conductor (optional)</option>
                          {conductors.map((c) => (
                            <option key={c.user_id} value={c.user_id}>
                              Conductor: {c.full_name || c.phone || c.email}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            setBusPickerTarget({
                              template: tpl,
                              dayOfWeek: wd.n,
                              dayName: wd.name,
                            })
                          }
                          className={`input flex w-full items-center justify-between gap-2 text-left transition hover:border-primary ${draft.busName ? "font-semibold text-foreground" : "text-muted-foreground"
                            }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                            <BusFront className="size-3.5 shrink-0 text-primary" />
                            <span className="truncate">
                              {draft.busName || "Select bus plate…"}
                            </span>
                          </span>
                          <span className="shrink-0 text-[10px] font-bold uppercase text-primary">
                            Pick
                          </span>
                        </button>
                        <input
                          value={draft.busType}
                          readOnly
                          placeholder="Bus make / type (auto-filled)"
                          className="input bg-muted/40 text-muted-foreground"
                        />

                        <button
                          type="button"
                          onClick={() => saveDayCard(tpl.id, wd.n)}
                          className="w-full rounded-lg bg-primary py-1.5 font-bold text-primary-foreground"
                        >
                          Save {wd.name.slice(0, 3)}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {busPickerTarget && (
        <BusPickerModal
          template={busPickerTarget.template}
          dayOfWeek={busPickerTarget.dayOfWeek}
          dayName={busPickerTarget.dayName}
          selectedVehicleId={dayDrafts[busPickerTarget.dayOfWeek]?.vehicleId ?? ""}
          selectedPlate={dayDrafts[busPickerTarget.dayOfWeek]?.busName ?? ""}
          onClose={() => setBusPickerTarget(null)}
          onClear={() => {
            const wdNum = busPickerTarget.dayOfWeek;
            const existing = dayDrafts[wdNum];
            if (existing) {
              setDayDrafts({
                ...dayDrafts,
                [wdNum]: {
                  ...existing,
                  vehicleId: "",
                  busName: "",
                  busType: busPickerTarget.template.bus_type,
                },
              });
            }
            setBusPickerTarget(null);
          }}
          onSelect={(bus) => {
            const wdNum = busPickerTarget.dayOfWeek;
            const existing = dayDrafts[wdNum] ?? {
              active: true,
              driverUserId: "",
              conductorUserId: "",
              vehicleId: "",
              busName: "",
              busType: busPickerTarget.template.bus_type,
            };
            setDayDrafts({
              ...dayDrafts,
              [wdNum]: {
                ...existing,
                vehicleId: bus.id,
                busName: bus.registration_no,
                busType: bus.make_model || bus.bus_type,
              },
            });
            toast.success(`${bus.registration_no} selected for ${busPickerTarget.dayName}`);
            setBusPickerTarget(null);
          }}
        />
      )}
    </div>
  );
}

function BusPickerModal({
  template,
  dayOfWeek,
  dayName,
  selectedVehicleId,
  selectedPlate,
  onClose,
  onClear,
  onSelect,
}: {
  template: import("@/services/operator.service").ScheduleTemplate;
  dayOfWeek: number;
  dayName: string;
  selectedVehicleId: string;
  selectedPlate: string;
  onClose: () => void;
  onClear: () => void;
  onSelect: (bus: import("@/services/operator.service").FmsVehicleAvailability) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "available" | "conflict" | "maintenance">("all");

  const availQ = useQuery({
    queryKey: [
      "op-fms-availability",
      template.id,
      dayOfWeek,
      template.depart_time_local,
      template.duration_minutes,
    ],
    queryFn: () =>
      operatorService.listFmsVehiclesForWindow({
        dayOfWeek,
        departTimeLocal: template.depart_time_local,
        durationMinutes: template.duration_minutes,
        excludeTemplateId: template.id,
      }),
    staleTime: 5_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows = availQ.data ?? [];
  const availableCount = rows.filter((b) => b.window_available).length;
  const conflictCount = rows.filter(
    (b) => !b.window_available && b.window_conflict_kind !== "maintenance",
  ).length;
  const maintCount = rows.filter((b) => b.window_conflict_kind === "maintenance").length;

  const q = search.trim().toLowerCase();
  const filtered = rows.filter((b) => {
    const matchesSearch =
      !q ||
      b.registration_no.toLowerCase().includes(q) ||
      (b.make_model ?? "").toLowerCase().includes(q) ||
      b.bus_type.toLowerCase().includes(q) ||
      (b.current_terminal_code ?? "").toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (filter === "available") return b.window_available;
    if (filter === "conflict")
      return !b.window_available && b.window_conflict_kind !== "maintenance";
    if (filter === "maintenance") return b.window_conflict_kind === "maintenance";
    return true;
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bus-picker-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b bg-secondary/40 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase text-primary">Fleet Bus Selector (FMS)</p>
            <h3 id="bus-picker-title" className="font-display text-2xl font-semibold">
              Choose bus for {dayName}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {template.origin} → {template.destination} · {template.depart_time_local} (
              {template.duration_minutes} min) · Includes 30-min turnaround conflict check
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bus selector"
            className="rounded-full border bg-background p-2 text-muted-foreground transition hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b px-6 py-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search plate, make/model, or terminal…"
              className="input w-full pl-9 text-sm"
              autoFocus
            />
          </div>
          {(
            [
              ["all", `All (${rows.length})`],
              ["available", `Available (${availableCount})`],
              ["conflict", `Booked (${conflictCount})`],
              ["maintenance", `Maintenance (${maintCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${filter === key
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:border-primary/50"
                }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {availQ.isLoading && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Checking fleet availability for {dayName}…
            </p>
          )}
          {availQ.isError && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              Could not load fleet availability:{" "}
              {availQ.error instanceof Error ? availQ.error.message : "Unknown error"}
            </div>
          )}
          {!availQ.isLoading && !availQ.isError && rows.length === 0 && (
            <div className="rounded-2xl border border-dashed bg-background p-10 text-center">
              <BusFront className="mx-auto size-10 text-muted-foreground" />
              <p className="mt-3 font-semibold">No buses registered in your FMS yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Register your fleet manually or upload a CSV/XLSX sheet first so you can assign buses here.
              </p>
              <Link
                to="/buses"
                onClick={onClose}
                className="mt-4 inline-flex items-center rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
              >
                Go to Fleet Onboarding →
              </Link>
            </div>
          )}
          {!availQ.isLoading && !availQ.isError && rows.length > 0 && filtered.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No buses match your search or filter.
            </p>
          )}

          {!availQ.isLoading && !availQ.isError && filtered.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((bus) => {
                const isSelected =
                  selectedVehicleId === bus.id ||
                  (!selectedVehicleId &&
                    selectedPlate &&
                    selectedPlate.toUpperCase() === bus.registration_no.toUpperCase());
                const isMaint = bus.window_conflict_kind === "maintenance";
                const isBlocked = !bus.window_available;
                const kmSinceSvc = Math.max(
                  0,
                  bus.current_odometer_km - bus.last_service_odometer_km,
                );
                const svcPct = Math.min(
                  100,
                  Math.round((kmSinceSvc / Math.max(1, bus.service_interval_km)) * 100),
                );

                return (
                  <button
                    key={bus.id}
                    type="button"
                    disabled={isBlocked}
                    onClick={() => onSelect(bus)}
                    className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${isSelected
                      ? "border-2 border-primary bg-primary/5 ring-2 ring-primary/20"
                      : isBlocked
                        ? "cursor-not-allowed bg-muted/40 opacity-70"
                        : "bg-background hover:border-primary hover:bg-primary/5 hover:shadow-md"
                      }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-secondary p-1.5 text-primary">
                            <BusFront className="size-4" />
                          </span>
                          <div>
                            <p className="font-display text-lg font-bold leading-tight">
                              {bus.registration_no}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {bus.make_model || bus.bus_type}
                            </p>
                          </div>
                        </div>
                        {isMaint ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-destructive">
                            <Wrench className="size-3" /> Maint
                          </span>
                        ) : isBlocked ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                            <AlertTriangle className="size-3" /> Booked
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                            <CheckCircle2 className="size-3" /> Available
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span>
                          <strong>{bus.seats_total}</strong> seats ({bus.seat_layout})
                        </span>
                        {bus.current_terminal_code && (
                          <span>
                            Terminal: <strong>{bus.current_terminal_code}</strong>
                          </span>
                        )}
                        <span>{bus.current_odometer_km.toLocaleString()} km</span>
                      </div>

                      {bus.window_conflict_reason ? (
                        <p
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${isMaint
                            ? "bg-destructive/10 text-destructive"
                            : "bg-amber-50 text-amber-900"
                            }`}
                        >
                          {bus.window_conflict_reason}
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Fleet status: <strong>{bus.fleet_status.replace(/_/g, " ")}</strong>
                        </p>
                      )}
                    </div>

                    <div className="mt-3 space-y-1 border-t pt-2.5 text-[10px]">
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>Service health</span>
                        <span className={svcPct >= 90 ? "font-bold text-destructive" : ""}>
                          {svcPct}% used
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full ${svcPct >= 90
                            ? "bg-destructive"
                            : svcPct >= 70
                              ? "bg-amber-500"
                              : "bg-primary"
                            }`}
                          style={{ width: `${svcPct}%` }}
                        />
                      </div>
                      {isSelected && (
                        <p className="pt-1 font-bold text-primary">Currently selected</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-secondary/30 px-6 py-3 text-xs">
          <span className="text-muted-foreground">
            Click any <strong>Available</strong> bus card to insert its plate &amp; model into{" "}
            <strong>{dayName}</strong>.
          </span>
          <div className="flex items-center gap-2">
            {(selectedVehicleId || selectedPlate) && (
              <button
                type="button"
                onClick={onClear}
                className="rounded-lg border bg-background px-3 py-1.5 font-semibold text-muted-foreground hover:text-foreground"
              >
                Clear selection
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-secondary px-3 py-1.5 font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReconciliationPanel() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const q = useQuery({
    queryKey: ["op-reconciliation", from, to],
    queryFn: () => operatorService.getReconciliation(from || undefined, to || undefined),
  });

  const s = q.data?.summary;

  return (
    <div className="mt-6 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          <label className="flex flex-col gap-1">
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input" />
          </label>
          <label className="flex flex-col gap-1">
            To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input" />
          </label>
        </div>
        <a
          href={`/api/v1/operator/reconciliation/csv${from || to ? `?from=${from}&to=${to}` : ""}`}
          className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-semibold"
        >
          <Download className="size-4" /> Export CSV ledger
        </a>
      </div>

      {s && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat k="Mobile Money confirmed" v={kwacha(s.mobileMoneyConfirmed)} />
            <Stat k="Cash at boarding" v={kwacha(s.cashCollected)} />
            <Stat k={`Platform fee (${s.platformFeePct}%)`} v={kwacha(s.platformCommission)} />
            <Stat k="Net Mobile Money payout" v={kwacha(s.netOperatorPayout)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat
              k={`Online bookings (${s.onlineCount ?? 0})`}
              v={kwacha(s.onlineTotal ?? 0)}
            />
            <Stat
              k={`Dispatcher booth sales (${s.dispatcherCount ?? 0})`}
              v={kwacha(s.dispatcherTotal ?? 0)}
            />
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-secondary uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Ref</th>
              <th className="p-3">Passenger</th>
              <th className="p-3">Channel</th>
              <th className="p-3">Route</th>
              <th className="p-3">Method</th>
              <th className="p-3">Status</th>
              <th className="p-3">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.entries ?? []).map((e) => (
              <tr key={e.booking_id} className="border-t">
                <td className="p-3 font-semibold">{e.ticket_code}</td>
                <td className="p-3">{e.passenger_name}</td>
                <td className="p-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${e.booking_channel === "dispatcher_booth"
                      ? "bg-primary/10 text-primary"
                      : "bg-secondary text-muted-foreground"
                      }`}
                  >
                    {e.booking_channel === "dispatcher_booth"
                      ? `Booth${e.booked_by_name ? ` (${e.booked_by_name})` : ""}`
                      : "Online"}
                  </span>
                </td>
                <td className="p-3">
                  {e.origin} → {e.destination}
                </td>
                <td className="p-3">{paymentLabel(e.payment_method)}</td>
                <td className="p-3">{e.payment_status} / {e.status}</td>
                <td className="p-3 font-semibold">{kwacha(e.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ParcelsPanel({ role }: { role: "owner" | "dispatcher" }) {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("");

  const financeQ = useQuery({
    queryKey: ["op-parcel-finance"],
    queryFn: () => parcelsService.getFinance(),
  });
  const listQ = useQuery({
    queryKey: ["op-parcels", statusFilter],
    queryFn: () => parcelsService.listStaff(statusFilter ? { status: statusFilter } : undefined),
  });

  const fin = financeQ.data;
  const parcels = listQ.data ?? [];

  async function resolveLatestException(trackingCode: string) {
    try {
      const detail = await parcelsService.getStaffByCode(trackingCode);
      const open = detail.exceptions.find((e) => e.status !== "resolved");
      if (!open) {
        toast.info("No open exceptions found for this parcel.");
        return;
      }
      const note = window.prompt(`Resolution notes for ${trackingCode}:`);
      if (!note?.trim()) return;
      await parcelsService.resolveException(open.id, {
        status: "resolved",
        resolutionNotes: note.trim(),
      });
      toast.success(`Exception resolved for ${trackingCode}`);
      qc.invalidateQueries({ queryKey: ["op-parcels"] });
      qc.invalidateQueries({ queryKey: ["op-parcel-finance"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not resolve exception");
    }
  }

  return (
    <div className="mt-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Package className="size-5 text-primary" /> Parcel Delivery &amp; COD Ledger
          </h2>
          <p className="text-xs text-muted-foreground">
            Track parcels bound to your buses, monitor cash-on-delivery collections, and resolve
            exceptions ({role === "owner" ? "Owner view" : "Dispatcher view"}).
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border bg-card px-3 py-2 text-xs"
        >
          <option value="">All statuses</option>
          <option value="created">Created (awaiting load)</option>
          <option value="loaded">Loaded on bus</option>
          <option value="in_transit">In transit</option>
          <option value="arrived">Arrived</option>
          <option value="ready_for_pickup">Ready for pickup</option>
          <option value="picked_up">Picked up</option>
          <option value="exception">Open exceptions</option>
        </select>
      </div>

      {fin && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat k={`Parcel revenue (${fin.totalParcels})`} v={kwacha(fin.totalRevenue)} />
          <Stat k="COD collected" v={kwacha(fin.codCollected)} />
          <Stat k="COD pending" v={kwacha(fin.codPending)} />
          <Stat k="Open exceptions" v={String(fin.openExceptions)} />
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-secondary uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Tracking Code</th>
              <th className="p-3">Route</th>
              <th className="p-3">Receiver</th>
              <th className="p-3">Payment</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {listQ.isLoading && (
              <tr>
                <td colSpan={6} className="p-4 text-muted-foreground">
                  Loading parcels…
                </td>
              </tr>
            )}
            {!listQ.isLoading && parcels.length === 0 && (
              <tr>
                <td colSpan={6} className="p-4 text-center text-muted-foreground">
                  No parcels recorded yet. Dispatchers can book parcels from the Crew App Parcels
                  tab.
                </td>
              </tr>
            )}
            {parcels.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="p-3 font-mono font-bold text-primary">{p.tracking_code}</td>
                <td className="p-3">
                  {p.origin_terminal} → {p.destination_terminal}
                  <br />
                  <span className="text-[11px] text-muted-foreground">
                    {p.bus_name || p.bus_type || "Unbound"} · {p.weight_kg} kg
                  </span>
                </td>
                <td className="p-3">
                  {p.receiver_name}
                  <br />
                  <span className="text-[11px] text-muted-foreground">{p.receiver_phone}</span>
                </td>
                <td className="p-3">
                  {p.payment_model === "sender_pays" ? "Sender paid" : "COD"} ·{" "}
                  <strong>{kwacha(p.cod_amount ?? p.fee_amount)}</strong>
                  <br />
                  <span className="text-[10px] uppercase text-muted-foreground">
                    {p.payment_status}
                  </span>
                </td>
                <td className="p-3">
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">
                    {p.status.replace(/_/g, " ")}
                  </span>
                </td>
                <td className="p-3">
                  {p.status === "exception" && (
                    <button
                      type="button"
                      onClick={() => resolveLatestException(p.tracking_code)}
                      className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground"
                    >
                      Resolve
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Stop = { kind: "pickup" | "dropoff"; name: string; time: string };

const WEEKDAYS = [
  { n: 1, short: "Mon" },
  { n: 2, short: "Tue" },
  { n: 3, short: "Wed" },
  { n: 4, short: "Thu" },
  { n: 5, short: "Fri" },
  { n: 6, short: "Sat" },
  { n: 7, short: "Sun" },
] as const;

function NewTrip({
  operatorId,
  role,
  drivers,
  conductors,
  dispatchers,
  vehicles,
  onGoToTeam,
  onDone,
}: {
  operatorId: string;
  role: "owner" | "dispatcher";
  drivers: OperatorStaffMember[];
  conductors: OperatorStaffMember[];
  dispatchers: OperatorStaffMember[];
  vehicles: import("@/services/operator.service").FmsVehicle[];
  onGoToTeam: () => void;
  onDone: (message?: string, nextTab?: DashTab) => void;
}) {
  const [serviceMode, setServiceMode] = useState<"direct_express" | "enroute_segmented">("direct_express");
  const [scheduleMode, setScheduleMode] = useState<"once" | "permanent">("once");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1]);
  const [departDatetime, setDepartDatetime] = useState<string>("");
  const [etaDatetime, setEtaDatetime] = useState<string>("");
  const [departTimeLocal, setDepartTimeLocal] = useState<string>("06:00");
  const [etaTimeLocal, setEtaTimeLocal] = useState<string>("12:00");
  const [stop0Manual, setStop0Manual] = useState(false);
  const [stop1Manual, setStop1Manual] = useState(false);

  const [masterPriceInput, setMasterPriceInput] = useState<string>("");
  const [originInput, setOriginInput] = useState<string>("");
  const [destinationInput, setDestinationInput] = useState<string>("");
  const [intermediateStops, setIntermediateStops] = useState<
    { name: string; time: string; allowPickup: boolean; allowDropoff: boolean }[]
  >([]);
  const [segmentPrices, setSegmentPrices] = useState<string[]>([""]);
  const [stops, setStops] = useState<Stop[]>([
    { kind: "pickup", name: "", time: "" },
    { kind: "dropoff", name: "", time: "" },
  ]);
  const [leftCols, setLeftCols] = useState(2);
  const [rightCols, setRightCols] = useState(2);
  const [tiers, setTiers] = useState<SeatTierConfig[]>([
    { id: "luxury", name: "Luxury", price: null, rows: ["A", "B"] },
    { id: "economy", name: "Economy", price: null, rows: [] },
  ]);
  const [amenities, setAmenities] = useState<string[]>(["AC", "USB Charging"]);
  const [driverUserId, setDriverUserId] = useState(drivers[0]?.user_id ?? "");
  const [conductorUserId, setConductorUserId] = useState("");
  const [originDispatcherId, setOriginDispatcherId] = useState("");
  const [destinationDispatcherId, setDestinationDispatcherId] = useState("");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [seatsInput, setSeatsInput] = useState(48);
  const [busTypeInput, setBusTypeInput] = useState("Standard");
  const [busNameInput, setBusNameInput] = useState("");
  const [busy, setBusy] = useState(false);

  const resolvedDriverId = driverUserId || drivers[0]?.user_id || "";
  const onceWindowValid = (() => {
    if (scheduleMode !== "once" || !departDatetime || !etaDatetime) return null;
    try {
      const d = lusakaToIso(departDatetime);
      const e = lusakaToIso(etaDatetime);
      return e > d ? { departAt: d, etaAt: e } : null;
    } catch {
      return null;
    }
  })();
  const newTripCrewAvailQ = useQuery({
    queryKey: ["crew-avail-new", onceWindowValid?.departAt, onceWindowValid?.etaAt],
    enabled: Boolean(onceWindowValid),
    queryFn: () =>
      operatorService.getStaffAvailability({
        departAt: onceWindowValid!.departAt,
        etaAt: onceWindowValid!.etaAt,
      }),
  });
  const newTripCrewConflicts = newTripCrewAvailQ.data?.conflicts ?? {};
  const stop0Value = stop0Manual
    ? (stops[0]?.time ?? "")
    : scheduleMode === "permanent"
      ? departTimeLocal
      : departDatetime;
  const stop1Value = stop1Manual
    ? (stops[1]?.time ?? "")
    : scheduleMode === "permanent"
      ? etaTimeLocal
      : etaDatetime;

  const safeLeft = Math.min(4, Math.max(1, Number.isFinite(leftCols) ? leftCols : 2));
  const safeRight = Math.min(4, Math.max(1, Number.isFinite(rightCols) ? rightCols : 2));

  const enrouteOrderedNames = [
    originInput.trim() || "Origin",
    ...intermediateStops.map((s, idx) => s.name.trim() || `Intermediate Stop ${idx + 1}`),
    destinationInput.trim() || "Destination",
  ];
  const expectedSegments = Math.max(1, enrouteOrderedNames.length - 1);
  const masterNgwee = Math.round((Number(masterPriceInput) || 0) * 100);
  const segNgweeList = Array.from({ length: expectedSegments }, (_, idx) =>
    Math.round((Number(segmentPrices[idx] ?? 0) || 0) * 100),
  );
  const segSumNgwee = segNgweeList.reduce((acc, x) => acc + x, 0);
  const allSegsPositive = segNgweeList.every((x) => x > 0);
  const segReconciles =
    serviceMode === "direct_express" || (masterNgwee > 0 && allSegsPositive);

  function autoSplitSegmentsEvenly() {
    if (masterNgwee <= 0) {
      toast.error("Enter a valid master full-route price first");
      return;
    }
    const base = Math.floor(masterNgwee / expectedSegments);
    const rem = masterNgwee - base * expectedSegments;
    const next = Array.from({ length: expectedSegments }, (_, i) =>
      ((i === expectedSegments - 1 ? base + rem : base) / 100).toFixed(2),
    );
    setSegmentPrices(next);
  }

  return (
    <form
      className="mt-6 grid gap-3 rounded-2xl bg-card p-6 shadow-sm md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (scheduleMode === "once" && !resolvedDriverId) {
          toast.error("Assign a driver from your Team before creating a one-off trip.");
          return;
        }
        const f = new FormData(e.currentTarget);
        let depart: string | undefined;
        let eta: string | undefined;
        if (scheduleMode === "once") {
          try {
            depart = lusakaToIso(departDatetime);
            eta = lusakaToIso(etaDatetime);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Invalid departure/ETA date");
            return;
          }
          if (eta <= depart) {
            toast.error("ETA must be after departure");
            return;
          }
        } else {
          if (!departTimeLocal || !etaTimeLocal) {
            toast.error("Set departure and arrival times for your permanent weekly route");
            return;
          }
          if (daysOfWeek.length === 0) {
            toast.error("Select at least one weekday for a permanent route");
            return;
          }
        }

        if (serviceMode === "enroute_segmented" && intermediateStops.some((s) => !s.name.trim())) {
          toast.error("Enter a terminal/stop name for every intermediate stop");
          return;
        }
        if (serviceMode === "enroute_segmented" && !segReconciles) {
          toast.error("Enter a valid positive fare for every segment and the full-route journey.");
          return;
        }

        setBusy(true);
        try {
          const originVal = String(f.get("origin")).trim();
          const destVal = String(f.get("destination")).trim();

          const toStopTiming = (val: string) => {
            if (!val) return {};
            if (scheduleMode === "permanent") {
              return { stopTimeLocal: val.slice(0, 5), stopTime: null };
            }
            return { stopTime: lusakaToIso(val), stopTimeLocal: null };
          };

          const builtStops =
            serviceMode === "enroute_segmented"
              ? [
                {
                  stopSequence: 1,
                  kind: "pickup" as const,
                  name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
                  ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
                  allowPickup: true,
                  allowDropoff: false,
                },
                ...intermediateStops.map((s, idx) => ({
                  stopSequence: idx + 2,
                  kind: "pickup" as const,
                  name: s.name.trim(),
                  ...(s.time ? toStopTiming(s.time) : { stopTime: null }),
                  allowPickup: s.allowPickup,
                  allowDropoff: s.allowDropoff,
                })),
                {
                  stopSequence: intermediateStops.length + 2,
                  kind: "dropoff" as const,
                  name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
                  ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
                  allowPickup: false,
                  allowDropoff: true,
                },
              ]
              : [
                {
                  stopSequence: 1,
                  kind: "pickup" as const,
                  name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
                  ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
                  allowPickup: true,
                  allowDropoff: false,
                },
                {
                  stopSequence: 2,
                  kind: "dropoff" as const,
                  name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
                  ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
                  allowPickup: false,
                  allowDropoff: true,
                },
              ];

          const builtSegmentFares =
            serviceMode === "enroute_segmented"
              ? Array.from({ length: expectedSegments }, (_, idx) => ({
                fromStopSequence: idx + 1,
                toStopSequence: idx + 2,
                amountZmw: Number(segmentPrices[idx]),
              }))
              : undefined;

          const cleanTiers = tiers
            .filter((t) => t.name.trim())
            .map((t, i) => ({
              id: t.id.trim() || `tier-${i + 1}`,
              name: t.name.trim(),
              price: t.price !== null && Number.isFinite(t.price) && t.price > 0 ? Number(t.price) : null,
              rows: t.rows.map((r) => r.trim().toUpperCase()).filter((r) => r.length > 0 && r.length <= 4),
            }));
          const rawDist = String(f.get("distance_km") ?? "").trim();
          const distanceKm = rawDist && Number(rawDist) > 0 ? Number(rawDist) : null;

          const created = await operatorService.createTrip({
            operatorId,
            serviceMode,
            origin: originVal,
            destination: destVal,
            ...(scheduleMode === "once"
              ? { departAt: depart!, etaAt: eta! }
              : { departTimeLocal, etaTimeLocal }),
            price: Number(f.get("price")),
            seatsTotal: Number(f.get("seats")),
            busType: String(f.get("bus_type")),
            busName: String(f.get("bus_name") ?? "").trim() || null,
            distanceKm,
            seatLayout: `${safeLeft}x${safeRight}`,
            seatConfig: {
              leftCols: safeLeft,
              rightCols: safeRight,
              tiers: cleanTiers,
            },
            amenities,
            ...(selectedVehicleId ? { vehicleId: selectedVehicleId } : {}),
            driverUserId: scheduleMode === "once" ? resolvedDriverId : null,
            conductorUserId: scheduleMode === "once" ? conductorUserId || null : null,
            originDispatcherId: scheduleMode === "once" ? originDispatcherId || null : null,
            destinationDispatcherId: scheduleMode === "once" ? destinationDispatcherId || null : null,
            scheduleMode,
            ...(scheduleMode === "permanent" ? { daysOfWeek, horizonDays: 30 } : {}),
            stops: builtStops,
            ...(builtSegmentFares ? { segmentFares: builtSegmentFares } : {}),
          });
          onDone(
            scheduleMode === "permanent"
              ? "Permanent weekly route saved as Draft — assign Mon–Sun drivers & buses now, then flag Active."
              : `${serviceMode === "enroute_segmented" ? "Enroute segmented trip" : "Direct express trip"} created (${created.createdCount} departure)`,
            scheduleMode === "permanent" ? "templates" : "trips",
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Couldn't create trip");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-xl font-semibold md:col-span-2">New trip</h2>

      {/* Operator Service Mode Selection: Direct Express vs Enroute Segmented */}
      <div className="space-y-2 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">Bus service mode</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setServiceMode("direct_express")}
            className={`rounded-xl border p-3 text-left transition ${serviceMode === "direct_express"
              ? "border-primary bg-primary/10 text-primary"
              : "bg-card text-muted-foreground"
              }`}
          >
            <p className="text-sm font-bold">Direct Express (Point-to-Point)</p>
            <p className="mt-0.5 text-xs">
              Zero intermediate stops. Origin to destination express service with single full-route fare.
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              setServiceMode("enroute_segmented");
              if (intermediateStops.length === 0) {
                setIntermediateStops([
                  { name: "", time: "", allowPickup: true, allowDropoff: true },
                ]);
                setSegmentPrices(["", ""]);
              }
            }}
            className={`rounded-xl border p-3 text-left transition ${serviceMode === "enroute_segmented"
              ? "border-primary bg-primary/10 text-primary"
              : "bg-card text-muted-foreground"
              }`}
          >
            <p className="text-sm font-bold">Enroute Bus (Segmented Stops)</p>
            <p className="mt-0.5 text-xs">
              Ordered intermediate stops, segment pricing reconciled to master fare, seat reuse across legs, and boarding + disembark QR scans.
            </p>
          </button>
        </div>
      </div>

      {/* Schedule Mode: One-off vs Permanent Fixed Route */}
      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold">Route schedule frequency</p>
          <div className="flex gap-2 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setScheduleMode("once");
                setStop0Manual(false);
                setStop1Manual(false);
              }}
              className={`rounded-full px-3 py-1.5 ${scheduleMode === "once" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
            >
              One-off departure
            </button>
            <button
              type="button"
              onClick={() => {
                setScheduleMode("permanent");
                setStop0Manual(false);
                setStop1Manual(false);
              }}
              className={`rounded-full px-3 py-1.5 ${scheduleMode === "permanent" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
            >
              Permanent fixed weekly route
            </button>
          </div>
        </div>
        {scheduleMode === "permanent" && (
          <div className="space-y-2 text-xs">
            <p className="text-muted-foreground">
              No calendar date required — choose the weekly operating days and departure/arrival times. Travellers selecting any future date will automatically see matching weekday departures.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((w) => {
                const on = daysOfWeek.includes(w.n);
                return (
                  <button
                    key={w.n}
                    type="button"
                    onClick={() =>
                      setDaysOfWeek(on ? daysOfWeek.filter((x) => x !== w.n) : [...daysOfWeek, w.n])
                    }
                    className={`rounded-full px-3 py-1 font-bold ${on ? "bg-accent text-accent-foreground" : "border bg-card text-muted-foreground"
                      }`}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <input
        name="origin"
        required
        value={originInput}
        onChange={(e) => setOriginInput(e.target.value)}
        placeholder="From (e.g. Lusaka)"
        className="input"
      />
      <input
        name="destination"
        required
        value={destinationInput}
        onChange={(e) => setDestinationInput(e.target.value)}
        placeholder="To (e.g. Ndola)"
        className="input"
      />
      {scheduleMode === "once" ? (
        <>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Departure date &amp; time
            <input
              name="depart"
              type="datetime-local"
              required
              value={departDatetime}
              onChange={(e) => {
                const val = e.target.value;
                setDepartDatetime(val);
                if (val) {
                  const datePart = val.split("T")[0];
                  if (datePart) {
                    const d = new Date(`${datePart}T12:00:00+02:00`).getUTCDay();
                    setDaysOfWeek([d === 0 ? 7 : d]);
                  }
                }
              }}
              className="input mt-1"
            />
          </label>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            ETA (arrival date &amp; time)
            <input
              name="eta"
              type="datetime-local"
              required
              value={etaDatetime}
              onChange={(e) => setEtaDatetime(e.target.value)}
              className="input mt-1"
            />
          </label>
        </>
      ) : (
        <>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Departure time (every selected weekday)
            <input
              name="depart_time"
              type="time"
              required
              value={departTimeLocal}
              onChange={(e) => setDepartTimeLocal(e.target.value)}
              className="input mt-1"
            />
          </label>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Estimated arrival time
            <input
              name="eta_time"
              type="time"
              required
              value={etaTimeLocal}
              onChange={(e) => setEtaTimeLocal(e.target.value)}
              className="input mt-1"
            />
          </label>
        </>
      )}
      <input
        name="price"
        type="number"
        min={1}
        step="0.01"
        required
        value={masterPriceInput}
        onChange={(e) => setMasterPriceInput(e.target.value)}
        placeholder="Full-route master price per seat (K)"
        className="input"
      />
      {vehicles.length > 0 && (
        <select
          value={selectedVehicleId}
          onChange={(e) => {
            const vid = e.target.value;
            setSelectedVehicleId(vid);
            const v = vehicles.find((x) => x.id === vid);
            if (v) {
              setBusNameInput(v.registration_no);
              setBusTypeInput(v.make_model || v.bus_type);
              setSeatsInput(v.seats_total);
              if (v.seat_config?.leftCols) setLeftCols(v.seat_config.leftCols);
              if (v.seat_config?.rightCols) setRightCols(v.seat_config.rightCols);
            }
          }}
          className="input md:col-span-2"
        >
          <option value="">Pick bus from FMS fleet (optional — or type plate below)</option>
          {vehicles
            .filter((v) => v.fleet_status !== "IN_MAINTENANCE")
            .map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_no} · {v.make_model || v.bus_type} ({v.seats_total} seats · {v.fleet_status})
              </option>
            ))}
        </select>
      )}
      <input
        name="seats"
        type="number"
        min={1}
        max={100}
        value={seatsInput}
        onChange={(e) => setSeatsInput(Number(e.target.value) || 48)}
        required
        placeholder="Seats"
        className="input"
      />
      <select
        name="bus_type"
        value={busTypeInput}
        onChange={(e) => setBusTypeInput(e.target.value)}
        className="input"
      >
        {!BUS_TYPES.includes(busTypeInput as (typeof BUS_TYPES)[number]) && busTypeInput ? (
          <option value={busTypeInput}>{busTypeInput}</option>
        ) : null}
        {BUS_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <input
          name="bus_name"
          value={busNameInput}
          onChange={(e) => setBusNameInput(e.target.value)}
          placeholder="Bus name / plate (e.g. ACT2522)"
          className="input"
        />
        <input
          name="distance_km"
          type="number"
          min={1}
          max={10000}
          placeholder="Distance (km, optional)"
          className="input"
        />
      </div>

      {/* Crew Assignment (Required for one-off trips; deferred to Schedules for permanent routes) */}
      <div
        className={`space-y-2 rounded-xl border bg-background p-4 md:col-span-2 transition ${scheduleMode === "permanent" ? "opacity-40 blur-[1px] pointer-events-none select-none" : ""
          }`}
      >
        <p className="text-sm font-bold">
          Crew assignment{" "}
          {scheduleMode === "permanent"
            ? "(Assigned per weekday inside Schedules after creating this permanent route)"
            : "(shown to passengers)"}
        </p>
        {scheduleMode === "once" && drivers.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900">
            <span>
              A driver from your <strong>Team</strong> is required before creating a one-off trip.
            </span>
            {role === "owner" ? (
              <button
                type="button"
                onClick={onGoToTeam}
                className="rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground"
              >
                Add driver in Team →
              </button>
            ) : (
              <span>Ask your company Owner to add a driver in the Team tab.</span>
            )}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold">
              Assigned driver {scheduleMode === "once" ? "(required)" : "(deferred)"}
              <select
                required={scheduleMode === "once"}
                disabled={scheduleMode === "permanent"}
                value={scheduleMode === "once" ? resolvedDriverId : ""}
                onChange={(e) => setDriverUserId(e.target.value)}
                className="input mt-1"
              >
                <option value="">Select driver…</option>
                {drivers.map((d) => {
                  const cf = scheduleMode === "once" ? newTripCrewConflicts[d.user_id] : undefined;
                  return (
                    <option key={d.user_id} value={d.user_id} disabled={Boolean(cf)}>
                      {d.full_name || d.phone || d.email}
                      {cf ? ` — ${cf.label}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="text-xs font-semibold">
              Assigned conductor (optional)
              <select
                disabled={scheduleMode === "permanent"}
                value={scheduleMode === "once" ? conductorUserId : ""}
                onChange={(e) => setConductorUserId(e.target.value)}
                className="input mt-1"
              >
                <option value="">None (Driver handles QR boarding)</option>
                {conductors.map((c) => {
                  const cf = scheduleMode === "once" ? newTripCrewConflicts[c.user_id] : undefined;
                  return (
                    <option key={c.user_id} value={c.user_id} disabled={Boolean(cf)}>
                      {c.full_name || c.phone || c.email}
                      {cf ? ` — ${cf.label}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="text-xs font-semibold">
              Origin Dispatcher (handles departure &amp; first half)
              <select
                disabled={scheduleMode === "permanent"}
                value={scheduleMode === "once" ? originDispatcherId : ""}
                onChange={(e) => setOriginDispatcherId(e.target.value)}
                className="input mt-1"
              >
                <option value="">Unassigned (any dispatcher)</option>
                {dispatchers.map((dp) => (
                  <option key={dp.user_id} value={dp.user_id}>
                    {dp.full_name || dp.phone || dp.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold">
              Destination Dispatcher (takes over after halfway point)
              <select
                disabled={scheduleMode === "permanent"}
                value={scheduleMode === "once" ? destinationDispatcherId : ""}
                onChange={(e) => setDestinationDispatcherId(e.target.value)}
                className="input mt-1"
              >
                <option value="">Unassigned (same / any dispatcher)</option>
                {dispatchers.map((dp) => (
                  <option key={dp.user_id} value={dp.user_id}>
                    {dp.full_name || dp.phone || dp.email}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      {/* Dynamic Seat Map & Tier Configurator */}
      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">Seat map layout & custom tiers</p>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-2">
            Left columns
            <input
              type="number"
              min={1}
              max={3}
              value={leftCols}
              onChange={(e) => setLeftCols(Number(e.target.value))}
              className="w-16 rounded border bg-card px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-2">
            Right columns
            <input
              type="number"
              min={1}
              max={3}
              value={rightCols}
              onChange={(e) => setRightCols(Number(e.target.value))}
              className="w-16 rounded border bg-card px-2 py-1"
            />
          </label>
        </div>

        <div className="space-y-2">
          {tiers.map((tier, idx) => (
            <div key={tier.id} className="grid gap-2 sm:grid-cols-[1fr_140px_1fr_auto]">
              <input
                value={tier.name}
                onChange={(e) =>
                  setTiers(tiers.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)))
                }
                placeholder="Tier name (e.g. Luxury, Hospitality)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                min={1}
                value={tier.price ?? ""}
                onChange={(e) =>
                  setTiers(
                    tiers.map((x, j) =>
                      j === idx
                        ? { ...x, price: e.target.value ? Number(e.target.value) : null }
                        : x,
                    ),
                  )
                }
                placeholder="Tier price (K)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <input
                value={tier.rows.join(",")}
                onChange={(e) =>
                  setTiers(
                    tiers.map((x, j) =>
                      j === idx
                        ? {
                          ...x,
                          rows: e.target.value
                            .split(",")
                            .map((r) => r.trim().toUpperCase())
                            .filter(Boolean),
                        }
                        : x,
                    ),
                  )
                }
                placeholder="Rows (e.g. A,B)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => setTiers(tiers.filter((_, j) => j !== idx))}
                className="px-2 text-xs text-muted-foreground"
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setTiers([
                ...tiers,
                { id: `tier-${Date.now()}`, name: "", price: null, rows: [] },
              ])
            }
            className="text-xs font-bold text-accent"
          >
            + Add seat tier
          </button>
        </div>
      </div>

      {/* Amenities & Crew Assignment */}
      <div className="space-y-2 md:col-span-2">
        <p className="text-sm font-bold">Onboard amenities</p>
        <div className="flex flex-wrap gap-2 text-xs">
          {AMENITY_OPTIONS.map((a) => {
            const on = amenities.includes(a);
            return (
              <button
                key={a}
                type="button"
                onClick={() =>
                  setAmenities(on ? amenities.filter((x) => x !== a) : [...amenities, a])
                }
                className={`rounded-full border px-3 py-1 font-semibold ${on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
                  }`}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">
          {serviceMode === "enroute_segmented"
            ? "Terminal endpoints, intermediate stops & segment fares"
            : "Origin & destination terminal points (Direct Express — no intermediate stops)"}
        </p>

        {serviceMode === "direct_express" ? (
          <>
            {[0, 1].map((i) => (
              <div key={i} className="grid grid-cols-[120px_1fr_200px] gap-2">
                <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                  {i === 0 ? "1. Pick-up" : "2. Drop-off"}
                </span>
                <input
                  value={stops[i]?.name ?? ""}
                  onChange={(e) =>
                    setStops(stops.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                  }
                  placeholder={i === 0 ? "Origin terminal (e.g. Intercity Lusaka)" : "Destination terminal"}
                  className="input"
                />
                <input
                  type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                  value={i === 0 ? stop0Value : stop1Value}
                  onChange={(e) => {
                    if (i === 0) setStop0Manual(true);
                    else setStop1Manual(true);
                    setStops(stops.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)));
                  }}
                  className="input"
                />
              </div>
            ))}
          </>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
              <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                1. Origin
              </span>
              <input
                value={stops[0]?.name ?? ""}
                onChange={(e) =>
                  setStops(stops.map((x, j) => (j === 0 ? { ...x, name: e.target.value } : x)))
                }
                placeholder={`${originInput || "Origin"} terminal`}
                className="input"
              />
              <input
                type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                value={stop0Value}
                onChange={(e) => {
                  setStop0Manual(true);
                  setStops(stops.map((x, j) => (j === 0 ? { ...x, time: e.target.value } : x)));
                }}
                className="input"
              />
            </div>

            {intermediateStops.map((s, idx) => (
              <div key={idx} className="grid gap-2 rounded-lg border bg-card p-2.5 sm:grid-cols-[95px_1fr_170px_auto]">
                <span className="flex items-center text-xs font-bold text-primary">
                  #{idx + 2} Stop
                </span>
                <input
                  value={s.name}
                  onChange={(e) =>
                    setIntermediateStops(
                      intermediateStops.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)),
                    )
                  }
                  placeholder="Intermediate town/terminal (e.g. Kabwe)"
                  className="input"
                />
                <input
                  type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                  value={s.time}
                  onChange={(e) =>
                    setIntermediateStops(
                      intermediateStops.map((x, j) => (j === idx ? { ...x, time: e.target.value } : x)),
                    )
                  }
                  className="input"
                />
                <div className="flex items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={s.allowPickup}
                      onChange={(e) =>
                        setIntermediateStops(
                          intermediateStops.map((x, j) =>
                            j === idx ? { ...x, allowPickup: e.target.checked } : x,
                          ),
                        )
                      }
                    />{" "}
                    Board
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={s.allowDropoff}
                      onChange={(e) =>
                        setIntermediateStops(
                          intermediateStops.map((x, j) =>
                            j === idx ? { ...x, allowDropoff: e.target.checked } : x,
                          ),
                        )
                      }
                    />{" "}
                    Drop
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextStops = intermediateStops.filter((_, j) => j !== idx);
                      setIntermediateStops(nextStops);
                      setSegmentPrices(Array(Math.max(1, nextStops.length + 1)).fill(""));
                    }}
                    className="px-1.5 font-bold text-destructive"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const next = [
                  ...intermediateStops,
                  { name: "", time: "", allowPickup: true, allowDropoff: true },
                ];
                setIntermediateStops(next);
                setSegmentPrices(Array(next.length + 1).fill(""));
              }}
              className="text-xs font-bold text-accent"
            >
              + Add intermediate stop
            </button>

            <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
              <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                {intermediateStops.length + 2}. Destination
              </span>
              <input
                value={stops[1]?.name ?? ""}
                onChange={(e) =>
                  setStops(stops.map((x, j) => (j === 1 ? { ...x, name: e.target.value } : x)))
                }
                placeholder={`${destinationInput || "Destination"} terminal`}
                className="input"
              />
              <input
                type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                value={stop1Value}
                onChange={(e) => {
                  setStop1Manual(true);
                  setStops(stops.map((x, j) => (j === 1 ? { ...x, time: e.target.value } : x)));
                }}
                className="input"
              />
            </div>

            <div className="mt-3 space-y-2 rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase text-muted-foreground">
                  Independent Segment Fares (Full-route price: K{(masterNgwee / 100).toFixed(2)})
                </p>
                <button
                  type="button"
                  onClick={autoSplitSegmentsEvenly}
                  className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                >
                  Auto-split master fare evenly
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {Array.from({ length: expectedSegments }, (_, idx) => (
                  <label key={idx} className="text-xs font-semibold">
                    {idx + 1}. {enrouteOrderedNames[idx]} → {enrouteOrderedNames[idx + 1]} (K)
                    <input
                      type="number"
                      min={0.01}
                      step="0.01"
                      required
                      value={segmentPrices[idx] ?? ""}
                      onChange={(e) =>
                        setSegmentPrices(
                          Array.from({ length: expectedSegments }, (__, j) =>
                            j === idx ? e.target.value : (segmentPrices[j] ?? ""),
                          ),
                        )
                      }
                      placeholder="Segment fare (K)"
                      className="input mt-1"
                    />
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Each segment and the full-route fare are priced independently. Full-journey passengers
                pay K{(masterNgwee / 100).toFixed(2)}; intermediate stops follow origin-priority seat
                release. (Sum of legs: K{(segSumNgwee / 100).toFixed(2)})
              </p>
            </div>
          </div>
        )}
      </div>

      <button
        disabled={busy || (scheduleMode === "once" && drivers.length === 0)}
        className="rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-60 md:col-span-2"
      >
        {busy
          ? "Saving…"
          : scheduleMode === "permanent"
            ? "Create permanent route (assign Mon–Sun crew next)"
            : "Create trip"}
      </button>
    </form>
  );
}


// DEPRECATED  CODE
//
// import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
// import { useQuery, useQueryClient } from "@tanstack/react-query";
// import { useState } from "react";
// import { toast } from "sonner";
// import { ClipboardList, Download, Lock, MessageSquare, Navigation, ScanLine, Users } from "lucide-react";
// import {
//   AMENITY_OPTIONS,
//   BUS_TYPES,
//   LIVE_STATUSES,
//   day,
//   formatSeatCode,
//   kwacha,
//   lusakaToIso,
//   paymentLabel,
//   time,
//   type SeatMapConfig,
//   type SeatTierConfig,
// } from "@/lib/bus";
// import { Button } from "@/components/ui/button";
// import { authService } from "@/services/auth.service";
// import { operatorService, type OperatorStaffMember } from "@/services/operator.service";

// export const Route = createFileRoute("/_authenticated/operator")({
//   head: () => ({
//     meta: [
//       { property: "og:type", content: "website" },
//       { name: "twitter:card", content: "summary_large_image" },
//       { title: "Operator dashboard — Trip Agent" },
//       { name: "description", content: "Manage bus trips, stops, prices and passenger bookings." },
//       { property: "og:title", content: "Operator dashboard — Trip Agent" },
//       { property: "og:description", content: "Bus operator dashboard." },
//       { name: "robots", content: "noindex" },
//     ],
//   }),
//   component: Operator,
// });

// function Operator() {
//   const navigate = useNavigate();
//   const qc = useQueryClient();
//   const me = useQuery({
//     queryKey: ["op-me"],
//     queryFn: () => operatorService.getMe(),
//   });

//   async function signOut() {
//     await qc.cancelQueries();
//     qc.clear();
//     await authService.logout();
//     navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
//   }

//   if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
//   const op = me.data?.operator;
//   const role = me.data?.role;

//   if (op && (role === "driver" || role === "conductor")) {
//     return (
//       <main className="mx-auto max-w-xl px-4 py-16 text-center">
//         <h1 className="text-3xl font-semibold">Mobile crew account ({role})</h1>
//         <p className="mt-3 text-sm text-muted-foreground">
//           The Owner & Dispatcher portal is reserved for company owners and dispatchers. Use the
//           dedicated Trip Agent Mobile App or the ticket verification tool for your shift.
//         </p>
//         <div className="mt-6 flex flex-wrap justify-center gap-3">
//           <Button asChild>
//             <Link to="/verify">
//               <ScanLine className="size-4" /> Open QR verification
//             </Link>
//           </Button>
//           <Button variant="outline" onClick={signOut}>
//             Sign out
//           </Button>
//         </div>
//       </main>
//     );
//   }

//   return (
//     <main className="mx-auto max-w-6xl px-4 py-10">
//       <div className="flex flex-wrap items-end justify-between gap-3">
//         <div>
//           <h1 className="text-3xl font-semibold">{op ? op.name : "Operator dashboard"}</h1>
//           {op && (
//             <p
//               className={`text-sm ${op.approved ? "text-muted-foreground" : "font-bold text-destructive"
//                 }`}
//             >
//               {op.approved
//                 ? `Approved · ${role === "owner" ? "Owner Web Portal" : "Dispatcher Scoped Portal"}`
//                 : "Waiting for approval — your trips won't show to travellers yet"}
//             </p>
//           )}
//         </div>
//         <div className="flex flex-wrap gap-2">
//           {op && (
//             <Button asChild variant="outline">
//               <Link to="/verify">
//                 <ScanLine className="size-4" /> Verify tickets
//               </Link>
//             </Button>
//           )}
//           {me.data?.isAdmin && (
//             <Link to="/admin" className="rounded-full border px-4 py-2 text-sm font-semibold">
//               Owner dashboard
//             </Link>
//           )}
//           <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">
//             Sign out
//           </button>
//         </div>
//       </div>
//       {op && role ? (
//         <Dashboard operatorId={op.id} role={role as "owner" | "dispatcher"} />
//       ) : (
//         <Register onDone={() => qc.invalidateQueries({ queryKey: ["op-me"] })} />
//       )}
//     </main>
//   );
// }

// function Register({ onDone }: { onDone: () => void }) {
//   return (
//     <form
//       className="mt-8 max-w-md space-y-3 rounded-2xl bg-card p-6 shadow-sm"
//       onSubmit={async (e) => {
//         e.preventDefault();
//         const f = new FormData(e.currentTarget);
//         try {
//           await operatorService.register({
//             name: String(f.get("name")),
//             phone: String(f.get("phone")),
//           });
//           toast.success("Company registered as Owner. We'll review it shortly.");
//           onDone();
//         } catch (err) {
//           toast.error(err instanceof Error ? err.message : "Registration failed");
//         }
//       }}
//     >
//       <h2 className="text-xl font-semibold">Register your bus company</h2>
//       <input name="name" required placeholder="Company name (e.g. Mazhandu Family Bus)" className="input" />
//       <input name="phone" required placeholder="Mobile Money / contact number" className="input" />
//       <p className="text-xs text-muted-foreground">
//         Travellers send Mobile Money payments to this number. Your account becomes the company Owner.
//       </p>
//       <button className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground">
//         Register
//       </button>
//     </form>
//   );
// }

// type DashTab = "today" | "bookings" | "trips" | "new" | "templates" | "team" | "ledger" | "parcels";

// function Dashboard({ operatorId, role }: { operatorId: string; role: "owner" | "dispatcher" }) {
//   const [tab, setTab] = useState<DashTab>("today");
//   const [expandedDayKey, setExpandedDayKey] = useState<string | null>(null);
//   const [focusedTripId, setFocusedTripId] = useState<string | null>(null);
//   const [activeCommsTrip, setActiveCommsTrip] = useState<string | null>(null);
//   const [activeBlocksTrip, setActiveBlocksTrip] = useState<string | null>(null);
//   const [activeManifestTrip, setActiveManifestTrip] = useState<string | null>(null);
//   const qc = useQueryClient();

//   const dashboard = useQuery({
//     queryKey: ["op-dashboard", operatorId],
//     refetchInterval: 30_000,
//     queryFn: () => operatorService.getDashboard(0),
//   });

//   const staffQ = useQuery({
//     queryKey: ["op-staff", operatorId],
//     queryFn: () => operatorService.listStaff(),
//   });

//   const vehiclesQ = useQuery({
//     queryKey: ["op-fms-vehicles", operatorId],
//     queryFn: () => operatorService.listFmsVehicles(),
//   });

//   const trips = dashboard.data?.trips ?? [];
//   const all = dashboard.data?.bookings ?? [];
//   const refresh = () => {
//     qc.invalidateQueries({ queryKey: ["op-dashboard", operatorId] });
//     qc.invalidateQueries({ queryKey: ["op-staff", operatorId] });
//   };

//   const active = all.filter((b) => b.status !== "cancelled");
//   const revenue = active
//     .filter((b) => b.payment_status === "paid")
//     .reduce((s, b) => s + Number(b.total), 0);
//   const pending = active.filter((b) => b.payment_status !== "paid").length;
//   const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
//   const todayTrips = trips.filter(
//     (t) => new Date(t.depart_at).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }) === todayStr,
//   );

//   async function updBooking(id: string, patch: { status?: string; payment_status?: string }) {
//     try {
//       await operatorService.updateBooking(id, patch);
//       toast.success("Saved");
//       refresh();
//     } catch {
//       toast.error("Couldn't save");
//     }
//   }

//   async function updTrip(
//     id: string,
//     patch: {
//       live_status?: string;
//       delay_minutes?: number;
//       status?: string;
//       driver_user_id?: string | null;
//       conductor_user_id?: string | null;
//       vehicle_id?: string | null;
//       bus_name?: string | null;
//       bus_type?: string | null;
//     },
//   ) {
//     try {
//       await operatorService.updateTrip(id, patch);
//       toast.success("Saved");
//       refresh();
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Couldn't save");
//     }
//   }

//   const tabs: readonly [DashTab, string][] =
//     role === "owner"
//       ? [
//         ["today", "Today's departures"],
//         ["bookings", "Bookings"],
//         ["trips", "All trips & dispatch"],
//         ["new", "+ New trip"],
//         ["templates", "Schedules"],
//         ["team", "Team"],
//         ["ledger", "Reconciliation"],
//       ]
//       : [
//         ["today", "Today's departures"],
//         ["bookings", "Bookings"],
//         ["trips", "All trips & dispatch"],
//         ["new", "+ New trip"],
//         ["templates", "Schedules"],
//       ];

//   const drivers = (staffQ.data ?? []).filter((s) => s.role === "driver");
//   const conductors = (staffQ.data ?? []).filter((s) => s.role === "conductor");

//   return (
//     <>
//       <div className="mt-6 grid gap-3 sm:grid-cols-4">
//         <Stat k="Seats sold" v={String(active.reduce((s, b) => s + b.seats, 0))} />
//         <Stat k="Confirmed revenue" v={kwacha(revenue)} />
//         <Stat k="Payments to confirm" v={String(pending)} />
//         <Stat k="Trips today" v={String(todayTrips.length)} />
//       </div>

//       <div className="mt-6 flex flex-wrap gap-2">
//         {tabs.map(([k, l]) => (
//           <button
//             key={k}
//             onClick={() => setTab(k)}
//             className={`rounded-full px-4 py-2 text-sm font-bold ${tab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
//               }`}
//           >
//             {l}
//           </button>
//         ))}
//       </div>

//       {tab === "new" && (
//         <NewTrip
//           operatorId={operatorId}
//           role={role}
//           drivers={drivers}
//           conductors={conductors}
//           vehicles={vehiclesQ.data ?? []}
//           onGoToTeam={() => setTab("team")}
//           onDone={(msg, targetTab) => {
//             if (msg) toast.success(msg);
//             refresh();
//             setTab(targetTab ?? "trips");
//           }}
//         />
//       )}

//       {tab === "templates" && (
//         <ScheduleTemplatesPanel
//           drivers={drivers}
//           conductors={conductors}
//           vehicles={vehiclesQ.data ?? []}
//           trips={trips}
//           focusedTripId={focusedTripId}
//           onClearFocusedTrip={() => setFocusedTripId(null)}
//           onUpdateTrip={updTrip}
//           onGenerated={refresh}
//         />
//       )}

//       {tab === "team" && role === "owner" && (
//         <TeamPanel staff={staffQ.data ?? []} onChanged={refresh} />
//       )}

//       {tab === "ledger" && role === "owner" && <ReconciliationPanel />}

//       {tab === "parcels" && <ParcelsPanel role={role} />}

//       {tab === "trips" && (
//         <DayGroupedTripsView
//           trips={trips}
//           bookings={active}
//           expandedDayKey={expandedDayKey}
//           onToggleDay={(k) => setExpandedDayKey(expandedDayKey === k ? null : k)}
//           onSelectTrip={(tripId) => {
//             setFocusedTripId(tripId);
//             setTab("templates");
//           }}
//         />
//       )}

//       {tab === "today" && (
//         <div className="mt-6 space-y-4">
//           {todayTrips.length === 0 && (
//             <p className="text-muted-foreground">No trips here yet.</p>
//           )}
//           {todayTrips.map((t) => {
//             const pax = active.filter((b) => b.trip_id === t.id);
//             return (
//               <article key={t.id} className="rounded-2xl border bg-card p-5">
//                 <div className="flex flex-wrap items-start justify-between gap-3">
//                   <div>
//                     <p className="font-display text-lg">
//                       {t.origin} → {t.destination}
//                       <span
//                         className={`ml-2 rounded-full px-2 py-0.5 align-middle font-sans text-[11px] font-bold ${t.service_mode === "enroute_segmented"
//                           ? "bg-primary/10 text-primary"
//                           : "bg-muted text-muted-foreground"
//                           }`}
//                       >
//                         {t.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
//                       </span>
//                       {t.schedule_template_id && (
//                         <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 align-middle font-sans text-[11px] font-bold text-primary">
//                           Weekly
//                         </span>
//                       )}
//                     </p>
//                     <p className="text-sm text-muted-foreground">
//                       {day(t.depart_at)} · {time(t.depart_at)} → ETA {time(t.eta_at)} ·{" "}
//                       {kwacha(t.price)} · {t.bus_type}
//                       {t.bus_name ? ` · ${t.bus_name}` : ""}
//                       {t.distance_km ? ` · ${t.distance_km} km` : ""}
//                     </p>
//                     <p className="text-sm">
//                       {pax.reduce((s, b) => s + b.seats, 0)} booked + {t.seat_blocks?.length ?? 0}{" "}
//                       blocked / {t.seats_total} seats
//                     </p>
//                     {t.gps_updated_at && (
//                       <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
//                         <Navigation className="size-3.5" />
//                         Telemetry ({time(t.gps_updated_at)}):{" "}
//                         {t.gps_latitude?.toFixed(4)}, {t.gps_longitude?.toFixed(4)}
//                         {typeof t.telemetry_speed_kmh === "number" &&
//                           ` · ${Math.round(t.telemetry_speed_kmh)} km/h`}
//                         {typeof t.telemetry_heading === "number" &&
//                           ` · ${Math.round(t.telemetry_heading)}°`}
//                       </p>
//                     )}
//                     <p className="mt-1 text-xs text-muted-foreground">
//                       Pick-up:{" "}
//                       {t.trip_stops
//                         .filter((s) => s.kind === "pickup")
//                         .map((s) => s.name)
//                         .join(", ") || "—"}{" "}
//                       · Drop-off:{" "}
//                       {t.trip_stops
//                         .filter((s) => s.kind === "dropoff")
//                         .map((s) => s.name)
//                         .join(", ") || "—"}
//                     </p>
//                   </div>

//                   <div className="flex flex-wrap items-center gap-2">
//                     <select
//                       aria-label="Live status"
//                       value={t.live_status}
//                       onChange={(e) => updTrip(t.id, { live_status: e.target.value })}
//                       className="rounded-xl border bg-background px-3 py-2 text-sm"
//                     >
//                       {LIVE_STATUSES.map((s) => (
//                         <option key={s.value} value={s.value}>
//                           {s.label}
//                         </option>
//                       ))}
//                     </select>
//                     <input
//                       aria-label="Delay minutes"
//                       type="number"
//                       min={0}
//                       defaultValue={t.delay_minutes}
//                       onBlur={(e) =>
//                         Number(e.target.value) !== t.delay_minutes &&
//                         updTrip(t.id, { delay_minutes: Number(e.target.value) })
//                       }
//                       className="w-24 rounded-xl border bg-background px-3 py-2 text-sm"
//                       placeholder="Delay min"
//                     />
//                     <select
//                       aria-label="Trip status"
//                       value={t.status}
//                       onChange={(e) => updTrip(t.id, { status: e.target.value })}
//                       className="rounded-xl border bg-background px-3 py-2 text-sm"
//                     >
//                       <option value="scheduled">On sale</option>
//                       <option value="closed">Sales closed</option>
//                       <option value="cancelled">Cancelled</option>
//                     </select>
//                   </div>
//                 </div>

//                 <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-xs">
//                   {drivers.length > 0 && (
//                     <select
//                       aria-label="Assigned driver"
//                       value={t.driver_user_id ?? ""}
//                       onChange={(e) =>
//                         updTrip(t.id, { driver_user_id: e.target.value || null })
//                       }
//                       className="rounded-lg border bg-background px-2.5 py-1.5"
//                     >
//                       <option value="">Any driver</option>
//                       {drivers.map((d) => (
//                         <option key={d.user_id} value={d.user_id}>
//                           Driver: {d.full_name || d.phone || d.email}
//                         </option>
//                       ))}
//                     </select>
//                   )}
//                   {conductors.length > 0 && (
//                     <select
//                       aria-label="Assigned conductor"
//                       value={t.conductor_user_id ?? ""}
//                       onChange={(e) =>
//                         updTrip(t.id, { conductor_user_id: e.target.value || null })
//                       }
//                       className="rounded-lg border bg-background px-2.5 py-1.5"
//                     >
//                       <option value="">Any conductor</option>
//                       {conductors.map((c) => (
//                         <option key={c.user_id} value={c.user_id}>
//                           Conductor: {c.full_name || c.phone || c.email}
//                         </option>
//                       ))}
//                     </select>
//                   )}
//                   <button
//                     type="button"
//                     onClick={() => setActiveBlocksTrip(activeBlocksTrip === t.id ? null : t.id)}
//                     className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
//                   >
//                     <Lock className="size-3.5" /> Seat blocks ({t.seat_blocks?.length ?? 0})
//                   </button>
//                   <button
//                     type="button"
//                     onClick={() => setActiveCommsTrip(activeCommsTrip === t.id ? null : t.id)}
//                     className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
//                   >
//                     <MessageSquare className="size-3.5" /> Dispatch radio
//                   </button>
//                   <button
//                     type="button"
//                     onClick={() => setActiveManifestTrip(activeManifestTrip === t.id ? null : t.id)}
//                     className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
//                   >
//                     <ClipboardList className="size-3.5" /> Passenger manifest
//                   </button>
//                 </div>

//                 {activeManifestTrip === t.id && (
//                   <OperatorTripManifestPanel tripId={t.id} onStopUpdated={refresh} />
//                 )}

//                 {activeBlocksTrip === t.id && (
//                   <SeatBlockManager
//                     tripId={t.id}
//                     seatsTotal={t.seats_total}
//                     seatConfig={t.seat_config}
//                     blocks={t.seat_blocks ?? []}
//                     onChanged={refresh}
//                   />
//                 )}

//                 {activeCommsTrip === t.id && <DispatchCommsPanel tripId={t.id} />}

//                 {tab === "today" && pax.length > 0 && (
//                   <table className="mt-4 w-full text-left text-sm">
//                     <thead className="text-xs uppercase text-muted-foreground">
//                       <tr>
//                         <th>Passenger</th>
//                         <th>Seats</th>
//                         <th>Pick-up</th>
//                         <th>Paid</th>
//                         <th>Boarded</th>
//                       </tr>
//                     </thead>
//                     <tbody>
//                       {pax.map((b) => (
//                         <tr key={b.id} className="border-t">
//                           <td className="py-2">
//                             {b.passenger_name}
//                             <br />
//                             <span className="text-xs text-muted-foreground">
//                               {b.ticket_code} · {b.phone}
//                             </span>
//                           </td>
//                           <td>
//                             {b.seat_codes?.length ? b.seat_codes.join(", ") : b.seats}
//                           </td>
//                           <td>{b.pickup?.name ?? "—"}</td>
//                           <td>{b.payment_status === "paid" ? "✓" : "—"}</td>
//                           <td>
//                             {b.status === "boarded" ? (
//                               "Boarded"
//                             ) : (
//                               <Link to="/verify" className="underline">
//                                 Verify QR
//                               </Link>
//                             )}
//                           </td>
//                         </tr>
//                       ))}
//                     </tbody>
//                   </table>
//                 )}
//               </article>
//             );
//           })}
//         </div>
//       )}

//       {tab === "bookings" && (
//         <div className="mt-6 space-y-3">
//           {all.length === 0 && <p className="text-muted-foreground">No bookings yet.</p>}
//           {all.map((b) => (
//             <article
//               key={b.id}
//               className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4"
//             >
//               <div>
//                 <p className="font-semibold">
//                   {b.passenger_name} ·{" "}
//                   <a href={`tel:${b.phone}`} className="underline">
//                     {b.phone}
//                   </a>
//                 </p>
//                 <p className="text-sm text-muted-foreground">
//                   {b.trips.origin} → {b.trips.destination} · {day(b.trips.depart_at)}{" "}
//                   {time(b.trips.depart_at)} ·{" "}
//                   {b.seat_codes?.length ? b.seat_codes.join(", ") : `${b.seats} seat(s)`} ·{" "}
//                   {kwacha(b.total)}
//                 </p>
//                 <p className="text-xs text-muted-foreground">
//                   Ticket {b.ticket_code} · {paymentLabel(b.payment_method)}
//                   {b.payment_ref ? ` · Ref ${b.payment_ref}` : ""} · {b.pickup?.name ?? "—"} →{" "}
//                   {b.dropoff?.name ?? "—"}
//                   {b.hold_expires_at && b.payment_status === "pending" && b.status === "booked"
//                     ? ` · Hold expires ${time(b.hold_expires_at)}`
//                     : ""}
//                 </p>
//               </div>
//               <div className="flex gap-2">
//                 <select
//                   aria-label="Payment"
//                   value={b.payment_status}
//                   onChange={(e) => updBooking(b.id, { payment_status: e.target.value })}
//                   className="rounded-xl border bg-background px-3 py-2 text-sm"
//                 >
//                   <option value="pending">Payment pending</option>
//                   <option value="paid">Paid</option>
//                   <option value="refunded">Refunded</option>
//                 </select>
//                 <select
//                   aria-label="Booking status"
//                   value={b.status}
//                   onChange={(e) => updBooking(b.id, { status: e.target.value })}
//                   className="rounded-xl border bg-background px-3 py-2 text-sm"
//                 >
//                   <option value="booked">Booked</option>
//                   {b.status === "boarded" && <option value="boarded">Boarded</option>}
//                   <option value="no_show">No-show</option>
//                   <option value="cancelled">Cancelled</option>
//                 </select>
//               </div>
//             </article>
//           ))}
//         </div>
//       )}
//     </>
//   );
// }

// function OperatorTripManifestPanel({
//   tripId,
//   onStopUpdated,
// }: {
//   tripId: string;
//   onStopUpdated: () => void;
// }) {
//   const [selectedStopSeq, setSelectedStopSeq] = useState<number | undefined>(undefined);
//   const q = useQuery({
//     queryKey: ["op-trip-manifest", tripId, selectedStopSeq ?? 0],
//     refetchInterval: 20_000,
//     queryFn: () => operatorService.getTripManifest(tripId, selectedStopSeq),
//   });

//   if (q.isLoading) return <p className="mt-3 text-xs text-muted-foreground">Loading passenger manifest…</p>;
//   if (!q.data) return null;

//   const { trip, stops, passengers } = q.data;
//   const activeSeq = selectedStopSeq ?? trip.current_stop_sequence ?? 1;

//   async function advance(event: "arrive" | "depart") {
//     try {
//       const res = await operatorService.advanceTripStop(tripId, activeSeq, event);
//       toast.success(
//         event === "arrive"
//           ? `Marked arrived at Stop #${activeSeq}`
//           : `Marked departed Stop #${activeSeq}${res.overstayFlagged ? ` (${res.overstayFlagged} overstay alert flagged)` : ""
//           }`,
//       );
//       await q.refetch();
//       onStopUpdated();
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Could not advance stop");
//     }
//   }

//   return (
//     <div className="mt-4 space-y-3 rounded-xl border bg-background p-4 text-xs">
//       <div className="flex flex-wrap items-center justify-between gap-2">
//         <div>
//           <p className="font-bold">
//             Route Passenger Manifest · {trip.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
//           </p>
//           <p className="text-muted-foreground">
//             Filter by stop to audit Due-to-Board, Onboard, Due-to-Disembark, Disembarked, and Overstay status.
//           </p>
//         </div>
//         {stops.length > 0 && (
//           <div className="flex flex-wrap items-center gap-2">
//             <select
//               value={activeSeq}
//               onChange={(e) => setSelectedStopSeq(Number(e.target.value))}
//               className="rounded-lg border bg-card px-2.5 py-1 text-xs"
//             >
//               {stops.map((s) => (
//                 <option key={s.id} value={s.stop_sequence}>
//                   #{s.stop_sequence} {s.name} ({s.stop_status})
//                 </option>
//               ))}
//             </select>
//             <button
//               type="button"
//               onClick={() => advance("arrive")}
//               className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
//             >
//               Mark arrived
//             </button>
//             <button
//               type="button"
//               onClick={() => advance("depart")}
//               className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
//             >
//               Mark departed
//             </button>
//           </div>
//         )}
//       </div>

//       {passengers.length === 0 ? (
//         <p className="text-muted-foreground">No confirmed digital tickets issued yet for this departure.</p>
//       ) : (
//         <div className="overflow-x-auto">
//           <table className="w-full text-left text-xs">
//             <thead>
//               <tr className="border-b text-muted-foreground">
//                 <th className="py-1.5 pr-3">Seat</th>
//                 <th className="py-1.5 pr-3">Passenger</th>
//                 <th className="py-1.5 pr-3">Leg</th>
//                 <th className="py-1.5 pr-3">Status</th>
//                 <th className="py-1.5">Ref</th>
//               </tr>
//             </thead>
//             <tbody>
//               {passengers.map((p) => (
//                 <tr key={p.ticket_id} className="border-b last:border-0">
//                   <td className="py-1.5 pr-3 font-bold">{p.seat_code}</td>
//                   <td className="py-1.5 pr-3">{p.passenger_name}</td>
//                   <td className="py-1.5 pr-3">
//                     #{p.pickup_stop_sequence} {p.pickup_stop_name} → #{p.dropoff_stop_sequence} {p.dropoff_stop_name}
//                   </td>
//                   <td className="py-1.5 pr-3">
//                     <span
//                       className={`rounded-full px-2 py-0.5 font-semibold ${p.manifest_bucket === "overstay"
//                         ? "bg-destructive/15 text-destructive"
//                         : p.manifest_bucket === "disembarked"
//                           ? "bg-emerald-100 text-emerald-800"
//                           : "bg-secondary text-foreground"
//                         }`}
//                     >
//                       {p.manifest_bucket.replace(/_/g, " ")}
//                     </span>
//                   </td>
//                   <td className="py-1.5 font-mono">{p.ticket_code}</td>
//                 </tr>
//               ))}
//             </tbody>
//           </table>
//         </div>
//       )}
//     </div>
//   );
// }

// function Stat({ k, v }: { k: string; v: string }) {
//   return (
//     <div className="rounded-2xl bg-secondary p-4">
//       <p className="text-xs uppercase text-muted-foreground">{k}</p>
//       <p className="text-2xl font-bold">{v}</p>
//     </div>
//   );
// }

// function SeatBlockManager({
//   tripId,
//   seatsTotal,
//   seatConfig,
//   blocks,
//   onChanged,
// }: {
//   tripId: string;
//   seatsTotal: number;
//   seatConfig: SeatMapConfig;
//   blocks: { seat_no: number; seat_code: string; reason: string; note: string | null }[];
//   onChanged: () => void;
// }) {
//   const [seatNo, setSeatNo] = useState(1);
//   const [reason, setReason] = useState<"walk_in" | "agency" | "maintenance">("walk_in");
//   const [note, setNote] = useState("");

//   async function addBlock(e: React.FormEvent) {
//     e.preventDefault();
//     try {
//       await operatorService.blockSeat(tripId, { seatNo, reason, note });
//       toast.success("Seat blocked");
//       setNote("");
//       onChanged();
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Could not block seat");
//     }
//   }

//   async function removeBlock(no: number) {
//     try {
//       await operatorService.unblockSeat(tripId, no);
//       toast.success("Seat unblocked");
//       onChanged();
//     } catch {
//       toast.error("Could not unblock seat");
//     }
//   }

//   return (
//     <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
//       <p className="font-bold">Dynamic Seat Blocks (Walk-in / Agency / Maintenance)</p>
//       <form onSubmit={addBlock} className="mt-2 flex flex-wrap gap-2">
//         <select
//           value={seatNo}
//           onChange={(e) => setSeatNo(Number(e.target.value))}
//           className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//         >
//           {Array.from({ length: seatsTotal }, (_, i) => i + 1).map((n) => (
//             <option key={n} value={n}>
//               {formatSeatCode(n, seatConfig)} (#{n})
//             </option>
//           ))}
//         </select>
//         <select
//           value={reason}
//           onChange={(e) => setReason(e.target.value as "walk_in" | "agency" | "maintenance")}
//           className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//         >
//           <option value="walk_in">Walk-in</option>
//           <option value="agency">Agency hold</option>
//           <option value="maintenance">Maintenance</option>
//         </select>
//         <input
//           value={note}
//           onChange={(e) => setNote(e.target.value)}
//           placeholder="Optional note"
//           className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//         />
//         <button className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
//           Block seat
//         </button>
//       </form>
//       {blocks.length > 0 && (
//         <div className="mt-3 flex flex-wrap gap-2">
//           {blocks.map((b) => (
//             <span
//               key={b.seat_no}
//               className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-1 text-xs"
//             >
//               <strong>{b.seat_code}</strong> ({b.reason}
//               {b.note ? ` · ${b.note}` : ""})
//               <button
//                 type="button"
//                 onClick={() => removeBlock(b.seat_no)}
//                 className="font-bold text-destructive"
//               >
//                 ×
//               </button>
//             </span>
//           ))}
//         </div>
//       )}
//     </div>
//   );
// }

// function DispatchCommsPanel({ tripId }: { tripId: string }) {
//   const [msg, setMsg] = useState("");
//   const qc = useQueryClient();
//   const q = useQuery({
//     queryKey: ["dispatch-msgs", tripId],
//     refetchInterval: 10_000,
//     queryFn: () => operatorService.listDispatchMessages(tripId),
//   });

//   async function send(e: React.FormEvent) {
//     e.preventDefault();
//     if (!msg.trim()) return;
//     try {
//       await operatorService.sendDispatchMessage(tripId, msg.trim());
//       setMsg("");
//       qc.invalidateQueries({ queryKey: ["dispatch-msgs", tripId] });
//     } catch {
//       toast.error("Failed to send message");
//     }
//   }

//   return (
//     <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
//       <p className="font-bold">Dispatcher ↔ Bus Radio Log</p>
//       <form onSubmit={send} className="mt-2 flex gap-2">
//         <input
//           value={msg}
//           onChange={(e) => setMsg(e.target.value)}
//           placeholder="Message driver / conductor…"
//           className="flex-1 rounded-lg border bg-card px-3 py-1.5 text-xs"
//         />
//         <button className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground">
//           Send
//         </button>
//       </form>
//       <ul className="mt-3 max-h-40 space-y-1.5 overflow-y-auto text-xs">
//         {(q.data ?? []).map((m) => (
//           <li key={m.id} className="rounded bg-card px-2.5 py-1.5">
//             <strong className="uppercase">{m.sender_role}</strong> ({time(m.created_at)}): {m.message}
//           </li>
//         ))}
//       </ul>
//     </div>
//   );
// }

// function TeamPanel({
//   staff,
//   onChanged,
// }: {
//   staff: OperatorStaffMember[];
//   onChanged: () => void;
// }) {
//   const [fullName, setFullName] = useState("");
//   const [phone, setPhone] = useState("");
//   const [email, setEmail] = useState("");
//   const [role, setRole] = useState<"dispatcher" | "driver" | "conductor">("driver");
//   const [busy, setBusy] = useState(false);
//   const [lastProvisioned, setLastProvisioned] = useState<{
//     fullName: string | null;
//     role: string;
//     phone: string | null;
//     email: string | null;
//     createdNewUser: boolean;
//     temporaryPassword: string | null;
//     emailSent: boolean;
//     firebasePhoneReady: boolean;
//   } | null>(null);

//   async function add(e: React.FormEvent) {
//     e.preventDefault();
//     if (!phone.trim() && !email.trim()) {
//       toast.error("Enter a phone number or email address for the staff member");
//       return;
//     }
//     setBusy(true);
//     try {
//       const res = await operatorService.addStaff({
//         fullName: fullName.trim(),
//         ...(phone.trim() ? { phone: phone.trim() } : {}),
//         ...(email.trim() ? { email: email.trim() } : {}),
//         role,
//       });
//       setLastProvisioned(res);
//       toast.success(
//         res.createdNewUser
//           ? `Added ${res.fullName || role} with 5-digit temporary PIN`
//           : `Added ${res.fullName || role} to your team`,
//       );
//       setFullName("");
//       setPhone("");
//       setEmail("");
//       onChanged();
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Could not add staff member");
//     } finally {
//       setBusy(false);
//     }
//   }

//   return (
//     <div className="mt-6 space-y-6">
//       <form onSubmit={add} className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl">
//         <h2 className="flex items-center gap-2 text-lg font-semibold">
//           <Users className="size-5" /> Add team member (Owner only)
//         </h2>
//         <p className="text-xs text-muted-foreground">
//           Add drivers, conductors, or dispatchers directly using their phone number (Firebase Phone
//           OTP ready) and/or email (Brevo welcome email). New staff accounts receive a 5-digit
//           temporary PIN so they can sign into the Crew App right away and update their credentials
//           in Profile.
//         </p>
//         <div className="grid gap-2 sm:grid-cols-2">
//           <input
//             required
//             value={fullName}
//             onChange={(e) => setFullName(e.target.value)}
//             placeholder="Full name (e.g. John Banda)"
//             className="input"
//           />
//           <select
//             value={role}
//             onChange={(e) => setRole(e.target.value as "dispatcher" | "driver" | "conductor")}
//             className="input"
//           >
//             <option value="driver">Driver</option>
//             <option value="conductor">Conductor</option>
//             <option value="dispatcher">Dispatcher</option>
//           </select>
//           <input
//             type="tel"
//             value={phone}
//             onChange={(e) => setPhone(e.target.value)}
//             placeholder="Phone number (e.g. 0766738617)"
//             className="input"
//           />
//           <input
//             type="email"
//             value={email}
//             onChange={(e) => setEmail(e.target.value)}
//             placeholder="Email address (optional if phone set)"
//             className="input"
//           />
//         </div>
//         <button
//           disabled={busy}
//           className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
//         >
//           {busy ? "Adding…" : "Add staff & generate PIN"}
//         </button>

//         {lastProvisioned && (
//           <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-50/70 p-4 text-xs space-y-1.5">
//             <p className="font-bold text-emerald-950">
//               {lastProvisioned.fullName || "Staff member"} ({lastProvisioned.role.toUpperCase()}) added to team
//             </p>
//             {lastProvisioned.temporaryPassword ? (
//               <div className="flex flex-wrap items-center gap-2">
//                 <span>5-digit temporary PIN:</span>
//                 <code className="rounded bg-white px-2.5 py-1 text-sm font-bold tracking-widest text-primary border">
//                   {lastProvisioned.temporaryPassword}
//                 </code>
//                 <button
//                   type="button"
//                   onClick={() => {
//                     navigator.clipboard?.writeText(lastProvisioned.temporaryPassword ?? "");
//                     toast.success("Temporary PIN copied");
//                   }}
//                   className="rounded border bg-white px-2 py-0.5 font-semibold text-primary"
//                 >
//                   Copy
//                 </button>
//               </div>
//             ) : (
//               <p className="text-muted-foreground">
//                 Existing account linked — they can sign in with their current password, Phone OTP, or Email OTP.
//               </p>
//             )}
//             <p className="text-emerald-900">
//               {lastProvisioned.emailSent
//                 ? `Welcome email + credentials sent via Brevo to ${lastProvisioned.email}.`
//                 : lastProvisioned.email
//                   ? `Email (${lastProvisioned.email}) linked — configure Brevo API keys to auto-send welcome emails.`
//                   : "No email entered; share the 5-digit PIN or have them use Phone OTP."}
//               {lastProvisioned.phone
//                 ? ` Phone (${lastProvisioned.phone}) is ${lastProvisioned.firebasePhoneReady ? "ready for Firebase Phone OTP sign-in." : "enabled for 5-digit PIN sign-in."}`
//                 : ""}
//             </p>
//           </div>
//         )}
//       </form>

//       <div className="space-y-2">
//         {staff.map((m) => (
//           <div
//             key={m.user_id}
//             className="flex items-center justify-between rounded-xl border bg-card p-4 text-sm"
//           >
//             <div>
//               <p className="font-semibold">
//                 {m.full_name || m.phone || m.email}{" "}
//                 <span className="rounded-full bg-secondary px-2 py-0.5 text-xs uppercase">
//                   {m.role}
//                 </span>
//               </p>
//               <p className="text-xs text-muted-foreground">
//                 {[m.phone, m.email].filter(Boolean).join(" · ")}
//               </p>
//             </div>
//             {m.role !== "owner" && (
//               <button
//                 type="button"
//                 onClick={async () => {
//                   await operatorService.removeStaff(m.user_id);
//                   toast.success("Removed");
//                   onChanged();
//                 }}
//                 className="text-xs font-semibold text-destructive underline"
//               >
//                 Remove
//               </button>
//             )}
//           </div>
//         ))}
//       </div>
//     </div>
//   );
// }

// function ScheduleTemplatesPanel({
//   drivers,
//   conductors,
//   onGenerated,
// }: {
//   drivers: OperatorStaffMember[];
//   conductors: OperatorStaffMember[];
//   onGenerated: () => void;
// }) {
//   const qc = useQueryClient();
//   const q = useQuery({
//     queryKey: ["op-templates"],
//     queryFn: () => operatorService.listTemplates(),
//   });
//   const [origin, setOrigin] = useState("Lusaka");
//   const [destination, setDestination] = useState("Kitwe");
//   const [departTimeLocal, setDepartTimeLocal] = useState("07:00");
//   const [durationMinutes, setDurationMinutes] = useState(300);
//   const [price, setPrice] = useState(350);
//   const [seatsTotal, setSeatsTotal] = useState(60);
//   const [busType, setBusType] = useState("Standard");
//   const [busName, setBusName] = useState("");
//   const [distanceKm, setDistanceKm] = useState("");
//   const [driverUserId, setDriverUserId] = useState(drivers[0]?.user_id ?? "");
//   const [conductorUserId, setConductorUserId] = useState("");
//   const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
//   const [startDate, setStartDate] = useState(
//     new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }),
//   );

//   async function saveTemplate(e: React.FormEvent) {
//     e.preventDefault();
//     if (!driverUserId) {
//       toast.error("Assign a driver from Team before saving a schedule template");
//       return;
//     }
//     try {
//       await operatorService.createTemplate({
//         origin,
//         destination,
//         departTimeLocal,
//         durationMinutes,
//         price,
//         seatsTotal,
//         busType,
//         busName: busName.trim() || null,
//         distanceKm: distanceKm ? Number(distanceKm) : null,
//         driverUserId,
//         conductorUserId: conductorUserId || null,
//         isPermanent: true,
//         stops: [],
//         daysOfWeek: days,
//       });
//       toast.success("Permanent schedule template saved");
//       qc.invalidateQueries({ queryKey: ["op-templates"] });
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Could not save template");
//     }
//   }

//   return (
//     <div className="mt-6 space-y-6">
//       <form onSubmit={saveTemplate} className="grid gap-3 rounded-2xl border bg-card p-5 sm:grid-cols-3">
//         <h2 className="text-lg font-semibold sm:col-span-3">New permanent weekly schedule</h2>
//         <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="Origin" className="input" required />
//         <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination" className="input" required />
//         <input type="time" value={departTimeLocal} onChange={(e) => setDepartTimeLocal(e.target.value)} className="input" required />
//         <input type="number" min={15} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} placeholder="Duration (min)" className="input" required />
//         <input type="number" min={1} value={price} onChange={(e) => setPrice(Number(e.target.value))} placeholder="Base price (K)" className="input" required />
//         <select value={busType} onChange={(e) => setBusType(e.target.value)} className="input">
//           {BUS_TYPES.map((b) => <option key={b}>{b}</option>)}
//         </select>
//         <input value={busName} onChange={(e) => setBusName(e.target.value)} placeholder="Bus name / plate (optional)" className="input" />
//         <input type="number" min={1} max={100} value={seatsTotal} onChange={(e) => setSeatsTotal(Number(e.target.value))} placeholder="Seats" className="input" required />
//         <input type="number" min={1} value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} placeholder="Distance km (optional)" className="input" />
//         <select
//           required
//           value={driverUserId}
//           onChange={(e) => setDriverUserId(e.target.value)}
//           className="input"
//         >
//           <option value="">Select driver (required)</option>
//           {drivers.map((d) => (
//             <option key={d.user_id} value={d.user_id}>
//               Driver: {d.full_name || d.phone || d.email}
//             </option>
//           ))}
//         </select>
//         <select
//           value={conductorUserId}
//           onChange={(e) => setConductorUserId(e.target.value)}
//           className="input"
//         >
//           <option value="">Conductor (optional)</option>
//           {conductors.map((c) => (
//             <option key={c.user_id} value={c.user_id}>
//               Conductor: {c.full_name || c.phone || c.email}
//             </option>
//           ))}
//         </select>
//         <div className="flex flex-wrap items-center gap-1.5 sm:col-span-3">
//           {[["M", 1], ["T", 2], ["W", 3], ["T", 4], ["F", 5], ["S", 6], ["S", 7]].map(([lbl, d]) => {
//             const num = Number(d);
//             const active = days.includes(num);
//             return (
//               <button
//                 key={num}
//                 type="button"
//                 onClick={() => setDays(active ? days.filter((x) => x !== num) : [...days, num])}
//                 className={`rounded-full px-3 py-1 text-xs font-bold ${active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
//                   }`}
//               >
//                 {lbl}
//               </button>
//             );
//           })}
//         </div>
//         <button className="rounded-xl bg-accent py-2.5 text-sm font-bold text-accent-foreground sm:col-span-3">
//           Save permanent schedule
//         </button>
//       </form>

//       <div className="space-y-3">
//         <div className="flex items-center gap-2 text-sm">
//           <span>Generate starting:</span>
//           <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input w-44" />
//         </div>
//         {(q.data ?? []).map((tpl) => (
//           <div key={tpl.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
//             <div>
//               <p className="font-semibold">
//                 {tpl.origin} → {tpl.destination} · {tpl.depart_time_local} ({tpl.duration_minutes} min)
//               </p>
//               <p className="text-xs text-muted-foreground">
//                 {kwacha(tpl.price)} · {tpl.bus_type} · {tpl.seats_total} seats
//                 {tpl.driver_name ? ` · Driver: ${tpl.driver_name}` : ""}
//                 {tpl.conductor_name ? ` · Conductor: ${tpl.conductor_name}` : ""}
//               </p>
//             </div>
//             <button
//               type="button"
//               onClick={async () => {
//                 const res = await operatorService.generateFromTemplate(tpl.id, {
//                   startDate,
//                   daysAhead: 14,
//                 });
//                 toast.success(`Generated ${res.createdCount} trip(s) for the next 14 days.`);
//                 onGenerated();
//               }}
//               className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
//             >
//               Generate next 14 days
//             </button>
//           </div>
//         ))}
//       </div>
//     </div>
//   );
// }

// function ReconciliationPanel() {
//   const [from, setFrom] = useState("");
//   const [to, setTo] = useState("");
//   const q = useQuery({
//     queryKey: ["op-reconciliation", from, to],
//     queryFn: () => operatorService.getReconciliation(from || undefined, to || undefined),
//   });

//   const s = q.data?.summary;

//   return (
//     <div className="mt-6 space-y-5">
//       <div className="flex flex-wrap items-end justify-between gap-3">
//         <div className="flex flex-wrap gap-2 text-xs">
//           <label className="flex flex-col gap-1">
//             From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input" />
//           </label>
//           <label className="flex flex-col gap-1">
//             To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input" />
//           </label>
//         </div>
//         <a
//           href={`/api/v1/operator/reconciliation/csv${from || to ? `?from=${from}&to=${to}` : ""}`}
//           className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-semibold"
//         >
//           <Download className="size-4" /> Export CSV ledger
//         </a>
//       </div>

//       {s && (
//         <div className="grid gap-3 sm:grid-cols-4">
//           <Stat k="Mobile Money confirmed" v={kwacha(s.mobileMoneyConfirmed)} />
//           <Stat k="Cash at boarding" v={kwacha(s.cashCollected)} />
//           <Stat k={`Platform fee (${s.platformFeePct}%)`} v={kwacha(s.platformCommission)} />
//           <Stat k="Net Mobile Money payout" v={kwacha(s.netOperatorPayout)} />
//         </div>
//       )}

//       <div className="overflow-x-auto rounded-xl border bg-card">
//         <table className="w-full text-left text-xs">
//           <thead className="border-b bg-secondary uppercase text-muted-foreground">
//             <tr>
//               <th className="p-3">Ref</th>
//               <th className="p-3">Passenger</th>
//               <th className="p-3">Route</th>
//               <th className="p-3">Method</th>
//               <th className="p-3">Status</th>
//               <th className="p-3">Amount</th>
//             </tr>
//           </thead>
//           <tbody>
//             {(q.data?.entries ?? []).map((e) => (
//               <tr key={e.booking_id} className="border-t">
//                 <td className="p-3 font-semibold">{e.ticket_code}</td>
//                 <td className="p-3">{e.passenger_name}</td>
//                 <td className="p-3">
//                   {e.origin} → {e.destination}
//                 </td>
//                 <td className="p-3">{paymentLabel(e.payment_method)}</td>
//                 <td className="p-3">{e.payment_status} / {e.status}</td>
//                 <td className="p-3 font-semibold">{kwacha(e.total)}</td>
//               </tr>
//             ))}
//           </tbody>
//         </table>
//       </div>
//     </div>
//   );
// }

// type Stop = { kind: "pickup" | "dropoff"; name: string; time: string };

// const WEEKDAYS = [
//   { n: 1, short: "Mon" },
//   { n: 2, short: "Tue" },
//   { n: 3, short: "Wed" },
//   { n: 4, short: "Thu" },
//   { n: 5, short: "Fri" },
//   { n: 6, short: "Sat" },
//   { n: 7, short: "Sun" },
// ] as const;

// function NewTrip({
//   operatorId,
//   role,
//   drivers,
//   conductors,
//   onGoToTeam,
//   onDone,
// }: {
//   operatorId: string;
//   role: "owner" | "dispatcher";
//   drivers: OperatorStaffMember[];
//   conductors: OperatorStaffMember[];
//   onGoToTeam: () => void;
//   onDone: (message?: string) => void;
// }) {
//   const [serviceMode, setServiceMode] = useState<"direct_express" | "enroute_segmented">("direct_express");
//   const [scheduleMode, setScheduleMode] = useState<"once" | "permanent">("once");
//   const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1]);
//   const [departDatetime, setDepartDatetime] = useState<string>("");
//   const [etaDatetime, setEtaDatetime] = useState<string>("");
//   const [departTimeLocal, setDepartTimeLocal] = useState<string>("06:00");
//   const [etaTimeLocal, setEtaTimeLocal] = useState<string>("12:00");
//   const [stop0Manual, setStop0Manual] = useState(false);
//   const [stop1Manual, setStop1Manual] = useState(false);

//   const [masterPriceInput, setMasterPriceInput] = useState<string>("");
//   const [originInput, setOriginInput] = useState<string>("");
//   const [destinationInput, setDestinationInput] = useState<string>("");
//   const [intermediateStops, setIntermediateStops] = useState<
//     { name: string; time: string; allowPickup: boolean; allowDropoff: boolean }[]
//   >([]);
//   const [segmentPrices, setSegmentPrices] = useState<string[]>([""]);
//   const [stops, setStops] = useState<Stop[]>([
//     { kind: "pickup", name: "", time: "" },
//     { kind: "dropoff", name: "", time: "" },
//   ]);
//   const [leftCols, setLeftCols] = useState(2);
//   const [rightCols, setRightCols] = useState(2);
//   const [tiers, setTiers] = useState<SeatTierConfig[]>([
//     { id: "luxury", name: "Luxury", price: null, rows: ["A", "B"] },
//     { id: "economy", name: "Economy", price: null, rows: [] },
//   ]);
//   const [amenities, setAmenities] = useState<string[]>(["AC", "USB Charging"]);
//   const [driverUserId, setDriverUserId] = useState(drivers[0]?.user_id ?? "");
//   const [conductorUserId, setConductorUserId] = useState("");
//   const [busy, setBusy] = useState(false);

//   const resolvedDriverId = driverUserId || drivers[0]?.user_id || "";
//   const stop0Value = stop0Manual
//     ? (stops[0]?.time ?? "")
//     : scheduleMode === "permanent"
//       ? departTimeLocal
//       : departDatetime;
//   const stop1Value = stop1Manual
//     ? (stops[1]?.time ?? "")
//     : scheduleMode === "permanent"
//       ? etaTimeLocal
//       : etaDatetime;

//   const safeLeft = Math.min(4, Math.max(1, Number.isFinite(leftCols) ? leftCols : 2));
//   const safeRight = Math.min(4, Math.max(1, Number.isFinite(rightCols) ? rightCols : 2));

//   const enrouteOrderedNames = [
//     originInput.trim() || "Origin",
//     ...intermediateStops.map((s, idx) => s.name.trim() || `Intermediate Stop ${idx + 1}`),
//     destinationInput.trim() || "Destination",
//   ];
//   const expectedSegments = Math.max(1, enrouteOrderedNames.length - 1);
//   const masterNgwee = Math.round((Number(masterPriceInput) || 0) * 100);
//   const segNgweeList = Array.from({ length: expectedSegments }, (_, idx) =>
//     Math.round((Number(segmentPrices[idx] ?? 0) || 0) * 100),
//   );
//   const segSumNgwee = segNgweeList.reduce((acc, x) => acc + x, 0);
//   const allSegsPositive = segNgweeList.every((x) => x > 0);
//   const segReconciles =
//     serviceMode === "direct_express" ||
//     (masterNgwee > 0 && allSegsPositive && segSumNgwee === masterNgwee);

//   function autoSplitSegmentsEvenly() {
//     if (masterNgwee <= 0) {
//       toast.error("Enter a valid master full-route price first");
//       return;
//     }
//     const base = Math.floor(masterNgwee / expectedSegments);
//     const rem = masterNgwee - base * expectedSegments;
//     const next = Array.from({ length: expectedSegments }, (_, i) =>
//       ((i === expectedSegments - 1 ? base + rem : base) / 100).toFixed(2),
//     );
//     setSegmentPrices(next);
//   }

//   return (
//     <form
//       className="mt-6 grid gap-3 rounded-2xl bg-card p-6 shadow-sm md:grid-cols-2"
//       onSubmit={async (e) => {
//         e.preventDefault();
//         if (!resolvedDriverId) {
//           toast.error("Assign a driver from your Team before creating a trip.");
//           return;
//         }
//         const f = new FormData(e.currentTarget);
//         let depart: string | undefined;
//         let eta: string | undefined;
//         if (scheduleMode === "once") {
//           try {
//             depart = lusakaToIso(departDatetime);
//             eta = lusakaToIso(etaDatetime);
//           } catch (err) {
//             toast.error(err instanceof Error ? err.message : "Invalid departure/ETA date");
//             return;
//           }
//           if (eta <= depart) {
//             toast.error("ETA must be after departure");
//             return;
//           }
//         } else {
//           if (!departTimeLocal || !etaTimeLocal) {
//             toast.error("Set departure and arrival times for your permanent weekly route");
//             return;
//           }
//           if (daysOfWeek.length === 0) {
//             toast.error("Select at least one weekday for a permanent route");
//             return;
//           }
//         }

//         if (serviceMode === "enroute_segmented" && intermediateStops.some((s) => !s.name.trim())) {
//           toast.error("Enter a terminal/stop name for every intermediate stop");
//           return;
//         }
//         if (serviceMode === "enroute_segmented" && !segReconciles) {
//           toast.error(
//             `Consecutive segment fares (K${(segSumNgwee / 100).toFixed(2)}) must equal the full-route master fare (K${(masterNgwee / 100).toFixed(2)})`,
//           );
//           return;
//         }

//         setBusy(true);
//         try {
//           const originVal = String(f.get("origin")).trim();
//           const destVal = String(f.get("destination")).trim();

//           const toStopTiming = (val: string) => {
//             if (!val) return {};
//             if (scheduleMode === "permanent") {
//               return { stopTimeLocal: val.slice(0, 5), stopTime: null };
//             }
//             return { stopTime: lusakaToIso(val), stopTimeLocal: null };
//           };

//           const builtStops =
//             serviceMode === "enroute_segmented"
//               ? [
//                 {
//                   stopSequence: 1,
//                   kind: "pickup" as const,
//                   name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
//                   ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
//                   allowPickup: true,
//                   allowDropoff: false,
//                 },
//                 ...intermediateStops.map((s, idx) => ({
//                   stopSequence: idx + 2,
//                   kind: "pickup" as const,
//                   name: s.name.trim(),
//                   ...(s.time ? toStopTiming(s.time) : { stopTime: null }),
//                   allowPickup: s.allowPickup,
//                   allowDropoff: s.allowDropoff,
//                 })),
//                 {
//                   stopSequence: intermediateStops.length + 2,
//                   kind: "dropoff" as const,
//                   name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
//                   ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
//                   allowPickup: false,
//                   allowDropoff: true,
//                 },
//               ]
//               : [
//                 {
//                   stopSequence: 1,
//                   kind: "pickup" as const,
//                   name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
//                   ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
//                   allowPickup: true,
//                   allowDropoff: false,
//                 },
//                 {
//                   stopSequence: 2,
//                   kind: "dropoff" as const,
//                   name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
//                   ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
//                   allowPickup: false,
//                   allowDropoff: true,
//                 },
//               ];

//           const builtSegmentFares =
//             serviceMode === "enroute_segmented"
//               ? Array.from({ length: expectedSegments }, (_, idx) => ({
//                 fromStopSequence: idx + 1,
//                 toStopSequence: idx + 2,
//                 amountZmw: Number(segmentPrices[idx]),
//               }))
//               : undefined;

//           const cleanTiers = tiers
//             .filter((t) => t.name.trim())
//             .map((t, i) => ({
//               id: t.id.trim() || `tier-${i + 1}`,
//               name: t.name.trim(),
//               price: t.price !== null && Number.isFinite(t.price) && t.price > 0 ? Number(t.price) : null,
//               rows: t.rows.map((r) => r.trim().toUpperCase()).filter((r) => r.length > 0 && r.length <= 4),
//             }));
//           const rawDist = String(f.get("distance_km") ?? "").trim();
//           const distanceKm = rawDist && Number(rawDist) > 0 ? Number(rawDist) : null;

//           const created = await operatorService.createTrip({
//             operatorId,
//             serviceMode,
//             origin: originVal,
//             destination: destVal,
//             ...(scheduleMode === "once"
//               ? { departAt: depart!, etaAt: eta! }
//               : { departTimeLocal, etaTimeLocal }),
//             price: Number(f.get("price")),
//             seatsTotal: Number(f.get("seats")),
//             busType: String(f.get("bus_type")),
//             busName: String(f.get("bus_name") ?? "").trim() || null,
//             distanceKm,
//             seatLayout: `${safeLeft}x${safeRight}`,
//             seatConfig: {
//               leftCols: safeLeft,
//               rightCols: safeRight,
//               tiers: cleanTiers,
//             },
//             amenities,
//             driverUserId: resolvedDriverId,
//             conductorUserId: conductorUserId || null,
//             scheduleMode,
//             ...(scheduleMode === "permanent" ? { daysOfWeek, horizonDays: 30 } : {}),
//             stops: builtStops,
//             ...(builtSegmentFares ? { segmentFares: builtSegmentFares } : {}),
//           });
//           onDone(
//             scheduleMode === "permanent"
//               ? `Permanent weekly ${serviceMode === "enroute_segmented" ? "enroute " : "express "}route saved (${created.createdCount} upcoming departures created)`
//               : `${serviceMode === "enroute_segmented" ? "Enroute segmented trip" : "Direct express trip"} created`,
//           );
//         } catch (err) {
//           toast.error(err instanceof Error ? err.message : "Couldn't create trip");
//         } finally {
//           setBusy(false);
//         }
//       }}
//     >
//       <h2 className="text-xl font-semibold md:col-span-2">New trip</h2>

//       {/* Operator Service Mode Selection: Direct Express vs Enroute Segmented */}
//       <div className="space-y-2 rounded-xl border bg-background p-4 md:col-span-2">
//         <p className="text-sm font-bold">Bus service mode</p>
//         <div className="grid gap-2 sm:grid-cols-2">
//           <button
//             type="button"
//             onClick={() => setServiceMode("direct_express")}
//             className={`rounded-xl border p-3 text-left transition ${serviceMode === "direct_express"
//               ? "border-primary bg-primary/10 text-primary"
//               : "bg-card text-muted-foreground"
//               }`}
//           >
//             <p className="text-sm font-bold">Direct Express (Point-to-Point)</p>
//             <p className="mt-0.5 text-xs">
//               Zero intermediate stops. Origin to destination express service with single full-route fare.
//             </p>
//           </button>
//           <button
//             type="button"
//             onClick={() => {
//               setServiceMode("enroute_segmented");
//               if (intermediateStops.length === 0) {
//                 setIntermediateStops([
//                   { name: "", time: "", allowPickup: true, allowDropoff: true },
//                 ]);
//                 setSegmentPrices(["", ""]);
//               }
//             }}
//             className={`rounded-xl border p-3 text-left transition ${serviceMode === "enroute_segmented"
//               ? "border-primary bg-primary/10 text-primary"
//               : "bg-card text-muted-foreground"
//               }`}
//           >
//             <p className="text-sm font-bold">Enroute Bus (Segmented Stops)</p>
//             <p className="mt-0.5 text-xs">
//               Ordered intermediate stops, segment pricing reconciled to master fare, seat reuse across legs, and boarding + disembark QR scans.
//             </p>
//           </button>
//         </div>
//       </div>

//       {/* Schedule Mode: One-off vs Permanent Fixed Route */}
//       <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
//         <div className="flex flex-wrap items-center justify-between gap-2">
//           <p className="text-sm font-bold">Route schedule frequency</p>
//           <div className="flex gap-2 text-xs font-bold">
//             <button
//               type="button"
//               onClick={() => {
//                 setScheduleMode("once");
//                 setStop0Manual(false);
//                 setStop1Manual(false);
//               }}
//               className={`rounded-full px-3 py-1.5 ${scheduleMode === "once" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
//                 }`}
//             >
//               One-off departure
//             </button>
//             <button
//               type="button"
//               onClick={() => {
//                 setScheduleMode("permanent");
//                 setStop0Manual(false);
//                 setStop1Manual(false);
//               }}
//               className={`rounded-full px-3 py-1.5 ${scheduleMode === "permanent" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
//                 }`}
//             >
//               Permanent fixed weekly route
//             </button>
//           </div>
//         </div>
//         {scheduleMode === "permanent" && (
//           <div className="space-y-2 text-xs">
//             <p className="text-muted-foreground">
//               No calendar date required — choose the weekly operating days and departure/arrival times. Travellers selecting any future date will automatically see matching weekday departures.
//             </p>
//             <div className="flex flex-wrap gap-1.5">
//               {WEEKDAYS.map((w) => {
//                 const on = daysOfWeek.includes(w.n);
//                 return (
//                   <button
//                     key={w.n}
//                     type="button"
//                     onClick={() =>
//                       setDaysOfWeek(on ? daysOfWeek.filter((x) => x !== w.n) : [...daysOfWeek, w.n])
//                     }
//                     className={`rounded-full px-3 py-1 font-bold ${on ? "bg-accent text-accent-foreground" : "border bg-card text-muted-foreground"
//                       }`}
//                   >
//                     {w.short}
//                   </button>
//                 );
//               })}
//             </div>
//           </div>
//         )}
//       </div>

//       <input
//         name="origin"
//         required
//         value={originInput}
//         onChange={(e) => setOriginInput(e.target.value)}
//         placeholder="From (e.g. Lusaka)"
//         className="input"
//       />
//       <input
//         name="destination"
//         required
//         value={destinationInput}
//         onChange={(e) => setDestinationInput(e.target.value)}
//         placeholder="To (e.g. Ndola)"
//         className="input"
//       />
//       {scheduleMode === "once" ? (
//         <>
//           <label className="text-xs font-bold uppercase text-muted-foreground">
//             Departure date &amp; time
//             <input
//               name="depart"
//               type="datetime-local"
//               required
//               value={departDatetime}
//               onChange={(e) => {
//                 const val = e.target.value;
//                 setDepartDatetime(val);
//                 if (val) {
//                   const datePart = val.split("T")[0];
//                   if (datePart) {
//                     const d = new Date(`${datePart}T12:00:00+02:00`).getUTCDay();
//                     setDaysOfWeek([d === 0 ? 7 : d]);
//                   }
//                 }
//               }}
//               className="input mt-1"
//             />
//           </label>
//           <label className="text-xs font-bold uppercase text-muted-foreground">
//             ETA (arrival date &amp; time)
//             <input
//               name="eta"
//               type="datetime-local"
//               required
//               value={etaDatetime}
//               onChange={(e) => setEtaDatetime(e.target.value)}
//               className="input mt-1"
//             />
//           </label>
//         </>
//       ) : (
//         <>
//           <label className="text-xs font-bold uppercase text-muted-foreground">
//             Departure time (every selected weekday)
//             <input
//               name="depart_time"
//               type="time"
//               required
//               value={departTimeLocal}
//               onChange={(e) => setDepartTimeLocal(e.target.value)}
//               className="input mt-1"
//             />
//           </label>
//           <label className="text-xs font-bold uppercase text-muted-foreground">
//             Estimated arrival time
//             <input
//               name="eta_time"
//               type="time"
//               required
//               value={etaTimeLocal}
//               onChange={(e) => setEtaTimeLocal(e.target.value)}
//               className="input mt-1"
//             />
//           </label>
//         </>
//       )}
//       <input
//         name="price"
//         type="number"
//         min={1}
//         step="0.01"
//         required
//         value={masterPriceInput}
//         onChange={(e) => setMasterPriceInput(e.target.value)}
//         placeholder="Full-route master price per seat (K)"
//         className="input"
//       />
//       <input
//         name="seats"
//         type="number"
//         min={1}
//         max={100}
//         defaultValue={48}
//         required
//         placeholder="Seats"
//         className="input"
//       />
//       <select name="bus_type" className="input">
//         {BUS_TYPES.map((t) => (
//           <option key={t}>{t}</option>
//         ))}
//       </select>
//       <div className="grid grid-cols-2 gap-2">
//         <input name="bus_name" placeholder="Bus name / plate (e.g. ACT2522)" className="input" />
//         <input
//           name="distance_km"
//           type="number"
//           min={1}
//           max={10000}
//           placeholder="Distance (km, optional)"
//           className="input"
//         />
//       </div>

//       {/* Crew Assignment (Mandatory Driver + Optional Conductor) */}
//       <div className="space-y-2 rounded-xl border bg-background p-4 md:col-span-2">
//         <p className="text-sm font-bold">Crew assignment (shown to passengers)</p>
//         {drivers.length === 0 ? (
//           <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900">
//             <span>
//               A driver from your <strong>Team</strong> is required before creating a trip.
//             </span>
//             {role === "owner" ? (
//               <button
//                 type="button"
//                 onClick={onGoToTeam}
//                 className="rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground"
//               >
//                 Add driver in Team →
//               </button>
//             ) : (
//               <span>Ask your company Owner to add a driver in the Team tab.</span>
//             )}
//           </div>
//         ) : (
//           <div className="grid gap-3 md:grid-cols-2">
//             <label className="text-xs font-semibold">
//               Assigned driver (required)
//               <select
//                 required
//                 value={resolvedDriverId}
//                 onChange={(e) => setDriverUserId(e.target.value)}
//                 className="input mt-1"
//               >
//                 <option value="">Select driver…</option>
//                 {drivers.map((d) => (
//                   <option key={d.user_id} value={d.user_id}>
//                     {d.full_name || d.phone || d.email}
//                   </option>
//                 ))}
//               </select>
//             </label>
//             <label className="text-xs font-semibold">
//               Assigned conductor (optional)
//               <select
//                 value={conductorUserId}
//                 onChange={(e) => setConductorUserId(e.target.value)}
//                 className="input mt-1"
//               >
//                 <option value="">None (Driver handles QR boarding)</option>
//                 {conductors.map((c) => (
//                   <option key={c.user_id} value={c.user_id}>
//                     {c.full_name || c.phone || c.email}
//                   </option>
//                 ))}
//               </select>
//             </label>
//           </div>
//         )}
//       </div>

//       {/* Dynamic Seat Map & Tier Configurator */}
//       <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
//         <p className="text-sm font-bold">Seat map layout & custom tiers</p>
//         <div className="flex flex-wrap gap-3 text-xs">
//           <label className="flex items-center gap-2">
//             Left columns
//             <input
//               type="number"
//               min={1}
//               max={3}
//               value={leftCols}
//               onChange={(e) => setLeftCols(Number(e.target.value))}
//               className="w-16 rounded border bg-card px-2 py-1"
//             />
//           </label>
//           <label className="flex items-center gap-2">
//             Right columns
//             <input
//               type="number"
//               min={1}
//               max={3}
//               value={rightCols}
//               onChange={(e) => setRightCols(Number(e.target.value))}
//               className="w-16 rounded border bg-card px-2 py-1"
//             />
//           </label>
//         </div>

//         <div className="space-y-2">
//           {tiers.map((tier, idx) => (
//             <div key={tier.id} className="grid gap-2 sm:grid-cols-[1fr_140px_1fr_auto]">
//               <input
//                 value={tier.name}
//                 onChange={(e) =>
//                   setTiers(tiers.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)))
//                 }
//                 placeholder="Tier name (e.g. Luxury, Hospitality)"
//                 className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//               />
//               <input
//                 type="number"
//                 min={1}
//                 value={tier.price ?? ""}
//                 onChange={(e) =>
//                   setTiers(
//                     tiers.map((x, j) =>
//                       j === idx
//                         ? { ...x, price: e.target.value ? Number(e.target.value) : null }
//                         : x,
//                     ),
//                   )
//                 }
//                 placeholder="Tier price (K)"
//                 className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//               />
//               <input
//                 value={tier.rows.join(",")}
//                 onChange={(e) =>
//                   setTiers(
//                     tiers.map((x, j) =>
//                       j === idx
//                         ? {
//                           ...x,
//                           rows: e.target.value
//                             .split(",")
//                             .map((r) => r.trim().toUpperCase())
//                             .filter(Boolean),
//                         }
//                         : x,
//                     ),
//                   )
//                 }
//                 placeholder="Rows (e.g. A,B)"
//                 className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
//               />
//               <button
//                 type="button"
//                 onClick={() => setTiers(tiers.filter((_, j) => j !== idx))}
//                 className="px-2 text-xs text-muted-foreground"
//               >
//                 ✕
//               </button>
//             </div>
//           ))}
//           <button
//             type="button"
//             onClick={() =>
//               setTiers([
//                 ...tiers,
//                 { id: `tier-${Date.now()}`, name: "", price: null, rows: [] },
//               ])
//             }
//             className="text-xs font-bold text-accent"
//           >
//             + Add seat tier
//           </button>
//         </div>
//       </div>

//       {/* Amenities & Crew Assignment */}
//       <div className="space-y-2 md:col-span-2">
//         <p className="text-sm font-bold">Onboard amenities</p>
//         <div className="flex flex-wrap gap-2 text-xs">
//           {AMENITY_OPTIONS.map((a) => {
//             const on = amenities.includes(a);
//             return (
//               <button
//                 key={a}
//                 type="button"
//                 onClick={() =>
//                   setAmenities(on ? amenities.filter((x) => x !== a) : [...amenities, a])
//                 }
//                 className={`rounded-full border px-3 py-1 font-semibold ${on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
//                   }`}
//               >
//                 {a}
//               </button>
//             );
//           })}
//         </div>
//       </div>

//       <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
//         <p className="text-sm font-bold">
//           {serviceMode === "enroute_segmented"
//             ? "Terminal endpoints, intermediate stops & segment fares"
//             : "Origin & destination terminal points (Direct Express — no intermediate stops)"}
//         </p>

//         {serviceMode === "direct_express" ? (
//           <>
//             {[0, 1].map((i) => (
//               <div key={i} className="grid grid-cols-[120px_1fr_200px] gap-2">
//                 <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
//                   {i === 0 ? "1. Pick-up" : "2. Drop-off"}
//                 </span>
//                 <input
//                   value={stops[i]?.name ?? ""}
//                   onChange={(e) =>
//                     setStops(stops.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
//                   }
//                   placeholder={i === 0 ? "Origin terminal (e.g. Intercity Lusaka)" : "Destination terminal"}
//                   className="input"
//                 />
//                 <input
//                   type={scheduleMode === "permanent" ? "time" : "datetime-local"}
//                   value={i === 0 ? stop0Value : stop1Value}
//                   onChange={(e) => {
//                     if (i === 0) setStop0Manual(true);
//                     else setStop1Manual(true);
//                     setStops(stops.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)));
//                   }}
//                   className="input"
//                 />
//               </div>
//             ))}
//           </>
//         ) : (
//           <div className="space-y-3">
//             <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
//               <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
//                 1. Origin
//               </span>
//               <input
//                 value={stops[0]?.name ?? ""}
//                 onChange={(e) =>
//                   setStops(stops.map((x, j) => (j === 0 ? { ...x, name: e.target.value } : x)))
//                 }
//                 placeholder={`${originInput || "Origin"} terminal`}
//                 className="input"
//               />
//               <input
//                 type={scheduleMode === "permanent" ? "time" : "datetime-local"}
//                 value={stop0Value}
//                 onChange={(e) => {
//                   setStop0Manual(true);
//                   setStops(stops.map((x, j) => (j === 0 ? { ...x, time: e.target.value } : x)));
//                 }}
//                 className="input"
//               />
//             </div>

//             {intermediateStops.map((s, idx) => (
//               <div key={idx} className="grid gap-2 rounded-lg border bg-card p-2.5 sm:grid-cols-[95px_1fr_170px_auto]">
//                 <span className="flex items-center text-xs font-bold text-primary">
//                   #{idx + 2} Stop
//                 </span>
//                 <input
//                   value={s.name}
//                   onChange={(e) =>
//                     setIntermediateStops(
//                       intermediateStops.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)),
//                     )
//                   }
//                   placeholder="Intermediate town/terminal (e.g. Kabwe)"
//                   className="input"
//                 />
//                 <input
//                   type={scheduleMode === "permanent" ? "time" : "datetime-local"}
//                   value={s.time}
//                   onChange={(e) =>
//                     setIntermediateStops(
//                       intermediateStops.map((x, j) => (j === idx ? { ...x, time: e.target.value } : x)),
//                     )
//                   }
//                   className="input"
//                 />
//                 <div className="flex items-center gap-2 text-xs">
//                   <label className="inline-flex items-center gap-1">
//                     <input
//                       type="checkbox"
//                       checked={s.allowPickup}
//                       onChange={(e) =>
//                         setIntermediateStops(
//                           intermediateStops.map((x, j) =>
//                             j === idx ? { ...x, allowPickup: e.target.checked } : x,
//                           ),
//                         )
//                       }
//                     />{" "}
//                     Board
//                   </label>
//                   <label className="inline-flex items-center gap-1">
//                     <input
//                       type="checkbox"
//                       checked={s.allowDropoff}
//                       onChange={(e) =>
//                         setIntermediateStops(
//                           intermediateStops.map((x, j) =>
//                             j === idx ? { ...x, allowDropoff: e.target.checked } : x,
//                           ),
//                         )
//                       }
//                     />{" "}
//                     Drop
//                   </label>
//                   <button
//                     type="button"
//                     onClick={() => {
//                       const nextStops = intermediateStops.filter((_, j) => j !== idx);
//                       setIntermediateStops(nextStops);
//                       setSegmentPrices(Array(Math.max(1, nextStops.length + 1)).fill(""));
//                     }}
//                     className="px-1.5 font-bold text-destructive"
//                   >
//                     ✕
//                   </button>
//                 </div>
//               </div>
//             ))}

//             <button
//               type="button"
//               onClick={() => {
//                 const next = [
//                   ...intermediateStops,
//                   { name: "", time: "", allowPickup: true, allowDropoff: true },
//                 ];
//                 setIntermediateStops(next);
//                 setSegmentPrices(Array(next.length + 1).fill(""));
//               }}
//               className="text-xs font-bold text-accent"
//             >
//               + Add intermediate stop
//             </button>

//             <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
//               <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
//                 {intermediateStops.length + 2}. Destination
//               </span>
//               <input
//                 value={stops[1]?.name ?? ""}
//                 onChange={(e) =>
//                   setStops(stops.map((x, j) => (j === 1 ? { ...x, name: e.target.value } : x)))
//                 }
//                 placeholder={`${destinationInput || "Destination"} terminal`}
//                 className="input"
//               />
//               <input
//                 type={scheduleMode === "permanent" ? "time" : "datetime-local"}
//                 value={stop1Value}
//                 onChange={(e) => {
//                   setStop1Manual(true);
//                   setStops(stops.map((x, j) => (j === 1 ? { ...x, time: e.target.value } : x)));
//                 }}
//                 className="input"
//               />
//             </div>

//             <div className="mt-3 space-y-2 rounded-lg border bg-card p-3">
//               <div className="flex flex-wrap items-center justify-between gap-2">
//                 <p className="text-xs font-bold uppercase text-muted-foreground">
//                   Consecutive Segment Fares (Must equal master fare K{(masterNgwee / 100).toFixed(2)})
//                 </p>
//                 <button
//                   type="button"
//                   onClick={autoSplitSegmentsEvenly}
//                   className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
//                 >
//                   Auto-split master fare evenly
//                 </button>
//               </div>
//               <div className="grid gap-2 sm:grid-cols-2">
//                 {Array.from({ length: expectedSegments }, (_, idx) => (
//                   <label key={idx} className="text-xs font-semibold">
//                     {idx + 1}. {enrouteOrderedNames[idx]} → {enrouteOrderedNames[idx + 1]} (K)
//                     <input
//                       type="number"
//                       min={0.01}
//                       step="0.01"
//                       required
//                       value={segmentPrices[idx] ?? ""}
//                       onChange={(e) =>
//                         setSegmentPrices(
//                           Array.from({ length: expectedSegments }, (__, j) =>
//                             j === idx ? e.target.value : (segmentPrices[j] ?? ""),
//                           ),
//                         )
//                       }
//                       placeholder="Segment fare (K)"
//                       className="input mt-1"
//                     />
//                   </label>
//                 ))}
//               </div>
//               <p
//                 className={`text-xs font-bold ${segReconciles ? "text-emerald-700" : "text-destructive"
//                   }`}
//               >
//                 Segment sum: K{(segSumNgwee / 100).toFixed(2)} / Master: K{(masterNgwee / 100).toFixed(2)}{" "}
//                 {segReconciles ? "✓ Reconciled" : "(Mismatch — adjust segments or master fare)"}
//               </p>
//             </div>
//           </div>
//         )}
//       </div>

//       <button
//         disabled={busy || drivers.length === 0}
//         className="rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-60 md:col-span-2"
//       >
//         {busy ? "Saving…" : scheduleMode === "permanent" ? "Create permanent weekly route" : "Create trip"}
//       </button>
//     </form>
//   );
// }
