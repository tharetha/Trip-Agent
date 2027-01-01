// UPDATE
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserQRCodeReader } from "@zxing/browser";
import {
  AlertTriangle,
  Banknote,
  Bell,
  BusFront,
  Camera,
  CheckCircle2,
  Eye,
  History,
  LogOut,
  MessageSquare,
  Navigation,
  Package,
  Pencil,
  Phone,
  Play,
  Printer,
  Radio,
  ScanLine,
  Search,
  ShieldAlert,
  Square,
  TicketPlus,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AuthPanel } from "@shared/components/AuthPanel";
import { DigitalTicket } from "@shared/components/DigitalTicket";
import { ParcelInvoice } from "@shared/components/ParcelInvoice";
import {
  PassengerBioFields,
  defaultPassengerBio,
  type PassengerBioValue,
} from "@shared/components/PassengerBioFields";
import { ProfilePanel } from "@shared/components/ProfilePanel";
import { QrScannerPanel } from "@shared/components/QrScannerPanel";
import { SeatMap } from "@shared/components/SeatMap";
import { useSession } from "@shared/hooks/use-session";
import { day, kwacha, liveLabel, paymentLabel, seatTierForSeatNo, time, CITIES } from "@shared/lib/bus";
import {
  captureSingleTapLocation,
  startGeoTracking,
  type GeoSample,
} from "@shared/lib/native-geolocation";
import { authService } from "@shared/services/auth.service";
import { mobileService, type DriverTrip } from "@shared/services/mobile.service";
import {
  operatorService,
  type BookingLookupResult,
  type BoothTicketReceipt,
} from "@shared/services/operator.service";
import {
  parcelRecordToInvoice,
  parcelsService,
  type CreatedParcelInvoice,
  type OfflineOtpVerifier,
  type ParcelRecord,
} from "@shared/services/parcels.service";
import { tripsService } from "@shared/services/trips.service";
import { verifyService } from "@shared/services/verify.service";

type CrewTab = "driver" | "verify" | "dispatch" | "cash" | "booth" | "parcels" | "inbox" | "account";

export function App() {
  const { user, ready } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState<CrewTab>("driver");
  const [verifyTripId, setVerifyTripId] = useState<string | null>(null);

  const role = user?.operatorRole ?? null;
  const isAdmin = Boolean(user?.roles.includes("admin"));
  const isDriver = role === "driver";
  const isConductor = role === "conductor";
  const isDispatcher = role === "dispatcher";
  const isCrewRole = isDriver || isConductor || isDispatcher;
  const canDrive = isDriver;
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

  const showRoleBlock = Boolean(user && (!isCrewRole || isAdmin));

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-background pb-20">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-card/95 px-4 py-3 backdrop-blur">
        <div>
          <p className="text-lg font-bold text-primary">
            Trip Agent Crew<span className="text-accent">.</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            {isCrewRole && !isAdmin
              ? `${role!.toUpperCase()}${isDriver && !user?.operatorHasConductors ? " · CONDUCTOR FALLBACK" : ""}`
              : user
                ? "Restricted account"
                : "Dispatcher, Driver & Conductor Portal"}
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
            subtitle="Sign in with your operator-issued dispatcher, driver, or conductor account."
            allowSignup={false}
            onAuthenticated={() => qc.invalidateQueries()}
          />
        ) : showRoleBlock ? (
          <section className="space-y-4 rounded-2xl border border-amber-500/40 bg-card p-6 text-center">
            <ShieldAlert className="mx-auto size-10 text-amber-600" />
            <div className="space-y-1">
              <h1 className="text-lg font-bold">Crew Account Required</h1>
              <p className="text-xs text-muted-foreground">
                This app is strictly for <strong>Dispatchers</strong>, <strong>Drivers</strong>, and{" "}
                <strong>Conductors</strong>.{" "}
                {isAdmin
                  ? "Admin accounts must sign in on the Admin Command Center web portal."
                  : role === "owner"
                    ? "Company Owner accounts must sign in on the Operator Web Portal."
                    : "Travellers should use the Trip Agent Traveller App to book seats and track live buses."}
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
            {tab === "booth" && isDispatcher && (
              <DispatcherBoothBookingView operatorId={user.operatorId ?? ""} />
            )}
            {tab === "parcels" && isDispatcher && (
              <DispatcherParcelsView operatorId={user.operatorId ?? ""} />
            )}
            {tab === "inbox" && isDispatcher && <DispatcherInboxView />}

            {tab === "account" && <CrewProfileView onUpdated={() => qc.invalidateQueries()} />}
          </>
        )}
      </main>

      {user && isCrewRole && !isAdmin && (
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
                active={tab === "booth"}
                icon={<TicketPlus className="size-4" />}
                label="Book"
                onClick={() => setTab("booth")}
              />
              <NavBtn
                active={tab === "parcels"}
                icon={<Package className="size-4" />}
                label="Parcels"
                onClick={() => setTab("parcels")}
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
                      Terminal departure, boarding, enroute stop statuses &amp; arrival are
                      controlled by the assigned Dispatcher. Start GPS tracking once dispatched.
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
                    <div className="space-y-1.5 rounded-xl border bg-background p-3 text-xs">
                      <p className="font-bold text-primary">
                        Enroute Designated Stops (Updated by Dispatcher)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {intermediateStops.map((st) => (
                          <span
                            key={st.stop_sequence}
                            className="rounded-full border bg-card px-2.5 py-1 text-[11px]"
                          >
                            #{st.stop_sequence} {st.name}:{" "}
                            <strong className="uppercase">{st.stop_status}</strong>
                          </span>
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
      <CrewParcelLoadCard trips={tripsQ.data ?? []} />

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
        const departMs = Date.parse(t.depart_at);
        const diffMs = departMs - Date.now();
        const departDateZm = new Date(t.depart_at).toLocaleDateString("en-CA", {
          timeZone: "Africa/Lusaka",
        });
        // Active on same Lusaka calendar day OR within 6h pre-departure / 24h post-departure
        // (handles overnight early-morning trips e.g. 02:30 checked across midnight or from different timezones).
        const isToday =
          departDateZm === todayZm ||
          t.fms_status === "AT_DEPARTURE_STATION" ||
          t.fms_status === "EN_ROUTE" ||
          (Number.isFinite(diffMs) && diffMs <= 6 * 3600_000 && diffMs >= -24 * 3600_000);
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

            {isToday && t.service_mode === "enroute_segmented" && (t.trip_stops ?? []).length > 0 && (
              <div className="space-y-2 rounded-xl border bg-background p-3 text-xs">
                <p className="font-bold text-primary">
                  Enroute Stop Status Controls (Dispatcher)
                </p>
                <div className="space-y-1.5">
                  {(t.trip_stops ?? []).map((st) => (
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
                      <div className="flex flex-wrap gap-1.5">
                        {st.stop_status === "pending" && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await verifyService.advanceTripStop(t.id, st.stop_sequence, "arrive");
                                toast.success(`Arrived at ${st.name}`);
                                qc.invalidateQueries({ queryKey: ["dispatcher-trips"] });
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not update stop");
                              }
                            }}
                            className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-bold text-primary-foreground"
                          >
                            Arrived at stop
                          </button>
                        )}
                        {(st.stop_status === "arrived" || st.stop_status === "pending") && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await verifyService.advanceTripStop(t.id, st.stop_sequence, "boarding");
                                toast.success(`Boarding at ${st.name}`);
                                qc.invalidateQueries({ queryKey: ["dispatcher-trips"] });
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not update stop");
                              }
                            }}
                            className="rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary"
                          >
                            Boarding
                          </button>
                        )}
                        {st.stop_status !== "departed" && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await verifyService.advanceTripStop(
                                  t.id,
                                  st.stop_sequence,
                                  "depart",
                                );
                                toast.success(
                                  `Departed ${st.name}${
                                    res.overstayFlagged
                                      ? ` (${res.overstayFlagged} overstay flagged)`
                                      : ""
                                  }`,
                                );
                                qc.invalidateQueries({ queryKey: ["dispatcher-trips"] });
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not update stop");
                              }
                            }}
                            className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-foreground"
                          >
                            Departed
                          </button>
                        )}
                        {st.stop_status === "departed" && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            Departed
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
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

function ReceiptTicketList({ receipt }: { receipt: BoothTicketReceipt }) {
  const eta = new Date(
    new Date(receipt.eta_at).getTime() + (receipt.delay_minutes ?? 0) * 60_000,
  ).toISOString();

  return (
    <div className="space-y-4">
      {receipt.passenger_tickets.map((pt) => (
        <DigitalTicket
          key={pt.id}
          ticket={{
            reference: pt.ticket_code || receipt.ticket_code,
            passenger: pt.passenger_name,
            seat: pt.seat_no,
            seatCode: pt.seat_code,
            operator: receipt.operator_name,
            operatorLogoUrl: receipt.operator_logo_url ?? null,
            operatorApproved: Boolean(receipt.operator_approved),
            busType: receipt.bus_type,
            busName: receipt.bus_name,
            origin: receipt.origin,
            destination: receipt.destination,
            depart: receipt.depart_at,
            eta,
            pickup: receipt.pickup ?? "Main station",
            pickupTime: receipt.pickup_time,
            dropoff: receipt.dropoff ?? "Main station",
            dropoffTime: receipt.dropoff_time,
            serviceMode: receipt.service_mode,
            total:
              pt.unit_price ??
              (receipt.passenger_tickets.length > 0
                ? Number((receipt.total / receipt.passenger_tickets.length).toFixed(2))
                : receipt.total),
            paymentMethod: receipt.payment_method,
            liveStatus: receipt.live_status,
            delayMinutes: receipt.delay_minutes,
            operatorPhone: receipt.operator_phone,
            token: pt.verification_token,
            usedAt: pt.used_at,
            boardingStatus: pt.boarding_status,
            disembarkedAt: pt.disembarked_at,
          }}
        />
      ))}
    </div>
  );
}

function DispatcherCashPayView() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<BookingLookupResult | null>(null);
  const [receipt, setReceipt] = useState<BoothTicketReceipt | null>(null);

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setReceipt(null);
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
          : `Cash confirmed! Generated ${res.qrCount} encrypted QR ticket(s).`,
      );
      setBooking({ ...booking, payment_status: "paid", issued_qr_count: res.qrCount });
      if (res.receipt) setReceipt(res.receipt);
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
          Enter the passenger&apos;s booking code, collect cash, and mark Paid to generate their
          encrypted printable QR ticket(s).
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
                booking.status === "cancelled"
                  ? "bg-destructive text-destructive-foreground"
                  : booking.payment_status === "paid"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-800"
              }`}
            >
              {booking.status === "cancelled" ? "CANCELLED" : booking.payment_status}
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

          {booking.status === "cancelled" ? (
            <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-center font-bold text-destructive">
              CANCELLED — Passenger cancelled this booking and seat(s) were released. Payment
              cannot be confirmed and no QR ticket can be issued.
            </p>
          ) : booking.payment_status === "paid" ? (
            <div className="space-y-2">
              <p className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 p-3 font-bold text-emerald-800">
                <CheckCircle2 className="size-4" /> Paid — QR ticket ready for crew scanning
              </p>
              {!receipt && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={confirmCash}
                  className="w-full rounded-xl border py-2 text-xs font-semibold"
                >
                  Load Printable QR Ticket(s)
                </button>
              )}
            </div>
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

      {receipt && receipt.passenger_tickets.length > 0 && (
        <div className="space-y-3 pt-2">
          <h2 className="text-sm font-bold">Printable QR Ticket(s)</h2>
          <ReceiptTicketList receipt={receipt} />
        </div>
      )}
    </section>
  );
}

function DispatcherBoothBookingView({ operatorId }: { operatorId: string }) {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<"new" | "history">("new");
  const [historyScope, setHistoryScope] = useState<"today" | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [date, setDate] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState<{
    from: string;
    to: string;
    date: string;
  } | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  const [selectedTripId, setSelectedTripId] = useState("");
  const [selectedSegmentPrice, setSelectedSegmentPrice] = useState<number | null>(null);
  const [selectedSegmentLabel, setSelectedSegmentLabel] = useState<{ origin: string; destination: string } | null>(null);
  const [pickupSeq, setPickupSeq] = useState<number | undefined>(undefined);
  const [dropoffSeq, setDropoffSeq] = useState<number | undefined>(undefined);
  const [seats, setSeats] = useState<number[]>([]);
  const [passengerName, setPassengerName] = useState("");
  const [phone, setPhone] = useState("");
  const [seatBios, setSeatBios] = useState<Record<number, PassengerBioValue>>({});
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "airtel" | "mtn" | "zamtel">("cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [markPaid, setMarkPaid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<BoothTicketReceipt | null>(null);
  const [pendingCode, setPendingCode] = useState<string | null>(null);

  const historyQ = useQuery({
    queryKey: ["dispatcher-booth-history"],
    enabled: subTab === "history",
    queryFn: () => operatorService.getBoothHistory(),
  });

  const searchQ = useQuery({
    queryKey: [
      "dispatcher-booth-search",
      operatorId,
      submittedSearch?.from ?? "",
      submittedSearch?.to ?? "",
      submittedSearch?.date ?? "",
      page,
    ],
    enabled: Boolean(submittedSearch && operatorId),
    queryFn: () =>
      tripsService.searchPaged({
        from: submittedSearch!.from,
        to: submittedSearch!.to,
        date: submittedSearch!.date,
        page,
        limit: PAGE_SIZE,
        operatorId,
      }),
  });

  function runBoothSearch() {
    if (!from.trim() && !to.trim() && !date.trim()) {
      toast.info("Enter a departure city, destination, or travel date to search your trips.");
      return;
    }
    setPage(1);
    setSelectedTripId("");
    setSeats([]);
    setSubmittedSearch({ from: from.trim(), to: to.trim(), date: date.trim() });
  }

  const detailQ = useQuery({
    queryKey: ["booth-trip-detail", selectedTripId, pickupSeq ?? 0, dropoffSeq ?? 0],
    enabled: Boolean(selectedTripId),
    queryFn: () => tripsService.getDetails(selectedTripId, pickupSeq, dropoffSeq),
  });

  const quoteQ = useQuery({
    queryKey: ["booth-trip-quote", selectedTripId, pickupSeq ?? 0, dropoffSeq ?? 0],
    enabled: Boolean(selectedTripId && detailQ.data?.trip),
    queryFn: () => {
      const stops = [...(detailQ.data?.stops ?? [])].sort(
        (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
      );
      const isEn = detailQ.data?.trip?.service_mode === "enroute_segmented" && stops.length >= 2;
      const minS = stops[0]?.stop_sequence ?? 1;
      const maxS = stops[stops.length - 1]?.stop_sequence ?? 2;
      const pS = isEn ? (pickupSeq ?? minS) : minS;
      const dS = isEn ? Math.max(pS + 1, dropoffSeq ?? maxS) : maxS;
      return tripsService.getQuote(selectedTripId, pS, dS);
    },
  });

  const t = detailQ.data?.trip;
  const orderedStops = [...(detailQ.data?.stops ?? [])].sort(
    (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
  );
  const isEnroute = t?.service_mode === "enroute_segmented" && orderedStops.length >= 2;
  const minSeq = orderedStops[0]?.stop_sequence ?? 1;
  const maxSeq = orderedStops[orderedStops.length - 1]?.stop_sequence ?? 2;
  const activePickupSeq = isEnroute ? (pickupSeq ?? minSeq) : minSeq;
  const activeDropoffSeq = isEnroute ? Math.max(activePickupSeq + 1, dropoffSeq ?? maxSeq) : maxSeq;
  const pickupStops = orderedStops.filter(
    (s) => (s.allow_pickup ?? s.kind === "pickup") && (s.stop_sequence ?? 1) < maxSeq,
  );
  const dropStops = orderedStops.filter(
    (s) => (s.allow_dropoff ?? s.kind === "dropoff") && (s.stop_sequence ?? 2) > activePickupSeq,
  );
  const activeTaken = quoteQ.data?.takenSeats ?? detailQ.data?.taken ?? [];
  const activeSeatsLeft = quoteQ.data?.seatsLeft ?? detailQ.data?.left ?? 0;
  const isIntermediateBlocked = isEnroute && activePickupSeq > minSeq && activeSeatsLeft <= 0 && !quoteQ.isLoading;
  const basePrice =
    quoteQ.data?.basePriceZmw ??
    (isEnroute && selectedSegmentPrice !== null ? selectedSegmentPrice : Number(t?.price ?? 0));

  useEffect(() => {
    if (isIntermediateBlocked) {
      toast.warning(
        "Origin-priority rule: No seats are currently open from this intermediate stop yet. Seats open once an earlier passenger books up to this stop (or after the bus departs from origin).",
        { id: "booth-origin-priority" },
      );
    }
  }, [isIntermediateBlocked, activePickupSeq]);

  const rawSeatCfg = (() => {
    let cur: unknown = t?.seat_config;
    for (let i = 0; i < 3 && typeof cur === "string"; i++) {
      try {
        cur = JSON.parse(cur);
      } catch {
        return null;
      }
    }
    return cur && typeof cur === "object" && !Array.isArray(cur)
      ? (cur as import("@shared/lib/bus").SeatMapConfig)
      : null;
  })();
  const seatConfig = t
    ? quoteQ.data
      ? {
          leftCols: rawSeatCfg?.leftCols ?? 2,
          rightCols: rawSeatCfg?.rightCols ?? 2,
          tiers: (Array.isArray(rawSeatCfg?.tiers) ? rawSeatCfg.tiers : []).map((tier) => ({
            ...tier,
            price: quoteQ.data?.tierPrices?.[tier.id]?.priceZmw ?? null,
          })),
        }
      : { leftCols: rawSeatCfg?.leftCols ?? 2, rightCols: rawSeatCfg?.rightCols ?? 2, tiers: [] }
    : undefined;

  const total =
    t && seatConfig
      ? seats.reduce((sum, s) => sum + seatTierForSeatNo(s, basePrice, seatConfig).price, 0)
      : 0;

  async function submitBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!t || seats.length === 0) {
      toast.error("Select a trip and at least one seat.");
      return;
    }
    if (!passengerName.trim() || phone.trim().length < 6) {
      toast.error("Enter the passenger's full name and phone number.");
      return;
    }
    const orderedSeats = [...seats].sort((a, b) => a - b);
    const passengers = orderedSeats.map((seatNo, idx) => {
      const bio = seatBios[seatNo] ?? defaultPassengerBio();
      return {
        seatNo,
        name: idx === 0 ? passengerName.trim() : (bio.name.trim() || passengerName.trim()),
        phone: phone.trim(),
        gender: bio.gender,
        ageRange: bio.ageRange,
        hasInfant: bio.hasInfant,
        healthNotes: bio.healthNotes.trim() || undefined,
      };
    });
    const pStop = orderedStops.find((s) => (s.stop_sequence ?? 1) === activePickupSeq);
    const dStop = orderedStops.find((s) => (s.stop_sequence ?? 2) === activeDropoffSeq);

    setBusy(true);
    try {
      const res = await operatorService.createBoothBooking({
        tripId: t.id,
        passengerName: passengerName.trim(),
        phone: phone.trim(),
        seats: orderedSeats,
        passengers,
        pickupStopId: pStop?.id ?? null,
        dropoffStopId: dStop?.id ?? null,
        pickupStopSequence: activePickupSeq,
        dropoffStopSequence: activeDropoffSeq,
        paymentMethod,
        paymentRef: paymentMethod === "cash" ? "BOOTH-CASH" : paymentRef.trim(),
        markPaid,
      });
      setReceipt(res.receipt);
      setPendingCode(markPaid ? null : res.ticketCode);
      setSeats([]);
      toast.success(
        markPaid
          ? `Booth ticket ${res.ticketCode} issued & paid! Ready to print.`
          : `Seat(s) reserved (${res.ticketCode}) awaiting cash payment.`,
      );
      qc.invalidateQueries({ queryKey: ["booth-trip-detail", selectedTripId] });
      qc.invalidateQueries({ queryKey: ["booth-trip-quote", selectedTripId] });
      qc.invalidateQueries({ queryKey: ["dispatcher-booth-trips"] });
      qc.invalidateQueries({ queryKey: ["dispatcher-booth-history"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not issue booth ticket");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Booth Walk-In Booking</h1>
        <p className="text-xs text-muted-foreground">
          Book seats on behalf of walk-in passengers, print encrypted QR tickets, and reconcile
          daily booth cash sales.
        </p>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSubTab("new")}
          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
            subTab === "new" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          <TicketPlus className="mr-1 inline size-3.5" /> New Walk-In
        </button>
        <button
          type="button"
          onClick={() => {
            setSubTab("history");
            historyQ.refetch();
          }}
          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
            subTab === "history" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          <History className="mr-1 inline size-3.5" /> History &amp; Daily Sales
        </button>
      </div>

      {subTab === "history" ? (
        <div className="space-y-3 text-xs">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setHistoryScope("all")}
              className={`flex-1 rounded-xl border py-1.5 font-semibold ${
                historyScope === "all" ? "border-primary bg-primary/10 text-primary" : "bg-card"
              }`}
            >
              All History ({historyQ.data?.allTimeSummary?.count ?? historyQ.data?.entries.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setHistoryScope("today")}
              className={`flex-1 rounded-xl border py-1.5 font-semibold ${
                historyScope === "today" ? "border-primary bg-primary/10 text-primary" : "bg-card"
              }`}
            >
              Today ({historyQ.data?.todaySummary?.count ?? 0})
            </button>
          </div>

          {(() => {
            const summary =
              historyScope === "today"
                ? historyQ.data?.todaySummary
                : (historyQ.data?.allTimeSummary ?? historyQ.data?.todaySummary);
            if (!summary) return null;
            return (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    Cash in hand ({historyScope === "today" ? "today" : "all"})
                  </p>
                  <p className="mt-0.5 text-lg font-bold text-primary">
                    {kwacha(summary.cashCollected)}
                  </p>
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    Total booth sales ({summary.count})
                  </p>
                  <p className="mt-0.5 text-lg font-bold">
                    {kwacha(summary.totalSales)}
                  </p>
                  {summary.pendingCash > 0 && (
                    <p className="text-[10px] text-amber-700">
                      Pending cash: {kwacha(summary.pendingCash)}
                    </p>
                  )}
                </div>
              </div>
            );
          })()}

          {historyQ.isLoading && (
            <p className="rounded-xl border bg-card p-4 text-muted-foreground">
              Loading booth history…
            </p>
          )}
          {!historyQ.isLoading && (historyQ.data?.entries ?? []).length === 0 && (
            <p className="rounded-xl border bg-card p-4 text-center text-muted-foreground">
              No booth bookings recorded yet.
            </p>
          )}
          {(historyQ.data?.entries ?? []).map((b) => (
            <div key={b.id} className="space-y-2 rounded-xl border bg-card p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-bold text-primary">{b.ticket_code}</p>
                  <p className="font-semibold">
                    {b.passenger_name} · {b.phone}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {b.origin} → {b.destination} · {day(b.depart_at)} {time(b.depart_at)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Seats: {b.seat_codes?.join(", ") || b.seats} · {kwacha(b.total)} ·{" "}
                    {paymentLabel(b.payment_method)}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    b.status === "cancelled"
                      ? "bg-muted text-muted-foreground"
                      : b.payment_status === "paid"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {b.status === "cancelled" ? "cancelled" : b.payment_status}
                </span>
              </div>
              {b.payment_status === "paid" && b.status !== "cancelled" && !b.is_past && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const rec = await operatorService.getBookingReceipt(b.id);
                      setReceipt(rec);
                      setSubTab("new");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not load ticket");
                    }
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary/40 bg-primary/5 py-2 font-bold text-primary"
                >
                  <Printer className="size-3.5" /> Reprint QR Ticket
                </button>
              )}
            </div>
          ))}
        </div>
      ) : receipt && receipt.passenger_tickets.length > 0 ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="size-4" /> Ref {receipt.ticket_code} ·{" "}
              {receipt.passenger_tickets.length} individual ticket
              {receipt.passenger_tickets.length === 1 ? "" : "s"} ready!
            </span>
            <button
              type="button"
              onClick={() => {
                setReceipt(null);
                setPassengerName("");
                setPhone("");
                setSeatBios({});
                setPaymentRef("");
              }}
              className="rounded-lg border border-emerald-600/40 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-900"
            >
              + New Walk-In
            </button>
          </div>
          <ReceiptTicketList receipt={receipt} />
        </div>
      ) : pendingCode ? (
        <div className="space-y-3 rounded-2xl border bg-card p-5 text-center text-xs">
          <p className="text-muted-foreground">Walk-in booking reserved (unpaid · 24h hold)</p>
          <p className="font-mono text-2xl font-bold text-primary">{pendingCode}</p>
          <p className="text-muted-foreground">
            Collect cash in the <strong>Cash Pay</strong> tab within 24 hours using this code to
            unlock and print the QR ticket before the seat is reclaimed.
          </p>
          <button
            type="button"
            onClick={() => {
              setPendingCode(null);
              setPassengerName("");
              setPhone("");
              setSeatBios({});
            }}
            className="w-full rounded-xl bg-primary py-2.5 font-bold text-primary-foreground"
          >
            Book Another Passenger
          </button>
        </div>
      ) : (
        <form onSubmit={submitBooking} className="space-y-4">
          {/* 1. Search-based trip selector (same style as traveller app) */}
          {!selectedTripId ? (
            <div className="space-y-3">
              <div className="space-y-2 rounded-2xl border bg-card p-3.5 text-xs shadow-sm">
                <p className="font-bold">1. Search your operator&apos;s departures</p>
                <datalist id="booth-cities">
                  {CITIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
                <input
                  list="booth-cities"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  placeholder="Leaving from (city or stop)"
                  className="input"
                />
                <input
                  list="booth-cities"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="Going to (city or stop)"
                  className="input"
                />
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="input"
                />
                <button
                  type="button"
                  onClick={runBoothSearch}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground"
                >
                  <Search className="size-3.5" /> Search departures
                </button>
              </div>

              {submittedSearch && (
                <div className="space-y-2 text-xs">
                  <p className="text-muted-foreground">
                    {searchQ.isFetching
                      ? "Searching…"
                      : searchQ.data?.total
                        ? `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(
                            page * PAGE_SIZE,
                            searchQ.data.total,
                          )} of ${searchQ.data.total} departure(s)`
                        : "No matching departures found for your operator."}
                  </p>
                  {(searchQ.data?.trips ?? []).map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => {
                        setSelectedTripId(tr.id);
                        setSelectedSegmentPrice(tr.segment_price ?? tr.price);
                        setSelectedSegmentLabel({
                          origin: tr.matched_pickup_name || tr.origin,
                          destination: tr.matched_dropoff_name || tr.destination,
                        });
                        setPickupSeq(tr.matched_pickup_seq);
                        setDropoffSeq(tr.matched_dropoff_seq);
                        setSeats([]);
                      }}
                      className="w-full rounded-xl border bg-card p-3.5 text-left transition hover:border-primary"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold">
                          {tr.origin} → {tr.destination}
                        </p>
                        <span className="font-bold text-accent">
                          {kwacha(tr.segment_price ?? tr.price)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {day(tr.depart_at)} · {time(tr.depart_at)} → {time(tr.eta_at)} ·{" "}
                        {tr.bus_name || tr.bus_type} · {tr.seats_left} left
                      </p>
                      {tr.service_mode === "enroute_segmented" && (
                        <p className="mt-1 text-[11px] font-semibold text-primary">
                          Enroute Segment: {tr.matched_pickup_name} → {tr.matched_dropoff_name}
                        </p>
                      )}
                    </button>
                  ))}
                  {searchQ.data && searchQ.data.total > PAGE_SIZE && (
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40"
                      >
                        ← Previous
                      </button>
                      <span className="text-muted-foreground">
                        Page {page} of {Math.max(1, Math.ceil(searchQ.data.total / PAGE_SIZE))}
                      </span>
                      <button
                        type="button"
                        disabled={!searchQ.data.hasMore}
                        onClick={() => setPage((p) => p + 1)}
                        className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40"
                      >
                        Next →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelectedTripId("");
                setSeats([]);
              }}
              className="text-xs font-semibold text-primary underline"
            >
              ← Search a different departure
            </button>
          )}

          {selectedTripId && detailQ.isLoading && (
            <p className="text-xs text-muted-foreground">Loading live seat map…</p>
          )}

          {t && seatConfig && (
            <>
              {isIntermediateBlocked && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-950">
                  <strong>Origin-priority boarding applies:</strong> Seats from this intermediate
                  stop only open once a passenger books from an earlier stop up to this stop (or
                  after the bus departs from the starting station).
                </div>
              )}
              <div className="rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3.5 text-center">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {selectedSegmentLabel?.origin ?? quoteQ.data?.pickupStopName ?? t.origin} →{" "}
                  {selectedSegmentLabel?.destination ?? quoteQ.data?.dropoffStopName ?? t.destination}
                </p>
                <p className="mt-1 font-display text-4xl font-bold tracking-tight text-primary">
                  {seats.length === 0 ? "K 0.00" : kwacha(total)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {seats.length === 0
                    ? `${activeSeatsLeft} seat${activeSeatsLeft === 1 ? "" : "s"} available · Tap seat(s) below to calculate fare`
                    : `${seats.length} seat${seats.length === 1 ? "" : "s"} selected`}
                </p>
              </div>

              <div className="space-y-2 rounded-2xl border bg-card p-3">
                <p className="text-xs font-bold">
                  2. Tap seat(s) to assign ({seats.length} selected · {kwacha(total)})
                </p>
                <SeatMap
                  seatsTotal={t.seats_total}
                  basePrice={basePrice}
                  seatConfig={seatConfig}
                  taken={activeTaken}
                  selected={seats}
                  onToggle={(n) =>
                    setSeats((prev) =>
                      prev.includes(n)
                        ? prev.filter((x) => x !== n)
                        : prev.length < 10
                          ? [...prev, n]
                          : prev,
                    )
                  }
                />
              </div>

              <div className="space-y-2.5 rounded-2xl border bg-card p-4 text-xs">
                <p className="font-bold">3. Passenger &amp; Payment Details</p>
                <input
                  required
                  value={passengerName}
                  onChange={(e) => setPassengerName(e.target.value)}
                  placeholder="Lead passenger full name"
                  className="input"
                />
                <input
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Passenger phone (e.g. 0971234567)"
                  className="input"
                />
                {[...seats]
                  .sort((a, b) => a - b)
                  .map((seatNo, idx) => (
                    <PassengerBioFields
                      key={seatNo}
                      seatCode={String(seatNo)}
                      isLead={idx === 0}
                      compact
                      value={seatBios[seatNo] ?? defaultPassengerBio()}
                      onChange={(next) => setSeatBios((prev) => ({ ...prev, [seatNo]: next }))}
                    />
                  ))}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  {(
                    [
                      { value: "cash", label: "Cash at booth" },
                      { value: "airtel", label: "Airtel Money" },
                      { value: "mtn", label: "MTN MoMo" },
                      { value: "zamtel", label: "Zamtel Kwacha" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setPaymentMethod(m.value)}
                      className={`rounded-xl border px-2 py-2 font-semibold ${
                        paymentMethod === m.value ? "border-accent bg-accent/10" : ""
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {paymentMethod !== "cash" && (
                  <input
                    required
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="Mobile Money transaction ID"
                    className="input"
                  />
                )}

                <label className="flex items-center gap-2 rounded-xl bg-secondary/70 p-3 font-semibold">
                  <input
                    type="checkbox"
                    checked={markPaid}
                    onChange={(e) => setMarkPaid(e.target.checked)}
                  />
                  Payment collected now — generate &amp; print QR immediately
                </label>
                {!markPaid && paymentMethod === "cash" && (
                  <p className="text-[11px] text-amber-800">
                    Unpaid cash reservations are held for <strong>24 hours</strong> before seats
                    are automatically reclaimed.
                  </p>
                )}

                <button
                  disabled={busy || seats.length === 0}
                  className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
                >
                  {busy
                    ? "Issuing ticket…"
                    : markPaid
                      ? `Collect ${kwacha(total)} & Issue QR Ticket`
                      : `Reserve Seat(s) — ${kwacha(total)}`}
                </button>
              </div>
            </>
          )}
        </form>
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

function extractParcelCodeFromScan(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/TA-\d{4}-[A-Z0-9]+/i);
  if (match) return match[0].toUpperCase();
  try {
    const u = new URL(trimmed);
    const param = u.searchParams.get("code") || u.searchParams.get("parcel");
    if (param) return param.trim().toUpperCase();
  } catch {
    // Plain code
  }
  return trimmed.toUpperCase();
}

function CrewParcelLoadCard({ trips }: { trips: DriverTrip[] }) {
  const [code, setCode] = useState("");
  const [tripId, setTripId] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [verified, setVerified] = useState<Awaited<ReturnType<typeof parcelsService.getStaffByCode>> | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRef = useRef(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  function stopCamera() {
    activeRef.current = false;
    setScanning(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  useEffect(() => () => stopCamera(), []);

  async function lookupParcelForVerify(rawText: string) {
    const parsed = extractParcelCodeFromScan(rawText);
    if (!parsed) return;
    setCode(parsed);
    stopCamera();
    setLookingUp(true);
    setVerified(null);
    try {
      const detail = await parcelsService.getStaffByCode(parsed);
      setVerified(detail);
      if (detail.parcel.trip_id && !tripId) {
        setTripId(detail.parcel.trip_id);
      }
      toast.info(`Loaded parcel ${detail.parcel.tracking_code} — verify details match the sticker before confirming.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Parcel ${parsed} not found`);
    } finally {
      setLookingUp(false);
    }
  }

  async function startCamera() {
    setCamError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCamError(
        "Live camera scanning requires HTTPS on mobile browsers. Tap 'Take / Upload QR Photo' below instead.",
      );
      return;
    }
    setScanning(true);
    activeRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!activeRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      streamRef.current = stream;
      const vid = videoRef.current;
      if (!vid) return;
      vid.srcObject = stream;
      await vid.play();

      const BD = (window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
        };
      }).BarcodeDetector;
      if (BD) {
        const detector = new BD({ formats: ["qr_code"] });
        const tick = async () => {
          if (!activeRef.current || !vid) return;
          try {
            const found = await detector.detect(vid);
            if (found[0]?.rawValue) {
              void lookupParcelForVerify(found[0].rawValue);
              return;
            }
          } catch {}
          if (activeRef.current) requestAnimationFrame(() => void tick());
        };
        requestAnimationFrame(() => void tick());
      } else {
        const reader = new BrowserQRCodeReader();
        void reader.decodeFromVideoElement(vid, (res) => {
          if (activeRef.current && res?.getText()) {
            void lookupParcelForVerify(res.getText());
          }
        });
      }
    } catch (err) {
      stopCamera();
      setCamError(err instanceof Error ? err.message : "Could not access camera.");
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const reader = new BrowserQRCodeReader();
      const res = await reader.decodeFromImageUrl(url);
      if (res?.getText()) {
        void lookupParcelForVerify(res.getText());
      } else {
        toast.error("No QR code detected in that photo. Try a closer, clearer shot.");
      }
    } catch {
      toast.error("Could not read a QR code from that photo.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function confirmLoad() {
    const targetCode = verified?.parcel.tracking_code || code.trim();
    if (!targetCode) return;
    setBusy(true);
    try {
      const res = await parcelsService.scanLoad(targetCode, tripId || undefined);
      toast.success(`Parcel ${res.trackingCode} verified & marked loaded on bus!`);
      setCode("");
      setVerified(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load parcel");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-bold text-primary">
          <Package className="size-4" /> Scan &amp; Verify Parcel for Loading
        </p>
        <button
          type="button"
          onClick={() => (scanning ? stopCamera() : void startCamera())}
          className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-[11px] font-bold text-primary-foreground"
        >
          {scanning ? (
            <>
              <X className="size-3.5" /> Stop Camera
            </>
          ) : (
            <>
              <ScanLine className="size-3.5" /> Scan Parcel QR
            </>
          )}
        </button>
      </div>

      <p className="text-[11px] text-muted-foreground">
        Scan the parcel sticker QR (or enter <strong>TA-YYYY-NNNNNN</strong>) to inspect its
        route, contents, and receiver before marking it loaded on this bus.
      </p>

      {scanning && (
        <div className="relative overflow-hidden rounded-xl border bg-black">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-52 w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="size-36 rounded-2xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
          </div>
        </div>
      )}

      {camError && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-50 p-2 text-[11px] text-amber-950">
          {camError}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handlePhotoUpload}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-semibold"
        >
          <Camera className="size-3.5" /> Take / Upload QR Photo
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookupParcelForVerify(code);
        }}
        className="flex gap-2"
      >
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="TA-2026-000001"
          className="input flex-1 font-mono uppercase"
        />
        <button
          type="submit"
          disabled={lookingUp || !code.trim()}
          className="rounded-xl border border-primary/40 px-3 py-2 font-bold text-primary disabled:opacity-50"
        >
          {lookingUp ? "…" : "Verify"}
        </button>
      </form>

      {verified && (
        <div className="space-y-2.5 rounded-xl border-2 border-primary/40 bg-primary/5 p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-sm font-bold text-primary">
                {verified.parcel.tracking_code}
              </p>
              <p className="font-bold">
                {verified.parcel.origin_terminal} → {verified.parcel.destination_terminal}
              </p>
            </div>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">
              {verified.parcel.status.replace(/_/g, " ")}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div>
              <dt className="text-muted-foreground">Sender</dt>
              <dd className="font-semibold">{verified.parcel.sender_name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Receiver</dt>
              <dd className="font-semibold">{verified.parcel.receiver_name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Weight</dt>
              <dd className="font-semibold">{verified.parcel.weight_kg} kg</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Assigned Bus</dt>
              <dd className="font-semibold">
                {verified.parcel.bus_name || verified.parcel.bus_type || "Unassigned"}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted-foreground">Contents / Description</dt>
              <dd className="font-semibold">
                {verified.parcel.description?.trim() || "General parcel / cargo"}
              </dd>
            </div>
          </dl>

          {trips.length > 0 && (
            <select
              value={tripId}
              onChange={(e) => setTripId(e.target.value)}
              className="input bg-white text-[11px]"
            >
              <option value="">Keep booked trip binding</option>
              {trips.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  Bind to: {tr.origin} → {tr.destination} ({tr.bus_name || tr.bus_type})
                </option>
              ))}
            </select>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmLoad()}
              className="flex-1 rounded-xl bg-primary py-2 font-bold text-primary-foreground disabled:opacity-50"
            >
              {busy ? "Marking loaded…" : "Confirm & Mark Loaded"}
            </button>
            <button
              type="button"
              onClick={() => {
                setVerified(null);
                setCode("");
              }}
              className="rounded-xl border bg-white px-3 py-2 font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const OTP_CACHE_KEY = "tripagent:parcel-otp-verifiers";
const PICKUP_QUEUE_KEY = "tripagent:parcel-pickup-sync-queue";

function readOtpCache(): Record<string, OfflineOtpVerifier> {
  try {
    return JSON.parse(localStorage.getItem(OTP_CACHE_KEY) || "{}") as Record<string, OfflineOtpVerifier>;
  } catch {
    return {};
  }
}

function saveOtpVerifier(v: OfflineOtpVerifier) {
  const map = readOtpCache();
  map[v.trackingCode.toUpperCase()] = v;
  try {
    localStorage.setItem(OTP_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function clearOtpVerifier(code: string) {
  const map = readOtpCache();
  delete map[code.toUpperCase()];
  try {
    localStorage.setItem(OTP_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

async function verifyOtpLocally(code: string, otp: string): Promise<boolean> {
  const rec = readOtpCache()[code.toUpperCase()];
  if (!rec) return false;
  if (new Date(rec.expiresAt).getTime() < Date.now()) {
    clearOtpVerifier(code);
    return false;
  }
  const buf = new TextEncoder().encode(`${rec.salt}:${rec.trackingCode.toUpperCase()}:${otp}`);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex === rec.verifierHash;
}

function enqueueOfflinePickup(code: string, otp: string) {
  try {
    const q = JSON.parse(localStorage.getItem(PICKUP_QUEUE_KEY) || "[]") as { code: string; otp: string }[];
    q.push({ code: code.toUpperCase(), otp });
    localStorage.setItem(PICKUP_QUEUE_KEY, JSON.stringify(q));
  } catch {}
}

function DispatcherParcelsView({ operatorId }: { operatorId: string }) {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<"queue" | "book">("queue");
  const [filter, setFilter] = useState<string>("");
  const [invoice, setInvoice] = useState<CreatedParcelInvoice | null>(null);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [lookupCode, setLookupCode] = useState("");
  const [verifiedBanner, setVerifiedBanner] = useState<{ code: string; offline: boolean } | null>(null);

  // Auto-flush offline verified pickups when back online
  useEffect(() => {
    const flush = async () => {
      let queue: { code: string; otp: string }[] = [];
      try {
        queue = JSON.parse(localStorage.getItem(PICKUP_QUEUE_KEY) || "[]");
      } catch {
        return;
      }
      if (!queue.length || !navigator.onLine) return;
      const remaining: { code: string; otp: string }[] = [];
      for (const item of queue) {
        try {
          await parcelsService.completePickup(item.code, { pickupOtp: item.otp, paymentMethod: "cash" });
          clearOtpVerifier(item.code);
        } catch {
          remaining.push(item);
        }
      }
      try {
        localStorage.setItem(PICKUP_QUEUE_KEY, JSON.stringify(remaining));
      } catch {}
      if (remaining.length < queue.length) {
        qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
        toast.success(`Synced ${queue.length - remaining.length} offline parcel handover(s).`);
      }
    };
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [qc]);

  // Booking form state
  const [tripId, setTripId] = useState("");
  const [senderName, setSenderName] = useState("");
  const [senderPhone, setSenderPhone] = useState("");
  const [senderEmail, setSenderEmail] = useState("");
  const [receiverName, setReceiverName] = useState("");
  const [receiverPhone, setReceiverPhone] = useState("");
  const [receiverEmail, setReceiverEmail] = useState("");
  const [originTerminal, setOriginTerminal] = useState("");
  const [destinationTerminal, setDestinationTerminal] = useState("");
  const [originSeq, setOriginSeq] = useState<number>(1);
  const [destSeq, setDestSeq] = useState<number>(2);
  const [weightKg, setWeightKg] = useState("2");
  const [feeAmount, setFeeAmount] = useState("80");
  const [description, setDescription] = useState("");
  const [paymentModel, setPaymentModel] = useState<"sender_pays" | "receiver_pays">("sender_pays");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "mobile_money">("cash");
  const [creating, setCreating] = useState(false);

  const parcelsQ = useQuery({
    queryKey: ["dispatcher-parcels", filter],
    queryFn: () => parcelsService.listStaff(filter ? { status: filter } : undefined),
  });

  const tripsQ = useQuery({
    queryKey: ["dispatcher-parcel-trips", operatorId],
    enabled: subTab === "book",
    queryFn: () => operatorService.getDashboard(0),
  });

  const availableTrips = (tripsQ.data?.trips ?? []).filter((t) => t.status !== "cancelled");
  const selectedTrip = availableTrips.find((t) => t.id === tripId) ?? null;
  const isSegmentedTrip = selectedTrip?.service_mode === "enroute_segmented";

  const tripStopsOrdered = (() => {
    if (!selectedTrip) return [] as { name: string; seq: number }[];
    const sorted = [...(selectedTrip.trip_stops ?? [])].sort(
      (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
    );
    const list: { name: string; seq: number }[] = [];
    const pushUnique = (name: string) => {
      const clean = name.trim();
      if (!clean) return;
      if (!list.some((s) => s.name.toLowerCase() === clean.toLowerCase())) {
        list.push({ name: clean, seq: list.length + 1 });
      }
    };
    if (sorted.length > 0) {
      for (const s of sorted) pushUnique(s.name);
    }
    if (!list.some((s) => s.name.toLowerCase() === selectedTrip.origin.trim().toLowerCase())) {
      list.unshift({ name: selectedTrip.origin.trim(), seq: 0 });
    }
    if (!list.some((s) => s.name.toLowerCase() === selectedTrip.destination.trim().toLowerCase())) {
      list.push({ name: selectedTrip.destination.trim(), seq: list.length + 1 });
    }
    return list.map((s, idx) => ({ name: s.name, seq: idx + 1 }));
  })();

  const isBackwardRoute =
    Boolean(selectedTrip) && isSegmentedTrip && tripStopsOrdered.length >= 2 && destSeq <= originSeq;

  function resetParcelForm() {
    setEditingCode(null);
    setSenderName("");
    setSenderPhone("");
    setSenderEmail("");
    setReceiverName("");
    setReceiverPhone("");
    setReceiverEmail("");
    setDescription("");
  }

  function startEditParcel(p: ParcelRecord) {
    setEditingCode(p.tracking_code);
    setInvoice(null);
    setTripId(p.trip_id || "");
    setOriginTerminal(p.origin_terminal);
    setDestinationTerminal(p.destination_terminal);
    setOriginSeq(1);
    setDestSeq(2);
    setSenderName(p.sender_name);
    setSenderPhone(p.sender_phone);
    setSenderEmail(p.sender_email || "");
    setReceiverName(p.receiver_name);
    setReceiverPhone(p.receiver_phone);
    setReceiverEmail(p.receiver_email || "");
    setWeightKg(String(p.weight_kg));
    setFeeAmount(String(p.fee_amount));
    setDescription(p.description || "");
    setPaymentModel(p.payment_model);
    setPaymentMethod(p.payment_method === "mobile_money" ? "mobile_money" : "cash");
    setSubTab("book");
  }

  async function submitParcel(e: React.FormEvent) {
    e.preventDefault();
    if (!tripId || !selectedTrip) {
      toast.error("Select a bus trip for this parcel.");
      return;
    }
    if (isBackwardRoute) {
      toast.error(
        `Backward trip error: ${destinationTerminal} cannot come before or equal ${originTerminal} on a ${selectedTrip.origin} → ${selectedTrip.destination} trip.`,
      );
      return;
    }
    setCreating(true);
    try {
      const payload = {
        tripId,
        senderName: senderName.trim(),
        senderPhone: senderPhone.trim(),
        senderEmail: senderEmail.trim() || undefined,
        receiverName: receiverName.trim(),
        receiverPhone: receiverPhone.trim(),
        receiverEmail: receiverEmail.trim() || undefined,
        originTerminal: isSegmentedTrip ? originTerminal.trim() : selectedTrip.origin,
        destinationTerminal: isSegmentedTrip ? destinationTerminal.trim() : selectedTrip.destination,
        ...(isSegmentedTrip ? { originStopSequence: originSeq, destinationStopSequence: destSeq } : {}),
        weightKg: Number(weightKg) || 1,
        feeAmount: Number(feeAmount) || 0,
        description: description.trim() || undefined,
        paymentModel,
        codAmount: paymentModel === "receiver_pays" ? Number(feeAmount) || 0 : null,
        paymentMethod,
      };
      if (editingCode) {
        const updated = await parcelsService.update(editingCode, payload);
        setInvoice(parcelRecordToInvoice(updated.parcel));
        resetParcelForm();
        qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
        toast.success(`Parcel ${updated.parcel.tracking_code} updated!`);
      } else {
        const created = await parcelsService.create(payload);
        setInvoice(created);
        resetParcelForm();
        qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
        toast.success(`Parcel ${created.trackingCode} registered! Print invoice label.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save parcel");
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmArrival(p: ParcelRecord) {
    setBusyCode(p.tracking_code);
    try {
      const res = await parcelsService.confirmArrival(p.tracking_code);
      if (res.offlineVerifier) {
        saveOtpVerifier(res.offlineVerifier);
      }
      toast.success(
        `Arrival confirmed! Pickup OTP sent to receiver (${res.otpSentToEmail ? "in-app + email" : "in-app / SMS queue"}).`,
      );
      qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not confirm arrival");
    } finally {
      setBusyCode(null);
    }
  }

  async function handleCompletePickup(p: ParcelRecord) {
    const otp = (otpInputs[p.tracking_code] ?? "").trim();
    if (otp.length !== 6) {
      toast.error("Enter the receiver's 6-digit Pickup OTP first.");
      return;
    }
    setBusyCode(p.tracking_code);
    try {
      await parcelsService.completePickup(p.tracking_code, { pickupOtp: otp, paymentMethod: "cash" });
      clearOtpVerifier(p.tracking_code);
      setOtpInputs((prev) => ({ ...prev, [p.tracking_code]: "" }));
      setVerifiedBanner({ code: p.tracking_code, offline: false });
      qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
      setTimeout(() => setVerifiedBanner(null), 3500);
    } catch (err) {
      const isNetworkDrop =
        !navigator.onLine || (err instanceof TypeError) || !(err instanceof Error && "status" in err);
      if (isNetworkDrop && (await verifyOtpLocally(p.tracking_code, otp))) {
        clearOtpVerifier(p.tracking_code);
        enqueueOfflinePickup(p.tracking_code, otp);
        setOtpInputs((prev) => ({ ...prev, [p.tracking_code]: "" }));
        setVerifiedBanner({ code: p.tracking_code, offline: true });
        toast.success(`Verified offline! Will sync ${p.tracking_code} once connection returns.`);
        setTimeout(() => setVerifiedBanner(null), 3500);
      } else {
        toast.error(err instanceof Error ? err.message : "Invalid pickup OTP");
      }
    } finally {
      setBusyCode(null);
    }
  }

  async function handleReportIssue(p: ParcelRecord) {
    const desc = window.prompt(`Describe issue for parcel ${p.tracking_code}:`);
    if (!desc?.trim()) return;
    try {
      await parcelsService.createException(p.tracking_code, {
        exceptionType: "other",
        description: desc.trim(),
      });
      toast.warning(`Exception logged for ${p.tracking_code}`);
      qc.invalidateQueries({ queryKey: ["dispatcher-parcels"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not report issue");
    }
  }

  const filteredParcels = (parcelsQ.data ?? []).filter((p) =>
    !lookupCode.trim()
      ? true
      : p.tracking_code.toUpperCase().includes(lookupCode.trim().toUpperCase()) ||
        p.receiver_name.toLowerCase().includes(lookupCode.trim().toLowerCase()) ||
        p.receiver_phone.includes(lookupCode.trim()),
  );

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Parcels &amp; Waybills</h1>
        <p className="text-xs text-muted-foreground">
          Book terminal parcels, print QR labels, confirm arrival (sends receiver Pickup OTP), and
          verify OTP + COD at collection.
        </p>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setSubTab("queue");
            setInvoice(null);
            resetParcelForm();
          }}
          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
            subTab === "queue" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          Manage Queue
        </button>
        <button
          type="button"
          onClick={() => {
            resetParcelForm();
            setInvoice(null);
            setSubTab("book");
          }}
          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
            subTab === "book" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          {editingCode ? `Editing ${editingCode}` : "+ Book Parcel"}
        </button>
      </div>

      {verifiedBanner && (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-400 bg-emerald-50 p-4 text-emerald-900 shadow-sm">
          <CheckCircle2 className="size-8 shrink-0 animate-bounce text-emerald-600" />
          <div>
            <p className="text-sm font-extrabold">OTP Verified &amp; Parcel Released</p>
            <p className="text-xs">
              {verifiedBanner.code}
              {verifiedBanner.offline
                ? " — verified offline; queued to sync automatically."
                : " — closed & picked up."}
            </p>
          </div>
        </div>
      )}

      {subTab === "book" ? (
        invoice ? (
          <ParcelInvoice
            invoice={invoice}
            onClose={() => {
              setInvoice(null);
              setSubTab("queue");
            }}
          />
        ) : (
          <form onSubmit={submitParcel} className="space-y-3 rounded-2xl border bg-card p-4 text-xs">
            <label className="block font-semibold">
              Bind to Bus Trip
              <select
                required
                value={tripId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setTripId(nextId);
                  const tr = availableTrips.find((x) => x.id === nextId);
                  if (tr) {
                    const sorted = [...(tr.trip_stops ?? [])].sort(
                      (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
                    );
                    const stops: { name: string; seq: number }[] = [];
                    const pushUnique = (name: string) => {
                      const clean = name.trim();
                      if (!clean) return;
                      if (!stops.some((s) => s.name.toLowerCase() === clean.toLowerCase())) {
                        stops.push({ name: clean, seq: stops.length + 1 });
                      }
                    };
                    if (sorted.length > 0) for (const s of sorted) pushUnique(s.name);
                    if (!stops.some((s) => s.name.toLowerCase() === tr.origin.trim().toLowerCase())) {
                      stops.unshift({ name: tr.origin.trim(), seq: 0 });
                    }
                    if (
                      !stops.some((s) => s.name.toLowerCase() === tr.destination.trim().toLowerCase())
                    ) {
                      stops.push({ name: tr.destination.trim(), seq: stops.length + 1 });
                    }
                    setOriginTerminal(stops[0]?.name ?? tr.origin);
                    setDestinationTerminal(stops[stops.length - 1]?.name ?? tr.destination);
                    setOriginSeq(1);
                    setDestSeq(Math.max(2, stops.length));
                  } else {
                    setOriginTerminal("");
                    setDestinationTerminal("");
                    setOriginSeq(1);
                    setDestSeq(2);
                  }
                }}
                className="input mt-1"
              >
                <option value="">Choose scheduled bus…</option>
                {availableTrips.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.origin} → {tr.destination} · {day(tr.depart_at)} {time(tr.depart_at)} (
                    {tr.bus_name || tr.bus_type})
                    {tr.service_mode === "enroute_segmented" ? " · Segmented" : " · Direct"}
                  </option>
                ))}
              </select>
            </label>

            {selectedTrip && isSegmentedTrip ? (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-primary">
                  Segmented route: choose departure &amp; destination stops moving forward along{" "}
                  <strong>
                    {selectedTrip.origin} → {selectedTrip.destination}
                  </strong>
                  .
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="font-semibold">
                    Departure stop
                    <select
                      required
                      value={originSeq}
                      onChange={(e) => {
                        const seq = Number(e.target.value);
                        const stop = tripStopsOrdered.find((s) => s.seq === seq);
                        setOriginSeq(seq);
                        if (stop) setOriginTerminal(stop.name);
                      }}
                      className="input mt-1"
                    >
                      {tripStopsOrdered.map((s) => (
                        <option key={`o-${s.seq}`} value={s.seq}>
                          #{s.seq} {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="font-semibold">
                    Destination stop
                    <select
                      required
                      value={destSeq}
                      onChange={(e) => {
                        const seq = Number(e.target.value);
                        const stop = tripStopsOrdered.find((s) => s.seq === seq);
                        setDestSeq(seq);
                        if (stop) setDestinationTerminal(stop.name);
                      }}
                      className={`input mt-1 ${isBackwardRoute ? "border-destructive ring-1 ring-destructive" : ""}`}
                    >
                      {tripStopsOrdered.map((s) => (
                        <option key={`d-${s.seq}`} value={s.seq}>
                          #{s.seq} {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {isBackwardRoute && (
                  <p className="rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-[11px] font-semibold text-destructive">
                    Backward trip error: <strong>{destinationTerminal}</strong> (#{destSeq}) must
                    be ahead of <strong>{originTerminal}</strong> (#{originSeq}) on{" "}
                    {selectedTrip.origin} → {selectedTrip.destination}.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    readOnly
                    disabled
                    value={originTerminal}
                    placeholder="Origin terminal (locked)"
                    className="input cursor-not-allowed bg-muted/60 text-muted-foreground"
                  />
                  <input
                    required
                    readOnly
                    disabled
                    value={destinationTerminal}
                    placeholder="Destination terminal (locked)"
                    className="input cursor-not-allowed bg-muted/60 text-muted-foreground"
                  />
                </div>
                {selectedTrip && (
                  <p className="text-[11px] text-muted-foreground">
                    Direct express trip — origin and destination terminals are locked.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2 border-t pt-2">
              <p className="font-bold">Sender</p>
              <input
                required
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Sender full name"
                className="input"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={senderPhone}
                  onChange={(e) => setSenderPhone(e.target.value)}
                  placeholder="Phone (097...)"
                  className="input"
                />
                <input
                  type="email"
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                  placeholder="Email (optional)"
                  className="input"
                />
              </div>
            </div>

            <div className="space-y-2 border-t pt-2">
              <p className="font-bold">Receiver (used for OTP tracking &amp; pickup)</p>
              <input
                required
                value={receiverName}
                onChange={(e) => setReceiverName(e.target.value)}
                placeholder="Receiver full name"
                className="input"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  placeholder="Phone (097...)"
                  className="input"
                />
                <input
                  type="email"
                  value={receiverEmail}
                  onChange={(e) => setReceiverEmail(e.target.value)}
                  placeholder="Email (optional)"
                  className="input"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t pt-2">
              <label className="font-semibold">
                Weight (kg)
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="input mt-1"
                />
              </label>
              <label className="font-semibold">
                Fee (ZMW)
                <input
                  type="number"
                  min="0"
                  value={feeAmount}
                  onChange={(e) => setFeeAmount(e.target.value)}
                  className="input mt-1"
                />
              </label>
            </div>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contents / description (e.g. Box of spare parts)"
              className="input"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentModel("sender_pays")}
                className={`rounded-xl border px-2 py-2 font-bold ${
                  paymentModel === "sender_pays" ? "border-primary bg-primary/10 text-primary" : ""
                }`}
              >
                Sender Pays Now
              </button>
              <button
                type="button"
                onClick={() => setPaymentModel("receiver_pays")}
                className={`rounded-xl border px-2 py-2 font-bold ${
                  paymentModel === "receiver_pays" ? "border-accent bg-accent/15" : ""
                }`}
              >
                Receiver Pays (COD)
              </button>
            </div>

            {paymentModel === "sender_pays" && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentMethod("cash")}
                  className={`flex-1 rounded-xl border py-1.5 font-semibold ${
                    paymentMethod === "cash" ? "border-primary bg-primary/10" : ""
                  }`}
                >
                  Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod("mobile_money")}
                  className={`flex-1 rounded-xl border py-1.5 font-semibold ${
                    paymentMethod === "mobile_money" ? "border-primary bg-primary/10" : ""
                  }`}
                >
                  Mobile Money
                </button>
              </div>
            )}

            <button
              disabled={creating || isBackwardRoute}
              className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
            >
              {creating
                ? "Saving…"
                : editingCode
                  ? `Save Changes (${editingCode})`
                  : "Register Parcel & Print QR Label"}
            </button>
          </form>
        )
      ) : (
        <div className="space-y-3 text-xs">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value)}
              placeholder="Search code (TA-...), receiver name, or phone"
              className="input w-full pl-9"
            />
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[
              { id: "", label: "All" },
              { id: "created", label: "To Load" },
              { id: "in_transit", label: "En Route" },
              { id: "arrived", label: "Arrived" },
              { id: "ready_for_pickup", label: "Ready" },
              { id: "exception", label: "Issues" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`shrink-0 rounded-full border px-3 py-1 font-semibold ${
                  filter === f.id ? "border-primary bg-primary text-primary-foreground" : "bg-card"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {parcelsQ.isLoading && (
            <p className="rounded-xl border bg-card p-4 text-muted-foreground">Loading parcels…</p>
          )}
          {!parcelsQ.isLoading && filteredParcels.length === 0 && (
            <p className="rounded-xl border bg-card p-4 text-center text-muted-foreground">
              No parcels found in this queue.
            </p>
          )}

          {filteredParcels.map((p) => (
            <article key={p.id} className="space-y-2 rounded-xl border bg-card p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-bold text-primary">{p.tracking_code}</p>
                  <p className="font-semibold">
                    {p.origin_terminal} → {p.destination_terminal} · {p.weight_kg} kg
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    To: {p.receiver_name} ({p.receiver_phone})
                    {p.description ? ` · ${p.description}` : ""}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {p.payment_model === "sender_pays"
                      ? `Sender Paid · ${kwacha(p.fee_amount)}`
                      : `COD ${p.payment_status === "collected" ? "Collected" : "Due"} · ${kwacha(
                          p.cod_amount ?? p.fee_amount,
                        )}`}
                  </p>
                </div>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">
                  {p.status.replace(/_/g, " ")}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setInvoice(parcelRecordToInvoice(p));
                    setSubTab("book");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1.5 font-semibold text-primary"
                >
                  <Eye className="size-3.5" /> View / Print
                </button>

                {p.status === "created" && (
                  <button
                    type="button"
                    onClick={() => startEditParcel(p)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <Pencil className="size-3.5" /> Edit
                  </button>
                )}

                {(p.status === "arrived" || p.status === "in_transit" || p.status === "loaded") && (
                  <button
                    type="button"
                    disabled={busyCode === p.tracking_code}
                    onClick={() => handleConfirmArrival(p)}
                    className="rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground"
                  >
                    Confirm Arrival (Send OTP)
                  </button>
                )}

                {p.status === "ready_for_pickup" && (
                  <div className="flex w-full gap-2">
                    <input
                      value={otpInputs[p.tracking_code] ?? ""}
                      onChange={(e) =>
                        setOtpInputs((prev) => ({
                          ...prev,
                          [p.tracking_code]: e.target.value.replace(/\D/g, "").slice(0, 6),
                        }))
                      }
                      placeholder="6-digit Pickup OTP"
                      className="input flex-1 font-mono tracking-widest"
                    />
                    <button
                      type="button"
                      disabled={busyCode === p.tracking_code}
                      onClick={() => handleCompletePickup(p)}
                      className="rounded-xl bg-emerald-700 px-3 py-1.5 font-bold text-white"
                    >
                      {p.payment_model === "receiver_pays" ? "Collect COD & Release" : "Release"}
                    </button>
                  </div>
                )}

                {p.status !== "picked_up" && (
                  <button
                    type="button"
                    onClick={() => handleReportIssue(p)}
                    className="rounded-lg border border-destructive/40 px-2.5 py-1.5 font-semibold text-destructive"
                  >
                    Report Issue
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
