-- Software Updates, part 2: the Parent Portal and the Bus Portal ask before they update.
--  * a version has a title, an update type (optional, recommended, critical with a deadline), schools and a rollout share;
--  * each phone keeps the version it runs until its user updates, a deadline passes, or RADX takes that version back;
--  * every phone's state and every step is recorded: offered, later, started, updated, failed.
-- Additive: columns and tables are added, and functions of 20270106090000_software_updates.sql are extended. No school record is changed.
--
-- Kept by the database:
--  * the live version of an app is always released to every school in full. A version for some schools never becomes the page that
--    new visitors get, until it is released to everyone through UPDATE NOW, with the same check of the live address;
--  * a phone is only offered what was released, for its own school and share;
--  * "updated" is written only when the phone itself has started the new version and said so.
begin;

alter table public.software_versions
 add column if not exists title text not null default '' check (length(title) <= 120),
 add column if not exists update_type text not null default 'recommended' check (update_type in ('optional','recommended','critical')),
 add column if not exists required_by timestamptz,                                   -- critical only; null: at once
 add column if not exists audience text not null default 'all' check (audience in ('all','selected')),
 add column if not exists rollout_percent integer not null default 100 check (rollout_percent between 1 and 100),
 add column if not exists paused boolean not null default false,
 add column if not exists released_at timestamptz;                                   -- null: no phone may run it
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'software_versions_required_by') then
  alter table public.software_versions add constraint software_versions_required_by check (required_by is null or update_type = 'critical');
  update public.software_versions v set released_at = v.published_at from public.software_products p, public.software_versions l
   where p.code = v.product_code and l.id = p.live_version_id and v.status = 'ready' and v.version_key <= l.version_key and exists (select 1 from public.software_updates u where u.to_version_id = v.id and u.status = 'succeeded');
 end if;
end $$;
create table if not exists public.software_version_schools (
 version_id uuid not null references public.software_versions(id) on delete cascade,
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 primary key (version_id, school_id)
);
alter table public.software_updates add column if not exists partial boolean not null default false,       -- released to some phones only; the live version stays
 add column if not exists undo jsonb;                                                                      -- what the switch changed, to put it back
alter table public.software_installs add column if not exists platform text check (length(platform) <= 40), add column if not exists offered text, add column if not exists error text,
 add column if not exists state text not null default 'none' check (state in ('none','offered','later','started','updated','failed')), add column if not exists state_at timestamptz;
create table if not exists public.software_install_events (
 id bigserial primary key,
 product_code text not null, install_key text not null,
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 event text not null check (event in ('offered','later','started','updated','failed')),
 from_version text not null, to_version text not null, error text check (length(error) <= 60),
 at timestamptz not null default now()
);
create index if not exists software_install_events_idx on public.software_install_events(product_code, at desc);
create index if not exists software_install_events_phone_idx on public.software_install_events(product_code, install_key, id desc);
do $$ declare t text; begin
 foreach t in array array['software_version_schools','software_install_events'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

------------------------------------------------------------------------------
-- Which version a phone may have
------------------------------------------------------------------------------
create or replace function private.software_key(p_version text) returns integer[] language sql immutable set search_path = '' as $$
 select coalesce(private.release_semver(p_version), array[-1]);
$$;
-- The share is taken from the phone and the version, so a phone that is in at 10 % is still in at 50 %.
create or replace function private.software_in_share(p_install text, p_version uuid, p_percent integer) returns boolean language sql immutable set search_path = '' as $$
 select p_percent >= 100 or ('x'||substr(md5(p_install||p_version), 1, 8))::bit(32)::bigint % 100 < p_percent;
$$;
create or replace function private.software_may_have(v public.software_versions, p_install text, p_school text) returns boolean language sql stable set search_path = '' as $$
 select v.released_at is not null and v.status = 'ready' and not v.paused and private.software_in_share(p_install, v.id, v.rollout_percent)
  and (v.audience = 'all' or exists (select 1 from public.software_version_schools s where s.version_id = v.id and s.school_id = p_school));
$$;
-- What this phone should be told. null: nothing. replace: its version was taken back, so it changes by itself at a quiet moment.
create or replace function private.software_offer(p_code text, p_install text, p_school text, p_version text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.software_versions; c public.software_versions; k integer[] := private.software_key(p_version); v_gone boolean; v_required timestamptz; v_live text;
begin
 v_gone := p_version <> 'original' and not exists (select 1 from public.software_versions x where x.product_code = p_code and x.version = p_version and x.released_at is not null and x.status = 'ready');
 select x.* into v from public.software_versions x where x.product_code = p_code and (v_gone or x.version_key > k) and private.software_may_have(x, p_install, p_school) order by x.version_key desc limit 1;
 if v.id is null then
  if not v_gone then return null; end if;
  v_live := private.software_live_version(p_code);                                    -- 'original' when no version is live
  return case when v_live <> p_version then jsonb_build_object('version', v_live, 'title', '', 'summary', '', 'notes', '[]'::jsonb, 'type', 'recommended', 'required_by', null, 'replace', true, 'size', 0) end;
 end if;
 -- a critical version between the two counts as well, with the earliest deadline
 if not v_gone then
  select min(coalesce(x.required_by, x.released_at)) into v_required from public.software_versions x
   where x.product_code = p_code and x.version_key > k and x.update_type = 'critical' and private.software_may_have(x, p_install, p_school);
 end if;
 return jsonb_build_object('version', v.version, 'title', v.title, 'summary', v.summary, 'notes', v.notes, 'type', case when v_required is not null then 'critical' else v.update_type end, 'required_by', v_required, 'replace', v_gone,
  'size', (select b.total_bytes from public.software_builds b where b.id = v.build_id));
end; $$;

-- The page itself, for the live website. p_version is what the phone says it runs (a cookie), or null for a new visitor.
-- Nobody is signed in here, so only a deadline that counts for every phone is enforced; the app enforces the others.
create or replace function public.software_page(p_code text, p_version text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.software_versions; v_live uuid; k integer[] := private.software_key(p_version);
begin
 select p.live_version_id into v_live from public.software_products p where p.code = p_code and p.kind = 'web';
 if not found then return null; end if;
 if p_version = 'original' or p_version ~ '^\d{1,4}\.\d{1,4}\.\d{1,4}$' then
  if not exists (select 1 from public.software_versions x where x.product_code = p_code and x.released_at is not null and x.status = 'ready' and not x.paused and x.audience = 'all' and x.rollout_percent = 100
    and x.update_type = 'critical' and x.version_key > k and coalesce(x.required_by, x.released_at) <= now()) then
   if p_version = 'original' then return jsonb_build_object('managed', false); end if;
   -- a version made before phones had the notice cannot ask its user: such a phone follows the live version, as it always did
   select x.* into v from public.software_versions x join public.software_builds b on b.id = x.build_id where x.product_code = p_code and x.version = p_version and x.released_at is not null and x.status = 'ready' and position('name="radx-updates"' in b.html) > 0;
  end if;
 end if;
 if v.id is null then select x.* into v from public.software_versions x where x.id = v_live; end if;
 if v.id is null then return jsonb_build_object('managed', false); end if;
 return (select jsonb_build_object('managed', true, 'version', v.version, 'build', b.build, 'html', b.html) from public.software_builds b where b.id = v.build_id);
end; $$;

------------------------------------------------------------------------------
-- What the phones say (called by transport-api, which has the phone's token)
------------------------------------------------------------------------------
create or replace function private.software_phone(p_app text, p_token_hash text, out o_key text, out o_school text) language plpgsql stable security definer set search_path = '' as $$
begin
 if p_app = 'parent_portal' then select s.id::text, t.school_id into o_key, o_school from public.transport_parent_sessions s join public.transport_parents t on t.id = s.parent_id where s.token_hash = p_token_hash and s.expires_at > now();
 elsif p_app = 'bus_portal' then select d.id::text, d.school_id into o_key, o_school from public.transport_devices d where d.token_hash = p_token_hash and d.status = 'active'; end if;
end; $$;

create or replace function public.software_check(p_app text, p_token_hash text, p_version text, p_platform text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; s text; i public.software_installs; o jsonb; v_state text; v_offered text;
begin
 select o_key, o_school into k, s from private.software_phone(p_app, p_token_hash);
 if k is null or not (p_version = 'original' or exists (select 1 from public.software_versions v where v.product_code = p_app and v.version = p_version)) then return null; end if;
 o := private.software_offer(p_app, k, s, p_version); v_offered := o->>'version';
 select * into i from public.software_installs x where x.product_code = p_app and x.install_key = k;
 v_state := coalesce(i.state, 'none');
 if i.version is distinct from p_version and i.version is not null then
  v_state := 'updated'; insert into public.software_install_events(product_code, install_key, school_id, event, from_version, to_version) values (p_app, k, s, 'updated', i.version, p_version);
 end if;
 if v_offered is not null and not (o->>'replace')::boolean and (v_offered is distinct from i.offered or v_state in ('none','updated')) then
  v_state := 'offered'; insert into public.software_install_events(product_code, install_key, school_id, event, from_version, to_version) values (p_app, k, s, 'offered', p_version, v_offered);
 elsif v_offered is null and v_state <> 'updated' then v_state := 'none'; end if;
 insert into public.software_installs as q (product_code, install_key, school_id, version, platform, offered, state, state_at) values (p_app, k, s, p_version, left(p_platform, 40), v_offered, v_state, now())
 on conflict (product_code, install_key) do update set version = excluded.version, school_id = excluded.school_id, platform = coalesce(excluded.platform, q.platform), offered = excluded.offered, last_seen = now(),
   state = excluded.state, state_at = case when q.state is distinct from excluded.state or q.version <> excluded.version then now() else q.state_at end, error = case when excluded.state = 'failed' then q.error end
  where (q.version, q.offered, q.state) is distinct from (excluded.version, excluded.offered, excluded.state) or q.last_seen < now() - interval '10 minutes';
 return o;
end; $$;

-- later, started or failed. "started" answers with the files of the new version, so that the phone can load and check them first.
create or replace function public.software_phone_event(p_app text, p_token_hash text, p_event text, p_from text, p_to text, p_error text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; s text; o jsonb; b public.software_builds; e public.software_install_events;
begin
 select o_key, o_school into k, s from private.software_phone(p_app, p_token_hash);
 if k is null or p_event not in ('later','started','failed') or not exists (select 1 from public.software_installs i where i.product_code = p_app and i.install_key = k) then return null; end if;
 if not (p_to = 'original' or exists (select 1 from public.software_versions v where v.product_code = p_app and v.version = p_to)) or not (p_from = 'original' or exists (select 1 from public.software_versions v where v.product_code = p_app and v.version = p_from)) then return null; end if;
 if p_event = 'started' then
  o := private.software_offer(p_app, k, s, p_from);
  if o->>'version' is distinct from p_to then return jsonb_build_object('ok', false); end if;
  select x.* into b from public.software_builds x join public.software_versions v on v.build_id = x.id where v.product_code = p_app and v.version = p_to;
 end if;
 select * into e from public.software_install_events x where x.product_code = p_app and x.install_key = k order by x.id desc limit 1;
 if e.id is null or (e.event, e.to_version) is distinct from (p_event, p_to) or e.at < now() - interval '1 minute' then
  insert into public.software_install_events(product_code, install_key, school_id, event, from_version, to_version, error) values (p_app, k, s, p_event, p_from, p_to, case when p_event = 'failed' then left(coalesce(p_error, 'unknown'), 60) end);
 end if;
 update public.software_installs set state = p_event, state_at = now(), last_seen = now(), offered = p_to, error = case when p_event = 'failed' then left(coalesce(p_error, 'unknown'), 60) end where product_code = p_app and install_key = k;
 return jsonb_build_object('ok', true, 'build', b.build, 'files', coalesce((select jsonb_agg(jsonb_build_object('path', f->>'path', 'size', (f->>'size')::bigint, 'sha256', f->>'sha256')) from jsonb_array_elements(b.files) f), '[]'));
end; $$;

------------------------------------------------------------------------------
-- Control Center: the settings of a version
------------------------------------------------------------------------------
create or replace function private.software_settings(p_version uuid, p jsonb) returns public.software_versions language plpgsql security definer set search_path = '' as $$
declare v public.software_versions; v_type text; v_by timestamptz; v_audience text; v_percent integer; v_schools text[];
begin
 select * into v from public.software_versions where id = p_version for update;
 v_type := coalesce(p->>'update_type', v.update_type); v_audience := coalesce(p->>'audience', v.audience); v_percent := coalesce((p->>'rollout_percent')::integer, v.rollout_percent);
 v_by := case when v_type <> 'critical' then null when p ? 'required_by' then (p->>'required_by')::timestamptz else v.required_by end;
 if v_type not in ('optional','recommended','critical') then raise exception 'Choose the update type'; end if;
 if v_by is distinct from v.required_by and v_by is not null and (v_by < now() or v_by > now() + interval '90 days') then raise exception 'The deadline must be in the next 90 days'; end if;
 if length(btrim(coalesce(p->>'title', v.title))) > 120 then raise exception 'The title can have up to 120 characters'; end if;
 if v_audience not in ('all','selected') then raise exception 'Choose which schools get this version'; end if;
 if v_percent not between 1 and 100 then raise exception 'The rollout must be between 1 and 100 percent'; end if;
 if exists (select 1 from public.software_products x where x.live_version_id = v.id) and (v_audience, v_percent) is distinct from ('all', 100) then raise exception 'This version is live for every school. Roll back to take it away.'; end if;
 if v.released_at is not null and (v.audience, v.rollout_percent) is distinct from ('all', 100) and (v_audience, v_percent) = ('all', 100) then raise exception 'To give this version to every school, use Release to everyone. RADX then checks the live app.'; end if;
 if v_audience = 'selected' then
  if p ? 'schools' then
   select array_agg(distinct t.school_id) into v_schools from public.school_tenants t where t.school_id in (select jsonb_array_elements_text(p->'schools'));
   if v_schools is null or cardinality(v_schools) <> (select count(distinct x) from jsonb_array_elements_text(p->'schools') x) then raise exception 'Choose at least one school from the list'; end if;
   delete from public.software_version_schools where version_id = v.id; insert into public.software_version_schools select v.id, unnest(v_schools);
  elsif not exists (select 1 from public.software_version_schools where version_id = v.id) then raise exception 'Choose at least one school'; end if;
 else delete from public.software_version_schools where version_id = v.id; end if;
 update public.software_versions set title = coalesce(btrim(p->>'title'), title), update_type = v_type, required_by = v_by, audience = v_audience, rollout_percent = v_percent, paused = coalesce((p->>'paused')::boolean, paused) where id = v.id returning * into v;
 return v;
end; $$;
create or replace function private.software_version_json(v public.software_versions) returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('title', v.title, 'update_type', v.update_type, 'required_by', v.required_by, 'audience', v.audience, 'rollout_percent', v.rollout_percent, 'paused', v.paused, 'released_at', v.released_at,
  'schools', (select coalesce(jsonb_agg(s.school_id order by s.school_id), '[]') from public.software_version_schools s where s.version_id = v.id));
$$;

create or replace function public.cc_software_version(p_action text, p_params jsonb, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.platform_admins; v_reason text; v public.software_versions; o jsonb; n jsonb;
begin
 a := private.release_owner(); v_reason := private.platform_need_reason(p_reason);
 perform 1 from public.software_products where code = p_params->>'product' for update;
 select * into v from public.software_versions where id = (p_params->>'target')::uuid and product_code = p_params->>'product';
 if v.id is null then raise exception 'Version not found'; end if;
 if v.status = 'withdrawn' then raise exception 'Version % was withdrawn', v.version; end if;
 if exists (select 1 from public.software_updates u where u.product_code = v.product_code and u.status in ('queued','deploying','verifying','restoring')) then raise exception 'An update of this app is running. Wait until it has finished.'; end if;
 o := private.software_version_json(v);
 if p_action = 'settings' then v := private.software_settings(v.id, p_params);
 elsif p_action = 'recall' then
  if v.released_at is null then raise exception 'No phone has this version'; end if;
  if exists (select 1 from public.software_products x where x.live_version_id = v.id) then raise exception 'This version is live for every school. Roll back to take it away.'; end if;
  if exists (select 1 from public.software_products x join public.software_versions l on l.id = x.live_version_id where x.code = v.product_code and l.version_key > v.version_key) then raise exception 'A newer version is live, so phones leave this one by updating.'; end if;
  update public.software_versions set released_at = null where id = v.id returning * into v;
 else raise exception 'Unknown action'; end if;
 n := private.software_version_json(v);
 perform private.platform_audit(a, 'software.'||case p_action when 'settings' then 'version_settings' else 'version_recalled' end, 'software_version', v.id::text, null, o, n||jsonb_build_object('product', v.product_code, 'version', v.version), v_reason);
 return n;
end; $$;

------------------------------------------------------------------------------
-- The update itself: to every phone, or to a part of them
------------------------------------------------------------------------------
create or replace function public.software_worker_switch(p_id uuid, p_lease uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease); r public.app_releases; ids uuid[]; v public.software_versions; v_undo jsonb;
begin
 if u.switched_at is not null then return; end if;
 if u.status <> 'deploying' then raise exception 'Only a running update can be switched'; end if;
 if u.to_release_id is not null then
  select * into r from public.app_releases where id = u.to_release_id for update;
  if u.kind = 'update' then
   if r.status <> 'published' then update public.app_releases set status = 'published', published_at = now(), published_by = u.requested_by, scheduled_for = null where id = r.id; end if;
  else
   if r.status = 'deprecated' then update public.app_releases set status = 'published' where id = r.id; end if;
   with w as (update public.app_releases q set status = 'withdrawn', status_note = left('RADX went back to version '||r.version||'.', 600) where q.product_id = r.product_id and q.status in ('published','deprecated') and q.version_key > r.version_key returning q.id) select array_agg(id) into ids from w;
  end if;
 else
  select * into v from public.software_versions where id = u.to_version_id for update;
  if v.status = 'withdrawn' then raise exception 'Version % was withdrawn', u.to_version; end if;
  if u.kind = 'rollback' then
   -- phones may no longer run anything newer
   select coalesce(jsonb_object_agg(x.id, x.released_at), '{}') into v_undo from public.software_versions x where x.product_code = u.product_code and x.released_at is not null and x.version_key > private.software_key(u.to_version);
   update public.software_versions set released_at = null where id in (select key::uuid from jsonb_each(v_undo)); v_undo := jsonb_build_object('released', v_undo);
   if v.released_at is null then update public.software_versions set released_at = now() where id = v.id; end if;
  else
   v_undo := jsonb_build_object('released_at', v.released_at, 'audience', v.audience, 'rollout_percent', v.rollout_percent, 'paused', v.paused, 'schools', private.software_version_json(v)->'schools');
   if u.partial then update public.software_versions set released_at = coalesce(released_at, now()), paused = false where id = v.id;
   else
    update public.software_versions set released_at = coalesce(released_at, now()), paused = false, audience = 'all', rollout_percent = 100 where id = v.id;
    delete from public.software_version_schools where version_id = v.id;
   end if;
  end if;
  if not u.partial then update public.software_products set live_version_id = u.to_version_id where code = u.product_code; end if;
 end if;
 update public.software_updates set switched_at = now(), status = 'verifying', withdrawn_releases = coalesce(ids, '{}'), undo = v_undo where id = u.id;
end; $$;

create or replace function public.software_worker_restore(p_id uuid, p_lease uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease);
begin
 update public.software_updates set status = 'restoring', error = coalesce(error, left(p_error, 600)) where id = u.id;
 if u.status = 'restoring' or u.switched_at is null then return; end if;
 if u.to_release_id is not null then
  if u.kind = 'update' then update public.app_releases set status = 'withdrawn', status_note = 'Withdrawn: the check after publishing failed.' where id = u.to_release_id and status = 'published';
  else update public.app_releases set status = 'published', status_note = '' where id = any(u.withdrawn_releases) and status = 'withdrawn' and not is_unsafe; end if;
 else
  if not u.partial then update public.software_products set live_version_id = u.from_version_id where code = u.product_code; end if;
  if u.kind = 'rollback' then update public.software_versions v set released_at = (x.value #>> '{}')::timestamptz from jsonb_each(coalesce(u.undo->'released', '{}')) x where v.id = x.key::uuid;
  else
   update public.software_versions set released_at = (u.undo->>'released_at')::timestamptz, audience = coalesce(u.undo->>'audience', audience), rollout_percent = coalesce((u.undo->>'rollout_percent')::integer, rollout_percent), paused = coalesce((u.undo->>'paused')::boolean, paused) where id = u.to_version_id;
   insert into public.software_version_schools select u.to_version_id, t.school_id from public.school_tenants t where t.school_id in (select jsonb_array_elements_text(coalesce(u.undo->'schools', '[]'))) on conflict do nothing;
  end if;
 end if;
end; $$;

-- Small changes inside the longer functions of part 1. Each fails loudly when that function is not what this file expects.
select private.swap_in_function('public.software_worker_claim()'::regprocedure, $s$'from_release', u.from_release_id)$s$, $s$'from_release', u.from_release_id, 'partial', u.partial)$s$);
select private.swap_in_function('public.software_worker_finish(uuid,uuid,boolean,text,boolean)'::regprocedure, $s$coalesce(private.software_live_version(u.product_code), '') <> u.to_version then$s$,
 $s$(case when u.partial then not exists (select 1 from public.software_versions v where v.id = u.to_version_id and v.released_at is not null) else coalesce(private.software_live_version(u.product_code), '') <> u.to_version end) then$s$);
select private.swap_in_function('public.software_worker_finish(uuid,uuid,boolean,text,boolean)'::regprocedure, $s$set live_since = now() where code = u.product_code;$s$, $s$set live_since = now() where code = u.product_code and not u.partial;$s$);
select private.swap_in_function('public.software_worker_finish(uuid,uuid,boolean,text,boolean)'::regprocedure, $s$||' complete: '||u.to_version||' is live and was checked.');$s$, $s$||' complete: '||u.to_version||case when u.partial then ' is offered to the chosen phones and was checked.' else ' is live and was checked.' end);$s$);
select private.swap_in_function('public.software_worker_finish(uuid,uuid,boolean,text,boolean)'::regprocedure, $s$p.name||case u.kind when 'update' then ' updated to '$s$, $s$p.name||case when u.partial then ': some phones are offered ' when u.kind = 'update' then ' updated to '$s$);
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$ a.user_id) returning * into v;$s$, $s$ a.user_id) returning * into v;
  v := private.software_settings(v.id, p_params);$s$);
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$x := jsonb_build_object('product', p.code, 'version', v.version, 'build', b.build);$s$, $s$x := private.software_version_json(v)||jsonb_build_object('product', p.code, 'version', v.version, 'build', b.build);$s$);
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$ v_at, v_reason, a.user_id, a.email) returning * into u;$s$, $s$ v_at, v_reason, a.user_id, a.email) returning * into u;
 if p.kind = 'web' and v_kind = 'update' and not coalesce((p_params->>'everyone')::boolean, false) and (v.audience = 'selected' or v.rollout_percent < 100) then update public.software_updates set partial = true where id = u.id returning * into u; end if;$s$);
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$  if v_kind = 'rollback' and v.id is not null and not exists$s$, $s$  if v_kind = 'update' and v.released_at is not null and (v.audience = 'selected' or v.rollout_percent < 100) and not coalesce((p_params->>'everyone')::boolean, false) then raise exception 'Version % is already offered to its schools', v.version; end if;
  if v_kind = 'rollback' and v.id is not null and not exists$s$);
select private.swap_in_function('public.cc_software()'::regprocedure, $s$'size', b.total_bytes,
     'was_live'$s$, $s$'size', b.total_bytes, 'settings', private.software_version_json(v),
     'was_live'$s$);
-- a build made before phones could choose cannot ask its user, so it cannot become a version any more
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$  v := private.software_settings(v.id, p_params);$s$, $s$  if position('name="radx-updates"' in b.html) = 0 then raise exception 'This build is older than the update notice. Choose a newer build.'; end if;
  v := private.software_settings(v.id, p_params);$s$);
-- a withdrawn version may not stay on a phone
select private.swap_in_function('public.cc_software_action(text,jsonb,text)'::regprocedure, $s$set status = 'withdrawn' where id = v_target::uuid$s$, $s$set status = 'withdrawn', released_at = null where id = v_target::uuid$s$);

------------------------------------------------------------------------------
-- Control Center: who runs what
------------------------------------------------------------------------------
-- One line for each phone or computer seen in the last 60 days, with what it should run. wants: the version it can update to now.
create or replace function private.software_phones(p_code text default null)
returns table(code text, install_key text, school_id text, version text, platform text, last_seen timestamptz, wants text, state text, error text, state_at timestamptz, label text)
language plpgsql stable security definer set search_path = '' as $$
declare d public.app_releases := private.software_desktop_live();
begin
 return query
 with seen as (
  select 'parent_portal'::text c, s.id::text k, t.school_id sid, i.version v, i.platform p, s.last_used_at ls, i.state st, i.error e, i.state_at sa, i.offered o, null::text l from public.transport_parent_sessions s join public.transport_parents t on t.id = s.parent_id and t.status = 'active'
   left join public.software_installs i on i.product_code = 'parent_portal' and i.install_key = s.id::text where coalesce(p_code, 'parent_portal') = 'parent_portal' and s.expires_at > now() and s.last_used_at > now() - interval '60 days'
  union all select 'bus_portal', x.id::text, x.school_id, i.version, coalesce(i.platform, x.platform), coalesce(x.last_sync_at, x.activated_at), i.state, i.error, i.state_at, i.offered, coalesce('Bus '||nullif(b.bus_number, ''), b.registration_number)
   from public.transport_devices x left join public.school_transport_buses b on b.school_id = x.school_id and b.id = x.bus_id
   left join public.software_installs i on i.product_code = 'bus_portal' and i.install_key = x.id::text where coalesce(p_code, 'bus_portal') = 'bus_portal' and x.status = 'active'
  union all select 'acadamix_desktop', i.install_key, i.school_id, i.version, 'Windows', i.last_seen, 'none', null, null, null, null from public.software_installs i where coalesce(p_code, 'acadamix_desktop') = 'acadamix_desktop' and i.product_code = 'acadamix_desktop' and i.last_seen > now() - interval '60 days'),
 -- phones in the same position get the same answer, so it is worked out once for each school and version unless a version has a share
 staged as (select distinct x.product_code from public.software_versions x where x.released_at is not null and x.rollout_percent < 100 and x.status = 'ready'),
 marked as (select s.*, case when s.c in (select product_code from staged) then s.k else '' end g from seen s),
 answers as (select q.c, q.sid, q.v, q.g, private.software_offer(q.c, q.g, q.sid, q.v)->>'version' w from (select distinct m.c, m.sid, m.v, m.g from marked m where m.v is not null and m.c <> 'acadamix_desktop') q)
 select m.c, m.k, m.sid, m.v, m.p, m.ls, coalesce(a.w, case when m.c = 'acadamix_desktop' and d.id is not null and private.release_semver(m.v) < d.version_key then d.version end),
  case when m.v is null then 'unknown' when a.w is null and not (m.c = 'acadamix_desktop' and d.id is not null and private.release_semver(m.v) < d.version_key) then 'current'
   when m.st in ('offered','later','started','failed') and m.o = a.w then m.st else 'waiting' end, case when m.st = 'failed' and m.o = a.w then m.e end, m.sa, m.l
  from marked m left join answers a on a.c = m.c and a.sid = m.sid and a.v = m.v and a.g = m.g;
end; $$;

create or replace function private.software_installs_json()
returns jsonb language sql stable security definer set search_path = '' as $$
 with p as materialized (select * from private.software_phones()),
 per as (select code, school_id, count(*) total, count(*) filter (where state = 'current') on_live, count(*) filter (where state not in ('current','unknown')) older, count(*) filter (where state = 'unknown') unknown,
   count(*) filter (where state = 'later') later, count(*) filter (where state = 'started') started, count(*) filter (where state = 'failed') failed, max(last_seen) last_seen from p group by 1, 2)
 select coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'school_id', x.school_id, 'school_name', t.school_name, 'total', x.total, 'current', x.on_live, 'older', x.older, 'unknown', x.unknown, 'later', x.later, 'started', x.started, 'failed', x.failed, 'last_seen', x.last_seen,
   'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', q.version, 'count', q.n) order by q.n desc), '[]') from (select m.version, count(*) n from p m where m.code = x.code and m.school_id = x.school_id and m.version is not null group by 1) q)) order by x.failed desc, x.older desc, t.school_name), '[]')
 from per x join public.school_tenants t on t.school_id = x.school_id;
$$;

-- The phones themselves, 50 at a time. A parent's phone has only a short code here: no name, number or key leaves the database.
create or replace function public.cc_software_phones(p_filter jsonb default '{}', p_page integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f jsonb := coalesce(p_filter, '{}'); r jsonb;
begin
 perform private.platform_require('releases.read');
 with p as materialized (select x.*, t.school_name from private.software_phones(nullif(f->>'product', '')) x join public.school_tenants t on t.school_id = x.school_id where x.code <> 'acadamix_desktop'),
 hit as (select * from p where (coalesce(f->>'school', '') = '' or p.school_id = f->>'school') and (coalesce(f->>'version', '') = '' or coalesce(p.version, 'unknown') = f->>'version')
   and (coalesce(f->>'platform', '') = '' or coalesce(p.platform, 'Not reported') = f->>'platform') and (coalesce(f->>'state', '') = '' or p.state = f->>'state' or (f->>'state' = 'older' and p.state not in ('current','unknown'))))
 select jsonb_build_object('total', (select count(*) from hit),
  'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', upper(substr(md5(h.install_key), 1, 6)), 'label', h.label, 'product', h.code, 'school_id', h.school_id, 'school_name', h.school_name, 'version', h.version, 'platform', h.platform, 'wants', h.wants, 'state', h.state, 'error', h.error, 'state_at', h.state_at, 'last_seen', h.last_seen) order by h.o), '[]')
   from (select hit.*, row_number() over (order by (state = 'failed') desc, (state in ('current','unknown')), last_seen desc, install_key) o from hit order by o limit 50 offset greatest(coalesce(p_page, 0), 0) * 50) h),
  'versions', (select coalesce(jsonb_agg(distinct coalesce(p.version, 'unknown')), '[]') from p), 'platforms', (select coalesce(jsonb_agg(distinct coalesce(p.platform, 'Not reported')), '[]') from p),
  'schools', (select coalesce(jsonb_agg(jsonb_build_object('id', q.school_id, 'name', q.school_name) order by q.school_name), '[]') from (select distinct school_id, school_name from p) q)) into r;
 return r;
end; $$;

-- What happened on the phones: totals of each version, and the latest steps.
create or replace function public.cc_software_activity(p_product text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.platform_require('releases.read');
 return jsonb_build_object(
  'versions', (select coalesce(jsonb_agg(to_jsonb(q) order by q.last_at desc), '[]') from (select e.product_code product, e.to_version version, count(distinct e.install_key) filter (where e.event = 'offered') offered, count(distinct e.install_key) filter (where e.event = 'started') started,
     count(distinct e.install_key) filter (where e.event = 'updated') updated, count(distinct e.install_key) filter (where e.event = 'failed') failed, max(e.at) last_at from public.software_install_events e where p_product is null or e.product_code = p_product group by 1, 2) q),
  'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'product', e.product_code, 'phone', upper(substr(md5(e.install_key), 1, 6)), 'school_name', t.school_name, 'event', e.event, 'from', e.from_version, 'to', e.to_version, 'error', e.error) order by e.id desc), '[]')
     from (select * from public.software_install_events x where p_product is null or x.product_code = p_product order by x.id desc limit 200) e join public.school_tenants t on t.school_id = e.school_id));
end; $$;

-- The list of schools for the publish form.
create or replace function public.cc_software_schools()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.platform_require('releases.read');
 return (select coalesce(jsonb_agg(jsonb_build_object('id', t.school_id, 'name', t.school_name) order by t.school_name), '[]') from public.school_tenants t);
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname in ('private','public') and p.proname like 'software\_%') or (n.nspname = 'public' and p.proname like 'cc\_software%') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname in ('software_live','software_page') then 'anon, authenticated, service_role' when f.proname like 'software\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
commit;
