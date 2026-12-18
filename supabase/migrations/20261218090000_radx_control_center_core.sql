-- RADX Control Center (platform administration) - part 1: identity, RBAC, gateway, audit, security records.
-- Additive only. No existing table, policy or row is changed or removed.
--
-- Security model
--  * Platform administrators are Supabase Auth users listed in public.platform_admins. They are NOT school users:
--    a trigger refuses any account that is a school admin or holds a school role (and the reverse).
--  * Every Control Center RPC calls private.platform_require(permission) first. It demands, server-side:
--      - the request came through the platform-admin Edge Function (secret gateway header, kept in Vault),
--      - auth.uid() is an ACTIVE platform admin,
--      - the JWT is MFA-verified (aal2),
--      - the admin's role grants the permission (Super Owner holds every permission).
--  * Browsers get no table privileges on platform tables. The only browser policy is a read policy on
--    platform_notifications (for Realtime), limited to active MFA-verified admins.
--  * platform_audit_logs is append-only and hash-chained (tamper evident).

create schema if not exists private;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

------------------------------------------------------------------------------
-- 1. Roles and permissions
------------------------------------------------------------------------------
create table if not exists public.platform_roles (
  code text primary key check (code ~ '^[a-z][a-z_]{2,40}$'),
  name text not null,
  description text not null default '',
  is_system boolean not null default false,
  rank integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.platform_permissions (
  code text primary key check (code ~ '^[a-z_]+\.[a-z_]+$'),
  module text not null,
  description text not null,
  is_sensitive boolean not null default false
);

create table if not exists public.platform_role_permissions (
  role_code text not null references public.platform_roles(code) on delete cascade,
  permission_code text not null references public.platform_permissions(code) on delete cascade,
  primary key (role_code, permission_code)
);
create index if not exists platform_role_permissions_perm_idx on public.platform_role_permissions(permission_code);

insert into public.platform_roles(code,name,description,is_system,rank) values
 ('super_owner','Super Owner','Full platform authority. Manages administrators, roles and critical settings.',true,1),
 ('platform_admin','Platform Administrator','Runs day-to-day platform operations across all modules except administrator management.',true,10),
 ('technical_admin','Technical Administrator','Database, storage, AI, connectors, health and dependencies.',true,20),
 ('billing_admin','Billing Administrator','Plans, subscriptions, payments, discounts and invoices.',true,30),
 ('support_admin','Support Administrator','School requests, school records and email monitoring.',true,40),
 ('security_admin','Security Administrator','Security center, audit trail and system logs.',true,50),
 ('read_only_analyst','Read-only Analyst','Read-only dashboards, analytics and usage. No changes, no personal data.',true,90)
on conflict (code) do nothing;

insert into public.platform_permissions(code,module,description,is_sensitive) values
 ('overview.read','Overview','View the executive dashboard',false),
 ('schools.read','Schools & Tenants','View schools, subscriptions and usage',false),
 ('schools.manage','Schools & Tenants','Suspend, reactivate, extend trials, change limits',true),
 ('schools.data','Schools & Tenants','Open a school''s users and student lists (audited)',true),
 ('users.read','Users','View user accounts across schools',true),
 ('analytics.read','Analytics','View analytics and download reports',false),
 ('database.read','Database','View database health, tables and migrations',false),
 ('database.explore','Database','Open the read-only row explorer (audited, masked)',true),
 ('storage.read','Storage','View storage usage',false),
 ('storage.manage','Storage','Change storage limits and packages',true),
 ('ai.read','AI & Agents','View AI usage and logs',false),
 ('ai.manage','AI & Agents','Change AI service, models and limits',true),
 ('ai.prompts','AI & Agents','Open redacted AI conversations (audited)',true),
 ('billing.read','Payments & Billing','View plans, subscriptions and payments',false),
 ('billing.manage','Payments & Billing','Change plans, subscriptions and discounts',true),
 ('emails.read','Emails','View email logs and templates',false),
 ('emails.manage','Emails','Edit email templates',true),
 ('connectors.read','Connectors','View connector status',false),
 ('connectors.manage','Connectors','Change connector settings',true),
 ('requests.read','Requests','View school requests',false),
 ('requests.manage','Requests','Review, assign, reply to and close requests',true),
 ('notifications.read','Notifications','Receive and read notifications',false),
 ('security.read','Security Center','View security events and scans',false),
 ('security.manage','Security Center','Investigate and resolve security events, run scans',true),
 ('health.read','Dependencies','View system health and dependencies',false),
 ('health.manage','Dependencies','Run health checks and dependency scans',true),
 ('maps.read','Maps','View the school map',false),
 ('maps.manage','Maps','Set or geocode school locations',true),
 ('usage.read','Usage','View usage and limits',false),
 ('usage.manage','Usage','Change quotas and thresholds',true),
 ('logs.read','System Logs','View system logs',false),
 ('audit.read','System Logs','View and verify the audit trail',true),
 ('settings.read','Platform Settings','View platform settings',false),
 ('settings.manage','Platform Settings','Change platform profile, notifications and maintenance',true),
 ('admins.manage','Platform Settings','Create and manage administrators, roles and permissions',true)
on conflict (code) do nothing;

-- Default grants (Super Owner needs no rows: it always holds every permission).
insert into public.platform_role_permissions(role_code, permission_code)
select r, p from (values
 ('platform_admin', array['overview.read','schools.read','schools.manage','schools.data','users.read','analytics.read','database.read','storage.read','storage.manage','ai.read','ai.manage','billing.read','billing.manage','emails.read','emails.manage','connectors.read','connectors.manage','requests.read','requests.manage','notifications.read','security.read','health.read','health.manage','maps.read','maps.manage','usage.read','usage.manage','logs.read','settings.read']),
 ('technical_admin', array['overview.read','schools.read','analytics.read','database.read','database.explore','storage.read','storage.manage','ai.read','ai.manage','connectors.read','connectors.manage','notifications.read','health.read','health.manage','usage.read','logs.read','settings.read']),
 ('billing_admin', array['overview.read','schools.read','analytics.read','billing.read','billing.manage','storage.read','usage.read','requests.read','notifications.read','settings.read']),
 ('support_admin', array['overview.read','schools.read','schools.data','users.read','requests.read','requests.manage','emails.read','notifications.read','maps.read','settings.read']),
 ('security_admin', array['overview.read','schools.read','users.read','security.read','security.manage','logs.read','audit.read','health.read','notifications.read','settings.read']),
 ('read_only_analyst', array['overview.read','schools.read','analytics.read','storage.read','ai.read','billing.read','usage.read','maps.read','health.read','notifications.read'])
) as g(r, perms), unnest(g.perms) as p
on conflict do nothing;

------------------------------------------------------------------------------
-- 2. Administrators and settings
------------------------------------------------------------------------------
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role_code text not null references public.platform_roles(code),
  status text not null default 'active' check (status in ('active','suspended')),
  must_change_password boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz,
  last_login_ip text,
  last_seen_at timestamptz
);
create unique index if not exists platform_admins_email_idx on public.platform_admins(lower(email));
create index if not exists platform_admins_role_idx on public.platform_admins(role_code);

create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  platform_name text not null default 'RADX Control Center',
  organisation_name text not null default 'RADX',
  support_email text,
  brand_color text not null default '#F59E0B' check (brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url text,
  maintenance_mode boolean not null default false,
  maintenance_message text not null default '',
  session_idle_minutes integer not null default 30 check (session_idle_minutes between 5 and 240),
  session_max_hours integer not null default 12 check (session_max_hours between 1 and 72),
  login_max_attempts integer not null default 5 check (login_max_attempts between 3 and 20),
  lockout_minutes integer not null default 15 check (lockout_minutes between 5 and 1440),
  ip_allowlist_enabled boolean not null default false,
  ip_allowlist text[] not null default '{}',
  notify_email_enabled boolean not null default false,
  notify_email_to text[] not null default '{}',
  notify_min_priority text not null default 'high' check (notify_min_priority in ('low','normal','high','critical')),
  thresholds jsonb not null default jsonb_build_object(
    'storage_warn_percent',80,'ai_daily_requests_warn',500,'ai_school_daily_requests_warn',200,
    'failed_logins_alert',5,'trial_expiry_warn_days',3,'subscription_expiry_warn_days',7),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings(id) values (true) on conflict do nothing;

-- One-time Super Owner bootstrap codes (only a SHA-256 hash is stored).
create table if not exists public.platform_bootstrap_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid,
  created_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 3. Audit (append-only, hash chained), login attempts, API requests, rate limits, security events
------------------------------------------------------------------------------
create table if not exists public.platform_audit_logs (
  id bigserial primary key,
  admin_id uuid,
  admin_email text,
  action text not null,
  target_type text,
  target_id text,
  school_id text,
  previous_value jsonb,
  new_value jsonb,
  reason text,
  outcome text not null default 'success' check (outcome in ('success','failure','denied')),
  ip text,
  created_at timestamptz not null default now(),
  prev_hash text,
  hash text not null default ''
);
create index if not exists platform_audit_logs_created_idx on public.platform_audit_logs(created_at desc);
create index if not exists platform_audit_logs_school_idx on public.platform_audit_logs(school_id, created_at desc);
create index if not exists platform_audit_logs_admin_idx on public.platform_audit_logs(admin_id, created_at desc);

create or replace function private.platform_audit_digest(r public.platform_audit_logs)
returns text language sql immutable set search_path = '' as $$
 select encode(extensions.digest(concat_ws('|', coalesce(r.prev_hash,''), r.id::text, coalesce(r.admin_id::text,''), r.action,
   coalesce(r.target_type,''), coalesce(r.target_id,''), coalesce(r.school_id,''), coalesce(r.previous_value::text,''),
   coalesce(r.new_value::text,''), coalesce(r.reason,''), r.outcome, coalesce(r.ip,''),
   (extract(epoch from r.created_at)*1000000)::bigint::text), 'sha256'), 'hex');
$$;

create or replace function private.platform_audit_chain()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 perform pg_advisory_xact_lock(hashtext('radx_platform_audit_chain'));
 new.created_at := now();
 select l.hash into new.prev_hash from public.platform_audit_logs l order by l.id desc limit 1;
 new.hash := private.platform_audit_digest(new);
 return new;
end; $$;

create or replace function private.platform_block_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
 raise exception '% is append-only', tg_table_name using errcode = '42501';
end; $$;

create or replace trigger platform_audit_chain before insert on public.platform_audit_logs for each row execute function private.platform_audit_chain();
create or replace trigger platform_audit_immutable before update or delete on public.platform_audit_logs for each row execute function private.platform_block_changes();

create table if not exists public.platform_login_attempts (
  id bigserial primary key,
  email text,
  user_id uuid,
  ip text,
  user_agent text,
  stage text not null default 'password' check (stage in ('password','mfa','bootstrap','password_change')),
  success boolean not null,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists platform_login_attempts_email_idx on public.platform_login_attempts(lower(email), created_at desc);
create index if not exists platform_login_attempts_ip_idx on public.platform_login_attempts(ip, created_at desc);
create index if not exists platform_login_attempts_created_idx on public.platform_login_attempts(created_at desc);

create table if not exists public.platform_api_requests (
  id bigserial primary key,
  admin_id uuid,
  action text not null,
  status integer not null,
  duration_ms integer,
  ip text,
  error_code text,
  created_at timestamptz not null default now()
);
create index if not exists platform_api_requests_created_idx on public.platform_api_requests(created_at desc);

create table if not exists public.platform_rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);

create table if not exists public.platform_security_events (
  id bigserial primary key,
  kind text not null,
  severity text not null default 'medium' check (severity in ('low','medium','high','critical')),
  status text not null default 'open' check (status in ('open','investigating','resolved','dismissed')),
  title text not null,
  detail jsonb not null default '{}'::jsonb,
  admin_id uuid,
  ip text,
  school_id text,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution_note text
);
create index if not exists platform_security_events_created_idx on public.platform_security_events(created_at desc);
create index if not exists platform_security_events_status_idx on public.platform_security_events(status, severity);

create table if not exists public.platform_security_scans (
  id bigserial primary key,
  kind text not null default 'configuration',
  started_by uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb not null default '{}'::jsonb,
  findings jsonb not null default '[]'::jsonb
);

------------------------------------------------------------------------------
-- 4. Separation of platform admins and school accounts
------------------------------------------------------------------------------
create or replace function private.platform_admin_is_school_user(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.school_tenants t where t.admin_user_id = p_user)
     or exists(select 1 from public.school_user_roles r where r.user_id = p_user);
$$;

create or replace function private.platform_guard_admin_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if private.platform_admin_is_school_user(new.user_id) then
  raise exception 'A school account cannot be a RADX platform administrator. Create a separate administrator account.' using errcode = '42501';
 end if;
 new.updated_at := now();
 return new;
end; $$;
create or replace trigger platform_admins_guard before insert or update of user_id on public.platform_admins for each row execute function private.platform_guard_admin_account();

create or replace function private.platform_guard_school_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
 v_user := (to_jsonb(new) ->> case when tg_table_name = 'school_tenants' then 'admin_user_id' else 'user_id' end)::uuid;
 if v_user is not null and exists(select 1 from public.platform_admins a where a.user_id = v_user) then
  raise exception 'This account is a RADX platform administrator and cannot be used as a school account.' using errcode = '42501';
 end if;
 return new;
end; $$;
create or replace trigger platform_guard_school_tenant_admin before insert or update of admin_user_id on public.school_tenants for each row execute function private.platform_guard_school_account();
create or replace trigger platform_guard_school_role_user before insert or update of user_id on public.school_user_roles for each row execute function private.platform_guard_school_account();

------------------------------------------------------------------------------
-- 5. Gateway secret and the authorization gate
------------------------------------------------------------------------------
do $$ begin
 if not exists (select 1 from vault.decrypted_secrets where name = 'radx_platform_gateway_secret') then
  perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'radx_platform_gateway_secret',
    'Header secret proving a Control Center RPC came through the platform-admin Edge Function');
 end if;
 if not exists (select 1 from vault.decrypted_secrets where name = 'radx_platform_cron_secret') then
  perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'radx_platform_cron_secret',
    'Shared secret for pg_cron calls into the platform-admin Edge Function');
 end if;
end $$;

-- Service role only: the Edge Function reads these once per cold start.
create or replace function public.platform_internal_secrets()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'gateway', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret'),
  'cron', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_cron_secret'));
$$;

create or replace function private.platform_request_header(p_name text)
returns text language sql stable set search_path = '' as $$
 select nullif(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json ->> lower(p_name), '');
$$;

create or replace function private.platform_client_ip()
returns text language sql stable set search_path = '' as $$
 select left(private.platform_request_header('x-radx-client-ip'), 64);
$$;

create or replace function private.platform_has_perm(p_role text, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
 select p_role = 'super_owner' or exists(select 1 from public.platform_role_permissions rp where rp.role_code = p_role and rp.permission_code = p_perm);
$$;

create or replace function private.platform_require(p_perm text, p_allow_pending boolean default false)
returns public.platform_admins language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_secret text;
begin
 select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret';
 if v_secret is null or private.platform_request_header('x-radx-gateway') is distinct from v_secret then
  raise exception 'gateway_required' using errcode = '42501';
 end if;
 select * into v from public.platform_admins a where a.user_id = (select auth.uid());
 if v.user_id is null or v.status <> 'active' then raise exception 'not_platform_admin' using errcode = '42501'; end if;
 if coalesce((select auth.jwt()) ->> 'aal', '') <> 'aal2' then raise exception 'mfa_required' using errcode = '42501'; end if;
 if v.must_change_password and not p_allow_pending then raise exception 'password_change_required' using errcode = '42501'; end if;
 if p_perm is not null and not private.platform_has_perm(v.role_code, p_perm) then
  raise exception 'forbidden:%', p_perm using errcode = '42501';
 end if;
 return v;
end; $$;

create or replace function private.platform_audit(p_admin public.platform_admins, p_action text, p_target_type text, p_target_id text,
  p_school_id text, p_prev jsonb, p_new jsonb, p_reason text, p_outcome text default 'success')
returns void language sql security definer set search_path = '' as $$
 insert into public.platform_audit_logs(admin_id, admin_email, action, target_type, target_id, school_id, previous_value, new_value, reason, outcome, ip)
 values (p_admin.user_id, p_admin.email, p_action, p_target_type, p_target_id, p_school_id, p_prev, p_new, nullif(btrim(coalesce(p_reason,'')),''), p_outcome, private.platform_client_ip());
$$;

create or replace function private.platform_need_reason(p_reason text)
returns text language plpgsql immutable set search_path = '' as $$
begin
 if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'A reason of at least 5 characters is required for this action.'; end if;
 return btrim(p_reason);
end; $$;

------------------------------------------------------------------------------
-- 6. RLS: enable on every platform table; no browser policies here (RPC-only access)
------------------------------------------------------------------------------
do $$ declare t text; begin
 foreach t in array array['platform_roles','platform_permissions','platform_role_permissions','platform_admins','platform_settings',
   'platform_bootstrap_codes','platform_audit_logs','platform_login_attempts','platform_api_requests','platform_rate_limits',
   'platform_security_events','platform_security_scans'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

------------------------------------------------------------------------------
-- 7. Service-role helpers used by the Edge Function before a session exists
------------------------------------------------------------------------------
-- Looks up a login email. Returns nothing about non-admins beyond "not an admin".
create or replace function public.platform_login_lookup(p_email text, p_ip text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_admin public.platform_admins; v_set public.platform_settings; v_fail_email integer; v_fail_ip integer; v_mfa integer;
begin
 select * into v_set from public.platform_settings where id;
 select count(*) into v_fail_email from public.platform_login_attempts
  where lower(email) = lower(btrim(p_email)) and not success and created_at > now() - make_interval(mins => v_set.lockout_minutes);
 select count(*) into v_fail_ip from public.platform_login_attempts
  where ip = p_ip and not success and created_at > now() - make_interval(mins => v_set.lockout_minutes);
 select * into v_admin from public.platform_admins where lower(email) = lower(btrim(p_email));
 if v_admin.user_id is not null then
  select count(*) into v_mfa from auth.mfa_factors f where f.user_id = v_admin.user_id and f.status = 'verified';
 end if;
 return jsonb_build_object(
  'is_admin', v_admin.user_id is not null,
  'user_id', v_admin.user_id,
  'status', v_admin.status,
  'must_change_password', v_admin.must_change_password,
  'mfa_enrolled', coalesce(v_mfa,0) > 0,
  'locked', v_fail_email >= v_set.login_max_attempts or v_fail_ip >= v_set.login_max_attempts * 4,
  'lockout_minutes', v_set.lockout_minutes,
  'ip_allowed', (not v_set.ip_allowlist_enabled) or p_ip = any(v_set.ip_allowlist),
  'session_idle_minutes', v_set.session_idle_minutes,
  'session_max_hours', v_set.session_max_hours);
end; $$;

create or replace function public.platform_record_login(p_email text, p_user uuid, p_ip text, p_ua text, p_stage text, p_success boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_set public.platform_settings; v_recent integer;
begin
 insert into public.platform_login_attempts(email, user_id, ip, user_agent, stage, success, reason)
 values (left(lower(btrim(p_email)),320), p_user, left(p_ip,64), left(p_ua,300), p_stage, p_success, left(p_reason,200));
 if p_success and p_stage = 'password' and p_user is not null then
  update public.platform_admins set last_login_at = now(), last_login_ip = left(p_ip,64) where user_id = p_user;
 end if;
 if not p_success then
  select * into v_set from public.platform_settings where id;
  select count(*) into v_recent from public.platform_login_attempts
   where lower(email) = lower(btrim(p_email)) and not success and created_at > now() - interval '15 minutes';
  if v_recent >= coalesce((v_set.thresholds->>'failed_logins_alert')::int, 5) then
   insert into public.platform_security_events(kind, severity, title, detail, admin_id, ip, dedupe_key)
   values ('failed_logins', case when p_user is null then 'medium' else 'high' end,
     'Repeated failed Control Center sign-ins',
     jsonb_build_object('email', left(lower(btrim(p_email)),320), 'failures_15m', v_recent, 'stage', p_stage, 'known_admin', p_user is not null),
     p_user, left(p_ip,64), 'failed_logins:'||lower(btrim(p_email))||':'||to_char(date_trunc('hour', now()),'YYYYMMDDHH24'))
   on conflict (dedupe_key) do update set detail = excluded.detail, updated_at = now();
  end if;
 end if;
end; $$;

-- Sliding fixed-window rate limiter. Returns true when the call is allowed.
create or replace function public.platform_rate_hit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz; v_hits integer;
begin
 v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
 insert into public.platform_rate_limits(bucket, window_start, hits) values (left(p_bucket,200), v_start, 1)
 on conflict (bucket, window_start) do update set hits = public.platform_rate_limits.hits + 1
 returning hits into v_hits;
 return v_hits <= p_limit;
end; $$;

-- Gate check for a signed-in caller (service role, called by the Edge Function on every request).
create or replace function public.platform_gate(p_user uuid, p_ip text, p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_admin public.platform_admins; v_set public.platform_settings; v_session_started timestamptz; v_mfa integer;
begin
 select * into v_set from public.platform_settings where id;
 select * into v_admin from public.platform_admins where user_id = p_user;
 if v_admin.user_id is null then return jsonb_build_object('ok', false, 'code', 'not_platform_admin'); end if;
 if v_admin.status <> 'active' then return jsonb_build_object('ok', false, 'code', 'admin_suspended'); end if;
 if v_set.ip_allowlist_enabled and not (p_ip = any(v_set.ip_allowlist)) then
  insert into public.platform_security_events(kind, severity, title, detail, admin_id, ip, dedupe_key)
  values ('ip_blocked','high','Control Center request from an IP outside the allowlist', jsonb_build_object('email', v_admin.email), p_user, p_ip,
    'ip_blocked:'||p_user||':'||coalesce(p_ip,'')||':'||to_char(date_trunc('hour', now()),'YYYYMMDDHH24'))
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('ok', false, 'code', 'ip_not_allowed');
 end if;
 if p_session_id is not null then
  select s.created_at into v_session_started from auth.sessions s where s.id = p_session_id and s.user_id = p_user;
  if v_session_started is null then return jsonb_build_object('ok', false, 'code', 'session_revoked'); end if;
  if v_session_started < now() - make_interval(hours => v_set.session_max_hours) then
   return jsonb_build_object('ok', false, 'code', 'session_expired');
  end if;
 end if;
 select count(*) into v_mfa from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified';
 update public.platform_admins set last_seen_at = now() where user_id = p_user and (last_seen_at is null or last_seen_at < now() - interval '1 minute');
 return jsonb_build_object('ok', true, 'role', v_admin.role_code, 'email', v_admin.email, 'full_name', v_admin.full_name,
  'must_change_password', v_admin.must_change_password, 'mfa_enrolled', v_mfa > 0,
  'session_idle_minutes', v_set.session_idle_minutes, 'session_max_hours', v_set.session_max_hours,
  'permissions', case when v_admin.role_code = 'super_owner' then (select coalesce(jsonb_agg(code order by code), '[]') from public.platform_permissions)
    else (select coalesce(jsonb_agg(permission_code order by permission_code), '[]') from public.platform_role_permissions where role_code = v_admin.role_code) end);
end; $$;

create or replace function public.platform_record_api_request(p_admin uuid, p_action text, p_status integer, p_duration integer, p_ip text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 insert into public.platform_api_requests(admin_id, action, status, duration_ms, ip, error_code)
 values (p_admin, left(p_action,80), p_status, p_duration, left(p_ip,64), left(p_error,120));
 if p_status in (401,403) and p_error is not null and p_error not in ('mfa_required','password_change_required','session_expired') then
  insert into public.platform_security_events(kind, severity, title, detail, admin_id, ip, dedupe_key)
  values (case when p_error like 'forbidden:%' then 'permission_violation' else 'unauthorized_api' end,
    case when p_error like 'forbidden:%' then 'medium' else 'high' end,
    case when p_error like 'forbidden:%' then 'Administrator attempted an action outside their role' else 'Unauthorized Control Center API request' end,
    jsonb_build_object('action', p_action, 'code', p_error), p_admin, left(p_ip,64),
    'api:'||coalesce(p_admin::text,'anon')||':'||coalesce(p_ip,'')||':'||p_action||':'||to_char(date_trunc('hour', now()),'YYYYMMDDHH24'))
  on conflict (dedupe_key) do update set detail = public.platform_security_events.detail || jsonb_build_object('repeats', coalesce((public.platform_security_events.detail->>'repeats')::int,1)+1), updated_at = now();
 end if;
end; $$;

-- Bootstrap: verifies a one-time code. The Edge Function creates the auth user, then calls platform_bootstrap_finish.
create or replace function public.platform_bootstrap_check(p_code text)
returns boolean language sql stable security definer set search_path = '' as $$
 select not exists(select 1 from public.platform_admins where role_code = 'super_owner' and status = 'active')
    and exists(select 1 from public.platform_bootstrap_codes c where c.code_hash = encode(extensions.digest(btrim(p_code), 'sha256'), 'hex')
               and c.used_at is null and c.expires_at > now());
$$;

create or replace function public.platform_bootstrap_finish(p_code text, p_user uuid, p_email text, p_full_name text, p_ip text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not public.platform_bootstrap_check(p_code) then raise exception 'bootstrap_not_allowed'; end if;
 update public.platform_bootstrap_codes set used_at = now(), used_by = p_user
  where code_hash = encode(extensions.digest(btrim(p_code), 'sha256'), 'hex');
 insert into public.platform_admins(user_id, email, full_name, role_code, status, must_change_password, created_by)
 values (p_user, lower(btrim(p_email)), left(btrim(p_full_name),120), 'super_owner', 'active', false, p_user);
 insert into public.platform_audit_logs(admin_id, admin_email, action, target_type, target_id, new_value, reason, outcome, ip)
 values (p_user, lower(btrim(p_email)), 'admin.bootstrap_super_owner', 'platform_admin', p_user::text,
   jsonb_build_object('role','super_owner'), 'One-time Super Owner bootstrap', 'success', left(p_ip,64));
end; $$;

do $$ declare f text; begin
 foreach f in array array['platform_internal_secrets()','platform_login_lookup(text,text)',
   'platform_record_login(text,uuid,text,text,text,boolean,text)','platform_rate_hit(text,integer,integer)',
   'platform_gate(uuid,text,uuid)','platform_record_api_request(uuid,text,integer,integer,text,text)',
   'platform_bootstrap_check(text)','platform_bootstrap_finish(text,uuid,text,text,text)'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
end $$;

do $$ declare f text; begin
 foreach f in array array['platform_require(text,boolean)','platform_audit(public.platform_admins,text,text,text,text,jsonb,jsonb,text,text)',
   'platform_has_perm(text,text)','platform_admin_is_school_user(uuid)'] loop
  execute format('revoke all on function private.%s from public, anon, authenticated', f);
 end loop;
end $$;
