alter table public.bus_bookings add column user_id uuid;
alter table public.bus_bookings add column seat_numbers int[] not null default '{}';
create index bus_bookings_user_idx on public.bus_bookings (user_id, created_at desc);
create index bus_bookings_trip_idx on public.bus_bookings (trip_id);
alter table public.trips add column seat_layout text not null default '2x2';

-- One row per occupied seat; the unique key makes double-booking a seat impossible.
create table public.booking_seats (
  trip_id uuid not null references public.trips(id) on delete cascade,
  seat_no int not null,
  booking_id uuid not null references public.bus_bookings(id) on delete cascade,
  primary key (trip_id, seat_no)
);
create index booking_seats_booking_idx on public.booking_seats (booking_id);
grant select on public.booking_seats to authenticated;
grant all on public.booking_seats to service_role;
alter table public.booking_seats enable row level security;
create policy "members see seats" on public.booking_seats for select to authenticated using (public.is_trip_member(trip_id));

-- Travellers can read their own bookings.
create policy "travellers own bookings" on public.bus_bookings for select to authenticated using (user_id = (select auth.uid()));

-- Release seats when a booking is cancelled.
create or replace function public.release_cancelled_seats()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    delete from public.booking_seats where booking_id = new.id;
  end if;
  return new;
end $$;
create trigger bus_bookings_release_seats after update of status on public.bus_bookings
  for each row execute function public.release_cancelled_seats();

create or replace function public.taken_seats(_trip uuid)
returns int[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(seat_no order by seat_no), '{}') from public.booking_seats where trip_id = _trip
$$;
grant execute on function public.taken_seats(uuid) to anon, authenticated;

create or replace function public.book_seats(_trip uuid, _name text, _phone text, _seats int[], _pickup uuid, _dropoff uuid, _method text, _ref text)
returns text language plpgsql security definer set search_path = public as $$
declare _price numeric; _total_seats int; _code text; _bid uuid; _n int; _s int;
begin
  if auth.uid() is null then raise exception 'Please sign in to book'; end if;
  select t.price, t.seats_total into _price, _total_seats from public.trips t join public.operators o on o.id = t.operator_id
    where t.id = _trip and o.approved and t.status = 'scheduled' and t.depart_at > now() for update of t;
  if _price is null then raise exception 'Trip not available'; end if;
  _n := coalesce(array_length(_seats, 1), 0);
  if _n < 1 or _n > 6 then raise exception 'Choose 1 to 6 seats'; end if;
  if (select count(distinct x) from unnest(_seats) x) <> _n then raise exception 'Duplicate seats selected'; end if;
  foreach _s in array _seats loop
    if _s < 1 or _s > _total_seats then raise exception 'Invalid seat %', _s; end if;
  end loop;
  if _method not in ('airtel','mtn','zamtel','cash') then raise exception 'Invalid payment method'; end if;
  if _method <> 'cash' and length(trim(coalesce(_ref,''))) < 4 then raise exception 'Enter your Mobile Money transaction ID'; end if;
  if length(trim(_name)) = 0 or length(trim(_phone)) < 9 then raise exception 'Name and phone required'; end if;
  if _pickup is not null and not exists (select 1 from public.trip_stops where id = _pickup and trip_id = _trip and kind = 'pickup') then raise exception 'Invalid pick-up'; end if;
  if _dropoff is not null and not exists (select 1 from public.trip_stops where id = _dropoff and trip_id = _trip and kind = 'dropoff') then raise exception 'Invalid drop-off'; end if;
  if exists (select 1 from public.booking_seats where trip_id = _trip and seat_no = any(_seats)) then
    raise exception 'Sorry, one of those seats was just taken. Please choose again.';
  end if;
  _code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.bus_bookings (trip_id, user_id, ticket_code, passenger_name, phone, seats, seat_numbers, pickup_stop_id, dropoff_stop_id, total, payment_method, payment_ref)
  values (_trip, auth.uid(), _code, trim(_name), trim(_phone), _n, _seats, _pickup, _dropoff, _price * _n, _method, nullif(trim(coalesce(_ref,'')),''))
  returning id into _bid;
  insert into public.booking_seats (trip_id, seat_no, booking_id) select _trip, x, _bid from unnest(_seats) x;
  return _code;
exception when unique_violation then
  raise exception 'Sorry, one of those seats was just taken. Please choose again.';
end $$;
revoke execute on function public.book_seats(uuid, text, text, int[], uuid, uuid, text, text) from public, anon;
grant execute on function public.book_seats(uuid, text, text, int[], uuid, uuid, text, text) to authenticated;

-- Old seat-count booking no longer allowed (bookings now need sign-in and seats).
revoke execute on function public.book_trip(uuid, text, text, int, uuid, uuid, text, text) from public, anon, authenticated;
comment on function public.book_trip(uuid, text, text, int, uuid, uuid, text, text) is 'DEPRECATED: replaced by book_seats';

-- Ticket now includes seat numbers.
drop function public.get_ticket(text);
create function public.get_ticket(_code text)
returns table (ticket_code text, passenger_name text, seats int, seat_numbers int[], total numeric, payment_method text, payment_status text, status text,
  operator_name text, operator_phone text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, bus_name text, bus_type text,
  live_status text, delay_minutes int, pickup text, pickup_time timestamptz, dropoff text)
language sql stable security definer set search_path = public as $$
  select b.ticket_code, b.passenger_name, b.seats, b.seat_numbers, b.total, b.payment_method, b.payment_status, b.status,
    o.name, o.phone, t.origin, t.destination, t.depart_at, t.eta_at, t.bus_name, t.bus_type, t.live_status, t.delay_minutes, p.name, p.stop_time, d.name
  from public.bus_bookings b join public.trips t on t.id = b.trip_id join public.operators o on o.id = t.operator_id
  left join public.trip_stops p on p.id = b.pickup_stop_id left join public.trip_stops d on d.id = b.dropoff_stop_id
  where b.ticket_code = upper(trim(_code))
$$;
grant execute on function public.get_ticket(text) to anon, authenticated;

-- Search results also return operator rating placeholder-free extras: pickup count and seat layout.
drop function public.search_trips(text, text, date);
create function public.search_trips(_from text, _to text, _date date)
returns table (id uuid, operator_name text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, price numeric, bus_name text, bus_type text, seats_left int, seats_total int, pickups text[], dropoffs text[])
language sql stable security definer set search_path = public as $$
  select t.id, o.name, t.origin, t.destination, t.depart_at, t.eta_at, t.price, t.bus_name, t.bus_type,
    t.seats_total - (select count(*) from public.booking_seats s where s.trip_id = t.id)::int, t.seats_total,
    coalesce((select array_agg(name order by stop_time) from public.trip_stops where trip_id = t.id and kind = 'pickup'), '{}'),
    coalesce((select array_agg(name order by stop_time) from public.trip_stops where trip_id = t.id and kind = 'dropoff'), '{}')
  from public.trips t join public.operators o on o.id = t.operator_id
  where o.approved and t.status = 'scheduled' and t.depart_at > now()
    and (coalesce(_from,'') = '' or t.origin ilike '%' || _from || '%')
    and (coalesce(_to,'') = '' or t.destination ilike '%' || _to || '%')
    and (_date is null or (t.depart_at at time zone 'Africa/Lusaka')::date = _date)
  order by t.depart_at limit 100
$$;
grant execute on function public.search_trips(text, text, date) to anon, authenticated;

create or replace function public.seats_left(_trip uuid)
returns int language sql stable security definer set search_path = public as $$
  select t.seats_total - (select count(*) from public.booking_seats s where s.trip_id = t.id)::int from public.trips t where t.id = _trip
$$;