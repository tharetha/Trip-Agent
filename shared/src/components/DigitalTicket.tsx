import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, Printer, Share2, TicketCheck } from "lucide-react";
import { toast } from "sonner";
import { day, kwacha, liveLabel, paymentLabel, time } from "../lib/bus";
import { buildBoardingPassPdf, openPdfForPrint } from "../lib/pdf-documents";
import { ShareSheetModal } from "./ShareSheet";
import { VerifiedBadge } from "./VerifiedBadge";

export interface PrintableTicket {
  reference: string;
  passenger: string;
  seat: number;
  seatCode?: string | null;
  operator: string;
  operatorLogoUrl?: string | null;
  operatorApproved?: boolean;
  busType?: string | null;
  busName?: string | null;
  origin: string;
  destination: string;
  depart: string;
  eta?: string | null;
  pickup: string;
  pickupTime?: string | null;
  dropoff: string;
  dropoffTime?: string | null;
  serviceMode?: string | null;
  total?: number | null;
  paymentMethod?: string | null;
  liveStatus?: string | null;
  delayMinutes?: number | null;
  operatorPhone?: string | null;
  token: string;
  usedAt: string | null;
  boardingStatus?: string | null;
  disembarkedAt?: string | null;
}

function formatDuration(departIso: string, etaIso?: string | null): string {
  if (!etaIso) return "";
  const diffMin = Math.round((Date.parse(etaIso) - Date.parse(departIso)) / 60_000);
  if (!Number.isFinite(diffMin) || diffMin <= 0) return "";
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h 00m`;
  return `${h}h ${m}m`;
}

export function DigitalTicket({ ticket }: { ticket: PrintableTicket }) {
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [canNativeShareFile, setCanNativeShareFile] = useState(false);

  const seatDisplay = ticket.seatCode ? `${ticket.seatCode} (#${ticket.seat})` : String(ticket.seat);
  const isSegmentJourney =
    ticket.serviceMode === "enroute_segmented" ||
    (Boolean(ticket.pickup) &&
      ticket.pickup !== "Main station" &&
      ticket.pickup.toLowerCase() !== ticket.origin.toLowerCase()) ||
    (Boolean(ticket.dropoff) &&
      ticket.dropoff !== "Main station" &&
      ticket.dropoff.toLowerCase() !== ticket.destination.toLowerCase());
  const displayOrigin = isSegmentJourney && ticket.pickup ? ticket.pickup : ticket.origin;
  const displayDest = isSegmentJourney && ticket.dropoff ? ticket.dropoff : ticket.destination;
  const displayDepart = isSegmentJourney && ticket.pickupTime ? ticket.pickupTime : ticket.depart;
  const displayEta = isSegmentJourney && ticket.dropoffTime ? ticket.dropoffTime : ticket.eta;
  const durationLabel = formatDuration(displayDepart, displayEta);
  const fileName = `Trip-Agent-${ticket.reference}-seat-${ticket.seatCode ?? ticket.seat}.pdf`;

  useEffect(() => {
    let active = true;
    // Encodes the server-sealed AES-256-GCM + Ed25519 opaque payload directly (gibberish to third-party scanners)
    QRCode.toDataURL(ticket.token, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => toast.error("QR image could not be generated."));
    return () => {
      active = false;
    };
  }, [ticket.token]);

  useEffect(() => {
    try {
      const testFile = new File(["test"], "t.pdf", { type: "application/pdf" });
      setCanNativeShareFile(Boolean(navigator?.canShare?.({ files: [testFile] })));
    } catch {
      setCanNativeShareFile(false);
    }
  }, []);

  async function downloadPdf() {
    if (!qr) {
      toast.info("Preparing QR code, please wait a moment.");
      return;
    }
    setBusy(true);
    try {
      const pdf = await buildBoardingPassPdf(ticket, qr);
      pdf.save(fileName);
      toast.success("Boarding pass PDF downloaded.");
    } catch {
      toast.error("Ticket download failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function printTicket() {
    if (!qr) {
      toast.info("Preparing QR code, please wait a moment.");
      return;
    }
    setBusy(true);
    try {
      const pdf = await buildBoardingPassPdf(ticket, qr);
      openPdfForPrint(pdf, fileName);
    } catch {
      toast.error("Could not generate printable PDF ticket.");
    } finally {
      setBusy(false);
    }
  }

  async function sharePdfFile() {
    if (!qr) return;
    setBusy(true);
    try {
      const pdf = await buildBoardingPassPdf(ticket, qr);
      const blob = pdf.output("blob");
      const file = new File([blob], fileName, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Trip Agent Boarding Pass ${ticket.reference}`,
          text: shareText,
          files: [file],
        });
        setShowShare(false);
        return;
      }
      pdf.save(fileName);
      toast.success("PDF downloaded for sharing.");
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        toast.error("Could not share PDF directly. Use WhatsApp, Email, or Download PDF.");
      }
    } finally {
      setBusy(false);
    }
  }

  const shareText = [
    `Trip Agent. Electronic Boarding Pass`,
    `Ticket Code: ${ticket.reference}`,
    `Passenger: ${ticket.passenger}`,
    `Seat: ${seatDisplay}`,
    `Route: ${displayOrigin} → ${displayDest}`,
    `Depart: ${day(displayDepart)} ${time(displayDepart)}${displayEta ? ` → ${time(displayEta)} (${durationLabel})` : ""}`,
    `Operator: ${ticket.operator}${ticket.operatorPhone ? ` (${ticket.operatorPhone})` : ""}`,
    ...(ticket.total != null ? [`Fare: ${kwacha(ticket.total)}`] : []),
    `Please bring the attached Trip Agent PDF boarding pass to scan at boarding.`,
  ].join("\n");

  const busMeta = [ticket.busType, ticket.busName].filter(Boolean).join(" · ");

  return (
    <article className="overflow-hidden rounded-2xl border bg-card shadow-lg print:shadow-none">
      {/* Airline-style Trip Agent Header */}
      <div className="bg-primary p-5 text-primary-foreground">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-sm font-semibold">
              Trip Agent<span className="text-accent">.</span>
              <span className="ml-2 font-sans text-[10px] font-bold uppercase tracking-wider opacity-80">
                Electronic Boarding Pass
              </span>
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tracking-widest sm:text-3xl">
              {ticket.reference}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs opacity-95">
              {ticket.operatorLogoUrl && (
                <img
                  src={ticket.operatorLogoUrl}
                  alt={`${ticket.operator} logo`}
                  className="size-5 rounded bg-white object-contain p-0.5"
                />
              )}
              <span className="font-semibold">{ticket.operator}</span>
              {ticket.operatorApproved && <VerifiedBadge size="xs" />}
              {busMeta && <span className="opacity-85">· {busMeta}</span>}
            </div>
          </div>
          <TicketCheck className="size-7 shrink-0 opacity-90" />
        </div>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {ticket.liveStatus && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-bold sm:text-sm ${
              ticket.liveStatus === "delayed" ? "bg-destructive/10 text-destructive" : "bg-secondary"
            }`}
          >
            Live status: {liveLabel(ticket.liveStatus)}
            {(ticket.delayMinutes ?? 0) > 0 ? ` · ${ticket.delayMinutes} min late` : ""}
          </div>
        )}

        {/* Departure — dotted timeline with duration — Arrival */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 shrink-0">
            <p className="text-2xl font-bold leading-none">{time(displayDepart)}</p>
            <p className="mt-1 text-sm font-medium">{displayOrigin}</p>
            <p className="text-xs text-muted-foreground">{day(displayDepart)}</p>
          </div>

          <div className="flex flex-1 flex-col items-center px-1">
            {durationLabel && (
              <span className="mb-1 whitespace-nowrap rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-bold text-foreground">
                {durationLabel}
              </span>
            )}
            <div className="flex w-full items-center">
              <span className="size-2 shrink-0 rounded-full bg-primary" />
              <div className="mx-1 flex-1 border-t-2 border-dotted border-muted-foreground/60" />
              <span className="size-2 shrink-0 rounded-full border-2 border-primary bg-background" />
            </div>
          </div>

          <div className="min-w-0 shrink-0 text-right">
            <p className="text-2xl font-bold leading-none">
              {displayEta ? time(displayEta) : "—"}
            </p>
            <p className="mt-1 text-sm font-medium">{displayDest}</p>
            <p className="text-xs text-muted-foreground">ETA</p>
          </div>
        </div>

        {isSegmentJourney && (
          <p className="rounded-lg bg-secondary/70 px-3 py-1.5 text-[11px] text-muted-foreground">
            <strong className="text-foreground">Segmented bus</strong> · Full route:{" "}
            {ticket.origin} → {ticket.destination} ({time(ticket.depart)}
            {ticket.eta ? ` – ${time(ticket.eta)}` : ""})
          </p>
        )}

        {/* Details grid */}
        <dl className="grid grid-cols-2 gap-3 border-t pt-4 text-sm">
          <div>
            <dt className="text-[11px] uppercase text-muted-foreground">Passenger</dt>
            <dd className="font-semibold">{ticket.passenger}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase text-muted-foreground">Seat</dt>
            <dd className="font-semibold">{seatDisplay}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase text-muted-foreground">Pick-up</dt>
            <dd className="font-semibold">
              {ticket.pickup}
              {ticket.pickupTime ? ` · ${time(ticket.pickupTime)}` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase text-muted-foreground">Drop-off</dt>
            <dd className="font-semibold">{ticket.dropoff}</dd>
          </div>
          {ticket.total != null && (
            <div>
              <dt className="text-[11px] uppercase text-muted-foreground">Fare (this seat)</dt>
              <dd className="font-semibold">{kwacha(ticket.total)}</dd>
            </div>
          )}
          <div>
            <dt className="text-[11px] uppercase text-muted-foreground">Payment</dt>
            <dd className="font-semibold text-emerald-700">
              {ticket.paymentMethod ? paymentLabel(ticket.paymentMethod) : "Confirmed"} · Paid ✓
            </dd>
          </div>
        </dl>

        {/* Scannable QR directly beneath details */}
        <div className="flex flex-col items-center gap-2.5 border-t border-dashed pt-5">
          {qr ? (
            <img
              src={qr}
              width={200}
              height={200}
              alt={`Boarding QR for seat ${seatDisplay}`}
              className="rounded-xl border bg-white p-2 shadow-sm"
            />
          ) : (
            <p className="text-xs text-muted-foreground">Preparing QR…</p>
          )}
          <p className="text-center text-sm font-semibold">
            {ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
              ? "Disembarked · Journey completed"
              : ticket.usedAt
                ? "Boarded · Keep QR ready for disembarkation scan"
                : "Payment confirmed · Ready to board"}
          </p>
          <p className="text-center text-xs text-muted-foreground">
            Present this QR when boarding (and disembarking on enroute trips).
            {ticket.operatorPhone ? ` Questions? Call ${ticket.operator} on ${ticket.operatorPhone}.` : ""}
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-2 pt-1 print:hidden">
          <button
            type="button"
            onClick={() => setShowShare(true)}
            disabled={!qr || busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            <Share2 className="size-3.5" />
            Share Ticket
          </button>
          <button
            type="button"
            onClick={() => void downloadPdf()}
            disabled={!qr || busy}
            className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-semibold hover:bg-accent/10 disabled:opacity-50"
          >
            <Download className="size-3.5" />
            {busy ? "Preparing…" : "Download PDF"}
          </button>
          <button
            type="button"
            onClick={() => void printTicket()}
            disabled={!qr || busy}
            className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-semibold hover:bg-accent/10 disabled:opacity-50"
          >
            <Printer className="size-3.5" />
            Print PDF
          </button>
        </div>
      </div>

      {showShare && (
        <ShareSheetModal
          title={`Boarding Pass ${ticket.reference}`}
          shareText={shareText}
          fileName={fileName}
          canNativeShareFile={canNativeShareFile}
          busy={busy}
          onSharePdfFile={sharePdfFile}
          onDownloadPdf={downloadPdf}
          onClose={() => setShowShare(false)}
        />
      )}
    </article>
  );
}
