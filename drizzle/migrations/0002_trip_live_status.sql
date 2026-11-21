alter table public.trips add column bus_type text not null default 'Standard';
alter table public.trips add column live_status text not null default 'on_time';
alter table public.trips add column delay_minutes int not null default 0;

drop function public.search_trips(text, text, date);
create function public.search_trips(_from text, _to text, _date date)
returns table (id uuid, operator_name text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, price numeric, bus_name text, bus_type text, seats_left int)
language sql stable security definer set search_path = public as $$
  select t.id, o.name, t.origin, t.destination, t.depart_at, t.eta_at, t.price, t.bus_name, t.bus_type, public.seats_left(t.id)
  from public.trips t join public.operators o on o.id = t.operator_id
  where o.approved and t.status = 'scheduled' and t.depart_at > now()
    and (coalesce(_from,'') = '' or t.origin ilike '%' || _from || '%')
    and (coalesce(_to,'') = '' or t.destination ilike '%' || _to || '%')
    and (_date is null or (t.depart_at at time zone 'Africa/Lusaka')::date = _date)
  order by t.depart_at limit 100
$$;
grant execute on function public.search_trips(text, text, date) to anon, authenticated;

drop function public.get_ticket(text);
create function public.get_ticket(_code text)
returns table (ticket_code text, passenger_name text, seats int, total numeric, payment_method text, payment_status text, status text,
  operator_name text, operator_phone text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, bus_name text, bus_type text,
  live_status text, delay_minutes int, pickup text, pickup_time timestamptz, dropoff text)
language sql stable security definer set search_path = public as $$
  select b.ticket_code, b.passenger_name, b.seats, b.total, b.payment_method, b.payment_status, b.status,
    o.name, o.phone, t.origin, t.destination, t.depart_at, t.eta_at, t.bus_name, t.bus_type, t.live_status, t.delay_minutes, p.name, p.stop_time, d.name
  from public.bus_bookings b join public.trips t on t.id = b.trip_id join public.operators o on o.id = t.operator_id
  left join public.trip_stops p on p.id = b.pickup_stop_id left join public.trip_stops d on d.id = b.dropoff_stop_id
  where b.ticket_code = upper(trim(_code))
$$;
grant execute on function public.get_ticket(text) to anon, authenticated;