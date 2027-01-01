import type { jsPDF } from "jspdf";
import { day, duration, kwacha, paymentLabel, time } from "./bus";
import type { CreatedParcelInvoice } from "../services/parcels.service";

export interface PdfTicketInput {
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
  usedAt: string | null;
  boardingStatus?: string | null;
  disembarkedAt?: string | null;
}

/**
 * Returns the public Web App origin used for unregistered parcel tracking links.
 * Maps mobile-user (:8081) and mobile-crew (:8082) origins back to web (:8080)
 * when running on localhost or a VM IP so links never open the Crew App.
 */
export function getPublicWebBaseUrl(): string {
  const configured =
    typeof import.meta !== "undefined"
      ? (import.meta.env?.["VITE_PUBLIC_WEB_URL"] as string | undefined)?.trim().replace(/\/+$/, "")
      : undefined;
  if (configured) return configured;

  if (typeof window === "undefined") return "https://tripagent.travel";
  const { protocol, hostname, port } = window.location;
  if (port === "8081" || port === "8082") {
    return `${protocol}//${hostname}:8080`;
  }
  if (port === "5174" || port === "5175") {
    return `${protocol}//${hostname}:5173`;
  }
  return window.location.origin;
}

export function getPublicParcelTrackUrl(trackingCode: string): string {
  return `${getPublicWebBaseUrl()}/track-parcel?code=${encodeURIComponent(trackingCode)}`;
}

function formatDurationLocal(departIso: string, etaIso?: string | null): string {
  if (!etaIso) return "";
  const diffMin = Math.round((Date.parse(etaIso) - Date.parse(departIso)) / 60_000);
  if (!Number.isFinite(diffMin) || diffMin <= 0) return "";
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h 00m`;
  return `${h}h ${m}m`;
}

function imageFormatFromDataUrl(dataUrl: string): "PNG" | "JPEG" | "WEBP" {
  if (/^data:image\/jpe?g/i.test(dataUrl)) return "JPEG";
  if (/^data:image\/webp/i.test(dataUrl)) return "WEBP";
  return "PNG";
}

function safeAddImage(
  pdf: jsPDF,
  dataUrl: string | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return false;
  try {
    pdf.addImage(dataUrl, imageFormatFromDataUrl(dataUrl), x, y, w, h);
    return true;
  } catch {
    return false;
  }
}

function drawPerforationLine(pdf: jsPDF, x1: number, x2: number, y: number) {
  pdf.setDrawColor(190, 200, 194);
  pdf.setLineWidth(0.35);
  pdf.setLineDashPattern([1.6, 1.6], 0);
  pdf.line(x1, y, x2, y);
  pdf.setLineDashPattern([], 0);
  // Subtle notch circles on left & right edges
  pdf.setFillColor(255, 255, 255);
  pdf.circle(x1 - 0.5, y, 2.2, "F");
  pdf.circle(x2 + 0.5, y, 2.2, "F");
}

/**
 * Generates a single-page A5 airline-style Trip Agent Electronic Boarding Pass PDF.
 * Consistent across Web, Traveller App, and Dispatcher Crew App on both PC and mobile.
 */
export async function buildBoardingPassPdf(
  ticket: PdfTicketInput,
  qrDataUrl: string,
): Promise<jsPDF> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a5" });
  const W = 148;
  const H = 210;
  const M = 7;
  const CW = W - M * 2; // 134mm

  const seatDisplay = ticket.seatCode ? `${ticket.seatCode} (#${ticket.seat})` : String(ticket.seat);
  const isSegment =
    ticket.serviceMode === "enroute_segmented" ||
    (Boolean(ticket.pickup) &&
      ticket.pickup !== "Main station" &&
      ticket.pickup.toLowerCase() !== ticket.origin.toLowerCase()) ||
    (Boolean(ticket.dropoff) &&
      ticket.dropoff !== "Main station" &&
      ticket.dropoff.toLowerCase() !== ticket.destination.toLowerCase());
  const dOrigin = isSegment && ticket.pickup ? ticket.pickup : ticket.origin;
  const dDest = isSegment && ticket.dropoff ? ticket.dropoff : ticket.destination;
  const dDepart = isSegment && ticket.pickupTime ? ticket.pickupTime : ticket.depart;
  const dEta = isSegment && ticket.dropoffTime ? ticket.dropoffTime : ticket.eta;
  const durLabel = formatDurationLocal(dDepart, dEta);

  // Outer card frame
  pdf.setDrawColor(15, 61, 40);
  pdf.setLineWidth(0.7);
  pdf.setFillColor(255, 255, 255);
  pdf.roundedRect(M, M, CW, H - M * 2, 4, 4, "FD");

  // Header band
  pdf.setFillColor(15, 61, 40);
  pdf.roundedRect(M, M, CW, 31, 4, 4, "F");
  pdf.rect(M, M + 20, CW, 11, "F");

  // Brand mark: Trip Agent.
  pdf.setTextColor(255, 255, 255);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  pdf.text("Trip Agent", M + 5, M + 8.5);
  const taW = pdf.getTextWidth("Trip Agent");
  pdf.setTextColor(234, 122, 45);
  pdf.text(".", M + 5 + taW + 0.3, M + 8.5);

  pdf.setTextColor(214, 232, 222);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.8);
  pdf.text("ELECTRONIC BOARDING PASS", M + 5, M + 13);

  // Ticket code
  pdf.setTextColor(255, 255, 255);
  pdf.setFont("courier", "bold");
  pdf.setFontSize(18);
  pdf.text(ticket.reference, M + 5, M + 23.5);

  // Operator logo & meta (top right)
  let opRightX = W - M - 5;
  if (ticket.operatorLogoUrl) {
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(W - M - 18, M + 5.5, 13, 13, 2, 2, "F");
    safeAddImage(pdf, ticket.operatorLogoUrl, W - M - 17, M + 6.5, 11, 11);
    opRightX = W - M - 21;
  }
  pdf.setTextColor(255, 255, 255);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.text(
    `${ticket.operator}${ticket.operatorApproved ? "  [VERIFIED]" : ""}`,
    opRightX,
    M + 9.5,
    { align: "right" },
  );
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(220, 235, 226);
  const busLine = [ticket.busType, ticket.busName].filter(Boolean).join(" · ");
  if (busLine) pdf.text(busLine, opRightX, M + 14.5, { align: "right" });
  if (ticket.operatorPhone) {
    pdf.text(`Tel: ${ticket.operatorPhone}`, opRightX, M + 19, { align: "right" });
  }

  // Airline route band
  const routeY = M + 31;
  pdf.setFillColor(244, 249, 246);
  pdf.rect(M + 0.35, routeY, CW - 0.7, 29, "F");

  // Origin
  pdf.setTextColor(15, 61, 40);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  pdf.text(time(dDepart), M + 6, routeY + 12);
  pdf.setFontSize(9.5);
  pdf.setTextColor(20, 35, 28);
  const origLines = pdf.splitTextToSize(dOrigin, 40) as string[];
  pdf.text(origLines[0] ?? dOrigin, M + 6, routeY + 18.5);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.5);
  pdf.setTextColor(90, 112, 100);
  pdf.text(day(dDepart), M + 6, routeY + 23.5);

  // Middle timeline
  const midL = M + 48;
  const midR = W - M - 48;
  const midC = W / 2;
  if (durLabel) {
    pdf.setFillColor(225, 239, 231);
    pdf.setDrawColor(184, 216, 197);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(midC - 11, routeY + 5, 22, 6, 3, 3, "FD");
    pdf.setTextColor(15, 61, 40);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7.2);
    pdf.text(durLabel, midC, routeY + 9.2, { align: "center" });
  }
  pdf.setDrawColor(100, 116, 139);
  pdf.setLineWidth(0.5);
  pdf.setLineDashPattern([1.2, 1.2], 0);
  pdf.line(midL + 2, routeY + 14.5, midR - 2, routeY + 14.5);
  pdf.setLineDashPattern([], 0);
  pdf.setFillColor(15, 61, 40);
  pdf.circle(midL + 1, routeY + 14.5, 1.3, "F");
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(15, 61, 40);
  pdf.circle(midR - 1, routeY + 14.5, 1.3, "FD");

  // Destination
  pdf.setTextColor(15, 61, 40);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  pdf.text(dEta ? time(dEta) : "—", W - M - 6, routeY + 12, { align: "right" });
  pdf.setFontSize(9.5);
  pdf.setTextColor(20, 35, 28);
  const destLines = pdf.splitTextToSize(dDest, 40) as string[];
  pdf.text(destLines[0] ?? dDest, W - M - 6, routeY + 18.5, { align: "right" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.5);
  pdf.setTextColor(90, 112, 100);
  pdf.text("ETA", W - M - 6, routeY + 23.5, { align: "right" });

  let y = routeY + 29;
  if (isSegment) {
    pdf.setFillColor(248, 250, 252);
    pdf.rect(M + 0.35, y, CW - 0.7, 7, "F");
    pdf.setTextColor(71, 85, 105);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7);
    pdf.text(
      `Segmented bus · Full route: ${ticket.origin} -> ${ticket.destination} (${time(ticket.depart)}${ticket.eta ? ` - ${time(ticket.eta)}` : ""})`,
      M + 6,
      y + 4.7,
    );
    y += 7;
  }

  drawPerforationLine(pdf, M + 0.5, W - M - 0.5, y);
  y += 5;

  // 2-column passenger & seat grid
  const col1X = M + 6;
  const col2X = W / 2 + 3;
  const drawField = (lbl: string, val: string, x: number, fy: number, maxW: number, accent = false) => {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(6.2);
    pdf.setTextColor(100, 116, 139);
    pdf.text(lbl.toUpperCase(), x, fy);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    if (accent) pdf.setTextColor(4, 120, 87);
    else pdf.setTextColor(15, 23, 42);
    const wrapped = pdf.splitTextToSize(val, maxW) as string[];
    pdf.text(wrapped[0] ?? val, x, fy + 4.5);
  };

  drawField("Passenger", ticket.passenger, col1X, y, 58);
  drawField("Seat Number", seatDisplay, col2X, y, 58);
  y += 11;

  drawField(
    "Pick-up Point",
    `${ticket.pickup}${ticket.pickupTime ? ` · ${time(ticket.pickupTime)}` : ""}`,
    col1X,
    y,
    58,
  );
  drawField("Drop-off Point", ticket.dropoff, col2X, y, 58);
  y += 11;

  drawField("Fare (This Seat)", ticket.total != null ? kwacha(ticket.total) : "Confirmed", col1X, y, 58);
  const payStr = `${ticket.paymentMethod ? paymentLabel(ticket.paymentMethod) : "Confirmed"} · PAID`;
  drawField("Payment Status", payStr, col2X, y, 58, true);
  y += 10;

  drawPerforationLine(pdf, M + 0.5, W - M - 0.5, y);
  y += 5;

  // Centered airline QR block
  const qrSize = 46;
  const qrX = (W - qrSize) / 2;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.4);
  pdf.roundedRect(qrX - 2.5, y, qrSize + 5, qrSize + 5, 2.5, 2.5, "S");
  if (qrDataUrl) {
    pdf.addImage(qrDataUrl, "PNG", qrX, y + 2.5, qrSize, qrSize);
  }
  y += qrSize + 9;

  const statusText =
    ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
      ? "DISEMBARKED · JOURNEY COMPLETED"
      : ticket.usedAt
        ? "BOARDED · KEEP QR FOR DISEMBARK SCAN"
        : "PAYMENT CONFIRMED · READY TO BOARD";

  pdf.setFillColor(236, 253, 245);
  pdf.setDrawColor(110, 231, 183);
  pdf.roundedRect(M + 18, y - 3.5, CW - 36, 6.8, 3.4, 3.4, "FD");
  pdf.setTextColor(6, 95, 70);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7);
  pdf.text(statusText, W / 2, y + 1, { align: "center" });
  y += 6.8;

  pdf.setTextColor(71, 85, 105);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.6);
  pdf.text(
    isSegment
      ? "Present this encrypted QR when boarding and again when disembarking at your stop."
      : "Present this encrypted QR code to the driver or conductor at boarding.",
    W / 2,
    y,
    { align: "center" },
  );
  y += 5;

  // Electronic ticket notice bar
  pdf.setFillColor(244, 249, 246);
  pdf.rect(M + 0.35, y, CW - 0.7, 6, "F");
  pdf.setTextColor(15, 61, 40);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.6);
  pdf.text("Electronically generated ticket — secured with Trip Agent signature.", W / 2, y + 4.1, {
    align: "center",
  });
  y += 8.5;

  // Terms footer
  pdf.setTextColor(15, 23, 42);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.5);
  pdf.text("PASSENGER TERMS & TRIP INFORMATION", M + 6, y);
  y += 3.5;

  pdf.setTextColor(71, 85, 105);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.2);
  const terms = [
    "• Arrive at least 30 minutes before scheduled departure.",
    `• Adhere to all safety and luggage regulations set by ${ticket.operator}.`,
    "• Passengers are responsible for their personal belongings at all times.",
    `• Valid only for the passenger, route, date, and seat shown.${ticket.operatorPhone ? ` Help: ${ticket.operatorPhone}` : ""}`,
  ];
  for (const tLine of terms) {
    const wrapped = pdf.splitTextToSize(tLine, CW - 12) as string[];
    pdf.text(wrapped, M + 6, y);
    y += wrapped.length * 3.1;
  }

  return pdf;
}

/**
 * Generates a single-page A5 Parcel Waybill & Invoice PDF matching the Boarding Pass style.
 */
export async function buildParcelWaybillPdf(
  invoice: CreatedParcelInvoice,
  qrDataUrl: string,
  trackUrl: string,
): Promise<jsPDF> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a5" });
  const W = 148;
  const H = 210;
  const M = 7;
  const CW = W - M * 2;

  const isPaid = invoice.paymentModel === "sender_pays";
  const amount = isPaid ? invoice.feeAmount : (invoice.codAmount ?? invoice.feeAmount);
  const travelTime =
    invoice.trip.depart_at && invoice.trip.eta_at
      ? duration(invoice.trip.depart_at, invoice.trip.eta_at)
      : "—";

  // Frame
  pdf.setDrawColor(15, 61, 40);
  pdf.setLineWidth(0.7);
  pdf.setFillColor(255, 255, 255);
  pdf.roundedRect(M, M, CW, H - M * 2, 4, 4, "FD");

  // Header
  pdf.setFillColor(15, 61, 40);
  pdf.roundedRect(M, M, CW, 31, 4, 4, "F");
  pdf.rect(M, M + 20, CW, 11, "F");

  pdf.setTextColor(255, 255, 255);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  pdf.text("Trip Agent", M + 5, M + 8.5);
  const taW = pdf.getTextWidth("Trip Agent");
  pdf.setTextColor(234, 122, 45);
  pdf.text(".", M + 5 + taW + 0.3, M + 8.5);

  pdf.setTextColor(214, 232, 222);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.8);
  pdf.text("PARCEL WAYBILL & INVOICE", M + 5, M + 13);

  pdf.setTextColor(255, 255, 255);
  pdf.setFont("courier", "bold");
  pdf.setFontSize(16);
  pdf.text(invoice.trackingCode, M + 5, M + 23.5);

  // Operator right block
  let opRightX = W - M - 5;
  if (invoice.operatorLogoUrl) {
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(W - M - 18, M + 5.5, 13, 13, 2, 2, "F");
    safeAddImage(pdf, invoice.operatorLogoUrl, W - M - 17, M + 6.5, 11, 11);
    opRightX = W - M - 21;
  }
  pdf.setTextColor(255, 255, 255);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.text(invoice.operatorName, opRightX, M + 10, { align: "right" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(220, 235, 226);
  pdf.text(`Bus: ${invoice.trip.bus_name || invoice.trip.bus_type}`, opRightX, M + 14.8, {
    align: "right",
  });
  if (invoice.operatorPhone) {
    pdf.text(`Tel: ${invoice.operatorPhone}`, opRightX, M + 19.2, { align: "right" });
  }

  // Route band
  const routeY = M + 31;
  pdf.setFillColor(244, 249, 246);
  pdf.rect(M + 0.35, routeY, CW - 0.7, 25, "F");

  pdf.setTextColor(82, 112, 96);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.4);
  pdf.text("FROM", M + 6, routeY + 6.5);
  pdf.setTextColor(15, 61, 40);
  pdf.setFontSize(12);
  pdf.text(invoice.originTerminal, M + 6, routeY + 13);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(90, 112, 100);
  if (invoice.trip.depart_at) {
    pdf.text(`${day(invoice.trip.depart_at)} · ${time(invoice.trip.depart_at)}`, M + 6, routeY + 18.5);
  }

  pdf.setFillColor(225, 239, 231);
  pdf.roundedRect(W / 2 - 14, routeY + 7.5, 28, 6, 3, 3, "F");
  pdf.setTextColor(15, 61, 40);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.8);
  pdf.text(`Travel: ${travelTime}`, W / 2, routeY + 11.6, { align: "center" });

  pdf.setTextColor(82, 112, 96);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.4);
  pdf.text("TO", W - M - 6, routeY + 6.5, { align: "right" });
  pdf.setTextColor(15, 61, 40);
  pdf.setFontSize(12);
  pdf.text(invoice.destinationTerminal, W - M - 6, routeY + 13, { align: "right" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(90, 112, 100);
  pdf.text(
    invoice.trip.eta_at ? `ETA ${day(invoice.trip.eta_at)} · ${time(invoice.trip.eta_at)}` : "ETA TBA",
    W - M - 6,
    routeY + 18.5,
    { align: "right" },
  );

  let y = routeY + 25;
  drawPerforationLine(pdf, M + 0.5, W - M - 0.5, y);
  y += 5.5;

  // Sender / Receiver
  const col1X = M + 6;
  const col2X = W / 2 + 3;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.3);
  pdf.setTextColor(100, 116, 139);
  pdf.text("SENDER", col1X, y);
  pdf.text("RECEIVER (OTP REQUIRED)", col2X, y);
  y += 4.3;

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(invoice.senderName, col1X, y);
  pdf.text(invoice.receiverName, col2X, y);
  y += 4;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(invoice.senderPhone || "—", col1X, y);
  pdf.text(invoice.receiverPhone, col2X, y);
  y += 3.8;
  if (invoice.senderEmail || invoice.receiverEmail) {
    pdf.text(invoice.senderEmail || "", col1X, y);
    pdf.text(invoice.receiverEmail || "", col2X, y);
    y += 4;
  }

  y += 2;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.3);
  pdf.setTextColor(100, 116, 139);
  pdf.text("WEIGHT", col1X, y);
  pdf.text("DIMENSIONS", col2X, y);
  y += 4.2;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`${invoice.weightKg} kg`, col1X, y);
  pdf.text(invoice.dimensions || "Standard", col2X, y);
  y += 6.5;

  // Contents
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.roundedRect(M + 6, y, CW - 12, 13, 2, 2, "FD");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.2);
  pdf.setTextColor(100, 116, 139);
  pdf.text("PARCEL CONTENTS / DESCRIPTION", M + 9, y + 4.3);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  const descLines = pdf.splitTextToSize(
    invoice.description?.trim() || "General parcel / cargo",
    CW - 18,
  ) as string[];
  pdf.text(descLines.slice(0, 2), M + 9, y + 9);
  y += 16.5;

  // Payment bar
  if (isPaid) {
    pdf.setFillColor(236, 253, 245);
    pdf.setDrawColor(4, 120, 87);
    pdf.setTextColor(6, 95, 70);
  } else {
    pdf.setFillColor(255, 251, 235);
    pdf.setDrawColor(180, 83, 9);
    pdf.setTextColor(146, 64, 14);
  }
  pdf.roundedRect(M + 6, y, CW - 12, 9, 2, 2, "FD");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.5);
  pdf.text(
    isPaid
      ? `PREPAID BY SENDER · ${kwacha(amount)}`
      : `COLLECT ON DELIVERY (COD) · ${kwacha(amount)}`,
    W / 2,
    y + 5.8,
    { align: "center" },
  );
  y += 13;

  // QR label area
  const qrSize = 42;
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(M + 6, y, qrSize + 4, qrSize + 4, 2, 2, "S");
  if (qrDataUrl) {
    pdf.addImage(qrDataUrl, "PNG", M + 8, y + 2, qrSize, qrSize);
  }

  const infoX = M + qrSize + 15;
  const infoW = CW - qrSize - 21;
  pdf.setTextColor(15, 61, 40);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9.5);
  pdf.text("AFFIX TO PARCEL", infoX, y + 7);
  pdf.setTextColor(51, 65, 85);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.2);
  const instr = pdf.splitTextToSize(
    "Scan this QR code at the bus luggage bay during loading and again at the arrival terminal.\n\nA 6-digit Pickup OTP is sent to the receiver upon arrival and must be entered by the dispatcher before handover.",
    infoW,
  ) as string[];
  pdf.text(instr, infoX, y + 12.5);
  pdf.setTextColor(100, 116, 139);
  pdf.setFontSize(6);
  const urlLines = pdf.splitTextToSize(`Track: ${trackUrl}`, infoW) as string[];
  pdf.text(urlLines, infoX, y + 36);

  // Terminal stub
  const stubY = H - M - 16;
  drawPerforationLine(pdf, M + 0.5, W - M - 0.5, stubY);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`TERMINAL STUB · ${invoice.trackingCode}`, M + 6, stubY + 6.5);
  pdf.setFont("helvetica", "normal");
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `${invoice.originTerminal} -> ${invoice.destinationTerminal} · ${invoice.weightKg} kg`,
    M + 6,
    stubY + 11,
  );
  pdf.setFont("helvetica", "bold");
  pdf.text(isPaid ? "PREPAID" : `COD ${kwacha(amount)}`, W - M - 6, stubY + 8.5, {
    align: "right",
  });

  return pdf;
}

/**
 * Reliable PDF printing across both desktop and mobile phones.
 * Never calls window.print() on the SPA DOM (which prints app screenshots on mobile).
 */
export function openPdfForPrint(pdf: jsPDF, fileName: string) {
  const blob = pdf.output("blob");
  const url = URL.createObjectURL(blob);
  const isMobile =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  if (isMobile) {
    // On mobile browsers, open the crisp PDF document itself in a tab (or download fallback)
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (!opened) {
      pdf.save(fileName);
    }
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
    return;
  }

  // Desktop: print the PDF directly via hidden iframe; fallback to opening the PDF tab
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  iframe.src = url;
  document.body.appendChild(iframe);
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setTimeout(() => {
        iframe.parentNode?.removeChild(iframe);
        URL.revokeObjectURL(url);
      }, 60_000);
    }
  };
}
