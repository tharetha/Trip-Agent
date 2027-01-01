import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Clock, Download, Package, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { duration, time } from "../lib/bus";
import {
  buildParcelWaybillPdf,
  getPublicParcelTrackUrl,
  openPdfForPrint,
} from "../lib/pdf-documents";
import type { CreatedParcelInvoice } from "../services/parcels.service";
import { ShareSheetModal } from "./ShareSheet";

export function ParcelInvoice({
  invoice,
  onClose,
}: {
  invoice: CreatedParcelInvoice;
  onClose?: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [canNativeShareFile, setCanNativeShareFile] = useState(false);

  // ALWAYS point tracking QR/URL to the dedicated public web tracking page (/track-parcel)
  const trackUrl = getPublicParcelTrackUrl(invoice.trackingCode);
  const fileName = `Trip-Agent-Parcel-${invoice.trackingCode}.pdf`;

  const travelDuration =
    invoice.trip.depart_at && invoice.trip.eta_at
      ? duration(invoice.trip.depart_at, invoice.trip.eta_at)
      : null;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(trackUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 280,
      color: { dark: "#0f2e20", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [trackUrl]);

  useEffect(() => {
    try {
      const testFile = new File(["test"], "t.pdf", { type: "application/pdf" });
      setCanNativeShareFile(Boolean(navigator?.canShare?.({ files: [testFile] })));
    } catch {
      setCanNativeShareFile(false);
    }
  }, []);

  async function downloadPdf() {
    if (!qrDataUrl) {
      toast.info("Preparing QR label, try again in a second.");
      return;
    }
    setBusy(true);
    try {
      const pdf = await buildParcelWaybillPdf(invoice, qrDataUrl, trackUrl);
      pdf.save(fileName);
      toast.success("Parcel waybill PDF downloaded.");
    } catch {
      toast.error("Could not download waybill PDF.");
    } finally {
      setBusy(false);
    }
  }

  async function printLabel() {
    if (!qrDataUrl) {
      toast.info("Preparing QR label, try again in a second.");
      return;
    }
    setBusy(true);
    try {
      const pdf = await buildParcelWaybillPdf(invoice, qrDataUrl, trackUrl);
      openPdfForPrint(pdf, fileName);
    } catch {
      toast.error("Could not open printable parcel PDF.");
    } finally {
      setBusy(false);
    }
  }

  async function sharePdfFile() {
    if (!qrDataUrl) return;
    setBusy(true);
    try {
      const pdf = await buildParcelWaybillPdf(invoice, qrDataUrl, trackUrl);
      const blob = pdf.output("blob");
      const file = new File([blob], fileName, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Trip Agent Parcel ${invoice.trackingCode}`,
          text: shareText,
          files: [file],
        });
        setShowShare(false);
        return;
      }
      pdf.save(fileName);
      toast.success("Parcel waybill PDF downloaded for sharing.");
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        toast.error("Could not share PDF directly. Use WhatsApp, Email, or Download PDF.");
      }
    } finally {
      setBusy(false);
    }
  }

  const contents = invoice.description?.trim() ? `\nContents: ${invoice.description.trim()}` : "";
  const dur = travelDuration ? `\nEst. travel time: ${travelDuration}` : "";
  const shareText = `Trip Agent. Parcel ${invoice.trackingCode}\n${invoice.originTerminal} → ${invoice.destinationTerminal}${contents}${dur}\nReceiver: ${invoice.receiverName}\nTrack parcel: ${trackUrl}`;

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-white text-foreground shadow-sm">
      <div className="rounded-t-2xl bg-primary px-5 py-4 text-primary-foreground">
        <div className="flex items-center justify-between gap-2">
          <p className="font-display text-sm font-semibold">
            Trip Agent<span className="text-accent">.</span>
            <span className="ml-1.5 font-sans text-[10px] font-bold uppercase tracking-wider opacity-85">
              Parcel Invoice
            </span>
          </p>
          <Package className="h-4 w-4 opacity-90" />
        </div>
        <p className="mt-1 font-mono text-2xl font-bold tracking-wider">{invoice.trackingCode}</p>
        <p className="text-xs opacity-85">
          {invoice.operatorName} · {invoice.trip.bus_name || invoice.trip.bus_type}
        </p>
      </div>

      <div className="space-y-3 px-5 py-4 text-sm">
        <div className="flex items-center justify-between gap-2 border-b border-dashed border-border pb-3">
          <div>
            <p className="text-[11px] uppercase text-muted-foreground">From</p>
            <p className="font-semibold">{invoice.originTerminal}</p>
            {invoice.trip.depart_at && (
              <p className="text-[11px] text-muted-foreground">{time(invoice.trip.depart_at)}</p>
            )}
          </div>
          <div className="text-center">
            {travelDuration && (
              <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-foreground">
                <Clock className="h-3 w-3" /> {travelDuration}
              </span>
            )}
            <p className="text-xs text-muted-foreground">→</p>
          </div>
          <div className="text-right">
            <p className="text-[11px] uppercase text-muted-foreground">To</p>
            <p className="font-semibold">{invoice.destinationTerminal}</p>
            {invoice.trip.eta_at && (
              <p className="text-[11px] text-muted-foreground">ETA {time(invoice.trip.eta_at)}</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <p className="text-muted-foreground">Sender</p>
            <p className="font-medium">{invoice.senderName}</p>
            {invoice.senderPhone && (
              <p className="text-muted-foreground">{invoice.senderPhone}</p>
            )}
          </div>
          <div>
            <p className="text-muted-foreground">Receiver</p>
            <p className="font-medium">{invoice.receiverName}</p>
            <p className="text-muted-foreground">{invoice.receiverPhone}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Weight</p>
            <p className="font-medium">{invoice.weightKg} kg</p>
          </div>
          <div>
            <p className="text-muted-foreground">Payment</p>
            <p className="font-semibold">
              {invoice.paymentModel === "sender_pays"
                ? `Paid by sender · K ${invoice.feeAmount}`
                : `COD · K ${invoice.codAmount ?? invoice.feeAmount}`}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-border/80 bg-muted/20 px-3 py-2 text-xs">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Contents / Description
          </p>
          <p className="mt-0.5 font-medium text-foreground">
            {invoice.description?.trim() || "General parcel / cargo"}
          </p>
          {invoice.dimensions && (
            <p className="text-[11px] text-muted-foreground">Dimensions: {invoice.dimensions}</p>
          )}
        </div>

        <div className="flex flex-col items-center rounded-xl border border-border/80 bg-muted/20 py-3">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={`QR ${invoice.trackingCode}`} className="h-40 w-40 rounded-md" />
          ) : (
            <div className="h-40 w-40 animate-pulse rounded-md bg-muted" />
          )}
          <p className="mt-2 font-mono text-xs font-semibold tracking-wider">{invoice.trackingCode}</p>
          <p className="px-3 text-center text-[11px] text-muted-foreground">
            Affix this label to the parcel · Receiver OTP required at pickup
          </p>
          <p className="mt-1 break-all px-3 text-center text-[10px] text-primary underline">
            {trackUrl}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!qrDataUrl || busy}
            onClick={() => void printLabel()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            Print PDF
          </button>
          <button
            type="button"
            disabled={!qrDataUrl || busy}
            onClick={() => void downloadPdf()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            PDF
          </button>
          <button
            type="button"
            disabled={!qrDataUrl || busy}
            onClick={() => setShowShare(true)}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border px-3 py-2 text-xs font-medium"
            >
              Done
            </button>
          )}
        </div>
      </div>

      {showShare && (
        <ShareSheetModal
          title={`Parcel Waybill ${invoice.trackingCode}`}
          shareText={shareText}
          fileName={fileName}
          canNativeShareFile={canNativeShareFile}
          busy={busy}
          onSharePdfFile={sharePdfFile}
          onDownloadPdf={downloadPdf}
          onClose={() => setShowShare(false)}
        />
      )}
    </div>
  );
}
