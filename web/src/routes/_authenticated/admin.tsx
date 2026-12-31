import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  RefreshCw,
  ShieldAlert,
  Tag,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { kwacha } from "@/lib/bus";
import { VerifiedBadge } from "@shared/components/VerifiedBadge";
import { authService } from "@/services/auth.service";
import { adminService } from "@/services/admin.service";

type AdminTab = "overview" | "operators" | "discrepancies" | "financials" | "support" | "system";
const VALID_TABS: readonly AdminTab[] = [
  "overview",
  "operators",
  "discrepancies",
  "financials",
  "support",
  "system",
];

export const Route = createFileRoute("/_authenticated/admin")({
  validateSearch: (s: Record<string, unknown>): { tab?: AdminTab } => {
    const raw = typeof s["tab"] === "string" ? (s["tab"] as AdminTab) : undefined;
    return raw && VALID_TABS.includes(raw) ? { tab: raw } : { tab: "overview" };
  },
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Admin Command Center — Trip Agent" },
      { name: "description", content: "Platform operations, operator verification, analytics, discrepancies, and promos." },
      { property: "og:title", content: "Admin Command Center — Trip Agent" },
      { property: "og:description", content: "Trip Agent platform administration." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Admin,
});

const STATUSES = ["new", "contacted", "confirmed", "completed", "cancelled"] as const;

function Admin() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const search = Route.useSearch();
  const tab: AdminTab = search.tab ?? "overview";
  const setTab = (next: AdminTab) =>
    navigate({ to: "/admin", search: { tab: next }, replace: true });

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => adminService.getMe(),
  });

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await authService.logout();
    navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
  }

  if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
  if (!me.data?.isAdmin) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">No access</h1>
        <p className="mt-2 text-muted-foreground">This account doesn't have admin console access.</p>
        <button onClick={signOut} className="mt-4 underline">
          Sign out
        </button>
      </main>
    );
  }

  const tabs: readonly [AdminTab, string][] = [
    ["overview", "Overview & Analytics"],
    ["operators", "Operators Verification"],
    ["discrepancies", "Discrepancies"],
    ["financials", "Financials & Promos"],
    ["support", "Bookings & Inquiries"],
    ["system", "System Health"],
  ];

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase text-accent">Platform Administration</p>
          <h1 className="mt-1 text-3xl font-semibold">Admin Command Center</h1>
          <p className="text-sm text-muted-foreground">
            {me.data.profile?.full_name || me.data.email} · {me.data.profile?.job_title ?? "Platform Manager"}
          </p>
        </div>
        <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">
          Sign out
        </button>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`rounded-full px-4 py-2 text-sm font-bold ${
              tab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && <OverviewTab onJump={setTab} />}
      {tab === "operators" && <OperatorsTab />}
      {tab === "discrepancies" && <DiscrepanciesTab />}
      {tab === "financials" && <FinancialsPromosTab />}
      {tab === "support" && <SupportTab />}
      {tab === "system" && <SystemTab />}
    </main>
  );
}

function KpiCard({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-[11px] font-bold uppercase text-muted-foreground">{k}</p>
      <p className="mt-1 text-2xl font-bold">{v}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function OverviewTab({ onJump }: { onJump: (t: AdminTab) => void }) {
  const q = useQuery({
    queryKey: ["admin-overview"],
    refetchInterval: 30_000,
    queryFn: () => adminService.getOverview(),
  });

  if (q.isLoading) return <p className="mt-6 text-muted-foreground">Loading platform telemetry…</p>;
  const d = q.data;
  if (!d) return null;
  const k = d.kpis;

  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          k="Gross Confirmed GMV"
          v={kwacha(k.gross_revenue)}
          sub={`${k.paid_bookings} paid · ${k.pending_bookings} pending`}
        />
        <KpiCard
          k={`Platform Commission (${k.platform_fee_pct}%)`}
          v={kwacha(k.platform_commission)}
          sub={`MoMo ${kwacha(k.mobile_money_revenue)} · Cash ${kwacha(k.cash_revenue)}`}
        />
        <KpiCard
          k="Operators & Fleet"
          v={`${k.total_operators} total`}
          sub={`${k.pending_operators} pending approval · ${k.active_trips} live on road`}
        />
        <KpiCard
          k="Trust & Growth"
          v={k.avg_rating !== null ? `${k.avg_rating} ★` : "—"}
          sub={`${k.total_users} accounts · ${k.open_discrepancies} open cases · ${k.active_promos} promos`}
        />
      </div>

      {(k.pending_operators > 0 || k.open_discrepancies > 0 || k.open_inquiries > 0) && (
        <div className="flex flex-wrap gap-2 rounded-2xl border border-amber-500/40 bg-amber-50/70 p-4 text-xs">
          <span className="font-bold text-amber-900">Action queue:</span>
          {k.pending_operators > 0 && (
            <button onClick={() => onJump("operators")} className="font-semibold text-primary underline">
              {k.pending_operators} operator approval(s)
            </button>
          )}
          {k.open_discrepancies > 0 && (
            <button onClick={() => onJump("discrepancies")} className="font-semibold text-destructive underline">
              {k.open_discrepancies} open discrepancy case(s)
            </button>
          )}
          {k.open_inquiries > 0 && (
            <button onClick={() => onJump("support")} className="font-semibold text-primary underline">
              {k.open_inquiries} open inquiry/inquiries
            </button>
          )}
        </div>
      )}

      <div className="rounded-2xl border bg-card p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BarChart3 className="size-5 text-primary" /> 14-Day Booking Revenue (ZMW)
        </h2>
        {d.dailySeries.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No booking volume recorded in the last 14 days.</p>
        ) : (
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.dailySeries}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenue" name="Revenue (K)" fill="#264d3b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border bg-card">
        <div className="border-b px-5 py-3">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <TrendingUp className="size-4 text-accent" /> Operator Performance Summary
          </h2>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-secondary uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Operator</th>
              <th className="p-3">Status</th>
              <th className="p-3">Trips</th>
              <th className="p-3">Seats Sold</th>
              <th className="p-3">Gross Paid</th>
              <th className="p-3">Platform Fee</th>
              <th className="p-3">Rating</th>
            </tr>
          </thead>
          <tbody>
            {d.operatorFinancials.map((o) => (
              <tr key={o.id} className="border-t">
                <td className="p-3 font-semibold">{o.name}</td>
                <td className="p-3">{o.approved ? "Approved" : "Pending"}</td>
                <td className="p-3">{o.trips_count}</td>
                <td className="p-3">{o.seats_sold}</td>
                <td className="p-3">{kwacha(o.gross_revenue)}</td>
                <td className="p-3 font-semibold text-primary">{kwacha(o.platform_commission)}</td>
                <td className="p-3">{o.rating_avg !== null ? `${o.rating_avg} ★` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OperatorsTab() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<"all" | "pending" | "approved">("all");
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [expiryDrafts, setExpiryDrafts] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ["admin-operators"],
    queryFn: () => adminService.listOperators(),
  });

  async function setApproved(id: string, approved: boolean) {
    try {
      await adminService.setOperatorApproved(id, approved);
      toast.success(approved ? "Operator approved and verified!" : "Operator hidden");
      qc.invalidateQueries({ queryKey: ["admin-operators"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    }
  }

  const allOperators = q.data ?? [];
  const reviewing = reviewingId ? allOperators.find((o) => o.id === reviewingId) ?? null : null;

  if (reviewing) {
    const docs = reviewing.documents ?? [];
    const approvedCount = docs.filter((d) => d.status === "approved").length;
    const canApprove = docs.length > 0 && approvedCount === docs.length;
    const pct = docs.length > 0 ? Math.round((approvedCount / docs.length) * 100) : 0;

    return (
      <div className="mt-6 space-y-5">
        <button
          type="button"
          onClick={() => setReviewingId(null)}
          className="text-sm font-semibold text-primary underline"
        >
          ← Back to Operators
        </button>

        <article className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              {reviewing.logo_data_url ? (
                <img
                  src={reviewing.logo_data_url}
                  alt={`${reviewing.name} logo`}
                  className="size-16 rounded-2xl border bg-white object-contain p-1.5"
                />
              ) : (
                <div className="flex size-16 items-center justify-center rounded-2xl border border-dashed text-[10px] font-bold text-muted-foreground">
                  NO LOGO
                </div>
              )}
              <div>
                <h2 className="flex flex-wrap items-center gap-2 font-display text-2xl font-semibold">
                  {reviewing.name}
                  {reviewing.approved && <VerifiedBadge size="md" />}
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-sans text-[11px] font-bold uppercase ${
                      reviewing.approved
                        ? "bg-emerald-100 text-emerald-800"
                        : reviewing.frozen_reason === "kyc_expired"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {reviewing.approved
                      ? "Verified"
                      : reviewing.frozen_reason === "kyc_expired"
                        ? "Frozen · Re-KYC Required"
                        : "Pending Verification"}
                  </span>
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {reviewing.phone}
                  {reviewing.tpin ? ` · TPIN: ${reviewing.tpin}` : ""} · joined{" "}
                  {new Date(reviewing.created_at).toLocaleDateString()} ·{" "}
                  {reviewing.trip_count ?? 0} trips · {reviewing.staff_count ?? 0} team staff
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={!reviewing.approved && !canApprove}
              onClick={() => setApproved(reviewing.id, !reviewing.approved)}
              title={
                !reviewing.approved && !canApprove
                  ? "Approve every uploaded document below before activating this operator"
                  : undefined
              }
              className={
                reviewing.approved
                  ? "rounded-full border px-5 py-2.5 text-sm font-bold"
                  : canApprove
                    ? "rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-accent-foreground shadow-sm"
                    : "cursor-not-allowed rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-accent-foreground opacity-50 blur-[1px]"
              }
            >
              {reviewing.approved ? "Approved · hide" : "Approve Operator Account"}
            </button>
          </div>

          <div className="space-y-2 rounded-xl border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span>Document Screening Progress</span>
              <span className={canApprove ? "text-emerald-700" : "text-amber-700"}>
                {approvedCount} / {docs.length} approved ({pct}%)
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full transition-all ${canApprove ? "bg-emerald-600" : "bg-amber-500"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            {!reviewing.approved && !canApprove && (
              <p className="text-xs text-muted-foreground">
                {docs.length === 0
                  ? "This operator has not uploaded any legal PDF documents yet. Their account remains frozen."
                  : "Review every PDF below. Once all documents are marked Approved, the Approve Operator Account button unlocks."}
              </p>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase text-muted-foreground">
              Uploaded Legal &amp; Business Documents ({docs.length}/5 PDF)
            </h3>
            {docs.length === 0 ? (
              <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                No PDF documents uploaded yet.
              </div>
            ) : (
              docs.map((doc) => {
                const draftExpiry = expiryDrafts[doc.id] ?? doc.expires_at ?? "";
                return (
                  <div
                    key={doc.id}
                    className={`space-y-3 rounded-xl border p-4 text-xs ${
                      doc.status === "approved"
                        ? "border-emerald-500/40 bg-emerald-50/40"
                        : doc.status === "rejected" || doc.status === "expired"
                          ? "border-destructive/40 bg-destructive/5"
                          : "bg-background"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          <span>{doc.doc_label}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              doc.status === "approved"
                                ? "bg-emerald-600 text-white"
                                : doc.status === "rejected" || doc.status === "expired"
                                  ? "bg-destructive text-destructive-foreground"
                                  : "bg-amber-200 text-amber-950"
                            }`}
                          >
                            {doc.status}
                          </span>
                        </p>
                        <p className="text-muted-foreground">
                          {doc.file_name} · {(doc.size_bytes / 1024).toFixed(0)} KB
                          {doc.expires_at ? ` · Expires ${doc.expires_at}` : ""}
                        </p>
                        {doc.admin_notes && (
                          <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-destructive">
                            <strong>Admin note:</strong> {doc.admin_notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const blob = await adminService.fetchOperatorDocumentBlob(reviewing.id, doc.id);
                              const url = URL.createObjectURL(blob);
                              window.open(url, "_blank", "noopener,noreferrer");
                              setTimeout(() => URL.revokeObjectURL(url), 60_000);
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Could not open PDF");
                            }
                          }}
                          className="rounded-lg border bg-card px-3 py-1.5 font-semibold hover:bg-secondary"
                        >
                          View PDF
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-3">
                      <label className="text-[11px] font-semibold text-muted-foreground">
                        Document Expiry Date (optional, triggers Re-KYC freeze on expiry)
                        <input
                          type="date"
                          value={draftExpiry}
                          onChange={(e) =>
                            setExpiryDrafts((prev) => ({ ...prev, [doc.id]: e.target.value }))
                          }
                          className="input mt-1 w-48 py-1 text-xs"
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await adminService.reviewOperatorDocument(reviewing.id, doc.id, {
                                status: "approved",
                                expiresAt: draftExpiry || null,
                              });
                              toast.success(`${doc.doc_label} approved`);
                              qc.invalidateQueries({ queryKey: ["admin-operators"] });
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Could not approve document");
                            }
                          }}
                          className="rounded-lg bg-emerald-700 px-3.5 py-2 font-bold text-white"
                        >
                          {doc.status === "approved" ? "✓ Save Expiry" : "Approve Doc"}
                        </button>
                        {doc.status !== "rejected" && (
                          <button
                            type="button"
                            onClick={async () => {
                              const note = window.prompt(
                                `Enter required reason for rejecting "${doc.doc_label}":`,
                              );
                              if (note === null) return;
                              if (!note.trim()) {
                                toast.error("A rejection reason is required so the operator knows what to fix.");
                                return;
                              }
                              try {
                                await adminService.reviewOperatorDocument(reviewing.id, doc.id, {
                                  status: "rejected",
                                  adminNotes: note.trim(),
                                });
                                toast.warning(`${doc.doc_label} rejected — operator notified`);
                                qc.invalidateQueries({ queryKey: ["admin-operators"] });
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not reject document");
                              }
                            }}
                            className="rounded-lg border border-destructive/50 bg-card px-3.5 py-2 font-bold text-destructive"
                          >
                            Reject
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </article>
      </div>
    );
  }

  const list = allOperators.filter((o) =>
    filter === "all" ? true : filter === "approved" ? o.approved : !o.approved,
  );

  return (
    <div className="mt-6 space-y-4">
      <div className="flex gap-2 text-xs font-bold">
        {(["all", "pending", "approved"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3.5 py-1.5 capitalize ${
              filter === f ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {list.length === 0 && (
        <p className="text-muted-foreground">No matching bus operators found.</p>
      )}

      {list.map((o) => {
        const docs = o.documents ?? [];
        const approvedCount = docs.filter((d) => d.status === "approved").length;
        const canApprove = docs.length > 0 && approvedCount === docs.length;
        const rejectedCount = docs.filter((d) => d.status === "rejected" || d.status === "expired").length;

        return (
          <article
            key={o.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4"
          >
            <div className="flex items-center gap-3">
              {o.logo_data_url ? (
                <img
                  src={o.logo_data_url}
                  alt={`${o.name} logo`}
                  className="size-12 rounded-xl border bg-white object-contain p-1"
                />
              ) : (
                <div className="flex size-12 items-center justify-center rounded-xl border border-dashed text-[10px] font-bold text-muted-foreground">
                  NO LOGO
                </div>
              )}
              <div>
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>{o.name}</span>
                  {o.approved && <VerifiedBadge size="sm" />}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      o.approved
                        ? "bg-emerald-100 text-emerald-800"
                        : o.frozen_reason === "kyc_expired"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {o.approved
                      ? "Verified"
                      : o.frozen_reason === "kyc_expired"
                        ? "Re-KYC Required"
                        : "Pending Verification"}
                  </span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {o.phone}
                  {o.tpin ? ` · TPIN: ${o.tpin}` : ""} · joined{" "}
                  {new Date(o.created_at).toLocaleDateString()} · {o.trip_count ?? 0} trips ·{" "}
                  {o.staff_count ?? 0} team staff
                  {o.rating_avg ? ` · ${o.rating_avg} ★` : ""}
                </p>
                <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                  Documents: <strong>{approvedCount}/{docs.length} approved</strong>
                  {rejectedCount > 0 ? (
                    <span className="ml-2 font-bold text-destructive">
                      · {rejectedCount} rejected/expired
                    </span>
                  ) : null}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setReviewingId(o.id)}
                className="rounded-full border border-primary/40 bg-background px-4 py-2 text-sm font-bold text-primary hover:bg-primary/5"
              >
                View
              </button>
              <button
                type="button"
                disabled={!o.approved && !canApprove}
                title={
                  !o.approved && !canApprove
                    ? "Click View and approve all uploaded documents first"
                    : undefined
                }
                onClick={() => setApproved(o.id, !o.approved)}
                className={
                  o.approved
                    ? "rounded-full border px-4 py-2 text-sm font-bold"
                    : canApprove
                      ? "rounded-full bg-accent px-4 py-2 text-sm font-bold text-accent-foreground"
                      : "cursor-not-allowed rounded-full bg-accent px-4 py-2 text-sm font-bold text-accent-foreground opacity-50 blur-[1px]"
                }
              >
                {o.approved ? "Approved · hide" : "Approve operator"}
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function DiscrepanciesTab() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-discrepancies"],
    refetchInterval: 20_000,
    queryFn: () => adminService.getDiscrepancies(),
  });
  const [kind, setKind] = useState<"user" | "operator" | "payment" | "telemetry" | "system">("operator");
  const [severity, setSeverity] = useState<"low" | "medium" | "high">("medium");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  async function logCase(e: React.FormEvent) {
    e.preventDefault();
    try {
      await adminService.createDiscrepancy({ kind, severity, title, description });
      toast.success("Discrepancy case created");
      setTitle("");
      setDescription("");
      qc.invalidateQueries({ queryKey: ["admin-discrepancies"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to log case");
    }
  }

  async function escalateSignal(payload: {
    kind: "user" | "operator" | "payment" | "telemetry";
    severity: "medium" | "high";
    title: string;
    description: string;
    operatorId?: string;
    tripId?: string;
    bookingId?: string;
  }) {
    try {
      await adminService.createDiscrepancy(payload);
      toast.success("Escalated to discrepancy case");
      qc.invalidateQueries({ queryKey: ["admin-discrepancies"] });
    } catch {
      toast.error("Could not escalate");
    }
  }

  const d = q.data;
  const sig = d?.signals;

  return (
    <div className="mt-6 space-y-6">
      {sig && (
        <div className="rounded-2xl border bg-card p-5 space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <AlertTriangle className="size-5 text-amber-600" /> Auto-Detected Platform Signals
          </h2>
          <div className="grid gap-3 md:grid-cols-2 text-xs">
            <div className="rounded-xl border bg-background p-3 space-y-1.5">
              <p className="font-bold">Cancelled trips with active passenger bookings ({sig.cancelledTripBookings.length})</p>
              {sig.cancelledTripBookings.map((b) => (
                <div key={b.booking_id} className="flex items-center justify-between gap-2 border-t pt-1.5">
                  <span>{b.ticket_code} · {b.passenger_name} ({b.operator_name})</span>
                  <button
                    type="button"
                    onClick={() =>
                      escalateSignal({
                        kind: "user",
                        severity: "high",
                        title: `Refund/rebooking needed for ${b.ticket_code}`,
                        description: `${b.operator_name} trip cancelled while booking ${b.ticket_code} (${b.passenger_name}) remains active.`,
                        operatorId: b.operator_id,
                        bookingId: b.booking_id,
                      })
                    }
                    className="font-bold text-primary underline"
                  >
                    Open case
                  </button>
                </div>
              ))}
              {sig.cancelledTripBookings.length === 0 && <p className="text-muted-foreground">None detected.</p>}
            </div>

            <div className="rounded-xl border bg-background p-3 space-y-1.5">
              <p className="font-bold">Departed trips with stale/missing GPS &gt;5m ({sig.staleGpsTrips.length})</p>
              {sig.staleGpsTrips.map((t) => (
                <div key={t.trip_id} className="flex items-center justify-between gap-2 border-t pt-1.5">
                  <span>{t.operator_name}: {t.origin} → {t.destination}</span>
                  <button
                    type="button"
                    onClick={() =>
                      escalateSignal({
                        kind: "telemetry",
                        severity: "medium",
                        title: `GPS dropout: ${t.operator_name} (${t.origin} → ${t.destination})`,
                        description: `Bus marked departed without fresh GPS coordinates within 5 minutes.`,
                        operatorId: t.operator_id,
                        tripId: t.trip_id,
                      })
                    }
                    className="font-bold text-primary underline"
                  >
                    Open case
                  </button>
                </div>
              ))}
              {sig.staleGpsTrips.length === 0 && <p className="text-muted-foreground">All active buses reporting normally.</p>}
            </div>
          </div>
        </div>
      )}

      <form onSubmit={logCase} className="grid gap-3 rounded-2xl border bg-card p-5 sm:grid-cols-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold sm:col-span-3">
          <ShieldAlert className="size-5 text-destructive" /> Log Discrepancy / Dispute
        </h2>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="input">
          <option value="operator">Operator issue</option>
          <option value="user">User / passenger dispute</option>
          <option value="payment">Payment mismatch</option>
          <option value="telemetry">Telemetry / GPS issue</option>
          <option value="system">System issue</option>
        </select>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)} className="input">
          <option value="low">Low severity</option>
          <option value="medium">Medium severity</option>
          <option value="high">High severity</option>
        </select>
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Case summary title"
          className="input"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Details, ticket ref, or operator context…"
          className="input sm:col-span-2"
        />
        <button className="rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground">
          Create case
        </button>
      </form>

      <div className="space-y-3">
        {(d?.cases ?? []).map((c) => (
          <article key={c.id} className="rounded-2xl border bg-card p-4 text-sm space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase text-accent">
                  {c.kind} · {c.severity} {c.operator_name ? `· ${c.operator_name}` : ""}
                </p>
                <p className="font-semibold">{c.title}</p>
                {c.description && <p className="text-xs text-muted-foreground">{c.description}</p>}
              </div>
              <select
                value={c.status}
                onChange={async (e) => {
                  await adminService.updateDiscrepancy(c.id, {
                    status: e.target.value as "open" | "investigating" | "resolved",
                  });
                  toast.success("Case updated");
                  qc.invalidateQueries({ queryKey: ["admin-discrepancies"] });
                  qc.invalidateQueries({ queryKey: ["admin-overview"] });
                }}
                className="rounded-lg border bg-background px-2.5 py-1 text-xs font-semibold capitalize"
              >
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const notes = String(new FormData(e.currentTarget).get("notes"));
                await adminService.updateDiscrepancy(c.id, { resolutionNotes: notes });
                toast.success("Resolution notes saved");
                qc.invalidateQueries({ queryKey: ["admin-discrepancies"] });
              }}
            >
              <input
                name="notes"
                defaultValue={c.resolution_notes ?? ""}
                placeholder="Resolution notes…"
                className="input flex-1 text-xs"
              />
              <button className="rounded-xl bg-secondary px-3 text-xs font-bold">Save notes</button>
            </form>
          </article>
        ))}
      </div>
    </div>
  );
}

function FinancialsPromosTab() {
  const qc = useQueryClient();
  const ovQ = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => adminService.getOverview(),
  });
  const promosQ = useQuery({
    queryKey: ["admin-promos"],
    queryFn: () => adminService.listPromos(),
  });

  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState(10);
  const [maxUses, setMaxUses] = useState("");

  async function addPromo(e: React.FormEvent) {
    e.preventDefault();
    try {
      await adminService.createPromo({
        code,
        description,
        discountType,
        discountValue,
        maxUses: maxUses ? Number(maxUses) : null,
      });
      toast.success("Promo code created");
      setCode("");
      setDescription("");
      setMaxUses("");
      qc.invalidateQueries({ queryKey: ["admin-promos"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create promo");
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <div className="border-b px-5 py-3">
          <h2 className="font-semibold">Operator Settlement &amp; Commission Ledger</h2>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-secondary uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Operator</th>
              <th className="p-3">Mobile Money Paid</th>
              <th className="p-3">Cash at Boarding</th>
              <th className="p-3">Commission ({ovQ.data?.kpis.platform_fee_pct ?? 5}%)</th>
              <th className="p-3">Net Operator Payout</th>
            </tr>
          </thead>
          <tbody>
            {(ovQ.data?.operatorFinancials ?? []).map((o) => (
              <tr key={o.id} className="border-t">
                <td className="p-3 font-semibold">{o.name}</td>
                <td className="p-3">{kwacha(o.mobile_money_revenue)}</td>
                <td className="p-3">{kwacha(o.cash_revenue)}</td>
                <td className="p-3 font-semibold text-primary">{kwacha(o.platform_commission)}</td>
                <td className="p-3 font-bold">{kwacha(o.net_payout)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form onSubmit={addPromo} className="grid gap-3 rounded-2xl border bg-card p-5 sm:grid-cols-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold sm:col-span-3">
          <Tag className="size-5 text-accent" /> Marketing &amp; Promo Campaigns
        </h2>
        <input
          required
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="Promo code (e.g. LUSAKA10)"
          className="input"
        />
        <select
          value={discountType}
          onChange={(e) => setDiscountType(e.target.value as "percent" | "fixed")}
          className="input"
        >
          <option value="percent">% Percentage discount</option>
          <option value="fixed">Fixed Kwacha (K) off</option>
        </select>
        <input
          required
          type="number"
          min={1}
          value={discountValue}
          onChange={(e) => setDiscountValue(Number(e.target.value))}
          placeholder="Discount value"
          className="input"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Campaign description"
          className="input sm:col-span-2"
        />
        <input
          type="number"
          min={1}
          value={maxUses}
          onChange={(e) => setMaxUses(e.target.value)}
          placeholder="Max redemptions (optional)"
          className="input"
        />
        <button className="rounded-xl bg-accent py-2.5 text-sm font-bold text-accent-foreground sm:col-span-3">
          Launch promo code
        </button>
      </form>

      <div className="space-y-2">
        {(promosQ.data ?? []).map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
            <div>
              <p className="font-bold">
                {p.code} · {p.discount_type === "percent" ? `${p.discount_value}% off` : `${kwacha(p.discount_value)} off`}
              </p>
              <p className="text-xs text-muted-foreground">
                {p.description || "Campaign promo"} · Used {p.used_count}
                {p.max_uses ? ` / ${p.max_uses}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await adminService.updatePromo(p.id, !p.active);
                toast.success(p.active ? "Promo paused" : "Promo activated");
                qc.invalidateQueries({ queryKey: ["admin-promos"] });
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
                p.active ? "bg-emerald-100 text-emerald-800" : "border text-muted-foreground"
              }`}
            >
              {p.active ? "Active · Pause" : "Paused · Activate"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function SupportTab() {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"bookings" | "inquiries">("bookings");
  const rows = useQuery({
    queryKey: ["admin-support", kind],
    queryFn: async (): Promise<any[]> =>
      kind === "bookings" ? adminService.listBookings() : adminService.listInquiries(),
  });

  async function update(id: string, patch: { status?: string; staff_notes?: string }) {
    try {
      if (kind === "bookings") await adminService.updateBooking(id, patch);
      else await adminService.updateInquiry(id, patch);
      toast.success("Saved");
      qc.invalidateQueries({ queryKey: ["admin-support", kind] });
    } catch {
      toast.error("Couldn't save. Try again.");
    }
  }

  const list = rows.data ?? [];
  const counts = STATUSES.map((s) => [s, list.filter((r) => r.status === s).length] as const);

  return (
    <div className="mt-6 space-y-4">
      <div className="flex gap-2">
        <button
          onClick={() => setKind("bookings")}
          className={`rounded-full px-4 py-1.5 text-xs font-bold ${
            kind === "bookings" ? "bg-primary text-primary-foreground" : "bg-secondary"
          }`}
        >
          Holiday &amp; Charter Requests
        </button>
        <button
          onClick={() => setKind("inquiries")}
          className={`rounded-full px-4 py-1.5 text-xs font-bold ${
            kind === "inquiries" ? "bg-primary text-primary-foreground" : "bg-secondary"
          }`}
        >
          Customer Inquiries
        </button>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {counts.map(([s, n]) => (
          <span key={s} className="rounded-full bg-secondary px-3 py-1 capitalize">
            {s}: <b>{n}</b>
          </span>
        ))}
      </div>

      <div className="space-y-4">
        {rows.isLoading && <p>Loading…</p>}
        {!rows.isLoading && list.length === 0 && <p className="text-muted-foreground">Nothing here yet.</p>}
        {list.map((r) => (
          <article key={r.id} className="rounded-2xl border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {kind === "bookings" ? (
                  <>
                    <p className="text-xs font-bold uppercase text-accent">{r.kind}</p>
                    <p className="font-display text-lg">
                      {r.origin} → {r.destination}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {r.depart_date ?? "—"}
                      {r.return_date ? ` to ${r.return_date}` : ""}
                    </p>
                    <p className="mt-1 text-sm">
                      {r.traveler_name} ·{" "}
                      <a className="underline" href={`tel:${r.phone}`}>
                        {r.phone}
                      </a>
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-display text-lg">{r.name}</p>
                    <p className="text-sm">{r.contact}</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{r.message}</p>
                  </>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Received {new Date(r.created_at).toLocaleString()}
                </p>
              </div>
              <select
                value={r.status}
                onChange={(e) => update(r.id, { status: e.target.value })}
                aria-label="Status"
                className="rounded-xl border bg-background px-3 py-2 text-sm capitalize"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                update(r.id, { staff_notes: String(new FormData(e.currentTarget).get("notes")) });
              }}
            >
              <input
                name="notes"
                defaultValue={r.staff_notes ?? ""}
                placeholder="Staff notes…"
                className="flex-1 rounded-xl border bg-background px-3 py-2 text-sm"
              />
              <button className="rounded-xl bg-accent px-4 text-sm font-bold text-accent-foreground">
                Save
              </button>
            </form>
          </article>
        ))}
      </div>
    </div>
  );
}

function SystemTab() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-system"],
    queryFn: () => adminService.getSystemStatus(),
  });
  const [busy, setBusy] = useState(false);

  async function runMaint(action: "sweep_holds" | "materialize_recurring") {
    setBusy(true);
    try {
      const res = await adminService.runMaintenance(action);
      toast.success(
        action === "sweep_holds"
          ? `Hold sweep complete (${res.affectedCount} trip cache(s) refreshed)`
          : `Materialized ${res.affectedCount} recurring schedule trip(s)`,
      );
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch {
      toast.error("Maintenance action failed");
    } finally {
      setBusy(false);
    }
  }

  if (q.isLoading) return <p className="mt-6 text-muted-foreground">Inspecting system health…</p>;
  const s = q.data;
  if (!s) return null;

  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard k="PostgreSQL DB" v={s.db.toUpperCase()} sub={`Env: ${s.nodeEnv}`} />
        <KpiCard k="Redis Cache" v={s.redis.toUpperCase()} sub={`Cookie secure: ${String(s.cookieSecure)}`} />
        <KpiCard
          k="Auth Providers"
          v="Active"
          sub={`Firebase Phone: ${s.providers.firebasePhone ? "On" : "Off"} · Brevo: ${s.providers.brevoEmail ? "On" : "Off"}`}
        />
      </div>

      <div className="flex flex-wrap gap-3 rounded-2xl border bg-card p-5">
        <button
          disabled={busy}
          onClick={() => runMaint("sweep_holds")}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"
        >
          <RefreshCw className="size-4" /> Sweep expired booking holds
        </button>
        <button
          disabled={busy}
          onClick={() => runMaint("materialize_recurring")}
          className="inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold"
        >
          <Activity className="size-4" /> Materialize next 30d recurring routes
        </button>
      </div>

      <div className="rounded-2xl border bg-card p-5 text-xs space-y-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Database className="size-4 text-primary" /> Applied Schema Migrations
        </h2>
        <ul className="space-y-1">
          {s.migrations.map((m) => (
            <li key={m.filename} className="flex items-center justify-between border-t py-1">
              <span className="inline-flex items-center gap-1.5 font-mono">
                <CheckCircle2 className="size-3.5 text-emerald-600" /> {m.filename}
              </span>
              <span className="text-muted-foreground">{new Date(m.applied_at).toLocaleString()}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
