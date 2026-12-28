-- Bus announcements. The trip engine of Transport 2.0 already knows the place, the stops and the arrival time of a bus; this file makes it
-- tell each parent in steps (about 5 minutes, very near, one minute, held up, arrived, left), and keeps poor GPS signals away from it.
-- The voice is made by the parent's own phone. Nothing here calls a paid service. Safe to run again.
begin;

-- ---------------------------------------------------------------------
-- 1. Additions to existing tables, and the school's own wording
-- ---------------------------------------------------------------------
do $$ begin
 -- only the first time, so that a school's later choice is never overwritten: the first message now comes 5 minutes before the bus, not 10
 if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'transport_settings' and column_name = 'very_near_minutes') then
  alter table public.transport_settings add column very_near_minutes integer not null default 2 check (very_near_minutes between 1 and 5);
  alter table public.transport_settings alter column near_minutes set default 5;
  update public.transport_settings set near_minutes = 5 where near_minutes = 10;
 end if;
end $$;
-- announcements the school does not want at all
alter table public.transport_settings add column if not exists announce_off text[] not null default '{}';
alter table public.transport_settings drop constraint if exists transport_settings_announce_off_check;
alter table public.transport_settings add constraint transport_settings_announce_off_check check (announce_off <@ array['near','very_near','one_minute','held_up','stop_reached','departed','delayed']);
alter table public.transport_trips add column if not exists last_accuracy numeric,
 -- a place too far away to be true waits here until the next position agrees with it
 add column if not exists doubt_lat numeric, add column if not exists doubt_lng numeric, add column if not exists doubt_at timestamptz;
alter table public.transport_trip_stops add column if not exists told_stage smallint not null default 0,     -- 1 near, 2 very near, 3 one minute
 add column if not exists told_eta timestamptz,     -- the arrival time parents heard last
 add column if not exists held_at timestamptz;     -- when they last heard that the bus is held up
create index if not exists transport_notifications_trip_idx on public.transport_notifications(trip_id);

-- Only wording that differs from the standard sentences is stored; those are in supabase/functions/_shared/parent/messages.ts.
create table if not exists public.transport_announcement_texts (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 kind text not null check (kind in ('near','very_near','one_minute','held_up','stop_reached','departed','delayed')),
 language text not null check (language in ('en','ta','te')),
 body text not null check (length(btrim(body)) between 5 and 200),
 updated_by uuid, updated_at timestamptz not null default now(),
 primary key (school_id, kind, language)
);
alter table public.transport_announcement_texts enable row level security;
revoke all on public.transport_announcement_texts from anon, authenticated; grant all on public.transport_announcement_texts to service_role;

-- ---------------------------------------------------------------------
-- 2. Telling parents
-- ---------------------------------------------------------------------
/** One message for each parent with a child at this stop (or on this bus). The key makes a second one impossible. */
create or replace function private.tp_tell(p_trip public.transport_trips, p_kind text, p_at timestamptz, p_title text, p_body text, p_stop text default null, p_key text default '')
returns void language sql security definer set search_path = '' as $$
 insert into public.transport_notifications(parent_id, trip_id, kind, title, body, student_ids, dedupe, data)
 select p.id, p_trip.id, p_kind, p_title, p_body, array_agg(distinct s.person_id), p_trip.id::text||':'||p_kind||':'||p_key,
  jsonb_strip_nulls(jsonb_build_object('bus', (select private.tp_bus_label(b) from public.school_transport_buses b where b.id = p_trip.bus_id), 'direction', p_trip.direction, 'at', p_at, 'names', string_agg(distinct s.full_name, ', '),
   'stop', (select x.name from public.transport_trip_stops x where x.trip_id = p_trip.id and x.stop_key = p_stop),
   'eta', case when p_kind in ('near','very_near','one_minute','held_up') then (select x.eta from public.transport_trip_stops x where x.trip_id = p_trip.id and x.stop_key = p_stop) end,
   'minutes', case when p_kind = 'delayed' then p_key::integer end))
 from public.school_transport_allotments a
 join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id and private.sub_person_counts(s.details)
 cross join lateral private.tp_contacts(s.details) c
 join public.transport_parents p on p.school_id = a.school_id and p.phone = c.phone and p.status = 'active'
 where p_at > now() - interval '10 minutes' and a.school_id = p_trip.school_id and a.bus_id = p_trip.bus_id and a.status = 'active'
  and a.start_date <= p_trip.trip_date and (a.end_date is null or a.end_date >= p_trip.trip_date) and (p_stop is null or a.pickup_stop_id::text = p_stop)
  and not exists (select 1 from public.transport_settings o where o.school_id = p_trip.school_id and p_kind = any(o.announce_off))
 group by p.id on conflict (parent_id, dedupe) do nothing;
$$;

/**
 * How late the trip is, and the messages that depend on time. Of the steps before a stop only the most urgent new one is told, so a bus that
 * is first seen two minutes away does not also say "five minutes". "One minute" needs a fresh, exact position close to the stop.
 */
create or replace function private.tp_watch(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; cfg public.transport_settings; b public.school_transport_buses; s record; v_late integer; v_step integer; v_secs float8; v_age interval; v_bus text; late_told boolean := false;
begin
 select * into t from public.transport_trips where id = p_trip and status = 'running';
 if not found then return; end if;
 -- Without a recent position nobody can say how late the bus is. This also covers old positions that a phone sends much later.
 if coalesce(t.last_at, t.started_at) < now() - interval '10 minutes' then return; end if;
 cfg := private.tp_settings(t.school_id); select * into b from public.school_transport_buses where id = t.bus_id; v_bus := private.tp_bus_label(b);
 select ceil(extract(epoch from coalesce(x.eta, now()) - x.planned_at) / 60) into v_late from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is null and not x.passed and x.planned_at is not null order by x.seq limit 1;
 if v_late is null then select ceil(extract(epoch from x.arrived_at - x.planned_at) / 60) into v_late from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is not null and x.planned_at is not null order by x.seq desc limit 1; end if;
 v_late := greatest(0, v_late);
 update public.transport_trips set delay_minutes = v_late where id = t.id and delay_minutes is distinct from v_late;
 if v_late >= cfg.delay_minutes and v_late >= t.delay_told + 15 or (t.delay_told = 0 and v_late >= cfg.delay_minutes) then
  update public.transport_trips set delay_told = v_late where id = t.id;
  perform private.tp_event(t, 'delayed', now(), jsonb_build_object('minutes', v_late));
  perform private.tp_tell(t, 'delayed', now(), v_bus||' is running late', 'About '||v_late||' minutes behind the timetable.', null, v_late::text);
  late_told := true;
 end if;
 v_age := now() - t.last_at;
 for s in select x.* from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is null and not x.passed and x.stop_key <> 'school' and x.lat is not null and x.eta is not null order by x.seq loop
  v_secs := extract(epoch from s.eta - now());
  v_step := case
   when v_secs <= 75 and v_age <= interval '60 seconds' and coalesce(t.last_accuracy, 0) <= 50 and private.tp_metres(t.last_lat, t.last_lng, s.lat, s.lng) <= 1000 then 3
   when v_secs <= cfg.very_near_minutes * 60 and v_age <= interval '90 seconds' and coalesce(t.last_accuracy, 0) <= 100 then 2
   when v_secs <= cfg.near_minutes * 60 then 1 else 0 end;
  if v_step > s.told_stage then
   update public.transport_trip_stops set told_stage = v_step, told_eta = s.eta, near_told = true where trip_id = t.id and seq = s.seq;
   perform private.tp_tell(t, (array['near','very_near','one_minute'])[v_step], now(), v_bus||case v_step when 1 then ' is near ' when 2 then ' is very near ' else ' arrives in about one minute at ' end||s.name, 'Expected at about '||private.tp_clock(s.eta, cfg.timezone)||'.', s.stop_key, s.stop_key);
  elsif s.told_eta is not null and s.eta > s.told_eta + interval '3 minutes' and v_age <= interval '2 minutes' and coalesce(s.held_at < now() - interval '5 minutes', true) then
   -- the parent was told an earlier time; now the bus needs longer. In standing traffic the time slips on and on, so this is said at most every 5 minutes.
   update public.transport_trip_stops set told_eta = s.eta, held_at = now() where trip_id = t.id and seq = s.seq;
   if not late_told then perform private.tp_tell(t, 'held_up', now(), v_bus||' is held up', 'Now expected at '||s.name||' at about '||private.tp_clock(s.eta, cfg.timezone)||'.', s.stop_key, s.stop_key||':'||to_char(s.eta at time zone cfg.timezone, 'HH24MI')); end if;
  end if;
 end loop;
end; $$;

-- ---------------------------------------------------------------------
-- 3. The trip engine: poor positions never move the bus
-- ---------------------------------------------------------------------
/** Whether a bus can have driven between two places in this time (up to 150 km/h, with some room for the error of the GPS). */
create or replace function private.tp_possible(a_lat float8, a_lng float8, a_at timestamptz, b_lat float8, b_lng float8, b_at timestamptz)
returns boolean language sql immutable set search_path = '' as $$
 select private.tp_metres(a_lat, a_lng, b_lat, b_lng) <= 300 + 41.7 * abs(extract(epoch from b_at - a_at));
$$;

/** Runs over new positions of one bus, oldest first: starts trips, marks stops, notices detours and the end of the trip. */
create or replace function private.tp_process(p_school_id text, p_bus_id uuid, p_ids bigint[])
returns void language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings; b public.school_transport_buses; t public.transport_trips; sch public.transport_trip_schedules; path public.transport_route_paths; p record; s record; prev record; hit public.transport_trip_stops; loc timestamp; dist float8; arrived integer; final_seq integer; off float8; touched uuid;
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
  -- Too vague to say where the bus is. If nothing better comes, the signal counts as lost and there is no arrival time.
  if coalesce(p.accuracy_m, 0) > 150 then
   perform private.tp_event(t, 'gps_weak', p.recorded_at, jsonb_build_object('metres', round(p.accuracy_m)), 'weak:'||t.id||':'||floor(extract(epoch from p.recorded_at) / 600));
   continue;
  end if;
  if t.last_at is not null then
   if private.tp_possible(t.last_lat, t.last_lng, t.last_at, p.lat, p.lng, p.recorded_at) then select t.last_lat::float8 lat, t.last_lng::float8 lng, t.last_at recorded_at into prev;
   -- a jump no bus can make: believed only when the next position confirms it, because then the older place was the wrong one
   elsif t.doubt_at > p.recorded_at - interval '3 minutes' and private.tp_possible(t.doubt_lat, t.doubt_lng, t.doubt_at, p.lat, p.lng, p.recorded_at) then select t.doubt_lat::float8 lat, t.doubt_lng::float8 lng, t.doubt_at recorded_at into prev;
   else
    update public.transport_trips set doubt_lat = p.lat, doubt_lng = p.lng, doubt_at = p.recorded_at where id = t.id;
    perform private.tp_event(t, 'gps_jump', p.recorded_at, jsonb_build_object('metres', round(private.tp_metres(t.last_lat, t.last_lng, p.lat, p.lng)::numeric)), 'jump:'||t.id||':'||floor(extract(epoch from p.recorded_at) / 600));
    continue;
   end if;
  end if;
  if t.gps_lost then perform private.tp_event(t, 'gps_back', p.recorded_at); end if;
  update public.transport_trips set last_lat = p.lat, last_lng = p.lng, last_at = p.recorded_at, last_speed = p.speed_kph, last_heading = p.heading, last_accuracy = p.accuracy_m, doubt_lat = null, doubt_lng = null, doubt_at = null, gps_lost = false where id = t.id returning * into t;
  touched := t.id;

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
  for s in update public.transport_trip_stops x set departed_at = p.recorded_at where x.trip_id = t.id and x.arrived_at is not null and x.departed_at is null and private.tp_metres(p.lat, p.lng, x.lat, x.lng) > cfg.stop_radius_m + 50 returning x.* loop
   if s.stop_key <> 'school' and not s.passed then
    perform private.tp_tell(t, 'departed', p.recorded_at, private.tp_bus_label(b)||' has left '||s.name, 'Left at '||private.tp_clock(p.recorded_at, cfg.timezone)||'.', s.stop_key, s.stop_key);
   end if;
  end loop;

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
-- a wild position must not count as distance driven either
select private.swap_in_function('private.tp_estimate(uuid)', 'select min(recorded_at), sum(step) into first_at, moved from (select recorded_at, private.tp_metres(latitude, longitude, lead(latitude) over w, lead(longitude) over w) step',
 'select min(recorded_at), sum(step) filter (where step <= 300 + 41.7 * secs) into first_at, moved from (select recorded_at, extract(epoch from lead(recorded_at) over w - recorded_at) secs, private.tp_metres(latitude, longitude, lead(latitude) over w, lead(longitude) over w) step');

-- The average of ten minutes is too slow for the last stretch once a traffic jam is over, so close to a stop the last three minutes count.
select private.swap_in_function('private.tp_estimate(uuid)', 'moved float8; v float8;', 'moved float8; v float8; v_now float8; now_at timestamptz; now_moved float8;');
select private.swap_in_function('private.tp_estimate(uuid)', ' select jsonb_object_agg(a||''>''||b, secs) into usual from (', ' select min(recorded_at), sum(step) filter (where step <= 300 + 41.7 * secs) into now_at, now_moved from (select recorded_at, extract(epoch from lead(recorded_at) over w - recorded_at) secs, private.tp_metres(latitude, longitude, lead(latitude) over w, lead(longitude) over w) step
   from public.school_bus_gps_positions where school_id = t.school_id and bus_id = t.bus_id and recorded_at >= greatest(t.started_at, t.last_at - interval ''3 minutes'') and recorded_at <= t.last_at and coalesce(accuracy_m, 0) <= 100 window w as (order by recorded_at)) q;
 v_now := case when v is not null and t.last_at - now_at >= interval ''60 seconds'' and now_moved >= 200 then greatest(8, least(60, now_moved / extract(epoch from t.last_at - now_at) * 3.6)) / 3.6 else v end;
 select jsonb_object_agg(a||''>''||b, secs) into usual from (');
select private.swap_in_function('private.tp_estimate(uuid)', 'med := d / v; v_basis', 'med := d / case when first and d <= 2000 then v_now else v end; v_basis');

-- ---------------------------------------------------------------------
-- 4. Positions are kept only during a trip
-- ---------------------------------------------------------------------
/** A trip was running at this moment, or a planned one was about to start and has not run yet. Outside of that nobody follows the bus. */
create or replace function private.tp_tracking(p_school_id text, p_bus_id uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.transport_trips t where t.school_id = p_school_id and t.bus_id = p_bus_id and t.started_at <= p_at and (t.status = 'running' or t.ended_at >= p_at))
  or exists (select 1 from public.transport_trip_schedules x cross join lateral (select p_at at time zone coalesce((select c.timezone from public.transport_settings c where c.school_id = p_school_id), 'Asia/Kolkata') loc) l
   where x.school_id = p_school_id and x.bus_id = p_bus_id and extract(isodow from l.loc)::smallint = any(x.weekdays) and l.loc between l.loc::date + x.start_time - interval '20 minutes' and l.loc::date + x.end_time
    and not exists (select 1 from public.transport_trips o where o.schedule_id = x.id and o.trip_date = l.loc::date));
$$;
create or replace function private.tp_on_positions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
 for r in select school_id, bus_id, array_agg(id) ids from fresh group by school_id, bus_id loop
  -- storing a position must never fail because of what is worked out from it
  begin perform private.tp_process(r.school_id, r.bus_id, r.ids); exception when others then raise warning 'transport trip not updated: %', sqlerrm; end;
  -- the bus phone's positions after the end of the trip, when they came together with the last ones of the trip
  begin delete from public.school_bus_gps_positions g where g.id = any(r.ids) and g.source = 'phone' and not private.tp_tracking(r.school_id, r.bus_id, g.recorded_at); exception when others then raise warning 'transport positions not cleared: %', sqlerrm; end;
 end loop;
 return null;
end; $$;

select private.swap_in_function('public.transport_api_device_sync(text,jsonb,jsonb)', 'accuracy, at, ''phone'' from good order by at', 'accuracy, at, ''phone'' from good where private.tp_tracking(d.school_id, d.bus_id, at) order by at');

-- ---------------------------------------------------------------------
-- 5. Parents: voice switch, what was said lately, and the history of one child
-- ---------------------------------------------------------------------
create or replace function private.tp_texts(p_school_id text, p_language text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_object_agg(kind, body), '{}') from public.transport_announcement_texts where school_id = p_school_id and language = p_language;
$$;
create or replace function public.transport_api_push_claim(p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
 update public.transport_notifications n set push_status = 'none' where n.push_status = 'queued' and (n.at < now() - interval '15 minutes'
  or not exists (select 1 from public.transport_parent_sessions s where s.parent_id = n.parent_id and s.push is not null and s.expires_at > now())
  or not exists (select 1 from public.transport_parents p where p.id = n.parent_id and p.status = 'active' and private.pp_wants(p.notify, n.kind, n.data))
  -- a step before the stop is out of date once the bus has arrived there
  or (n.kind in ('near','very_near','one_minute','held_up') and exists (select 1 from public.transport_notifications l where l.parent_id = n.parent_id and l.trip_id = n.trip_id and l.id > n.id and l.kind = 'stop_reached' and l.student_ids = n.student_ids)));
 with take as (update public.transport_notifications set push_status = 'sending' where id in (select id from public.transport_notifications where push_status = 'queued' order by id limit p_limit for update skip locked) returning *)
 select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'kind', t.kind, 'trip', t.trip_id, 'data', t.data, 'language', p.language, 'school', c.school_name,
   'text', (select x.body from public.transport_announcement_texts x where x.school_id = p.school_id and x.kind = t.kind and x.language = p.language),
   'to', (select jsonb_agg(jsonb_build_object('id', s.id, 'push', s.push)) from public.transport_parent_sessions s where s.parent_id = t.parent_id and s.push is not null and s.expires_at > now())) order by t.id), '[]')
  into v from take t join public.transport_parents p on p.id = t.parent_id join public.school_tenants c on c.school_id = p.school_id;
 return v;
end; $$;
create or replace function public.transport_api_parent_prefs(p_session_hash text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me public.transport_parents := private.tp_parent(p_session_hash); k text; v jsonb := me.notify;
begin
 foreach k in array array['all','announcements','bus','academic','important','voice'] loop if jsonb_typeof(p->'notify'->k) = 'boolean' then v := v||jsonb_build_object(k, p->'notify'->k); end if; end loop;
 update public.transport_parents set notify = v, language = case when p->>'language' in ('en','ta','te') then p->>'language' else language end where id = me.id;
end; $$;
/**
 * Without a child: the bus messages of the last minutes, for the voice of an open portal. With a child: the announcements about this child in the
 * last 30 days. Only messages that were addressed to this parent, and only about children who are still linked to the number.
 */
create or replace function public.transport_api_portal_said(p_session_hash text, p_student text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); v_ids text[];
begin
 if p_student is not null then perform private.pp_child(p, p_student); v_ids := array[p_student]; else select array_agg(k.person_id) into v_ids from private.tp_children(p.school_id, p.phone) k; end if;
 return jsonb_build_object('now', now(), 'language', p.language, 'texts', private.tp_texts(p.school_id, p.language), 'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'trip', n.trip_id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'data', n.data, 'at', n.at, 'students', n.student_ids) order by n.id desc)
  from (select * from public.transport_notifications x where x.parent_id = p.id and x.trip_id is not null and x.student_ids && v_ids
    and x.at > now() - (case when p_student is null then interval '4 minutes' else interval '30 days' end) order by x.id desc limit case when p_student is null then 20 else 80 end) n), '[]'));
end; $$;

-- ---------------------------------------------------------------------
-- 6. The school's own wording (Transport, Bus devices)
-- ---------------------------------------------------------------------
create or replace function public.transport_announcements(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings;
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices'); cfg := private.tp_settings(p_school_id);
 return jsonb_build_object('off', to_jsonb(cfg.announce_off), 'near_minutes', cfg.near_minutes, 'very_near_minutes', cfg.very_near_minutes, 'texts', jsonb_build_object('en', private.tp_texts(p_school_id, 'en'), 'ta', private.tp_texts(p_school_id, 'ta'), 'te', private.tp_texts(p_school_id, 'te')),
  'voices', (select count(*) from public.transport_parents x where x.school_id = p_school_id and x.status = 'active' and coalesce((x.notify->>'voice')::boolean, false)),
  'parents', (select count(*) from public.transport_parents x where x.school_id = p_school_id and x.status = 'active'));
end; $$;
/** p: {"off": [kinds], "texts": {"en": {"near": "…"}, …}}. An empty text goes back to the standard sentence. */
create or replace function public.transport_save_announcements(p_school_id text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare l text; r record; v text; bad text; allowed text[];
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices'); perform private.tp_settings(p_school_id);
 if jsonb_typeof(p->'off') = 'array' then update public.transport_settings set announce_off = array(select distinct jsonb_array_elements_text(p->'off')), updated_at = now() where school_id = p_school_id; end if;
 foreach l in array array['en','ta','te'] loop
  for r in select * from jsonb_each_text(coalesce(p->'texts'->l, '{}')) loop
   v := btrim(regexp_replace(coalesce(r.value, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
   if v = '' then delete from public.transport_announcement_texts where school_id = p_school_id and kind = r.key and language = l; continue; end if;
   if length(v) < 5 or length(v) > 200 then raise exception 'An announcement has 5 to 200 characters'; end if;
   if v ~* '(https?:|www\.|[<>])' then raise exception 'An announcement is spoken, so it cannot hold a web address'; end if;
   -- a sentence may only ask for what is known at that moment, so that nothing is ever filled in by guessing
   allowed := case when r.key = 'delayed' then array['bus','minutes','child'] when r.key in ('stop_reached','departed') then array['bus','stop','time','child'] else array['bus','stop','minutes','time','child'] end;
   select m[1] into bad from regexp_matches(v, '\{([^{}]*)\}', 'g') m where not m[1] = any(allowed) limit 1;
   if bad is not null then raise exception '{%} cannot be used in this announcement', bad; end if;
   if v !~ '\{bus\}' then raise exception 'Every announcement must name the bus with {bus}'; end if;
   insert into public.transport_announcement_texts(school_id, kind, language, body, updated_by) values (p_school_id, r.key, l, v, (select auth.uid()))
   on conflict (school_id, kind, language) do update set body = excluded.body, updated_by = excluded.updated_by, updated_at = now() where transport_announcement_texts.body <> excluded.body;
  end loop;
 end loop;
 perform private.write_audit(p_school_id, 'transport.announcements_changed', 'Transport', 'transport_settings', p_school_id, p);
exception when check_violation then raise exception 'This announcement is not known'; end; $$;
select private.swap_in_function('public.transport_save_settings(text,jsonb)', 'near_minutes = coalesce((p->>''near_minutes'')::int, s.near_minutes),', 'near_minutes = coalesce((p->>''near_minutes'')::int, s.near_minutes), very_near_minutes = coalesce((p->>''very_near_minutes'')::int, s.very_near_minutes),');
select private.swap_in_function('public.transport_devices_overview(text)', '''gps_back'',''delayed''', '''gps_back'',''gps_weak'',''gps_jump'',''delayed''');

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and (p.proname like 'tp\_%' or p.proname like 'pp\_%')) or (n.nspname = 'public' and p.proname like 'transport\_%') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'transport\_api\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
commit;
