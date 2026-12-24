-- One-time codes for signing in and for confirming a new Admin email.
-- * The code is made and checked by the auth-otp Edge Function and these functions. Only a keyed hash is stored.
-- * private.set_sign_in_codes(true) makes a code compulsory for every school login. It is OFF after this migration,
--   and while it is off nothing about signing in changes.
-- * When it is on, a signed-in session that has not passed a code cannot read or change anything: the check runs in
--   the database before every API request, so it cannot be skipped by calling the API without the sign-in page.

create table if not exists public.auth_otp_settings(
 id boolean primary key default true check (id),
 enabled boolean not null default false,
 code_ttl_seconds integer not null default 300 check (code_ttl_seconds between 120 and 900),
 resend_seconds integer not null default 45 check (resend_seconds between 30 and 60),
 max_attempts integer not null default 5 check (max_attempts between 3 and 10),
 sends_per_15_min integer not null default 5 check (sends_per_15_min between 2 and 10),
 sends_per_day integer not null default 20 check (sends_per_day between 5 and 100),
 failures_per_hour integer not null default 15 check (failures_per_hour between 5 and 50),
 ip_sends_per_15_min integer not null default 40 check (ip_sends_per_15_min between 5 and 500),
 updated_at timestamptz not null default now()
);
insert into public.auth_otp_settings(id) values (true) on conflict (id) do nothing;

create table if not exists public.auth_otp_challenges(
 id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 purpose text not null check (purpose in ('sign_in','confirm_email')),
 session_id uuid,
 code_hash text not null,
 request_ip text,
 attempts integer not null default 0,
 status text not null default 'pending' check (status in ('pending','verified','replaced','locked','not_sent')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 verified_at timestamptz,
 used_at timestamptz,
 check ((purpose = 'sign_in') = (session_id is not null))
);
create index if not exists auth_otp_challenges_user_idx on public.auth_otp_challenges(user_id, created_at desc);
create index if not exists auth_otp_challenges_ip_idx on public.auth_otp_challenges(request_ip, created_at desc);

-- Sessions that passed a code. A row disappears with its session when the person signs out.
create table if not exists public.auth_otp_sessions(
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 verified_at timestamptz not null default now()
);

alter table public.auth_otp_settings enable row level security;
alter table public.auth_otp_challenges enable row level security;
alter table public.auth_otp_sessions enable row level security;
revoke all on public.auth_otp_settings, public.auth_otp_challenges, public.auth_otp_sessions from public, anon, authenticated;
grant all on public.auth_otp_settings, public.auth_otp_challenges, public.auth_otp_sessions to service_role;

-- ---------------------------------------------------------------- does this session still need a code?
create or replace function private.sign_in_needs_code()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_claims jsonb := auth.jwt(); v_user uuid := auth.uid();
begin
 if not coalesce((select s.enabled from public.auth_otp_settings s), false) then return false; end if;
 if coalesce(v_claims->>'role','') <> 'authenticated' or v_user is null then return false; end if;
 if exists (select 1 from public.auth_otp_sessions v where v.session_id = nullif(v_claims->>'session_id','')::uuid and v.user_id = v_user) then return false; end if;
 -- Only school logins. RADX Control Center admins have their own two-step sign-in.
 return exists (select 1 from public.school_tenants t where t.admin_user_id = v_user)
     or exists (select 1 from public.school_user_roles r where r.user_id = v_user);
end $$;
revoke all on function private.sign_in_needs_code() from public;
grant execute on function private.sign_in_needs_code() to authenticated, service_role;

create or replace function public.sign_in_code_status()
returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('code_needed', private.sign_in_needs_code()) $$;
revoke all on function public.sign_in_code_status() from public, anon;
grant execute on function public.sign_in_code_status() to authenticated, service_role;

-- Runs before every API request while codes are compulsory (see private.set_sign_in_codes).
create or replace function public.radx_check_sign_in()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
 if private.sign_in_needs_code() and coalesce(current_setting('request.path', true),'') <> '/rpc/sign_in_code_status' then
  raise sqlstate 'PT403' using message = 'Enter your verification code to finish signing in.', hint = 'sign_in_code_needed';
 end if;
end $$;
revoke all on function public.radx_check_sign_in() from public;
grant execute on function public.radx_check_sign_in() to anon, authenticated, service_role;

-- Files and live updates do not pass through the API check above.
do $$ declare t text; begin
 foreach t in array array['storage.objects','public.school_bus_gps_positions','public.school_bus_gps_devices','public.safety_notifications'] loop
  if to_regclass(t) is not null and not exists (select 1 from pg_policies p where p.schemaname||'.'||p.tablename = t and p.policyname = 'radx_sign_in_code') then
   execute format('create policy radx_sign_in_code on %s as restrictive for all to authenticated using (not (select private.sign_in_needs_code())) with check (not (select private.sign_in_needs_code()))', t);
  end if;
 end loop;
end $$;

-- The switch. Turn on only after a real code has arrived in an inbox, or nobody can sign in.
create or replace function private.set_sign_in_codes(p_on boolean)
returns void language plpgsql set search_path = '' as $$
begin
 update public.auth_otp_settings set enabled = p_on, updated_at = now() where id;
 if p_on then execute 'alter role authenticator set pgrst.db_pre_request = ''public.radx_check_sign_in''';
 else execute 'alter role authenticator reset pgrst.db_pre_request'; end if;
 notify pgrst, 'reload config';
end $$;
revoke all on function private.set_sign_in_codes(boolean) from public;

-- ---------------------------------------------------------------- used by the auth-otp Edge Function only
-- Starts a code. Every limit is checked under a per-account lock, so parallel requests cannot get past it.
create or replace function public.auth_otp_begin(p_id uuid, p_user uuid, p_purpose text, p_session uuid, p_code_hash text, p_ip text, p_resend boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.auth_otp_settings; c public.auth_otp_challenges; v_wait integer; v_oldest timestamptz; v_count integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('auth_otp:'||p_user::text, 0));
 select * into s from public.auth_otp_settings;
 delete from public.auth_otp_challenges where user_id = p_user and created_at < now() - interval '7 days';

 select * into c from public.auth_otp_challenges
  where user_id = p_user and purpose = p_purpose and session_id is not distinct from p_session and status = 'pending' and expires_at > now()
  order by created_at desc limit 1;
 if found then
  v_wait := ceil(extract(epoch from c.created_at + make_interval(secs => s.resend_seconds) - now()))::integer;
  if not p_resend then  -- the page was reloaded: carry on with the code already sent
   return jsonb_build_object('ok', true, 'sent', false, 'challenge_id', c.id, 'resend_in', greatest(v_wait,0),
     'expires_in', ceil(extract(epoch from c.expires_at - now()))::integer);
  elsif v_wait > 0 then return jsonb_build_object('ok', false, 'reason', 'wait', 'retry_in', v_wait); end if;
 end if;

 if (select coalesce(sum(attempts),0) from public.auth_otp_challenges where user_id = p_user and created_at > now() - interval '1 hour') >= s.failures_per_hour then
  return jsonb_build_object('ok', false, 'reason', 'limited', 'retry_in', 3600);
 end if;
 select count(*), min(created_at) into v_count, v_oldest from public.auth_otp_challenges
  where user_id = p_user and status <> 'not_sent' and created_at > now() - interval '15 minutes';
 if v_count >= s.sends_per_15_min then
  return jsonb_build_object('ok', false, 'reason', 'limited', 'retry_in', greatest(1, ceil(extract(epoch from v_oldest + interval '15 minutes' - now())))::integer);
 end if;
 if (select count(*) from public.auth_otp_challenges where user_id = p_user and created_at > now() - interval '1 day') >= s.sends_per_day
  or (p_ip is not null and (select count(*) from public.auth_otp_challenges where request_ip = p_ip and created_at > now() - interval '15 minutes') >= s.ip_sends_per_15_min) then
  return jsonb_build_object('ok', false, 'reason', 'limited', 'retry_in', 900);
 end if;

 update public.auth_otp_challenges set status = 'replaced'
  where user_id = p_user and purpose = p_purpose and session_id is not distinct from p_session and status = 'pending';
 insert into public.auth_otp_challenges(id, user_id, purpose, session_id, code_hash, request_ip, expires_at)
  values (p_id, p_user, p_purpose, p_session, p_code_hash, p_ip, now() + make_interval(secs => s.code_ttl_seconds));
 return jsonb_build_object('ok', true, 'sent', true, 'challenge_id', p_id, 'resend_in', s.resend_seconds, 'expires_in', s.code_ttl_seconds);
end $$;

-- Checks a code once. The row lock makes the attempt count exact even when guesses arrive together.
create or replace function public.auth_otp_check(p_id uuid, p_purpose text, p_user uuid, p_session uuid, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.auth_otp_settings; c public.auth_otp_challenges; v_left integer;
begin
 select * into s from public.auth_otp_settings;
 select * into c from public.auth_otp_challenges where id = p_id and purpose = p_purpose for update;
 if not found or (p_purpose = 'sign_in' and (c.user_id is distinct from p_user or c.session_id is distinct from p_session)) then
  return jsonb_build_object('ok', false, 'reason', 'expired');
 end if;
 if c.status = 'locked' then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
 if c.status <> 'pending' or c.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
 if c.code_hash <> p_code_hash then
  v_left := s.max_attempts - c.attempts - 1;
  update public.auth_otp_challenges set attempts = attempts + 1, status = case when v_left <= 0 then 'locked' else 'pending' end where id = p_id;
  return jsonb_build_object('ok', false, 'reason', case when v_left <= 0 then 'locked' else 'invalid' end, 'attempts_left', greatest(v_left,0));
 end if;
 update public.auth_otp_challenges set status = 'verified', verified_at = now(), used_at = case when p_purpose = 'sign_in' then now() end where id = p_id;
 if p_purpose = 'sign_in' then
  insert into public.auth_otp_sessions(session_id, user_id) values (p_session, p_user) on conflict (session_id) do nothing;
 end if;
 return jsonb_build_object('ok', true, 'user_id', c.user_id);
end $$;

-- A person who has just confirmed their email with a code is not asked for a second one on the sign-in that follows.
create or replace function public.auth_otp_use_proof(p_id uuid, p_user uuid, p_session uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
 update public.auth_otp_challenges set used_at = now()
  where id = p_id and user_id = p_user and purpose = 'confirm_email' and status = 'verified' and used_at is null and verified_at > now() - interval '10 minutes';
 if not found then return false; end if;
 insert into public.auth_otp_sessions(session_id, user_id) values (p_session, p_user) on conflict (session_id) do nothing;
 return true;
end $$;

-- The email provider refused the message: do not count it, and let the person ask again straight away.
create or replace function public.auth_otp_not_sent(p_id uuid)
returns void language sql security definer set search_path = '' as
$$ update public.auth_otp_challenges set status = 'not_sent' where id = p_id and status = 'pending' $$;

create or replace function public.auth_otp_unconfirmed_user(p_email text)
returns uuid language sql stable security definer set search_path = '' as
$$ select u.id from auth.users u where lower(u.email) = lower(p_email) and u.email_confirmed_at is null limit 1 $$;

do $$ declare f text; begin
 foreach f in array array['auth_otp_begin(uuid,uuid,text,uuid,text,text,boolean)','auth_otp_check(uuid,text,uuid,uuid,text)',
  'auth_otp_use_proof(uuid,uuid,uuid)','auth_otp_not_sent(uuid)','auth_otp_unconfirmed_user(text)'] loop
  execute 'revoke all on function public.'||f||' from public, anon, authenticated';
  execute 'grant execute on function public.'||f||' to service_role';
 end loop;
end $$;
