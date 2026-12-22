-- RADX official website + application releases, part 1: release database, rules and Control Center functions.
-- Additive only. No school table, policy or row is changed.
--
-- Rules enforced here, in the database, whatever the screens or Edge Functions do:
--  * only an active, MFA-verified RADX Super Owner can create, change, publish or withdraw a release;
--  * a release can only be public ("published") when private.release_blockers() is empty: a verified installer whose embedded
--    version matches, a checksum, a verified update signature, release notes, a minimum Windows version and, on the Stable
--    channel, a Windows publisher signature confirmed by the Super Owner;
--  * the installer of a release can never change after it has been scheduled or published;
--  * drafts, testing, scheduled and withdrawn releases are never returned by the public functions;
--  * download numbers are daily totals. No IP address, device or person is stored.

------------------------------------------------------------------------------
-- 1. Permissions
------------------------------------------------------------------------------
insert into public.platform_permissions(code, module, description, is_sensitive) values
 ('website.read','Website & Releases','View website content and settings',false),
 ('website.manage','Website & Releases','Edit and publish the public RADX website',true),
 ('releases.read','Website & Releases','View application releases and download analytics',false),
 ('releases.manage','Website & Releases','Create, publish and withdraw application releases (Super Owner only)',true)
on conflict (code) do nothing;
insert into public.platform_role_permissions(role_code, permission_code) values
 ('platform_admin','website.read'),('platform_admin','releases.read'),('technical_admin','releases.read')
on conflict do nothing;

create or replace function private.release_guard_grant()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.permission_code = 'releases.manage' then raise exception 'Publishing application releases stays with the Super Owner'; end if;
 return new;
end; $$;
create or replace trigger release_guard_grant before insert or update on public.platform_role_permissions for each row execute function private.release_guard_grant();

------------------------------------------------------------------------------
-- 2. Tables
------------------------------------------------------------------------------
-- 1.4.2, 1.5.0-beta.3, 2.0.0-alpha.1 as a sortable array. Null when it is not a valid RADX version.
create or replace function private.release_semver(p text)
returns integer[] language sql immutable set search_path = '' as $$
 select case when m is null then null else array[m[1]::int, m[2]::int, m[3]::int, case m[4] when 'alpha' then 0 when 'beta' then 1 else 2 end, coalesce(m[5]::int, 0)] end
 from (select regexp_match(p, '^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})(?:-(alpha|beta)\.(0|[1-9]\d{0,3}))?$') m) x;
$$;

create table if not exists public.release_products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z][a-z0-9-]{1,40}$'),
  name text not null check (length(btrim(name)) between 2 and 80),
  tagline text not null default '' check (length(tagline) <= 200),
  summary text not null default '' check (length(summary) <= 1000),
  features jsonb not null default '[]'::jsonb check (jsonb_typeof(features) = 'array' and length(features::text) < 60000),
  is_public boolean not null default true,
  sort_order integer not null default 0,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.release_channels (
  code text primary key check (code in ('stable','beta','alpha')),
  name text not null,
  description text not null default '' check (length(description) <= 400),
  is_public boolean not null default false,
  sort_order integer not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (code <> 'stable' or is_public)
);
insert into public.release_channels(code, name, description, is_public, sort_order) values
 ('stable','Stable','Tested releases for every school. This is the default download.',true,1),
 ('beta','Beta','Early versions for schools that agreed to test. They can contain faults.',true,2),
 ('alpha','Alpha','First builds for the RADX team.',false,3)
on conflict (code) do nothing;

create table if not exists public.app_releases (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.release_products(id),
  version text not null check (private.release_semver(version) is not null),
  version_key integer[] generated always as (private.release_semver(version)) stored,
  channel text not null references public.release_channels(code),
  platform text not null default 'windows-x86_64' check (platform = 'windows-x86_64'),
  status text not null default 'draft' check (status in ('draft','testing','scheduled','published','deprecated','withdrawn')),
  summary text not null default '' check (length(summary) <= 600),
  min_windows text not null default '' check (length(min_windows) <= 120),
  tested_windows text not null default '' check (length(tested_windows) <= 300),
  -- installer (written only by the server after it has read the uploaded file)
  file_path text unique,
  file_name text,
  file_size bigint check (file_size > 0),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  file_version text,
  update_signature text check (length(update_signature) < 2000),
  update_signature_ok boolean not null default false,
  signature_status text not null default 'unknown' check (signature_status in ('unknown','unsigned','invalid','signed')),
  signature_subject text,
  signature_confirmed_by uuid,
  signature_confirmed_at timestamptz,
  file_verified_at timestamptz,
  -- updates
  is_mandatory boolean not null default false,
  mandatory_reason text check (mandatory_reason in ('security','compatibility')),
  is_unsafe boolean not null default false,
  status_note text not null default '' check (length(status_note) <= 600),
  scheduled_for timestamptz,
  published_at timestamptz,
  published_by uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, platform, version),
  check ((channel = 'stable') = (version !~ '-')),
  check (channel = 'stable' or version ~ ('-' || channel || '\.')),
  check (is_mandatory = (mandatory_reason is not null)),
  check (status <> 'scheduled' or scheduled_for is not null),
  check (status not in ('published','deprecated') or published_at is not null)
);
create index if not exists app_releases_public_idx on public.app_releases(product_id, status, channel, version_key desc);

create table if not exists public.app_release_notes (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.app_releases(id) on delete cascade,
  category text not null check (category in ('features','improvements','fixes','security','performance','breaking')),
  body text not null check (length(btrim(body)) between 3 and 600),
  sort_order integer not null default 0
);
create index if not exists app_release_notes_release_idx on public.app_release_notes(release_id, sort_order);

create table if not exists public.release_testers (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(btrim(label)) between 2 and 80),
  channel text not null check (channel in ('beta','alpha')),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  is_active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

-- Daily totals only. "started" means a download link was issued for a real installer.
create table if not exists public.release_download_daily (
  day date not null,
  product_id uuid not null references public.release_products(id) on delete cascade,
  version text not null default '',
  channel text not null default '',
  source text not null check (source in ('website','app')),
  outcome text not null check (outcome in ('started','failed')),
  reason text not null default '',
  total integer not null default 0,
  primary key (day, product_id, version, channel, source, outcome, reason)
);
-- Installed apps say "first check today", so one computer counts once a day without any identifier.
create table if not exists public.release_active_daily (
  day date not null,
  product_id uuid not null references public.release_products(id) on delete cascade,
  version text not null,
  installs integer not null default 0,
  primary key (day, product_id, version)
);

do $$ declare t text; begin
 foreach t in array array['release_products','release_channels','app_releases','app_release_notes','release_testers','release_download_daily','release_active_daily'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

------------------------------------------------------------------------------
-- 3. Release rules
------------------------------------------------------------------------------
create or replace function private.release_blockers(r public.app_releases)
returns text[] language sql stable set search_path = '' as $$
 select array_remove(array[
  case when r.file_path is null or r.file_verified_at is null then 'Upload the Windows installer and let the server check it.' end,
  case when r.file_verified_at is not null and r.file_version is distinct from r.version then 'The version inside the installer ('||coalesce(r.file_version,'none')||') is not '||r.version||'.' end,
  case when r.file_verified_at is not null and not r.update_signature_ok then 'The update signature is missing or does not match the RADX update key.' end,
  case when r.signature_status = 'invalid' then 'The Windows signature does not match the file. The installer was changed after signing.' end,
  case when r.channel = 'stable' and r.file_verified_at is not null and r.signature_status = 'unsigned' then 'Stable releases must be signed with a Windows publisher certificate. This installer is unsigned.' end,
  case when r.channel = 'stable' and r.signature_status = 'signed' and r.signature_confirmed_at is null then 'Confirm on a Windows computer that the publisher signature is valid.' end,
  case when btrim(r.min_windows) = '' then 'Enter the minimum supported Windows version.' end,
  case when not exists (select 1 from public.app_release_notes n where n.release_id = r.id) then 'Add at least one release note.' end
 ], null);
$$;

create or replace function private.release_guard()
returns trigger language plpgsql set search_path = '' as $$
declare b text[];
begin
 if tg_op = 'DELETE' then
  if old.published_at is not null or old.status not in ('draft','testing') then raise exception 'A release that was published or scheduled cannot be deleted. Withdraw it instead.'; end if;
  return old;
 end if;
 new.updated_at := now();
 if tg_op = 'INSERT' then
  if new.status <> 'draft' then raise exception 'A new release starts as a draft'; end if;
  return new;
 end if;
 if (old.status in ('scheduled','published','deprecated','withdrawn') or old.published_at is not null)
  and (new.product_id, new.version, new.channel, new.platform, new.file_path, new.sha256, new.file_size, new.update_signature) is distinct from
      (old.product_id, old.version, old.channel, old.platform, old.file_path, old.sha256, old.file_size, old.update_signature) then
  raise exception 'The installer and version of this release are locked. Create a new version instead.';
 end if;
 if new.sha256 is distinct from old.sha256 then new.signature_confirmed_at := null; new.signature_confirmed_by := null; end if;
 if new.status is distinct from old.status then
  if not (case old.status
    when 'draft' then new.status = 'testing'
    when 'testing' then new.status in ('draft','scheduled','published')
    when 'scheduled' then new.status in ('testing','published')
    when 'published' then new.status in ('deprecated','withdrawn')
    when 'deprecated' then new.status in ('published','withdrawn')
    else new.status = 'published' end) then
   raise exception 'A % release cannot become %', old.status, new.status;
  end if;
  if old.status = 'withdrawn' and old.is_unsafe then raise exception 'This release was withdrawn as unsafe and cannot be restored. Publish a fixed version.'; end if;
 end if;
 if new.status in ('scheduled','published') then
  b := private.release_blockers(new);
  if cardinality(b) > 0 then raise exception '%', b[1]; end if;
 end if;
 return new;
end; $$;
create or replace trigger app_releases_guard before insert or update or delete on public.app_releases for each row execute function private.release_guard();

create or replace function private.release_owner()
returns public.platform_admins language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('releases.manage');
 if v.role_code <> 'super_owner' then raise exception 'forbidden:releases.manage' using errcode = '42501'; end if;
 return v;
end; $$;

create or replace function private.release_notes_json(p_release uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('category', n.category, 'body', n.body) order by array_position(array['breaking','security','features','improvements','performance','fixes'], n.category), n.sort_order), '[]')
 from public.app_release_notes n where n.release_id = p_release;
$$;

create or replace function private.release_latest(p_product uuid, p_channels text[])
returns public.app_releases language sql stable security definer set search_path = '' as $$
 select * from public.app_releases r where r.product_id = p_product and r.status = 'published' and r.channel = any(p_channels) order by r.version_key desc limit 1;
$$;

------------------------------------------------------------------------------
-- 4. Control Center functions
------------------------------------------------------------------------------
create or replace function public.cc_releases()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('releases.read');
 return jsonb_build_object(
  'can_manage', v.role_code = 'super_owner',
  'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.name) order by p.sort_order), '[]') from public.release_products p),
  'channels', (select jsonb_agg(to_jsonb(c) - 'updated_by' order by c.sort_order) from public.release_channels c),
  'testers', (select coalesce(jsonb_agg(to_jsonb(t) - array['code_hash','created_by'] order by t.created_at desc), '[]') from public.release_testers t),
  'releases', (select coalesce(jsonb_agg((to_jsonb(r) - array['version_key','file_path']) || jsonb_build_object(
     'product', p.name, 'notes', private.release_notes_json(r.id), 'blockers', to_jsonb(private.release_blockers(r)),
     'is_latest', r.id = (private.release_latest(r.product_id, array[r.channel])).id,
     'created_by_email', (select a.email from public.platform_admins a where a.user_id = r.created_by),
     'published_by_email', (select a.email from public.platform_admins a where a.user_id = r.published_by),
     'confirmed_by_email', (select a.email from public.platform_admins a where a.user_id = r.signature_confirmed_by),
     'downloads', (select coalesce(sum(d.total),0) from public.release_download_daily d where d.product_id = r.product_id and d.version = r.version and d.outcome = 'started')
    ) order by r.version_key desc), '[]') from public.app_releases r join public.release_products p on p.id = r.product_id),
  'history', (select coalesce(jsonb_agg(h order by h->>'at' desc), '[]') from (select jsonb_build_object('at', l.created_at, 'admin', l.admin_email, 'action', l.action, 'version', coalesce(l.new_value->>'version', l.previous_value->>'version', l.target_id), 'reason', l.reason, 'outcome', l.outcome) h
     from public.platform_audit_logs l where l.target_type in ('app_release','release_channel','release_tester') order by l.id desc limit 300) q));
end; $$;

create or replace function public.cc_release_analytics(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; f date := coalesce(p_from, today - 29); t date := coalesce(p_to, today);
begin
 perform private.platform_require('releases.read');
 if t < f or t - f > 731 then raise exception 'Choose a date range of up to two years'; end if;
 return jsonb_build_object(
  'total_all_time', (select coalesce(sum(total),0) from public.release_download_daily where outcome = 'started'),
  'total', (select coalesce(sum(total),0) from public.release_download_daily where outcome = 'started' and day between f and t),
  'failed', (select coalesce(sum(total),0) from public.release_download_daily where outcome = 'failed' and day between f and t),
  'by_version', (select coalesce(jsonb_agg(jsonb_build_object('version', version, 'channel', channel, 'total', n) order by n desc), '[]') from (select version, channel, sum(total) n from public.release_download_daily where outcome = 'started' and day between f and t group by 1,2) x),
  'by_channel', (select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'total', n) order by n desc), '[]') from (select channel, sum(total) n from public.release_download_daily where outcome = 'started' and day between f and t group by 1) x),
  'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'total', n) order by n desc), '[]') from (select source, sum(total) n from public.release_download_daily where outcome = 'started' and day between f and t group by 1) x),
  'failures', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'version', version, 'total', n) order by n desc), '[]') from (select reason, version, sum(total) n from public.release_download_daily where outcome = 'failed' and day between f and t group by 1,2) x),
  'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'website', coalesce(w,0), 'app', coalesce(a,0), 'failed', coalesce(x,0)) order by d) from generate_series(f, t, interval '1 day') d
     left join (select day, sum(total) filter (where outcome='started' and source='website') w, sum(total) filter (where outcome='started' and source='app') a, sum(total) filter (where outcome='failed') x from public.release_download_daily group by day) q on q.day = d::date),
  'active_versions', (select coalesce(jsonb_agg(jsonb_build_object('version', version, 'installs', installs) order by installs desc), '[]') from public.release_active_daily where day = (select max(day) from public.release_active_daily where day between f and t)),
  'active_day', (select max(day) from public.release_active_daily where day between f and t),
  'adoption', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'version', version, 'installs', installs) order by day, version), '[]') from public.release_active_daily where day between f and t));
end; $$;

create or replace function public.cc_release_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; r public.app_releases; o jsonb; n jsonb; v_type text := 'app_release'; v_target text; x jsonb; i integer := 0; v_code text;
begin
 v := private.release_owner(); v_reason := private.platform_need_reason(p_reason);
 p_params := coalesce(p_params, '{}'::jsonb);
 if p_action = 'create' then
  insert into public.app_releases(product_id, version, channel, summary, min_windows, tested_windows, created_by)
  values ((p_params->>'product_id')::uuid, btrim(p_params->>'version'), p_params->>'channel', coalesce(btrim(p_params->>'summary'),''), coalesce(btrim(p_params->>'min_windows'),''), coalesce(btrim(p_params->>'tested_windows'),''), v.user_id)
  returning * into r;
 elsif p_action = 'channel' then
  v_type := 'release_channel'; v_target := p_params->>'code';
  select to_jsonb(c) into o from public.release_channels c where c.code = v_target;
  if o is null then raise exception 'Channel not found'; end if;
  if v_target = 'stable' and (p_params->>'is_public')::boolean is false then raise exception 'The Stable channel is always public'; end if;
  update public.release_channels c set description = coalesce(btrim(p_params->>'description'), c.description), is_public = coalesce((p_params->>'is_public')::boolean, c.is_public), updated_by = v.user_id, updated_at = now() where c.code = v_target returning to_jsonb(c) into n;
 elsif p_action = 'tester_add' then
  v_type := 'release_tester'; v_code := upper(encode(extensions.gen_random_bytes(10), 'hex'));
  insert into public.release_testers(label, channel, code_hash, created_by) values (btrim(p_params->>'label'), p_params->>'channel', encode(extensions.digest(v_code, 'sha256'), 'hex'), v.user_id) returning id::text, to_jsonb(release_testers) - 'code_hash' into v_target, n;
 elsif p_action = 'tester_set' then
  v_type := 'release_tester'; v_target := p_params->>'id';
  update public.release_testers t set is_active = (p_params->>'is_active')::boolean where t.id = v_target::uuid returning to_jsonb(t) - 'code_hash' into n;
  if n is null then raise exception 'Tester not found'; end if;
 else
  select * into r from public.app_releases where id = (p_params->>'id')::uuid for update;
  if r.id is null then raise exception 'Release not found'; end if;
  o := to_jsonb(r) - array['version_key','update_signature'];
  if p_action = 'update' then
   if r.status = 'withdrawn' then raise exception 'A withdrawn release cannot be edited'; end if;
   update public.app_releases set summary = coalesce(btrim(p_params->>'summary'), summary), min_windows = coalesce(btrim(p_params->>'min_windows'), min_windows), tested_windows = coalesce(btrim(p_params->>'tested_windows'), tested_windows),
     is_mandatory = coalesce((p_params->>'is_mandatory')::boolean, is_mandatory), mandatory_reason = case when coalesce((p_params->>'is_mandatory')::boolean, is_mandatory) then coalesce(p_params->>'mandatory_reason', mandatory_reason) end
   where id = r.id returning * into r;
  elsif p_action = 'notes' then
   if r.status = 'withdrawn' then raise exception 'A withdrawn release cannot be edited'; end if;
   if jsonb_typeof(p_params->'notes') is distinct from 'array' or jsonb_array_length(p_params->'notes') > 60 then raise exception 'Send up to 60 release notes'; end if;
   if r.status <> 'draft' and r.status <> 'testing' and jsonb_array_length(p_params->'notes') = 0 then raise exception 'A public release needs at least one release note'; end if;
   o := jsonb_build_object('version', r.version, 'notes', private.release_notes_json(r.id));
   delete from public.app_release_notes where release_id = r.id;
   for x in select value from jsonb_array_elements(p_params->'notes') loop
    i := i + 1; insert into public.app_release_notes(release_id, category, body, sort_order) values (r.id, x->>'category', btrim(x->>'body'), i);
   end loop;
   update public.app_releases set updated_at = now() where id = r.id;
   n := jsonb_build_object('version', r.version, 'notes', private.release_notes_json(r.id));
  elsif p_action in ('testing','draft') then
   update public.app_releases set status = p_action, scheduled_for = null where id = r.id returning * into r;
  elsif p_action = 'confirm_signature' then
   if r.signature_status <> 'signed' then raise exception 'This installer has no Windows publisher signature to confirm'; end if;
   update public.app_releases set signature_confirmed_at = now(), signature_confirmed_by = v.user_id where id = r.id returning * into r;
  elsif p_action = 'schedule' then
   if (p_params->>'scheduled_for')::timestamptz < now() + interval '1 minute' then raise exception 'Choose a time in the future'; end if;
   update public.app_releases set status = 'scheduled', scheduled_for = (p_params->>'scheduled_for')::timestamptz, published_by = v.user_id where id = r.id returning * into r;
  elsif p_action = 'publish' then
   if r.status not in ('testing','scheduled') then raise exception 'Move the release to Testing before publishing it'; end if;
   update public.app_releases set status = 'published', published_at = now(), published_by = v.user_id, scheduled_for = null where id = r.id returning * into r;
  elsif p_action = 'deprecate' then
   update public.app_releases set status = 'deprecated', status_note = left(coalesce(btrim(p_params->>'status_note'),''),600) where id = r.id returning * into r;
  elsif p_action = 'withdraw' then
   update public.app_releases set status = 'withdrawn', is_unsafe = coalesce((p_params->>'is_unsafe')::boolean, false), status_note = left(coalesce(btrim(p_params->>'status_note'),''),600) where id = r.id returning * into r;
  elsif p_action = 'restore' then
   if r.status not in ('deprecated','withdrawn') then raise exception 'Only a deprecated or withdrawn release can be restored'; end if;
   update public.app_releases set status = 'published', status_note = '' where id = r.id returning * into r;
  elsif p_action = 'delete' then
   delete from public.app_releases where id = r.id; n := jsonb_build_object('version', r.version, 'deleted', true);
  else raise exception 'Unknown action'; end if;
 end if;
 if v_type = 'app_release' then v_target := r.id::text; n := coalesce(n, to_jsonb(r) - array['version_key','update_signature']); end if;
 perform private.platform_audit(v, 'release.'||p_action, v_type, v_target, null, o, n, v_reason);
 return n || case when v_code is null then '{}'::jsonb else jsonb_build_object('code', v_code) end;
exception
 when unique_violation then raise exception 'This version already exists. Version numbers are never reused.';
 when check_violation then raise exception 'Check the version number, channel and text lengths. Stable is 1.2.3, Beta is 1.2.3-beta.1, Alpha is 1.2.3-alpha.1.';
end; $$;

-- Is this caller allowed to upload an installer for this release, and where to? (Called with the admin's own session.)
create or replace function public.cc_release_upload_target(p_release_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.app_releases;
begin
 perform private.release_owner();
 select * into r from public.app_releases where id = p_release_id;
 if r.id is null then raise exception 'Release not found'; end if;
 if r.status not in ('draft','testing') or r.published_at is not null then raise exception 'The installer of this release is locked'; end if;
 return jsonb_build_object('id', r.id, 'version', r.version, 'prefix', r.product_id||'/'||r.id||'/', 'current_path', r.file_path);
end; $$;

------------------------------------------------------------------------------
-- 5. Service-role functions (Edge Functions only)
------------------------------------------------------------------------------
create or replace function public.release_internal_set_file(p_release_id uuid, p_admin uuid, p_ip text, p_ua text, p_file jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.app_releases; e text;
begin
 select email into e from public.platform_admins where user_id = p_admin and status = 'active' and role_code = 'super_owner';
 if e is null then raise exception 'forbidden:releases.manage' using errcode = '42501'; end if;
 update public.app_releases set file_path = p_file->>'path', file_name = 'RADX-Acadamix-'||version||'-Setup.exe', file_size = (p_file->>'size')::bigint, sha256 = p_file->>'sha256', file_version = p_file->>'version',
  update_signature = p_file->>'update_signature', update_signature_ok = coalesce((p_file->>'update_signature_ok')::boolean, false), signature_status = p_file->>'signature_status', signature_subject = left(p_file->>'signature_subject', 200), file_verified_at = now()
 where id = p_release_id and status in ('draft','testing') and published_at is null returning * into r;
 if r.id is null then raise exception 'The installer of this release is locked'; end if;
 perform private.platform_security_audit(p_admin, e, 'release.installer_verified', 'app_release', r.id::text, jsonb_build_object('version', r.version, 'sha256', r.sha256, 'size', r.file_size, 'signature', r.signature_status, 'update_signature_ok', r.update_signature_ok, 'file_version', r.file_version), 'success', p_ip, p_ua);
end; $$;

create or replace function private.release_public_json(r public.app_releases)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', r.id, 'version', r.version, 'channel', r.channel, 'status', r.status, 'platform', r.platform, 'summary', r.summary, 'min_windows', r.min_windows, 'tested_windows', r.tested_windows,
  'file_name', r.file_name, 'file_size', r.file_size, 'sha256', r.sha256, 'signed', r.signature_status = 'signed' and r.signature_confirmed_at is not null, 'publisher', case when r.signature_status = 'signed' then r.signature_subject end,
  'mandatory_reason', r.mandatory_reason, 'status_note', case when r.status = 'deprecated' then r.status_note else '' end, 'published_at', r.published_at, 'notes', private.release_notes_json(r.id));
$$;

-- Everything the public website may show about releases.
create or replace function public.release_public_list()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'channels', (select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'description', c.description) order by c.sort_order) from public.release_channels c where c.is_public),
  'products', (select coalesce(jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'tagline', p.tagline, 'summary', p.summary, 'features', p.features,
     'latest', (select private.release_public_json(l) from private.release_latest(p.id, array['stable']) l where l.id is not null),
     'releases', (select coalesce(jsonb_agg(private.release_public_json(r) order by r.version_key desc), '[]') from public.app_releases r join public.release_channels c on c.code = r.channel and c.is_public where r.product_id = p.id and r.status in ('published','deprecated'))
    ) order by p.sort_order), '[]') from public.release_products p where p.is_public));
$$;

create or replace function private.release_count(p_product uuid, p_version text, p_channel text, p_source text, p_outcome text, p_reason text)
returns void language sql security definer set search_path = '' as $$
 insert into public.release_download_daily as d (day, product_id, version, channel, source, outcome, reason, total) values ((now() at time zone 'Asia/Kolkata')::date, p_product, p_version, p_channel, p_source, p_outcome, p_reason, 1)
 on conflict (day, product_id, version, channel, source, outcome, reason) do update set total = d.total + 1;
$$;

create or replace function private.release_tester_channels(p_code text)
returns text[] language sql stable security definer set search_path = '' as $$
 select coalesce((select case t.channel when 'alpha' then array['beta','alpha'] else array['beta'] end from public.release_testers t
  where t.is_active and t.code_hash = encode(extensions.digest(upper(btrim(p_code)), 'sha256'), 'hex')), '{}');
$$;

-- p_release is a release id or 'latest' (latest Stable).
create or replace function public.release_resolve_download(p_product text, p_release text, p_source text, p_tester text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.release_products; r public.app_releases; v_fail text; v_source text := case when p_source = 'app' then 'app' else 'website' end;
begin
 select * into p from public.release_products where slug = p_product and is_public;
 if p.id is null then return jsonb_build_object('ok', false, 'code', 'unknown_product'); end if;
 if p_release = 'latest' then r := private.release_latest(p.id, array['stable']); v_fail := case when r.id is null then 'no_stable_release' end;
 elsif p_release !~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then v_fail := 'invalid_request';
 else
  select * into r from public.app_releases where id = p_release::uuid and product_id = p.id;
  v_fail := case when r.id is null or (r.published_at is null and r.status <> 'published') then 'not_found'
   when r.status = 'withdrawn' then 'withdrawn'
   when r.status not in ('published','deprecated') then 'not_found'
   when not exists (select 1 from public.release_channels c where c.code = r.channel and c.is_public) and not (r.channel = any(private.release_tester_channels(p_tester))) then 'not_found' end;
 end if;
 if v_fail is null and (r.file_path is null or r.file_verified_at is null) then v_fail := 'file_unavailable'; end if;
 if v_fail is not null then
  -- The version is only stored for releases that were public, so the numbers never reveal a draft to a read-only role by accident.
  perform private.release_count(p.id, case when v_fail in ('withdrawn','file_unavailable') then r.version else '' end, '', v_source, 'failed', v_fail);
  return jsonb_build_object('ok', false, 'code', v_fail);
 end if;
 return jsonb_build_object('ok', true, 'path', r.file_path, 'file_name', r.file_name, 'size', r.file_size, 'version', r.version, 'channel', r.channel, 'product_id', p.id);
end; $$;

create or replace function public.release_record_download(p_product_id uuid, p_version text, p_channel text, p_source text, p_ok boolean)
returns void language sql security definer set search_path = '' as $$
 select private.release_count(p_product_id, p_version, p_channel, case when p_source = 'app' then 'app' else 'website' end, case when p_ok then 'started' else 'failed' end, case when p_ok then '' else 'storage_error' end);
$$;

-- Answer for an installed app: the newest version it may install, whether it is mandatory, and whether its own version was withdrawn.
create or replace function public.release_update_check(p_product text, p_version text, p_channel text default 'stable', p_tester text default null, p_first_today boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.release_products; v_key integer[] := private.release_semver(p_version); v_allowed text[] := array['stable']; r public.app_releases; cur public.app_releases; m public.app_releases;
begin
 select * into p from public.release_products where slug = p_product;
 if p.id is null or v_key is null then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
 select * into cur from public.app_releases where product_id = p.id and version = p_version and published_at is not null;
 if p_channel in ('beta','alpha') and p_channel = any(private.release_tester_channels(p_tester)) then v_allowed := case p_channel when 'alpha' then array['stable','beta','alpha'] else array['stable','beta'] end; end if;
 -- Only versions RADX has published are counted, so made-up version numbers cannot fill the table.
 if p_first_today and cur.id is not null then
  insert into public.release_active_daily as a (day, product_id, version, installs) values ((now() at time zone 'Asia/Kolkata')::date, p.id, p_version, 1) on conflict (day, product_id, version) do update set installs = a.installs + 1;
 end if;
 r := private.release_latest(p.id, v_allowed);
 select * into m from public.app_releases x where x.product_id = p.id and x.status in ('published','deprecated') and x.is_mandatory and x.channel = any(v_allowed) and x.version_key > v_key order by x.version_key desc limit 1;
 return jsonb_build_object('ok', true, 'channel_granted', p_channel = any(v_allowed),
  'installed_withdrawn', coalesce(cur.status = 'withdrawn', false), 'site_url', (select w.site_url from public.website_settings w where w.id),
  'update', case when r.id is not null and r.version_key > v_key then private.release_public_json(r) || jsonb_build_object('signature', r.update_signature, 'mandatory', m.id is not null, 'mandatory_reason', m.mandatory_reason) end,
  -- The installed version was withdrawn and nothing newer exists: the last safe version to go back to.
  'go_back_to', case when cur.status = 'withdrawn' and r.id is not null and r.version_key < v_key then jsonb_build_object('id', r.id, 'version', r.version) end);
end; $$;

-- Scheduled publication (pg_cron, every minute). The guard trigger re-checks every rule at that moment.
create or replace function private.release_publish_due()
returns void language plpgsql security definer set search_path = '' as $$
declare r public.app_releases; e text;
begin
 for r in select * from public.app_releases where status = 'scheduled' and scheduled_for <= now() for update skip locked loop
  begin
   update public.app_releases set status = 'published', published_at = now(), scheduled_for = null where id = r.id;
   perform private.platform_security_audit(r.published_by, (select a.email from public.platform_admins a where a.user_id = r.published_by), 'release.published_on_schedule', 'app_release', r.id::text, jsonb_build_object('version', r.version), 'success', null, 'scheduler');
  exception when others then
   get stacked diagnostics e = message_text;
   update public.app_releases set status = 'testing', scheduled_for = null, status_note = left('Scheduled publication stopped: '||e, 600) where id = r.id;
   perform private.platform_security_audit(r.published_by, (select a.email from public.platform_admins a where a.user_id = r.published_by), 'release.schedule_failed', 'app_release', r.id::text, jsonb_build_object('version', r.version, 'error', e), 'failure', null, 'scheduler');
  end;
 end loop;
end; $$;
do $$ begin
 if not exists (select 1 from cron.job where jobname = 'radx-release-publisher') then perform cron.schedule('radx-release-publisher', '* * * * *', 'select private.release_publish_due();'); end if;
end $$;

------------------------------------------------------------------------------
-- 6. Private installer storage and function access
------------------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('radx-releases', 'radx-releases', false, 52428800, array['application/vnd.microsoft.portable-executable'])
on conflict (id) do nothing;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'private' and p.proname like 'release\_%') or (n.nspname = 'public' and (p.proname like 'release\_%' or p.proname in ('cc_releases','cc_release_analytics','cc_release_action','cc_release_upload_target'))) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'cc\_%' then 'authenticated' else 'service_role' end); end if;
 end loop;
end $$;
