import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Package, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { ParcelLiveMap } from "@shared/components/ParcelLiveMap";
import { ParcelTimeline } from "@shared/components/ParcelTimeline";
import { parcelsService } from "@shared/services/parcels.service";
import { kwacha } from "@/lib/bus";

export const Route = createFileRoute("/track-parcel")({
  validateSearch: (s: Record<string, unknown>): { code?: string; parcel?: string } => ({
    ...(typeof s["code"] === "string" && s["code"] ? { code: s["code"] } : {}),
    ...(typeof s["parcel"] === "string" && s["parcel"] ? { parcel: s["parcel"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Track Parcel — Trip Agent" },
      {
        name: "description",
        content: "Verify your phone number or email with an OTP to track your Trip Agent parcel live.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TrackParcelPage,
});

function TrackParcelPage() {
  const search = Route.useSearch();
  const initialCode = (search.code || search.parcel || "").toUpperCase();

  const [parcelCode, setParcelCode] = useState(initialCode);
  const [contact, setContact] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [issueDesc, setIssueDesc] = useState("");

  const detailQ = useQuery({
    queryKey: ["public-parcel-page", parcelCode, sessionToken],
    enabled: Boolean(sessionToken && parcelCode),
    refetchInterval: 20_000,
    queryFn: () => parcelsService.getPublicTracking(parcelCode, sessionToken!),
  });

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault();
    const val = contact.trim();
    if (!parcelCode.trim() || !val) {
      toast.error("Enter both the parcel tracking code and your email or phone number.");
      return;
    }
    const isEmail = val.includes("@");
    setBusy(true);
    try {
      const res = await parcelsService.requestPublicOtp({
        trackingCode: parcelCode.trim().toUpperCase(),
        channel: isEmail ? "email" : "sms",
        ...(isEmail ? { email: val } : { phone: val }),
      });
      setOtpSent(true);
      setDevOtp(res.devOtp ?? null);
      toast.success(
        res.channel === "email"
          ? "6-digit OTP sent to your email address."
          : "6-digit OTP requested for your phone number.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify parcel details");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    const val = contact.trim();
    const isEmail = val.includes("@");
    setBusy(true);
    try {
      const res = await parcelsService.verifyPublicOtp({
        trackingCode: parcelCode.trim().toUpperCase(),
        otp: otp.trim(),
        ...(isEmail ? { email: val } : { phone: val }),
      });
      setSessionToken(res.sessionToken);
      setParcelCode(res.trackingCode);
      toast.success("Verified! Loading parcel status…");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid or expired OTP");
    } finally {
      setBusy(false);
    }
  }

  async function reportIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionToken || !issueDesc.trim()) return;
    setBusy(true);
    try {
      await parcelsService.reportPublicIssue(parcelCode, sessionToken, {
        exceptionType: "other",
        description: issueDesc.trim(),
      });
      setIssueDesc("");
      toast.success("Issue reported to the operator dispatcher.");
      detailQ.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not report issue");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <Link
        to="/track"
        className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-primary underline"
      >
        <ArrowLeft className="size-3.5" /> Back to Trip Tracking
      </Link>

      <div className="mb-6">
        <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
          <Package className="size-4" /> Guest Parcel Tracking
        </p>
        <h1 className="mt-1 font-display text-3xl font-semibold">Track Your Parcel</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          No account needed. Verify the receiver phone number or email linked to your parcel with a
          one-time 6-digit code.
        </p>
      </div>

      {!sessionToken ? (
        <div className="space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
          {!otpSent ? (
            <form onSubmit={requestOtp} className="space-y-3">
              <label className="block text-xs font-bold uppercase text-muted-foreground">
                Parcel Tracking Code
                <input
                  required
                  value={parcelCode}
                  onChange={(e) => setParcelCode(e.target.value.toUpperCase())}
                  placeholder="e.g. TA-2026-000001"
                  className="input mt-1 font-mono uppercase"
                />
              </label>
              <label className="block text-xs font-bold uppercase text-muted-foreground">
                Receiver Email or Phone Number
                <input
                  required
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder="e.g. 0971234567 or you@example.com"
                  className="input mt-1"
                />
              </label>
              <button
                disabled={busy}
                className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
              >
                {busy ? "Sending OTP…" : "Send 6-Digit Verification OTP"}
              </button>
            </form>
          ) : (
            <form onSubmit={verifyOtp} className="space-y-3">
              <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
                <ShieldCheck className="size-4 shrink-0" />
                Enter the 6-digit OTP sent to {contact}.
              </p>
              {devOtp && (
                <p className="rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-center font-mono text-xs text-amber-950">
                  Test / Dev OTP: <strong>{devOtp}</strong>
                </p>
              )}
              <input
                required
                pattern="\d{6}"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="6-digit OTP"
                className="input text-center font-mono text-xl tracking-[0.4em]"
              />
              <button
                disabled={busy || otp.length !== 6}
                className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
              >
                {busy ? "Verifying…" : "Verify & View Parcel"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOtpSent(false);
                  setOtp("");
                  setDevOtp(null);
                }}
                className="w-full text-xs font-semibold text-muted-foreground underline"
              >
                Change tracking code or contact
              </button>
            </form>
          )}
        </div>
      ) : detailQ.isLoading ? (
        <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
          Loading live parcel progress…
        </div>
      ) : detailQ.data ? (
        <div className="space-y-4">
          <div className="rounded-2xl border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-mono text-sm font-bold text-primary">
                  {detailQ.data.parcel.tracking_code}
                </p>
                <p className="text-lg font-bold">
                  {detailQ.data.parcel.origin_terminal} → {detailQ.data.parcel.destination_terminal}
                </p>
                <p className="text-xs text-muted-foreground">
                  {detailQ.data.parcel.operator_name} · {detailQ.data.parcel.weight_kg} kg ·{" "}
                  {detailQ.data.parcel.payment_model === "sender_pays"
                    ? `Prepaid (${kwacha(detailQ.data.parcel.fee_amount)})`
                    : `COD (${kwacha(detailQ.data.parcel.cod_amount ?? detailQ.data.parcel.fee_amount)})`}
                </p>
              </div>
              <span className="rounded-full bg-secondary px-2.5 py-1 text-[10px] font-bold uppercase">
                {detailQ.data.parcel.status.replace(/_/g, " ")}
              </span>
            </div>
            {detailQ.data.parcel.description && (
              <p className="mt-2 rounded-lg bg-secondary/60 px-3 py-1.5 text-xs">
                <strong>Contents:</strong> {detailQ.data.parcel.description}
              </p>
            )}
          </div>

          {/* Live Map (automatically hides until parcel is scanned/loaded on the bus) */}
          <ParcelLiveMap parcel={detailQ.data.parcel} />

          {/* Exact same timeline component used in the Traveller App */}
          <ParcelTimeline detail={detailQ.data} />

          <form onSubmit={reportIssue} className="space-y-2 rounded-2xl border bg-card p-4 text-xs">
            <p className="font-bold">Report a delivery issue</p>
            <textarea
              value={issueDesc}
              onChange={(e) => setIssueDesc(e.target.value)}
              placeholder="Describe any delay, damage, or concern…"
              className="input min-h-20"
            />
            <button
              disabled={busy || !issueDesc.trim()}
              className="rounded-xl border border-destructive/40 px-4 py-2 font-bold text-destructive disabled:opacity-50"
            >
              Submit Issue Report
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              setSessionToken(null);
              setOtpSent(false);
              setOtp("");
            }}
            className="w-full text-xs font-semibold text-muted-foreground underline"
          >
            Track a different parcel
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">
          Could not load this parcel. Please request a fresh verification code.
        </div>
      )}
    </main>
  );
}
