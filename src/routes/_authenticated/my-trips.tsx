import { createFileRoute, Link } from '@tanstack/react-router';
import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Ticket, BusFront, ArrowRight, MapPin, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getMyTrips } from '@/lib/customer-trips.functions';
import { tripGroup, type TripGroup } from '@/lib/customer-trips';
import { day, time, kwacha } from '@/lib/bus';
const options = (page: number) => queryOptions({ queryKey: ['my-trips', page], queryFn: () => getMyTrips({ data: { page } }), staleTime: 15000 });
export const Route = createFileRoute('/_authenticated/my-trips')({
  head: () => ({ meta: [{ title: 'My Trips — Trip Agent' }, { name: 'description', content: 'Your private bus bookings, digital tickets and travel updates.' }, { property: 'og:title', content: 'My Trips — Trip Agent' }, { property: 'og:description', content: 'Your tickets and upcoming journeys in one place.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }, { name: 'robots', content: 'noindex' }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(options(0)),
  component: MyTrips,
});
function MyTrips() {
  const [tab, setTab] = useState<TripGroup>('upcoming');
  const [page, setPage] = useState(0);
  const { data: bookings } = useSuspenseQuery(options(page));
  const group = (b: (typeof bookings)[number]) => tripGroup(b.status, b.trips.status, new Date(new Date(b.trips.eta_at).getTime() + b.trips.delay_minutes * 60000).toISOString(), b.trips.live_status);
  const list = bookings.filter(b => group(b) === tab);
  return <main className="mx-auto max-w-5xl px-4 py-10">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-semibold text-accent">YOUR JOURNEYS</p><h1 className="mt-2 text-4xl font-semibold">My Trips</h1><p className="mt-2 text-muted-foreground">Your next departure. Your memories. Every ticket.</p></div><Button asChild variant="outline"><Link to="/"><BusFront /> Book a bus</Link></Button></div>
    <div role="tablist" aria-label="Trip categories" className="mt-8 flex gap-1 overflow-x-auto border-b pb-3">{(['upcoming','completed','cancelled'] as const).map(k => <Button key={k} role="tab" aria-selected={tab===k} variant={tab===k ? 'default' : 'ghost'} onClick={() => setTab(k)} className="capitalize">{k} <span className="opacity-70">{bookings.filter(b=>group(b)===k).length}</span></Button>)}</div>
    <div className="mt-6 space-y-4">{list.length === 0 ? <div className="py-16 text-center"><Ticket className="mx-auto size-12 text-muted-foreground"/><h2 className="mt-4 text-2xl">No {tab} trips on this page</h2><p className="mt-2 text-muted-foreground">Your bookings will appear here.</p><Button asChild className="mt-6"><Link to="/">Find your next journey <ArrowRight /></Link></Button></div> : list.map(b => <article key={b.id} className="overflow-hidden rounded-lg border bg-card"><div className="flex flex-wrap items-center justify-between gap-2 border-b bg-secondary px-5 py-3"><span className="flex items-center gap-2 text-sm font-semibold"><BusFront className="size-4"/>{b.trips.operators?.name}</span><span className="text-xs font-semibold">{b.payment_status === 'paid' ? 'Payment confirmed' : b.payment_status === 'refunded' ? 'Marked refunded' : 'Payment pending'}</span></div><div className="grid gap-5 p-5 md:grid-cols-[1fr_auto]"><div><h2 className="text-2xl">{b.trips.origin} → {b.trips.destination}</h2><p className="mt-2 flex items-center gap-2 text-sm"><CalendarDays className="size-4"/>{day(b.trips.depart_at)} · {time(b.trips.depart_at)} departure</p><p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><MapPin className="size-4"/>{b.pickup?.name ?? 'Main station'} → {b.dropoff?.name ?? b.trips.destination}</p><p className="mt-3 text-sm">Seats <strong>{b.seat_numbers.join(', ') || `${b.seats} assigned by operator`}</strong> · Ref <strong>{b.ticket_code}</strong></p>{tab==='upcoming' && new Date(b.trips.depart_at).getTime()-Date.now() < 86400000 && <p className="mt-3 text-sm font-semibold text-accent">Departure reminder · {day(b.trips.depart_at)} at {time(b.trips.depart_at)}</p>}</div><div className="flex flex-wrap items-center gap-2 md:flex-col md:items-end"><strong>{kwacha(b.total)}</strong><Button asChild><Link to="/ticket/$code" params={{code:b.ticket_code}}>View ticket <ArrowRight className="size-4"/></Link></Button>{tab==='upcoming' && <Button asChild variant="outline"><Link to="/ticket/$code" params={{code:b.ticket_code}} search={{tracking:true}}><MapPin className="size-4"/> Track bus</Link></Button>}</div></div></article>)}</div>
    <div className="mt-6 flex items-center justify-between"><Button variant="outline" disabled={page===0} onClick={()=>setPage(page-1)}><ChevronLeft/> Previous</Button><span className="text-sm text-muted-foreground">Page {page+1}</span><Button variant="outline" disabled={bookings.length<50} onClick={()=>setPage(page+1)}>Next <ChevronRight/></Button></div>
  </main>;
}
