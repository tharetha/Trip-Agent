import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Clock, Package, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { day, duration, time } from "../lib/bus";
import type { CreatedParcelInvoice } from "../services/parcels.service";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPrintHtml(invoice: CreatedParcelInvoice, qrDataUrl: string, trackUrl: string): string {
  const departStr = invoice.trip.depart_at
    ? `${day(invoice.trip.depart_at)} · ${time(invoice.trip.depart_at)}`
    : "Scheduled";
  const etaStr = invoice.trip.eta_at
    ? `${day(invoice.trip.eta_at)} · ${time(invoice.trip.eta_at)}`
    : "TBA";
  const travelTime =
    invoice.trip.depart_at && invoice.trip.eta_at
      ? duration(invoice.trip.depart_at, invoice.trip.eta_at)
      : "—";
  const isPaid = invoice.paymentModel === "sender_pays";
  const amount = isPaid ? invoice.feeAmount : (invoice.codAmount ?? invoice.feeAmount);
  const paymentBadge = isPaid
    ? `PREPAID BY SENDER · K ${Number(amount).toLocaleString("en-ZM")}`
    : `COLLECT ON DELIVERY (COD) · K ${Number(amount).toLocaleString("en-ZM")}`;
  const contents = invoice.description?.trim() || "General cargo / parcel";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Waybill ${escapeHtml(invoice.trackingCode)}</title>
  <style>
    @page { size: A5 portrait; margin: 8mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f2419;
      background: #ffffff;
    }
    .sheet {
      width: 100%;
      border: 2px solid #0f3d28;
      border-radius: 10px;
      overflow: hidden;
    }
    .hdr {
      background: #0f3d28;
      color: #ffffff;
      padding: 14px 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand { font-size: 11px; letter-spacing: 1.4px; text-transform: uppercase; opacity: 0.9; font-weight: 700; }
    .code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 24px; font-weight: 800; letter-spacing: 1.5px; margin-top: 3px; }
    .op { font-size: 11px; opacity: 0.9; text-align: right; }
    .route {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 18px;
      border-bottom: 1.5px dashed #cbd5e1;
      background: #f4f9f6;
    }
    .city-lbl { font-size: 9px; letter-spacing: 1px; text-transform: uppercase; color: #527060; font-weight: 700; }
    .city { font-size: 19px; font-weight: 800; color: #0f3d28; }
    .mid { text-align: center; font-size: 10px; color: #365244; padding: 0 8px; }
    .dur { display: inline-block; background: #e1efe7; border: 1px solid #b8d8c5; border-radius: 99px; padding: 2px 9px; font-weight: 700; margin-bottom: 3px; }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px 16px;
      padding: 12px 18px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11px;
    }
    .lbl { font-size: 9px; text-transform: uppercase; letter-spacing: 0.7px; color: #64748b; font-weight: 700; margin-bottom: 2px; }
    .val { font-size: 12px; font-weight: 700; color: #0f172a; }
    .sub { font-size: 10.5px; color: #475569; margin-top: 1px; }
    .contents {
      padding: 10px 18px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11.5px;
    }
    .pay-bar {
      margin: 10px 18px;
      padding: 8px 12px;
      border-radius: 6px;
      text-align: center;
      font-weight: 800;
      font-size: 12px;
      letter-spacing: 0.5px;
      border: 1.5px solid ${isPaid ? "#047857" : "#b45309"};
      background: ${isPaid ? "#ecfdf5" : "#fffbeb"};
      color: ${isPaid ? "#065f46" : "#92400e"};
    }
    .qr-box {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 16px;
      padding: 10px 18px 14px;
    }
    .qr-box img { width: 138px; height: 138px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px; background: #fff; }
    .qr-info { font-size: 10.5px; color: #334155; max-width: 210px; line-height: 1.45; }
    .qr-info strong { color: #0f3d28; font-size: 12px; display: block; margin-bottom: 3px; }
    .stub {
      margin-top: 10px;
      border-top: 1.5px dashed #94a3b8;
      padding: 8px 18px 12px;
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #475569;
    }
    .stub strong { color: #0f172a; font-family: ui-monospace, monospace; font-size: 11px; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div>
        <div class="brand">Trip Agent · Parcel Waybill &amp; Invoice</div>
        <div class="code">${escapeHtml(invoice.trackingCode)}</div>
      </div>
      <div class="op">
        <div style="font-weight:700;font-size:13px;">${escapeHtml(invoice.operatorName)}</div>
        <div>Bus: ${escapeHtml(invoice.trip.bus_name || invoice.trip.bus_type)}</div>
        ${invoice.operatorPhone ? `<div>Tel: ${escapeHtml(invoice.operatorPhone)}</div>` : ""}
      </div>
    </div>

    <div class="route">
      <div>
        <div class="city-lbl">From</div>
        <div class="city">${escapeHtml(invoice.originTerminal)}</div>
        <div class="sub">${escapeHtml(departStr)}</div>
      </div>
      <div class="mid">
        <div class="dur">Travel: ${escapeHtml(travelTime)}</div>
        <div>──────────▶</div>
      </div>
      <div style="text-align:right;">
        <div class="city-lbl">To</div>
        <div class="city">${escapeHtml(invoice.destinationTerminal)}</div>
        <div class="sub">ETA ${escapeHtml(etaStr)}</div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="lbl">Sender</div>
        <div class="val">${escapeHtml(invoice.senderName)}</div>
        ${invoice.senderPhone ? `<div class="sub">${escapeHtml(invoice.senderPhone)}</div>` : ""}
        ${invoice.senderEmail ? `<div class="sub">${escapeHtml(invoice.senderEmail)}</div>` : ""}
      </div>
      <div>
        <div class="lbl">Receiver (OTP Required)</div>
        <div class="val">${escapeHtml(invoice.receiverName)}</div>
        <div class="sub">${escapeHtml(invoice.receiverPhone)}</div>
        ${invoice.receiverEmail ? `<div class="sub">${escapeHtml(invoice.receiverEmail)}</div>` : ""}
      </div>
      <div>
        <div class="lbl">Weight</div>
        <div class="val">${escapeHtml(String(invoice.weightKg))} kg</div>
      </div>
      <div>
        <div class="lbl">Dimensions</div>
        <div class="val">${escapeHtml(invoice.dimensions || "Standard")}</div>
      </div>
    </div>

    <div class="contents">
      <div class="lbl">Parcel Contents / Description</div>
      <div class="val">${escapeHtml(contents)}</div>
      ${invoice.notes ? `<div class="sub">Note: ${escapeHtml(invoice.notes)}</div>` : ""}
    </div>

    <div class="pay-bar">${escapeHtml(paymentBadge)}</div>

    <div class="qr-box">
      <img src="${qrDataUrl}" alt="QR ${escapeHtml(invoice.trackingCode)}" />
      <div class="qr-info">
        <strong>AFFIX TO PARCEL</strong>
        Scan this QR code at loading bay and arrival terminal.<br /><br />
        <strong>Receiver verification:</strong> A 6-digit Pickup OTP is sent to the receiver on arrival and must be entered at handover.<br /><br />
        <span style="font-size:9px;color:#64748b;word-break:break-all;">${escapeHtml(trackUrl)}</span>
      </div>
    </div>

    <div class="stub">
      <div>TERMINAL STUB · <strong>${escapeHtml(invoice.trackingCode)}</strong></div>
      <div>${escapeHtml(invoice.originTerminal)} → ${escapeHtml(invoice.destinationTerminal)} · ${escapeHtml(String(invoice.weightKg))} kg</div>
      <div>${escapeHtml(isPaid ? "PREPAID" : `COD K ${amount}`)}</div>
    </div>
  </div>
</body>
</html>`;
}

export function ParcelInvoice({
  invoice,
  onClose,
}: {
  invoice: CreatedParcelInvoice;
  onClose?: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const trackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/track?parcel=${encodeURIComponent(invoice.trackingCode)}`
      : `https://tripagent.zm/track?parcel=${encodeURIComponent(invoice.trackingCode)}`;

  const travelDuration =
    invoice.trip.depart_at && invoice.trip.eta_at
      ? duration(invoice.trip.depart_at, invoice.trip.eta_at)
      : null;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(trackUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 240,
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

  const handlePrint = () => {
    if (!qrDataUrl) {
      toast.info("Preparing QR label, try again in a second.");
      return;
    }
    const html = buildPrintHtml(invoice, qrDataUrl, trackUrl);
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      window.print();
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    const img = doc.querySelector("img");
    const trigger = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          iframe.parentNode?.removeChild(iframe);
        }, 1200);
      }
    };
    if (img && !img.complete) {
      img.onload = trigger;
      img.onerror = trigger;
    } else {
      setTimeout(trigger, 120);
    }
  };

  const handleShare = async () => {
    const contents = invoice.description?.trim() ? `\nContents: ${invoice.description.trim()}` : "";
    const dur = travelDuration ? `\nEst. travel time: ${travelDuration}` : "";
    const text = `Trip Agent Parcel ${invoice.trackingCode}\n${invoice.originTerminal} → ${invoice.destinationTerminal}${contents}${dur}\nReceiver: ${invoice.receiverName}\nTrack: ${trackUrl}`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `Parcel ${invoice.trackingCode}`, text, url: trackUrl });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }

    let ok = false;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok && typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      document.body.removeChild(ta);
    }

    if (ok) {
      setCopied(true);
      toast.success("Parcel tracking details copied! Paste in WhatsApp or SMS to share.");
      setTimeout(() => setCopied(false), 2500);
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    }
  };

  const shareText = `Trip Agent Parcel ${invoice.trackingCode} (${invoice.originTerminal} → ${invoice.destinationTerminal}) — Track: ${trackUrl}`;

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-white text-foreground shadow-sm">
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
          <p className="text-center text-[11px] text-muted-foreground">
            Affix this label to the parcel · Receiver OTP required at pickup
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handlePrint}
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
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Share"}
          </button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center rounded-xl border border-emerald-600/40 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"
          >
            WhatsApp
          </a>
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
