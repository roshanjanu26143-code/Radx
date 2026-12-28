-- Transport packages: how many buses and students a school may have, how often a bus phone sends its place, and what RADX charges for it.
-- They stand beside the Acadamix plan (whose feature transport.live_tracking still opens the pages) and use the invoices that already exist:
-- a package price becomes one line of the school's next RADX invoice. No money is ever collected automatically, use above a limit is never
-- charged, and a paid package starts only when the school asked for it or RADX assigned it with a reason. Safe to run again.
begin;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
create table if not exists public.transport_packages (
 code text primary key check (code ~ '^[A-Z][A-Z0-9_]{1,19}$'), name text not null check (length(btrim(name)) between 2 and 40),
 price_paise integer not null default 0 check (price_paise between 0 and 100000000),
 bus_limit integer check (bus_limit between 1 and 100000), student_limit integer check (student_limit between 1 and 10000000),     -- null: no limit
 gps_seconds integer not null default 10 check (gps_seconds between 5 and 120),     -- the shortest time between two positions while driving
 daily_announcements integer check (daily_announcements > 0), daily_gps integer check (daily_gps > 0),     -- watched and reported, never cut off
 by_radx boolean not null default false,     -- agreed with one school; schools cannot order it from the list
 active boolean not null default true, sort smallint not null default 0, updated_at timestamptz not null default now()
);
insert into public.transport_packages(code, name, price_paise, bus_limit, student_limit, gps_seconds, by_radx, sort) values
 ('FREE','Free',0,1,100,30,false,1),('STARTER','Starter',29900,3,300,15,false,2),('GROWTH','Growth',69900,10,1000,10,false,3),('PREMIUM','Premium',149900,25,3000,5,false,4),('CUSTOM','Custom',0,null,null,5,true,5)
on conflict (code) do nothing;

-- The terms are copied, so a changed price list never changes what a school already agreed to.
create table if not exists public.transport_subscriptions (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 package_code text not null references public.transport_packages(code), price_paise integer not null default 0 check (price_paise >= 0),
 bus_limit integer check (bus_limit > 0), student_limit integer check (student_limit > 0), gps_seconds integer not null check (gps_seconds between 5 and 120),
 daily_announcements integer check (daily_announcements > 0), daily_gps integer check (daily_gps > 0),
 enforcement text not null default 'monitor' check (enforcement in ('monitor','enforce')),     -- monitor: limits are shown and reported, nothing is refused
 paid_from date,     -- first month that is charged
 pending jsonb, pending_from date, check ((pending is null) = (pending_from is null)),     -- terms that start with a later month
 alert_step smallint not null default 0 check (alert_step between 0 and 2),
 assigned_by uuid, assigned_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.transport_package_requests (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 package_code text not null references public.transport_packages(code), from_code text not null, price_paise integer not null, note text,
 status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
 requested_by uuid not null, created_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz, answer text
);
create unique index if not exists transport_package_requests_one_open on public.transport_package_requests(school_id) where status = 'pending';
create index if not exists transport_package_requests_school_idx on public.transport_package_requests(school_id, created_at desc);
-- One row for each paid month. The unique key makes a second charge impossible.
create table if not exists public.transport_month_charges (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade, month date not null check (extract(day from month) = 1),
 package_code text not null, amount_paise integer not null check (amount_paise > 0),
 adjustment_id uuid references public.storage_adjustments(id) on delete set null, created_at timestamptz not null default now(), primary key (school_id, month)
);
create table if not exists public.transport_usage_daily (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade, day date not null,
 announcements integer not null default 0, gps_updates integer not null default 0, primary key (school_id, day)
);
create index if not exists transport_usage_daily_day_idx on public.transport_usage_daily(day);
do $$ declare t text; begin
 foreach t in array array['transport_packages','transport_subscriptions','transport_package_requests','transport_month_charges','transport_usage_daily'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t); execute format('grant all on public.%I to service_role', t);
 end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. The package of a school, its use, and its limits
-- ---------------------------------------------------------------------
create or replace function private.tp_plan(p_school_id text)
returns public.transport_subscriptions language plpgsql security definer set search_path = '' as $$
declare r public.transport_subscriptions;
begin
 select * into r from public.transport_subscriptions where school_id = p_school_id;
 if not found then
  insert into public.transport_subscriptions(school_id, package_code, price_paise, bus_limit, student_limit, gps_seconds, daily_announcements, daily_gps, enforcement)
  select p_school_id, k.code, 0, k.bus_limit, k.student_limit, k.gps_seconds, k.daily_announcements, k.daily_gps, 'monitor'
  from public.transport_packages k where k.code = 'FREE' on conflict do nothing;
  select * into r from public.transport_subscriptions where school_id = p_school_id;
 end if;
 return r;
end; $$;
-- Schools that use Transport today keep everything they have. RADX decides for each school when limits count, usually together with its package.
insert into public.transport_subscriptions(school_id, package_code, bus_limit, student_limit, gps_seconds, enforcement)
select t.school_id, k.code, k.bus_limit, k.student_limit, k.gps_seconds, 'monitor' from public.school_tenants t cross join public.transport_packages k where k.code = 'FREE' on conflict do nothing;

create or replace function private.tp_usage(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions := private.tp_plan(p_school_id); v_all integer; v_active integer; v_students integer; d public.transport_usage_daily; v jsonb;
begin
 select count(*), count(*) filter (where status = 'active') into v_all, v_active from public.school_transport_buses where school_id = p_school_id;
 select count(*) into v_students from public.school_transport_allotments where school_id = p_school_id and status = 'active' and (end_date is null or end_date >= private.stg_today());
 select * into d from public.transport_usage_daily where school_id = p_school_id and day = private.stg_today();
 select jsonb_agg(jsonb_build_object('key', x.key, 'used', x.used, 'limit', x.lim, 'percent', round(x.used * 100.0 / x.lim, 1)) order by x.used * 1.0 / x.lim desc) into v
 from (values ('buses', v_active, s.bus_limit), ('students', v_students, s.student_limit), ('announcements', coalesce(d.announcements, 0), s.daily_announcements), ('gps', coalesce(d.gps_updates, 0), s.daily_gps)) x(key, used, lim) where x.lim is not null;
 return jsonb_build_object('buses', v_all, 'active_buses', v_active, 'students', v_students, 'announcements_today', coalesce(d.announcements, 0), 'gps_today', coalesce(d.gps_updates, 0),
  'limits', coalesce(v, '[]'), 'percent', coalesce((v->0->>'percent')::numeric, 0), 'fullest', v->0->>'key');
end; $$;
create or replace function private.tp_package_name(p_code text)
returns text language sql stable security definer set search_path = '' as $$ select coalesce((select name from public.transport_packages where code = p_code), p_code); $$;

/** One notice to the school and one to RADX when 80 % and when 100 % are reached. It comes again only after the use has been lower in between. */
create or replace function private.tp_usage_alert(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions := private.tp_plan(p_school_id); u jsonb := private.tp_usage(p_school_id); v_step integer; v_what text; v_name text; v_key text;
begin
 v_step := case when (u->>'percent')::numeric >= 100 then 2 when (u->>'percent')::numeric >= 80 then 1 else 0 end;
 if v_step = s.alert_step then return; end if;
 update public.transport_subscriptions set alert_step = v_step where school_id = p_school_id;
 if v_step < s.alert_step then return; end if;
 v_what := format('%s of %s %s', u->'limits'->0->>'used', u->'limits'->0->>'limit', case u->>'fullest' when 'buses' then 'buses' when 'students' then 'bus students' when 'announcements' then 'announcements today' else 'GPS updates today' end);
 v_key := 'transport_usage:'||p_school_id||':'||v_step||':'||extract(epoch from now())::bigint;
 select school_name into v_name from public.school_tenants where school_id = p_school_id;
 perform private.sub_notify(p_school_id, 'transport_usage', case v_step when 2 then 'warning' else 'info' end, case v_step when 2 then 'Transport package fully used' else 'Transport package 80% used' end,
  format('%s in the %s package. Nothing extra is charged. A larger package can be requested under Transport, Bus devices, Package.', v_what, private.tp_package_name(s.package_code)), v_key);
 perform private.platform_emit('transport.notice', v_key, p_school_id, 'transport', jsonb_build_object('priority', case v_step when 2 then 'high' else 'normal' end, 'title', format('Transport %s%% used: %s', round((u->>'percent')::numeric), v_name), 'body', v_what||', package '||private.tp_package_name(s.package_code)));
end; $$;

/** Refuses a further active bus or student above the limit, only when limits count for this school. What exists already is never touched. */
create or replace function private.tp_limit_buses()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions; n integer;
begin
 if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
 s := private.tp_plan(new.school_id);
 if s.enforcement = 'enforce' and s.bus_limit is not null then
  perform 1 from public.transport_subscriptions where school_id = new.school_id for update;
  select count(*) into n from public.school_transport_buses where school_id = new.school_id and status = 'active' and id <> new.id;
  if n >= s.bus_limit then raise exception 'The % transport package allows % active %. Ask RADX for a larger package under Transport, Bus devices, Package.', private.tp_package_name(s.package_code), s.bus_limit, case s.bus_limit when 1 then 'bus' else 'buses' end; end if;
 end if;
 return new;
end; $$;
create or replace trigger transport_limit_buses before insert or update of status on public.school_transport_buses for each row execute function private.tp_limit_buses();
create or replace function private.tp_limit_students()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions; n integer;
begin
 if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
 s := private.tp_plan(new.school_id);
 if s.enforcement = 'enforce' and s.student_limit is not null then
  perform 1 from public.transport_subscriptions where school_id = new.school_id for update;
  select count(*) into n from public.school_transport_allotments where school_id = new.school_id and status = 'active' and id <> new.id and student_person_id <> new.student_person_id and (end_date is null or end_date >= private.stg_today());
  if n >= s.student_limit then raise exception 'The % transport package allows % bus students. Ask RADX for a larger package under Transport, Bus devices, Package.', private.tp_package_name(s.package_code), s.student_limit; end if;
 end if;
 return new;
end; $$;
create or replace trigger transport_limit_students before insert or update of status on public.school_transport_allotments for each row execute function private.tp_limit_students();
create or replace function private.tp_usage_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
 for r in select distinct school_id from fresh loop
  begin if exists (select 1 from public.school_tenants where school_id = r.school_id) then perform private.tp_usage_alert(r.school_id); end if; exception when others then raise warning 'transport usage alert: %', sqlerrm; end;
 end loop;
 return null;
end; $$;
do $$ declare t text; op text; begin
 foreach t in array array['school_transport_buses','school_transport_allotments'] loop foreach op in array array['insert','update'] loop
  execute format('create or replace trigger transport_usage_%s after %s on public.%I referencing new table as fresh for each statement execute function private.tp_usage_changed()', op, op, t);
 end loop; end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3. Counting positions and announcements
-- ---------------------------------------------------------------------
create or replace function private.tp_count(p_school_id text, p_announcements integer, p_gps integer)
returns void language sql security definer set search_path = '' as $$
 insert into public.transport_usage_daily(school_id, day, announcements, gps_updates) values (p_school_id, private.stg_today(), p_announcements, p_gps)
 on conflict (school_id, day) do update set announcements = transport_usage_daily.announcements + excluded.announcements, gps_updates = transport_usage_daily.gps_updates + excluded.gps_updates;
$$;
create or replace function private.tp_count_positions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
 for r in select school_id, count(*)::int n from fresh group by school_id loop begin perform private.tp_count(r.school_id, 0, r.n); exception when others then raise warning 'transport usage not counted: %', sqlerrm; end; end loop;
 return null;
end; $$;
create or replace trigger transport_count_positions after insert on public.school_bus_gps_positions referencing new table as fresh for each statement execute function private.tp_count_positions();
create or replace function private.tp_count_messages()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
 for r in select p.school_id, count(*)::int n from fresh f join public.transport_parents p on p.id = f.parent_id where f.trip_id is not null group by p.school_id loop begin perform private.tp_count(r.school_id, r.n, 0); exception when others then raise warning 'transport usage not counted: %', sqlerrm; end; end loop;
 return null;
end; $$;
create or replace trigger transport_count_messages after insert on public.transport_notifications referencing new table as fresh for each statement execute function private.tp_count_messages();

-- ---------------------------------------------------------------------
-- 4. What the phone in the bus is told: how often, and from when to when
-- ---------------------------------------------------------------------
/** "track" is false between trips. "from" lets a phone without internet begin again by itself in time for the next planned trip. */
create or replace function private.tp_device_config(p_school_id text, p_bus_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings := private.tp_settings(p_school_id); s public.transport_subscriptions := private.tp_plan(p_school_id); v_every integer; v_from timestamptz;
begin
 v_every := case when s.enforcement = 'enforce' then greatest(cfg.moving_seconds, s.gps_seconds) else cfg.moving_seconds end;
 v_from := (private.tp_next_trip(p_bus_id, cfg.timezone)->>'at')::timestamptz - interval '20 minutes';
 return jsonb_build_object('moving_seconds', v_every, 'idle_seconds', greatest(cfg.idle_seconds, v_every), 'track', private.tp_tracking(p_school_id, p_bus_id, now()), 'from', v_from);
end; $$;
select private.swap_in_function('public.transport_api_device_state(text)', 'jsonb_build_object(''moving_seconds'', cfg.moving_seconds, ''idle_seconds'', cfg.idle_seconds)', 'private.tp_device_config(d.school_id, d.bus_id)');
select private.swap_in_function('public.transport_api_device_sync(text,jsonb,jsonb)', 'jsonb_build_object(''moving_seconds'', cfg.moving_seconds, ''idle_seconds'', cfg.idle_seconds)', 'private.tp_device_config(d.school_id, d.bus_id)');

-- ---------------------------------------------------------------------
-- 5. Changing a package, and the monthly line on the invoice
-- ---------------------------------------------------------------------
create or replace function private.tp_terms(p_code text, p jsonb default '{}')
returns jsonb language sql stable security definer set search_path = '' as $$
 -- the terms of the list; a custom package is agreed with one school
 select jsonb_build_object('package_code', code, 'price_paise', price_paise, 'bus_limit', bus_limit, 'student_limit', student_limit, 'gps_seconds', gps_seconds, 'daily_announcements', daily_announcements, 'daily_gps', daily_gps) || case when by_radx then coalesce(p, '{}') else '{}' end from public.transport_packages where code = p_code;
$$;
create or replace function private.tp_apply_terms(p_school_id text, x jsonb, p_by uuid)
returns void language sql security definer set search_path = '' as $$
 update public.transport_subscriptions set package_code = x->>'package_code', price_paise = (x->>'price_paise')::int, bus_limit = (x->>'bus_limit')::int, student_limit = (x->>'student_limit')::int, gps_seconds = (x->>'gps_seconds')::int,
  daily_announcements = (x->>'daily_announcements')::int, daily_gps = (x->>'daily_gps')::int, pending = null, pending_from = null, assigned_by = coalesce(p_by, assigned_by), assigned_at = now(), updated_at = now() where school_id = p_school_id;
$$;
/**
 * More for the school (or the same) starts now, its price with the next month. Less starts with the next month, so nothing already paid is lost.
 * Returns the day from which the price counts.
 */
create or replace function private.tp_set_package(p_school_id text, x jsonb, p_by uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions; v_next date := (date_trunc('month', private.stg_today()) + interval '1 month')::date; v_less boolean;
begin
 perform private.tp_plan(p_school_id); select * into s from public.transport_subscriptions where school_id = p_school_id for update;
 v_less := coalesce((x->>'bus_limit')::int, 2147483647) < coalesce(s.bus_limit, 2147483647) or coalesce((x->>'student_limit')::int, 2147483647) < coalesce(s.student_limit, 2147483647);
 if v_less then update public.transport_subscriptions set pending = x, pending_from = v_next, updated_at = now(), assigned_by = p_by where school_id = p_school_id;
 else
  -- the present month keeps the price it began with
  perform private.tp_apply_terms(p_school_id, x || jsonb_build_object('price_paise', s.price_paise), p_by);
  if (x->>'price_paise')::int <> s.price_paise then update public.transport_subscriptions set pending = x, pending_from = v_next where school_id = p_school_id; end if;
 end if;
 perform private.tp_usage_alert(p_school_id);
 return v_next;
end; $$;
/** Runs every hour and after a change: starts terms whose month has come, and writes one invoice line for each paid month. */
create or replace function private.tp_run_packages()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; m date := date_trunc('month', private.stg_today())::date; v_id uuid; v_by uuid;
begin
 for r in select * from public.transport_subscriptions where pending_from <= private.stg_today() for update loop
  begin
   perform private.tp_apply_terms(r.school_id, r.pending, null);
   update public.transport_subscriptions set paid_from = case when price_paise > 0 then coalesce(paid_from, r.pending_from) end where school_id = r.school_id;
   perform private.sub_event(r.school_id, 'transport.package_started', 'system', null, r.pending, 'transport_package:'||r.school_id||':'||r.pending_from);
   perform private.sub_notify(r.school_id, 'transport_package', 'info', private.tp_package_name(r.pending->>'package_code')||' transport package from '||to_char(r.pending_from, 'DD Mon YYYY'), 'Rs '||to_char((r.pending->>'price_paise')::int / 100.0, 'FM99,99,990.00')||' a month, on your RADX invoice. Nothing is charged automatically.', 'transport_package:'||r.school_id||':'||r.pending_from);
   perform private.tp_usage_alert(r.school_id);
  exception when others then raise warning 'transport package of %: %', r.school_id, sqlerrm; end;
 end loop;
 for r in select s.* from public.transport_subscriptions s where s.price_paise > 0 and s.paid_from <= m and s.assigned_by is not null and not private.school_is_suspended(s.school_id)
   and not exists (select 1 from public.transport_month_charges c where c.school_id = s.school_id and c.month = m) loop
  begin
   insert into public.transport_month_charges(school_id, month, package_code, amount_paise) values (r.school_id, m, r.package_code, r.price_paise);
   insert into public.storage_adjustments(school_id, description, amount_paise, reason, created_by) values (r.school_id, 'Transport package '||private.tp_package_name(r.package_code)||', '||to_char(m, 'FMMonth YYYY'), r.price_paise, 'Monthly price of the transport package', r.assigned_by) returning id into v_id;
   update public.transport_month_charges set adjustment_id = v_id where school_id = r.school_id and month = m;
  exception when others then raise warning 'transport charge of %: %', r.school_id, sqlerrm; end;
 end loop;
 delete from public.transport_usage_daily where day < private.stg_today() - 400;
end; $$;
select private.swap_in_function('private.tp_tick()', '  delete from public.transport_notifications where at < now() - interval ''90 days'';', '  delete from public.transport_notifications where at < now() - interval ''90 days'';
  perform private.tp_run_packages();');

-- RADX is told in Control Center
do $$ declare v_def text := pg_get_functiondef('private.platform_notify_from_event(public.platform_events)'::regprocedure); v_new text; begin
 if v_def not like '%''transport.notice''%' then
  v_new := regexp_replace(v_def, '\n\s*else return;', E'\n  when ''transport.notice'' then v_cat:=''billing''; v_pri:=coalesce(e.payload->>''priority'',''normal''); v_title:=coalesce(e.payload->>''title'',''Transport''); v_link:=''/usage/transport/''||e.school_id; v_body := coalesce(e.payload->>''body'','''');\n  else return;');
  if v_new = v_def then raise exception 'platform_notify_from_event has changed: add the transport.notice case by hand'; end if;
  execute v_new;
 end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. The school: package, use and a request for another package
-- ---------------------------------------------------------------------
create or replace function private.tp_days(p_school_id text, p_days integer)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('day', g::date, 'announcements', coalesce(d.announcements, 0), 'gps', coalesce(d.gps_updates, 0)) order by g), '[]')
 from generate_series((private.stg_today() - p_days + 1)::timestamp, private.stg_today()::timestamp, interval '1 day') g left join public.transport_usage_daily d on d.school_id = p_school_id and d.day = g::date;
$$;
create or replace function private.tp_package_json(s public.transport_subscriptions)
returns jsonb language sql stable security definer set search_path = '' as $$
 select to_jsonb(s) - array['school_id','assigned_by','alert_step','updated_at'] || jsonb_build_object('name', private.tp_package_name(s.package_code), 'pending_name', private.tp_package_name(s.pending->>'package_code'));
$$;
create or replace function public.transport_package_overview(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions;
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices'); s := private.tp_plan(p_school_id);
 return jsonb_build_object('package', private.tp_package_json(s), 'usage', private.tp_usage(p_school_id), 'days', private.tp_days(p_school_id, 14), 'may_request', private.is_school_admin(p_school_id),
  'packages', (select jsonb_agg(to_jsonb(k) - array['active','sort','updated_at'] order by k.sort, k.code) from public.transport_packages k where k.active),
  'request', (select to_jsonb(q) - array['school_id','requested_by','decided_by'] || jsonb_build_object('name', private.tp_package_name(q.package_code)) from public.transport_package_requests q where q.school_id = p_school_id order by q.created_at desc limit 1),
  'charges', coalesce((select jsonb_agg(jsonb_build_object('month', c.month, 'name', private.tp_package_name(c.package_code), 'amount_paise', c.amount_paise, 'status', a.status) order by c.month desc) from (select * from public.transport_month_charges where school_id = p_school_id order by month desc limit 12) c left join public.storage_adjustments a on a.id = c.adjustment_id), '[]'));
end; $$;
create or replace function public.transport_request_package(p_school_id text, p_code text, p_note text default null, p_confirmed boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions; k public.transport_packages; v_id uuid; v_name text;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can ask for another package' using errcode = '42501'; end if;
 perform private.sub_require_feature(p_school_id, 'transport.live_tracking');
 if not coalesce(p_confirmed, false) then raise exception 'Confirm the price before sending the request'; end if;
 if length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note under 500 characters'; end if;
 select * into k from public.transport_packages where code = p_code and active; if k.code is null then raise exception 'This package is not available'; end if;
 s := private.tp_plan(p_school_id);
 if k.code = s.package_code and s.pending is null and not k.by_radx then raise exception 'The school already has this package'; end if;
 if exists (select 1 from public.transport_package_requests where school_id = p_school_id and status = 'pending') then raise exception 'A package request is already waiting for RADX'; end if;
 insert into public.transport_package_requests(school_id, package_code, from_code, price_paise, note, requested_by) values (p_school_id, k.code, s.package_code, k.price_paise, nullif(btrim(p_note), ''), (select auth.uid())) returning id into v_id;
 select school_name into v_name from public.school_tenants where school_id = p_school_id;
 perform private.platform_emit('transport.notice', 'transport_request:'||v_id, p_school_id, 'transport', jsonb_build_object('priority', 'high', 'title', 'Transport package request: '||v_name, 'body', private.tp_package_name(s.package_code)||' to '||k.name));
 perform private.write_audit(p_school_id, 'transport.package_requested', 'Transport', 'transport_package', v_id::text, jsonb_build_object('from', s.package_code, 'to', k.code, 'price_paise', k.price_paise), 'pending');
end; $$;
create or replace function public.transport_cancel_package_request(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can take the request back' using errcode = '42501'; end if;
 update public.transport_package_requests set status = 'cancelled', decided_at = now() where school_id = p_school_id and status = 'pending';
 if not found then raise exception 'There is no request to take back'; end if;
 perform private.write_audit(p_school_id, 'transport.package_request_cancelled', 'Transport', 'transport_package', p_school_id, '{}');
end; $$;

-- ---------------------------------------------------------------------
-- 7. RADX Control: Transport usage and billing. Counts and money only: no bus place, no child and no parent of a school.
-- ---------------------------------------------------------------------
create or replace function private.tp_cc_row(t public.school_tenants)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_subscriptions := private.tp_plan(t.school_id);
begin
 return jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'account_status', t.account_status, 'plan_code', t.plan_code) || private.tp_package_json(s) || private.tp_usage(t.school_id)
  || jsonb_build_object('phones', (select count(*) from public.transport_devices d where d.school_id = t.school_id and d.status = 'active'), 'month_paise', case when s.paid_from <= private.stg_today() then s.price_paise else 0 end,
   'request', (select to_jsonb(q) - 'requested_by' || jsonb_build_object('name', private.tp_package_name(q.package_code), 'from_name', private.tp_package_name(q.from_code)) from public.transport_package_requests q where q.school_id = t.school_id and q.status = 'pending'));
end; $$;
create or replace function public.cc_tp_overview()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins := private.platform_require('usage.read'); v_rows jsonb; v_money boolean := private.stg_can(v, 'billing.read');
begin
 select coalesce(jsonb_agg(case when v_money then x else x - array['price_paise','month_paise','pending'] end order by x->>'school_name'), '[]') into v_rows from (select private.tp_cc_row(t) x from public.school_tenants t) q;
 return jsonb_build_object('now', now(), 'can_edit', private.stg_can(v, 'billing.manage'), 'money', v_money, 'schools', v_rows,
  'packages', (select jsonb_agg(to_jsonb(k) || jsonb_build_object('schools', (select count(*) from public.transport_subscriptions s where s.package_code = k.code)) order by k.sort, k.code) from public.transport_packages k),
  'revenue_paise', case when v_money then (select coalesce(sum(price_paise), 0) from public.transport_subscriptions where paid_from <= private.stg_today()) end,
  'months', case when v_money then (select coalesce(jsonb_agg(jsonb_build_object('month', q.month, 'amount_paise', q.amount) order by q.month), '[]') from (select g::date as month, coalesce(sum(c.amount_paise) filter (where a.status is distinct from 'cancelled'), 0) amount from generate_series(date_trunc('month', private.stg_today()) - interval '5 months', date_trunc('month', private.stg_today()), interval '1 month') g
     left join public.transport_month_charges c on c.month = g::date left join public.storage_adjustments a on a.id = c.adjustment_id group by g) q) end,
  'days', (select coalesce(jsonb_agg(jsonb_build_object('day', q.day, 'announcements', q.a, 'gps', q.p) order by q.day), '[]') from (select g::date as day, coalesce(sum(d.announcements), 0) a, coalesce(sum(d.gps_updates), 0) p from generate_series((private.stg_today() - 29)::timestamp, private.stg_today()::timestamp, interval '1 day') g left join public.transport_usage_daily d on d.day = g::date group by g) q));
end; $$;
create or replace function public.cc_tp_school(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins := private.platform_require('usage.read'); t public.school_tenants; v_money boolean := private.stg_can(v, 'billing.read'); x jsonb;
begin
 select * into t from public.school_tenants where school_id = p_school_id; if t.school_id is null then raise exception 'This school was not found'; end if;
 x := private.tp_cc_row(t); if not v_money then x := x - array['price_paise','month_paise','pending']; end if;
 return jsonb_build_object('now', now(), 'can_edit', private.stg_can(v, 'billing.manage'), 'money', v_money, 'school', x, 'days', private.tp_days(p_school_id, 30),
  'packages', (select jsonb_agg(to_jsonb(k) order by k.sort, k.code) from public.transport_packages k where k.active),
  'charges', case when v_money then coalesce((select jsonb_agg(jsonb_build_object('month', c.month, 'package', private.tp_package_name(c.package_code), 'amount_paise', c.amount_paise, 'status', coalesce(a.status, 'cancelled')) order by c.month desc) from public.transport_month_charges c left join public.storage_adjustments a on a.id = c.adjustment_id where c.school_id = p_school_id), '[]') end,
  'history', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'type', e.event_type, 'by', e.actor_type, 'details', case when v_money then e.details else e.details - 'price_paise' end) order by e.created_at desc) from (select * from public.subscription_events where school_id = p_school_id and event_type like 'transport.%' order by created_at desc limit 40) e), '[]'));
end; $$;
create or replace function private.tp_check_terms(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare k text; v numeric; r jsonb := '{}';
begin
 foreach k in array array['price_paise','bus_limit','student_limit','gps_seconds','daily_announcements','daily_gps'] loop
  if not p ? k then continue; end if;
  v := (p->>k)::numeric;
  if v is null then if k in ('price_paise','gps_seconds') then raise exception 'Enter the price and the GPS interval'; end if;
  elsif v <> trunc(v) or v < 0 or (k <> 'price_paise' and v < 1) or v > 100000000 or (k = 'gps_seconds' and not v between 5 and 120) then raise exception '% is outside its allowed range', case k when 'price_paise' then 'The price' when 'gps_seconds' then 'The GPS interval (5 to 120 seconds)' else 'A limit' end; end if;
  r := r || jsonb_build_object(k, v);
 end loop;
 return r;
end; $$;
create or replace function public.cc_tp_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins := private.platform_require('billing.manage'); v_reason text := private.platform_need_reason(p_reason); p jsonb := coalesce(p_params, '{}'); v_school text := p->>'school_id'; v_terms jsonb; k public.transport_packages; s public.transport_subscriptions; q public.transport_package_requests; v_prev jsonb; v_new jsonb; r record; v_from date;
begin
 if v_school is not null and not exists (select 1 from public.school_tenants where school_id = v_school) then raise exception 'This school was not found'; end if;
 if p_action = 'save_package' then
  select * into k from public.transport_packages where code = p->>'code' for update; if k.code is null then raise exception 'This package was not found'; end if;
  v_prev := to_jsonb(k); v_terms := private.tp_check_terms(p);
  if k.code = 'FREE' and coalesce((v_terms->>'price_paise')::int, 0) > 0 then raise exception 'The Free package has no price'; end if;
  if k.code = 'FREE' and p->>'active' = 'false' then raise exception 'The Free package is where every school starts, so it stays'; end if;
  k := jsonb_populate_record(k, v_terms || jsonb_strip_nulls(jsonb_build_object('name', nullif(btrim(p->>'name'), ''), 'active', p->'active')));
  update public.transport_packages set name = k.name, price_paise = k.price_paise, bus_limit = k.bus_limit, student_limit = k.student_limit, gps_seconds = k.gps_seconds, daily_announcements = k.daily_announcements, daily_gps = k.daily_gps, active = k.active, updated_at = now() where code = k.code;
  v_new := to_jsonb(k);
  -- Schools keep what they agreed to. Only when RADX says so do the new terms reach them, with the next month and with a message.
  if coalesce((p->>'apply')::boolean, false) and not k.by_radx then
   v_from := (date_trunc('month', private.stg_today()) + interval '1 month')::date;
   for r in update public.transport_subscriptions set pending = private.tp_terms(k.code), pending_from = v_from, assigned_by = v.user_id, updated_at = now() where package_code = k.code and pending is null returning school_id loop
    perform private.sub_notify(r.school_id, 'transport_package', 'info', 'Your transport package changes from '||to_char(v_from, 'DD Mon YYYY'), format('%s: Rs %s a month, %s active buses, %s bus students.', k.name, to_char(k.price_paise / 100.0, 'FM99,99,990.00'), coalesce(k.bus_limit::text, 'unlimited'), coalesce(k.student_limit::text, 'unlimited')), 'transport_terms:'||r.school_id||':'||extract(epoch from now())::bigint);
    perform private.sub_event(r.school_id, 'transport.terms_changed', 'radx', v.user_id, private.tp_terms(k.code) || jsonb_build_object('from', v_from), null);
   end loop;
  end if;
 elsif p_action in ('assign','decide_request') then
  if p_action = 'decide_request' then
   select * into q from public.transport_package_requests where id = (p->>'request_id')::uuid and status = 'pending' for update; if q.id is null then raise exception 'This request is already decided'; end if;
   v_school := q.school_id;
   if p->>'decision' = 'reject' then
    update public.transport_package_requests set status = 'rejected', decided_by = v.user_id, decided_at = now(), answer = v_reason where id = q.id;
    perform private.sub_notify(v_school, 'transport_package', 'warning', 'Transport package request declined', v_reason||' Your present package has not changed.', 'transport_request:'||q.id);
    perform private.sub_event(v_school, 'transport.request_rejected', 'radx', v.user_id, jsonb_build_object('package_code', q.package_code), null);
    perform private.platform_audit(v, 'transport.decide_request', 'transport_package', v_school, v_school, to_jsonb(q), jsonb_build_object('decision', 'reject'), v_reason); return '{"ok":true}';
   elsif p->>'decision' is distinct from 'approve' then raise exception 'Approve or decline the request'; end if;
   p := p || jsonb_build_object('code', q.package_code);
  end if;
  if v_school is null then raise exception 'Choose a school'; end if;
  select * into k from public.transport_packages where code = p->>'code' and active; if k.code is null then raise exception 'This package is not available'; end if;
  s := private.tp_plan(v_school); v_prev := private.tp_package_json(s);
  v_terms := private.tp_terms(k.code, private.tp_check_terms(p));
  -- the school agreed to the price it saw when it asked
  if q.id is not null and not k.by_radx and (v_terms->>'price_paise')::int > q.price_paise then raise exception 'The price has gone up since the school asked. Ask the school to send the request again.'; end if;
  v_from := private.tp_set_package(v_school, v_terms, v.user_id); perform private.tp_run_packages();
  if jsonb_typeof(p->'enforce') = 'boolean' then update public.transport_subscriptions set enforcement = case when (p->>'enforce')::boolean then 'enforce' else 'monitor' end where school_id = v_school; end if;
  if q.id is not null then update public.transport_package_requests set status = 'approved', decided_by = v.user_id, decided_at = now(), answer = v_reason where id = q.id; end if;
  s := private.tp_plan(v_school); v_new := private.tp_package_json(s);
  perform private.sub_event(v_school, 'transport.package_assigned', 'radx', v.user_id, v_terms || jsonb_build_object('from_code', v_prev->>'package_code', 'reason', v_reason, 'price_from', v_from), null);
  perform private.sub_notify(v_school, 'transport_package', 'success', 'Transport package: '||k.name, case when s.pending is not null and s.package_code <> k.code then 'It starts on '||to_char(v_from, 'DD Mon YYYY')||'.' else 'It is active now.' end||case when (v_terms->>'price_paise')::int > 0 then ' Rs '||to_char((v_terms->>'price_paise')::int / 100.0, 'FM99,99,990.00')||' a month from '||to_char(v_from, 'DD Mon YYYY')||', on your RADX invoice. Nothing is charged automatically.' else '' end, 'transport_assigned:'||v_school||':'||extract(epoch from now())::bigint);
 elsif p_action = 'cancel_pending' then
  s := private.tp_plan(v_school); if s.pending is null then raise exception 'No change is planned for this school'; end if;
  v_prev := s.pending; update public.transport_subscriptions set pending = null, pending_from = null, updated_at = now() where school_id = v_school;
  perform private.sub_event(v_school, 'transport.change_cancelled', 'radx', v.user_id, v_prev, null);
  perform private.sub_notify(v_school, 'transport_package', 'info', 'The planned transport package change was cancelled', 'Your present package stays as it is.', 'transport_cancelled:'||v_school||':'||extract(epoch from now())::bigint);
 elsif p_action = 'enforcement' then
  if p->>'enforcement' is null or p->>'enforcement' not in ('monitor','enforce') then raise exception 'Choose whether limits count'; end if;
  s := private.tp_plan(v_school); v_prev := jsonb_build_object('enforcement', s.enforcement); v_new := jsonb_build_object('enforcement', p->>'enforcement');
  update public.transport_subscriptions set enforcement = p->>'enforcement', updated_at = now() where school_id = v_school;
  perform private.sub_event(v_school, 'transport.enforcement', 'radx', v.user_id, v_new || jsonb_build_object('reason', v_reason), null);
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'transport.'||p_action, 'transport_package', coalesce(v_school, p->>'code'), v_school, v_prev, v_new, v_reason);
 return '{"ok":true}';
exception when check_violation or numeric_value_out_of_range or invalid_text_representation then raise exception 'One of these values is outside its allowed range'; end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname like 'tp\_%') or (n.nspname = 'public' and (p.proname like 'transport\_%' or p.proname like 'cc\_tp\_%')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'transport\_api\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
commit;
