-- Parent Portal 2.0. It grows the parent app of Transport 2.0 into the portal for every parent of a school.
-- No student, parent, exam, bus or announcement is copied: a parent account is a mobile number of a school (transport_parents), and its
-- children are always looked up in the admission records. Parents have no database login; the edge function transport-api is the only caller
-- of the transport_api_* functions. Safe to run again.
begin;

-- ---------------------------------------------------------------------
-- 1. Additions to existing tables
-- ---------------------------------------------------------------------
do $$ begin
 -- only the first time, so that a school's later choice is never overwritten
 if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'transport_settings' and column_name = 'parent_code_days') then
  alter table public.transport_settings add column parent_code_days integer not null default 14 check (parent_code_days between 1 and 90);
  alter table public.transport_settings alter column share_driver_phone set default true;
  update public.transport_settings set share_driver_phone = true;     -- the portal shows how to call the driver and the cleaner; a school can switch it off
 end if;
end $$;
alter table public.transport_parents add column if not exists language text not null default 'en' check (language in ('en','ta','te')),
 add column if not exists notify jsonb not null default '{"all":true,"announcements":true,"bus":true,"academic":true,"important":true}',
 add column if not exists asked_at timestamptz;     -- the parent has asked the office for a new code
alter table public.transport_parent_sessions add column if not exists device_name text,
 add column if not exists pin_hash text, add column if not exists pin_failed integer not null default 0, add column if not exists pin_wait_until timestamptz,
 add column if not exists lock_minutes integer not null default 5 check (lock_minutes between 0 and 60),
 add column if not exists locked_at timestamptz, add column if not exists signed_out_at timestamptz,
 add column if not exists passkey jsonb,             -- the public key of the phone's own lock. A fingerprint or face never leaves the phone.
 add column if not exists challenge text, add column if not exists challenge_until timestamptz;
alter table public.transport_notifications add column if not exists data jsonb not null default '{}';

alter table public.school_announcements add column if not exists priority text not null default 'general';
alter table public.school_announcements drop constraint if exists school_announcements_priority_check;
alter table public.school_announcements add constraint school_announcements_priority_check check (priority in ('general','important'));
alter table public.school_announcements drop constraint if exists school_announcements_audience_type_check;
alter table public.school_announcements add constraint school_announcements_audience_type_check check (audience_type in ('all','standard','section','classes','students','teachers','everyone'));
alter table public.school_announcements drop constraint if exists school_announcements_audience_check;
alter table public.school_announcements add constraint school_announcements_audience_check check (
 (audience_type in ('all','teachers','everyone') and standard_name is null and section_name is null) or (audience_type = 'standard' and standard_name is not null and section_name is null)
 or (audience_type = 'section' and standard_name is not null and section_name is not null)
 or (audience_type in ('classes','students') and standard_name is null and section_name is null and jsonb_typeof(targets) = 'array' and jsonb_array_length(targets) between 1 and 200));
alter table public.school_parent_inbox add column if not exists student_ids text[] not null default '{}';

-- Results reach parents only after the school shares them: one row for each examination and standard.
create table if not exists public.school_exam_releases (
 school_id text not null, exam_id uuid not null, standard_name text not null,
 remarks boolean not null default false, report_card boolean not null default true,
 released_at timestamptz not null default now(), released_by uuid,
 primary key (exam_id, standard_name),
 foreign key (school_id, exam_id) references public.school_exams(school_id, id) on update cascade on delete cascade
);
create index if not exists school_exam_releases_school_idx on public.school_exam_releases(school_id, exam_id);
alter table public.school_exam_releases enable row level security;
revoke all on public.school_exam_releases from anon, authenticated; grant select on public.school_exam_releases to authenticated; grant all on public.school_exam_releases to service_role;
drop policy if exists "Performance users read shared results" on public.school_exam_releases;
create policy "Performance users read shared results" on public.school_exam_releases for select to authenticated using (private.has_page(school_id, array['Performance']));

-- ---------------------------------------------------------------------
-- 2. Who may do what
-- ---------------------------------------------------------------------
/** The portal belongs to every plan. Only its bus part needs live tracking (pp_bus_on). */
create or replace function private.pp_open(p_school_id text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
 if not exists (select 1 from public.school_tenants where school_id = p_school_id) then perform private.tp_fail(404, 'This school was not found.'); end if;
 if private.school_is_suspended(p_school_id) then perform private.tp_fail(403, 'This service is paused for the school. Please ask the school office.'); end if;
end; $$;
create or replace function private.pp_bus_on(p_school_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare e jsonb := private.sub_entitlements_tx(p_school_id);
begin return e->>'enforcement' is not distinct from 'monitor' or private.sub_feature_block(e, 'transport.live_tracking') is null; end; $$;
create or replace function private.pp_need_page(p_school_id text, p_write boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not private.has_page(p_school_id, array['Parent Access']) then raise exception 'You cannot open Parent Access for this school' using errcode = '42501'; end if;
 if p_write then perform private.sub_require_feature(p_school_id, 'peoples.parent_book'); end if;
end; $$;

/** The session of a phone, locked or not. */
create or replace function private.pp_session(p_session_hash text)
returns public.transport_parent_sessions language plpgsql stable security definer set search_path = '' as $$
declare s public.transport_parent_sessions;
begin
 select x.* into s from public.transport_parent_sessions x join public.transport_parents p on p.id = x.parent_id and p.status = 'active' where x.token_hash = p_session_hash and x.expires_at > now();
 if s.id is null then perform private.tp_fail(401, 'This phone is not activated any more. Ask the school office for a new code.'); end if;
 return s;
end; $$;
create or replace function private.pp_locked(s public.transport_parent_sessions)
returns boolean language sql stable set search_path = '' as $$
 select s.pin_hash is not null and (s.locked_at is not null or s.last_used_at < now() - make_interval(mins => greatest(s.lock_minutes, 2)));
$$;
/** The parent of an unlocked phone. Every answer with school data starts here. */
create or replace function private.tp_parent(p_session_hash text)
returns public.transport_parents language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents; s public.transport_parent_sessions := private.pp_session(p_session_hash);
begin
 select * into p from public.transport_parents where id = s.parent_id;
 perform private.pp_open(p.school_id);
 if private.pp_locked(s) then perform private.tp_fail(423, 'The portal is locked.'); end if;
 if s.last_used_at < now() - (case when s.pin_hash is null then interval '10 minutes' else interval '30 seconds' end) then
  update public.transport_parent_sessions set last_used_at = now(), expires_at = now() + interval '180 days' where id = s.id;
  update public.transport_parents set last_seen_at = now() where id = p.id;
 end if;
 return p;
end; $$;
/** One child of this parent. Refuses every student that is not linked to the number in the admission records. */
create or replace function private.pp_child(p public.transport_parents, p_student text)
returns public.school_people language plpgsql stable security definer set search_path = '' as $$
declare c public.school_people;
begin
 select * into c from private.tp_children(p.school_id, p.phone) x where x.person_id = p_student;
 if c.person_id is null then perform private.tp_fail(403, 'This student is not linked to your number.'); end if;
 return c;
end; $$;

/** The bus place of one child; empty when the plan has no live tracking. */
create or replace function private.tp_seat(p public.transport_parents, p_student text)
returns public.school_transport_allotments language plpgsql security definer set search_path = '' as $$
declare a public.school_transport_allotments;
begin
 perform private.pp_child(p, p_student);
 if private.pp_bus_on(p.school_id) then
  select * into a from public.school_transport_allotments x where x.school_id = p.school_id and x.student_person_id = p_student and x.status = 'active' and x.start_date <= current_date + 1 and (x.end_date is null or x.end_date >= current_date);
 end if;
 return a;
end; $$;

create or replace function public.transport_api_school(p_qr text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 select school_id into v from public.transport_settings where qr_token = p_qr;
 if v is null then perform private.tp_fail(404, 'This QR code is not valid. Ask the school for the current one.'); end if;
 perform private.pp_open(v);
 return private.tp_school_json(v);
end; $$;

-- ---------------------------------------------------------------------
-- 3. Activation: one code, one phone
-- ---------------------------------------------------------------------
/** Without a session hash it only checks. A wrong number and a wrong code get the same answer, so nobody can find out whose number is registered. */
create or replace function public.transport_api_parent_activate(p_school_id text, p_phone text, p_code text, p_session_hash text default null, p_agent text default null, p_device text default null, p_language text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents; c public.transport_parent_codes; v_phone text := private.sms_normalize_phone(p_phone); v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')); n integer;
 wrong constant jsonb := '{"ok":false,"status":400,"error":"The mobile number or the access code is not right. Codes come from the school office and work once."}';
begin
 perform private.pp_open(p_school_id);
 select * into p from public.transport_parents where school_id = p_school_id and phone = v_phone for update;
 if p.id is null then perform extensions.crypt(v_code, extensions.gen_salt('bf', 7)); return wrong; end if;
 if p.locked_until > now() then return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many wrong tries. Try again in 15 minutes.'); end if;
 select * into c from public.transport_parent_codes where parent_id = p.id and used_at is null and cancelled_at is null and expires_at > now();
 if c.id is null or extensions.crypt(v_code, c.code_hash) <> c.code_hash then
  update public.transport_parents set failed = case when failed >= 4 then 0 else failed + 1 end, locked_until = case when failed >= 4 then now() + interval '15 minutes' end where id = p.id;
  if p.failed >= 4 then perform private.write_audit(p_school_id, 'parent_access.locked', 'Parent Portal', 'parent', p.id::text, '{}', 'failure'); end if;
  return wrong;
 end if;
 if not exists (select 1 from private.tp_children(p_school_id, v_phone)) then return jsonb_build_object('ok', false, 'status', 403, 'error', 'This number is no longer in the admission records. Please ask the school office.'); end if;
 if p_session_hash is null then update public.transport_parents set failed = 0, locked_until = null where id = p.id; return jsonb_build_object('ok', true); end if;
 update public.transport_parent_codes set used_at = now() where id = c.id;
 delete from public.transport_parent_sessions where parent_id = p.id; get diagnostics n = row_count;     -- the phone used before is switched off
 update public.transport_parents set password_hash = null, status = 'active', activated_at = now(), last_seen_at = now(), failed = 0, locked_until = null, asked_at = null,
  language = case when p_language in ('en','ta','te') then p_language else language end where id = p.id;
 insert into public.transport_parent_sessions(parent_id, token_hash, user_agent, device_name) values (p.id, p_session_hash, left(p_agent, 300), nullif(left(btrim(p_device), 60), ''));
 perform private.write_audit(p_school_id, case when n > 0 then 'parent_access.phone_replaced' else 'parent_access.activated' end, 'Parent Portal', 'parent', p.id::text, jsonb_build_object('device', left(p_device, 60)));
 return jsonb_build_object('ok', true);
end; $$;
/** A parent with a new or lost phone, or without a code, asks the office. The answer never says whether the number is known. */
create or replace function public.transport_api_parent_ask(p_school_id text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_phone text := private.sms_normalize_phone(p_phone); v_old timestamptz; v_id uuid;
begin
 perform private.pp_open(p_school_id);
 if v_phone is null or not exists (select 1 from private.tp_children(p_school_id, v_phone)) then return; end if;
 select asked_at into v_old from public.transport_parents where school_id = p_school_id and phone = v_phone;
 insert into public.transport_parents(school_id, phone, asked_at) values (p_school_id, v_phone, now()) on conflict (school_id, phone) do update set asked_at = now() returning id into v_id;
 if v_old is null or v_old < now() - interval '1 day' then perform private.write_audit(p_school_id, 'parent_access.code_asked', 'Parent Portal', 'parent', v_id::text, '{}'); end if;
end; $$;

-- ---------------------------------------------------------------------
-- 4. Device lock: a PIN, and the phone's own fingerprint or face check on top of it
-- ---------------------------------------------------------------------
/** What the lock screen may know: how to unlock, and nothing about children. */
create or replace function public.transport_api_parent_gate(p_session_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash); p public.transport_parents;
begin
 select * into p from public.transport_parents where id = s.parent_id; perform private.pp_open(p.school_id);
 return jsonb_build_object('locked', private.pp_locked(s), 'signed_out', s.signed_out_at is not null, 'pin', s.pin_hash is not null, 'minutes', s.lock_minutes, 'passkey', s.passkey is not null, 'school', private.tp_school_json(p.school_id), 'phone_end', right(p.phone, 4), 'language', p.language);
end; $$;
create or replace function private.pp_try_pin(s public.transport_parent_sessions, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents;
begin
 -- locked again here, so that many tries at once are counted one by one
 select * into s from public.transport_parent_sessions where id = s.id for update;
 if s.pin_wait_until > now() then return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many wrong tries. Try again in 15 minutes.'); end if;
 if s.pin_hash is not null and extensions.crypt(coalesce(p_pin, ''), s.pin_hash) = s.pin_hash then update public.transport_parent_sessions set pin_failed = 0, pin_wait_until = null where id = s.id; return '{"ok":true}'; end if;
 if s.pin_failed >= 9 then
  select * into p from public.transport_parents where id = s.parent_id;
  delete from public.transport_parent_sessions where id = s.id;
  perform private.write_audit(p.school_id, 'parent_access.pin_blocked', 'Parent Portal', 'parent', p.id::text, '{}', 'failure');
  return jsonb_build_object('ok', false, 'status', 401, 'error', 'Too many wrong PINs. This phone is switched off for your safety. Ask the school office for a new code.');
 end if;
 update public.transport_parent_sessions set pin_failed = pin_failed + 1, pin_wait_until = case when pin_failed = 4 then now() + interval '15 minutes' end where id = s.id;
 return jsonb_build_object('ok', false, 'status', 400, 'error', 'This PIN is not right.');
end; $$;
create or replace function public.transport_api_parent_pin(p_session_hash text, p_pin text, p_old text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); s public.transport_parent_sessions := private.pp_session(p_session_hash); r jsonb;
begin
 if s.pin_hash is not null then r := private.pp_try_pin(s, p_old); if not (r->>'ok')::boolean then return r; end if; end if;
 if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('ok', false, 'status', 400, 'error', 'A PIN has 4 digits.'); end if;
 if p_pin ~ '^(.)\1{3}$' or p_pin in ('1234','4321','0123') then return jsonb_build_object('ok', false, 'status', 400, 'error', 'This PIN is too easy to guess. Choose another one.'); end if;
 update public.transport_parent_sessions set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), last_used_at = now() where id = s.id;
 perform private.write_audit(p.school_id, 'parent_access.lock_on', 'Parent Portal', 'parent', p.id::text, '{}');
 return '{"ok":true}';
end; $$;
create or replace function public.transport_api_parent_lock_off(p_session_hash text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); r jsonb;
begin
 r := private.pp_try_pin(private.pp_session(p_session_hash), p_pin); if not (r->>'ok')::boolean then return r; end if;
 update public.transport_parent_sessions set pin_hash = null, passkey = null, locked_at = null where token_hash = p_session_hash;
 perform private.write_audit(p.school_id, 'parent_access.lock_off', 'Parent Portal', 'parent', p.id::text, '{}');
 return r;
end; $$;
create or replace function public.transport_api_parent_lock_minutes(p_session_hash text, p_minutes integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.tp_parent(p_session_hash);
 update public.transport_parent_sessions set lock_minutes = greatest(0, least(60, coalesce(p_minutes, 5))), last_used_at = now() where token_hash = p_session_hash;
end; $$;
/** Locks now. Signing out is the same lock without notifications: the phone stays activated, and the PIN or fingerprint opens it again. */
create or replace function public.transport_api_parent_lock(p_session_hash text, p_sign_out boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash);
begin
 if s.pin_hash is null then perform private.tp_fail(400, 'Choose a PIN first.'); end if;
 update public.transport_parent_sessions set locked_at = coalesce(locked_at, now()), signed_out_at = case when p_sign_out then now() else signed_out_at end, push = case when p_sign_out then null else push end where id = s.id;
end; $$;
create or replace function private.pp_unlock(p_session uuid)
returns void language sql security definer set search_path = '' as $$
 update public.transport_parent_sessions set locked_at = null, signed_out_at = null, pin_failed = 0, pin_wait_until = null, last_used_at = now(), expires_at = now() + interval '180 days' where id = p_session;
$$;
create or replace function public.transport_api_parent_unlock(p_session_hash text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash); r jsonb := private.pp_try_pin(s, p_pin);
begin if (r->>'ok')::boolean then perform private.pp_unlock(s.id); end if; return r; end; $$;
/** The edge function makes a random question, the phone signs it after the fingerprint or face check, and the answer is checked there. Each question works once. */
create or replace function public.transport_api_parent_challenge(p_session_hash text, p_kind text, p_challenge text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash);
begin
 if p_kind = 'add' then
  perform private.tp_parent(p_session_hash); if s.pin_hash is null then perform private.tp_fail(400, 'Choose a PIN first.'); end if;
 elsif s.passkey is null then perform private.tp_fail(400, 'Fingerprint or face unlock is not set up on this phone.'); end if;
 update public.transport_parent_sessions set challenge = p_kind||':'||p_challenge, challenge_until = now() + interval '5 minutes' where id = s.id;
 return jsonb_build_object('session', s.id, 'passkey', s.passkey, 'phone_end', (select right(phone, 4) from public.transport_parents where id = s.parent_id));
end; $$;
create or replace function public.transport_api_parent_challenge_take(p_session_hash text, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash);
begin
 if p_kind = 'add' then perform private.tp_parent(p_session_hash); end if;
 select * into s from public.transport_parent_sessions where id = s.id for update;
 update public.transport_parent_sessions set challenge = null, challenge_until = null where id = s.id;
 if s.challenge is null or s.challenge_until < now() or split_part(s.challenge, ':', 1) <> p_kind then perform private.tp_fail(400, 'This took too long. Please try again.'); end if;
 return jsonb_build_object('challenge', split_part(s.challenge, ':', 2), 'passkey', s.passkey);
end; $$;
/** Called only after the edge function has checked the signature. */
create or replace function public.transport_api_parent_passkey(p_session_hash text, p_passkey jsonb, p_unlock boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.transport_parent_sessions := private.pp_session(p_session_hash);
begin
 if p_unlock then update public.transport_parent_sessions set passkey = p_passkey where id = s.id; perform private.pp_unlock(s.id);
 else perform private.tp_parent(p_session_hash); update public.transport_parent_sessions set passkey = p_passkey where id = s.id; end if;
end; $$;
/** Switches this phone off for good. A new code from the school is needed to come back. */
create or replace function public.transport_api_parent_logout(p_session_hash text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents;
begin
 delete from public.transport_parent_sessions s using public.transport_parents x where s.token_hash = p_session_hash and x.id = s.parent_id returning x.* into p;
 if p.id is not null then perform private.write_audit(p.school_id, 'parent_access.phone_off', 'Parent Portal', 'parent', p.id::text, '{}'); end if;
end; $$;

-- ---------------------------------------------------------------------
-- 5. Announcements
-- ---------------------------------------------------------------------
create or replace function private.pp_in_audience(a public.school_announcements, s public.school_people)
returns boolean language sql stable set search_path = '' as $$
 select s.school_id = a.school_id and s.record_type = 'Student' and case a.audience_type
  when 'all' then true when 'everyone' then true
  when 'standard' then private.student_standard(s.details) = a.standard_name
  when 'section' then private.student_standard(s.details) = a.standard_name and s.details->>'section' = a.section_name
  when 'classes' then exists (select 1 from jsonb_array_elements(a.targets) t where t->>'standard' = private.student_standard(s.details) and (coalesce(t->>'section', '') = '' or t->>'section' = s.details->>'section'))
  when 'students' then exists (select 1 from jsonb_array_elements(a.targets) t where t->>'student' = s.person_id)
  else false end;
$$;
/** Puts one announcement into the inbox of every parent it is for, with the children it is about. */
create or replace function private.pp_deliver(a public.school_announcements)
returns void language sql security definer set search_path = '' as $$
 insert into public.school_parent_inbox(school_id, announcement_id, student_person_id, recipient_name, recipient_phone, title, body, attachments, student_ids)
 select a.school_id, a.id, min(s.person_id), max(c.name), c.phone, a.title, a.body, a.attachments, array_agg(distinct s.person_id)
 from public.school_people s cross join lateral private.tp_contacts(s.details) c
 where s.school_id = a.school_id and s.record_type = 'Student' and private.sub_person_counts(s.details) and private.pp_in_audience(a, s) group by c.phone
 on conflict (announcement_id, recipient_phone) do update set student_ids = excluded.student_ids;
$$;
/** A child admitted later, or a corrected number: notices that are still running reach this parent too. */
create or replace function private.pp_catch_up(p public.transport_parents)
returns void language sql security definer set search_path = '' as $$
 insert into public.school_parent_inbox(school_id, announcement_id, student_person_id, recipient_phone, title, body, attachments, student_ids)
 select a.school_id, a.id, min(k.person_id), p.phone, a.title, a.body, a.attachments, array_agg(distinct k.person_id)
 from public.school_announcements a join private.tp_children(p.school_id, p.phone) k on private.pp_in_audience(a, k)
 where a.school_id = p.school_id and a.status = 'published' and (a.expires_at is null or a.expires_at > now()) and a.delivery_channels && array['in_app','push']
  and not exists (select 1 from public.school_parent_inbox i where i.announcement_id = a.id and i.recipient_phone = p.phone)
 group by a.id on conflict (announcement_id, recipient_phone) do nothing;
$$;
/** The announcements of one parent. One is shown only while it is about a child who is still linked. */
create or replace function private.pp_notices(p public.transport_parents)
returns table(id uuid, title text, body text, priority text, circular boolean, published_at timestamptz, running boolean, read boolean, students text[], attachments jsonb) language sql stable security definer set search_path = '' as $$
 with mine as (select array_agg(k.person_id) ids from private.tp_children(p.school_id, p.phone) k)
 select a.id, i.title, i.body, a.priority, a.content_type = 'circular', coalesce(a.published_at, i.created_at), a.status = 'published' and (a.expires_at is null or a.expires_at > now()), i.read_at is not null,
  array(select x from unnest(case when cardinality(i.student_ids) > 0 then i.student_ids else array[i.student_person_id] end) x where x = any(mine.ids)), i.attachments
 from mine join public.school_parent_inbox i on i.school_id = p.school_id and i.recipient_phone = p.phone join public.school_announcements a on a.id = i.announcement_id and a.school_id = p.school_id and a.status in ('published','expired')
 where (case when cardinality(i.student_ids) > 0 then i.student_ids else array[i.student_person_id] end) && mine.ids;
$$;

create or replace function private.enqueue_school_announcement_deliveries()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.status <> 'published' then return new; end if;
 if tg_op = 'UPDATE' and old.status = 'published' then return new; end if;
 insert into public.school_announcement_deliveries(school_id, announcement_id, student_person_id, recipient_name, recipient_phone, channel)
 select distinct on (phone, channel) new.school_id, new.id, person_id, name, phone, channel from (
  select p.person_id, coalesce(nullif(p.details->>'name',''), p.full_name) name, case when length(ph.digits) = 10 then '+91'||ph.digits else '+'||ph.digits end phone, ch.channel
  from public.school_people p
  cross join lateral (values (p.details->>'father_phone'), (p.details->>'mother_phone'), (p.details->>'guardian_phone'), (p.details->>'primary_contact'), (case when p.record_type = 'Teacher' then p.details->>'phone' end)) raw_phone(value)
  cross join lateral (select regexp_replace(coalesce(raw_phone.value,''),'[^0-9]','','g') digits) ph
  cross join lateral unnest(new.delivery_channels) ch(channel)
  where p.school_id = new.school_id and length(ph.digits) between 10 and 15 and (private.pp_in_audience(new, p)
   -- teachers have no parent inbox and no push registration
   or (p.record_type = 'Teacher' and new.audience_type in ('teachers','everyone') and ch.channel in ('sms','whatsapp')))
 ) x order by phone, channel, person_id
 on conflict (announcement_id, recipient_phone, channel) do nothing;
 insert into public.school_parent_inbox(school_id, announcement_id, student_person_id, recipient_name, recipient_phone, title, body, attachments)
 select d.school_id, d.announcement_id, d.student_person_id, d.recipient_name, d.recipient_phone, new.title, new.body, new.attachments
 from public.school_announcement_deliveries d where d.announcement_id = new.id and d.channel = 'in_app'
 on conflict (announcement_id, recipient_phone) do nothing;
 update public.school_announcement_deliveries set status = 'sent', sent_at = now(), last_error = null where announcement_id = new.id and channel = 'in_app' and status = 'pending';
 -- the parent portal: its inbox, and a phone notification when the school has chosen that
 if new.delivery_channels && array['in_app','push'] then perform private.pp_deliver(new); end if;
 if 'push' = any(new.delivery_channels) then
  insert into public.transport_notifications(parent_id, kind, title, body, student_ids, data, dedupe)
  select p.id, 'announcement', new.title, left(regexp_replace(new.body, '\s+', ' ', 'g'), 180), i.student_ids, jsonb_build_object('announcement', new.id, 'priority', new.priority), 'notice:'||new.id
  from public.school_parent_inbox i join public.transport_parents p on p.school_id = i.school_id and p.phone = i.recipient_phone and p.status = 'active' where i.announcement_id = new.id
  on conflict (parent_id, dedupe) do nothing;
  -- these phones are served by the portal, so the older sender leaves them alone
  update public.school_announcement_deliveries d set status = 'processing' where d.announcement_id = new.id and d.channel = 'push' and d.status = 'pending'
   and exists (select 1 from public.transport_parents p join public.transport_parent_sessions s on s.parent_id = p.id and s.push is not null where p.school_id = d.school_id and p.phone = d.recipient_phone and p.status = 'active');
  perform private.tp_wake_worker();
 end if;
 return new;
end; $$;
/** The delivery report of an announcement shows what really happened with the phone notification. */
create or replace function private.pp_on_push_result()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 update public.school_announcement_deliveries d set status = case new.push_status when 'sent' then 'sent' else 'skipped' end, sent_at = case when new.push_status = 'sent' then now() end,
  last_error = case when new.push_status = 'sent' then null else 'This parent has switched these notifications off, or the phone could not be reached' end
 from public.transport_parents p where p.id = new.parent_id and d.announcement_id = (new.data->>'announcement')::uuid and d.recipient_phone = p.phone and d.channel = 'push' and d.status = 'processing';
 return null;
end; $$;
drop trigger if exists pp_on_push_result on public.transport_notifications;
create trigger pp_on_push_result after update of push_status on public.transport_notifications for each row when (new.kind = 'announcement' and new.push_status in ('sent','none')) execute function private.pp_on_push_result();

-- ---------------------------------------------------------------------
-- 6. Phone notifications: facts instead of finished English sentences, and what each parent wants to hear
-- ---------------------------------------------------------------------
create or replace function private.tp_tell(p_trip public.transport_trips, p_kind text, p_at timestamptz, p_title text, p_body text, p_stop text default null, p_key text default '')
returns void language sql security definer set search_path = '' as $$
 insert into public.transport_notifications(parent_id, trip_id, kind, title, body, student_ids, dedupe, data)
 select p.id, p_trip.id, p_kind, p_title, p_body, array_agg(distinct s.person_id), p_trip.id::text||':'||p_kind||':'||p_key,
  jsonb_strip_nulls(jsonb_build_object('bus', (select private.tp_bus_label(b) from public.school_transport_buses b where b.id = p_trip.bus_id), 'direction', p_trip.direction, 'at', p_at,
   'stop', (select x.name from public.transport_trip_stops x where x.trip_id = p_trip.id and x.stop_key = p_stop), 'eta', case when p_kind = 'near' then (select x.eta from public.transport_trip_stops x where x.trip_id = p_trip.id and x.stop_key = p_stop) end,
   'minutes', case when p_kind = 'delayed' then p_key::integer end))
 from public.school_transport_allotments a
 join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id and private.sub_person_counts(s.details)
 cross join lateral private.tp_contacts(s.details) c
 join public.transport_parents p on p.school_id = a.school_id and p.phone = c.phone and p.status = 'active'
 where p_at > now() - interval '10 minutes' and a.school_id = p_trip.school_id and a.bus_id = p_trip.bus_id and a.status = 'active'
  and a.start_date <= p_trip.trip_date and (a.end_date is null or a.end_date >= p_trip.trip_date) and (p_stop is null or a.pickup_stop_id::text = p_stop)
 group by p.id on conflict (parent_id, dedupe) do nothing;
$$;
create or replace function private.tp_finish(p_trip uuid, p_at timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; b public.school_transport_buses; tz text;
begin
 update public.transport_trips set status = 'completed', ended_at = greatest(p_at, started_at), end_reason = p_reason, eta_at = null, off_since = null, gps_lost = false where id = p_trip returning * into t;
 update public.transport_trip_stops set eta = null, eta_basis = null where trip_id = t.id;
 perform private.tp_event(t, 'trip_completed', p_at, jsonb_build_object('reason', p_reason, 'direction', t.direction));
 if p_reason = 'arrived' then
  begin perform private.tp_learn(t); exception when others then raise warning 'transport path not learned: %', sqlerrm; end;
 end if;
 -- a trip that only ran out of time says nothing about where the bus is
 if p_reason = 'arrived' or (p_reason = 'driver' and t.direction = 'evening') then
  select * into b from public.school_transport_buses where id = t.bus_id; tz := (private.tp_settings(t.school_id)).timezone;
  perform private.tp_tell(t, 'trip_completed', p_at, private.tp_bus_label(b)||case t.direction when 'morning' then ' reached school' else ' has finished its trip' end, case t.direction when 'morning' then 'Arrived at ' else 'The evening trip ended at ' end||private.tp_clock(p_at, tz)||'.');
 end if;
end; $$;

create or replace function private.tp_watch(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transport_trips; cfg public.transport_settings; b public.school_transport_buses; s record; v_late integer;
begin
 select * into t from public.transport_trips where id = p_trip and status = 'running';
 if not found then return; end if;
 -- Without a recent position nobody can say how late the bus is. This also covers old positions that a phone sends much later.
 if coalesce(t.last_at, t.started_at) < now() - interval '10 minutes' then return; end if;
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

/** Whether this parent wants a message. Important school notices have a switch of their own. */
create or replace function private.pp_wants(p_notify jsonb, p_kind text, p_data jsonb)
returns boolean language sql immutable set search_path = '' as $$
 select coalesce((p_notify->>'all')::boolean, true) and coalesce((p_notify->>case when p_kind = 'announcement' and p_data->>'priority' = 'important' then 'important' when p_kind = 'announcement' then 'announcements' when p_kind = 'results' then 'academic' else 'bus' end)::boolean, true);
$$;
create or replace function public.transport_api_push_claim(p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
 update public.transport_notifications n set push_status = 'none' where n.push_status = 'queued' and (n.at < now() - interval '15 minutes'
  or not exists (select 1 from public.transport_parent_sessions s where s.parent_id = n.parent_id and s.push is not null and s.expires_at > now())
  or not exists (select 1 from public.transport_parents p where p.id = n.parent_id and p.status = 'active' and private.pp_wants(p.notify, n.kind, n.data)));
 with take as (update public.transport_notifications set push_status = 'sending' where id in (select id from public.transport_notifications where push_status = 'queued' order by id limit p_limit for update skip locked) returning *)
 select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'kind', t.kind, 'trip', t.trip_id, 'data', t.data, 'language', p.language, 'school', c.school_name, 'to', (select jsonb_agg(jsonb_build_object('id', s.id, 'push', s.push)) from public.transport_parent_sessions s where s.parent_id = t.parent_id and s.push is not null and s.expires_at > now()))), '[]')
  into v from take t join public.transport_parents p on p.id = t.parent_id join public.school_tenants c on c.school_id = p.school_id;
 return v;
end; $$;
create or replace function public.transport_api_parent_prefs(p_session_hash text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me public.transport_parents := private.tp_parent(p_session_hash); k text; v jsonb := me.notify;
begin
 foreach k in array array['all','announcements','bus','academic','important'] loop if jsonb_typeof(p->'notify'->k) = 'boolean' then v := v||jsonb_build_object(k, p->'notify'->k); end if; end loop;
 update public.transport_parents set notify = v, language = case when p->>'language' in ('en','ta','te') then p->>'language' else language end where id = me.id;
end; $$;

-- ---------------------------------------------------------------------
-- 7. What the portal shows
-- ---------------------------------------------------------------------
/** "2026-27" for a day. School years begin in April, as in the management portal. */
create or replace function private.pp_year(p_day date)
returns text language sql immutable set search_path = '' as $$ select y||'-'||right((y + 1)::text, 2) from (select extract(year from p_day - interval '3 months')::integer y) q; $$;
create or replace function private.pp_child_json(s public.school_people)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', s.person_id, 'name', s.full_name, 'admission', coalesce(nullif(s.details->>'admission_number', ''), s.person_id), 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section', ''), 'group', nullif(s.details->>'academic_group', ''),
  'roll', nullif(s.details->>'roll_number', ''), 'year', coalesce(nullif(s.details->>'academic_year', ''), private.pp_year((now() at time zone 'Asia/Kolkata')::date)), 'status', coalesce(nullif(btrim(s.details->>'status'), ''), 'Active'), 'photo_path', s.photo_path);
$$;
create or replace function private.pp_unread(p public.transport_parents)
returns bigint language sql stable security definer set search_path = '' as $$
 select (select count(*) from private.pp_notices(p) n where not n.read) + (select count(*) from public.transport_notifications x where x.parent_id = p.id and x.read_at is null and x.kind <> 'announcement');
$$;

create or replace function public.transport_api_portal_home(p_session_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); s public.transport_parent_sessions := private.pp_session(p_session_hash); v_bus boolean := private.pp_bus_on(p.school_id);
begin
 perform private.pp_catch_up(p);
 return jsonb_build_object('now', now(), 'school', private.tp_school_json(p.school_id), 'phone', p.phone, 'language', p.language, 'notify', p.notify, 'push', s.push is not null,
  'name', (select c.name from private.tp_children(p.school_id, p.phone) k cross join lateral private.tp_contacts(k.details) c where c.phone = p.phone and c.name is not null order by k.full_name limit 1),
  'device', jsonb_build_object('name', s.device_name, 'activated_at', s.created_at, 'pin', s.pin_hash is not null, 'passkey', s.passkey is not null, 'minutes', s.lock_minutes),
  'unread', private.pp_unread(p),
  'notices', coalesce((select jsonb_agg(to_jsonb(q) - 'attachments' - 'running' order by q.o) from (select n.id, n.title, left(n.body, 240) body, n.priority, n.circular, n.published_at, n.read, n.students, jsonb_array_length(n.attachments) files, row_number() over (order by (n.priority = 'important' and not n.read) desc, n.published_at desc) o from private.pp_notices(p) n where n.running or (n.priority = 'important' and not n.read) order by o limit 6) q), '[]'),
  'children', coalesce((select jsonb_agg(private.pp_child_json(k)||jsonb_build_object('bus', case when v_bus then (select jsonb_build_object('name', private.tp_bus_label(b), 'running', exists (select 1 from public.transport_trips t where t.bus_id = b.id and t.status = 'running')) from private.tp_seat(p, k.person_id) a join public.school_transport_buses b on b.id = a.bus_id) end) order by k.full_name) from private.tp_children(p.school_id, p.phone) k), '[]'));
end; $$;

/** Everything about the bus of one child. Its place is shared only during a trip, and an arrival time only when the engine has one. */
create or replace function public.transport_api_portal_bus(p_session_hash text, p_student text, p_path boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); a public.school_transport_allotments; b public.school_transport_buses; r public.school_transport_routes; cfg public.transport_settings; t public.transport_trips; mine public.transport_trip_stops; old public.transport_trips; path public.transport_route_paths; nxt jsonb; v_stage text; v_m float8; v_basis text; here float8; fresh boolean; v_dir text;
begin
 perform private.pp_child(p, p_student);
 if not private.pp_bus_on(p.school_id) then return jsonb_build_object('now', now(), 'on', false); end if;
 a := private.tp_seat(p, p_student);
 if a.id is null then return jsonb_build_object('now', now(), 'on', true, 'bus', null); end if;
 cfg := private.tp_settings(p.school_id);
 select * into b from public.school_transport_buses where school_id = p.school_id and id = a.bus_id; select * into r from public.school_transport_routes where school_id = p.school_id and id = b.route_id;
 select * into t from public.transport_trips where bus_id = b.id and status = 'running';
 select * into old from public.transport_trips where bus_id = b.id and status = 'completed' and trip_date = (now() at time zone cfg.timezone)::date order by ended_at desc limit 1;
 nxt := private.tp_next_trip(b.id, cfg.timezone); v_dir := coalesce(t.direction, nxt->>'direction', 'morning');
 select * into path from public.transport_route_paths where route_id = b.route_id and direction = v_dir;
 if t.id is not null then
  select * into mine from public.transport_trip_stops where trip_id = t.id and stop_key = a.pickup_stop_id::text;
  fresh := t.last_at > now() - interval '3 minutes' and not t.gps_lost;
  if fresh and mine.trip_id is not null and mine.arrived_at is null and not mine.passed and mine.lat is not null then
   if path.marks ? mine.stop_key then select q.along into here from private.tp_on_path(path.points, t.last_lat, t.last_lng, 0, 1e9) q where q.metres < 400; end if;
   if here is not null and (path.marks->>mine.stop_key)::float8 >= here then v_m := (path.marks->>mine.stop_key)::float8 - here; v_basis := 'road'; else v_m := private.tp_metres(t.last_lat, t.last_lng, mine.lat, mine.lng); v_basis := 'straight'; end if;
  end if;
  v_stage := case when mine.arrived_at is not null or mine.passed then 'reached' when mine.near_told or v_m <= greatest(800, cfg.stop_radius_m * 3) then 'approaching'
   when exists (select 1 from public.transport_trip_stops x where x.trip_id = t.id and x.arrived_at is not null) or t.last_at > t.started_at + interval '1 minute' then 'on_route' else 'started' end;
 else v_stage := case when old.ended_at > now() - interval '30 minutes' or (old.id is not null and ((nxt->>'at')::timestamptz at time zone cfg.timezone)::date is distinct from (now() at time zone cfg.timezone)::date) then 'completed' when nxt is not null then 'scheduled' end; end if;
 return jsonb_build_object('now', now(), 'on', true, 'stage', v_stage, 'radius', cfg.stop_radius_m, 'stop_key', a.pickup_stop_id,
  'bus', jsonb_build_object('name', private.tp_bus_label(b), 'number', b.bus_number, 'registration', b.registration_number, 'status', b.status, 'route', r.route_name),
  'driver', (select jsonb_build_object('name', x.full_name, 'phone', case when cfg.share_driver_phone then coalesce(nullif(x.details->>'phone', ''), nullif(x.details->>'mobile', '')) end) from public.school_people x where x.school_id = b.school_id and x.person_id = b.driver_person_id),
  'cleaner', (select jsonb_build_object('name', x.full_name, 'phone', case when cfg.share_driver_phone then coalesce(nullif(x.details->>'phone', ''), nullif(x.details->>'mobile', '')) end) from public.school_people x where x.school_id = b.school_id and x.person_id = b.cleaner_person_id),
  'stops', (select coalesce(jsonb_agg(jsonb_build_object('key', x.id, 'name', x.stop_name, 'lat', x.latitude, 'lng', x.longitude, 'pickup', x.pickup_time, 'drop', x.drop_time) order by x.stop_order), '[]') from public.school_transport_stops x where x.route_id = b.route_id),
  'place', case when cfg.school_lat is not null then jsonb_build_object('lat', cfg.school_lat, 'lng', cfg.school_lng) end,
  'trip', private.tp_trip_json(t), 'channel', case when t.id is not null then 'bus-'||t.channel end, 'last', case when old.id is not null then private.tp_trip_json(old) end,
  'position', case when t.last_at is not null then jsonb_build_object('lat', t.last_lat, 'lng', t.last_lng, 'speed', t.last_speed, 'heading', t.last_heading, 'at', t.last_at) end,
  'distance', case when v_m is not null then jsonb_build_object('metres', round(v_m::numeric), 'basis', v_basis) end,
  'road', case when p_path then path.points end, 'direction', v_dir, 'next', nxt);
end; $$;

/** Personal details, attendance and the results the school has shared. Marks count only while they are submitted; a missing mark stays missing. */
create or replace function public.transport_api_portal_student(p_session_hash text, p_student text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); s public.school_people := private.pp_child(p, p_student); v_std text := private.student_standard(s.details);
begin
 return jsonb_build_object('now', now(),
  'student', private.pp_child_json(s)||jsonb_build_object('born', coalesce(nullif(s.details->>'date_of_birth', ''), nullif(s.details->>'dob', '')), 'gender', nullif(s.details->>'gender', ''),
   'teacher', (select x.full_name from public.school_teacher_class_assignments a join public.school_people x on x.school_id = a.school_id and x.person_id = a.teacher_person_id where a.school_id = s.school_id and a.standard_name = v_std and a.section_name = s.details->>'section' and a.subject_name is null and a.is_active limit 1)),
  'office', (select jsonb_build_object('address', concat_ws(', ', nullif(address_line_1, ''), nullif(address_line_2, ''), nullif(city_town, ''), nullif(state, ''), nullif(pincode, '')), 'phone', contact_phone) from public.school_tenants where school_id = s.school_id),
  'attendance', coalesce((select jsonb_agg(jsonb_build_object('year', q.year, 'sessions', q.n, 'present', q.here) order by q.year desc) from (select private.pp_year(x.attendance_date) as year, count(*) n, count(*) filter (where m.attendance_status = 'PRESENT') here from public.school_attendance_marks m join public.school_attendance_sessions x on x.id = m.session_id and x.school_id = m.school_id where m.school_id = s.school_id and m.student_person_id = s.person_id group by 1) q), '[]'),
  'absent', coalesce((select jsonb_agg(jsonb_build_object('date', q.attendance_date, 'sessions', q.codes) order by q.attendance_date desc) from (select x.attendance_date, array_agg(x.session_code order by x.session_code) codes from public.school_attendance_marks m join public.school_attendance_sessions x on x.id = m.session_id and x.school_id = m.school_id where m.school_id = s.school_id and m.student_person_id = s.person_id and m.attendance_status = 'ABSENT' group by 1 order by 1 desc limit 60) q), '[]'),
  'exams', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.exam_name, 'type', e.exam_type, 'year', e.academic_year, 'start', e.start_date, 'end', e.end_date, 'standard', c.standard_name, 'section', c.section_name, 'released_at', l.released_at, 'report_card', l.report_card,
    'papers', (select jsonb_agg(jsonb_build_object('id', q.id, 'subject', q.subject_name, 'date', q.exam_date, 'max', q.max_marks, 'pass', q.pass_marks, 'ready', q.is_published,
       'mark', case when q.is_published then m.marks_obtained end, 'absent', q.is_published and coalesce(m.is_absent, false), 'missing', q.is_published and m.id is null, 'remark', case when q.is_published and l.remarks then m.remarks end) order by q.subject_name)
      from public.school_exam_schedules q left join public.school_exam_marks m on m.school_id = q.school_id and m.exam_schedule_id = q.id and m.student_person_id = s.person_id where q.exam_id = e.id and q.standard_name = c.standard_name and q.section_name = c.section_name)) order by e.start_date desc, e.exam_name)
   from (select distinct q.exam_id, q.standard_name, q.section_name from public.school_exam_marks m join public.school_exam_schedules q on q.school_id = m.school_id and q.id = m.exam_schedule_id and q.is_published where m.school_id = s.school_id and m.student_person_id = s.person_id) c
   join public.school_exams e on e.id = c.exam_id and e.school_id = s.school_id join public.school_exam_releases l on l.exam_id = e.id and l.standard_name = c.standard_name), '[]'));
end; $$;

create or replace function public.transport_api_portal_feed(p_session_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); v jsonb;
begin
 perform private.pp_catch_up(p);
 select jsonb_build_object('now', now(),
  'notices', coalesce((select jsonb_agg(to_jsonb(q) - 'attachments' order by q.published_at desc) from (select n.id, n.title, left(n.body, 240) body, n.priority, n.circular, n.published_at, n.running, n.read, n.students, jsonb_array_length(n.attachments) files from private.pp_notices(p) n order by n.published_at desc limit 100) q), '[]'),
  'events', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'data', n.data, 'at', n.at, 'read', n.read_at is not null, 'students', n.student_ids) order by n.at desc) from (select * from public.transport_notifications where parent_id = p.id and kind <> 'announcement' order by at desc limit 60) n), '[]')) into v;
 update public.transport_notifications set read_at = now() where parent_id = p.id and read_at is null and kind <> 'announcement';     -- announcements stay unread until they are opened
 return v;
end; $$;
create or replace function public.transport_api_portal_notice(p_session_hash text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); v jsonb;
begin
 select to_jsonb(n) into v from private.pp_notices(p) n where n.id = p_id;
 if v is null then perform private.tp_fail(404, 'This announcement is not available.'); end if;
 update public.school_parent_inbox set read_at = now() where school_id = p.school_id and recipient_phone = p.phone and announcement_id = p_id and read_at is null;
 return v||jsonb_build_object('school', p.school_id);
end; $$;

-- ---------------------------------------------------------------------
-- 8. Management portal
-- ---------------------------------------------------------------------
create or replace function public.transport_parents_overview(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings;
begin
 perform private.pp_need_page(p_school_id, false); cfg := private.tp_settings(p_school_id);
 return jsonb_build_object('now', now(), 'qr_token', cfg.qr_token, 'code_days', cfg.parent_code_days,
  'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.person_id, 'name', s.full_name, 'standard', private.student_standard(s.details), 'section', s.details->>'section', 'route_id', a.route_id, 'route', r.route_name, 'bus_id', b.id, 'bus', case when b.id is not null then private.tp_bus_label(b) end,
     'stop', (select x.stop_name from public.school_transport_stops x where x.id = a.pickup_stop_id), 'contacts', (select coalesce(jsonb_agg(jsonb_build_object('relation', c.relation, 'name', c.name, 'phone', c.phone)), '[]') from private.tp_contacts(s.details) c)) order by s.full_name)
    from public.school_people s left join public.school_transport_allotments a on a.school_id = s.school_id and a.student_person_id = s.person_id and a.status = 'active'
    left join public.school_transport_buses b on b.id = a.bus_id left join public.school_transport_routes r on r.id = a.route_id where s.school_id = p_school_id and s.record_type = 'Student' and private.sub_person_counts(s.details)), '[]'),
  'parents', coalesce((select jsonb_agg(jsonb_build_object('phone', p.phone, 'status', p.status, 'activated_at', p.activated_at, 'last_seen_at', p.last_seen_at, 'asked_at', p.asked_at,
     'devices', (select count(*) from public.transport_parent_sessions x where x.parent_id = p.id and x.expires_at > now()), 'device', (select x.device_name from public.transport_parent_sessions x where x.parent_id = p.id and x.expires_at > now() order by x.last_used_at desc limit 1),
     'code_until', (select c.expires_at from public.transport_parent_codes c where c.parent_id = p.id and c.used_at is null and c.cancelled_at is null and c.expires_at > now()))) from public.transport_parents p where p.school_id = p_school_id), '[]'));
end; $$;
/** One-time codes, shown once. A new code replaces the last one; the present phone keeps working until the code is used. */
create or replace function public.transport_create_parent_codes(p_school_id text, p_phones text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text; v_code text; v_parent uuid; v_until timestamptz; out_rows jsonb := '[]'; bytes bytea; letters constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
begin
 perform private.pp_need_page(p_school_id);
 v_until := now() + make_interval(days => (private.tp_settings(p_school_id)).parent_code_days);
 if coalesce(cardinality(p_phones), 0) not between 1 and 50 then raise exception 'Choose between 1 and 50 parents'; end if;
 for v_phone in select distinct unnest(p_phones) loop
  if not exists (select 1 from private.tp_children(p_school_id, v_phone)) then raise exception '% belongs to no student of this school', v_phone; end if;
  bytes := extensions.gen_random_bytes(8); v_code := '';
  for i in 0..7 loop v_code := v_code||substr(letters, 1 + get_byte(bytes, i) % 32, 1); end loop;     -- 32 letters, so every one is equally likely
  insert into public.transport_parents(school_id, phone) values (p_school_id, v_phone) on conflict (school_id, phone) do update set failed = 0, locked_until = null, asked_at = null returning id into v_parent;
  update public.transport_parent_codes set cancelled_at = now() where parent_id = v_parent and used_at is null and cancelled_at is null;
  insert into public.transport_parent_codes(parent_id, code_hash, expires_at, created_by) values (v_parent, extensions.crypt(v_code, extensions.gen_salt('bf', 7)), v_until, (select auth.uid()));
  out_rows := out_rows||jsonb_build_object('phone', v_phone, 'code', left(v_code, 4)||'-'||right(v_code, 4), 'expires_at', v_until);
 end loop;
 perform private.write_audit(p_school_id, 'parent_access.codes_created', 'Parent Portal', 'parent', null, jsonb_build_object('count', jsonb_array_length(out_rows)));
 return out_rows;
end; $$;
create or replace function public.transport_cancel_parent_code(p_school_id text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
 perform private.pp_need_page(p_school_id);
 update public.transport_parent_codes c set cancelled_at = now() from public.transport_parents p where p.school_id = p_school_id and p.phone = p_phone and c.parent_id = p.id and c.used_at is null and c.cancelled_at is null returning p.id into v;
 if v is null then raise exception 'This parent has no open code'; end if;
 perform private.write_audit(p_school_id, 'parent_access.code_cancelled', 'Parent Portal', 'parent', v::text, '{}');
end; $$;
create or replace function public.transport_revoke_parent(p_school_id text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
 perform private.pp_need_page(p_school_id);
 update public.transport_parents set status = 'revoked', password_hash = null, asked_at = null where school_id = p_school_id and phone = p_phone returning id into v;
 if v is null then raise exception 'This parent has no access yet'; end if;
 delete from public.transport_parent_sessions where parent_id = v;
 update public.transport_parent_codes set cancelled_at = now() where parent_id = v and used_at is null and cancelled_at is null;
 perform private.write_audit(p_school_id, 'parent_access.revoked', 'Parent Portal', 'parent', v::text, '{}');
end; $$;
create or replace function public.transport_new_school_qr(p_school_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 perform private.pp_need_page(p_school_id); perform private.tp_settings(p_school_id);
 update public.transport_settings set qr_token = encode(extensions.gen_random_bytes(18), 'hex'), updated_at = now() where school_id = p_school_id returning qr_token into v;
 perform private.write_audit(p_school_id, 'parent_access.qr_changed', 'Parent Portal', 'transport_settings', p_school_id, '{}');
 return v;
end; $$;
create or replace function public.transport_set_parent_code_days(p_school_id text, p_days integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.pp_need_page(p_school_id); perform private.tp_settings(p_school_id);
 if coalesce(p_days, 0) not between 1 and 90 then raise exception 'Codes can be valid for 1 to 90 days'; end if;
 update public.transport_settings set parent_code_days = p_days, updated_at = now() where school_id = p_school_id;
 perform private.write_audit(p_school_id, 'parent_access.validity_changed', 'Parent Portal', 'transport_settings', p_school_id, jsonb_build_object('days', p_days));
end; $$;

/** Shows the submitted marks of one standard to its parents, or takes them back. */
create or replace function public.share_exam_results(p_school_id text, p_exam_id uuid, p_standard text, p_on boolean, p_remarks boolean default false, p_report_card boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.school_exams;
begin
 if (select auth.uid()) is null or not private.has_page(p_school_id, array['Performance']) then raise exception 'You cannot share results of this school' using errcode = '42501'; end if;
 select * into e from public.school_exams where school_id = p_school_id and id = p_exam_id;
 if e.id is null then raise exception 'Examination not found'; end if;
 if not p_on then
  delete from public.school_exam_releases where exam_id = e.id and standard_name = p_standard;
  perform private.write_audit(p_school_id, 'exam_results.withdrawn', 'Student Performance', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name, 'standard', p_standard)); return;
 end if;
 if not exists (select 1 from public.school_exam_schedules q where q.exam_id = e.id and q.standard_name = p_standard and q.is_published) then raise exception 'No marks of % are submitted yet', p_standard; end if;
 insert into public.school_exam_releases(school_id, exam_id, standard_name, remarks, report_card, released_by) values (p_school_id, e.id, p_standard, coalesce(p_remarks, false), coalesce(p_report_card, true), (select auth.uid()))
 on conflict (exam_id, standard_name) do update set remarks = excluded.remarks, report_card = excluded.report_card;
 insert into public.transport_notifications(parent_id, kind, title, body, student_ids, data, dedupe)
 select p.id, 'results', 'Results: '||e.exam_name, 'The school has shared the results.', array_agg(distinct s.person_id), jsonb_build_object('exam', e.exam_name, 'exam_id', e.id, 'names', string_agg(distinct s.full_name, ', ')), 'results:'||e.id||':'||p_standard
 from public.school_people s cross join lateral private.tp_contacts(s.details) c join public.transport_parents p on p.school_id = s.school_id and p.phone = c.phone and p.status = 'active'
 where s.school_id = p_school_id and s.record_type = 'Student' and private.sub_person_counts(s.details) and exists (select 1 from public.school_exam_marks m join public.school_exam_schedules q on q.id = m.exam_schedule_id and q.is_published where m.school_id = p_school_id and m.student_person_id = s.person_id and q.exam_id = e.id and q.standard_name = p_standard)
 group by p.id on conflict (parent_id, dedupe) do nothing;
 perform private.write_audit(p_school_id, 'exam_results.shared', 'Student Performance', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name, 'standard', p_standard, 'remarks', p_remarks, 'report_card', p_report_card));
 perform private.tp_wake_worker();
end; $$;

-- ---------------------------------------------------------------------
-- 9. Rights
-- ---------------------------------------------------------------------
-- The password sign-in of the first parent app is over: a phone is activated with a code from the school.
-- The two old names stay, so that nothing breaks between this file and the next version of the edge function.
create or replace function public.transport_api_parent_code(p_school_id text, p_phone text, p_code text, p_password text default null, p_session_hash text default null, p_agent text default null)
returns jsonb language sql security definer set search_path = '' as $$ select public.transport_api_parent_activate(p_school_id, p_phone, p_code, p_session_hash, p_agent); $$;
create or replace function public.transport_api_parent_login(p_school_id text, p_phone text, p_password text, p_session_hash text, p_agent text)
returns jsonb language sql security definer set search_path = '' as $$ select '{"ok":false,"status":400,"error":"Passwords are not used any more. Ask the school office for a new code."}'::jsonb; $$;
drop function if exists public.transport_api_parent_password(text, text, text);
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and (p.proname like 'tp\_%' or p.proname like 'pp\_%')) or (n.nspname = 'public' and (p.proname like 'transport\_%' or p.proname = 'share_exam_results')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'transport\_api\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
revoke all on function private.enqueue_school_announcement_deliveries() from public, anon, authenticated;
commit;
