import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, TicketCheck } from "lucide-react";
import { toast } from "sonner";
import { day, time } from "../lib/bus";

export interface PrintableTicket {
  reference: string;
  passenger: string;
  seat: number;
  seatCode?: string | null;
  operator: string;
  origin: string;
  destination: string;
  depart: string;
  pickup: string;
  dropoff: string;
  token: string;
  usedAt: string | null;
  boardingStatus?: string | null;
  disembarkedAt?: string | null;
}

export function DigitalTicket({ ticket }: { ticket: PrintableTicket }) {
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const seatDisplay = ticket.seatCode ? `${ticket.seatCode} (#${ticket.seat})` : String(ticket.seat);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(`TA1:${ticket.token}`, {
      width: 256,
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

  async function download() {
    setBusy(true);
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF();
      pdf.setFontSize(24);
      pdf.text("Trip Agent | Digital ticket", 20, 25);
      pdf.setFontSize(12);
      const rows = [
        `Booking reference: ${ticket.reference}`,
        `Passenger: ${ticket.passenger}`,
        `Seat: ${seatDisplay}`,
        `Operator: ${ticket.operator}`,
        `${ticket.origin} to ${ticket.destination}`,
        `Departure: ${day(ticket.depart)} ${time(ticket.depart)} (Zambia time)`,
        `Boarding: ${ticket.pickup}`,
        `Drop-off: ${ticket.dropoff}`,
        ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
          ? "DISEMBARKED · JOURNEY COMPLETED"
          : ticket.usedAt
            ? "BOARDED · KEEP QR FOR DISEMBARK SCAN"
            : "Payment confirmed | Present at boarding",
      ];
      let y = 42;
      rows.forEach((row) => {
        const lines = pdf.splitTextToSize(row, 170) as string[];
        pdf.text(lines, 20, y);
        y += lines.length * 7 + 3;
      });
      pdf.addImage(qr, "PNG", 65, y + 5, 80, 80);
      pdf.save(`Trip-Agent-${ticket.reference}-seat-${ticket.seatCode ?? ticket.seat}.pdf`);
    } catch {
      toast.error("Ticket download failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-lg border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase text-muted-foreground">Passenger ticket</p>
          <h3 className="mt-1 text-xl">
            Seat {seatDisplay} · {ticket.passenger}
          </h3>
        </div>
        <TicketCheck className="size-6 text-primary" />
      </div>
      <div className="mt-4 flex flex-col items-center gap-3">
        {qr ? (
          <img
            src={qr}
            width={192}
            height={192}
            alt={`Boarding QR for seat ${seatDisplay}`}
            className="rounded-md"
          />
        ) : (
          <p>Preparing QR…</p>
        )}
        <p className="text-sm font-semibold">
          {ticket.disembarkedAt || ticket.boardingStatus === "disembarked"
            ? "Disembarked · Journey completed"
            : ticket.usedAt
              ? "Boarded · Keep QR ready for disembarkation scan"
              : "Payment confirmed · Ready to board"}
        </p>
        <p className="text-xs text-muted-foreground">
          Keep this ticket private. Present this QR at boarding and when disembarking on enroute services.
        </p>
        <button
          type="button"
          onClick={download}
          disabled={!qr || busy}
          className="inline-flex items-center gap-2 rounded-md border bg-background px-4 py-2 text-sm font-semibold hover:bg-accent/10 disabled:opacity-50"
        >
          <Download className="size-4" />
          {busy ? "Preparing PDF…" : "Download PDF"}
        </button>
      </div>
    </article>
  );
}
