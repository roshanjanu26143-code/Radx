-- RADX Control Center: security hardening (2026-12-22)
--   * audit rows carry the client user-agent (added to the hash chain without changing existing hashes);
--   * failed / successful sign-in, MFA and password events of platform administrators are written to the
--     tamper-resistant audit log (unknown emails stay in platform_login_attempts so an attacker cannot flood the
--     append-only log with junk);
--   * every 403 an authenticated caller receives is written to the audit log as outcome 'denied'.
-- Additive only: no DROP statements, no data changes to existing rows.

alter table public.platform_audit_logs add column if not exists user_agent text;

-- Same digest as before for rows without a user agent, so existing hashes stay valid.
create or replace function private.platform_audit_digest(r public.platform_audit_logs)
returns text language sql immutable set search_path = '' as $$
 select encode(extensions.digest(concat_ws('|', coalesce(r.prev_hash,''), r.id::text, coalesce(r.admin_id::text,''), r.action,
   coalesce(r.target_type,''), coalesce(r.target_id,''), coalesce(r.school_id,''), coalesce(r.previous_value::text,''),
   coalesce(r.new_value::text,''), coalesce(r.reason,''), r.outcome, coalesce(r.ip,''),
   (extract(epoch from r.created_at)*1000000)::bigint::text)
   || case when r.user_agent is null then '' else '|ua:' || r.user_agent end, 'sha256'), 'hex');
$$;

create or replace function private.platform_client_ua()
returns text language sql stable set search_path = '' as $$
 select left(private.platform_request_header('x-radx-client-ua'), 300);
$$;

create or replace function private.platform_audit(p_admin public.platform_admins, p_action text, p_target_type text, p_target_id text,
  p_school_id text, p_prev jsonb, p_new jsonb, p_reason text, p_outcome text default 'success')
returns void language sql security definer set search_path = '' as $$
 insert into public.platform_audit_logs(admin_id, admin_email, action, target_type, target_id, school_id, previous_value, new_value, reason, outcome, ip, user_agent)
 values (p_admin.user_id, p_admin.email, p_action, p_target_type, p_target_id, p_school_id, p_prev, p_new, nullif(btrim(coalesce(p_reason,'')),''), p_outcome,
   private.platform_client_ip(), private.platform_client_ua());
$$;

-- Service-side audit writer (no session yet: sign-in, MFA, denied requests).
create or replace function private.platform_security_audit(p_admin uuid, p_email text, p_action text, p_target_type text, p_target_id text,
  p_new jsonb, p_outcome text, p_ip text, p_ua text)
returns void language sql security definer set search_path = '' as $$
 insert into public.platform_audit_logs(admin_id, admin_email, action, target_type, target_id, new_value, outcome, ip, user_agent)
 values (p_admin, left(lower(btrim(coalesce(p_email,''))),320), left(p_action,80), p_target_type, left(p_target_id,200), p_new,
   p_outcome, left(p_ip,64), left(p_ua,300));
$$;

create or replace function public.platform_record_login(p_email text, p_user uuid, p_ip text, p_ua text, p_stage text, p_success boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_set public.platform_settings; v_recent integer; v_admin boolean;
begin
 insert into public.platform_login_attempts(email, user_id, ip, user_agent, stage, success, reason)
 values (left(lower(btrim(p_email)),320), p_user, left(p_ip,64), left(p_ua,300), p_stage, p_success, left(p_reason,200));
 if p_success and p_stage = 'password' and p_user is not null then
  update public.platform_admins set last_login_at = now(), last_login_ip = left(p_ip,64) where user_id = p_user;
 end if;
 v_admin := p_user is not null and exists(select 1 from public.platform_admins a where a.user_id = p_user);
 if v_admin then
  perform private.platform_security_audit(p_user, p_email,
    'auth.' || p_stage || case when p_success then '' else '_failed' end, 'platform_admin', p_user::text,
    case when p_reason is null then null else jsonb_build_object('reason', left(p_reason,200)) end,
    case when p_success then 'success' else 'failure' end, p_ip, p_ua);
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

-- API request log + audit of every 403 an authenticated caller gets.
create or replace function public.platform_log_api_request(p_admin uuid, p_action text, p_status integer, p_duration integer, p_ip text, p_error text, p_ua text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform public.platform_record_api_request(p_admin, p_action, p_status, p_duration, p_ip, p_error);
 if p_status = 403 and p_admin is not null and coalesce(p_error,'') not in ('mfa_required','password_change_required') then
  perform private.platform_security_audit(p_admin, (select a.email from public.platform_admins a where a.user_id = p_admin),
    'access.denied', 'api_action', left(p_action,80), jsonb_build_object('code', left(p_error,120)), 'denied', p_ip, p_ua);
 end if;
end; $$;

do $$ declare f text; begin
 foreach f in array array['platform_record_login(text,uuid,text,text,text,boolean,text)',
   'platform_log_api_request(uuid,text,integer,integer,text,text,text)'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
 foreach f in array array['platform_security_audit(uuid,text,text,text,text,jsonb,text,text,text)','platform_client_ua()',
   'platform_audit(public.platform_admins,text,text,text,text,jsonb,jsonb,text,text)'] loop
  execute format('revoke all on function private.%s from public, anon, authenticated', f);
 end loop;
end $$;
