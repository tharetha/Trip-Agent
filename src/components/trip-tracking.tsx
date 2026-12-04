import { MapPin } from 'lucide-react';
import { gpsIsFresh } from '@/lib/customer-trips';
import { time, liveLabel } from '@/lib/bus';
export function TripTracking({trip}:{trip:{gps_latitude:number|null;gps_longitude:number|null;gps_updated_at:string|null;live_status:string;eta_at:string;delay_minutes:number}}) {
 const lat=trip.gps_latitude,lon=trip.gps_longitude;
 const live=lat!==null&&lon!==null&&gpsIsFresh(trip.gps_updated_at);
 const eta=new Date(new Date(trip.eta_at).getTime()+trip.delay_minutes*60000).toISOString();
 const stages=['boarding','departed','arrived'];
 return <section id="tracking" className="mt-8 border-t pt-6"><h2 className="flex items-center gap-2 text-2xl"><MapPin/> Bus tracking</h2><p className="mt-2 text-sm">{liveLabel(trip.live_status)} · Operator ETA {time(eta)}{trip.delay_minutes>0?` · ${trip.delay_minutes} min delay`:''}</p><ol className="mt-4 grid grid-cols-3 gap-2 text-sm">{stages.map((s,i)=><li key={s} className={`border-t-2 pt-2 ${stages.indexOf(trip.live_status)>=i?'border-primary font-semibold':'border-border text-muted-foreground'}`}>{liveLabel(s)}</li>)}</ol>{live&&lat!==null&&lon!==null ? <><iframe title="Actual bus location" loading="lazy" className="mt-4 h-72 w-full rounded-lg border" src={`https://www.openstreetmap.org/export/embed.html?bbox=${lon-0.025},${lat-0.025},${lon+0.025},${lat+0.025}&layer=mapnik&marker=${lat},${lon}`}/><p className="mt-2 text-xs text-muted-foreground">GPS updated {time(trip.gps_updated_at)} · ETA provided by the operator.</p></>:<div className="mt-4 bg-secondary p-5"><p className="font-semibold">Live GPS tracking is currently unavailable</p><p className="mt-1 text-sm text-muted-foreground">{trip.gps_updated_at?'The last location is out of date.':'This operator has not connected GPS tracking.'} Departure, arrival and trip status are provided by the operator.</p></div>}</section>;
}
