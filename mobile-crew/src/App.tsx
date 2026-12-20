// UPDATE
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BusFront,
  LogOut,
  MessageSquare,
  Navigation,
  Phone,
  Play,
  Radio,
  ScanLine,
  ShieldAlert,
  Square,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { AuthPanel } from "@shared/components/AuthPanel";
import { ProfilePanel } from "@shared/components/ProfilePanel";
import { QrScannerPanel } from "@shared/components/QrScannerPanel";
import { useSession } from "@shared/hooks/use-session";
import { day, liveLabel, paymentLabel, time } from "@shared/lib/bus";
import {
  captureSingleTapLocation,
  startGeoTracking,
  type GeoSample,
} from "@shared/lib/native-geolocation";
import { authService } from "@shared/services/auth.service";
import { mobileService, type DriverTrip } from "@shared/services/mobile.service";
import { operatorService } from "@shared/services/operator.service";

type CrewTab = "driver" | "verify" | "account";

export function App() {
  const { user, ready } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState<CrewTab>("driver");
  const [verifyTripId, setVerifyTripId] = useState<string | null>(null);

  const role = user?.operatorRole ?? null;
  const isDriver = role === "driver";
  const isConductor = role === "conductor";
  const isManager = role === "owner" || role === "dispatcher";
  const canDrive = isDriver || isManager;
  const canVerify = isConductor || isManager || (isDriver && Boolean(!user?.operatorHasConductors));

  useEffect(() => {
    if (!ready) return;
    if (isConductor) setTab("verify");
    else if (canDrive) setTab("driver");
    else setTab("account");
  }, [ready, isConductor, canDrive]);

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

            {tab === "account" && <CrewProfileView onUpdated={() => qc.invalidateQueries()} />}
          </>
        )}
      </main>

      {user && role && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 mx-auto flex max-w-md border-t bg-card/95 backdrop-blur">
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
            label="Crew Profile"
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

  const msgsQ = useQuery({
    queryKey: ["crew-dispatch-msgs", tripId],
    refetchInterval: 10_000,
    queryFn: () => operatorService.listDispatchMessages(tripId),
  });

  return (
    <div className="space-y-2 rounded-xl border bg-background p-3 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-primary">
        <Radio className="size-3.5" /> Dispatcher Radio
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = msgText.trim();
          if (!trimmed || sending) return;
          setSending(true);
          try {
            await operatorService.sendDispatchMessage(tripId, trimmed);
            setMsgText("");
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
          placeholder="Status or alert to dispatcher…"
          className="input flex-1"
        />
        <button
          disabled={sending}
          className="rounded-xl bg-accent px-3 font-bold text-accent-foreground disabled:opacity-50"
        >
          Send
        </button>
      </form>
      <div className="max-h-36 space-y-1 overflow-y-auto">
        {(msgsQ.data ?? []).length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No radio traffic on this trip yet.</p>
        ) : (
          (msgsQ.data ?? []).slice(0, 8).map((m) => (
            <p key={m.id}>
              <strong className="uppercase">{m.sender_role}:</strong> {m.message}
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

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Driver Operations</h1>
          <p className="text-xs text-muted-foreground">
            Manage departures, live GPS telemetry, and passenger follow-ups.
          </p>
        </div>
        {canVerifyFallback && (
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

            {(t.fms_status === "AT_DEPARTURE_STATION" || t.fms_status === "EN_ROUTE") && (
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

            <div className="flex flex-wrap gap-2">
              {(!t.fms_status || t.fms_status === "ASSIGNED" || t.fms_status === "UNASSIGNED") && (
                <button
                  type="button"
                  onClick={() => runFmsStep(t, "AT_DEPARTURE_STATION")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
                >
                  Arrived at Departure Station
                </button>
              )}
              {t.fms_status === "AT_DEPARTURE_STATION" && (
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
                      Resume GPS
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => runFmsStep(t, "ARRIVED")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-bold text-accent-foreground"
                  >
                    <Square className="size-3.5" /> Arrived at Destination
                  </button>
                </>
              )}
              {canVerifyFallback && (
                <button
                  type="button"
                  onClick={() => onOpenVerify(t.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
                >
                  <ScanLine className="size-3.5" /> Board/Disembark QR
                </button>
              )}
              <button
                type="button"
                onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
              >
                <MessageSquare className="size-3.5" /> Radio
              </button>
              <button
                type="button"
                onClick={() => reportEmergency(t)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-destructive/50 px-3 py-2 text-xs font-bold text-destructive"
              >
                <AlertTriangle className="size-3.5" /> Report Breakdown
              </button>
            </div>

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




// DEPRECATED CODE

// import { useEffect, useState } from "react";
// import { useQuery, useQueryClient } from "@tanstack/react-query";
// import {
//   BusFront,
//   LogOut,
//   MessageSquare,
//   Navigation,
//   Phone,
//   Play,
//   Radio,
//   ScanLine,
//   ShieldAlert,
//   Square,
//   User,
// } from "lucide-react";
// import { toast } from "sonner";
// import { AuthPanel } from "@shared/components/AuthPanel";
// import { ProfilePanel } from "@shared/components/ProfilePanel";
// import { QrScannerPanel } from "@shared/components/QrScannerPanel";
// import { useSession } from "@shared/hooks/use-session";
// import { day, liveLabel, paymentLabel, time } from "@shared/lib/bus";
// import { startGeoTracking, type GeoSample } from "@shared/lib/native-geolocation";
// import { authService } from "@shared/services/auth.service";
// import { mobileService, type DriverTrip } from "@shared/services/mobile.service";
// import { operatorService } from "@shared/services/operator.service";

// type CrewTab = "driver" | "verify" | "account";

// export function App() {
//   const { user, ready } = useSession();
//   const qc = useQueryClient();
//   const [tab, setTab] = useState<CrewTab>("driver");
//   const [verifyTripId, setVerifyTripId] = useState<string | null>(null);

//   const role = user?.operatorRole ?? null;
//   const isDriver = role === "driver";
//   const isConductor = role === "conductor";
//   const isManager = role === "owner" || role === "dispatcher";
//   const canDrive = isDriver || isManager;
//   const canVerify = isConductor || isManager || (isDriver && Boolean(!user?.operatorHasConductors));

//   useEffect(() => {
//     if (!ready) return;
//     if (isConductor) setTab("verify");
//     else if (canDrive) setTab("driver");
//     else setTab("account");
//   }, [ready, isConductor, canDrive]);

//   async function signOut() {
//     await qc.cancelQueries();
//     qc.clear();
//     await authService.logout();
//     setVerifyTripId(null);
//     setTab("account");
//     toast.success("Signed out");
//   }

//   const showRoleBlock = Boolean(user && !role);

//   return (
//     <div className="mx-auto flex min-h-screen max-w-md flex-col bg-background pb-20">
//       <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-card/95 px-4 py-3 backdrop-blur">
//         <div>
//           <p className="text-lg font-bold text-primary">
//             Trip Agent Crew<span className="text-accent">.</span>
//           </p>
//           <p className="text-[11px] text-muted-foreground">
//             {role
//               ? `${role.toUpperCase()}${isDriver && !user?.operatorHasConductors ? " · CONDUCTOR FALLBACK" : ""}`
//               : user
//                 ? "Traveller account (restricted)"
//                 : "Driver & Conductor Portal"}
//           </p>
//         </div>
//         {user && (
//           <button
//             type="button"
//             onClick={signOut}
//             className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold"
//           >
//             <LogOut className="size-3.5" /> Sign out
//           </button>
//         )}
//       </header>

//       <main className="flex-1 p-4">
//         {!ready ? (
//           <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
//             Restoring crew session…
//           </div>
//         ) : !user ? (
//           <AuthPanel
//             title="Crew Sign In"
//             subtitle="Sign in with your operator-issued driver or conductor account."
//             allowSignup={false}
//             onAuthenticated={() => qc.invalidateQueries()}
//           />
//         ) : showRoleBlock ? (
//           <section className="space-y-4 rounded-2xl border border-amber-500/40 bg-card p-6 text-center">
//             <ShieldAlert className="mx-auto size-10 text-amber-600" />
//             <div className="space-y-1">
//               <h1 className="text-lg font-bold">Staff Account Required</h1>
//               <p className="text-xs text-muted-foreground">
//                 This app is dedicated to Trip Agent drivers and conductors. Normal travellers
//                 should use the <strong>Trip Agent</strong> traveller app to book seats and track
//                 live buses.
//               </p>
//             </div>
//             <button
//               type="button"
//               onClick={signOut}
//               className="w-full rounded-xl bg-primary py-2.5 text-sm font-bold text-primary-foreground"
//             >
//               Sign out &amp; switch account
//             </button>
//           </section>
//         ) : (
//           <>
//             {tab === "driver" && canDrive && (
//               <>
//                 {user.mustChangePassword && (
//                   <button
//                     type="button"
//                     onClick={() => setTab("account")}
//                     className="mb-3 w-full rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-left text-xs text-amber-950"
//                   >
//                     <strong>Action recommended:</strong> Update your 5-digit temporary PIN in{" "}
//                     <span className="underline">Crew Profile →</span>
//                   </button>
//                 )}
//                 <DriverDashboardView
//                   canVerifyFallback={isDriver && !user.operatorHasConductors}
//                   onOpenVerify={(tripId) => {
//                     setVerifyTripId(tripId ?? null);
//                     setTab("verify");
//                   }}
//                 />
//               </>
//             )}

//             {tab === "verify" && canVerify && (
//               <>
//                 {user.mustChangePassword && (
//                   <button
//                     type="button"
//                     onClick={() => setTab("account")}
//                     className="mb-3 w-full rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-left text-xs text-amber-950"
//                   >
//                     <strong>Action recommended:</strong> Update your 5-digit temporary PIN in{" "}
//                     <span className="underline">Crew Profile →</span>
//                   </button>
//                 )}
//                 <ConductorDashboardView
//                   defaultTripId={verifyTripId}
//                   isDriverFallback={isDriver && !user.operatorHasConductors}
//                 />
//               </>
//             )}

//             {tab === "account" && <CrewProfileView onUpdated={() => qc.invalidateQueries()} />}
//           </>
//         )}
//       </main>

//       {user && role && (
//         <nav className="fixed bottom-0 left-0 right-0 z-30 mx-auto flex max-w-md border-t bg-card/95 backdrop-blur">
//           {canDrive && (
//             <NavBtn
//               active={tab === "driver"}
//               icon={<Navigation className="size-4" />}
//               label="Driver Ops"
//               onClick={() => setTab("driver")}
//             />
//           )}
//           {canVerify && (
//             <NavBtn
//               active={tab === "verify"}
//               icon={<ScanLine className="size-4" />}
//               label={isDriver ? "Scan (Fallback)" : "QR Boarding"}
//               onClick={() => setTab("verify")}
//             />
//           )}
//           <NavBtn
//             active={tab === "account"}
//             icon={<User className="size-4" />}
//             label="Crew Profile"
//             onClick={() => setTab("account")}
//           />
//         </nav>
//       )}
//     </div>
//   );
// }

// function NavBtn({
//   active,
//   icon,
//   label,
//   onClick,
// }: {
//   active: boolean;
//   icon: React.ReactNode;
//   label: string;
//   onClick: () => void;
// }) {
//   return (
//     <button
//       type="button"
//       onClick={onClick}
//       className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold ${
//         active ? "text-primary" : "text-muted-foreground"
//       }`}
//     >
//       {icon}
//       <span>{label}</span>
//     </button>
//   );
// }

// function DispatchRadioPanel({ tripId }: { tripId: string }) {
//   const qc = useQueryClient();
//   const [msgText, setMsgText] = useState("");
//   const [sending, setSending] = useState(false);

//   const msgsQ = useQuery({
//     queryKey: ["crew-dispatch-msgs", tripId],
//     refetchInterval: 10_000,
//     queryFn: () => operatorService.listDispatchMessages(tripId),
//   });

//   return (
//     <div className="space-y-2 rounded-xl border bg-background p-3 text-xs">
//       <div className="flex items-center gap-1.5 font-semibold text-primary">
//         <Radio className="size-3.5" /> Dispatcher Radio
//       </div>
//       <form
//         className="flex gap-2"
//         onSubmit={async (e) => {
//           e.preventDefault();
//           const trimmed = msgText.trim();
//           if (!trimmed || sending) return;
//           setSending(true);
//           try {
//             await operatorService.sendDispatchMessage(tripId, trimmed);
//             setMsgText("");
//             qc.invalidateQueries({ queryKey: ["crew-dispatch-msgs", tripId] });
//           } catch (err) {
//             toast.error(err instanceof Error ? err.message : "Failed to send message");
//           } finally {
//             setSending(false);
//           }
//         }}
//       >
//         <input
//           value={msgText}
//           onChange={(e) => setMsgText(e.target.value)}
//           placeholder="Status or alert to dispatcher…"
//           className="input flex-1"
//         />
//         <button
//           disabled={sending}
//           className="rounded-xl bg-accent px-3 font-bold text-accent-foreground disabled:opacity-50"
//         >
//           Send
//         </button>
//       </form>
//       <div className="max-h-36 space-y-1 overflow-y-auto">
//         {(msgsQ.data ?? []).length === 0 ? (
//           <p className="text-[11px] text-muted-foreground">No radio traffic on this trip yet.</p>
//         ) : (
//           (msgsQ.data ?? []).slice(0, 8).map((m) => (
//             <p key={m.id}>
//               <strong className="uppercase">{m.sender_role}:</strong> {m.message}
//             </p>
//           ))
//         )}
//       </div>
//     </div>
//   );
// }

// function PassengerFollowUps({ passengers }: { passengers: DriverTrip["passengers"] }) {
//   if (!passengers || passengers.length === 0) {
//     return (
//       <p className="text-[11px] text-muted-foreground">No confirmed passengers on manifest yet.</p>
//     );
//   }

//   return (
//     <details className="text-xs">
//       <summary className="cursor-pointer font-semibold text-primary">
//         Passenger follow-ups ({passengers.length})
//       </summary>
//       <ul className="mt-2 space-y-1.5">
//         {passengers.map((p) => (
//           <li key={p.ticket_code} className="flex items-center justify-between gap-2 rounded-lg bg-background p-2">
//             <div className="min-w-0">
//               <p className="truncate font-semibold">
//                 {p.passenger_name} · Seats {p.seat_codes?.join(", ") || p.seats}
//               </p>
//               <p className="truncate text-[11px] text-muted-foreground">
//                 {p.pickup_name || "Main station"} · {paymentLabel(p.payment_status === "paid" ? "mobile_money" : "cash")} ({p.payment_status})
//               </p>
//             </div>
//             <a
//               href={`tel:${p.phone}`}
//               className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold text-primary"
//             >
//               <Phone className="size-3" /> {p.phone}
//             </a>
//           </li>
//         ))}
//       </ul>
//     </details>
//   );
// }

// function DriverDashboardView({
//   canVerifyFallback,
//   onOpenVerify,
// }: {
//   canVerifyFallback: boolean;
//   onOpenVerify: (tripId?: string) => void;
// }) {
//   const qc = useQueryClient();
//   const [trackingTripId, setTrackingTripId] = useState<string | null>(null);
//   const [commsTripId, setCommsTripId] = useState<string | null>(null);
//   const [lastSample, setLastSample] = useState<GeoSample | null>(null);
//   const [geoError, setGeoError] = useState<string | null>(null);

//   const q = useQuery({
//     queryKey: ["driver-trips"],
//     refetchInterval: 20_000,
//     queryFn: () => mobileService.getDriverTrips(),
//   });

//   useEffect(() => {
//     if (!trackingTripId) return;
//     setGeoError(null);
//     return startGeoTracking(
//       (sample) => {
//         setLastSample(sample);
//         setGeoError(null);
//         mobileService.pushTelemetry(trackingTripId, sample).catch(() => {});
//       },
//       (err) => {
//         setGeoError(err);
//       },
//     );
//   }, [trackingTripId]);

//   async function toggleTrip(t: DriverTrip, action: "start" | "end") {
//     try {
//       await mobileService.setTripState(t.id, action);
//       if (action === "start") {
//         setTrackingTripId(t.id);
//         toast.success("Trip started · GPS telemetry streaming active.");
//       } else {
//         setTrackingTripId(null);
//         setLastSample(null);
//         toast.success("Trip marked completed.");
//       }
//       qc.invalidateQueries({ queryKey: ["driver-trips"] });
//     } catch (err) {
//       toast.error(err instanceof Error ? err.message : "Could not update trip state");
//     }
//   }

//   return (
//     <section className="space-y-4">
//       <div className="flex items-center justify-between gap-2">
//         <div>
//           <h1 className="text-xl font-bold">Driver Operations</h1>
//           <p className="text-xs text-muted-foreground">
//             Manage departures, live GPS telemetry, and passenger follow-ups.
//           </p>
//         </div>
//         {canVerifyFallback && (
//           <button
//             type="button"
//             onClick={() => onOpenVerify()}
//             className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground"
//           >
//             <ScanLine className="size-3.5" /> Scan QR
//           </button>
//         )}
//       </div>

//       {trackingTripId && (
//         <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
//           <p className="font-bold text-emerald-700">Live Telemetry Broadcasting</p>
//           {lastSample ? (
//             <p className="mt-0.5 font-mono text-[11px] text-emerald-800">
//               {lastSample.latitude.toFixed(5)}, {lastSample.longitude.toFixed(5)}
//               {lastSample.speedKmh !== null ? ` · ${Math.round(lastSample.speedKmh)} km/h` : ""}
//               {lastSample.heading !== null ? ` · HDG ${Math.round(lastSample.heading)}°` : ""}
//             </p>
//           ) : (
//             <p className="mt-0.5 text-[11px] text-muted-foreground">
//               Waiting for device GPS fix…
//             </p>
//           )}
//           {geoError && <p className="mt-1 text-[11px] text-destructive">{geoError}</p>}
//         </div>
//       )}

//       {q.isLoading && (
//         <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
//           Loading assigned trips…
//         </div>
//       )}

//       {(q.data ?? []).length === 0 && !q.isLoading && (
//         <div className="rounded-xl border bg-card p-5 text-center text-xs text-muted-foreground">
//           No trips assigned to your crew profile yet.
//         </div>
//       )}

//       {(q.data ?? []).map((t) => {
//         const isStarted = Boolean(t.active_started_at && !t.active_ended_at);
//         const isStreamingThis = trackingTripId === t.id;
//         return (
//           <article key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
//             <div className="flex items-start justify-between gap-2">
//               <div>
//                 <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
//                   <BusFront className="size-3.5" /> {t.bus_name || t.bus_type}
//                 </p>
//                 <p className="font-bold">
//                   {t.origin} → {t.destination}
//                 </p>
//                 <p className="text-xs text-muted-foreground">
//                   {day(t.depart_at)} · {time(t.depart_at)} → {time(t.eta_at)}
//                 </p>
//               </div>
//               <span className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold">
//                 {liveLabel(t.live_status)}
//               </span>
//             </div>

//             <div className="rounded-lg bg-background p-2.5 text-xs">
//               <p className="font-semibold">
//                 Boarded: {t.boarded_count} / {t.booked_seats} booked seats ({t.total_issued_tickets}{" "}
//                 issued QR tickets)
//               </p>
//               {t.gps_latitude !== null && t.gps_longitude !== null && t.gps_updated_at && (
//                 <p className="mt-0.5 text-[11px] text-muted-foreground">
//                   Last ping: {time(t.gps_updated_at)}
//                   {t.telemetry_speed_kmh !== null ? ` · ${Math.round(t.telemetry_speed_kmh)} km/h` : ""}
//                 </p>
//               )}
//             </div>

//             <div className="flex flex-wrap gap-2">
//               {!t.active_ended_at && (
//                 <button
//                   type="button"
//                   onClick={() => toggleTrip(t, "start")}
//                   className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
//                 >
//                   <Play className="size-3.5" />{" "}
//                   {isStreamingThis
//                     ? "Telemetry Active"
//                     : isStarted
//                       ? "Resume GPS Stream"
//                       : "Start trip & GPS"}
//                 </button>
//               )}
//               {isStarted && (
//                 <button
//                   type="button"
//                   onClick={() => toggleTrip(t, "end")}
//                   className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
//                 >
//                   <Square className="size-3.5" /> Complete trip
//                 </button>
//               )}
//               {canVerifyFallback && (
//                 <button
//                   type="button"
//                   onClick={() => onOpenVerify(t.id)}
//                   className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
//                 >
//                   <ScanLine className="size-3.5" /> Board QR
//                 </button>
//               )}
//               <button
//                 type="button"
//                 onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
//                 className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold"
//               >
//                 <MessageSquare className="size-3.5" /> Radio
//               </button>
//             </div>

//             {commsTripId === t.id && <DispatchRadioPanel tripId={t.id} />}
//             <PassengerFollowUps passengers={t.passengers ?? []} />
//           </article>
//         );
//       })}
//     </section>
//   );
// }

// function ConductorDashboardView({
//   defaultTripId,
//   isDriverFallback,
// }: {
//   defaultTripId: string | null;
//   isDriverFallback: boolean;
// }) {
//   const [commsTripId, setCommsTripId] = useState<string | null>(defaultTripId);
//   const tripsQ = useQuery({
//     queryKey: ["conductor-trips"],
//     refetchInterval: 20_000,
//     queryFn: () => mobileService.getDriverTrips(),
//   });

//   return (
//     <section className="space-y-4">
//       <div>
//         <h1 className="text-xl font-bold">
//           {isDriverFallback ? "Conductor Boarding (Driver Fallback)" : "Conductor Boarding"}
//         </h1>
//         <p className="text-xs text-muted-foreground">
//           Download trip manifests before departure so QR verification continues offline.
//         </p>
//       </div>

//       <QrScannerPanel {...(defaultTripId ? { defaultTripId } : {})} />

//       <div className="space-y-3 pt-2">
//         <h2 className="text-sm font-bold">Assigned Trip Manifests &amp; Follow-Ups</h2>
//         {(tripsQ.data ?? []).map((t) => (
//           <article key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
//             <div className="flex items-start justify-between gap-2">
//               <div>
//                 <p className="font-bold">
//                   {t.origin} → {t.destination}
//                 </p>
//                 <p className="text-xs text-muted-foreground">
//                   {day(t.depart_at)} · {time(t.depart_at)} · Boarded {t.boarded_count} /{" "}
//                   {t.booked_seats}
//                 </p>
//               </div>
//               <button
//                 type="button"
//                 onClick={() => setCommsTripId(commsTripId === t.id ? null : t.id)}
//                 className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold"
//               >
//                 <MessageSquare className="size-3.5" /> Radio
//               </button>
//             </div>
//             {commsTripId === t.id && <DispatchRadioPanel tripId={t.id} />}
//             <PassengerFollowUps passengers={t.passengers ?? []} />
//           </article>
//         ))}
//       </div>
//     </section>
//   );
// }

// function CrewProfileView({ onUpdated }: { onUpdated: () => void }) {
//   const { user } = useSession();
//   if (!user) return null;
//   return (
//     <section className="space-y-4">
//       <ProfilePanel
//         roleLabel={user.operatorRole ? user.operatorRole.toUpperCase() : "CREW"}
//         subtitle="Manage your crew contact details or replace your 5-digit temporary PIN."
//         onUpdated={onUpdated}
//       />
//       {user.operatorRole === "driver" && (
//         <p className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
//           {user.operatorHasConductors
//             ? "Dedicated conductors are active for your operator. Use Driver Ops for trip start, GPS telemetry, and passenger follow-ups."
//             : "No dedicated conductors assigned for your operator — QR boarding fallback is enabled on your account."}
//         </p>
//       )}
//     </section>
//   );
// }
