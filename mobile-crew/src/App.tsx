// UPDATE
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Banknote,
  Bell,
  BusFront,
  CheckCircle2,
  LogOut,
  MessageSquare,
  Navigation,
  Phone,
  Play,
  Radio,
  ScanLine,
  Search,
  ShieldAlert,
  Square,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { AuthPanel } from "@shared/components/AuthPanel";
import { ProfilePanel } from "@shared/components/ProfilePanel";
import { QrScannerPanel } from "@shared/components/QrScannerPanel";
import { useSession } from "@shared/hooks/use-session";
import { day, kwacha, liveLabel, paymentLabel, time } from "@shared/lib/bus";
import {
  captureSingleTapLocation,
  startGeoTracking,
  type GeoSample,
} from "@shared/lib/native-geolocation";
import { authService } from "@shared/services/auth.service";
import { mobileService, type DriverTrip } from "@shared/services/mobile.service";
import { operatorService, type BookingLookupResult } from "@shared/services/operator.service";
import { verifyService } from "@shared/services/verify.service";

type CrewTab = "driver" | "verify" | "dispatch" | "cash" | "inbox" | "account";

export function App() {
  const { user, ready } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState<CrewTab>("driver");
  const [verifyTripId, setVerifyTripId] = useState<string | null>(null);

  const role = user?.operatorRole ?? null;
  const isDriver = role === "driver";
  const isConductor = role === "conductor";
  const isDispatcher = role === "dispatcher";
  const isOwner = role === "owner";
  const canDrive = isDriver || isOwner;
  // Strictly restrict QR boarding scanning to Drivers and Conductors ONLY
  const canVerify = isConductor || (isDriver && Boolean(!user?.operatorHasConductors));

  useEffect(() => {
    if (!ready) return;
    if (isDispatcher) setTab("dispatch");
    else if (isConductor) setTab("verify");
    else if (canDrive) setTab("driver");
    else setTab("account");
  }, [ready, isDispatcher, isConductor, canDrive]);

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await authService.logout();
    setVerifyTripId(null);
    setTab("account");
    toast.success("Signed out");
  }

  const showRoleBlock = Boolean(user && !role);

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-background pb-20">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-card/95 px-4 py-3 backdrop-blur">
        <div>
          <p className="text-lg font-bold text-primary">
            Trip Agent Crew<span className="text-accent">.</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            {role
              ? `${role.toUpperCase()}${isDriver && !user?.operatorHasConductors ? " · CONDUCTOR FALLBACK" : ""}`
              : user
                ? "Traveller account (restricted)"
                : "Driver & Conductor Portal"}
          </p>
        </div>
        {user && (
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold"
          >
            <LogOut className="size-3.5" /> Sign out
          </button>
        )}
      </header>

      <main className="flex-1 p-4">
        {!ready ? (
          <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
            Restoring crew session…
          </div>
        ) : !user ? (
          <AuthPanel
            title="Crew Sign In"
            subtitle="Sign in with your operator-issued driver or conductor account."
            allowSignup={false}
            onAuthenticated={() => qc.invalidateQueries()}
          />
        ) : showRoleBlock ? (
          <section className="space-y-4 rounded-2xl border border-amber-500/40 bg-card p-6 text-center">
            <ShieldAlert className="mx-auto size-10 text-amber-600" />
            <div className="space-y-1">
              <h1 className="text-lg font-bold">Staff Account Required</h1>
              <p className="text-xs text-muted-foreground">
                This app is dedicated to Trip Agent drivers and conductors. Normal travellers
                should use the <strong>Trip Agent</strong> traveller app to book seats and track
                live buses.
              </p>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="w-full rounded-xl bg-primary py-2.5 text-sm font-bold text-primary-foreground"
            >
              Sign out &amp; switch account
            </button>
          </section>
        ) : (
          <>
            {tab === "driver" && canDrive && (
              <>
                {user.mustChangePassword && (
                  <button
                    type="button"
                    onClick={() => setTab("account")}
                    className="mb-3 w-full rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-left text-xs text-amber-950"
                  >
                    <strong>Action recommended:</strong> Update your 5-digit temporary PIN in{" "}
                    <span className="underline">Crew Profile →</span>
                  </button>
                )}
                <DriverDashboardView
                  canVerifyFallback={isDriver && !user.operatorHasConductors}
                  onOpenVerify={(tripId) => {
                    setVerifyTripId(tripId ?? null);
                    setTab("verify");
                  }}
                />
              </>
            )}

            {tab === "verify" && canVerify && (
              <>
                {user.mustChangePassword && (
                  <button
                    type="button"
                    onClick={() => setTab("account")}
                    className="mb-3 w-full rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-left text-xs text-amber-950"
                  >
                    <strong>Action recommended:</strong> Update your 5-digit temporary PIN in{" "}
                    <span className="underline">Crew Profile →</span>
                  </button>
                )}
                <ConductorDashboardView
                  defaultTripId={verifyTripId}
                  isDriverFallback={isDriver && !user.operatorHasConductors}
                />
              </>
            )}

            {tab === "dispatch" && isDispatcher && <DispatcherOpsView userId={user.id} />}
            {tab === "cash" && isDispatcher && <DispatcherCashPayView />}
            {tab === "inbox" && isDispatcher && <DispatcherInboxView />}

            {tab === "account" && <CrewProfileView onUpdated={() => qc.invalidateQueries()} />}
          </>
        )}
      </main>

      {user && role && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 mx-auto flex max-w-md border-t bg-card/95 backdrop-blur">
          {isDispatcher && (
            <>
              <NavBtn
                active={tab === "dispatch"}
                icon={<Navigation className="size-4" />}
                label="Dispatch"
                onClick={() => setTab("dispatch")}
              />
              <NavBtn
                active={tab === "cash"}
                icon={<Banknote className="size-4" />}
                label="Cash Pay"
                onClick={() => setTab("cash")}
              />
              <NavBtn
                active={tab === "inbox"}
                icon={<Bell className="size-4" />}
                label="Alerts"
                onClick={() => setTab("inbox")}
              />
            </>
          )}
          {canDrive && (
            <NavBtn
              active={tab === "driver"}
              icon={<Navigation className="size-4" />}
              label="Driver Ops"
              onClick={() => setTab("driver")}
            />
          )}
          {canVerify && (
            <NavBtn
              active={tab === "verify"}
              icon={<ScanLine className="size-4" />}
              label={isDriver ? "Scan (Fallback)" : "QR Boarding"}
              onClick={() => setTab("verify")}
            />
          )}
          <NavBtn
            active={tab === "account"}
            icon={<User className="size-4" />}
            label="Profile"
            onClick={() => setTab("account")}
          />
        </nav>
      )}
    </div>
  );
}

function NavBtn({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold ${active ? "text-primary" : "text-muted-foreground"
        }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function DispatchRadioPanel({ tripId }: { tripId: string }) {
  const qc = useQueryClient();
  const [msgText, setMsgText] = useState("");
  const [sending, setSending] = useState(false);
  const [audience, setAudience] = useState<"crew" | "operator" | "both">("crew");

  const msgsQ = useQuery({
    queryKey: ["crew-dispatch-msgs", tripId],
    refetchInterval: 10_000,
    queryFn: () => operatorService.listDispatchMessages(tripId),
  });

  return (
    <div className="space-y-2 rounded-xl border bg-background p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-primary">
          <Radio className="size-3.5" /> Dispatcher Radio
        </div>
        <div className="flex gap-1 text-[10px] font-bold">
          {(
            [
              { id: "crew", label: "Crew Only" },
              { id: "operator", label: "Alert Operator" },
              { id: "both", label: "Both" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAudience(opt.id)}
              className={`rounded-full px-2 py-0.5 transition ${
                audience === opt.id
                  ? opt.id === "operator"
                    ? "bg-destructive text-destructive-foreground"
                    : "bg-primary text-primary-foreground"
                  : "border bg-card text-muted-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = msgText.trim();
          if (!trimmed || sending) return;
          setSending(true);
          try {
            await operatorService.sendDispatchMessage(tripId, trimmed, {
              targetAudience: audience,
              messageKind: audience === "operator" ? "escalation" : "radio",
            });
            setMsgText("");
            toast.success(
              audience === "operator"
                ? "Alert sent to Operator"
                : audience === "both"
                  ? "Message sent to Crew & Operator"
                  : "Radio sent to Crew only",
            );
            qc.invalidateQueries({ queryKey: ["crew-dispatch-msgs", tripId] });
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to send message");
          } finally {
            setSending(false);
          }
        }}
      >
        <input
          value={msgText}
          onChange={(e) => setMsgText(e.target.value)}
          placeholder={
            audience === "operator"
              ? "Serious alert for Operator…"
              : audience === "both"
                ? "Broadcast to Crew & Operator…"
                : "Message driver / crew only…"
          }
          className="input flex-1"
        />
        <button
          disabled={sending}
          className={`rounded-xl px-3 font-bold disabled:opacity-50 ${
            audience === "operator"
              ? "bg-destructive text-destructive-foreground"
              : "bg-accent text-accent-foreground"
          }`}
        >
          Send
        </button>
      </form>
      <div className="max-h-36 space-y-1 overflow-y-auto">
        {(msgsQ.data ?? []).length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No radio traffic on this trip yet.</p>
        ) : (
          (msgsQ.data ?? []).slice(0, 8).map((m) => (
            <p key={m.id} className="leading-snug">
              <strong className="uppercase">{m.sender_role}:</strong> {m.message}{" "}
              {m.target_audience && (
                <span
                  className={`ml-1 inline-block rounded px-1.5 py-0 text-[9px] font-bold uppercase ${
                    m.target_audience === "operator"
                      ? "bg-destructive/15 text-destructive"
                      : m.target_audience === "both"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {m.target_audience === "crew" ? "Crew" : m.target_audience === "operator" ? "Operator" : "Both"}
                </span>
              )}
            </p>
          ))
        )}
      </div>
    </div>
  );
}

function PassengerFollowUps({ passengers }: { passengers: DriverTrip["passengers"] }) {
  if (!passengers || passengers.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground">No confirmed passengers on manifest yet.</p>
    );
  }

  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-semibold text-primary">
        Passenger follow-ups ({passengers.length})
      </summary>
      <ul className="mt-2 space-y-1.5">
        {passengers.map((p) => (
          <li key={p.ticket_code} className="flex items-center justify-between gap-2 rounded-lg bg-background p-2">
            <div className="min-w-0">
              <p className="truncate font-semibold">
                {p.passenger_name} · Seats {p.seat_codes?.join(", ") || p.seats}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {p.pickup_name || "Main station"} · {paymentLabel(p.payment_status === "paid" ? "mobile_money" : "cash")} ({p.payment_status})
              </p>
            </div>
            <a
              href={`tel:${p.phone}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold text-primary"
            >
              <Phone className="size-3" /> {p.phone}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

function DriverDashboardView({
  canVerifyFallback,
  onOpenVerify,
}: {
  canVerifyFallback: boolean;
  onOpenVerify: (tripId?: string) => void;
}) {
  const qc = useQueryClient();
  const [trackingTripId, setTrackingTripId] = useState<string | null>(null);
  const [commsTripId, setCommsTripId] = useState<string | null>(null);
  const [odoInputs, setOdoInputs] = useState<Record<string, string>>({});
  const [lastSample, setLastSample] = useState<GeoSample | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["driver-trips"],
    refetchInterval: 20_000,
    queryFn: () => mobileService.getDriverTrips(),
  });

  useEffect(() => {
    const syncFms = () => {
      void mobileService
        .syncFmsOutbox()
        .then((res) => {
          if (res.synced > 0) {
            toast.success(`Synced ${res.synced} offline trip transition(s)`);
            qc.invalidateQueries({ queryKey: ["driver-trips"] });
          }
        })
        .catch(() => { });
    };
    window.addEventListener("online", syncFms);
    if (navigator.onLine) syncFms();
    return () => window.removeEventListener("online", syncFms);
  }, [qc]);

  useEffect(() => {
    if (!trackingTripId) return;
    setGeoError(null);
    return startGeoTracking(
      (sample) => {
        setLastSample(sample);
        setGeoError(null);
        mobileService.pushTelemetry(trackingTripId, sample).catch(() => { });
      },
      (err) => {
        setGeoError(err);
      },
    );
  }, [trackingTripId]);

  // ---------------------------------------------------------------------------
  // LEGACY: toggleTrip(t, action) — retained for reference only.
  //
  // This was the pre-FMS start/end handler that called mobileService.setTripState
  // ("start" | "end"). It has been superseded by runFmsStep() below, which
  // advances the linear FMS state machine
  //   ASSIGNED -> AT_DEPARTURE_STATION -> EN_ROUTE -> ARRIVED
  // with odometer capture, single-tap GPS, offline outbox queueing, and
  // +/-10% odometer-variance flagging.
  //
  // The UI buttons that previously invoked this function have been replaced by
  // the FMS progression buttons ("Arrived at Departure Station",
  // "Start Trip / En Route", "Arrived at Destination"). Nothing calls toggleTrip
  // anymore, so it is commented out to avoid an unused-function lint error.
  // Re-enable only if a legacy fallback path is intentionally restored.
  // ---------------------------------------------------------------------------
  // async function toggleTrip(t: DriverTrip, action: "start" | "end") {
  //   try {
  //     await mobileService.setTripState(t.id, action);
  //     if (action === "start") {
  //       setTrackingTripId(t.id);
  //       toast.success("Trip started · GPS telemetry streaming active.");
  //     } else {
  //       setTrackingTripId(null);
  //       setLastSample(null);
  //       toast.success("Trip marked completed.");
  //     }
  //     qc.invalidateQueries({ queryKey: ["driver-trips"] });
  //   } catch (err) {
  //     toast.error(err instanceof Error ? err.message : "Could not update trip state");
  //   }
  // }

  async function runFmsStep(
    t: DriverTrip,
    targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED",
  ) {
    const rawOdo = odoInputs[t.id]?.trim();
    const odoNum = rawOdo ? Number(rawOdo) : undefined;
    if ((targetState === "EN_ROUTE" || targetState === "ARRIVED") && (!rawOdo || !Number.isFinite(odoNum))) {
      toast.error(
        targetState === "EN_ROUTE"
          ? "Enter start odometer (km) before departing"
          : "Enter end odometer (km) on arrival",
      );
      return;
    }

    const tapLoc = await captureSingleTapLocation();
    try {
      const res = await mobileService.transitionFmsState({
        tripId: t.id,
        targetState,
        ...(targetState === "EN_ROUTE" && odoNum !== undefined ? { startOdometerKm: odoNum } : {}),
        ...(targetState === "ARRIVED" && odoNum !== undefined ? { endOdometerKm: odoNum } : {}),
        tapLatitude: tapLoc?.latitude ?? null,
        tapLongitude: tapLoc?.longitude ?? null,
      });
      if (targetState === "EN_ROUTE") {
        setTrackingTripId(t.id);
      } else if (targetState === "ARRIVED") {
        setTrackingTripId(null);
        setLastSample(null);
      }
      toast.success(
        res.queuedOffline
          ? `Offline: ${targetState.replace(/_/g, " ")} queued with device timestamp`
          : res.varianceFlagged
            ? "Arrived logged (odometer variance >10% flagged for operator review)"
            : `Updated to ${targetState.replace(/_/g, " ")}`,
      );
      qc.invalidateQueries({ queryKey: ["driver-trips"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update FMS state");
    }
  }

  async function reportEmergency(t: DriverTrip) {
    const issue = window.prompt("Breakdown / Emergency Category:", "MECHANICAL_BREAKDOWN");
    if (!issue?.trim()) return;
    const desc = window.prompt("Brief details / location note:", "") ?? "";
    const rawOdo = odoInputs[t.id]?.trim();
    const parsedOdo = rawOdo ? Number(rawOdo) : undefined;
    const tapLoc = await captureSingleTapLocation();
    try {
      await mobileService.reportEmergencyBreakdown(t.id, {
        issueCategory: issue.trim(),
        description: desc.trim(),
        ...(parsedOdo !== undefined && Number.isFinite(parsedOdo) ? { odometerKm: parsedOdo } : {}),
        tapLatitude: tapLoc?.latitude ?? null,
        tapLongitude: tapLoc?.longitude ?? null,
      });
      toast.error("Emergency breakdown alert sent to Dispatcher/Owner!");
      qc.invalidateQueries({ queryKey: ["driver-trips"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send breakdown alert");
    }
  }

  async function sendEmergencyMsg(t: DriverTrip) {
    const msg = window.prompt("Emergency message to your active Dispatcher:");
    if (!msg?.trim()) return;
    const tapLoc = await captureSingleTapLocation();
    try {
      await mobileService.sendEmergencyMessage(t.id, {
        message: msg.trim(),
        tapLatitude: tapLoc?.latitude ?? null,
        tapLongitude: tapLoc?.longitude ?? null,
      });
      toast.success("Emergency alert sent straight to Dispatcher & Operator!");
      qc.invalidateQueries({ queryKey: ["crew-dispatch-msgs", t.id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send emergency message");
    }
  }

  const todayZm = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const isTripQrReady = (t: DriverTrip) => {
    const departDateZm = new Date(t.depart_at).toLocaleDateString("en-CA", {
      timeZone: "Africa/Lusaka",
    });
    const isToday = departDateZm === todayZm || t.fms_status === "EN_ROUTE";
    const readyStatus =
      t.fms_status === "AT_DEPARTURE_STATION" ||
      t.fms_status === "EN_ROUTE" ||
      t.live_status === "boarding" ||
      t.live_status === "departed";
    return isToday && readyStatus;
  };
  const anyQrReady = (q.data ?? []).some(isTripQrReady);

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Driver Operations</h1>
          <p className="text-xs text-muted-foreground">
            Manage departures, live GPS telemetry, and passenger follow-ups.
          </p>
        </div>
        {canVerifyFallback && anyQrReady && (
          <button
            type="button"
            onClick={() => onOpenVerify()}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground"
          >
            <ScanLine className="size-3.5" /> Scan QR
          </button>
        )}
      </div>

      {trackingTripId && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
          <p className="font-bold text-emerald-700">Live Telemetry Broadcasting</p>
          {lastSample ? (
            <p className="mt-0.5 font-mono text-[11px] text-emerald-800">
              {lastSample.latitude.toFixed(5)}, {lastSample.longitude.toFixed(5)}
              {lastSample.speedKmh !== null ? ` · ${Math.round(lastSample.speedKmh)} km/h` : ""}
              {lastSample.heading !== null ? ` · HDG ${Math.round(lastSample.heading)}°` : ""}
            </p>
          ) : (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Waiting for device GPS fix…
            </p>
          )}
          {geoError && <p className="mt-1 text-[11px] text-destructive">{geoError}</p>}
        </div>
      )}

      {q.isLoading && (
        <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
          Loading assigned trips…
        </div>
      )}

      {(q.data ?? []).length === 0 && !q.isLoading && (
        <div className="rounded-xl border bg-card p-5 text-center text-xs text-muted-foreground">
          No trips assigned to your crew profile yet.
        </div>
      )}

      {(q.data ?? []).map((t) => {
        const isStarted = Boolean(t.active_started_at && !t.active_ended_at);
        const isStreamingThis = trackingTripId === t.id;
        return (
          <article key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <BusFront className="size-3.5" /> {t.bus_name || t.bus_type}
                </p>
                <p className="font-bold">
                  {t.origin} → {t.destination}
                </p>
                <p className="text-xs text-muted-foreground">
                  {day(t.depart_at)} · {time(t.depart_at)} → {time(t.eta_at)}
                </p>
              </div>
              <span className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold">
                {liveLabel(t.live_status)}
              </span>
            </div>

            <div className="rounded-lg bg-background p-2.5 text-xs">
              <p className="font-semibold">
                Boarded: {t.boarded_count} / {t.booked_seats} booked seats ({t.total_issued_tickets}{" "}
                issued QR tickets)
              </p>
              {t.gps_latitude !== null && t.gps_longitude !== null && t.gps_updated_at && (
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Last ping: {time(t.gps_updated_at)}
                  {t.telemetry_speed_kmh !== null ? ` · ${Math.round(t.telemetry_speed_kmh)} km/h` : ""}
                </p>
              )}
            </div>

            {(() => {
              const hasDispatcher = Boolean(t.origin_dispatcher_id || t.destination_dispatcher_id);
              const stops = t.trip_stops ?? [];
              const intermediateStops =
                t.service_mode === "enroute_segmented" && stops.length > 2
                  ? stops.slice(1, -1)
                  : [];

              return (
                <>
                  {hasDispatcher && (
                    <p className="rounded-lg bg-secondary/60 px-2.5 py-2 text-[11px] text-muted-foreground">
                      Terminal departure, boarding &amp; arrival statuses are controlled by the
                      assigned Dispatcher.{" "}
                      {intermediateStops.length > 0
                        ? "Use the intermediate stop buttons below as you reach and depart each enroute stop."
                        : "Start GPS tracking once dispatched."}
                    </p>
                  )}

                  {!hasDispatcher && (t.fms_status === "AT_DEPARTURE_STATION" || t.fms_status === "EN_ROUTE") && (
                    <div className="flex items-center gap-2 text-xs">
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        value={odoInputs[t.id] ?? ""}
                        onChange={(e) => setOdoInputs({ ...odoInputs, [t.id]: e.target.value })}
                        placeholder={
                          t.fms_status === "AT_DEPARTURE_STATION"
                            ? `Start odometer (km ≥ ${t.vehicle_odometer_km ?? 0})`
                            : `End odometer (km ≥ ${t.start_odometer_km ?? 0})`
                        }
                        className="input flex-1"
                      />
                    </div>
                  )}

                  {intermediateStops.length > 0 && (
                    <div className="space-y-2 rounded-xl border bg-background p-3 text-xs">
                      <p className="font-bold text-primary">
                        Enroute Designated Stops (Driver Controls)
                      </p>
                      <div className="space-y-1.5">
                        {intermediateStops.map((st) => (
                          <div
                            key={st.stop_sequence}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-2"
                          >
                            <div>
                              <p className="font-semibold">
                                #{st.stop_sequence} {st.name}
                              </p>
                              <p className="text-[10px] uppercase text-muted-foreground">
                                Status: {st.stop_status}
                              </p>
                            </div>
                            <div className="flex gap-1.5">
                              {!st.actual_arrival_at && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await verifyService.advanceTripStop(t.id, st.stop_sequence, "arrive");
                                      toast.success(`Marked reached ${st.name}`);
                                      qc.invalidateQueries({ queryKey: ["driver-trips"] });
                                    } catch (err) {
                                      toast.error(err instanceof Error ? err.message : "Could not mark stop arrival");
                                    }
                                  }}
                                  className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-bold text-primary-foreground"
                                >
                                  Reached Stop
                                </button>
                              )}
                              {st.actual_arrival_at && !st.actual_departure_at && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await verifyService.advanceTripStop(t.id, st.stop_sequence, "depart");
                                      toast.success(`Marked departed ${st.name}`);
                                      qc.invalidateQueries({ queryKey: ["driver-trips"] });
                                    } catch (err) {
                                      toast.error(err instanceof Error ? err.message : "Could not mark stop departure");
                                    }
                                  }}
                                  className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-foreground"
                                >
                                  Departed Stop
                                </button>
                              )}
                              {st.actual_departure_at && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Done
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {!hasDispatcher && (!t.fms_status || t.fms_status === "ASSIGNED" || t.fms_status === "UNASSIGNED") && (
                      <button
                        type="button"
                        onClick={() => runFmsStep(t, "AT_DEPARTURE_STATION")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
                      >
                        Arrived at Departure Station
                      </button>
                    )}
                    {!hasDispatcher && t.fms_status === "AT_DEPARTURE_STATION" && (
                      <button
                        type="button"
                        onClick={() => runFmsStep(t, "EN_ROUTE")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
                      >
                        <Play className="size-3.5" /> Start Trip / En Route
                      </button>
                    )}
                    {t.fms_status === "EN_ROUTE" && (
                      <>
                        {!isStreamingThis && (
                          <button
                            type="button"
                            onClick={() => setTrackingTripId(t.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
                          >
                            {isStarted ? "Resume GPS" : "Start GPS Tracking"}
                          </button>
                        )}
                        {!hasDispatcher && (
                          <button
                            type="button"
                            onClick={() => runFmsStep(t, "ARRIVED")}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-bold text-accent-foreground"
                          >
                            <Square className="size-3.5" /> Arrived at Destination
                          </button>
                        )}
                      </>
                    )}
              {canVerifyFallback && isTripQrReady(t) ? (
                <button
                  type="button"
                  onClick={() => onOpenVerify(t.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
                >
                  <ScanLine className="size-3.5" /> Board/Disembark QR
                </button>
              ) : canVerifyFallback ? (
                <span className="inline-flex items-center gap-1 rounded-xl border border-dashed px-3 py-2 text-[11px] text-muted-foreground">
                  <ScanLine className="size-3.5 opacity-50" /> QR opens at departure (trip day)
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
              >
                <MessageSquare className="size-3.5" /> Radio
              </button>
              <button
                type="button"
                onClick={() => sendEmergencyMsg(t)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-destructive px-3 py-2 text-xs font-bold text-destructive-foreground"
              >
                <ShieldAlert className="size-3.5" /> Emergency Msg
              </button>
              <button
                type="button"
                onClick={() => reportEmergency(t)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-destructive/50 px-3 py-2 text-xs font-bold text-destructive"
              >
                <AlertTriangle className="size-3.5" /> Report Breakdown
              </button>
                  </div>
                </>
              );
            })()}

            {commsTripId === t.id && <DispatchRadioPanel tripId={t.id} />}
            <PassengerFollowUps passengers={t.passengers ?? []} />
          </article>
        );
      })}
    </section>
  );
}

function ConductorDashboardView({
  defaultTripId,
  isDriverFallback,
}: {
  defaultTripId: string | null;
  isDriverFallback: boolean;
}) {
  const [commsTripId, setCommsTripId] = useState<string | null>(defaultTripId);
  const tripsQ = useQuery({
    queryKey: ["conductor-trips"],
    refetchInterval: 20_000,
    queryFn: () => mobileService.getDriverTrips(),
  });

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">
          {isDriverFallback ? "Conductor Boarding (Driver Fallback)" : "Conductor Boarding"}
        </h1>
        <p className="text-xs text-muted-foreground">
          Download trip manifests before departure so QR verification continues offline.
        </p>
      </div>

      <QrScannerPanel {...(defaultTripId ? { defaultTripId } : {})} />

      <div className="space-y-3 pt-2">
        <h2 className="text-sm font-bold">Assigned Trip Manifests &amp; Follow-Ups</h2>
        {(tripsQ.data ?? []).map((t) => (
          <article key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold">
                  {t.origin} → {t.destination}
                </p>
                <p className="text-xs text-muted-foreground">
                  {day(t.depart_at)} · {time(t.depart_at)} · Boarded {t.boarded_count} /{" "}
                  {t.booked_seats}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
                className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold"
              >
                <MessageSquare className="size-3.5" /> Radio
              </button>
            </div>
            {commsTripId === t.id && <DispatchRadioPanel tripId={t.id} />}
            <PassengerFollowUps passengers={t.passengers ?? []} />
          </article>
        ))}
      </div>
    </section>
  );
}

function DispatcherOpsView({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [commsTripId, setCommsTripId] = useState<string | null>(null);
  const [odoInputs, setOdoInputs] = useState<Record<string, string>>({});
  const todayZm = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });

  const q = useQuery({
    queryKey: ["dispatcher-trips"],
    refetchInterval: 15_000,
    queryFn: () => mobileService.getDriverTrips(),
  });

  async function transition(
    t: DriverTrip,
    targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED",
  ) {
    const rawOdo = odoInputs[t.id]?.trim();
    const odoNum = rawOdo ? Number(rawOdo) : undefined;
    if ((targetState === "EN_ROUTE" || targetState === "ARRIVED") && (!rawOdo || !Number.isFinite(odoNum))) {
      toast.error(
        targetState === "EN_ROUTE"
          ? "Enter start odometer (km) before dispatching"
          : "Enter end odometer (km) on arrival",
      );
      return;
    }
    const tapLoc = await captureSingleTapLocation();
    try {
      await mobileService.transitionFmsState({
        tripId: t.id,
        targetState,
        ...(targetState === "EN_ROUTE" && odoNum !== undefined ? { startOdometerKm: odoNum } : {}),
        ...(targetState === "ARRIVED" && odoNum !== undefined ? { endOdometerKm: odoNum } : {}),
        tapLatitude: tapLoc?.latitude ?? null,
        tapLongitude: tapLoc?.longitude ?? null,
      });
      toast.success(`Trip updated to ${targetState.replace(/_/g, " ")}`);
      qc.invalidateQueries({ queryKey: ["dispatcher-trips"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update trip status");
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Dispatcher Operations</h1>
        <p className="text-xs text-muted-foreground">
          Origin dispatchers manage departure station, boarding &amp; en route. After halfway,
          trips hand over automatically to the Destination Dispatcher.
        </p>
      </div>

      {q.isLoading && (
        <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
          Loading assigned departures…
        </div>
      )}

      {(q.data ?? []).length === 0 && !q.isLoading && (
        <div className="rounded-xl border bg-card p-5 text-center text-xs text-muted-foreground">
          No departures assigned to you yet.
        </div>
      )}

      {(q.data ?? []).map((t) => {
        const departDateZm = new Date(t.depart_at).toLocaleDateString("en-CA", {
          timeZone: "Africa/Lusaka",
        });
        const isToday = departDateZm === todayZm || t.fms_status === "EN_ROUTE";
        const isOriginDispatcher = t.origin_dispatcher_id === userId;
        const isDestDispatcher = t.destination_dispatcher_id === userId;
        const handedOver = Boolean(t.halfway_handed_over_at);
        const canControlDeparture =
          isToday &&
          (!t.origin_dispatcher_id || !t.destination_dispatcher_id || isOriginDispatcher);
        const canControlArrival =
          isToday &&
          (!t.origin_dispatcher_id || !t.destination_dispatcher_id || isDestDispatcher);

        return (
          <article key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <BusFront className="size-3.5" /> {t.bus_name || t.bus_type}
                </p>
                <p className="font-bold">
                  {t.origin} → {t.destination}
                </p>
                <p className="text-xs text-muted-foreground">
                  {day(t.depart_at)} · {time(t.depart_at)} → {time(t.eta_at)}
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-bold uppercase">
                  {isOriginDispatcher && (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                      Origin Dispatcher
                    </span>
                  )}
                  {isDestDispatcher && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 text-accent-foreground">
                      Destination Dispatcher
                    </span>
                  )}
                  {handedOver && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800">
                      Past Halfway Handover
                    </span>
                  )}
                  {!isToday && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                      Upcoming (View Only)
                    </span>
                  )}
                </div>
              </div>
              <span className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold">
                {liveLabel(t.live_status)}
              </span>
            </div>

            {isToday && (t.fms_status === "AT_DEPARTURE_STATION" || t.fms_status === "EN_ROUTE") && (
              <input
                type="number"
                min={0}
                step="0.1"
                value={odoInputs[t.id] ?? ""}
                onChange={(e) => setOdoInputs({ ...odoInputs, [t.id]: e.target.value })}
                placeholder={
                  t.fms_status === "AT_DEPARTURE_STATION"
                    ? `Start odometer (km ≥ ${t.vehicle_odometer_km ?? 0})`
                    : `End odometer (km ≥ ${t.start_odometer_km ?? 0})`
                }
                className="input text-xs"
              />
            )}

            <div className="flex flex-wrap gap-2">
              {canControlDeparture &&
                (!t.fms_status || t.fms_status === "ASSIGNED" || t.fms_status === "UNASSIGNED") && (
                  <button
                    type="button"
                    onClick={() => transition(t, "AT_DEPARTURE_STATION")}
                    className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
                  >
                    Mark At Departure Station
                  </button>
                )}
              {canControlDeparture && t.fms_status === "AT_DEPARTURE_STATION" && (
                <button
                  type="button"
                  onClick={() => transition(t, "EN_ROUTE")}
                  className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
                >
                  <Play className="size-3.5" /> Depart / En Route
                </button>
              )}
              {canControlArrival && t.fms_status === "EN_ROUTE" && (
                <button
                  type="button"
                  onClick={() => transition(t, "ARRIVED")}
                  className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-2 text-xs font-bold text-accent-foreground"
                >
                  <Square className="size-3.5" /> Mark Arrived
                </button>
              )}
              <button
                type="button"
                onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
                className="inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold"
              >
                <MessageSquare className="size-3.5" /> Radio
              </button>
            </div>

            {commsTripId === t.id && <DispatchRadioPanel tripId={t.id} />}
          </article>
        );
      })}
    </section>
  );
}

function DispatcherCashPayView() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<BookingLookupResult | null>(null);

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    try {
      const res = await operatorService.lookupBookingByCode(code);
      setBooking(res);
    } catch (err) {
      setBooking(null);
      toast.error(err instanceof Error ? err.message : "Booking code not found");
    } finally {
      setBusy(false);
    }
  }

  async function confirmCash() {
    if (!booking) return;
    setBusy(true);
    try {
      const res = await operatorService.confirmCashBooking(booking.id);
      toast.success(
        res.alreadyPaid
          ? `Already paid (${res.qrCount} QR ticket(s) active)`
          : `Cash confirmed! Generated ${res.qrCount} QR boarding ticket(s).`,
      );
      setBooking({ ...booking, payment_status: "paid", issued_qr_count: res.qrCount });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not confirm payment");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Cash at Boarding Verification</h1>
        <p className="text-xs text-muted-foreground">
          Enter the passenger&apos;s booking code, collect cash, and mark Paid to generate their QR
          ticket(s) for crew scanning.
        </p>
      </div>

      <form onSubmit={lookup} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Booking code (e.g. A1B2C3D4)"
            className="input w-full pl-9 font-mono uppercase"
          />
        </div>
        <button
          disabled={busy}
          className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
        >
          Lookup
        </button>
      </form>

      {booking && (
        <div className="space-y-3 rounded-2xl border bg-card p-4 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-sm font-bold text-primary">{booking.ticket_code}</p>
              <p className="font-bold">
                {booking.origin} → {booking.destination}
              </p>
              <p className="text-muted-foreground">
                {day(booking.depart_at)} {time(booking.depart_at)} ·{" "}
                {booking.bus_name || booking.bus_type}
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                booking.payment_status === "paid"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {booking.payment_status}
            </span>
          </div>

          <div className="rounded-xl bg-background p-3 space-y-1">
            <p>
              <strong>Lead passenger:</strong> {booking.passenger_name} ({booking.phone})
            </p>
            <p>
              <strong>Seats ({booking.seats}):</strong>{" "}
              {booking.seat_codes?.join(", ") || booking.seats}
            </p>
            {Array.isArray(booking.passengers) && booking.passengers.length > 1 && (
              <p>
                <strong>All names:</strong>{" "}
                {booking.passengers.map((p) => p.name).filter(Boolean).join(", ")}
              </p>
            )}
            <p>
              <strong>Amount due:</strong> {kwacha(booking.total)} ({paymentLabel(booking.payment_method)})
            </p>
            <p>
              <strong>QR Tickets issued:</strong> {booking.issued_qr_count}
            </p>
          </div>

          {booking.payment_status === "paid" ? (
            <p className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 p-3 font-bold text-emerald-800">
              <CheckCircle2 className="size-4" /> Paid — QR ticket ready for crew scanning
            </p>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={confirmCash}
              className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
            >
              Confirm Cash Paid ({kwacha(booking.total)}) &amp; Generate QR
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function DispatcherInboxView() {
  const qc = useQueryClient();
  const alertsQ = useQuery({
    queryKey: ["dispatcher-alerts"],
    refetchInterval: 10_000,
    queryFn: () => operatorService.getAlerts(),
  });

  const msgs = alertsQ.data?.recentMessages ?? [];

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Crew Alerts &amp; Radio Inbox</h1>
        <p className="text-xs text-muted-foreground">
          Emergency alerts, breakdowns, and unauthorised stop notifications from your active buses.
        </p>
      </div>

      {msgs.length === 0 ? (
        <div className="rounded-xl border bg-card p-5 text-center text-xs text-muted-foreground">
          No pending messages right now.
        </div>
      ) : (
        <div className="space-y-2">
          {msgs.map((m) => (
            <article
              key={m.id}
              className={`space-y-2 rounded-xl border p-3.5 text-xs ${
                m.message_kind === "emergency" ||
                m.message_kind === "breakdown" ||
                m.message_kind === "unauthorized_stop"
                  ? "border-destructive/50 bg-destructive/5"
                  : "bg-card"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold">
                  <span className="uppercase">{m.message_kind.replace(/_/g, " ")}</span> ·{" "}
                  {m.origin} → {m.destination}
                </p>
                <span className="text-[10px] text-muted-foreground">{time(m.created_at)}</span>
              </div>
              <p>{m.message}</p>
              <div className="flex flex-wrap gap-2">
                {!m.escalated_to_operator && (
                  <button
                    type="button"
                    onClick={async () => {
                      await operatorService.escalateMessage(m.id);
                      toast.success("Escalated to Operator dashboard bell!");
                      qc.invalidateQueries({ queryKey: ["dispatcher-alerts"] });
                    }}
                    className="rounded-lg bg-destructive px-2.5 py-1 font-bold text-destructive-foreground"
                  >
                    Notify Operator
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await operatorService.acknowledgeMessage(m.id);
                    qc.invalidateQueries({ queryKey: ["dispatcher-alerts"] });
                  }}
                  className="rounded-lg border px-2.5 py-1 font-semibold"
                >
                  Mark Read
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function CrewProfileView({ onUpdated }: { onUpdated: () => void }) {
  const { user } = useSession();
  if (!user) return null;
  return (
    <section className="space-y-4">
      <ProfilePanel
        roleLabel={user.operatorRole ? user.operatorRole.toUpperCase() : "CREW"}
        subtitle="Manage your crew contact details or replace your 5-digit temporary PIN."
        onUpdated={onUpdated}
      />
      {user.operatorRole === "driver" && (
        <p className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
          {user.operatorHasConductors
            ? "Dedicated conductors are active for your operator. Use Driver Ops for trip start, GPS telemetry, and passenger follow-ups."
            : "No dedicated conductors assigned for your operator — QR boarding fallback is enabled on your account."}
        </p>
      )}
    </section>
  );
}
