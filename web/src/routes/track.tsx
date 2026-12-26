import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Package } from "lucide-react";
import { toast } from "sonner";
import { ParcelTimeline } from "@shared/components/ParcelTimeline";
import { TripTracking } from "@shared/components/TripTracking";
import { parcelsService } from "@shared/services/parcels.service";
import { kwacha } from "@/lib/bus";

export const Route = createFileRoute("/track")({
  validateSearch: (s: Record<string, unknown>): { parcel?: string } => ({
    ...(typeof s["parcel"] === "string" && s["parcel"] ? { parcel: s["parcel"] } : {}),
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Track your bus or parcel — Trip Agent" },
      {
        name: "description",
        content: "Track your bus booking or verify a parcel tracking code with OTP.",
      },
      { property: "og:title", content: "Track your bus or parcel — Trip Agent" },
      { property: "og:description", content: "Live status for your Trip Agent bus trip or parcel." },
    ],
  }),
  component: Track,
});

function Track() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [tab, setTab] = useState<"bus" | "parcel">(search.parcel ? "parcel" : "bus");

  // Parcel OTP verification state
  const [parcelCode, setParcelCode] = useState(search.parcel?.toUpperCase() ?? "");
  const [contact, setContact] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [issueDesc, setIssueDesc] = useState("");

  const detailQ = useQuery({
    queryKey: ["public-parcel", parcelCode, sessionToken],
    enabled: Boolean(sessionToken && parcelCode),
    refetchInterval: 30_000,
    queryFn: () => parcelsService.getPublicTracking(parcelCode, sessionToken!),
  });

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault();
    const val = contact.trim();
    if (!parcelCode.trim() || !val) return;
    const isEmail = val.includes("@");
    setBusy(true);
    try {
      const res = await parcelsService.requestPublicOtp({
        trackingCode: parcelCode.trim(),
        channel: isEmail ? "email" : "sms",
        ...(isEmail ? { email: val } : { phone: val }),
      });
      setOtpSent(true);
      setDevOtp(res.devOtp ?? null);
      toast.success(
        res.channel === "email"
          ? "6-digit verification code sent to your email."
          : "6-digit verification code requested for your phone.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify parcel details");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!otp.trim()) return;
    const val = contact.trim();
    const isEmail = val.includes("@");
    setBusy(true);
    try {
      const res = await parcelsService.verifyPublicOtp({
        trackingCode: parcelCode.trim(),
        otp: otp.trim(),
        ...(isEmail ? { email: val } : { phone: val }),
      });
      setSessionToken(res.sessionToken);
      toast.success("Verified! Loading live parcel status.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid verification code");
    } finally {
      setBusy(false);
    }
  }

  async function submitIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionToken || !issueDesc.trim()) return;
    setBusy(true);
    try {
      await parcelsService.reportPublicIssue(parcelCode, sessionToken, {
        exceptionType: "recipient_report",
        description: issueDesc.trim(),
      });
      setIssueDesc("");
      toast.success("Issue reported to the operator team.");
      detailQ.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit issue");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <div className="mb-6 flex gap-2">
        <button
          type="button"
          onClick={() => setTab("bus")}
          className={`flex-1 rounded-xl border py-2.5 text-sm font-semibold ${
            tab === "bus" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          Bus Ticket
        </button>
        <button
          type="button"
          onClick={() => setTab("parcel")}
          className={`flex-1 rounded-xl border py-2.5 text-sm font-semibold ${
            tab === "parcel" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          <Package className="mr-1.5 inline size-4" /> Track Parcel
        </button>
      </div>

      {tab === "bus" ? (
        <>
          <h1 className="text-3xl font-semibold">Track your bus</h1>
          <p className="mt-2 text-muted-foreground">
            Enter the ticket code you got when you booked.
          </p>
          <form
            className="mt-6 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              navigate({
                to: "/ticket/$code",
                params: { code: String(new FormData(e.currentTarget).get("code")).trim().toUpperCase() },
              });
            }}
          >
            <input name="code" required placeholder="e.g. 4F9A2C1B" className="input uppercase" />
            <button className="rounded-xl bg-accent px-5 font-bold text-accent-foreground">
              Track
            </button>
          </form>
        </>
      ) : !sessionToken ? (
        <div className="space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
          <div>
            <h1 className="text-2xl font-semibold">Track your parcel</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Verify ownership with your tracking code plus the receiver phone number or email.
            </p>
          </div>

          {!otpSent ? (
            <form onSubmit={requestOtp} className="space-y-3">
              <input
                required
                value={parcelCode}
                onChange={(e) => setParcelCode(e.target.value.toUpperCase())}
                placeholder="Tracking code (e.g. TA-2026-000001)"
                className="input font-mono uppercase"
              />
              <input
                required
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Receiver phone (097...) or email"
                className="input"
              />
              <button
                disabled={busy}
                className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
              >
                {busy ? "Verifying…" : "Send 6-digit Verification OTP"}
              </button>
            </form>
          ) : (
            <form onSubmit={verifyOtp} className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Enter the 6-digit code sent for <strong>{parcelCode}</strong>.
              </p>
              {devOtp && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Dev mode OTP: <strong className="font-mono">{devOtp}</strong>
                </p>
              )}
              <input
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="6-digit OTP"
                className="input font-mono text-center text-lg tracking-widest"
              />
              <button
                disabled={busy || otp.length !== 6}
                className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
              >
                {busy ? "Checking…" : "View Live Parcel Status"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOtpSent(false);
                  setOtp("");
                }}
                className="w-full text-xs font-semibold text-muted-foreground underline"
              >
                Change details / Request new code
              </button>
            </form>
          )}
        </div>
      ) : detailQ.isLoading ? (
        <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">
          Loading parcel details…
        </p>
      ) : detailQ.data ? (
        <div className="space-y-4">
          <div className="rounded-2xl border bg-card p-5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-xl font-bold text-primary">
                  {detailQ.data.parcel.tracking_code}
                </p>
                <p className="text-sm font-semibold">
                  {detailQ.data.parcel.origin_terminal} → {detailQ.data.parcel.destination_terminal}
                </p>
                <p className="text-xs text-muted-foreground">
                  {detailQ.data.parcel.operator_name} ·{" "}
                  {detailQ.data.parcel.bus_name || detailQ.data.parcel.bus_type} ·{" "}
                  {detailQ.data.parcel.weight_kg} kg
                </p>
              </div>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                {detailQ.data.parcel.status.replace(/_/g, " ")}
              </span>
            </div>
            {detailQ.data.parcel.payment_model === "receiver_pays" &&
              detailQ.data.parcel.payment_status === "unpaid" && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Cash on delivery due at collection:{" "}
                  <strong>{kwacha(detailQ.data.parcel.cod_amount ?? detailQ.data.parcel.fee_amount)}</strong>
                </p>
              )}
          </div>

          {detailQ.data.parcel.trip_id && (
            <div className="rounded-2xl border bg-card p-5">
              <p className="mb-2 text-xs font-bold uppercase text-muted-foreground">
                Live Bus GPS Location
              </p>
              <TripTracking
                tracking={{
                  gps_latitude: detailQ.data.parcel.gps_latitude ?? null,
                  gps_longitude: detailQ.data.parcel.gps_longitude ?? null,
                  gps_updated_at: detailQ.data.parcel.gps_updated_at ?? null,
                  telemetry_heading: detailQ.data.parcel.telemetry_heading ?? null,
                  telemetry_speed_kmh: detailQ.data.parcel.telemetry_speed_kmh ?? null,
                  telemetry_altitude_m: detailQ.data.parcel.telemetry_altitude_m ?? null,
                  active_started_at: detailQ.data.parcel.active_started_at ?? null,
                  live_status: detailQ.data.parcel.trip_live_status ?? "on_time",
                  eta_at: detailQ.data.parcel.eta_at ?? new Date().toISOString(),
                  delay_minutes: detailQ.data.parcel.delay_minutes ?? 0,
                  status: "scheduled",
                }}
              />
            </div>
          )}

          <div className="rounded-2xl border bg-card p-5">
            <p className="mb-3 text-xs font-bold uppercase text-muted-foreground">
              Delivery Progress
            </p>
            <ParcelTimeline status={detailQ.data.parcel.status} events={detailQ.data.timeline} />
          </div>

          <form onSubmit={submitIssue} className="space-y-2 rounded-2xl border bg-card p-5">
            <p className="text-sm font-semibold">Report an Issue</p>
            <input
              value={issueDesc}
              onChange={(e) => setIssueDesc(e.target.value)}
              placeholder="Missing item, delayed arrival, damaged packaging…"
              className="input text-xs"
            />
            <button
              disabled={busy || !issueDesc.trim()}
              className="rounded-xl border px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              Submit Report
            </button>
          </form>
        </div>
      ) : null}
    </main>
  );
}
