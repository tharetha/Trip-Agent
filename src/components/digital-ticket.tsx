import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, TicketCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { day, time } from '@/lib/bus';
import { toast } from 'sonner';
export interface PrintableTicket { reference: string; passenger: string; seat: number; operator: string; origin: string; destination: string; depart: string; pickup: string; dropoff: string; token: string; usedAt: string | null }
export function DigitalTicket({ ticket }: { ticket: PrintableTicket }) {
  const [qr,setQr] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{ let active=true; QRCode.toDataURL(`TA1:${ticket.token}`, {width:256,margin:2,errorCorrectionLevel:'M'}).then(url=>{if(active)setQr(url);}).catch(()=>toast.error('QR image could not be generated.'));return()=>{active=false;}; },[ticket.token]);
  async function download() {
    setBusy(true);
    try {
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF();
      pdf.setFontSize(24); pdf.text('Trip Agent | Digital ticket',20,25);
      pdf.setFontSize(12);
      const rows = [`Booking reference: ${ticket.reference}`,`Passenger: ${ticket.passenger}`,`Seat: ${ticket.seat}`,`Operator: ${ticket.operator}`,`${ticket.origin} to ${ticket.destination}`,`Departure: ${day(ticket.depart)} ${time(ticket.depart)} (Zambia time)`,`Boarding: ${ticket.pickup}`,`Drop-off: ${ticket.dropoff}`, ticket.usedAt ? 'BOARDED / USED' : 'Payment confirmed | Present at boarding'];
      let y=42;
      rows.forEach(row=>{const lines=pdf.splitTextToSize(row,170);pdf.text(lines,20,y);y+=lines.length*7+3;});
      pdf.addImage(qr,'PNG',65,y+5,80,80); pdf.save(`Trip-Agent-${ticket.reference}-seat-${ticket.seat}.pdf`);
    } catch {toast.error('Ticket download failed. Please try again.');} finally {setBusy(false);}
  }
  return <article className="rounded-lg border bg-card p-5"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-muted-foreground">Passenger ticket</p><h3 className="mt-1 text-xl">Seat {ticket.seat} · {ticket.passenger}</h3></div><TicketCheck className="size-6 text-primary"/></div><div className="mt-4 flex flex-col items-center gap-3">{qr ? <img src={qr} width={192} height={192} alt={`Boarding QR for seat ${ticket.seat}`} className="rounded-md"/> : <p>Preparing QR…</p>}<p className="text-sm font-semibold">{ticket.usedAt ? 'BOARDED / USED' : 'Payment confirmed · Ready to board'}</p><p className="text-xs text-muted-foreground">Keep this ticket private. Each QR admits one seat once.</p><Button variant="outline" onClick={download} disabled={!qr||busy}><Download className="size-4"/>{busy?'Preparing PDF…':'Download PDF'}</Button></div></article>;
}
