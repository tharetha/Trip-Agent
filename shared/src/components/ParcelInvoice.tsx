import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Package, Printer, Share2 } from "lucide-react";
import type { CreatedParcelInvoice } from "../services/parcels.service";

export function ParcelInvoice({
  invoice,
  onClose,
}: {
  invoice: CreatedParcelInvoice;
  onClose?: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const trackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/track?parcel=${encodeURIComponent(invoice.trackingCode)}`
      : `https://tripagent.zm/track?parcel=${encodeURIComponent(invoice.trackingCode)}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(trackUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 220,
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

  const handleShare = async () => {
    const text = `Trip Agent Parcel ${invoice.trackingCode}\n${invoice.originTerminal} → ${invoice.destinationTerminal}\nReceiver: ${invoice.receiverName}\nTrack: ${trackUrl}`;
    if (navigator.share) {
      await navigator.share({ title: `Parcel ${invoice.trackingCode}`, text, url: trackUrl }).catch(() => {});
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => {});
    }
  };

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-white text-foreground shadow-sm print:shadow-none">
      <div className="rounded-t-2xl bg-primary px-5 py-4 text-primary-foreground">
        <div className="flex items-center gap-2 text-xs opacity-90">
          <Package className="h-4 w-4" />
          <span>TRIP AGENT PARCEL INVOICE</span>
        </div>
        <p className="mt-1 font-mono text-2xl font-bold tracking-wider">{invoice.trackingCode}</p>
        <p className="text-xs opacity-85">
          {invoice.operatorName} · {invoice.trip.bus_name || invoice.trip.bus_type}
        </p>
      </div>

      <div className="space-y-3 px-5 py-4 text-sm">
        <div className="flex items-center justify-between border-b border-dashed border-border pb-3">
          <div>
            <p className="text-[11px] uppercase text-muted-foreground">From</p>
            <p className="font-semibold">{invoice.originTerminal}</p>
          </div>
          <span className="text-muted-foreground">→</span>
          <div className="text-right">
            <p className="text-[11px] uppercase text-muted-foreground">To</p>
            <p className="font-semibold">{invoice.destinationTerminal}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <p className="text-muted-foreground">Sender</p>
            <p className="font-medium">{invoice.senderName}</p>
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

        <div className="flex flex-col items-center rounded-xl border border-border/80 bg-muted/20 py-3">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={`QR ${invoice.trackingCode}`} className="h-40 w-40 rounded-md" />
          ) : (
            <div className="h-40 w-40 animate-pulse rounded-md bg-muted" />
          )}
          <p className="mt-2 font-mono text-xs font-semibold tracking-wider">{invoice.trackingCode}</p>
          <p className="text-[11px] text-muted-foreground">
            Affix this label to the parcel · Receiver OTP required at pickup
          </p>
        </div>

        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Label
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium"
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
    </div>
  );
}
