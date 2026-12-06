import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Camera, ShieldCheck, ScanLine, AlertCircle, CheckCircle2, X } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { qrToken } from '@/lib/customer-trips';
import { day, time } from '@/lib/bus';
const resultSchema = z.object({result:z.enum(['valid','boarded','invalid','wrong_trip','cancelled','unpaid','already_used','expired']),passenger:z.string().optional(),seat:z.number().optional(),reference:z.string().optional(),origin:z.string().optional(),destination:z.string().optional(),depart_at:z.string().optional(),used_at:z.string().optional()});
type ScanResult = z.infer<typeof resultSchema>;
const messages: Record<ScanResult['result'],string> = {valid:'Valid ticket — confirm passenger before boarding',boarded:'Boarded successfully',invalid:'Invalid ticket',wrong_trip:'This ticket is for a different trip',cancelled:'Cancelled ticket — do not board',unpaid:'Payment is not confirmed — do not board',already_used:'Already used — duplicate boarding blocked',expired:'Ticket has expired'};
export const Route = createFileRoute('/_authenticated/verify')({head:()=>({meta:[{title:'Verify boarding tickets — Trip Agent'},{name:'description',content:'Authorized bus staff can securely scan and verify individual boarding tickets.'},{property:'og:title',content:'Verify tickets — Trip Agent'},{property:'og:description',content:'Secure, single-use passenger boarding.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},{name:'robots',content:'noindex'}]}),component:Verify});
function Verify() {
 const [trip,setTrip]=useState(''); const [raw,setRaw]=useState(''); const [result,setResult]=useState<ScanResult|null>(null); const [error,setError]=useState(''); const [busy,setBusy]=useState(false); const [scanning,setScanning]=useState(false); const [identity,setIdentity]=useState(false);
 const video=useRef<HTMLVideoElement>(null); const controls=useRef<{stop:()=>void}|null>(null); const scanned=useRef(false); const verifying=useRef(false);
 const q=useQuery({queryKey:['boarding-trips'],queryFn:async()=>{const {data:u}=await supabase.auth.getUser();if(!u.user)throw new Error('Sign in required');const {data:m,error:me}=await supabase.from('operator_members').select('operator_id').eq('user_id',u.user.id);if(me)throw me;if(!m?.length)return [];const {data,error}=await supabase.from('trips').select('id,origin,destination,depart_at').in('operator_id',m.map(x=>x.operator_id)).order('depart_at',{ascending:false}).limit(200);if(error)throw error;return data;}});
 async function verify(value:string,board=false) {
   if(verifying.current)return;
   setError('');const token=qrToken(value);if(!token){setResult({result:'invalid'});return;}if(!trip)return;
   verifying.current=true;setBusy(true);setScanning(false);controls.current?.stop();
   try {const {data,error}=await supabase.rpc('verify_passenger_ticket',{_token:token,_trip:trip,_board:board});if(error)throw error;setResult(resultSchema.parse(data));setIdentity(false);}catch {setError('Verification could not be completed. Check your staff access and connection, then retry.');setResult(null);}finally{verifying.current=false;setBusy(false);}
 }
 useEffect(()=>{
   if(!scanning)return;let cancelled=false;scanned.current=false;
   import('@zxing/browser').then(async({BrowserQRCodeReader})=>{
     if(cancelled||!video.current)return;
     try {const c=await new BrowserQRCodeReader().decodeFromConstraints({video:{facingMode:{ideal:'environment'}},audio:false},video.current,(r,_e,c)=>{if(r&&!scanned.current){scanned.current=true;c.stop();setScanning(false);setRaw(r.getText());void verify(r.getText());}});if(cancelled)c.stop();else controls.current=c;}catch{if(!cancelled){setError('Camera unavailable. Allow camera access or enter the QR token below.');setScanning(false);}}
   }).catch(()=>{if(!cancelled){setError('Scanner could not load. Enter the QR token below.');setScanning(false);}});
   return()=>{cancelled=true;controls.current?.stop();controls.current=null;};
 // A trip change stops the current camera session and starts with its new trip context.
 },[scanning,trip]);
 const positive=result?.result==='valid'||result?.result==='boarded';
 return <main className="mx-auto max-w-2xl px-4 py-10"><Button asChild variant="ghost"><Link to="/operator">← Operator dashboard</Link></Button><p className="mt-6 flex items-center gap-2 text-sm font-semibold text-accent"><ShieldCheck className="size-4"/> AUTHORIZED BOARDING</p><h1 className="mt-2 text-3xl">Verify digital tickets</h1>
 {q.isLoading?<p className="mt-6">Loading assigned trips…</p>:q.isError?<p className="mt-6 text-destructive">Staff access could not be loaded. Please retry.</p>:!q.data?.length?<div className="mt-6 bg-secondary p-6"><h2 className="text-xl">Staff access required</h2><p className="mt-2 text-sm">Only members of the bus company operating the trip can verify tickets.</p></div>:<>
 <label className="mt-6 block text-sm font-semibold">Scheduled trip<select aria-label="Scheduled trip" disabled={busy} value={trip} onChange={e=>{setScanning(false);setTrip(e.target.value);setResult(null);setIdentity(false);setRaw('');}} className="input mt-2"><option value="">Choose your departure</option>{q.data.map(t=><option key={t.id} value={t.id}>{t.origin} → {t.destination} · {day(t.depart_at)} {time(t.depart_at)}</option>)}</select></label>
 <div className="mt-4 flex gap-2"><Button disabled={!trip||busy} onClick={()=>{setScanning(!scanning);setResult(null);setError('');}}>{scanning?<X/>:<Camera/>}{scanning?'Stop camera':'Scan QR'}</Button></div>
 {scanning&&<video ref={video} autoPlay playsInline muted aria-label="Ticket scanner camera" className="mt-4 aspect-square w-full rounded-lg bg-muted object-cover"/>}
 <form className="mt-6 space-y-3" onSubmit={e=>{e.preventDefault();void verify(raw);}}><label className="block text-sm font-semibold">QR token<textarea aria-label="QR token" disabled={busy||scanning} value={raw} onChange={e=>{setRaw(e.target.value);setResult(null);setIdentity(false);}} className="input mt-2 min-h-24 break-all" maxLength={100} required placeholder="TA1:…"/></label><Button variant="outline" disabled={!trip||busy||scanning||!raw} type="submit"><ScanLine/>{busy?'Checking…':'Check ticket'}</Button></form>
 {error&&<p role="alert" className="mt-6 text-sm text-destructive">{error}</p>}
 {result&&<section role="status" className={`mt-6 border-l-4 p-5 ${positive?'border-primary bg-secondary':'border-destructive bg-destructive/10'}`}><div className="flex items-start gap-3">{positive?<CheckCircle2 className="size-6 shrink-0 text-primary"/>:<AlertCircle className="size-6 shrink-0 text-destructive"/>}<h2 className="text-xl">{messages[result.result]}</h2></div>{result.passenger&&<dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-muted-foreground">Passenger</dt><dd className="font-bold">{result.passenger}</dd></div><div><dt className="text-muted-foreground">Seat</dt><dd className="font-bold">{result.seat}</dd></div><div><dt className="text-muted-foreground">Reference</dt><dd>{result.reference}</dd></div><div><dt className="text-muted-foreground">Route</dt><dd>{result.origin} → {result.destination}</dd></div></dl>}{result.result==='valid'&&<><label className="mt-5 flex items-center gap-2 text-sm"><input type="checkbox" checked={identity} onChange={e=>setIdentity(e.target.checked)}/> Passenger and selected trip match</label><Button className="mt-4" disabled={!identity||busy} onClick={()=>verify(raw,true)}>Confirm boarding</Button></>}{result.used_at&&<p className="mt-3 text-sm">Used {day(result.used_at)} at {time(result.used_at)}</p>}</section>}
 </>}
 </main>;
}
