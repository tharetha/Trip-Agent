create table public.operators (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.operator_members (
  user_id uuid not null,
  operator_id uuid not null references public.operators(id) on delete cascade,
  primary key (user_id, operator_id)
);
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operators(id) on delete cascade,
  origin text not null,
  destination text not null,
  depart_at timestamptz not null,
  eta_at timestamptz not null,
  price numeric(10,2) not null,
  seats_total int not null default 60,
  bus_name text,
  status text not null default 'scheduled',
  created_at timestamptz not null default now()
);
create table public.trip_stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null check (kind in ('pickup','dropoff')),
  name text not null,
  stop_time timestamptz
);
create table public.bus_bookings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  ticket_code text not null unique,
  passenger_name text not null,
  phone text not null,
  seats int not null check (seats between 1 and 10),
  pickup_stop_id uuid references public.trip_stops(id) on delete set null,
  dropoff_stop_id uuid references public.trip_stops(id) on delete set null,
  total numeric(10,2) not null,
  payment_method text not null,
  payment_ref text,
  payment_status text not null default 'pending',
  status text not null default 'booked',
  created_at timestamptz not null default now()
);

grant select on public.operators, public.trips, public.trip_stops to anon;
grant select, insert, update on public.operators to authenticated;
grant select on public.operator_members to authenticated;
grant select, insert, update, delete on public.trips, public.trip_stops to authenticated;
grant select, update on public.bus_bookings to authenticated;
grant all on public.operators, public.operator_members, public.trips, public.trip_stops, public.bus_bookings to service_role;

alter table public.operators enable row level security;
alter table public.operator_members enable row level security;
alter table public.trips enable row level security;
alter table public.trip_stops enable row level security;
alter table public.bus_bookings enable row level security;

create or replace function public.is_operator_member(_op uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.operator_members where user_id = auth.uid() and operator_id = _op)
$$;
create or replace function public.is_trip_member(_trip uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trips t join public.operator_members m on m.operator_id = t.operator_id
                 where t.id = _trip and m.user_id = auth.uid())
$$;
create or replace function public.operator_approved(_op uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select approved from public.operators where id = _op), false)
$$;

create policy "public approved operators" on public.operators for select to anon, authenticated using (approved);
create policy "members see operator" on public.operators for select to authenticated using (public.is_operator_member(id));
create policy "admin all operators" on public.operators for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

create policy "own memberships" on public.operator_members for select to authenticated using (user_id = auth.uid());

create policy "public trips" on public.trips for select to anon, authenticated using (public.operator_approved(operator_id));
create policy "members trips select" on public.trips for select to authenticated using (public.is_operator_member(operator_id));
create policy "members trips insert" on public.trips for insert to authenticated with check (public.is_operator_member(operator_id));
create policy "members trips update" on public.trips for update to authenticated using (public.is_operator_member(operator_id)) with check (public.is_operator_member(operator_id));
create policy "members trips delete" on public.trips for delete to authenticated using (public.is_operator_member(operator_id));
create policy "admin trips" on public.trips for select to authenticated using (public.has_role(auth.uid(),'admin'));

create policy "public stops" on public.trip_stops for select to anon, authenticated using (exists (select 1 from public.trips t where t.id = trip_id and public.operator_approved(t.operator_id)));
create policy "members stops select" on public.trip_stops for select to authenticated using (public.is_trip_member(trip_id));
create policy "members stops insert" on public.trip_stops for insert to authenticated with check (public.is_trip_member(trip_id));
create policy "members stops update" on public.trip_stops for update to authenticated using (public.is_trip_member(trip_id));
create policy "members stops delete" on public.trip_stops for delete to authenticated using (public.is_trip_member(trip_id));

create policy "members bookings select" on public.bus_bookings for select to authenticated using (public.is_trip_member(trip_id));
create policy "members bookings update" on public.bus_bookings for update to authenticated using (public.is_trip_member(trip_id)) with check (public.is_trip_member(trip_id));
create policy "admin bookings" on public.bus_bookings for select to authenticated using (public.has_role(auth.uid(),'admin'));

create or replace function public.register_operator(_name text, _phone text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.operator_members where user_id = auth.uid()) then raise exception 'Already registered'; end if;
  insert into public.operators (name, phone) values (_name, _phone) returning id into _id;
  insert into public.operator_members (user_id, operator_id) values (auth.uid(), _id);
  return _id;
end $$;
revoke execute on function public.register_operator(text, text) from anon;
grant execute on function public.register_operator(text, text) to authenticated;

create or replace function public.seats_left(_trip uuid)
returns int language sql stable security definer set search_path = public as $$
  select t.seats_total - coalesce((select sum(seats) from public.bus_bookings b where b.trip_id = t.id and b.status <> 'cancelled'),0)::int
  from public.trips t where t.id = _trip
$$;
grant execute on function public.seats_left(uuid) to anon, authenticated;

create or replace function public.search_trips(_from text, _to text, _date date)
returns table (id uuid, operator_name text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, price numeric, bus_name text, seats_left int)
language sql stable security definer set search_path = public as $$
  select t.id, o.name, t.origin, t.destination, t.depart_at, t.eta_at, t.price, t.bus_name, public.seats_left(t.id)
  from public.trips t join public.operators o on o.id = t.operator_id
  where o.approved and t.status = 'scheduled' and t.depart_at > now()
    and (coalesce(_from,'') = '' or t.origin ilike '%' || _from || '%')
    and (coalesce(_to,'') = '' or t.destination ilike '%' || _to || '%')
    and (_date is null or (t.depart_at at time zone 'Africa/Lusaka')::date = _date)
  order by t.depart_at limit 100
$$;
grant execute on function public.search_trips(text, text, date) to anon, authenticated;

create or replace function public.book_trip(_trip uuid, _name text, _phone text, _seats int, _pickup uuid, _dropoff uuid, _method text, _ref text)
returns text language plpgsql security definer set search_path = public as $$
declare _price numeric; _code text; _left int;
begin
  select t.price into _price from public.trips t join public.operators o on o.id = t.operator_id
    where t.id = _trip and o.approved and t.status = 'scheduled' and t.depart_at > now() for update of t;
  if _price is null then raise exception 'Trip not available'; end if;
  if _seats < 1 or _seats > 10 then raise exception 'Choose 1 to 10 seats'; end if;
  if _method not in ('airtel','mtn','zamtel','cash') then raise exception 'Invalid payment method'; end if;
  if length(trim(_name)) = 0 or length(trim(_phone)) < 9 then raise exception 'Name and phone required'; end if;
  if _pickup is not null and not exists (select 1 from public.trip_stops where id = _pickup and trip_id = _trip and kind = 'pickup') then raise exception 'Invalid pick-up'; end if;
  if _dropoff is not null and not exists (select 1 from public.trip_stops where id = _dropoff and trip_id = _trip and kind = 'dropoff') then raise exception 'Invalid drop-off'; end if;
  _left := public.seats_left(_trip);
  if _left < _seats then raise exception 'Only % seats left', _left; end if;
  _code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.bus_bookings (trip_id, ticket_code, passenger_name, phone, seats, pickup_stop_id, dropoff_stop_id, total, payment_method, payment_ref)
  values (_trip, _code, trim(_name), trim(_phone), _seats, _pickup, _dropoff, _price * _seats, _method, nullif(trim(coalesce(_ref,'')),''));
  return _code;
end $$;
grant execute on function public.book_trip(uuid, text, text, int, uuid, uuid, text, text) to anon, authenticated;

create or replace function public.get_ticket(_code text)
returns table (ticket_code text, passenger_name text, seats int, total numeric, payment_method text, payment_status text, status text,
  operator_name text, operator_phone text, origin text, destination text, depart_at timestamptz, eta_at timestamptz, bus_name text, pickup text, pickup_time timestamptz, dropoff text)
language sql stable security definer set search_path = public as $$
  select b.ticket_code, b.passenger_name, b.seats, b.total, b.payment_method, b.payment_status, b.status,
    o.name, o.phone, t.origin, t.destination, t.depart_at, t.eta_at, t.bus_name, p.name, p.stop_time, d.name
  from public.bus_bookings b join public.trips t on t.id = b.trip_id join public.operators o on o.id = t.operator_id
  left join public.trip_stops p on p.id = b.pickup_stop_id left join public.trip_stops d on d.id = b.dropoff_stop_id
  where b.ticket_code = upper(trim(_code))
$$;
grant execute on function public.get_ticket(text) to anon, authenticated;