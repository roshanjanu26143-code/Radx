-- Software Updates: versions, updates, rollback and version reports for the three RADX apps, each on its own.
--   acadamix_desktop  the Windows app. Its versions are the ones in app_releases; an update publishes one of them.
--   parent_portal     /parent/      } built once by GitHub, kept unchanged in storage, and switched by changing one row here.
--   bus_portal        /bus-device   }
-- Additive only: no school table is changed. docs/software-updates.md describes the whole path.
--
-- Kept by the database, whatever a screen or an edge function does:
--  * only the RADX Super Owner (releases.manage) can publish a version, update, schedule, cancel or roll back;
--  * an update belongs to one app and can only change that app's row;
--  * an update is 'succeeded' only after it was switched AND the live address was checked (verified_at);
--  * one update at a time per app.

create table if not exists public.software_products (
  code text primary key check (code in ('acadamix_desktop','parent_portal','bus_portal')),
  name text not null,
  kind text not null check (kind in ('desktop','web')),
  live_path text not null,
  live_version_id uuid,                     -- web apps only; null: the page that comes with the Acadamix website
  live_since timestamptz,
  sort_order integer not null,
  check (kind = 'web' or live_version_id is null)
);
insert into public.software_products(code, name, kind, live_path, sort_order) values
 ('acadamix_desktop','RADX Acadamix Desktop App','desktop','/acadamix/download',1),
 ('parent_portal','RADX Parent Portal','web','/parent/',2),
 ('bus_portal','RADX Bus Portal','web','/bus-device',3)
on conflict (code) do nothing;

-- One finished build of a web app. Written only by the software-updates function, for builds made by GitHub from main.
create table if not exists public.software_builds (
  id uuid primary key default gen_random_uuid(),
  product_code text not null references public.software_products(code) check (product_code <> 'acadamix_desktop'),
  build text not null check (build ~ '^[0-9a-f]{7}-[0-9]{1,12}$'),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  commit_message text not null default '' check (length(commit_message) <= 300),
  run_url text not null,
  html text not null check (length(html) between 100 and 60000),
  files jsonb not null check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) between 1 and 400),
  total_bytes bigint not null check (total_bytes > 0),
  status text not null default 'receiving' check (status in ('receiving','ready')),
  created_at timestamptz not null default now(),
  unique (product_code, build)
);

create table if not exists public.software_versions (
  id uuid primary key default gen_random_uuid(),
  product_code text not null references public.software_products(code) check (product_code <> 'acadamix_desktop'),
  version text not null check (version ~ '^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$'),
  version_key integer[] generated always as (private.release_semver(version)) stored,
  build_id uuid not null references public.software_builds(id),
  summary text not null default '' check (length(summary) <= 600),
  notes jsonb not null check (jsonb_typeof(notes) = 'array' and jsonb_array_length(notes) between 1 and 40 and length(notes::text) <= 30000),
  status text not null default 'ready' check (status in ('ready','withdrawn')),
  published_by uuid not null,
  published_at timestamptz not null default now(),
  unique (product_code, version)
);
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'software_products_live_fk') then
  alter table public.software_products add constraint software_products_live_fk foreign key (live_version_id) references public.software_versions(id);
 end if;
end $$;

create table if not exists public.software_updates (
  id uuid primary key default gen_random_uuid(),
  product_code text not null references public.software_products(code),
  kind text not null check (kind in ('update','rollback')),
  from_version_id uuid references public.software_versions(id),
  to_version_id uuid references public.software_versions(id),
  from_release_id uuid references public.app_releases(id),
  to_release_id uuid references public.app_releases(id),
  from_version text not null,               -- as shown; 'original' is the page that comes with the website
  to_version text not null,
  withdraw_from boolean not null default false,
  status text not null check (status in ('scheduled','queued','deploying','verifying','restoring','succeeded','failed','cancelled')),
  progress integer not null default 0 check (progress between 0 and 100),
  step text not null default '',
  error text,
  restored boolean,                         -- after a failure: is the earlier version back and checked? null: nothing had been changed
  switched_at timestamptz,
  verified_at timestamptz,
  scheduled_for timestamptz,
  reason text not null,
  requested_by uuid not null,
  requested_email text not null,
  withdrawn_releases uuid[] not null default '{}',
  lease uuid, lease_until timestamptz, attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  check (status <> 'succeeded' or (switched_at is not null and verified_at is not null and progress = 100)),
  check (status <> 'scheduled' or scheduled_for is not null)
);
create unique index if not exists software_updates_one_running on public.software_updates(product_code) where status in ('queued','deploying','verifying','restoring');
create unique index if not exists software_updates_one_planned on public.software_updates(product_code) where status = 'scheduled';
create index if not exists software_updates_product_idx on public.software_updates(product_code, created_at desc);

create table if not exists public.software_update_logs (
  id bigserial primary key,
  update_id uuid not null references public.software_updates(id) on delete cascade,
  at timestamptz not null default clock_timestamp(),
  level text not null check (level in ('info','good','bad')),
  message text not null check (length(message) <= 600)
);
create index if not exists software_update_logs_idx on public.software_update_logs(update_id, id);

-- Which version an activated phone or an installed Windows app last said it runs. No name, address or number.
create table if not exists public.software_installs (
  product_code text not null references public.software_products(code),
  install_key text not null check (length(install_key) between 8 and 80),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  version text not null check (length(version) <= 40),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (product_code, install_key)
);
create index if not exists software_installs_school_idx on public.software_installs(school_id);

do $$ declare t text; begin
 foreach t in array array['software_products','software_builds','software_versions','software_updates','software_update_logs','software_installs'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

-- A published version and a finished build never change.
create or replace function private.software_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_table_name = 'software_versions' then
  if (new.product_code, new.version, new.build_id) is distinct from (old.product_code, old.version, old.build_id) then raise exception 'A published version cannot be changed. Publish a new version.'; end if;
  if new.status = 'withdrawn' and exists (select 1 from public.software_products p where p.live_version_id = new.id) then raise exception 'This version is live. Roll back to another version first.'; end if;
 elsif old.status = 'ready' then raise exception 'A finished build cannot be changed'; end if;
 return new;
end; $$;
create or replace trigger software_versions_guard before update on public.software_versions for each row execute function private.software_guard();
create or replace trigger software_builds_guard before update on public.software_builds for each row execute function private.software_guard();

------------------------------------------------------------------------------
-- What the live website asks: which build of an app is live now
------------------------------------------------------------------------------
create or replace function public.software_live(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('managed', p.live_version_id is not null, 'version', v.version, 'build', b.build, 'html', b.html)
 from public.software_products p left join public.software_versions v on v.id = p.live_version_id left join public.software_builds b on b.id = v.build_id
 where p.code = p_code and p.kind = 'web';
$$;

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------
-- The desktop version schools are offered now: the newest published one on a channel that is public.
create or replace function private.software_desktop_live()
returns public.app_releases language sql stable security definer set search_path = '' as $$
 select r.* from public.app_releases r join public.release_products p on p.id = r.product_id and p.slug = 'acadamix' join public.release_channels c on c.code = r.channel and c.is_public
 where r.status = 'published' order by r.version_key desc limit 1;
$$;
create or replace function private.software_live_version(p_code text)
returns text language sql stable security definer set search_path = '' as $$
 select case when p_code = 'acadamix_desktop' then (select (private.software_desktop_live()).version)
  else coalesce((select v.version from public.software_products p join public.software_versions v on v.id = p.live_version_id where p.code = p_code), 'original') end;
$$;
create or replace function private.software_log(p_update uuid, p_level text, p_message text)
returns void language sql security definer set search_path = '' as $$
 insert into public.software_update_logs(update_id, level, message) values (p_update, p_level, left(p_message, 600));
$$;
-- Wakes the worker. It is also woken every minute while something waits, so a lost call only costs time.
create or replace function private.software_kick()
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/software-updates/run',
  headers := jsonb_build_object('Content-Type','application/json','x-radx-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_cron_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 10000);
exception when others then raise warning 'software_kick: %', sqlerrm;
end; $$;
create or replace function private.software_tick()
returns void language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from public.software_updates where (status = 'scheduled' and scheduled_for <= now()) or status = 'queued' or (status in ('deploying','verifying','restoring') and lease_until < now())) then perform private.software_kick(); end if;
end; $$;

create or replace function private.software_notify(u public.software_updates, p_priority text, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id bigint; s public.platform_settings;
begin
 insert into public.platform_notifications(dedupe_key, category, priority, title, body, link) values ('software:'||u.id, 'system', p_priority, left(p_title,200), left(p_body,500), '/software-updates?update='||u.id)
 on conflict (dedupe_key) do nothing returning id into v_id;
 select * into s from public.platform_settings where id;
 if v_id is not null and s.notify_email_enabled and array_position(array['low','normal','high','critical'], p_priority) >= array_position(array['low','normal','high','critical'], s.notify_min_priority) then
  insert into public.platform_email_logs(category, template_code, recipient, subject, body_text, dedupe_key)
  select 'admin_notification', 'admin_notification', r, '[RADX] '||left(p_title,150), p_title||E'\n\n'||p_body, 'notif:'||v_id||':'||lower(r) from unnest(s.notify_email_to) r where r ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' on conflict (dedupe_key) do nothing;
 end if;
end; $$;

------------------------------------------------------------------------------
-- Control Center
------------------------------------------------------------------------------
create or replace function private.software_update_json(u public.software_updates)
returns jsonb language sql stable security definer set search_path = '' as $$
 select to_jsonb(u) - array['lease','lease_until','requested_by','withdrawn_releases'];
$$;

create or replace function public.cc_software()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.platform_admins; d public.app_releases; v_products jsonb := '[]'; p public.software_products; v_versions jsonb; v_live text;
begin
 a := private.platform_require('releases.read'); d := private.software_desktop_live();
 for p in select * from public.software_products order by sort_order loop
  v_live := private.software_live_version(p.code);
  if p.kind = 'web' then
   select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'summary', v.summary, 'notes', v.notes, 'withdrawn', v.status = 'withdrawn', 'is_live', v.id is not distinct from p.live_version_id, 'blockers', '[]'::jsonb,
     'published_at', v.published_at, 'published_by', (select x.email from public.platform_admins x where x.user_id = v.published_by), 'build', b.build, 'commit_message', b.commit_message, 'run_url', b.run_url, 'size', b.total_bytes,
     'was_live', exists (select 1 from public.software_updates u where u.to_version_id = v.id and u.status = 'succeeded')) order by v.version_key desc), '[]')
    into v_versions from public.software_versions v join public.software_builds b on b.id = v.build_id where v.product_code = p.code;
  else
   select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'summary', r.summary, 'notes', private.release_notes_json(r.id), 'withdrawn', r.status = 'withdrawn', 'is_live', r.id is not distinct from d.id, 'blockers', to_jsonb(private.release_blockers(r)),
     'published_at', r.published_at, 'published_by', (select x.email from public.platform_admins x where x.user_id = r.published_by), 'channel', r.channel, 'release_status', r.status, 'size', r.file_size, 'was_live', r.published_at is not null) order by r.version_key desc), '[]')
    into v_versions from public.app_releases r join public.release_products x on x.id = r.product_id and x.slug = 'acadamix' join public.release_channels c on c.code = r.channel and c.is_public where r.status <> 'draft';
  end if;
  v_products := v_products || jsonb_build_object('code', p.code, 'name', p.name, 'kind', p.kind, 'live_path', p.live_path, 'live_version', v_live,
   'last_updated', case when p.kind = 'web' then p.live_since else d.published_at end, 'versions', v_versions,
   'builds', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'build', b.build, 'commit_message', b.commit_message, 'run_url', b.run_url, 'size', b.total_bytes, 'created_at', b.created_at, 'used_by', (select max(v.version) from public.software_versions v where v.build_id = b.id)) order by b.created_at desc), '[]')
      from (select * from public.software_builds where product_code = p.code and status = 'ready' order by created_at desc limit 20) b),
   'updates', (select coalesce(jsonb_agg(private.software_update_json(u) order by u.created_at desc), '[]') from (select * from public.software_updates where product_code = p.code order by created_at desc limit 60) u));
 end loop;
 return jsonb_build_object('can_manage', a.role_code = 'super_owner', 'now', now(), 'products', v_products, 'installs', private.software_installs_json());
end; $$;

-- Per school and app: how many phones or computers run the live version, an older one, or have not said yet. Seen in the last 60 days.
create or replace function private.software_installs_json()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d public.app_releases := private.software_desktop_live(); r jsonb;
begin
 with seen as (
  select 'parent_portal'::text code, t.school_id, i.version, s.last_used_at last_seen from public.transport_parent_sessions s join public.transport_parents t on t.id = s.parent_id and t.status = 'active'
   left join public.software_installs i on i.product_code = 'parent_portal' and i.install_key = s.id::text where s.expires_at > now() and s.last_used_at > now() - interval '60 days'
  union all select 'bus_portal', x.school_id, i.version, coalesce(x.last_sync_at, x.activated_at) from public.transport_devices x
   left join public.software_installs i on i.product_code = 'bus_portal' and i.install_key = x.id::text where x.status = 'active'
  union all select 'acadamix_desktop', i.school_id, i.version, i.last_seen from public.software_installs i where i.product_code = 'acadamix_desktop' and i.last_seen > now() - interval '60 days'),
 marked as (select s.*, case when s.version is null then 'unknown' when s.code = 'acadamix_desktop' then case when d.id is null or private.release_semver(s.version) >= d.version_key then 'current' else 'older' end
   when s.version = private.software_live_version(s.code) then 'current' else 'older' end state from seen s),
 per as (select code, school_id, count(*) total, count(*) filter (where state = 'current') on_live, count(*) filter (where state = 'older') older, count(*) filter (where state = 'unknown') unknown, max(last_seen) last_seen from marked group by 1, 2)
 select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'school_id', p.school_id, 'school_name', t.school_name, 'total', p.total, 'current', p.on_live, 'older', p.older, 'unknown', p.unknown, 'last_seen', p.last_seen,
   'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', q.version, 'count', q.n) order by q.n desc), '[]') from (select m.version, count(*) n from marked m where m.code = p.code and m.school_id = p.school_id and m.version is not null group by 1) q)) order by p.older desc, t.school_name), '[]')
  into r from per p join public.school_tenants t on t.school_id = p.school_id;
 return r;
end; $$;

create or replace function public.cc_software_update(p_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u public.software_updates;
begin
 perform private.platform_require('releases.read');
 select * into u from public.software_updates where id = p_id::uuid;
 if u.id is null then raise exception 'Update not found'; end if;
 return private.software_update_json(u) || jsonb_build_object('logs', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'level', l.level, 'message', l.message) order by l.id), '[]') from public.software_update_logs l where l.update_id = u.id));
end; $$;

create or replace function public.cc_software_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.platform_admins; v_reason text; p public.software_products; u public.software_updates; v public.software_versions; b public.software_builds; r public.app_releases; d public.app_releases; x jsonb; v_kind text; v_at timestamptz; v_live text; v_target text := p_params->>'target';
begin
 a := private.release_owner(); v_reason := private.platform_need_reason(p_reason); p_params := coalesce(p_params, '{}');
 if p_action = 'cancel' then
  update public.software_updates set status = 'cancelled', finished_at = now(), step = 'Cancelled' where id = (p_params->>'id')::uuid and status in ('scheduled','queued') returning * into u;
  if u.id is null then raise exception 'This update has already started, so it cannot be cancelled. If it is wrong, roll back when it has finished.'; end if;
  perform private.software_log(u.id, 'info', 'Cancelled by '||a.email||'.');
  perform private.platform_audit(a, 'software.cancel', 'software_update', u.id::text, null, null, jsonb_build_object('product', u.product_code, 'version', u.to_version), v_reason);
  return private.software_update_json(u);
 end if;
 -- the row lock keeps two admins from starting two updates of the same app
 select * into p from public.software_products where code = p_params->>'product' for update;
 if p.code is null then raise exception 'Choose an app'; end if;

 if p_action = 'publish_version' then
  if p.kind <> 'web' then raise exception 'Versions of the Windows app are made under Website & Application Releases, because each one needs a signed installer.'; end if;
  select * into b from public.software_builds where id = (p_params->>'build_id')::uuid and product_code = p.code and status = 'ready';
  if b.id is null then raise exception 'Choose a finished build of this app'; end if;
  if private.release_semver(btrim(p_params->>'version')) is null or p_params->>'version' ~ '-' then raise exception 'Write the version number like 1.2.3'; end if;
  if exists (select 1 from public.software_versions s where s.product_code = p.code and s.version_key >= private.release_semver(btrim(p_params->>'version'))) then
   raise exception 'The version number must be higher than %', (select s.version from public.software_versions s where s.product_code = p.code order by s.version_key desc limit 1); end if;
  if jsonb_typeof(p_params->'notes') is distinct from 'array' or jsonb_array_length(p_params->'notes') not between 1 and 40 then raise exception 'Write at least one release note'; end if;
  for x in select value from jsonb_array_elements(p_params->'notes') loop
   if coalesce(x->>'category', '') not in ('features','improvements','fixes','security','performance','breaking') or length(btrim(coalesce(x->>'body', ''))) not between 3 and 600 then raise exception 'Each release note needs a type and 3 to 600 characters'; end if;
  end loop;
  insert into public.software_versions(product_code, version, build_id, summary, notes, published_by) values (p.code, btrim(p_params->>'version'), b.id, left(coalesce(btrim(p_params->>'summary'), ''), 600),
   (select jsonb_agg(jsonb_build_object('category', n->>'category', 'body', btrim(n->>'body'))) from jsonb_array_elements(p_params->'notes') n), a.user_id) returning * into v;
  x := jsonb_build_object('product', p.code, 'version', v.version, 'build', b.build);
  perform private.platform_audit(a, 'software.publish_version', 'software_version', v.id::text, null, null, x, v_reason);
  return x || jsonb_build_object('id', v.id);
 elsif p_action = 'withdraw_version' then
  if exists (select 1 from public.software_updates s where v_target::uuid in (s.to_version_id, s.from_version_id) and s.status in ('scheduled','queued','deploying','verifying','restoring')) then raise exception 'An update from or to this version is planned or running. Wait for it, or cancel it first.'; end if;
  update public.software_versions set status = 'withdrawn' where id = v_target::uuid and product_code = p.code returning * into v;
  if v.id is null then raise exception 'Version not found'; end if;
  x := jsonb_build_object('product', p.code, 'version', v.version, 'status', 'withdrawn');
  perform private.platform_audit(a, 'software.withdraw_version', 'software_version', v.id::text, null, null, x, v_reason);
  return x;
 elsif p_action not in ('update','rollback') then raise exception 'Unknown action'; end if;

 -- update or rollback, now or later
 v_kind := p_action; v_live := private.software_live_version(p.code); v_at := (p_params->>'scheduled_for')::timestamptz;
 if v_at is not null and (v_at < now() + interval '1 minute' or v_at > now() + interval '180 days') then raise exception 'Choose a time in the future, at most 180 days from now'; end if;
 if exists (select 1 from public.software_updates s where s.product_code = p.code and s.status in ('queued','deploying','verifying','restoring')) and v_at is null then raise exception 'An update of % is already running', p.name; end if;
 if exists (select 1 from public.software_updates s where s.product_code = p.code and s.status = 'scheduled') then raise exception 'An update of % is already scheduled. Cancel it first.', p.name; end if;
 u.product_code := p.code;
 if p.kind = 'web' then
  if v_target is not null then
   select * into v from public.software_versions where id = v_target::uuid and product_code = p.code;
   if v.id is null then raise exception 'Version not found'; end if;
   if v.status = 'withdrawn' then raise exception 'Version % was withdrawn', v.version; end if;
  elsif v_kind = 'update' then raise exception 'Choose a version'; end if;      -- a rollback without a version goes back to the original page
  if v.id is not distinct from p.live_version_id then raise exception 'This version is already live'; end if;
  if coalesce(v.version_key > (select l.version_key from public.software_versions l where l.id = p.live_version_id), p.live_version_id is null) is distinct from (v_kind = 'update') then
   raise exception '%', case v_kind when 'update' then 'This version is older than the live one. Use Roll back.' else 'This version is newer than the live one. Use Update.' end; end if;
  if v_kind = 'rollback' and v.id is not null and not exists (select 1 from public.software_updates s where s.to_version_id = v.id and s.status = 'succeeded') then raise exception 'Version % was never live, so there is nothing to go back to', v.version; end if;
  u.to_version := coalesce(v.version, 'original');
 else
  d := private.software_desktop_live();
  select q.* into r from public.app_releases q join public.release_products y on y.id = q.product_id and y.slug = 'acadamix' where q.id = v_target::uuid;
  if r.id is null then raise exception 'Version not found'; end if;
  if v_kind = 'update' then
   if r.status not in ('testing','scheduled') or (d.id is not null and r.version_key <= d.version_key) then raise exception 'Only a newer version in Testing can be installed as an update'; end if;
   if cardinality(private.release_blockers(r)) > 0 then raise exception '%', (private.release_blockers(r))[1]; end if;
  elsif d.id is null or r.status not in ('published','deprecated') or r.version_key >= d.version_key then raise exception 'Only an older version that is still published can be brought back'; end if;
  u.to_version := r.version;
 end if;
 if p_params->>'confirm' is distinct from u.to_version then raise exception 'Confirm the version number first'; end if;
 insert into public.software_updates(product_code, kind, from_version_id, to_version_id, from_release_id, to_release_id, from_version, to_version, withdraw_from, status, step, scheduled_for, reason, requested_by, requested_email)
 values (p.code, v_kind, p.live_version_id, v.id, d.id, r.id, coalesce(v_live, 'none'), u.to_version, v_kind = 'rollback' and (p.kind = 'desktop' or coalesce((p_params->>'withdraw')::boolean, false)), case when v_at is null then 'queued' else 'scheduled' end, case when v_at is null then 'Waiting to start' else 'Scheduled' end, v_at, v_reason, a.user_id, a.email) returning * into u;
 perform private.software_log(u.id, 'info', case v_kind when 'update' then 'Update to ' else 'Rollback to ' end||u.to_version||case when v_at is null then ' confirmed by ' else ' scheduled by ' end||a.email||'.');
 perform private.platform_audit(a, 'software.'||v_kind||case when v_at is null then '' else '_scheduled' end, 'software_update', u.id::text, null, jsonb_build_object('version', u.from_version), jsonb_build_object('product', p.code, 'version', u.to_version, 'scheduled_for', v_at), v_reason);
 if v_at is null then perform private.software_kick(); end if;
 return private.software_update_json(u);
exception when unique_violation then raise exception 'Another update of this app was started at the same moment, or the version number is already used. Reload the page.';
end; $$;

------------------------------------------------------------------------------
-- Worker (service role only). Every step needs the lease the worker was given, so two workers cannot run the same update.
------------------------------------------------------------------------------
create or replace function public.software_worker_claim()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u public.software_updates; p public.software_products; l uuid := gen_random_uuid(); r public.app_releases;
begin
 for u in select * from public.software_updates where status = 'scheduled' and scheduled_for <= now() for update skip locked loop
  if not exists (select 1 from public.software_updates s where s.product_code = u.product_code and s.status in ('queued','deploying','verifying','restoring')) then
   select * into p from public.software_products where code = u.product_code;
   -- what is live may have changed since it was planned
   update public.software_updates set status = 'queued', step = 'Waiting to start', from_version_id = p.live_version_id, from_release_id = case when p.kind = 'desktop' then (private.software_desktop_live()).id end, from_version = coalesce(private.software_live_version(p.code), 'none') where id = u.id;
   perform private.software_log(u.id, 'info', 'The scheduled time has come.');
  end if;
 end loop;
 select * into u from public.software_updates where status = 'queued' or (status in ('deploying','verifying','restoring') and lease_until < now()) order by created_at limit 1 for update skip locked;
 if u.id is null then return null; end if;
 if u.attempts > 0 then perform private.software_log(u.id, 'info', 'The worker stopped in the middle, so the update continues from its last step.'); end if;
 update public.software_updates set lease = l, lease_until = now() + interval '4 minutes', attempts = attempts + 1, started_at = coalesce(started_at, now()), status = case when status = 'queued' then 'deploying' else status end where id = u.id returning * into u;
 select * into p from public.software_products where code = u.product_code;
 select * into r from public.app_releases where id = u.to_release_id;
 return jsonb_build_object('id', u.id, 'lease', l, 'product', p.code, 'name', p.name, 'kind', p.kind, 'path', p.live_path, 'update_kind', u.kind, 'status', u.status, 'attempts', u.attempts, 'switched', u.switched_at is not null, 'from', u.from_version, 'to', u.to_version, 'error', u.error,
  'to_files', (select jsonb_build_object('build', b.build, 'files', b.files) from public.software_versions v join public.software_builds b on b.id = v.build_id where v.id = u.to_version_id),
  'from_files', (select jsonb_build_object('build', b.build, 'files', b.files) from public.software_versions v join public.software_builds b on b.id = v.build_id where v.id = u.from_version_id),
  'release', case when r.id is not null then jsonb_build_object('id', r.id, 'channel', r.channel, 'sha256', r.sha256, 'size', r.file_size, 'path', r.file_path) end, 'from_release', u.from_release_id);
end; $$;

create or replace function private.software_leased(p_id uuid, p_lease uuid)
returns public.software_updates language plpgsql security definer set search_path = '' as $$
declare u public.software_updates;
begin
 select * into u from public.software_updates where id = p_id and lease = p_lease and status in ('deploying','verifying','restoring') for update;
 if u.id is null then raise exception 'lease_lost'; end if;
 return u;
end; $$;

create or replace function public.software_worker_step(p_id uuid, p_lease uuid, p_progress integer, p_step text, p_level text default 'info', p_log text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease);
begin
 update public.software_updates set progress = least(greatest(p_progress, 0), 99), step = left(p_step, 200), lease_until = now() + interval '4 minutes' where id = u.id;
 if p_log is not null then perform private.software_log(u.id, p_level, p_log); end if;
end; $$;

-- The switch itself: one row for a web app, the release status for the Windows app. Safe to call again.
create or replace function public.software_worker_switch(p_id uuid, p_lease uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease); r public.app_releases; ids uuid[];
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
  if exists (select 1 from public.software_versions v where v.id = u.to_version_id and v.status = 'withdrawn') then raise exception 'Version % was withdrawn', u.to_version; end if;
  update public.software_products set live_version_id = u.to_version_id where code = u.product_code;
 end if;
 update public.software_updates set switched_at = now(), status = 'verifying', withdrawn_releases = coalesce(ids, '{}') where id = u.id;
end; $$;

-- Puts the earlier version back after a failed check.
create or replace function public.software_worker_restore(p_id uuid, p_lease uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease);
begin
 update public.software_updates set status = 'restoring', error = coalesce(error, left(p_error, 600)) where id = u.id;
 if u.status = 'restoring' or u.switched_at is null then return; end if;
 if u.to_release_id is not null then
  if u.kind = 'update' then update public.app_releases set status = 'withdrawn', status_note = 'Withdrawn: the check after publishing failed.' where id = u.to_release_id and status = 'published';
  else update public.app_releases set status = 'published', status_note = '' where id = any(u.withdrawn_releases) and status = 'withdrawn' and not is_unsafe; end if;
 else update public.software_products set live_version_id = u.from_version_id where code = u.product_code; end if;
end; $$;

create or replace function public.software_worker_finish(p_id uuid, p_lease uuid, p_ok boolean, p_error text default null, p_restored boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.software_updates := private.software_leased(p_id, p_lease); p public.software_products;
begin
 select * into p from public.software_products where code = u.product_code;
 if p_ok then
  if u.status <> 'verifying' or u.switched_at is null or coalesce(private.software_live_version(u.product_code), '') <> u.to_version then raise exception 'Not switched, so it cannot be a success'; end if;
  update public.software_updates set status = 'succeeded', verified_at = now(), progress = 100, step = 'Live and checked', finished_at = now(), lease = null, lease_until = null where id = u.id returning * into u;
  update public.software_products set live_since = now() where code = u.product_code;
  if u.withdraw_from and u.from_version_id is not null then update public.software_versions set status = 'withdrawn' where id = u.from_version_id; end if;
  perform private.software_log(u.id, 'good', case u.kind when 'update' then 'Update' else 'Rollback' end||' complete: '||u.to_version||' is live and was checked.');
  perform private.software_notify(u, 'normal', p.name||case u.kind when 'update' then ' updated to ' else ' rolled back to ' end||case u.to_version when 'original' then 'the original version' else u.to_version end, 'Checked on the live address. Before: '||u.from_version||'.');
 else
  update public.software_updates set status = 'failed', error = coalesce(error, left(p_error, 600), 'Unknown problem'), restored = p_restored, step = 'Failed', finished_at = now(), lease = null, lease_until = null where id = u.id returning * into u;
  perform private.software_log(u.id, 'bad', 'Failed: '||u.error||case when p_restored then ' Version '||u.from_version||' is back and was checked.' when p_restored is false then ' Going back to '||u.from_version||' could not be confirmed. Please look at the app now.' else ' Nothing was changed.' end);
  perform private.software_notify(u, case when p_restored is false then 'critical' else 'high' end, p.name||': '||u.kind||' to '||u.to_version||' failed', u.error||case when p_restored then ' The earlier version is back.' when p_restored is false then ' The earlier version could not be confirmed. Please look now.' else ' Nothing was changed.' end);
 end if;
 perform private.platform_security_audit(u.requested_by, u.requested_email, 'software.'||u.kind||case when p_ok then '_verified' else '_failed' end, 'software_update', u.id::text, jsonb_build_object('product', u.product_code, 'from', u.from_version, 'to', u.to_version, 'error', u.error, 'restored', u.restored), case when p_ok then 'success' else 'failure' end, null, 'software-updates');
end; $$;

------------------------------------------------------------------------------
-- Builds from GitHub (service role only; the edge function has checked GitHub's own signed identity first)
------------------------------------------------------------------------------
create or replace function public.software_build_start(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.software_builds;
begin
 insert into public.software_builds(product_code, build, commit_sha, commit_message, run_url, html, files, total_bytes)
 values (p->>'product', p->>'build', p->>'commit', left(p->>'message', 300), p->>'run_url', p->>'html', p->'files', (select sum((f->>'size')::bigint) from jsonb_array_elements(p->'files') f))
 on conflict (product_code, build) do update set html = excluded.html, files = excluded.files, total_bytes = excluded.total_bytes returning * into b;
 return jsonb_build_object('id', b.id, 'files', b.files);
end; $$;
create or replace function public.software_build_get(p_product text, p_build text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', id, 'status', status, 'files', files) from public.software_builds where product_code = p_product and build = p_build;
$$;
create or replace function public.software_build_finish(p_id uuid)
returns void language sql security definer set search_path = '' as $$
 update public.software_builds set status = 'ready' where id = p_id and status = 'receiving';
$$;

------------------------------------------------------------------------------
-- Version reports
------------------------------------------------------------------------------
-- A phone of the parent portal or a bus device, known by its token hash. Answers with the live version, so the app can reload itself.
create or replace function public.software_seen(p_app text, p_token_hash text, p_version text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_key text; v_school text;
begin
 if p_app = 'parent_portal' then select s.id::text, t.school_id into v_key, v_school from public.transport_parent_sessions s join public.transport_parents t on t.id = s.parent_id where s.token_hash = p_token_hash and s.expires_at > now();
 elsif p_app = 'bus_portal' then select d.id::text, d.school_id into v_key, v_school from public.transport_devices d where d.token_hash = p_token_hash and d.status = 'active'; end if;
 if v_key is not null and (p_version = 'original' or exists (select 1 from public.software_versions v where v.product_code = p_app and v.version = p_version)) then
  insert into public.software_installs as i (product_code, install_key, school_id, version) values (p_app, v_key, v_school, p_version)
  on conflict (product_code, install_key) do update set version = excluded.version, school_id = excluded.school_id, last_seen = now() where i.version <> excluded.version or i.last_seen < now() - interval '10 minutes';
 end if;
 return private.software_live_version(p_app);
end; $$;

-- The Windows app, after somebody of a school has signed in. The key is a random number made on that computer.
create or replace function public.report_desktop_version(p_install uuid, p_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_school text;
begin
 select x.school_id into v_school from (select t.school_id, 1 o from public.school_tenants t where t.admin_user_id = (select auth.uid()) union all select r.school_id, 2 from public.school_user_roles r where r.user_id = (select auth.uid()) and r.status = 'active') x order by x.o limit 1;
 if v_school is null or p_install is null or not exists (select 1 from public.app_releases r where r.version = p_version and r.published_at is not null) then return; end if;
 if (select count(*) from public.software_installs i where i.product_code = 'acadamix_desktop' and i.school_id = v_school) >= 2000 then return; end if;
 insert into public.software_installs as i (product_code, install_key, school_id, version) values ('acadamix_desktop', p_install::text, v_school, p_version)
 on conflict (product_code, install_key) do update set version = excluded.version, last_seen = now() where i.school_id = excluded.school_id;
end; $$;

------------------------------------------------------------------------------
-- Storage, access and the schedule
------------------------------------------------------------------------------
-- Public, like every file of a website. Only the service role writes. A file is never replaced.
insert into storage.buckets(id, name, public, file_size_limit) values ('radx-app-builds', 'radx-app-builds', true, 5242880) on conflict (id) do nothing;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname in ('private','public') and p.proname like 'software\_%') or (n.nspname = 'public' and (p.proname like 'cc\_software%' or p.proname = 'report_desktop_version')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname = 'software_live' then 'anon, authenticated, service_role' when f.proname like 'software\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
do $$ begin
 if not exists (select 1 from cron.job where jobname = 'radx-software-updates') then perform cron.schedule('radx-software-updates', '* * * * *', 'select private.software_tick();'); end if;
end $$;
