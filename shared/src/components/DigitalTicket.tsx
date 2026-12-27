import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, Printer, Share2, TicketCheck } from "lucide-react";
import { toast } from "sonner";
import { day, kwacha, liveLabel, paymentLabel, time } from "../lib/bus";

export interface PrintableTicket {
  reference: string;
  passenger: string;
  seat: number;
  seatCode?: string | null;
  operator: string;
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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildTicketPrintHtml(
  ticket: PrintableTicket,
  qrDataUrl: string,
  opts: {
    seatDisplay: string;
    isSegmentJourney: boolean;
    displayOrigin: string;
    displayDest: string;
    displayDepart: string;
    displayEta?: string | null;
    durationLabel: string;
  },
): string {
  const { seatDisplay, isSegmentJourney, displayOrigin, displayDest, displayDepart, displayEta, durationLabel } = opts;
  const busMeta = [ticket.operator, ticket.busType, ticket.busName].filter(Boolean).join(" · ");
  const payText = `${ticket.paymentMethod ? paymentLabel(ticket.paymentMethod) : "Confirmed"} · Paid`;
  const statusText =
    ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
      ? "DISEMBARKED · JOURNEY COMPLETED"
      : ticket.usedAt
        ? "BOARDED · KEEP QR FOR DISEMBARK SCAN"
        : "PAYMENT CONFIRMED · READY TO BOARD";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Boarding Pass ${escapeHtml(ticket.reference)}</title>
  <style>
    @page { size: A5 portrait; margin: 7mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f2419;
      background: #fff;
    }
    .pass {
      border: 2px solid #0f3d28;
      border-radius: 10px;
      overflow: hidden;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .hdr {
      background: #0f3d28;
      color: #fff;
      padding: 12px 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand { font-size: 10px; letter-spacing: 1.4px; text-transform: uppercase; opacity: 0.9; font-weight: 700; }
    .code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 26px; font-weight: 800; letter-spacing: 2px; margin-top: 2px; line-height: 1.1; }
    .op { font-size: 10.5px; text-align: right; opacity: 0.95; }
    .route {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 16px;
      background: #f4f9f6;
      border-bottom: 1.5px dashed #cbd5e1;
    }
    .t { font-size: 20px; font-weight: 800; color: #0f3d28; line-height: 1.1; }
    .city { font-size: 12px; font-weight: 700; margin-top: 2px; }
    .sub { font-size: 9.5px; color: #527060; }
    .mid { flex: 1; text-align: center; }
    .dur { display: inline-block; background: #e1efe7; border: 1px solid #b8d8c5; border-radius: 99px; padding: 2px 8px; font-size: 9.5px; font-weight: 700; margin-bottom: 3px; }
    .line { display: flex; align-items: center; }
    .dot { width: 6px; height: 6px; border-radius: 99px; background: #0f3d28; }
    .dot.end { background: #fff; border: 1.5px solid #0f3d28; }
    .dash { flex: 1; border-top: 1.5px dotted #64748b; margin: 0 4px; }
    .seg-note {
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      padding: 6px 16px;
      font-size: 9.5px;
      color: #475569;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px 14px;
      padding: 10px 16px;
      border-bottom: 1px solid #e2e8f0;
    }
    .lbl { font-size: 8.5px; letter-spacing: 0.7px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .val { font-size: 11.5px; font-weight: 700; color: #0f172a; margin-top: 1px; }
    .val.paid { color: #047857; }
    .qr-area {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 14px;
      padding: 12px 16px;
      border-bottom: 1.5px dashed #cbd5e1;
    }
    .qr-area img { width: 126px; height: 126px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 3px; background: #fff; }
    .qr-copy { font-size: 10px; line-height: 1.4; color: #334155; max-width: 220px; }
    .qr-badge { display: inline-block; background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; font-weight: 800; font-size: 9px; padding: 2px 7px; border-radius: 99px; margin-bottom: 5px; }
    .elec {
      text-align: center;
      font-size: 9.5px;
      font-weight: 700;
      color: #0f3d28;
      background: #f4f9f6;
      padding: 5px 12px;
      border-bottom: 1px solid #e2e8f0;
    }
    .terms {
      padding: 9px 16px 11px;
      font-size: 8.5px;
      color: #475569;
      line-height: 1.45;
    }
    .terms strong { color: #0f172a; display: block; font-size: 9px; margin-bottom: 3px; text-transform: uppercase; letter-spacing: 0.5px; }
    .terms ul { margin: 0; padding-left: 14px; }
    .terms li { margin-bottom: 2px; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="pass">
    <div class="hdr">
      <div>
        <div class="brand">Trip Agent. · Electronic Boarding Pass</div>
        <div class="code">${escapeHtml(ticket.reference)}</div>
      </div>
      <div class="op">
        <div style="font-weight:800;font-size:12px;">${escapeHtml(ticket.operator)}</div>
        <div>${escapeHtml(busMeta)}</div>
        ${ticket.operatorPhone ? `<div>Support: ${escapeHtml(ticket.operatorPhone)}</div>` : ""}
      </div>
    </div>

    <div class="route">
      <div>
        <div class="t">${escapeHtml(time(displayDepart))}</div>
        <div class="city">${escapeHtml(displayOrigin)}</div>
        <div class="sub">${escapeHtml(day(displayDepart))}</div>
      </div>
      <div class="mid">
        ${durationLabel ? `<div class="dur">${escapeHtml(durationLabel)}</div>` : ""}
        <div class="line"><span class="dot"></span><span class="dash"></span><span class="dot end"></span></div>
      </div>
      <div style="text-align:right;">
        <div class="t">${escapeHtml(displayEta ? time(displayEta) : "—")}</div>
        <div class="city">${escapeHtml(displayDest)}</div>
        <div class="sub">ETA</div>
      </div>
    </div>

    ${isSegmentJourney ? `<div class="seg-note"><strong>Segmented Bus</strong> · Full route: ${escapeHtml(ticket.origin)} → ${escapeHtml(ticket.destination)} (${escapeHtml(time(ticket.depart))}${ticket.eta ? ` – ${escapeHtml(time(ticket.eta))}` : ""})</div>` : ""}

    <div class="grid">
      <div>
        <div class="lbl">Passenger Name</div>
        <div class="val">${escapeHtml(ticket.passenger)}</div>
      </div>
      <div>
        <div class="lbl">Seat Number</div>
        <div class="val">${escapeHtml(seatDisplay)}</div>
      </div>
      <div>
        <div class="lbl">Pick-up Point</div>
        <div class="val">${escapeHtml(ticket.pickup)}${ticket.pickupTime ? ` · ${escapeHtml(time(ticket.pickupTime))}` : ""}</div>
      </div>
      <div>
        <div class="lbl">Drop-off Point</div>
        <div class="val">${escapeHtml(ticket.dropoff)}</div>
      </div>
      ${ticket.total != null ? `<div><div class="lbl">Total Fare</div><div class="val">${escapeHtml(kwacha(ticket.total))}</div></div>` : ""}
      <div>
        <div class="lbl">Payment Status</div>
        <div class="val paid">${escapeHtml(payText)} ✓</div>
      </div>
    </div>

    <div class="qr-area">
      <img src="${qrDataUrl}" alt="Boarding QR" />
      <div class="qr-copy">
        <div class="qr-badge">${escapeHtml(statusText)}</div>
        <div><strong>Keep this QR code handy.</strong> Present it to the driver or conductor during boarding${isSegmentJourney ? " and again when disembarking at your stop" : ""}.</div>
        <div style="margin-top:4px;font-size:8.5px;color:#64748b;">Secured with Trip Agent encrypted ticket signature.</div>
      </div>
    </div>

    <div class="elec">This is an electronically generated ticket — no physical signature required.</div>

    <div class="terms">
      <strong>Passenger Terms &amp; Trip Information</strong>
      <ul>
        <li>Please arrive at the departure terminal at least <strong>30 minutes</strong> before scheduled departure time.</li>
        <li>Passengers must adhere to all safety, conduct, and luggage regulations set by <strong>${escapeHtml(ticket.operator)}</strong>.</li>
        <li>Passengers are responsible for their personal belongings and valuables at all times during the journey.</li>
        <li>This ticket is valid only for the passenger, date, route, and seat shown above and cannot be altered once issued.</li>
        <li>For assistance, delays, or lost property enquiries, contact ${escapeHtml(ticket.operator)}${ticket.operatorPhone ? ` on ${escapeHtml(ticket.operatorPhone)}` : ""}.</li>
      </ul>
    </div>
  </div>
</body>
</html>`;
}

export function DigitalTicket({ ticket }: { ticket: PrintableTicket }) {
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const seatDisplay = ticket.seatCode ? `${ticket.seatCode} (#${ticket.seat})` : String(ticket.seat);
  const isSegmentJourney =
    ticket.serviceMode === "enroute_segmented" ||
    (Boolean(ticket.pickup) && ticket.pickup !== "Main station" && ticket.pickup.toLowerCase() !== ticket.origin.toLowerCase()) ||
    (Boolean(ticket.dropoff) && ticket.dropoff !== "Main station" && ticket.dropoff.toLowerCase() !== ticket.destination.toLowerCase());
  const displayOrigin = isSegmentJourney && ticket.pickup ? ticket.pickup : ticket.origin;
  const displayDest = isSegmentJourney && ticket.dropoff ? ticket.dropoff : ticket.destination;
  const displayDepart = isSegmentJourney && ticket.pickupTime ? ticket.pickupTime : ticket.depart;
  const displayEta = isSegmentJourney && ticket.dropoffTime ? ticket.dropoffTime : ticket.eta;
  const durationLabel = formatDuration(displayDepart, displayEta);
  const canPrint = typeof window !== "undefined" && typeof window.print === "function";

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

  async function buildPdf() {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF();
    pdf.setFillColor(12, 82, 52);
    pdf.rect(0, 0, 210, 44, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(10);
    pdf.text("TICKET CODE", 20, 16);
    pdf.setFontSize(26);
    pdf.text(ticket.reference, 20, 28);
    pdf.setFontSize(11);
    const metaLine = [ticket.operator, ticket.busType, ticket.busName].filter(Boolean).join(" · ");
    pdf.text(metaLine, 20, 37);

    pdf.setTextColor(20, 20, 20);
    pdf.setFontSize(18);
    pdf.text(`${time(displayDepart)}`, 20, 62);
    pdf.setFontSize(11);
    pdf.text(displayOrigin, 20, 69);
    pdf.setFontSize(9);
    pdf.text(day(displayDepart), 20, 75);

    if (displayEta) {
      pdf.setDrawColor(140, 140, 140);
      pdf.setLineDashPattern([2, 2], 0);
      pdf.line(58, 60, 148, 60);
      pdf.setLineDashPattern([], 0);
      if (durationLabel) {
        pdf.setFontSize(9);
        pdf.text(durationLabel, 103, 57, { align: "center" });
      }
      pdf.setFontSize(18);
      pdf.text(`${time(displayEta)}`, 190, 62, { align: "right" });
      pdf.setFontSize(11);
      pdf.text(displayDest, 190, 69, { align: "right" });
      pdf.setFontSize(9);
      pdf.text("ETA", 190, 75, { align: "right" });
    }

    pdf.setFontSize(11);
    let y = 92;
    const rows = [
      ...(isSegmentJourney
        ? [`Segmented bus · Full route: ${ticket.origin} to ${ticket.destination} (${time(ticket.depart)} – ${ticket.eta ? time(ticket.eta) : "—"})`]
        : []),
      `Passenger: ${ticket.passenger}`,
      `Seat: ${seatDisplay}`,
      `Pick-up: ${ticket.pickup}${ticket.pickupTime ? ` · ${time(ticket.pickupTime)}` : ""}`,
      `Drop-off: ${ticket.dropoff}${ticket.dropoffTime ? ` · ${time(ticket.dropoffTime)}` : ""}`,
      ...(ticket.total != null ? [`Total: ${kwacha(ticket.total)}`] : []),
      `Payment: ${ticket.paymentMethod ? paymentLabel(ticket.paymentMethod) : "Confirmed"} · Paid`,
      ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
        ? "Status: DISEMBARKED · JOURNEY COMPLETED"
        : ticket.usedAt
          ? "Status: BOARDED · KEEP QR FOR DISEMBARK SCAN"
          : "Status: Payment confirmed · Ready to board",
    ];
    rows.forEach((row) => {
      const lines = pdf.splitTextToSize(row, 170) as string[];
      pdf.text(lines, 20, y);
      y += lines.length * 7 + 2;
    });

    if (qr) {
      pdf.addImage(qr, "PNG", 65, y + 6, 80, 80);
    }
    return pdf;
  }

  async function download() {
    setBusy(true);
    try {
      const pdf = await buildPdf();
      pdf.save(`Trip-Agent-${ticket.reference}-seat-${ticket.seatCode ?? ticket.seat}.pdf`);
    } catch {
      toast.error("Ticket download failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function shareTicket() {
    if (!qr) return;
    setSharing(true);
    try {
      const shareText = [
        `Trip Agent Boarding Pass · ${ticket.reference}`,
        `Passenger: ${ticket.passenger}`,
        `Seat: ${seatDisplay}`,
        `${ticket.origin} → ${ticket.destination}`,
        `Depart: ${day(ticket.depart)} ${time(ticket.depart)}${ticket.eta ? ` → ${time(ticket.eta)} (${durationLabel})` : ""}`,
        `Pick-up: ${ticket.pickup}`,
        `Drop-off: ${ticket.dropoff}`,
        `Operator: ${ticket.operator}`,
      ].join("\n");

      const pdf = await buildPdf();
      const blob = pdf.output("blob");
      const fileName = `Trip-Agent-${ticket.reference}-seat-${ticket.seatCode ?? ticket.seat}.pdf`;
      const file = new File([blob], fileName, { type: "application/pdf" });

      if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Trip Agent Ticket ${ticket.reference}`,
          text: shareText,
          files: [file],
        });
        return;
      }

      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: `Trip Agent Ticket ${ticket.reference}`,
          text: shareText,
        });
        return;
      }

      // Fallback: download PDF and copy details
      pdf.save(fileName);
      await navigator.clipboard?.writeText(shareText);
      toast.success("PDF downloaded & ticket details copied for sharing.");
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        toast.error("Could not share ticket. Try Download PDF instead.");
      }
    } finally {
      setSharing(false);
    }
  }

  function printTicket() {
    if (!qr) {
      toast.info("Preparing QR code, please wait a moment.");
      return;
    }
    const html = buildTicketPrintHtml(ticket, qr, {
      seatDisplay,
      isSegmentJourney,
      displayOrigin,
      displayDest,
      displayDepart,
      displayEta,
      durationLabel,
    });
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
  }

  const busMeta = [ticket.operator, ticket.busType, ticket.busName].filter(Boolean).join(" · ");

  return (
    <article className="overflow-hidden rounded-2xl border bg-card shadow-lg print:shadow-none">
      {/* Header matching raw ticket design */}
      <div className="bg-primary p-5 text-primary-foreground">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider opacity-80">Ticket code</p>
            <p className="font-display text-3xl tracking-widest sm:text-4xl">{ticket.reference}</p>
            <p className="mt-1.5 text-xs opacity-90 sm:text-sm">{busMeta}</p>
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

        {/* Departure — dotted timeline with duration — Arrival (shows selected segment as primary!) */}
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
              <dt className="text-[11px] uppercase text-muted-foreground">Total</dt>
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
            onClick={shareTicket}
            disabled={!qr || sharing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            <Share2 className="size-3.5" />
            {sharing ? "Preparing…" : "Share Ticket"}
          </button>
          <button
            type="button"
            onClick={download}
            disabled={!qr || busy}
            className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-semibold hover:bg-accent/10 disabled:opacity-50"
          >
            <Download className="size-3.5" />
            {busy ? "Preparing PDF…" : "Download PDF"}
          </button>
          {canPrint && (
            <button
              type="button"
              onClick={printTicket}
              disabled={!qr}
              className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-semibold hover:bg-accent/10 disabled:opacity-50"
            >
              <Printer className="size-3.5" />
              Print
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
