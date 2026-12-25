-- Transport 2.0, part 1: tables, geometry, trip engine.
-- Buses, routes, stops, drivers, students and allotments stay in their existing tables; everything here only refers to them.
-- No table below is readable by a browser role. The portal goes through the RPCs in part 2, bus devices and parents through the
-- transport-api edge function, which holds the only role that may call their RPCs.
begin;

-- ---------------------------------------------------------------------
-- Additions to existing tables
-- ---------------------------------------------------------------------
alter table public.school_transport_buses add column if not exists bus_number text check (bus_number is null or length(btrim(bus_number)) between 1 and 20);

alter table public.school_bus_gps_devices drop constraint if exists school_bus_gps_devices_protocol_type_check;
alter table public.school_bus_gps_devices add constraint school_bus_gps_devices_protocol_type_check
 check (protocol_type in ('http_json','vendor_cloud','gt06_tcp','tk103_tcp','custom_gateway','radx_phone'));
alter table public.school_bus_gps_devices drop constraint if exists school_bus_gps_devices_integration_mode_check;
alter table public.school_bus_gps_devices add constraint school_bus_gps_devices_integration_mode_check
 check (integration_mode in ('device_webhook','vendor_cloud','tcp_gateway','custom_gateway','radx_app'));

alter table public.school_bus_gps_positions add column if not exists accuracy_m numeric(7,1);
alter table public.school_bus_gps_positions drop constraint if exists school_bus_gps_positions_source_check;
alter table public.school_bus_gps_positions add constraint school_bus_gps_positions_source_check check (source in ('device','manual_test','phone'));
-- A phone that lost its connection after sending repeats the same positions. They are stored once.
create unique index if not exists school_bus_gps_positions_phone_once on public.school_bus_gps_positions(device_id, recorded_at) where source = 'phone';

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.transport_settings (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 qr_token text not null unique default encode(extensions.gen_random_bytes(18),'hex'),
 timezone text not null default 'Asia/Kolkata',
 moving_seconds integer not null default 10 check (moving_seconds between 5 and 120),
 idle_seconds integer not null default 60 check (idle_seconds between 15 and 600),
 stop_radius_m integer not null default 150 check (stop_radius_m between 50 and 500),
 deviation_m integer not null default 500 check (deviation_m between 150 and 3000),
 delay_minutes integer not null default 10 check (delay_minutes between 3 and 60),
 gps_lost_minutes integer not null default 5 check (gps_lost_minutes between 2 and 30),
 near_minutes integer not null default 10 check (near_minutes between 2 and 30),
 share_driver_phone boolean not null default false,
 school_lat numeric check (school_lat between -90 and 90), school_lng numeric check (school_lng between -180 and 180),
 updated_at timestamptz not null default now(),
 check ((school_lat is null) = (school_lng is null))
);
create table if not exists public.transport_trip_schedules (
 id uuid primary key default gen_random_uuid(), school_id text not null, bus_id uuid not null,
 direction text not null check (direction in ('morning','evening')),
 start_time time not null, end_time time not null check (end_time > start_time),
 weekdays smallint[] not null default '{1,2,3,4,5,6}' check (weekdays <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(weekdays) > 0),
 created_at timestamptz not null default now(),
 unique (bus_id, direction, start_time),
 foreign key (school_id, bus_id) references public.school_transport_buses(school_id, id) on update cascade on delete cascade
);
create index if not exists transport_trip_schedules_school_idx on public.transport_trip_schedules(school_id, bus_id);

create table if not exists public.transport_device_codes (
 id uuid primary key default gen_random_uuid(), school_id text not null, bus_id uuid not null,
 code_hash text not null unique, replaces boolean not null default false,
 expires_at timestamptz not null, used_at timestamptz, cancelled_at timestamptz, created_by uuid not null, created_at timestamptz not null default now(),
 foreign key (school_id, bus_id) references public.school_transport_buses(school_id, id) on update cascade on delete cascade
);
create index if not exists transport_device_codes_bus_idx on public.transport_device_codes(school_id, bus_id, created_at desc);

create table if not exists public.transport_devices (
 id uuid primary key default gen_random_uuid(), school_id text not null, bus_id uuid not null,
 gps_device_id uuid references public.school_bus_gps_devices(id) on delete set null,
 token_hash text not null unique, status text not null default 'active' check (status in ('active','revoked','replaced')),
 platform text, model text, app_version text, activated_at timestamptz not null default now(),
 last_sync_at timestamptz, last_fix_at timestamptz, battery smallint check (battery between 0 and 100), charging boolean,
 queued integer not null default 0, gps_state text, network text, background boolean not null default false,
 ended_at timestamptz, ended_by uuid, end_reason text,
 foreign key (school_id, bus_id) references public.school_transport_buses(school_id, id) on update cascade on delete cascade
);
create unique index if not exists transport_devices_one_active on public.transport_devices(bus_id) where status = 'active';
create index if not exists transport_devices_school_idx on public.transport_devices(school_id, bus_id, activated_at desc);

create table if not exists public.transport_trips (
 id uuid primary key default gen_random_uuid(), school_id text not null, bus_id uuid not null,
 route_id uuid not null, route_name text not null,
 schedule_id uuid references public.transport_trip_schedules(id) on delete set null,
 direction text not null check (direction in ('morning','evening')), trip_date date not null,
 status text not null default 'running' check (status in ('running','completed')), started_by text not null check (started_by in ('schedule','driver')),
 started_at timestamptz not null, ended_at timestamptz, end_reason text check (end_reason in ('arrived','driver','timeout')),
 planned_end timestamptz,
 last_lat numeric, last_lng numeric, last_at timestamptz, last_speed numeric, last_heading smallint,
 eta_at timestamptz, delay_minutes integer, delay_told integer not null default 0,
 off_since timestamptz, deviating boolean not null default false, gps_lost boolean not null default false,
 channel text not null default encode(extensions.gen_random_bytes(16),'hex'),
 foreign key (school_id, bus_id) references public.school_transport_buses(school_id, id) on update cascade on delete cascade
);
create unique index if not exists transport_trips_one_running on public.transport_trips(bus_id) where status = 'running';
create unique index if not exists transport_trips_schedule_day on public.transport_trips(schedule_id, trip_date) where schedule_id is not null;
create index if not exists transport_trips_bus_idx on public.transport_trips(school_id, bus_id, started_at desc);
create index if not exists transport_trips_route_idx on public.transport_trips(route_id, direction, started_at desc);

-- The stops as they were when the trip began. stop_key is the stop id, or 'school'.
create table if not exists public.transport_trip_stops (
 trip_id uuid not null references public.transport_trips(id) on delete cascade, seq integer not null,
 stop_key text not null, name text not null, lat numeric, lng numeric, planned_at timestamptz,
 arrived_at timestamptz, departed_at timestamptz, passed boolean not null default false,
 eta timestamptz, eta_basis text check (eta_basis in ('history','speed')), near_told boolean not null default false,
 primary key (trip_id, seq), unique (trip_id, stop_key)
);
-- The road a bus really drove on a complete trip. Used for the line on the map, distances and deviation alerts.
create table if not exists public.transport_route_paths (
 route_id uuid not null references public.school_transport_routes(id) on delete cascade, direction text not null check (direction in ('morning','evening')),
 school_id text not null, trip_id uuid references public.transport_trips(id) on delete set null, learned_at timestamptz not null default now(),
 points jsonb not null,  -- [[lat, lng, metres from the start], ...]
 marks jsonb not null,   -- {stop_key: metres from the start}
 primary key (route_id, direction)
);
create table if not exists public.transport_events (
 id bigint generated always as identity primary key, school_id text not null, bus_id uuid not null, trip_id uuid references public.transport_trips(id) on delete cascade,
 kind text not null, at timestamptz not null, detail jsonb not null default '{}', dedupe text unique, created_at timestamptz not null default now(),
 foreign key (school_id, bus_id) references public.school_transport_buses(school_id, id) on update cascade on delete cascade
);
create index if not exists transport_events_bus_idx on public.transport_events(school_id, at desc);

create table if not exists public.transport_parents (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 phone text not null, password_hash text, status text not null default 'invited' check (status in ('invited','active','revoked')),
 failed integer not null default 0, locked_until timestamptz, activated_at timestamptz, last_seen_at timestamptz, created_at timestamptz not null default now(),
 unique (school_id, phone)
);
create table if not exists public.transport_parent_codes (
 id uuid primary key default gen_random_uuid(), parent_id uuid not null references public.transport_parents(id) on delete cascade,
 code_hash text not null, expires_at timestamptz not null, used_at timestamptz, cancelled_at timestamptz,
 created_by uuid not null, created_at timestamptz not null default now()
);
create unique index if not exists transport_parent_codes_one_open on public.transport_parent_codes(parent_id) where used_at is null and cancelled_at is null;
create table if not exists public.transport_parent_sessions (
 id uuid primary key default gen_random_uuid(), parent_id uuid not null references public.transport_parents(id) on delete cascade,
 token_hash text not null unique, user_agent text, created_at timestamptz not null default now(), last_used_at timestamptz not null default now(),
 expires_at timestamptz not null default now() + interval '180 days', push jsonb
);
create index if not exists transport_parent_sessions_parent_idx on public.transport_parent_sessions(parent_id);
create table if not exists public.transport_notifications (
 id bigint generated always as identity primary key, parent_id uuid not null references public.transport_parents(id) on delete cascade,
 trip_id uuid references public.transport_trips(id) on delete cascade, kind text not null, title text not null, body text not null, student_ids text[] not null default '{}',
 at timestamptz not null default now(), read_at timestamptz, push_status text not null default 'queued' check (push_status in ('queued','sending','sent','none')),
 dedupe text not null, unique (parent_id, dedupe)
);
create index if not exists transport_notifications_parent_idx on public.transport_notifications(parent_id, at desc);
create index if not exists transport_notifications_queue_idx on public.transport_notifications(id) where push_status = 'queued';
create table if not exists public.transport_rate_limits (key text not null, slot timestamptz not null, hits integer not null default 1, primary key (key, slot));

do $$ declare t text; begin
 foreach t in array array['transport_settings','transport_trip_schedules','transport_device_codes','transport_devices','transport_trips','transport_trip_stops','transport_route_paths','transport_events','transport_parents','transport_parent_codes','transport_parent_sessions','transport_notifications','transport_rate_limits'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from anon, authenticated', t);
 end loop;
end $$;

-- ---------------------------------------------------------------------
-- Geometry
-- ---------------------------------------------------------------------
create or replace function private.tp_metres(a_lat float8, a_lng float8, b_lat float8, b_lng float8)
returns float8 language sql immutable set search_path = '' as $$
 select 12742000 * asin(least(1, sqrt(sin(radians(b_lat - a_lat) / 2) ^ 2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(radians(b_lng - a_lng) / 2) ^ 2)));
$$;
/** Metres from a place to the straight piece between two others, and how far along the piece (0 to 1) the nearest point is. */
create or replace function private.tp_piece(p_lat float8, p_lng float8, a_lat float8, a_lng float8, b_lat float8, b_lng float8, out metres float8, out part float8)
language plpgsql immutable set search_path = '' as $$
declare k float8 := cos(radians(p_lat)); ax float8 := (a_lng - p_lng) * k; ay float8 := a_lat - p_lat; dx float8 := (b_lng - a_lng) * k; dy float8 := b_lat - a_lat; l float8 := dx * dx + dy * dy;
begin
 part := case when l = 0 then 0 else greatest(0, least(1, -(ax * dx + ay * dy) / l)) end;
 metres := sqrt((ax + part * dx) ^ 2 + (ay + part * dy) ^ 2) * 111194.93;
end; $$;
/** The nearest point of a learned path between two distances from its start. */
create or replace function private.tp_on_path(p_points jsonb, p_lat float8, p_lng float8, p_from float8, p_to float8, out metres float8, out along float8)
language sql immutable set search_path = '' as $$
 select q.metres, a_m + q.part * (b_m - a_m) from (
  select (x->>0)::float8 a_lat, (x->>1)::float8 a_lng, (x->>2)::float8 a_m, lead((x->>0)::float8) over w b_lat, lead((x->>1)::float8) over w b_lng, lead((x->>2)::float8) over w b_m
  from jsonb_array_elements(p_points) with ordinality e(x, n) window w as (order by n)) s
 cross join lateral private.tp_piece(p_lat, p_lng, a_lat, a_lng, b_lat, b_lng) q
 where b_lat is not null and b_m >= p_from and a_m <= p_to order by q.metres limit 1;
$$;

-- ---------------------------------------------------------------------
-- People: a parent is linked to a student only by a mobile number in the student's own admission record
-- ---------------------------------------------------------------------
create or replace function private.tp_contacts(d jsonb)
returns table(relation text, name text, phone text) language sql immutable set search_path = '' as $$
 select v.relation, nullif(btrim(d->>v.n), ''), private.sms_normalize_phone(coalesce(nullif(d->>v.a, ''), d->>v.b))
 from (values ('Father','father_name','father_phone','father_mobile'), ('Mother','mother_name','mother_phone','mother_mobile'), ('Guardian','guardian_name','guardian_phone','guardian_mobile')) v(relation, n, a, b)
 where private.sms_normalize_phone(coalesce(nullif(d->>v.a, ''), d->>v.b)) is not null;
$$;
/** Students of a school who have this number as a parent or guardian and are still at the school. */
create or replace function private.tp_children(p_school_id text, p_phone text)
returns setof public.school_people language sql stable security definer set search_path = '' as $$
 select s.* from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and private.sub_person_counts(s.details)
  and exists (select 1 from private.tp_contacts(s.details) c where c.phone = p_phone);
$$;
create or replace function private.tp_settings(p_school_id text)
returns public.transport_settings language plpgsql security definer set search_path = '' as $$
declare r public.transport_settings;
begin
 select * into r from public.transport_settings where school_id = p_school_id;
 if not found then
  insert into public.transport_settings(school_id) values (p_school_id) on conflict do nothing;
  select * into r from public.transport_settings where school_id = p_school_id;
 end if;
 return r;
end; $$;
create or replace function private.tp_bus_label(b public.school_transport_buses)
returns text language sql immutable set search_path = '' as $$ select coalesce('Bus '||nullif(btrim(b.bus_number), ''), b.registration_number); $$;
create or replace function private.tp_clock(p_at timestamptz, p_tz text)
returns text language sql stable set search_path = '' as $$ select ltrim(to_char(p_at at time zone p_tz, 'HH12:MI am'), '0'); $$;

-- ---------------------------------------------------------------------
-- Events and what parents hear about them
-- ---------------------------------------------------------------------
create or replace function private.tp_event(p_trip public.transport_trips, p_kind text, p_at timestamptz, p_detail jsonb default '{}', p_dedupe text default null)
returns void language sql security definer set search_path = '' as $$
 insert into public.transport_events(school_id, bus_id, trip_id, kind, at, detail, dedupe) values (p_trip.school_id, p_trip.bus_id, p_trip.id, p_kind, p_at, p_detail, p_dedupe) on conflict (dedupe) do nothing;
$$;
/** Tells the parents of this bus, or only those whose child uses one stop. Old news from a phone that was offline is not sent. */
create or replace function private.tp_tell(p_trip public.transport_trips, p_kind text, p_at timestamptz, p_title text, p_body text, p_stop text default null, p_key text default '')
returns void language sql security definer set search_path = '' as $$
 insert into public.transport_notifications(parent_id, trip_id, kind, title, body, student_ids, dedupe)
 select p.id, p_trip.id, p_kind, p_title, p_body, array_agg(distinct s.person_id), p_trip.id::text||':'||p_kind||':'||p_key
 from public.school_transport_allotments a
 join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id and private.sub_person_counts(s.details)
 cross join lateral private.tp_contacts(s.details) c
 join public.transport_parents p on p.school_id = a.school_id and p.phone = c.phone and p.status = 'active'
 where p_at > now() - interval '10 minutes' and a.school_id = p_trip.school_id and a.bus_id = p_trip.bus_id and a.status = 'active'
  and a.start_date <= p_trip.trip_date and (a.end_date is null or a.end_date >= p_trip.trip_date) and (p_stop is null or a.pickup_stop_id::text = p_stop)
 group by p.id on conflict (parent_id, dedupe) do nothing;
$$;

-- ---------------------------------------------------------------------
-- Trips
-- ---------------------------------------------------------------------
create or replace function private.tp_start(p_bus public.school_transport_buses, p_direction text, p_at timestamptz, p_schedule public.transport_trip_schedules, p_by text)
returns public.transport_trips language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings := private.tp_settings(p_bus.school_id); r public.school_transport_routes; t public.transport_trips; d date := (p_at at time zone cfg.timezone)::date; by_time boolean; n integer;
begin
 select * into r from public.school_transport_routes where school_id = p_bus.school_id and id = p_bus.route_id;
 insert into public.transport_trips(school_id, bus_id, route_id, route_name, schedule_id, direction, trip_date, started_by, started_at, planned_end)
 values (p_bus.school_id, p_bus.id, r.id, r.route_name, p_schedule.id, p_direction, d, p_by, p_at, (d + p_schedule.end_time) at time zone cfg.timezone) returning * into t;
 select bool_and(drop_time is not null), count(*) into by_time, n from public.school_transport_stops where school_id = r.school_id and route_id = r.id;
 insert into public.transport_trip_stops(trip_id, seq, stop_key, name, lat, lng, planned_at)
 select t.id, case when p_direction = 'morning' then row_number() over (order by s.stop_order)
   when by_time then 1 + row_number() over (order by s.drop_time, s.stop_order desc) else 1 + row_number() over (order by s.stop_order desc) end,
  s.id::text, s.stop_name, s.latitude, s.longitude, (d + case when p_direction = 'morning' then s.pickup_time else s.drop_time end) at time zone cfg.timezone
 from public.school_transport_stops s where s.school_id = r.school_id and s.route_id = r.id;
 insert into public.transport_trip_stops(trip_id, seq, stop_key, name, lat, lng, planned_at)
 values (t.id, case when p_direction = 'morning' then n + 1 else 1 end, 'school', 'School', cfg.school_lat, cfg.school_lng, (d + case when p_direction = 'morning' then p_schedule.end_time else p_schedule.start_time end) at time zone cfg.timezone);
 perform private.tp_event(t, 'trip_started', p_at, jsonb_build_object('direction', p_direction, 'by', p_by));
 perform private.tp_tell(t, 'trip_started', p_at, private.tp_bus_label(p_bus)||' has started', 'The '||p_direction||' trip started at '||private.tp_clock(p_at, cfg.timezone)||'.');
 return t;
end; $$;

/** Keeps the driven road of the first complete trip, so that later trips can be measured against it. */
create or replace function private.tp_learn(t public.transport_trips)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; pts jsonb := '[]'; la float8; ln float8; m float8 := 0; d float8; n integer := 0; v_marks jsonb;
begin
 if t.deviating or exists (select 1 from public.transport_route_paths where route_id = t.route_id and direction = t.direction)
  or exists (select 1 from public.transport_trip_stops where trip_id = t.id and arrived_at is null)
  or not exists (select 1 from public.school_transport_routes where id = t.route_id) then return; end if;
 for p in select latitude::float8 lat, longitude::float8 lng from public.school_bus_gps_positions
  where school_id = t.school_id and bus_id = t.bus_id and recorded_at between t.started_at and t.ended_at and coalesce(accuracy_m, 0) <= 50 order by recorded_at loop
  if la is not null then
   d := private.tp_metres(la, ln, p.lat, p.lng);
   if d < 25 then continue; end if;
   if d > 700 then return; end if;     -- a hole in the signal: this trip does not show the road
   m := m + d;
  end if;
  la := p.lat; ln := p.lng; n := n + 1; pts := pts || jsonb_build_array(jsonb_build_array(round(la::numeric, 6), round(ln::numeric, 6), round(m::numeric)));
  if n > 4000 then return; end if;
 end loop;
 if n < 10 then return; end if;
 select jsonb_object_agg(s.stop_key, round(q.along::numeric)) into v_marks from public.transport_trip_stops s cross join lateral private.tp_on_path(pts, s.lat, s.lng, 0, 1e9) q where s.trip_id = t.id;
 insert into public.transport_route_paths(route_id, direction, school_id, trip_id, points, marks) values (t.route_id, t.direction, t.school_id, t.id, pts, v_marks) on conflict do nothing;
end; $$;

create or replace function private.tp_finish(p_trip uuid, p_at timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; b public.school_transport_buses; tz text;
begin
 update public.transport_trips set status = 'completed', ended_at = greatest(p_at, started_at), end_reason = p_reason, eta_at = null, off_since = null, gps_lost = false where id = p_trip returning * into t;
 update public.transport_trip_stops set eta = null, eta_basis = null where trip_id = t.id;
 perform private.tp_event(t, 'trip_completed', p_at, jsonb_build_object('reason', p_reason, 'direction', t.direction));
 if p_reason = 'arrived' then
  begin perform private.tp_learn(t); exception when others then raise warning 'transport path not learned: %', sqlerrm; end;
  if t.direction = 'morning' then
   select * into b from public.school_transport_buses where id = t.bus_id; tz := (private.tp_settings(t.school_id)).timezone;
   perform private.tp_tell(t, 'trip_completed', p_at, private.tp_bus_label(b)||' reached school', 'Arrived at '||private.tp_clock(p_at, tz)||'.');
  end if;
 end if;
end; $$;

/**
 * Arrival estimates. They exist only while the bus itself reports: from the usual time between two stops (median of at least
 * three earlier trips) or, without that history, from the speed measured on this trip. Otherwise there is no estimate.
 */
create or replace function private.tp_estimate(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; path public.transport_route_paths; s record; last_stop record; first_at timestamptz; moved float8; v float8; here float8; d float8; total float8; med float8; clock_at timestamptz; basis text; v_basis text := 'history';
 from_key text; from_lat float8; from_lng float8; usual jsonb; first boolean := true;
begin
 select * into t from public.transport_trips where id = p_trip and status = 'running';
 if not found then return; end if;
 update public.transport_trip_stops set eta = null, eta_basis = null where trip_id = t.id and eta is not null;
 update public.transport_trips set eta_at = null where id = t.id;
 if t.last_at is null or t.last_at < now() - interval '3 minutes' then return; end if;
 select * into path from public.transport_route_paths where route_id = t.route_id and direction = t.direction;
 -- speed over the last ten minutes of this trip, waiting at stops included
 select min(recorded_at), sum(step) into first_at, moved from (select recorded_at, private.tp_metres(latitude, longitude, lead(latitude) over w, lead(longitude) over w) step
   from public.school_bus_gps_positions where school_id = t.school_id and bus_id = t.bus_id and recorded_at >= greatest(t.started_at, t.last_at - interval '10 minutes') and recorded_at <= t.last_at and coalesce(accuracy_m, 0) <= 100 window w as (order by recorded_at)) q;
 if t.last_at - first_at >= interval '2 minutes' and moved >= 300 then v := greatest(8, least(60, moved / extract(epoch from t.last_at - first_at) * 3.6)) / 3.6; end if;
 select jsonb_object_agg(a||'>'||b, secs) into usual from (
  select x.a, x.b, percentile_cont(0.5) within group (order by x.secs) secs from (
   select lag(ts.stop_key) over w a, ts.stop_key b, extract(epoch from ts.arrived_at - lag(ts.arrived_at) over w) secs
   from (select id from public.transport_trips where route_id = t.route_id and direction = t.direction and status = 'completed' and started_at > now() - interval '60 days' order by started_at desc limit 20) old
   join public.transport_trip_stops ts on ts.trip_id = old.id and ts.arrived_at is not null window w as (partition by old.id order by ts.arrived_at)) x
  where x.a is not null and x.secs > 0 group by x.a, x.b having count(*) >= 3) y;
 select * into last_stop from public.transport_trip_stops where trip_id = t.id and arrived_at is not null order by seq desc limit 1;
 from_lat := t.last_lat; from_lng := t.last_lng; from_key := last_stop.stop_key; clock_at := t.last_at;
 if path.route_id is not null then
  select q.along into here from private.tp_on_path(path.points, t.last_lat, t.last_lng, coalesce((path.marks->>from_key)::float8, 0) - 300, 1e9) q where q.metres < 400;
 end if;
 for s in select * from public.transport_trip_stops where trip_id = t.id and arrived_at is null and not passed and lat is not null and seq > coalesce(last_stop.seq, 0) order by seq loop
  -- metres still to drive to this stop
  if first and here is not null and path.marks ? s.stop_key then d := greatest(0, (path.marks->>s.stop_key)::float8 - here);
  elsif not first and path.marks ? s.stop_key and path.marks ? from_key then d := greatest(0, (path.marks->>s.stop_key)::float8 - (path.marks->>from_key)::float8);
  else d := private.tp_metres(from_lat, from_lng, s.lat, s.lng) * 1.3; end if;   -- roads are longer than the straight line
  med := (usual->>(from_key||'>'||s.stop_key))::float8;
  if med is not null and first then
   total := case when path.marks ? s.stop_key and path.marks ? from_key then (path.marks->>s.stop_key)::float8 - (path.marks->>from_key)::float8 else private.tp_metres(last_stop.lat, last_stop.lng, s.lat, s.lng) * 1.3 end;
   med := case when total > 50 then med * least(1.5, d / total) end;
  end if;
  if med is null then
   if v is null then exit; end if;
   med := d / v; v_basis := 'speed';
  end if;
  clock_at := clock_at + make_interval(secs => med);
  update public.transport_trip_stops set eta = greatest(clock_at, now()), eta_basis = v_basis where trip_id = t.id and seq = s.seq;
  first := false; from_key := s.stop_key; from_lat := s.lat; from_lng := s.lng;
 end loop;
 if not first then update public.transport_trips set eta_at = now() where id = t.id; end if;
end; $$;

/** How late the trip is, and the messages that depend on time. */
create or replace function private.tp_watch(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; cfg public.transport_settings; b public.school_transport_buses; s record; v_late integer;
begin
 select * into t from public.transport_trips where id = p_trip and status = 'running';
 if not found then return; end if;
 cfg := private.tp_settings(t.school_id); select * into b from public.school_transport_buses where id = t.bus_id;
 select ceil(extract(epoch from coalesce(x.eta, now()) - x.planned_at) / 60) into v_late from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is null and not x.passed and x.planned_at is not null order by x.seq limit 1;
 if v_late is null then select ceil(extract(epoch from x.arrived_at - x.planned_at) / 60) into v_late from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is not null and x.planned_at is not null order by x.seq desc limit 1; end if;
 v_late := greatest(0, v_late);
 update public.transport_trips set delay_minutes = v_late where id = t.id and delay_minutes is distinct from v_late;
 if v_late >= cfg.delay_minutes and v_late >= t.delay_told + 15 or (t.delay_told = 0 and v_late >= cfg.delay_minutes) then
  update public.transport_trips set delay_told = v_late where id = t.id;
  perform private.tp_event(t, 'delayed', now(), jsonb_build_object('minutes', v_late));
  perform private.tp_tell(t, 'delayed', now(), private.tp_bus_label(b)||' is running late', 'About '||v_late||' minutes behind the timetable.', null, v_late::text);
 end if;
 for s in update public.transport_trip_stops x set near_told = true where x.trip_id = t.id and not x.near_told and x.arrived_at is null and x.stop_key <> 'school' and x.eta <= now() + make_interval(mins => cfg.near_minutes) returning x.* loop
  perform private.tp_tell(t, 'near', now(), private.tp_bus_label(b)||' is near '||s.name, 'Expected at about '||private.tp_clock(s.eta, cfg.timezone)||'.', s.stop_key, s.stop_key);
 end loop;
end; $$;

/** Runs over new positions of one bus, oldest first: starts trips, marks stops, notices detours and the end of the trip. */
create or replace function private.tp_process(p_school_id text, p_bus_id uuid, p_ids bigint[])
returns void language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings; b public.school_transport_buses; t public.transport_trips; sch public.transport_trip_schedules; path public.transport_route_paths; p record; s record; prev record; hit public.transport_trip_stops; loc timestamp; dist float8; arrived integer; final_seq integer; from_m float8; off float8; touched uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('transport:'||p_bus_id::text, 0));
 cfg := private.tp_settings(p_school_id);
 select * into b from public.school_transport_buses where school_id = p_school_id and id = p_bus_id;
 for p in select id, latitude::float8 lat, longitude::float8 lng, speed_kph, heading, recorded_at, accuracy_m from public.school_bus_gps_positions where id = any(p_ids) order by recorded_at loop
  -- a trip that ran out of time while the phone was offline still takes its late positions
  select * into t from public.transport_trips where school_id = p_school_id and bus_id = p_bus_id and started_at <= p.recorded_at and (status = 'running' or (end_reason = 'timeout' and ended_at >= p.recorded_at)) order by started_at desc limit 1;
  select latitude::float8 lat, longitude::float8 lng, recorded_at into prev from public.school_bus_gps_positions where school_id = p_school_id and bus_id = p_bus_id and recorded_at < p.recorded_at and recorded_at >= p.recorded_at - interval '5 minutes' and coalesce(accuracy_m, 0) <= 100 order by recorded_at desc limit 1;
  if t.id is null then
   if b.status <> 'active' or coalesce(p.accuracy_m, 0) > 100 then continue; end if;
   if coalesce(p.speed_kph, 0) < 8 and (prev.lat is null or private.tp_metres(prev.lat, prev.lng, p.lat, p.lng) < 100) then continue; end if;
   loc := p.recorded_at at time zone cfg.timezone;
   select x.* into sch from public.transport_trip_schedules x where x.school_id = p_school_id and x.bus_id = p_bus_id and extract(isodow from loc)::smallint = any(x.weekdays)
     and loc between loc::date + x.start_time - interval '15 minutes' and loc::date + x.end_time
     and not exists (select 1 from public.transport_trips o where o.schedule_id = x.id and o.trip_date = loc::date) order by x.start_time limit 1;
   if sch.id is null then continue; end if;
   if exists (select 1 from public.transport_trips where bus_id = p_bus_id and status = 'running') then continue; end if;
   t := private.tp_start(b, sch.direction, p.recorded_at, sch, 'schedule');
  end if;
  if t.last_at is not null and p.recorded_at <= t.last_at then continue; end if;
  if t.gps_lost then perform private.tp_event(t, 'gps_back', p.recorded_at); end if;
  update public.transport_trips set last_lat = p.lat, last_lng = p.lng, last_at = p.recorded_at, last_speed = p.speed_kph, last_heading = p.heading, gps_lost = false where id = t.id returning * into t;
  touched := t.id;
  if coalesce(p.accuracy_m, 0) > 150 then continue; end if;     -- too vague to say which stop it is

  select count(*) filter (where arrived_at is not null), max(seq) into arrived, final_seq from public.transport_trip_stops where trip_id = t.id;
  hit := null;
  for s in select x.*, row_number() over (order by x.seq) n from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is null and not x.passed and x.lat is not null order by x.seq limit 3 loop
   -- the bus often begins where the trip ends, so the last stop counts only after an earlier one
   if s.seq = final_seq and arrived = 0 and exists (select 1 from public.transport_trip_stops x where x.trip_id = t.id and x.lat is not null and x.seq < final_seq) then continue; end if;
   if s.seq = final_seq and p.recorded_at < t.started_at + interval '3 minutes' then continue; end if;
   dist := case when prev.recorded_at >= p.recorded_at - interval '90 seconds' and (prev.recorded_at >= t.started_at or arrived = 0) then (private.tp_piece(s.lat, s.lng, prev.lat, prev.lng, p.lat, p.lng)).metres else private.tp_metres(p.lat, p.lng, s.lat, s.lng) end;
   if dist <= cfg.stop_radius_m then select * into hit from public.transport_trip_stops where trip_id = t.id and seq = s.seq; exit; end if;
  end loop;
  if hit.seq is not null then
   update public.transport_trip_stops set passed = true, eta = null where trip_id = t.id and seq < hit.seq and arrived_at is null;
   update public.transport_trip_stops set arrived_at = p.recorded_at, eta = null where trip_id = t.id and seq = hit.seq;
   perform private.tp_event(t, 'stop_reached', p.recorded_at, jsonb_build_object('stop', hit.name, 'seq', hit.seq));
   if hit.stop_key <> 'school' then perform private.tp_tell(t, 'stop_reached', p.recorded_at, private.tp_bus_label(b)||' is at '||hit.name, 'Reached at '||private.tp_clock(p.recorded_at, cfg.timezone)||'.', hit.stop_key, hit.stop_key); end if;
   if hit.seq = final_seq then perform private.tp_finish(t.id, p.recorded_at, 'arrived'); touched := null; continue; end if;
  else
   -- a stop first taken as passed can still be reached a little later
   update public.transport_trip_stops x set arrived_at = p.recorded_at where x.trip_id = t.id and x.passed and x.arrived_at is null and x.lat is not null and private.tp_metres(p.lat, p.lng, x.lat, x.lng) <= cfg.stop_radius_m;
  end if;
  update public.transport_trip_stops x set departed_at = p.recorded_at where x.trip_id = t.id and x.arrived_at is not null and x.departed_at is null and private.tp_metres(p.lat, p.lng, x.lat, x.lng) > cfg.stop_radius_m + 50;

  -- detours can be judged only against a road the bus has driven before, and only between stops
  if arrived > 0 then
   select * into path from public.transport_route_paths where route_id = t.route_id and direction = t.direction;
   if path.route_id is not null then
    off := (private.tp_on_path(path.points, p.lat, p.lng, 0, 1e9)).metres;
    if off > cfg.deviation_m then
     if t.off_since is null then update public.transport_trips set off_since = p.recorded_at where id = t.id;
     elsif not t.deviating and p.recorded_at - t.off_since >= interval '60 seconds' then
      update public.transport_trips set deviating = true where id = t.id;
      perform private.tp_event(t, 'deviation', p.recorded_at, jsonb_build_object('metres', round(off::numeric), 'lat', p.lat, 'lng', p.lng));
     end if;
    elsif off < cfg.deviation_m * 0.7 and t.off_since is not null then
     update public.transport_trips set off_since = null, deviating = false where id = t.id;
     if t.deviating then perform private.tp_event(t, 'deviation_over', p.recorded_at); end if;
    end if;
   end if;
  end if;
 end loop;
 if touched is not null then perform private.tp_estimate(touched); perform private.tp_watch(touched); end if;
 -- The signal carries no data. Whoever hears it asks the server again, which checks who they are.
 select * into t from public.transport_trips where school_id = p_school_id and bus_id = p_bus_id order by started_at desc limit 1;
 if t.status = 'running' or t.ended_at > now() - interval '5 minutes' then
  begin perform realtime.send('{}'::jsonb, 'moved', 'bus-'||t.channel, false); exception when others then null; end;
 end if;
end; $$;

create or replace function private.tp_on_positions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
 for r in select school_id, bus_id, array_agg(id) ids from fresh group by school_id, bus_id loop
  -- storing a position must never fail because of what is worked out from it
  begin perform private.tp_process(r.school_id, r.bus_id, r.ids); exception when others then raise warning 'transport trip not updated: %', sqlerrm; end;
 end loop;
 return null;
end; $$;
drop trigger if exists transport_on_positions on public.school_bus_gps_positions;
create trigger transport_on_positions after insert on public.school_bus_gps_positions referencing new table as fresh for each statement execute function private.tp_on_positions();

-- A changed route is another road.
create or replace function private.tp_on_stop_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 delete from public.transport_route_paths where route_id in (case when tg_op <> 'INSERT' then old.route_id end, case when tg_op <> 'DELETE' then new.route_id end);
 return null;
end; $$;
drop trigger if exists transport_on_stop_change on public.school_transport_stops;
create trigger transport_on_stop_change after insert or delete or update of latitude, longitude, stop_order, route_id on public.school_transport_stops for each row execute function private.tp_on_stop_change();

/** Every minute: what must be noticed although no position arrives. */
create or replace function private.tp_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; cfg public.transport_settings; r record;
begin
 for t in select * from public.transport_trips where status = 'running' loop
  begin
   perform pg_advisory_xact_lock(hashtextextended('transport:'||t.bus_id::text, 0));
   select * into t from public.transport_trips where id = t.id; if t.status <> 'running' then continue; end if;
   cfg := private.tp_settings(t.school_id);
   if now() > coalesce(t.planned_end + interval '60 minutes', t.started_at + interval '4 hours') and now() > t.started_at + interval '60 minutes' then perform private.tp_finish(t.id, now(), 'timeout'); continue; end if;
   if not t.gps_lost and coalesce(t.last_at, t.started_at) < now() - make_interval(mins => cfg.gps_lost_minutes) then
    update public.transport_trips set gps_lost = true where id = t.id;
    perform private.tp_event(t, 'gps_lost', now(), jsonb_build_object('last_at', t.last_at));
   end if;
   perform private.tp_estimate(t.id); perform private.tp_watch(t.id);
  exception when others then raise warning 'transport tick: %', sqlerrm; end;
 end loop;
 -- a planned trip that has not begun
 insert into public.transport_events(school_id, bus_id, kind, at, detail, dedupe)
 select x.school_id, x.bus_id, 'not_started', now(), jsonb_build_object('direction', x.direction, 'planned', to_char(x.start_time, 'HH24:MI')), 'late:'||x.id||':'||l.loc::date
 from public.transport_trip_schedules x join public.transport_settings c on c.school_id = x.school_id join public.school_transport_buses b on b.id = x.bus_id and b.status = 'active'
 cross join lateral (select now() at time zone c.timezone loc) l
 where extract(isodow from l.loc)::smallint = any(x.weekdays) and l.loc between l.loc::date + x.start_time + make_interval(mins => c.delay_minutes) and l.loc::date + x.end_time
  and not exists (select 1 from public.transport_trips o where o.bus_id = x.bus_id and o.trip_date = l.loc::date and o.direction = x.direction)
 on conflict (dedupe) do nothing;
 if extract(minute from now())::int = 7 then
  delete from public.transport_rate_limits where slot < now() - interval '1 day';
  delete from public.transport_parent_sessions where expires_at < now();
  delete from public.transport_notifications where at < now() - interval '90 days';
 end if;
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'tp\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
end $$;
do $$ begin
 if not exists (select 1 from cron.job where jobname = 'radx-transport-tick') then perform cron.schedule('radx-transport-tick', '* * * * *', 'select private.tp_tick();'); end if;
end $$;
commit;
