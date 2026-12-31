import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  ClipboardList,
  CloudDownload,
  RefreshCw,
  ScanLine,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { day, paymentLabel, time } from "../lib/bus";
import { qrToken } from "../lib/customer-trips";
import { getOfflineManifest, getOfflineOutbox } from "../lib/offline-store";
import { verifyService } from "../services/verify.service";

const resultSchema = z.object({
  result: z.enum([
    "valid",
    "boarded",
    "disembarked",
    "invalid",
    "wrong_trip",
    "cancelled",
    "unpaid",
    "already_used",
    "already_boarded",
    "already_disembarked",
    "not_yet_boarded",
    "expired",
  ]),
  passenger: z.string().optional(),
  seat: z.number().optional(),
  seat_code: z.string().optional(),
  reference: z.string().optional(),
  payment_method: z.string().optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
  depart_at: z.string().optional(),
  used_at: z.string().optional(),
  disembarked_at: z.string().optional(),
  service_mode: z.string().optional(),
  boarding_status: z.string().optional(),
  pickup_stop_sequence: z.number().optional(),
  dropoff_stop_sequence: z.number().optional(),
  overstay_warning: z.string().nullable().optional(),
  offline: z.boolean().optional(),
});

type ScanResult = z.infer<typeof resultSchema>;

const messages: Record<ScanResult["result"], string> = {
  valid: "Valid ticket — confirm passenger before boarding",
  boarded: "Boarded successfully",
  disembarked: "Disembarkation verified — seat vacated",
  invalid: "Invalid ticket",
  wrong_trip: "This ticket is for a different trip",
  cancelled: "Cancelled ticket — do not board",
  unpaid: "Payment is not confirmed — do not board",
  already_used: "Already boarded — duplicate boarding blocked",
  already_boarded: "Passenger is onboard (ready for disembarkation at drop-off)",
  already_disembarked: "Ticket completed — passenger already disembarked",
  not_yet_boarded: "Cannot disembark: passenger was never scanned in at boarding",
  expired: "Ticket has expired",
};

export function QrScannerPanel({ defaultTripId = "" }: { defaultTripId?: string }) {
  const [trip, setTrip] = useState(defaultTripId);
  const [scanMode, setScanMode] = useState<"board" | "disembark">("board");
  const [stopSeq, setStopSeq] = useState<number>(1);
  const [showManifest, setShowManifest] = useState(true);
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [identity, setIdentity] = useState(false);
  const [online, setOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [manifestSavedAt, setManifestSavedAt] = useState<string | null>(null);
  const [outboxCount, setOutboxCount] = useState(0);

  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileScanRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const controls = useRef<{ stop: () => void } | null>(null);
  const scanned = useRef(false);
  const verifying = useRef(false);
  const [cameraHint, setCameraHint] = useState("");

  const q = useQuery({
    queryKey: ["boarding-trips"],
    queryFn: () => verifyService.getAssignedTrips(),
  });

  const selectedTripObj = q.data?.find((t) => t.id === trip);
  const isEnroute = selectedTripObj?.service_mode === "enroute_segmented";
  const todayZm = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const selectedDepartDateZm = selectedTripObj
    ? new Date(selectedTripObj.depart_at).toLocaleDateString("en-CA", {
        timeZone: "Africa/Lusaka",
      })
    : "";
  const isSelectedTripToday =
    Boolean(selectedTripObj) &&
    (selectedDepartDateZm === todayZm || selectedTripObj?.fms_status === "EN_ROUTE");
  const isSelectedTripBoardingReady =
    Boolean(selectedTripObj) &&
    isSelectedTripToday &&
    (selectedTripObj?.fms_status === "AT_DEPARTURE_STATION" ||
      selectedTripObj?.fms_status === "EN_ROUTE" ||
      selectedTripObj?.live_status === "boarding" ||
      selectedTripObj?.live_status === "departed");
  const qrGateLocked = Boolean(trip && selectedTripObj && !isSelectedTripBoardingReady);

  const liveManifestQ = useQuery({
    queryKey: ["live-manifest", trip, stopSeq],
    enabled: Boolean(trip && online),
    refetchInterval: 20_000,
    queryFn: () => verifyService.getLiveManifest(trip, stopSeq),
  });

  useEffect(() => {
    if (!isEnroute && scanMode === "disembark") {
      setScanMode("board");
    }
  }, [isEnroute, scanMode]);

  useEffect(() => {
    if (selectedTripObj?.current_stop_sequence) {
      setStopSeq(selectedTripObj.current_stop_sequence);
    }
  }, [selectedTripObj?.id, selectedTripObj?.current_stop_sequence]);

  async function refreshOfflineStatus(tripId: string) {
    const [manifest, outbox] = await Promise.all([
      tripId ? getOfflineManifest(tripId) : Promise.resolve(null),
      getOfflineOutbox(),
    ]);
    setManifestSavedAt(manifest?.generatedAt ?? null);
    setOutboxCount(outbox.length);
  }

  useEffect(() => {
    if (defaultTripId && !trip) setTrip(defaultTripId);
  }, [defaultTripId, trip]);

  useEffect(() => {
    void refreshOfflineStatus(trip);
  }, [trip]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void syncNow();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function downloadManifest() {
    if (!trip) return;
    try {
      const m = await verifyService.downloadOfflineManifest(trip);
      setManifestSavedAt(m.generatedAt);
      toast.success(`Offline manifest cached (${m.entries.length} issued tickets).`);
    } catch {
      toast.error("Could not cache offline manifest.");
    }
  }

  async function syncNow() {
    try {
      const { synced, remaining } = await verifyService.syncOfflineOutbox();
      setOutboxCount(remaining);
      if (synced > 0) {
        toast.success(`Synced ${synced} offline scan(s).`);
        if (trip) {
          void downloadManifest();
          void liveManifestQ.refetch();
        }
      }
    } catch {
      // Remain queued until connectivity stabilizes
    }
  }

  async function verify(
    value: string,
    board = false,
    explicitAction?: "inspect" | "board" | "disembark",
  ) {
    if (verifying.current) return;
    setError("");
    const token = qrToken(value);
    if (!token) {
      setResult({ result: "invalid" });
      return;
    }
    if (!trip) return;
    verifying.current = true;
    setBusy(true);
    setScanning(false);
    controls.current?.stop();
    try {
      const action = explicitAction ?? (board ? scanMode : "inspect");
      const data = await verifyService.verifyTicket({
        token,
        tripId: trip,
        board: action === "board",
        action,
        stopSequence: stopSeq,
      });
      const parsed = resultSchema.parse(data);
      setResult(parsed);
      setIdentity(false);
      await refreshOfflineStatus(trip);
      if (online && (parsed.result === "boarded" || parsed.result === "disembarked")) {
        void liveManifestQ.refetch();
      }
    } catch {
      setError(
        "Verification could not be completed. Cache the offline manifest while online or check your connection and staff access.",
      );
      setResult(null);
    } finally {
      verifying.current = false;
      setBusy(false);
    }
  }

  async function handleAdvanceStop(event: "arrive" | "depart") {
    if (!trip) return;
    try {
      const res = await verifyService.advanceTripStop(trip, stopSeq, event);
      toast.success(
        event === "arrive"
          ? `Marked arrived at Stop #${stopSeq}`
          : `Marked departed from Stop #${stopSeq}${
              res.overstayFlagged ? ` (${res.overstayFlagged} overstay alert flagged)` : ""
            }`,
      );
      await Promise.all([q.refetch(), liveManifestQ.refetch()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update stop status");
    }
  }

  function stopCamera() {
    controls.current?.stop();
    controls.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (video.current) {
      video.current.srcObject = null;
    }
  }

  async function scanFromImageFile(file: File | undefined) {
    if (!file || !trip) return;
    setError("");
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await img.decode();
      try {
        const winAny = window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
          };
        };
        if (winAny.BarcodeDetector) {
          const detected = await new winAny.BarcodeDetector({ formats: ["qr_code"] }).detect(img);
          if (detected[0]?.rawValue) {
            URL.revokeObjectURL(url);
            setRaw(detected[0].rawValue);
            void verify(detected[0].rawValue);
            return;
          }
        }
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const res = await new BrowserQRCodeReader().decodeFromImageUrl(url);
        URL.revokeObjectURL(url);
        const text = res.getText();
        setRaw(text);
        void verify(text);
      } catch {
        URL.revokeObjectURL(url);
        setError("No valid QR code found in that photo. Move closer and retake with good lighting.");
      }
    } catch {
      setError("Could not read selected image file.");
    }
  }

  useEffect(() => {
    if (!scanning) {
      stopCamera();
      return;
    }
    let cancelled = false;
    let rafId = 0;
    scanned.current = false;
    setCameraHint("");

    async function startCamera() {
      if (typeof window === "undefined") return;
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          window.isSecureContext
            ? "This browser does not expose camera access. Use 'Take / Upload QR Photo' below."
            : "Live camera preview requires HTTPS on mobile browsers (HTTP blocks camera streams). Use 'Take / Upload QR Photo' below — it opens your phone camera directly!",
        );
        setScanning(false);
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (err) {
          if (!cancelled) {
            setError(
              err instanceof Error && err.name === "NotAllowedError"
                ? "Camera permission denied. Allow camera access in browser settings or use 'Take / Upload QR Photo'."
                : "Camera could not start. Use 'Take / Upload QR Photo' below to scan with your phone camera.",
            );
            setScanning(false);
          }
          return;
        }
      }

      if (cancelled || !video.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const vid = video.current;
      vid.srcObject = stream;
      vid.setAttribute("playsinline", "true");
      vid.muted = true;
      await vid.play().catch(() => {});

      const onDecoded = (text: string) => {
        if (scanned.current || cancelled) return;
        scanned.current = true;
        stopCamera();
        setScanning(false);
        setRaw(text);
        void verify(text);
      };

      // Fast path: native BarcodeDetector (supported on Chrome/Android/Edge)
      const winAny = window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
        };
      };
      if (winAny.BarcodeDetector) {
        const detector = new winAny.BarcodeDetector({ formats: ["qr_code"] });
        setCameraHint("Point camera at the passenger QR code (native detector active)");
        const tick = async () => {
          if (cancelled || scanned.current || !vid.videoWidth) {
            if (!cancelled && !scanned.current) rafId = requestAnimationFrame(tick);
            return;
          }
          try {
            const codes = await detector.detect(vid);
            if (codes[0]?.rawValue) {
              onDecoded(codes[0].rawValue);
              return;
            }
          } catch {
            // Fall through to next frame
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return;
      }

      // Universal fallback: ZXing decode loop directly from active video stream
      try {
        setCameraHint("Point camera at the passenger QR code");
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const reader = new BrowserQRCodeReader();
        const ctrl = await reader.decodeFromVideoElement(vid, (r) => {
          if (r) onDecoded(r.getText());
        });
        if (cancelled) ctrl.stop();
        else controls.current = ctrl;
      } catch {
        if (!cancelled) {
          setError("Live scanner failed. Use 'Take / Upload QR Photo' below instead.");
          setScanning(false);
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [scanning, trip]);

  const positive =
    result?.result === "valid" ||
    result?.result === "boarded" ||
    result?.result === "disembarked" ||
    result?.result === "already_boarded";

  const liveStops = liveManifestQ.data?.stops ?? [];
  const manifestPassengers = liveManifestQ.data?.passengers ?? [];
  const dueToBoard = manifestPassengers.filter((p) => p.manifest_bucket === "due_to_board");
  const dueToDisembark = manifestPassengers.filter((p) => p.manifest_bucket === "due_to_disembark");
  const onboard = manifestPassengers.filter((p) => p.manifest_bucket === "onboard");
  const overstays = manifestPassengers.filter((p) => p.manifest_bucket === "overstay");

  if (q.isLoading) return <p className="mt-6">Loading assigned trips…</p>;
  if (q.isError)
    return <p className="mt-6 text-destructive">Staff access could not be loaded. Please retry.</p>;
  if (!q.data?.length) {
    return (
      <div className="mt-6 rounded-xl bg-secondary p-6">
        <h2 className="text-xl font-semibold">Staff access required</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Only authorized conductors, dispatchers, owners, or drivers (when no conductor is
          assigned) can verify tickets for this trip.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          {online ? (
            <>
              <Wifi className="size-4 text-emerald-600" /> Online
            </>
          ) : (
            <>
              <WifiOff className="size-4 text-amber-600" /> Offline mode active
            </>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {manifestSavedAt && (
            <span className="text-muted-foreground">
              Offline manifest cached {time(manifestSavedAt)}
            </span>
          )}
          {outboxCount > 0 && (
            <button
              type="button"
              onClick={syncNow}
              className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 font-semibold text-accent-foreground"
            >
              <RefreshCw className="size-3" /> Sync {outboxCount} offline scan(s)
            </button>
          )}
        </div>
      </div>

      <label className="block text-sm font-semibold">
        Scheduled trip
        <select
          aria-label="Scheduled trip"
          disabled={busy}
          value={trip}
          onChange={(e) => {
            setScanning(false);
            setTrip(e.target.value);
            setResult(null);
            setIdentity(false);
            setRaw("");
          }}
          className="input mt-2"
        >
          <option value="">Choose your departure</option>
          {q.data.map((t) => (
            <option key={t.id} value={t.id}>
              {t.origin} → {t.destination} · {day(t.depart_at)} {time(t.depart_at)}{" "}
              {t.service_mode === "enroute_segmented" ? "(Enroute)" : "(Express)"}
            </option>
          ))}
        </select>
      </label>

      {trip && isEnroute && (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase text-accent">Enroute Dual-Stage QR Verification</p>
              <p className="text-xs text-muted-foreground">
                Conductors must scan passenger QR codes at <strong>boarding</strong> AND at{" "}
                <strong>disembarkation</strong>.
              </p>
            </div>
            <div className="flex rounded-full bg-muted p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setScanMode("board");
                  setResult(null);
                }}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 ${
                  scanMode === "board"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                <ArrowUpRight className="size-3.5" /> Board Scan
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanMode("disembark");
                  setResult(null);
                }}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 ${
                  scanMode === "disembark"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground"
                }`}
              >
                <ArrowDownRight className="size-3.5" /> Disembark Scan
              </button>
            </div>
          </div>

          {liveStops.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <label className="text-xs font-semibold">
                Current stop (filter manifest):
                <select
                  value={stopSeq}
                  onChange={(e) => setStopSeq(Number(e.target.value))}
                  className="ml-2 rounded-lg border bg-background px-2.5 py-1 text-xs"
                >
                  {liveStops.map((s) => (
                    <option key={s.id} value={s.stop_sequence}>
                      #{s.stop_sequence} {s.name} ({s.stop_status})
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-[11px] text-muted-foreground">
                Stop arrival, boarding &amp; departure statuses are updated by the Dispatcher.
              </span>
            </div>
          )}
        </div>
      )}

      {qrGateLocked && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-3.5 text-xs text-amber-950">
          <p className="font-bold">QR Boarding Locked for This Trip</p>
          <p className="mt-1">
            QR scanning only opens on the <strong>trip day</strong> once the trip is flagged{" "}
            <strong>At Departure Station</strong> (current status:{" "}
            <strong>{selectedTripObj?.fms_status || selectedTripObj?.live_status}</strong>). You can
            still cache the offline manifest ahead of time below.
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!trip || busy || qrGateLocked}
          onClick={() => {
            setScanning(!scanning);
            setResult(null);
            setError("");
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          {scanning ? <X className="size-4" /> : <Camera className="size-4" />}
          {scanning
            ? "Stop camera"
            : isEnroute && scanMode === "disembark"
              ? "Scan QR (Disembark)"
              : "Scan QR"}
        </button>

        <button
          type="button"
          disabled={!trip || busy || qrGateLocked}
          onClick={() => fileScanRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2.5 text-sm font-semibold text-primary disabled:opacity-50"
        >
          <Camera className="size-4" />
          Take / Upload QR Photo
        </button>
        <input
          ref={fileScanRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            void scanFromImageFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />

        <button
          type="button"
          disabled={!trip || busy || !online}
          onClick={downloadManifest}
          className="inline-flex items-center gap-2 rounded-xl border bg-background px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          <CloudDownload className="size-4" />
          Cache offline manifest
        </button>
      </div>

      {scanning && (
        <div className="relative overflow-hidden rounded-xl border bg-black">
          <video
            ref={video}
            autoPlay
            playsInline
            muted
            aria-label="Ticket scanner camera"
            className="aspect-square w-full object-cover"
          />
          <canvas ref={canvas} className="hidden" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-52 w-52 rounded-2xl border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
          {cameraHint && (
            <p className="absolute bottom-2 left-2 right-2 rounded-lg bg-black/70 px-3 py-1.5 text-center text-xs font-medium text-white">
              {cameraHint}
            </p>
          )}
        </div>
      )}

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void verify(raw);
        }}
      >
        <label className="block text-sm font-semibold">
          QR token
          <textarea
            aria-label="QR token"
            disabled={busy || scanning || qrGateLocked}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setResult(null);
              setIdentity(false);
            }}
            className="input mt-2 min-h-24 break-all font-mono text-xs"
            maxLength={300}
            required
            placeholder="Paste encrypted Trip Agent QR payload…"
          />
        </label>
        <button
          disabled={!trip || busy || scanning || !raw || qrGateLocked}
          type="submit"
          className="inline-flex items-center gap-2 rounded-xl border bg-background px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          <ScanLine className="size-4" />
          {busy ? "Checking…" : "Check ticket"}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {result && (
        <section
          role="status"
          className={`rounded-lg border-l-4 p-5 ${
            positive ? "border-primary bg-secondary" : "border-destructive bg-destructive/10"
          }`}
        >
          <div className="flex items-start gap-3">
            {positive ? (
              <CheckCircle2 className="size-6 shrink-0 text-primary" />
            ) : (
              <AlertCircle className="size-6 shrink-0 text-destructive" />
            )}
            <div>
              <h2 className="text-xl font-semibold">{messages[result.result]}</h2>
              {result.offline && (
                <p className="mt-1 text-xs font-semibold text-amber-700">
                  Verified offline via signed local manifest (pending sync)
                </p>
              )}
              {result.overstay_warning && (
                <p className="mt-1 flex items-center gap-1 text-xs font-bold text-amber-700">
                  <AlertTriangle className="size-4" />
                  Overstay warning: Verify prior passenger ({result.overstay_warning}) vacated this seat.
                </p>
              )}
            </div>
          </div>

          {result.passenger && (
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Passenger</dt>
                <dd className="font-bold">{result.passenger}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Seat</dt>
                <dd className="font-bold">
                  {result.seat_code ? `${result.seat_code} (#${result.seat})` : result.seat}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Reference</dt>
                <dd>{result.reference}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Segment</dt>
                <dd>
                  {result.origin && result.destination
                    ? `${result.origin} → ${result.destination}`
                    : result.destination}
                </dd>
              </div>
              {result.payment_method && (
                <div>
                  <dt className="text-muted-foreground">Payment method</dt>
                  <dd>{paymentLabel(result.payment_method)}</dd>
                </div>
              )}
            </dl>
          )}

          {result.result === "valid" && (
            <>
              <label className="mt-5 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={identity}
                  onChange={(e) => setIdentity(e.target.checked)}
                />{" "}
                Passenger and selected trip match
              </label>
              <button
                type="button"
                disabled={!identity || busy}
                onClick={() => verify(raw, true, "board")}
                className="mt-4 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                Confirm boarding
              </button>
            </>
          )}

          {result.result === "already_boarded" && isEnroute && (
            <button
              type="button"
              disabled={busy}
              onClick={() => verify(raw, false, "disembark")}
              className="mt-4 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              Confirm disembarkation (Scan off)
            </button>
          )}

          {result.used_at && (
            <p className="mt-3 text-sm">
              Boarded {day(result.used_at)} at {time(result.used_at)}
            </p>
          )}
          {result.disembarked_at && (
            <p className="mt-1 text-sm">
              Disembarked {day(result.disembarked_at)} at {time(result.disembarked_at)}
            </p>
          )}
        </section>
      )}

      {trip && online && manifestPassengers.length > 0 && (
        <section className="rounded-xl border bg-card p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold">
              <ClipboardList className="size-4 text-primary" />
              Stop #{stopSeq} Passenger Manifest ({manifestPassengers.length})
            </h3>
            <button
              type="button"
              onClick={() => setShowManifest(!showManifest)}
              className="font-semibold text-primary underline"
            >
              {showManifest ? "Hide" : "Show"}
            </button>
          </div>
          {showManifest && (
            <div className="mt-3 space-y-3">
              {overstays.length > 0 && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5">
                  <p className="font-bold text-destructive">Overstay / Unverified Disembark ({overstays.length})</p>
                  {overstays.map((p) => (
                    <p key={p.ticket_id} className="mt-1">
                      Seat <strong>{p.seat_code}</strong> · {p.passenger_name} (Booked to #{p.dropoff_stop_sequence} {p.dropoff_stop_name})
                    </p>
                  ))}
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg bg-secondary p-2.5">
                  <p className="font-bold">Due to board ({dueToBoard.length})</p>
                  {dueToBoard.slice(0, 6).map((p) => (
                    <p key={p.ticket_id} className="mt-1 truncate">
                      {p.seat_code} · {p.passenger_name} → {p.dropoff_stop_name}
                    </p>
                  ))}
                </div>
                <div className="rounded-lg bg-secondary p-2.5">
                  <p className="font-bold">Due to disembark ({dueToDisembark.length})</p>
                  {dueToDisembark.slice(0, 6).map((p) => (
                    <p key={p.ticket_id} className="mt-1 truncate">
                      {p.seat_code} · {p.passenger_name} (from {p.pickup_stop_name})
                    </p>
                  ))}
                </div>
                <div className="rounded-lg bg-secondary p-2.5">
                  <p className="font-bold">Onboard in transit ({onboard.length})</p>
                  {onboard.slice(0, 6).map((p) => (
                    <p key={p.ticket_id} className="mt-1 truncate">
                      {p.seat_code} · {p.passenger_name} → {p.dropoff_stop_name}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
