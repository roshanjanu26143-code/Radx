-- Per-school SMS automation (TRAI/DLT compliant, provider-adapter design; first provider MSG91).
-- Every row is owned by one school. Clients only READ through RLS (school Admin only);
-- every write goes through security-definer RPCs that check private.is_school_admin(),
-- or through service-role-only internal RPCs used by the sms-* Edge Functions.
-- Provider credentials live in Supabase Vault (encrypted at rest); tables only hold the Vault id.

create schema if not exists private;
create extension if not exists pgcrypto;

-------------------------------------------------------------------------------
-- 1. Tables
-------------------------------------------------------------------------------
create table if not exists public.sms_provider_accounts (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 provider text not null check (provider in ('msg91','mock')),
 credential_secret_id uuid,
 credential_hint text,
 is_simulated boolean not null default false,
 verified_at timestamptz,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (school_id, provider),
 unique (school_id, id)
);

create table if not exists public.sms_dlt_entities (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 principal_entity_name text not null check (char_length(principal_entity_name) between 2 and 160),
 principal_entity_id text not null check (principal_entity_id ~ '^[0-9]{10,25}$'),
 telemarketer_name text check (telemarketer_name is null or char_length(telemarketer_name) <= 160),
 telemarketer_id text check (telemarketer_id is null or telemarketer_id ~ '^[0-9A-Za-z]{5,40}$'),
 consent_template_id text check (consent_template_id is null or consent_template_id ~ '^[0-9]{10,25}$'),
 consent_notes text check (consent_notes is null or char_length(consent_notes) <= 1000),
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now()
);

create table if not exists public.sms_sender_headers (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 header text not null check (header ~ '^[A-Z0-9]{6}$'),
 header_type text not null check (header_type in ('transactional','service_implicit','service_explicit','promotional')),
 dlt_header_id text check (dlt_header_id is null or dlt_header_id ~ '^[0-9]{10,25}$'),
 status text not null default 'pending' check (status in ('pending','active','inactive')),
 is_simulated boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (school_id, header),
 unique (school_id, id)
);
-- A registered DLT header belongs to one Principal Entity: never let two schools use the same live header.
create unique index if not exists sms_sender_headers_live_unique on public.sms_sender_headers(header) where status='active' and not is_simulated;

create table if not exists public.sms_templates (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 provider text not null check (provider in ('msg91','mock')),
 provider_template_id text not null check (provider_template_id ~ '^[A-Za-z0-9_-]{4,64}$'),
 dlt_template_id text check (dlt_template_id is null or dlt_template_id ~ '^[0-9]{10,25}$'),
 template_name text not null check (char_length(template_name) between 1 and 120),
 category text not null check (category in ('admission','attendance','finance','academic','transport','general')),
 dlt_content_type text not null default 'service_implicit' check (dlt_content_type in ('transactional','service_implicit','service_explicit','promotional')),
 language text not null default 'en' check (language ~ '^[a-z]{2,3}$'),
 body text not null default '' check (char_length(body) <= 2000),
 variables jsonb not null default '[]'::jsonb check (jsonb_typeof(variables)='array'),
 sender_header_id uuid,
 approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected','inactive')),
 provider_status text,
 provider_sender text,
 is_simulated boolean not null default false,
 last_synced_at timestamptz,
 sync_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (school_id, provider, provider_template_id),
 unique (school_id, id),
 foreign key (school_id, sender_header_id) references public.sms_sender_headers(school_id, id) on delete set null (sender_header_id)
);

create table if not exists public.sms_connections (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 provider_account_id uuid,
 status text not null default 'not_connected' check (status in ('not_connected','setup_required','connecting','dlt_verification_required','connected','connection_error','connection_expired','disconnected')),
 status_detail text,
 sender_header_id uuid,
 last_verified_at timestamptz,
 activated_at timestamptz,
 activated_by uuid references auth.users(id) on delete set null,
 disconnected_at timestamptz,
 last_test_at timestamptz,
 last_test_status text,
 last_test_detail jsonb,
 balance numeric,
 balance_checked_at timestamptz,
 webhook_token_hash text unique,
 webhook_token_hint text,
 cost_per_sms numeric(10,4) check (cost_per_sms is null or cost_per_sms between 0 and 100),
 monthly_limit integer check (monthly_limit is null or monthly_limit between 1 and 10000000),
 low_balance_threshold numeric check (low_balance_threshold is null or low_balance_threshold >= 0),
 is_simulated boolean not null default false,
 updated_at timestamptz not null default now(),
 foreign key (school_id, provider_account_id) references public.sms_provider_accounts(school_id, id) on delete set null (provider_account_id),
 foreign key (school_id, sender_header_id) references public.sms_sender_headers(school_id, id) on delete set null (sender_header_id)
);

create table if not exists public.sms_automations (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 event_key text not null check (event_key ~ '^[a-z]+\.[a-z_]+$'),
 enabled boolean not null default false,
 template_id uuid,
 recipient_rule text not null default 'primary_contact' check (recipient_rule in ('primary_contact','father','mother','guardian','all_parents')),
 schedule jsonb not null default '{}'::jsonb check (jsonb_typeof(schedule)='object'),
 last_run_at timestamptz,
 last_run_status text,
 last_run_detail text,
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now(),
 unique (school_id, event_key),
 foreign key (school_id, template_id) references public.sms_templates(school_id, id) on delete set null (template_id)
);

create table if not exists public.sms_consent_records (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 phone text not null check (phone ~ '^\+[0-9]{10,15}$'),
 scope text not null check (scope in ('all','promotional')),
 status text not null check (status in ('opted_in','opted_out')),
 source text not null default 'admin' check (source in ('admin','parent','provider','import')),
 notes text check (notes is null or char_length(notes) <= 500),
 recorded_by uuid references auth.users(id) on delete set null,
 recorded_at timestamptz not null default now(),
 unique (school_id, phone, scope)
);

create table if not exists public.sms_message_logs (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 idempotency_key text not null check (char_length(idempotency_key) between 3 and 300),
 provider text not null,
 provider_account_id uuid,
 event_key text not null,
 category text not null,
 template_id uuid,
 template_name text,
 dlt_template_id text,
 sender_header text,
 recipient_phone text not null,
 recipient_name text,
 student_person_id text,
 student_name text,
 admission_number text,
 standard_name text,
 section_name text,
 variable_values jsonb not null default '[]'::jsonb,
 rendered_text text,
 segments integer not null default 1,
 status text not null default 'queued' check (status in ('queued','processing','submitted','sent','delivered','failed','cancelled')),
 failure_reason text,
 failure_code text,
 is_permanent_failure boolean not null default false,
 provider_message_id text,
 provider_response jsonb,
 credits numeric,
 is_simulated boolean not null default false,
 source_type text,
 source_id text,
 triggered_by uuid,
 queued_at timestamptz not null default now(),
 submitted_at timestamptz,
 sent_at timestamptz,
 delivered_at timestamptz,
 failed_at timestamptz,
 updated_at timestamptz not null default now(),
 unique (school_id, idempotency_key),
 foreign key (school_id, template_id) references public.sms_templates(school_id, id) on delete set null (template_id)
);
create unique index if not exists sms_message_logs_provider_msg_unique on public.sms_message_logs(provider, provider_message_id) where provider_message_id is not null;
create index if not exists sms_message_logs_school_time_idx on public.sms_message_logs(school_id, queued_at desc);
create index if not exists sms_message_logs_school_status_idx on public.sms_message_logs(school_id, status);
create index if not exists sms_message_logs_school_event_idx on public.sms_message_logs(school_id, event_key, queued_at desc);

create table if not exists public.sms_message_queue (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 message_id uuid not null unique references public.sms_message_logs(id) on delete cascade,
 attempts integer not null default 0,
 max_attempts integer not null default 5 check (max_attempts between 1 and 10),
 next_attempt_at timestamptz not null default now(),
 locked_at timestamptz,
 locked_by text,
 held_since timestamptz,
 last_error text,
 created_at timestamptz not null default now()
);
create index if not exists sms_message_queue_due_idx on public.sms_message_queue(next_attempt_at) where locked_at is null;
create index if not exists sms_message_queue_school_idx on public.sms_message_queue(school_id);

create table if not exists public.sms_delivery_reports (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 message_id uuid references public.sms_message_logs(id) on delete set null,
 provider text not null,
 provider_message_id text not null,
 recipient_phone text,
 status_code text not null,
 mapped_status text not null check (mapped_status in ('sent','delivered','failed','unknown')),
 failure_reason text,
 credits numeric,
 reported_at timestamptz,
 raw jsonb,
 received_at timestamptz not null default now(),
 unique (school_id, provider, provider_message_id, status_code)
);
create index if not exists sms_delivery_reports_message_idx on public.sms_delivery_reports(message_id);

create table if not exists public.sms_webhook_events (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 provider text not null,
 event_hash text not null,
 payload jsonb not null,
 result text,
 received_at timestamptz not null default now(),
 processed_at timestamptz,
 unique (school_id, provider, event_hash)
);

create table if not exists public.sms_usage (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 month date not null,
 queued integer not null default 0,
 submitted integer not null default 0,
 delivered integer not null default 0,
 failed integer not null default 0,
 cancelled integer not null default 0,
 simulated integer not null default 0,
 credits numeric not null default 0,
 updated_at timestamptz not null default now(),
 primary key (school_id, month)
);

-------------------------------------------------------------------------------
-- 2. Row Level Security: Admin of the school may read; nobody writes directly.
-------------------------------------------------------------------------------
do $$
declare t text;
begin
 foreach t in array array['sms_provider_accounts','sms_dlt_entities','sms_sender_headers','sms_templates','sms_connections','sms_automations',
   'sms_consent_records','sms_message_logs','sms_message_queue','sms_delivery_reports','sms_webhook_events','sms_usage'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('drop policy if exists "School admin reads own rows" on public.%I', t);
  execute format('create policy "School admin reads own rows" on public.%I for select to authenticated using (private.is_school_admin(school_id))', t);
 end loop;
end $$;

-- Column-level read grants keep secrets (Vault ids, webhook token hash, raw payloads) out of reach of the browser.
grant select (id, school_id, provider, credential_hint, is_simulated, verified_at, last_error, created_at, updated_at) on public.sms_provider_accounts to authenticated;
grant select on public.sms_dlt_entities, public.sms_sender_headers, public.sms_templates, public.sms_automations,
 public.sms_consent_records, public.sms_message_logs, public.sms_delivery_reports, public.sms_usage to authenticated;
grant select (school_id, provider_account_id, status, status_detail, sender_header_id, last_verified_at, activated_at, disconnected_at,
 last_test_at, last_test_status, last_test_detail, balance, balance_checked_at, webhook_token_hint, cost_per_sms, monthly_limit,
 low_balance_threshold, is_simulated, updated_at) on public.sms_connections to authenticated;
grant select (id, school_id, message_id, attempts, max_attempts, next_attempt_at, held_since, last_error, created_at) on public.sms_message_queue to authenticated;
grant select (id, school_id, provider, result, received_at, processed_at) on public.sms_webhook_events to authenticated;

-------------------------------------------------------------------------------
-- 3. Helpers
-------------------------------------------------------------------------------
create or replace function private.sms_today() returns date language sql stable set search_path='' as
$$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function private.sms_month(p_at timestamptz) returns date language sql immutable set search_path='' as
$$ select date_trunc('month', p_at at time zone 'Asia/Kolkata')::date $$;

-- Indian mobile numbers only (DLT applies to Indian telecom). Returns +91XXXXXXXXXX or null.
create or replace function private.sms_normalize_phone(p text) returns text language plpgsql immutable set search_path='' as $$
declare d text := regexp_replace(coalesce(p,''), '[^0-9]', '', 'g');
begin
 if length(d)=12 and left(d,2)='91' then d := right(d,10);
 elsif length(d)=11 and left(d,1)='0' then d := right(d,10); end if;
 if d ~ '^[6-9][0-9]{9}$' then return '+91'||d; end if;
 return null;
end $$;

create or replace function private.sms_event_category(p_event text) returns text language sql immutable set search_path='' as
$$ select case when p_event = 'system.test' then 'test' else split_part(p_event,'.',1) end $$;

-- Events RADX understands. trigger = fired by an Acadamix record, scheduled = daily job, manual = admin "Send now".
create or replace function private.sms_event_kind(p_event text) returns text language sql immutable set search_path='' as $$
 select case p_event
  when 'admission.confirmed' then 'trigger' when 'admission.number_generated' then 'trigger'
  when 'admission.application_received' then 'manual' when 'admission.document_reminder' then 'manual'
  when 'attendance.absent' then 'trigger' when 'attendance.alert' then 'manual'
  when 'finance.fee_due' then 'scheduled' when 'finance.fee_overdue' then 'scheduled'
  when 'finance.payment_confirmation' then 'trigger' when 'finance.fee_receipt' then 'trigger'
  when 'academic.exam_timetable' then 'trigger' when 'academic.exam_reminder' then 'scheduled'
  when 'academic.announcement' then 'manual' when 'academic.results_available' then 'manual'
  when 'transport.route_update' then 'trigger' when 'transport.schedule_change' then 'manual' when 'transport.alert' then 'manual'
  when 'general.circular' then 'trigger' when 'general.holiday' then 'manual' when 'general.emergency' then 'manual'
  when 'general.event_reminder' then 'manual'
  else null end $$;

create or replace function private.sms_var_count(p_body text) returns integer language sql immutable set search_path='' as
$$ select (length(coalesce(p_body,'')) - length(replace(coalesce(p_body,''),'{#var#}','')))/7 $$;

-- Variable sources an admin may map a DLT {#var#} slot to.
create or replace function private.sms_allowed_source(p text) returns boolean language sql immutable set search_path='' as $$
 select p = any(array['student_name','parent_name','admission_number','school_name','standard','section','attendance_date',
  'fee_name','fee_amount','due_date','receipt_number','paid_amount','payment_date','exam_name','exam_date','bus_route',
  'notice_title','holiday_date','event_name','event_date','custom_text']) $$;

-- Replace each {#var#} in order. DLT caps a variable at 30 characters; values are trimmed to that.
create or replace function private.sms_render(p_body text, p_values text[]) returns text language plpgsql immutable set search_path='' as $$
declare out text := ''; rest text := coalesce(p_body,''); pos integer; i integer := 1;
begin
 loop
  pos := strpos(rest, '{#var#}');
  exit when pos = 0;
  if i > coalesce(array_length(p_values,1),0) then raise exception 'Template has more variables than values'; end if;
  out := out || left(rest, pos-1) || left(regexp_replace(coalesce(p_values[i],''), '[\r\n]+', ' ', 'g'), 30);
  rest := substr(rest, pos+7); i := i+1;
 end loop;
 return out || rest;
end $$;

create or replace function private.sms_segments(p_text text) returns integer language sql immutable set search_path='' as $$
 select case when coalesce(p_text,'') ~ '[^\x01-\x7F]'
  then greatest(1, case when length(p_text) <= 70 then 1 else ceil(length(p_text)/67.0)::int end)
  else greatest(1, case when length(p_text) <= 160 then 1 else ceil(length(p_text)/153.0)::int end) end $$;

-- Ordered values for a template from an event context; missing = sources with no value.
create or replace function private.sms_values(p_variables jsonb, p_ctx jsonb, out vals text[], out missing text[])
language plpgsql immutable set search_path='' as $$
declare v jsonb; src text; val text;
begin
 vals := array[]::text[]; missing := array[]::text[];
 for v in select value from jsonb_array_elements(coalesce(p_variables,'[]'::jsonb)) loop
  src := v->>'source';
  val := nullif(btrim(coalesce(p_ctx->>src,'')),'');
  if src is null or val is null then missing := array_append(missing, coalesce(src,'(unmapped)')); val := ''; end if;
  vals := array_append(vals, val);
 end loop;
end $$;

-- Parent numbers for a student, following the school's recipient rule. primary_contact holds Father/Mother/Guardian.
create or replace function private.sms_student_recipients(p_details jsonb, p_rule text)
returns table(phone text, parent_name text, relation text) language plpgsql immutable set search_path='' as $$
declare primary_rel text := lower(coalesce(p_details->>'primary_contact',''));
begin
 return query
 with c(rel, ph, nm, ord) as (values
  ('father', private.sms_normalize_phone(coalesce(nullif(p_details->>'father_phone',''), p_details->>'father_mobile')), p_details->>'father_name', 1),
  ('mother', private.sms_normalize_phone(coalesce(nullif(p_details->>'mother_phone',''), p_details->>'mother_mobile')), p_details->>'mother_name', 2),
  ('guardian', private.sms_normalize_phone(coalesce(nullif(p_details->>'guardian_phone',''), p_details->>'guardian_mobile')), p_details->>'guardian_name', 3)),
 pick as (
  select * from c where ph is not null and (
   p_rule = 'all_parents' or c.rel = p_rule
   or (p_rule = 'primary_contact' and c.rel = (
     select c2.rel from c c2 where c2.ph is not null order by (c2.rel = primary_rel) desc, c2.ord limit 1)))
 )
 select distinct on (pick.ph) pick.ph, pick.nm, pick.rel from pick order by pick.ph, pick.ord;
end $$;

create or replace function private.sms_student_ctx(p_school_id text, p_person public.school_people) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object(
  'student_name', coalesce(nullif(p_person.details->>'name',''), p_person.full_name),
  'admission_number', coalesce(nullif(p_person.details->>'admission_number',''), p_person.person_id),
  'standard', coalesce(nullif(p_person.details->>'joining_standard',''), p_person.details->>'standard'),
  'section', p_person.details->>'section',
  'school_name', (select coalesce(nullif(t.school_short_name,''), t.school_name) from public.school_tenants t where t.school_id = p_school_id)))
$$;

-------------------------------------------------------------------------------
-- 4. Enqueue: Event → School → Automation → Recipient → Consent → DLT template → Queue
-- Never raises to the caller: SMS problems must not block admission, attendance or fees.
-------------------------------------------------------------------------------
create or replace function private.sms_enqueue(
 p_school_id text, p_event_key text, p_idempotency_key text, p_phone text, p_recipient_name text, p_ctx jsonb,
 p_source_type text default null, p_source_id text default null, p_template_id uuid default null, p_triggered_by uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 c public.sms_connections; a public.sms_automations; t public.sms_templates; h public.sms_sender_headers; acc public.sms_provider_accounts;
 v_phone text; v_vals text[]; v_missing text[]; v_text text; v_reason text; v_id uuid; v_used integer; v_status text := 'queued';
begin
 select * into c from public.sms_connections where school_id = p_school_id;
 if c.school_id is null or c.status <> 'connected' then return null; end if;
 if p_template_id is null then
  select * into a from public.sms_automations where school_id = p_school_id and event_key = p_event_key;
  if a.id is null or not a.enabled or a.template_id is null then return null; end if;
  p_template_id := a.template_id;
 end if;
 select * into t from public.sms_templates where school_id = p_school_id and id = p_template_id;
 select * into acc from public.sms_provider_accounts where school_id = p_school_id and id = c.provider_account_id;
 select * into h from public.sms_sender_headers where school_id = p_school_id and id = coalesce(t.sender_header_id, c.sender_header_id);

 v_phone := private.sms_normalize_phone(p_phone);
 select vals, missing into v_vals, v_missing from private.sms_values(t.variables, coalesce(p_ctx,'{}'::jsonb));

 if t.id is null or t.approval_status <> 'approved' then v_reason := 'Template is not approved on DLT';
 elsif acc.id is null or acc.provider <> t.provider then v_reason := 'Template provider does not match the school SMS account';
 elsif h.id is null or h.status <> 'active' then v_reason := 'Sender header is not active';
 elsif v_phone is null then v_reason := 'Invalid Indian mobile number';
 elsif exists (select 1 from public.sms_consent_records r where r.school_id = p_school_id and r.phone = v_phone and r.scope = 'all' and r.status = 'opted_out') then
  v_reason := 'Recipient has opted out of SMS';
 elsif t.dlt_content_type in ('promotional','service_explicit') and not exists (
   select 1 from public.sms_consent_records r where r.school_id = p_school_id and r.phone = v_phone and r.scope = 'promotional' and r.status = 'opted_in') then
  v_reason := 'Explicit consent is required for this template type';
 elsif t.dlt_content_type = 'promotional' and h.header_type <> 'promotional' then v_reason := 'Promotional template needs a promotional header';
 elsif coalesce(array_length(v_missing,1),0) > 0 then v_reason := 'Missing variable value: '||array_to_string(v_missing, ', ');
 elsif private.sms_var_count(t.body) <> coalesce(array_length(v_vals,1),0) then v_reason := 'Template variable mapping is incomplete';
 end if;

 if v_reason is null and c.monthly_limit is not null then
  select coalesce(sum(u.queued),0) into v_used from public.sms_usage u where u.school_id = p_school_id and u.month = private.sms_month(now());
  if v_used >= c.monthly_limit then v_reason := 'Monthly SMS limit reached'; end if;
 end if;

 if v_reason is null then v_text := private.sms_render(t.body, v_vals); else v_status := 'cancelled'; end if;

 insert into public.sms_message_logs(school_id, idempotency_key, provider, provider_account_id, event_key, category, template_id, template_name,
  dlt_template_id, sender_header, recipient_phone, recipient_name, student_person_id, student_name, admission_number, standard_name, section_name,
  variable_values, rendered_text, segments, status, failure_reason, is_permanent_failure, is_simulated, source_type, source_id, triggered_by, failed_at)
 values (p_school_id, left(p_idempotency_key,300), coalesce(acc.provider, 'unknown'), acc.id, p_event_key, private.sms_event_category(p_event_key),
  t.id, t.template_name, t.dlt_template_id, h.header, coalesce(v_phone, left(coalesce(p_phone,''),20)), left(p_recipient_name,120),
  p_ctx->>'student_person_id', p_ctx->>'student_name', p_ctx->>'admission_number', p_ctx->>'standard', p_ctx->>'section',
  to_jsonb(coalesce(v_vals, array[]::text[])), v_text, private.sms_segments(v_text), v_status, v_reason, v_reason is not null,
  coalesce(acc.is_simulated,false), p_source_type, left(p_source_id,200), p_triggered_by, case when v_reason is not null then now() end)
 on conflict (school_id, idempotency_key) do nothing
 returning id into v_id;

 if v_id is not null and v_reason is null then
  insert into public.sms_message_queue(school_id, message_id) values (p_school_id, v_id);
 end if;
 if a.id is not null then
  update public.sms_automations set last_run_at = now(),
   last_run_status = case when v_id is null then 'duplicate_skipped' when v_reason is null then 'queued' else 'blocked' end,
   last_run_detail = coalesce(v_reason, case when v_id is null then 'Already sent for this event' else 'Message queued' end)
  where id = a.id;
 end if;
 return v_id;
exception when others then
 raise warning 'sms_enqueue failed for school %, event %: %', p_school_id, p_event_key, sqlerrm;
 begin
  update public.sms_automations set last_run_at = now(), last_run_status = 'error', last_run_detail = left(sqlerrm,300)
  where school_id = p_school_id and event_key = p_event_key;
 exception when others then null; end;
 return null;
end $$;
revoke all on function private.sms_enqueue(text,text,text,text,text,jsonb,text,text,uuid,uuid) from public, anon, authenticated;

-- Fan out one event to the parents of one student.
create or replace function private.sms_automation_on(p_school_id text, p_event_key text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.sms_automations a join public.sms_connections c on c.school_id = a.school_id
  where a.school_id = p_school_id and a.event_key = p_event_key and a.enabled and a.template_id is not null and c.status = 'connected')
$$;

create or replace function private.sms_enqueue_student(p_school_id text, p_event_key text, p_key_prefix text,
 p_person public.school_people, p_extra jsonb, p_source_type text, p_source_id text, p_triggered_by uuid default null)
returns integer language plpgsql security definer set search_path='' as $$
declare a public.sms_automations; r record; n integer := 0; ctx jsonb;
begin
 select * into a from public.sms_automations where school_id = p_school_id and event_key = p_event_key;
 if a.id is null or not a.enabled then return 0; end if;
 if not exists (select 1 from public.sms_connections c where c.school_id = p_school_id and c.status = 'connected') then return 0; end if;
 ctx := private.sms_student_ctx(p_school_id, p_person) || coalesce(p_extra,'{}'::jsonb) || jsonb_build_object('student_person_id', p_person.person_id);
 for r in select * from private.sms_student_recipients(p_person.details, a.recipient_rule) loop
  if private.sms_enqueue(p_school_id, p_event_key, p_key_prefix||':'||p_person.person_id||':'||r.phone, r.phone, r.parent_name,
     ctx || jsonb_strip_nulls(jsonb_build_object('parent_name', r.parent_name)), p_source_type, p_source_id, null, p_triggered_by) is not null then
   n := n + 1;
  end if;
 end loop;
 if n = 0 and not exists (select 1 from private.sms_student_recipients(p_person.details, a.recipient_rule)) then
  update public.sms_automations set last_run_at = now(), last_run_status = 'blocked',
   last_run_detail = 'No valid parent mobile number for '||coalesce(p_person.full_name, p_person.person_id) where id = a.id;
 end if;
 return n;
exception when others then
 raise warning 'sms_enqueue_student failed: %', sqlerrm; return 0;
end $$;
revoke all on function private.sms_enqueue_student(text,text,text,public.school_people,jsonb,text,text,uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 5. Usage counters (per school, per IST month)
-------------------------------------------------------------------------------
create or replace function private.sms_track_usage() returns trigger language plpgsql security definer set search_path='' as $$
declare m date := private.sms_month(new.queued_at); sim boolean := new.is_simulated;
begin
 if tg_op = 'INSERT' then
  insert into public.sms_usage(school_id, month, queued, cancelled, simulated)
  values (new.school_id, m, case when new.status <> 'cancelled' and not sim then 1 else 0 end,
   case when new.status = 'cancelled' and not sim then 1 else 0 end, case when sim then 1 else 0 end)
  on conflict (school_id, month) do update set queued = public.sms_usage.queued + excluded.queued,
   cancelled = public.sms_usage.cancelled + excluded.cancelled, simulated = public.sms_usage.simulated + excluded.simulated, updated_at = now();
  return new;
 end if;
 if sim or new.status is not distinct from old.status and new.credits is not distinct from old.credits then return new; end if;
 insert into public.sms_usage(school_id, month) values (new.school_id, m) on conflict do nothing;
 update public.sms_usage u set
  submitted = u.submitted + case when new.status = 'submitted' and old.status in ('queued','processing') then 1 else 0 end,
  delivered = u.delivered + case when new.status = 'delivered' and old.status <> 'delivered' then 1 else 0 end,
  failed = u.failed + case when new.status = 'failed' and old.status <> 'failed' then 1 else 0 end,
  cancelled = u.cancelled + case when new.status = 'cancelled' and old.status <> 'cancelled' then 1 else 0 end,
  credits = u.credits
   + case when new.status = 'submitted' and old.status in ('queued','processing') then new.segments else 0 end
   + case when new.credits is not null and new.credits is distinct from old.credits then new.credits - coalesce(old.credits, new.segments) else 0 end,
  updated_at = now()
 where u.school_id = new.school_id and u.month = m;
 return new;
end $$;
drop trigger if exists sms_message_logs_usage on public.sms_message_logs;
create trigger sms_message_logs_usage after insert or update of status, credits on public.sms_message_logs
for each row execute function private.sms_track_usage();

-------------------------------------------------------------------------------
-- 6. Setup state machine
-------------------------------------------------------------------------------
create or replace function private.sms_refresh_status(p_school_id text) returns text language plpgsql security definer set search_path='' as $$
declare c public.sms_connections; v text; d text;
begin
 select * into c from public.sms_connections where school_id = p_school_id for update;
 if c.school_id is null or c.status in ('connected','connection_error','connection_expired','disconnected','connecting') then return c.status; end if;
 if c.provider_account_id is null then v := 'not_connected'; d := 'Connect an SMS provider account.';
 elsif not exists (select 1 from public.sms_dlt_entities e where e.school_id = p_school_id)
   or c.sender_header_id is null then v := 'setup_required'; d := 'Add the DLT Principal Entity and the registered sender header.';
 elsif not exists (select 1 from public.sms_sender_headers h where h.school_id = p_school_id and h.id = c.sender_header_id and h.status = 'active')
   or not exists (select 1 from public.sms_templates t where t.school_id = p_school_id and t.approval_status = 'approved') then
  v := 'dlt_verification_required'; d := 'Sync at least one DLT-approved template that uses the active sender header.';
 elsif coalesce(c.last_test_status,'') not in ('submitted','sent','delivered') then
  v := 'dlt_verification_required'; d := 'Send a successful test SMS, then activate.';
 else v := 'dlt_verification_required'; d := 'Ready to activate.'; end if;
 update public.sms_connections set status = v, status_detail = d, updated_at = now() where school_id = p_school_id;
 return v;
end $$;
revoke all on function private.sms_refresh_status(text) from public, anon, authenticated;

create or replace function private.sms_require_admin(p_school_id text) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if p_school_id is null or not private.is_school_admin(p_school_id) then
  raise exception 'Only the school Admin can manage SMS settings' using errcode = '42501';
 end if;
end $$;

-------------------------------------------------------------------------------
-- 7. Admin RPCs (school_id is only accepted after proving auth.uid() is that school's Admin)
-------------------------------------------------------------------------------
create or replace function public.sms_assert_admin(p_school_id text) returns boolean language plpgsql stable security definer set search_path='' as $$
begin perform private.sms_require_admin(p_school_id); return true; end $$;

create or replace function public.sms_save_dlt_entity(p_school_id text, p_entity jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.sms_require_admin(p_school_id);
 insert into public.sms_dlt_entities(school_id, principal_entity_name, principal_entity_id, telemarketer_name, telemarketer_id, consent_template_id, consent_notes, updated_by, updated_at)
 values (p_school_id, btrim(p_entity->>'principal_entity_name'), btrim(p_entity->>'principal_entity_id'), nullif(btrim(p_entity->>'telemarketer_name'),''),
  nullif(btrim(p_entity->>'telemarketer_id'),''), nullif(btrim(p_entity->>'consent_template_id'),''), nullif(btrim(p_entity->>'consent_notes'),''), auth.uid(), now())
 on conflict (school_id) do update set principal_entity_name = excluded.principal_entity_name, principal_entity_id = excluded.principal_entity_id,
  telemarketer_name = excluded.telemarketer_name, telemarketer_id = excluded.telemarketer_id, consent_template_id = excluded.consent_template_id,
  consent_notes = excluded.consent_notes, updated_by = excluded.updated_by, updated_at = now();
 insert into public.sms_connections(school_id) values (p_school_id) on conflict do nothing;
 perform private.sms_refresh_status(p_school_id);
 perform private.write_audit(p_school_id, 'sms.dlt_entity_saved', 'SMS', 'sms_dlt_entity', p_school_id,
  jsonb_build_object('principal_entity_id', p_entity->>'principal_entity_id'));
end $$;

-- Header is saved as pending; it becomes active only when a DLT-approved provider template confirms it.
create or replace function public.sms_save_sender_header(p_school_id text, p_header text, p_header_type text, p_dlt_header_id text, p_make_default boolean default true)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_header text := upper(btrim(coalesce(p_header,'')));
begin
 perform private.sms_require_admin(p_school_id);
 if v_header !~ '^[A-Z0-9]{6}$' then raise exception 'Sender header must be exactly 6 letters or digits, as registered on DLT'; end if;
 if p_header_type in ('transactional','service_implicit','service_explicit') and v_header !~ '^[A-Z]{6}$' then
  raise exception 'Transactional and service headers must be 6 letters'; end if;
 if exists (select 1 from public.sms_sender_headers h where h.header = v_header and h.school_id <> p_school_id and h.status = 'active' and not h.is_simulated) then
  raise exception 'This sender header is already active for another school. Each school must use its own DLT-registered header.'; end if;
 insert into public.sms_sender_headers(school_id, header, header_type, dlt_header_id)
 values (p_school_id, v_header, p_header_type, nullif(btrim(p_dlt_header_id),''))
 on conflict (school_id, header) do update set header_type = excluded.header_type, dlt_header_id = excluded.dlt_header_id, updated_at = now()
 returning id into v_id;
 insert into public.sms_connections(school_id) values (p_school_id) on conflict do nothing;
 if p_make_default then update public.sms_connections set sender_header_id = v_id, updated_at = now() where school_id = p_school_id; end if;
 perform private.sms_refresh_status(p_school_id);
 perform private.write_audit(p_school_id, 'sms.header_saved', 'SMS', 'sms_sender_header', v_id::text, jsonb_build_object('header', v_header, 'type', p_header_type));
 return v_id;
end $$;

-- Admin maps each {#var#} slot to Acadamix data and sets category/content type. Body/DLT ids come from provider sync only.
create or replace function public.sms_save_template_mapping(p_school_id text, p_template_id uuid, p_category text, p_content_type text,
 p_language text, p_variables jsonb) returns void language plpgsql security definer set search_path='' as $$
declare t public.sms_templates; v jsonb;
begin
 perform private.sms_require_admin(p_school_id);
 select * into t from public.sms_templates where school_id = p_school_id and id = p_template_id for update;
 if t.id is null then raise exception 'Template not found'; end if;
 if jsonb_typeof(p_variables) <> 'array' or jsonb_array_length(p_variables) <> private.sms_var_count(t.body) then
  raise exception 'Map every {#var#} in the registered template (% needed)', private.sms_var_count(t.body); end if;
 for v in select value from jsonb_array_elements(p_variables) loop
  if not private.sms_allowed_source(v->>'source') then raise exception 'Unknown variable source: %', coalesce(v->>'source','(empty)'); end if;
  if coalesce(v->>'provider_var','') !~ '^[A-Za-z0-9_]{1,30}$' then raise exception 'Invalid provider variable name'; end if;
 end loop;
 update public.sms_templates set category = p_category, dlt_content_type = p_content_type, language = lower(coalesce(nullif(p_language,''),'en')),
  variables = p_variables, updated_at = now() where id = t.id;
 update public.sms_automations set enabled = false, last_run_status = 'disabled', last_run_detail = 'Template category changed'
  where school_id = p_school_id and template_id = t.id and split_part(event_key,'.',1) <> p_category;
 perform private.write_audit(p_school_id, 'sms.template_mapped', 'SMS', 'sms_template', t.id::text, jsonb_build_object('category', p_category));
end $$;

create or replace function public.sms_delete_template(p_school_id text, p_template_id uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.sms_require_admin(p_school_id);
 update public.sms_automations set enabled = false where school_id = p_school_id and template_id = p_template_id;
 delete from public.sms_templates where school_id = p_school_id and id = p_template_id;
 perform private.sms_refresh_status(p_school_id);
 perform private.write_audit(p_school_id, 'sms.template_removed', 'SMS', 'sms_template', p_template_id::text, '{}'::jsonb);
end $$;

create or replace function public.sms_save_automation(p_school_id text, p_event_key text, p_enabled boolean, p_template_id uuid,
 p_recipient_rule text, p_schedule jsonb) returns void language plpgsql security definer set search_path='' as $$
declare t public.sms_templates; v_sched jsonb := coalesce(p_schedule,'{}'::jsonb);
begin
 perform private.sms_require_admin(p_school_id);
 if private.sms_event_kind(p_event_key) is null then raise exception 'Unknown automation'; end if;
 if p_template_id is not null then
  select * into t from public.sms_templates where school_id = p_school_id and id = p_template_id;
  if t.id is null then raise exception 'Template not found'; end if;
  if t.category <> split_part(p_event_key,'.',1) then raise exception 'Choose a % template for this automation', split_part(p_event_key,'.',1); end if;
 end if;
 if p_enabled then
  if not exists (select 1 from public.sms_connections c where c.school_id = p_school_id and c.status = 'connected') then
   raise exception 'Activate the SMS connection before enabling automations'; end if;
  if t.id is null or t.approval_status <> 'approved' then raise exception 'Only DLT-approved templates can be used'; end if;
  if private.sms_var_count(t.body) <> jsonb_array_length(t.variables) then raise exception 'Map every template variable first'; end if;
 end if;
 if v_sched ? 'days_before' and ((v_sched->>'days_before') !~ '^[0-9]{1,2}$' or (v_sched->>'days_before')::int > 30) then raise exception 'Days before must be 0-30'; end if;
 if v_sched ? 'repeat_every_days' and ((v_sched->>'repeat_every_days') !~ '^[0-9]{1,2}$' or (v_sched->>'repeat_every_days')::int not between 1 and 30) then raise exception 'Repeat interval must be 1-30 days'; end if;
 if v_sched ? 'send_hour' and ((v_sched->>'send_hour') !~ '^[0-9]{1,2}$' or (v_sched->>'send_hour')::int not between 9 and 20) then raise exception 'Send hour must be between 9 and 20 (TRAI hours)'; end if;
 insert into public.sms_automations(school_id, event_key, enabled, template_id, recipient_rule, schedule, updated_by, updated_at)
 values (p_school_id, p_event_key, p_enabled, p_template_id, p_recipient_rule, v_sched, auth.uid(), now())
 on conflict (school_id, event_key) do update set enabled = excluded.enabled, template_id = excluded.template_id,
  recipient_rule = excluded.recipient_rule, schedule = excluded.schedule, updated_by = excluded.updated_by, updated_at = now();
 perform private.write_audit(p_school_id, case when p_enabled then 'sms.automation_enabled' else 'sms.automation_saved' end, 'SMS', 'sms_automation', p_event_key,
  jsonb_build_object('template_id', p_template_id, 'recipient_rule', p_recipient_rule));
end $$;

create or replace function public.sms_save_settings(p_school_id text, p_cost_per_sms numeric, p_monthly_limit integer, p_low_balance numeric, p_sender_header_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.sms_require_admin(p_school_id);
 if p_sender_header_id is not null and not exists (select 1 from public.sms_sender_headers h where h.school_id = p_school_id and h.id = p_sender_header_id) then
  raise exception 'Sender header not found'; end if;
 insert into public.sms_connections(school_id) values (p_school_id) on conflict do nothing;
 update public.sms_connections set cost_per_sms = p_cost_per_sms, monthly_limit = p_monthly_limit, low_balance_threshold = p_low_balance,
  sender_header_id = coalesce(p_sender_header_id, sender_header_id), updated_at = now() where school_id = p_school_id;
 perform private.sms_refresh_status(p_school_id);
 perform private.write_audit(p_school_id, 'sms.settings_saved', 'SMS', 'sms_connection', p_school_id,
  jsonb_build_object('cost_per_sms', p_cost_per_sms, 'monthly_limit', p_monthly_limit, 'low_balance', p_low_balance));
end $$;

create or replace function public.sms_set_consent(p_school_id text, p_phone text, p_scope text, p_status text, p_notes text default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_phone text := private.sms_normalize_phone(p_phone);
begin
 perform private.sms_require_admin(p_school_id);
 if v_phone is null then raise exception 'Enter a valid Indian mobile number'; end if;
 insert into public.sms_consent_records(school_id, phone, scope, status, source, notes, recorded_by, recorded_at)
 values (p_school_id, v_phone, p_scope, p_status, 'admin', nullif(btrim(p_notes),''), auth.uid(), now())
 on conflict (school_id, phone, scope) do update set status = excluded.status, notes = excluded.notes, source = 'admin', recorded_by = excluded.recorded_by, recorded_at = now();
 if p_status = 'opted_out' and p_scope = 'all' then
  update public.sms_message_logs l set status = 'cancelled', failure_reason = 'Recipient opted out of SMS', is_permanent_failure = true, failed_at = now(), updated_at = now()
  where l.school_id = p_school_id and l.recipient_phone = v_phone and l.status = 'queued';
  delete from public.sms_message_queue q using public.sms_message_logs l where q.message_id = l.id and l.school_id = p_school_id and l.status = 'cancelled' and l.recipient_phone = v_phone;
 end if;
 perform private.write_audit(p_school_id, 'sms.consent_'||p_status, 'SMS', 'sms_consent', right(v_phone,4), jsonb_build_object('scope', p_scope));
end $$;

-- Live preview for the admin (no sending): renders an approved/pending template with values.
create or replace function public.sms_preview(p_school_id text, p_template_id uuid, p_ctx jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t public.sms_templates; v_vals text[]; v_missing text[]; v_text text;
begin
 perform private.sms_require_admin(p_school_id);
 select * into t from public.sms_templates where school_id = p_school_id and id = p_template_id;
 if t.id is null then raise exception 'Template not found'; end if;
 select vals, missing into v_vals, v_missing from private.sms_values(t.variables, coalesce(p_ctx,'{}'::jsonb));
 if private.sms_var_count(t.body) <> coalesce(array_length(v_vals,1),0) then
  return jsonb_build_object('text', null, 'missing', to_jsonb(array['Variable mapping incomplete']), 'segments', 0);
 end if;
 v_text := private.sms_render(t.body, v_vals);
 return jsonb_build_object('text', v_text, 'missing', to_jsonb(v_missing), 'segments', private.sms_segments(v_text), 'approved', t.approval_status = 'approved');
end $$;

create or replace function public.sms_activate(p_school_id text) returns text language plpgsql security definer set search_path='' as $$
declare c public.sms_connections; v_status text;
begin
 perform private.sms_require_admin(p_school_id);
 v_status := private.sms_refresh_status(p_school_id);
 select * into c from public.sms_connections where school_id = p_school_id;
 if c.status = 'connected' then return 'connected'; end if;
 if c.status_detail is distinct from 'Ready to activate.' then raise exception '%', coalesce(c.status_detail, 'SMS setup is incomplete'); end if;
 if not exists (select 1 from public.sms_provider_accounts a where a.school_id = p_school_id and a.id = c.provider_account_id and a.verified_at is not null) then
  raise exception 'Provider credentials are not verified'; end if;
 update public.sms_connections set status = 'connected', status_detail = case when is_simulated then 'Simulated connection (development only)' else 'Active' end,
  activated_at = now(), activated_by = auth.uid(), updated_at = now() where school_id = p_school_id;
 perform private.write_audit(p_school_id, 'sms.activated', 'SMS', 'sms_connection', p_school_id, '{}'::jsonb);
 return 'connected';
end $$;

create or replace function public.sms_pause(p_school_id text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.sms_require_admin(p_school_id);
 update public.sms_connections set status = 'dlt_verification_required', status_detail = 'Ready to activate.', updated_at = now()
 where school_id = p_school_id and status = 'connected';
 perform private.write_audit(p_school_id, 'sms.paused', 'SMS', 'sms_connection', p_school_id, '{}'::jsonb);
end $$;

-- Manual "Send now" for announcement-style automations. Audience is resolved from this school's own students only.
create or replace function public.sms_send_broadcast(p_school_id text, p_event_key text, p_standard text, p_section text, p_values jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare p public.school_people; n integer := 0; v_batch text := gen_random_uuid()::text; v_extra jsonb := '{}'::jsonb; k text;
begin
 perform private.sms_require_admin(p_school_id);
 if private.sms_event_kind(p_event_key) is distinct from 'manual' then raise exception 'This automation cannot be sent manually'; end if;
 if not exists (select 1 from public.sms_automations a where a.school_id = p_school_id and a.event_key = p_event_key and a.enabled) then
  raise exception 'Enable this automation first'; end if;
 if exists (select 1 from public.sms_message_logs l where l.school_id = p_school_id and l.source_type = 'broadcast' and l.queued_at > now() - interval '1 minute') then
  raise exception 'Please wait a minute between manual SMS broadcasts'; end if;
 for k in select key from jsonb_each_text(coalesce(p_values,'{}'::jsonb)) loop
  if k in ('notice_title','holiday_date','event_name','event_date','custom_text','exam_name','exam_date','bus_route','due_date') then
   v_extra := v_extra || jsonb_build_object(k, left(p_values->>k, 30)); end if;
 end loop;
 for p in select * from public.school_people sp where sp.school_id = p_school_id and sp.record_type = 'Student'
   and (nullif(p_standard,'') is null or coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = p_standard)
   and (nullif(p_section,'') is null or sp.details->>'section' = p_section) loop
  n := n + private.sms_enqueue_student(p_school_id, p_event_key, 'broadcast:'||v_batch, p, v_extra, 'broadcast', v_batch, auth.uid());
 end loop;
 perform private.write_audit(p_school_id, 'sms.broadcast_sent', 'SMS', 'sms_automation', p_event_key,
  jsonb_build_object('standard', p_standard, 'section', p_section, 'queued', n));
 return n;
end $$;

create or replace function public.sms_get_overview(p_school_id text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c public.sms_connections; r jsonb;
begin
 perform private.sms_require_admin(p_school_id);
 select * into c from public.sms_connections where school_id = p_school_id;
 select jsonb_build_object(
  'status', coalesce(c.status,'not_connected'), 'status_detail', c.status_detail, 'is_simulated', coalesce(c.is_simulated,false),
  'provider', (select a.provider from public.sms_provider_accounts a where a.id = c.provider_account_id),
  'credential_hint', (select a.credential_hint from public.sms_provider_accounts a where a.id = c.provider_account_id),
  'credentials_verified_at', (select a.verified_at from public.sms_provider_accounts a where a.id = c.provider_account_id),
  'sender_header', (select h.header from public.sms_sender_headers h where h.id = c.sender_header_id),
  'sender_header_status', (select h.status from public.sms_sender_headers h where h.id = c.sender_header_id),
  'principal_entity_id', (select e.principal_entity_id from public.sms_dlt_entities e where e.school_id = p_school_id),
  'principal_entity_name', (select e.principal_entity_name from public.sms_dlt_entities e where e.school_id = p_school_id),
  'templates_total', (select count(*) from public.sms_templates t where t.school_id = p_school_id),
  'templates_approved', (select count(*) from public.sms_templates t where t.school_id = p_school_id and t.approval_status = 'approved'),
  'automations_enabled', (select count(*) from public.sms_automations a where a.school_id = p_school_id and a.enabled),
  'balance', c.balance, 'balance_checked_at', c.balance_checked_at, 'low_balance_threshold', c.low_balance_threshold,
  'last_verified_at', c.last_verified_at, 'activated_at', c.activated_at, 'last_test_at', c.last_test_at, 'last_test_status', c.last_test_status,
  'webhook_token_hint', c.webhook_token_hint, 'cost_per_sms', c.cost_per_sms, 'monthly_limit', c.monthly_limit,
  'month', (select to_jsonb(u) - 'school_id' from public.sms_usage u where u.school_id = p_school_id and u.month = private.sms_month(now())),
  'totals', (select jsonb_build_object('submitted', coalesce(sum(u.submitted),0), 'delivered', coalesce(sum(u.delivered),0),
     'failed', coalesce(sum(u.failed),0), 'credits', coalesce(sum(u.credits),0)) from public.sms_usage u where u.school_id = p_school_id),
  'pending', (select count(*) from public.sms_message_logs l where l.school_id = p_school_id and l.status in ('queued','processing','submitted','sent'))
 ) into r;
 return r;
end $$;

do $$
declare f text;
begin
 foreach f in array array['sms_assert_admin(text)','sms_save_dlt_entity(text,jsonb)','sms_save_sender_header(text,text,text,text,boolean)',
  'sms_save_template_mapping(text,uuid,text,text,text,jsonb)','sms_delete_template(text,uuid)','sms_save_automation(text,text,boolean,uuid,text,jsonb)',
  'sms_save_settings(text,numeric,integer,numeric,uuid)','sms_set_consent(text,text,text,text,text)','sms_preview(text,uuid,jsonb)',
  'sms_activate(text)','sms_pause(text)','sms_send_broadcast(text,text,text,text,jsonb)','sms_get_overview(text)'] loop
  execute format('revoke all on function public.%s from public, anon', f);
  execute format('grant execute on function public.%s to authenticated', f);
 end loop;
end $$;

-------------------------------------------------------------------------------
-- 8. Service-role RPCs for the sms-* Edge Functions (never callable from the browser)
-------------------------------------------------------------------------------
create or replace function public.sms_internal_store_credential(p_school_id text, p_provider text, p_secret text, p_hint text, p_simulated boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare acc public.sms_provider_accounts; v_secret uuid; v_name text := 'sms_cred_'||p_school_id||'_'||p_provider;
begin
 select * into acc from public.sms_provider_accounts where school_id = p_school_id and provider = p_provider for update;
 if acc.credential_secret_id is not null and exists (select 1 from vault.secrets s where s.id = acc.credential_secret_id) then
  perform vault.update_secret(acc.credential_secret_id, p_secret, v_name, 'RADX SMS provider credential');
  v_secret := acc.credential_secret_id;
 else
  delete from vault.secrets where name = v_name;
  v_secret := vault.create_secret(p_secret, v_name, 'RADX SMS provider credential');
 end if;
 insert into public.sms_provider_accounts(school_id, provider, credential_secret_id, credential_hint, is_simulated, verified_at, last_error, updated_at)
 values (p_school_id, p_provider, v_secret, p_hint, p_simulated, now(), null, now())
 on conflict (school_id, provider) do update set credential_secret_id = excluded.credential_secret_id, credential_hint = excluded.credential_hint,
  is_simulated = excluded.is_simulated, verified_at = now(), last_error = null, updated_at = now()
 returning * into acc;
 insert into public.sms_connections(school_id) values (p_school_id) on conflict do nothing;
 update public.sms_connections set provider_account_id = acc.id, is_simulated = p_simulated, last_verified_at = now(), disconnected_at = null,
  status = 'setup_required', status_detail = null, activated_at = null, last_test_status = null, updated_at = now() where school_id = p_school_id;
 perform private.sms_refresh_status(p_school_id);
 insert into public.school_audit_logs(school_id, actor_user_id, action, module, entity_type, entity_id, details, result)
 values (p_school_id, null, 'sms.credentials_connected', 'SMS', 'sms_provider_account', acc.id::text, jsonb_build_object('provider', p_provider, 'simulated', p_simulated), 'success');
 return acc.id;
end $$;

create or replace function public.sms_internal_get_credential(p_school_id text)
returns table(provider_account_id uuid, provider text, secret text, is_simulated boolean)
language sql stable security definer set search_path='' as $$
 select a.id, a.provider, s.decrypted_secret, a.is_simulated
 from public.sms_connections c join public.sms_provider_accounts a on a.id = c.provider_account_id and a.school_id = c.school_id
 left join vault.decrypted_secrets s on s.id = a.credential_secret_id
 where c.school_id = p_school_id;
$$;

create or replace function public.sms_internal_set_connection(p_school_id text, p_status text, p_detail text, p_balance numeric default null, p_verified boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
 update public.sms_connections set
  status = coalesce(p_status, status), status_detail = coalesce(p_detail, status_detail),
  balance = coalesce(p_balance, balance), balance_checked_at = case when p_balance is not null then now() else balance_checked_at end,
  last_verified_at = case when p_verified then now() else last_verified_at end, updated_at = now()
 where school_id = p_school_id;
 if p_status in ('connection_expired','connection_error') then
  update public.sms_provider_accounts a set last_error = p_detail, updated_at = now()
  from public.sms_connections c where c.school_id = p_school_id and a.id = c.provider_account_id;
 end if;
 if p_status is null or p_status = 'setup_required' then perform private.sms_refresh_status(p_school_id); end if;
end $$;

create or replace function public.sms_internal_set_webhook_token(p_school_id text, p_token_hash text, p_hint text) returns void
language sql security definer set search_path='' as $$
 update public.sms_connections set webhook_token_hash = p_token_hash, webhook_token_hint = p_hint, updated_at = now() where school_id = p_school_id;
$$;

create or replace function public.sms_internal_school_for_webhook(p_token_hash text) returns text
language sql stable security definer set search_path='' as $$
 select c.school_id from public.sms_connections c where c.webhook_token_hash = p_token_hash and c.status <> 'disconnected' limit 1;
$$;

-- Upsert one template fetched from the provider. Approval only comes from the provider's DLT status.
create or replace function public.sms_internal_upsert_template(p_school_id text, p_provider text, p_provider_template_id text, p_data jsonb, p_simulated boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_header_id uuid; v_sender text := upper(nullif(btrim(p_data->>'sender'),'')); v_body text := coalesce(p_data->>'body','');
 v_approved boolean := coalesce((p_data->>'approved')::boolean, false); v_old public.sms_templates;
begin
 select * into v_old from public.sms_templates where school_id = p_school_id and provider = p_provider and provider_template_id = p_provider_template_id;
 if v_sender is not null then
  select h.id into v_header_id from public.sms_sender_headers h where h.school_id = p_school_id and h.header = v_sender;
  if v_header_id is not null and v_approved then
   update public.sms_sender_headers set status = 'active', is_simulated = p_simulated, updated_at = now() where id = v_header_id and status <> 'active'
    and not exists (select 1 from public.sms_sender_headers o where o.header = v_sender and o.school_id <> p_school_id and o.status = 'active' and not o.is_simulated);
  end if;
 end if;
 insert into public.sms_templates(school_id, provider, provider_template_id, dlt_template_id, template_name, category, body, variables, sender_header_id,
  approval_status, provider_status, provider_sender, is_simulated, last_synced_at, sync_error, updated_at)
 values (p_school_id, p_provider, p_provider_template_id, nullif(p_data->>'dlt_template_id',''), left(coalesce(nullif(p_data->>'name',''), p_provider_template_id),120),
  coalesce(p_data->>'category','general'), v_body,
  coalesce((select jsonb_agg(jsonb_build_object('provider_var', pv, 'source', null)) from jsonb_array_elements_text(coalesce(p_data->'provider_vars','[]'::jsonb)) pv), '[]'::jsonb),
  v_header_id, case when v_approved then 'approved' when p_data->>'status' = 'rejected' then 'rejected' else 'pending' end,
  left(p_data->>'status',60), v_sender, p_simulated, now(), nullif(p_data->>'error',''), now())
 on conflict (school_id, provider, provider_template_id) do update set
  dlt_template_id = excluded.dlt_template_id, template_name = excluded.template_name, sender_header_id = excluded.sender_header_id,
  approval_status = excluded.approval_status, provider_status = excluded.provider_status, provider_sender = excluded.provider_sender,
  is_simulated = excluded.is_simulated, last_synced_at = now(), sync_error = excluded.sync_error, updated_at = now(),
  -- body change on the provider invalidates the admin's variable mapping
  body = excluded.body,
  variables = case when public.sms_templates.body = excluded.body then public.sms_templates.variables else excluded.variables end
 returning id into v_id;
 if v_old.id is not null and v_old.body is distinct from v_body then
  update public.sms_automations set enabled = false, last_run_status = 'disabled', last_run_detail = 'Template text changed on DLT; re-map variables'
  where school_id = p_school_id and template_id = v_id;
 end if;
 if not v_approved then
  update public.sms_automations set enabled = false, last_run_status = 'disabled', last_run_detail = 'Template is no longer DLT-approved'
  where school_id = p_school_id and template_id = v_id and enabled;
 end if;
 perform private.sms_refresh_status(p_school_id);
 return v_id;
end $$;

create or replace function public.sms_internal_mark_template_error(p_school_id text, p_template_id uuid, p_error text) returns void
language sql security definer set search_path='' as $$
 update public.sms_templates set sync_error = left(p_error,500), last_synced_at = now() where school_id = p_school_id and id = p_template_id;
$$;

-- Test SMS: validated like a real message, logged as event system.test, rate limited to 5 per 10 minutes per school.
create or replace function public.sms_internal_prepare_test(p_school_id text, p_template_id uuid, p_phone text, p_ctx jsonb, p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.sms_templates; c public.sms_connections; h public.sms_sender_headers; acc public.sms_provider_accounts;
 v_phone text := private.sms_normalize_phone(p_phone); v_vals text[]; v_missing text[]; v_text text; v_id uuid;
begin
 if (select count(*) from public.sms_message_logs l where l.school_id = p_school_id and l.event_key = 'system.test' and l.queued_at > now() - interval '10 minutes') >= 5 then
  raise exception 'Test limit reached: 5 test SMS per 10 minutes'; end if;
 select * into c from public.sms_connections where school_id = p_school_id;
 select * into acc from public.sms_provider_accounts where school_id = p_school_id and id = c.provider_account_id;
 select * into t from public.sms_templates where school_id = p_school_id and id = p_template_id;
 select * into h from public.sms_sender_headers where school_id = p_school_id and id = coalesce(t.sender_header_id, c.sender_header_id);
 if acc.id is null or acc.verified_at is null then raise exception 'Connect and verify provider credentials first'; end if;
 if t.id is null then raise exception 'Template not found'; end if;
 if t.approval_status <> 'approved' then raise exception 'Only DLT-approved templates can be sent'; end if;
 if h.id is null or h.status <> 'active' then raise exception 'The template sender header is not active'; end if;
 if v_phone is null then raise exception 'Enter a valid Indian mobile number'; end if;
 if exists (select 1 from public.sms_consent_records r where r.school_id = p_school_id and r.phone = v_phone and r.scope = 'all' and r.status = 'opted_out') then
  raise exception 'This number has opted out of SMS'; end if;
 select vals, missing into v_vals, v_missing from private.sms_values(t.variables, coalesce(p_ctx,'{}'::jsonb));
 if private.sms_var_count(t.body) <> coalesce(array_length(v_vals,1),0) then raise exception 'Map every template variable first'; end if;
 if coalesce(array_length(v_missing,1),0) > 0 then raise exception 'Fill every variable: %', array_to_string(v_missing, ', '); end if;
 v_text := private.sms_render(t.body, v_vals);
 insert into public.sms_message_logs(school_id, idempotency_key, provider, provider_account_id, event_key, category, template_id, template_name, dlt_template_id,
  sender_header, recipient_phone, variable_values, rendered_text, segments, status, is_simulated, source_type, triggered_by)
 values (p_school_id, 'test:'||gen_random_uuid(), acc.provider, acc.id, 'system.test', 'test', t.id, t.template_name, t.dlt_template_id, h.header,
  v_phone, to_jsonb(v_vals), v_text, private.sms_segments(v_text), 'processing', acc.is_simulated, 'test', p_actor)
 returning id into v_id;
 return jsonb_build_object('message_id', v_id, 'text', v_text, 'phone', v_phone, 'sender', h.header, 'provider_template_id', t.provider_template_id,
  'dlt_template_id', t.dlt_template_id, 'variables', t.variables, 'values', to_jsonb(v_vals));
end $$;

create or replace function public.sms_internal_record_test(p_school_id text, p_ok boolean, p_detail jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.sms_connections set last_test_at = now(), last_test_status = case when p_ok then 'submitted' else 'failed' end, last_test_detail = p_detail, updated_at = now()
 where school_id = p_school_id;
 perform private.sms_refresh_status(p_school_id);
 insert into public.school_audit_logs(school_id, actor_user_id, action, module, entity_type, entity_id, details, result)
 values (p_school_id, nullif(p_detail->>'actor','')::uuid, 'sms.test_sent', 'SMS', 'sms_connection', p_school_id, p_detail - 'actor', case when p_ok then 'success' else 'failure' end);
end $$;

-- Claim due jobs. At most 30 per school per run (rate limit); stale locks (>5 min) are reclaimed.
create or replace function public.sms_internal_claim(p_batch integer, p_worker text)
returns table(queue_id uuid, message_id uuid, school_id text, attempts integer, max_attempts integer, provider text, recipient_phone text,
 rendered_text text, variable_values jsonb, variables jsonb, provider_template_id text, dlt_template_id text, sender_header text, connection_status text, is_simulated boolean)
language plpgsql security definer set search_path='' as $$
begin
 return query
 with due as (
  select q.id, row_number() over (partition by q.school_id order by q.next_attempt_at) rn
  from public.sms_message_queue q
  where q.next_attempt_at <= now() and (q.locked_at is null or q.locked_at < now() - interval '5 minutes')
  order by q.next_attempt_at limit 1000
 ), picked as (
  select q.id from public.sms_message_queue q join due on due.id = q.id where due.rn <= 30
  order by q.next_attempt_at for update of q skip locked limit greatest(1, least(p_batch, 200))
 ), upd as (
  update public.sms_message_queue q set locked_at = now(), locked_by = left(p_worker,80), attempts = q.attempts + 1
  from picked where q.id = picked.id returning q.*
 )
 select upd.id, l.id, l.school_id, upd.attempts, upd.max_attempts, l.provider, l.recipient_phone, l.rendered_text, l.variable_values,
  t.variables, t.provider_template_id, l.dlt_template_id, l.sender_header, c.status, l.is_simulated
 from upd join public.sms_message_logs l on l.id = upd.message_id
 left join public.sms_templates t on t.id = l.template_id and t.school_id = l.school_id
 left join public.sms_connections c on c.school_id = l.school_id;
 update public.sms_message_logs l set status = 'processing', updated_at = now()
 from public.sms_message_queue q where q.message_id = l.id and q.locked_by = left(p_worker,80) and l.status = 'queued';
end $$;

-- p_outcome: submitted | retry | failed | hold (connection not usable; does not consume an attempt).
create or replace function public.sms_internal_finish(p_queue_id uuid, p_outcome text, p_provider_message_id text, p_error text, p_code text, p_response jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare q public.sms_message_queue;
begin
 select * into q from public.sms_message_queue where id = p_queue_id for update;
 if q.id is null then return; end if;
 if p_outcome = 'submitted' then
  update public.sms_message_logs set status = 'submitted', provider_message_id = p_provider_message_id, provider_response = p_response,
   submitted_at = now(), failure_reason = null, updated_at = now() where id = q.message_id;
  delete from public.sms_message_queue where id = q.id;
 elsif p_outcome = 'hold' then
  if q.held_since is not null and q.held_since < now() - interval '48 hours' then
   update public.sms_message_logs set status = 'cancelled', failure_reason = 'SMS connection unavailable for 48 hours: '||coalesce(p_error,''),
    is_permanent_failure = true, failed_at = now(), updated_at = now() where id = q.message_id;
   delete from public.sms_message_queue where id = q.id;
  else
   update public.sms_message_queue set attempts = greatest(0, attempts - 1), locked_at = null, locked_by = null,
    held_since = coalesce(held_since, now()), next_attempt_at = now() + interval '15 minutes', last_error = left(p_error,500) where id = q.id;
   update public.sms_message_logs set status = 'queued', failure_reason = 'Waiting: '||left(p_error,200), updated_at = now() where id = q.message_id;
  end if;
 elsif p_outcome = 'retry' and q.attempts < q.max_attempts then
  update public.sms_message_queue set locked_at = null, locked_by = null, held_since = null, last_error = left(p_error,500),
   next_attempt_at = now() + make_interval(secs => least(3600, 60 * power(2, q.attempts)::int)) where id = q.id;
  update public.sms_message_logs set status = 'queued', failure_reason = 'Retrying: '||left(p_error,200), failure_code = p_code, provider_response = p_response, updated_at = now()
  where id = q.message_id;
 else
  update public.sms_message_logs set status = 'failed', failure_reason = left(coalesce(p_error,'Provider rejected the message'),500), failure_code = p_code,
   is_permanent_failure = p_outcome = 'failed', provider_response = p_response, failed_at = now(), updated_at = now() where id = q.message_id;
  delete from public.sms_message_queue where id = q.id;
 end if;
end $$;

create or replace function public.sms_internal_finish_test(p_message_id uuid, p_ok boolean, p_provider_message_id text, p_error text, p_code text, p_response jsonb)
returns void language sql security definer set search_path='' as $$
 update public.sms_message_logs set status = case when p_ok then 'submitted' else 'failed' end, provider_message_id = p_provider_message_id,
  submitted_at = case when p_ok then now() end, failed_at = case when p_ok then null else now() end, failure_reason = left(p_error,500),
  failure_code = p_code, is_permanent_failure = not p_ok, provider_response = p_response, updated_at = now()
 where id = p_message_id and status = 'processing';
$$;

-- Delivery report from the provider webhook. School is resolved by the caller from the webhook token, never from the payload;
-- a report is only applied to a message of that same school. Status never moves backwards.
create or replace function public.sms_internal_apply_report(p_school_id text, p_provider text, p_event_hash text, p_payload jsonb,
 p_provider_message_id text, p_phone text, p_status_code text, p_mapped text, p_reason text, p_credits numeric, p_reported_at timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare v_msg public.sms_message_logs; v_new text; v_rank_old int; v_rank_new int;
begin
 insert into public.sms_webhook_events(school_id, provider, event_hash, payload) values (p_school_id, p_provider, p_event_hash, p_payload)
 on conflict (school_id, provider, event_hash) do nothing;
 if not found then return 'duplicate'; end if;
 select * into v_msg from public.sms_message_logs where school_id = p_school_id and provider = p_provider and provider_message_id = p_provider_message_id
  and (p_phone is null or private.sms_normalize_phone(p_phone) is null or recipient_phone = private.sms_normalize_phone(p_phone)) for update;
 insert into public.sms_delivery_reports(school_id, message_id, provider, provider_message_id, recipient_phone, status_code, mapped_status, failure_reason, credits, reported_at, raw)
 values (p_school_id, v_msg.id, p_provider, p_provider_message_id, private.sms_normalize_phone(p_phone), coalesce(p_status_code,'?'), p_mapped, left(p_reason,500), p_credits, p_reported_at, p_payload)
 on conflict (school_id, provider, provider_message_id, status_code) do nothing;
 if v_msg.id is null then
  update public.sms_webhook_events set result = 'unmatched', processed_at = now() where school_id = p_school_id and provider = p_provider and event_hash = p_event_hash;
  return 'unmatched';
 end if;
 v_rank_old := case v_msg.status when 'queued' then 0 when 'processing' then 1 when 'submitted' then 2 when 'sent' then 3 else 9 end;
 v_rank_new := case p_mapped when 'sent' then 3 when 'delivered' then 9 when 'failed' then 9 else -1 end;
 v_new := case when v_rank_new > v_rank_old then p_mapped else v_msg.status end;
 update public.sms_message_logs set status = v_new,
  sent_at = case when v_new in ('sent','delivered') then coalesce(sent_at, p_reported_at, now()) else sent_at end,
  delivered_at = case when v_new = 'delivered' then coalesce(p_reported_at, now()) else delivered_at end,
  failed_at = case when v_new = 'failed' then coalesce(p_reported_at, now()) else failed_at end,
  failure_reason = case when v_new = 'failed' then coalesce(left(p_reason,500), 'Operator reported failure (code '||p_status_code||')') else failure_reason end,
  failure_code = case when v_new = 'failed' then p_status_code else failure_code end,
  is_permanent_failure = case when v_new = 'failed' then true else is_permanent_failure end,
  credits = coalesce(p_credits, credits), updated_at = now()
 where id = v_msg.id;
 update public.sms_webhook_events set result = 'applied:'||v_new, processed_at = now() where school_id = p_school_id and provider = p_provider and event_hash = p_event_hash;
 return v_new;
end $$;

create or replace function public.sms_internal_disconnect(p_school_id text, p_actor uuid) returns void language plpgsql security definer set search_path='' as $$
declare acc public.sms_provider_accounts;
begin
 for acc in select * from public.sms_provider_accounts where school_id = p_school_id loop
  if acc.credential_secret_id is not null then delete from vault.secrets where id = acc.credential_secret_id; end if;
 end loop;
 update public.sms_provider_accounts set credential_secret_id = null, credential_hint = null, verified_at = null, updated_at = now() where school_id = p_school_id;
 update public.sms_connections set status = 'disconnected', status_detail = 'Disconnected by the school Admin. Credentials were deleted.',
  webhook_token_hash = null, webhook_token_hint = null, disconnected_at = now(), activated_at = null, last_test_status = null, updated_at = now()
 where school_id = p_school_id;
 update public.sms_automations set enabled = false, last_run_status = 'disabled', last_run_detail = 'SMS disconnected' where school_id = p_school_id and enabled;
 update public.sms_message_logs l set status = 'cancelled', failure_reason = 'SMS disconnected before sending', is_permanent_failure = true, failed_at = now(), updated_at = now()
 from public.sms_message_queue q where q.message_id = l.id and q.school_id = p_school_id;
 delete from public.sms_message_queue where school_id = p_school_id;
 insert into public.school_audit_logs(school_id, actor_user_id, action, module, entity_type, entity_id, details, result)
 values (p_school_id, p_actor, 'sms.disconnected', 'SMS', 'sms_connection', p_school_id, '{}'::jsonb, 'success');
end $$;

create or replace function public.sms_internal_check_worker_secret(p_secret text) returns boolean language sql stable security definer set search_path='' as $$
 select exists (select 1 from vault.decrypted_secrets s where s.name = 'sms_worker_secret' and s.decrypted_secret = p_secret and length(coalesce(p_secret,'')) >= 32);
$$;

create or replace function public.sms_internal_low_balance_schools() returns table(school_id text) language sql stable security definer set search_path='' as $$
 select c.school_id from public.sms_connections c where c.status = 'connected' and not c.is_simulated
  and (c.balance_checked_at is null or c.balance_checked_at < now() - interval '6 hours');
$$;

do $$
declare f text;
begin
 foreach f in array array['sms_internal_store_credential(text,text,text,text,boolean)','sms_internal_get_credential(text)',
  'sms_internal_set_connection(text,text,text,numeric,boolean)','sms_internal_set_webhook_token(text,text,text)','sms_internal_school_for_webhook(text)',
  'sms_internal_upsert_template(text,text,text,jsonb,boolean)','sms_internal_mark_template_error(text,uuid,text)',
  'sms_internal_prepare_test(text,uuid,text,jsonb,uuid)','sms_internal_record_test(text,boolean,jsonb)','sms_internal_claim(integer,text)',
  'sms_internal_finish(uuid,text,text,text,text,jsonb)','sms_internal_finish_test(uuid,boolean,text,text,text,jsonb)',
  'sms_internal_apply_report(text,text,text,jsonb,text,text,text,text,text,numeric,timestamptz)','sms_internal_disconnect(text,uuid)',
  'sms_internal_check_worker_secret(text)','sms_internal_low_balance_schools()'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
end $$;

-------------------------------------------------------------------------------
-- 9. Acadamix module integration (AFTER triggers; failures are swallowed inside sms_enqueue*)
-------------------------------------------------------------------------------
-- Admission: new student record → admission confirmed + admission number generated.
create or replace function private.sms_on_student_admitted() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.record_type <> 'Student' then return new; end if;
 perform private.sms_enqueue_student(new.school_id, 'admission.confirmed', 'admission.confirmed', new, '{}'::jsonb, 'school_people', new.id::text);
 perform private.sms_enqueue_student(new.school_id, 'admission.number_generated', 'admission.number', new, '{}'::jsonb, 'school_people', new.id::text);
 return new;
exception when others then raise warning 'sms admission hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_student_admitted on public.school_people;
create trigger sms_student_admitted after insert on public.school_people for each row execute function private.sms_on_student_admitted();

-- Attendance: ABSENT mark → absence alert (one per student, date and session).
create or replace function private.sms_on_attendance_mark() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.school_attendance_sessions; p public.school_people;
begin
 if new.attendance_status <> 'ABSENT' then return new; end if;
 if tg_op = 'UPDATE' and old.attendance_status = 'ABSENT' then return new; end if;
 select * into s from public.school_attendance_sessions where id = new.session_id;
 select * into p from public.school_people where school_id = new.school_id and person_id = new.student_person_id and record_type = 'Student';
 if p.id is null or s.id is null then return new; end if;
 perform private.sms_enqueue_student(new.school_id, 'attendance.absent', 'attendance.absent:'||s.attendance_date||':'||coalesce(s.session_code,''), p,
  jsonb_build_object('attendance_date', to_char(s.attendance_date, 'DD-Mon-YYYY')), 'school_attendance_marks', new.id::text);
 return new;
exception when others then raise warning 'sms attendance hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_attendance_absent on public.school_attendance_marks;
create trigger sms_attendance_absent after insert or update of attendance_status on public.school_attendance_marks
for each row execute function private.sms_on_attendance_mark();

-- Finance: payment recorded → payment confirmation + receipt.
create or replace function private.sms_on_fee_payment() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.school_people; f public.school_fee_structures; ctx jsonb;
begin
 select * into p from public.school_people where school_id = new.school_id and person_id = new.student_person_id and record_type = 'Student';
 if p.id is null then return new; end if;
 select * into f from public.school_fee_structures where id = new.fee_structure_id;
 ctx := jsonb_strip_nulls(jsonb_build_object('paid_amount', 'Rs.'||trim(to_char(new.paid_amount,'FM99999990.00')), 'fee_amount', 'Rs.'||trim(to_char(new.paid_amount,'FM99999990.00')),
  'receipt_number', new.receipt_number, 'payment_date', to_char(new.paid_on,'DD-Mon-YYYY'), 'fee_name', f.fee_name));
 perform private.sms_enqueue_student(new.school_id, 'finance.payment_confirmation', 'fee.paid:'||new.id, p, ctx, 'school_fee_payments', new.id::text);
 perform private.sms_enqueue_student(new.school_id, 'finance.fee_receipt', 'fee.receipt:'||new.id, p, ctx, 'school_fee_payments', new.id::text);
 return new;
exception when others then raise warning 'sms fee hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_fee_payment on public.school_fee_payments;
create trigger sms_fee_payment after insert on public.school_fee_payments for each row execute function private.sms_on_fee_payment();

-- Academic: exam schedule published → timetable notice (one per exam per student, however many subject rows).
create or replace function private.sms_on_exam_published() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.school_people; v_first date;
begin
 if not new.is_published or (tg_op = 'UPDATE' and old.is_published) then return new; end if;
 if not private.sms_automation_on(new.school_id, 'academic.exam_timetable') then return new; end if;
 select min(e.exam_date) into v_first from public.school_exam_schedules e where e.school_id = new.school_id and e.exam_name = new.exam_name
  and e.academic_year is not distinct from new.academic_year and e.standard_name = new.standard_name and e.is_published;
 for p in select * from public.school_people sp where sp.school_id = new.school_id and sp.record_type = 'Student'
   and coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = new.standard_name
   and (new.section_name is null or new.section_name = '' or sp.details->>'section' = new.section_name) loop
  perform private.sms_enqueue_student(new.school_id, 'academic.exam_timetable', 'exam.timetable:'||coalesce(new.academic_year,'')||':'||new.exam_name, p,
   jsonb_build_object('exam_name', new.exam_name, 'exam_date', to_char(coalesce(v_first, new.exam_date),'DD-Mon-YYYY')), 'school_exam_schedules', new.id::text);
 end loop;
 return new;
exception when others then raise warning 'sms exam hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_exam_published on public.school_exam_schedules;
create trigger sms_exam_published after insert or update of is_published on public.school_exam_schedules
for each row execute function private.sms_on_exam_published();

-- Transport: route name/start/end changed → students with an active allotment on that route.
create or replace function private.sms_on_route_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.school_people;
begin
 if (new.route_name, new.start_point, new.end_point, new.is_active) is not distinct from (old.route_name, old.start_point, old.end_point, old.is_active) then return new; end if;
 if not private.sms_automation_on(new.school_id, 'transport.route_update') then return new; end if;
 for p in select sp.* from public.school_transport_allotments ta join public.school_people sp on sp.school_id = ta.school_id and sp.person_id = ta.student_person_id
   where ta.school_id = new.school_id and ta.route_id = new.id and ta.status = 'active' loop
  perform private.sms_enqueue_student(new.school_id, 'transport.route_update', 'route.update:'||new.id||':'||extract(epoch from new.updated_at)::bigint, p,
   jsonb_build_object('bus_route', new.route_name), 'school_transport_routes', new.id::text);
 end loop;
 return new;
exception when others then raise warning 'sms route hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_route_changed on public.school_transport_routes;
create trigger sms_route_changed after update on public.school_transport_routes for each row execute function private.sms_on_route_changed();

-- Announcements: SMS rows of a published circular go through the school's own SMS connector, not a shared sender.
create or replace function private.sms_on_announcement_delivery() returns trigger language plpgsql security definer set search_path='' as $$
declare a public.school_announcements; p public.school_people; v_id uuid; ctx jsonb; v_note text; v_rule text;
begin
 if new.channel <> 'sms' then return new; end if;
 select * into a from public.school_announcements where id = new.announcement_id;
 select * into p from public.school_people where school_id = new.school_id and person_id = new.student_person_id and record_type = 'Student';
 select au.recipient_rule into v_rule from public.sms_automations au where au.school_id = new.school_id and au.event_key = 'general.circular';
 -- The announcement fan-out lists every parent number; SMS follows the school's recipient rule (default: primary contact only).
 if p.id is not null and not exists (select 1 from private.sms_student_recipients(p.details, coalesce(v_rule,'primary_contact')) r
    where r.phone = private.sms_normalize_phone(new.recipient_phone)) then
  update public.school_announcement_deliveries set status = 'skipped', last_error = 'Not the selected SMS parent contact' where id = new.id;
  return new;
 end if;
 ctx := coalesce(case when p.id is not null then private.sms_student_ctx(new.school_id, p) end, '{}'::jsonb)
  || jsonb_strip_nulls(jsonb_build_object('notice_title', left(a.title,30), 'student_person_id', new.student_person_id));
 v_id := private.sms_enqueue(new.school_id, 'general.circular', 'circular:'||new.announcement_id||':'||coalesce(private.sms_normalize_phone(new.recipient_phone), new.recipient_phone),
  new.recipient_phone, new.recipient_name, ctx, 'school_announcements', new.announcement_id::text);
 v_note := case when v_id is not null then 'Sent through the school SMS connector (see SMS history)'
  when exists (select 1 from public.sms_connections c where c.school_id = new.school_id and c.status = 'connected') then 'School Circulars SMS automation is off'
  else 'School SMS connector is not active' end;
 update public.school_announcement_deliveries set status = case when v_id is not null then 'sent' else 'skipped' end,
  sent_at = case when v_id is not null then now() end, provider_message_id = v_id::text, last_error = v_note where id = new.id;
 return new;
exception when others then raise warning 'sms announcement hook: %', sqlerrm; return new;
end $$;
drop trigger if exists sms_announcement_delivery on public.school_announcement_deliveries;
create trigger sms_announcement_delivery after insert on public.school_announcement_deliveries for each row execute function private.sms_on_announcement_delivery();

-- The shared Twilio SMS sender is retired: pending SMS rows created before this migration are skipped, not sent.
update public.school_announcement_deliveries set status = 'skipped', last_error = 'Shared SMS sender retired; connect the school SMS connector'
where channel = 'sms' and status in ('pending','failed');

-------------------------------------------------------------------------------
-- 10. Scheduled automations (fee due/overdue, exam reminders) — run every 15 minutes, send at the school's chosen IST hour.
-------------------------------------------------------------------------------
create or replace function public.sms_run_scheduled_automations() returns integer language plpgsql security definer set search_path='' as $$
declare a public.sms_automations; p public.school_people; f record; e record; n integer := 0; today date := private.sms_today();
 hour int := extract(hour from now() at time zone 'Asia/Kolkata'); days int; every int; tick text;
begin
 for a in select au.* from public.sms_automations au join public.sms_connections c on c.school_id = au.school_id and c.status = 'connected'
   where au.enabled and au.event_key in ('finance.fee_due','finance.fee_overdue','academic.exam_reminder')
   and hour = coalesce((au.schedule->>'send_hour')::int, 10) loop
  days := coalesce((a.schedule->>'days_before')::int, case when a.event_key = 'academic.exam_reminder' then 1 else 3 end);
  if a.event_key = 'finance.fee_due' then
   for f in select * from public.school_fee_structures fs where fs.school_id = a.school_id and fs.is_active and fs.due_date = today + days loop
    for p in select sp.* from public.school_people sp where sp.school_id = a.school_id and sp.record_type = 'Student'
      and coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = f.standard_name
      and not exists (select 1 from public.school_fee_payments fp where fp.school_id = a.school_id and fp.fee_structure_id = f.id and fp.student_person_id = sp.person_id) loop
     n := n + private.sms_enqueue_student(a.school_id, a.event_key, 'fee.due:'||f.id||':'||today, p,
      jsonb_build_object('fee_name', f.fee_name, 'fee_amount', 'Rs.'||trim(to_char(f.amount,'FM99999990.00')), 'due_date', to_char(f.due_date,'DD-Mon-YYYY')), 'school_fee_structures', f.id::text);
    end loop;
   end loop;
  elsif a.event_key = 'finance.fee_overdue' then
   every := coalesce((a.schedule->>'repeat_every_days')::int, 7);
   for f in select * from public.school_fee_structures fs where fs.school_id = a.school_id and fs.is_active and fs.due_date < today
     and (today - fs.due_date) % every = 0 and today - fs.due_date <= 120 loop
    for p in select sp.* from public.school_people sp where sp.school_id = a.school_id and sp.record_type = 'Student'
      and coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = f.standard_name
      and coalesce((select sum(fp.paid_amount) from public.school_fee_payments fp where fp.school_id = a.school_id and fp.fee_structure_id = f.id and fp.student_person_id = sp.person_id),0) < f.amount loop
     n := n + private.sms_enqueue_student(a.school_id, a.event_key, 'fee.overdue:'||f.id||':'||today, p,
      jsonb_build_object('fee_name', f.fee_name, 'fee_amount', 'Rs.'||trim(to_char(f.amount,'FM99999990.00')), 'due_date', to_char(f.due_date,'DD-Mon-YYYY')), 'school_fee_structures', f.id::text);
    end loop;
   end loop;
  else
   for e in select es.exam_name, es.academic_year, es.standard_name, es.section_name, es.exam_date, min(es.subject_name) subject_name
     from public.school_exam_schedules es where es.school_id = a.school_id and es.is_published and es.exam_date = today + days
     group by 1,2,3,4,5 loop
    for p in select sp.* from public.school_people sp where sp.school_id = a.school_id and sp.record_type = 'Student'
      and coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = e.standard_name
      and (e.section_name is null or e.section_name = '' or sp.details->>'section' = e.section_name) loop
     n := n + private.sms_enqueue_student(a.school_id, a.event_key, 'exam.reminder:'||e.exam_name||':'||e.exam_date, p,
      jsonb_build_object('exam_name', e.exam_name, 'exam_date', to_char(e.exam_date,'DD-Mon-YYYY')), 'school_exam_schedules', e.exam_name);
    end loop;
   end loop;
  end if;
 end loop;
 return n;
end $$;
revoke all on function public.sms_run_scheduled_automations() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 11. Background jobs: worker secret in Vault, cron for queue worker + scheduled automations.
-------------------------------------------------------------------------------
do $$
begin
 if not exists (select 1 from vault.secrets where name = 'sms_worker_secret') then
  perform vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'sms_worker_secret', 'Shared secret for pg_cron → sms-queue-worker');
 end if;
 if not exists (select 1 from cron.job where jobname = 'radx-sms-queue-worker') then
  perform cron.schedule('radx-sms-queue-worker', '* * * * *', $job$
   select net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/sms-queue-worker',
    headers := jsonb_build_object('Content-Type','application/json','x-sms-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'sms_worker_secret')),
    body := '{"source":"cron"}'::jsonb, timeout_milliseconds := 25000)
   where exists (select 1 from public.sms_message_queue where next_attempt_at <= now())
     or (extract(minute from now())::int % 30 = 0 and exists (select 1 from public.sms_connections c where c.status = 'connected'));
  $job$);
 end if;
 if not exists (select 1 from cron.job where jobname = 'radx-sms-scheduled-automations') then
  perform cron.schedule('radx-sms-scheduled-automations', '*/15 * * * *', 'select public.sms_run_scheduled_automations();');
 end if;
end $$;

-- Internal helpers are never callable by API roles (triggers and definer RPCs run them as owner).
do $$
declare f record;
begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname like 'sms\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
end $$;
