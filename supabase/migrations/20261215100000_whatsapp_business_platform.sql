-- WhatsApp Business Platform (Meta Cloud API) — one independent WhatsApp Business account per school.
--
-- Design rules
--  * Every tenant row carries school_id (FK to school_tenants) and composite FKs keep child rows in the same school.
--  * RLS on every table. Only the school Admin (private.is_school_admin) can READ its own rows; no table is
--    writable by browser roles. Writes go through admin RPCs below (which re-check the Admin server-side) or the
--    service-role Edge Functions whatsapp-onboarding / whatsapp-webhook / whatsapp-delivery-worker.
--  * whatsapp_credentials is never readable by anon/authenticated (no policy, no grant). Tokens are AES-GCM
--    encrypted inside the Edge Function with WHATSAPP_TOKEN_ENCRYPTION_KEY before they reach the database.
--  * A webhook never chooses its school: the school is resolved from the active phone_number_id / waba_id mapping,
--    which is globally unique (one active owner per WhatsApp number / account).
--  * Automation triggers only enqueue. They swallow their own errors so attendance, admission and fee writes can
--    never fail because of WhatsApp.
-- Additive only. Existing data is not modified except: whatsapp rows of school_announcement_deliveries are routed to
-- the school's own WhatsApp queue instead of the shared Twilio sender.

create extension if not exists pgcrypto;

------------------------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------------------------
create table if not exists public.whatsapp_business_accounts (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  waba_id text not null check (waba_id ~ '^[0-9]{5,25}$'),
  business_id text check (business_id is null or business_id ~ '^[0-9]{5,25}$'),
  name text,
  currency text,
  timezone_id text,
  message_template_namespace text,
  status text not null default 'active' check (status in ('active','removed')),
  subscribed_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id)
);
-- One active owner per WhatsApp Business Account across ALL schools.
create unique index if not exists whatsapp_waba_active_owner_uidx on public.whatsapp_business_accounts(waba_id) where status='active';
create index if not exists whatsapp_waba_school_idx on public.whatsapp_business_accounts(school_id);

create table if not exists public.whatsapp_phone_numbers (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  business_account_id uuid not null,
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{5,25}$'),
  display_phone_number text,
  verified_name text,
  code_verification_status text,
  name_status text,
  quality_rating text,
  messaging_limit_tier text,
  platform_type text,
  status text not null default 'active' check (status in ('active','removed')),
  registered_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (business_account_id, school_id) references public.whatsapp_business_accounts(id, school_id) on delete cascade
);
-- Unique phone-number mapping: a Meta phone_number_id belongs to exactly one school while active.
create unique index if not exists whatsapp_phone_active_owner_uidx on public.whatsapp_phone_numbers(phone_number_id) where status='active';
create index if not exists whatsapp_phone_school_idx on public.whatsapp_phone_numbers(school_id);
create index if not exists whatsapp_phone_waba_idx on public.whatsapp_phone_numbers(business_account_id, school_id);

create table if not exists public.whatsapp_connections (
  id uuid primary key default gen_random_uuid(),
  school_id text not null unique references public.school_tenants(school_id) on delete cascade,
  status text not null default 'not_connected'
    check (status in ('not_connected','connecting','verification_required','connected','expired','error','disconnected')),
  business_account_id uuid,
  phone_number_id uuid,
  automation_active boolean not null default false,
  consent_mode text not null default 'admission_consent' check (consent_mode in ('admission_consent','explicit_opt_in')),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  -- Estimated Meta charge per delivered template message, by pricing category. Kept separate from Acadamix fees.
  rate_card jsonb not null default '{"marketing":0.8631,"utility":0.115,"authentication":0.115,"service":0}'::jsonb,
  onboarding_nonce_hash text,
  onboarding_started_at timestamptz,
  onboarding_started_by uuid,
  connected_at timestamptz,
  connected_by uuid,
  last_verified_at timestamptz,
  last_verification_result text,
  test_message_sent_at timestamptz,
  test_message_wamid text,
  test_message_status text,
  activated_at timestamptz,
  disconnected_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (business_account_id, school_id) references public.whatsapp_business_accounts(id, school_id) on delete set null (business_account_id),
  foreign key (phone_number_id, school_id) references public.whatsapp_phone_numbers(id, school_id) on delete set null (phone_number_id),
  -- "Connected" can only be stored after the backend verified a phone number.
  constraint whatsapp_connected_requires_verification check (status <> 'connected' or (last_verified_at is not null and phone_number_id is not null and business_account_id is not null)),
  constraint whatsapp_automation_requires_connected check (not automation_active or status = 'connected'),
  constraint whatsapp_rate_card_object check (jsonb_typeof(rate_card) = 'object')
);

create table if not exists public.whatsapp_credentials (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  connection_id uuid not null,
  business_account_id uuid,
  credential_type text not null check (credential_type in ('business_token','registration_pin')),
  ciphertext text not null check (length(ciphertext) between 16 and 8192),
  iv text not null check (length(iv) between 12 and 64),
  key_version integer not null default 1 check (key_version > 0),
  scopes text[] not null default '{}',
  issued_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (connection_id, school_id) references public.whatsapp_connections(id, school_id) on delete cascade,
  foreign key (business_account_id, school_id) references public.whatsapp_business_accounts(id, school_id) on delete set null (business_account_id)
);
create unique index if not exists whatsapp_credentials_live_uidx on public.whatsapp_credentials(school_id, credential_type) where revoked_at is null;

create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  business_account_id uuid not null,
  meta_template_id text,
  name text not null check (name ~ '^[a-z0-9_]{1,250}$'),
  language text not null check (language ~ '^[a-z]{2,3}(_[A-Za-z0-9]{2,8})?$'),
  category text not null check (category in ('MARKETING','UTILITY','AUTHENTICATION')),
  status text not null default 'PENDING' check (status ~ '^[A-Z_]{2,40}$'),
  parameter_format text not null default 'POSITIONAL' check (parameter_format in ('POSITIONAL','NAMED')),
  components jsonb not null default '[]'::jsonb check (jsonb_typeof(components) = 'array'),
  body_text text,
  variables text[] not null default '{}',
  header_variables text[] not null default '{}',
  rejected_reason text,
  quality_score text,
  source text not null default 'meta' check (source in ('meta','acadamix_request')),
  last_synced_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  unique (school_id, business_account_id, name, language),
  foreign key (business_account_id, school_id) references public.whatsapp_business_accounts(id, school_id) on delete cascade
);
create index if not exists whatsapp_templates_waba_idx on public.whatsapp_templates(business_account_id, school_id);

create table if not exists public.whatsapp_automations (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  event_key text not null check (event_key in (
    'admission_received','admission_confirmed',
    'student_absent',
    'fee_due_reminder','fee_pending','payment_confirmation','payment_receipt',
    'exam_schedule','exam_reminder','academic_notice',
    'route_change','transport_announcement','transport_update',
    'school_circular','holiday_announcement','important_notice')),
  enabled boolean not null default false,
  template_id uuid,
  variable_map jsonb not null default '{}'::jsonb check (jsonb_typeof(variable_map) = 'object'),
  recipient_rule text not null default 'primary' check (recipient_rule in ('primary','all_parents')),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  last_triggered_at timestamptz,
  last_status text,
  last_error text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  unique (school_id, event_key),
  foreign key (template_id, school_id) references public.whatsapp_templates(id, school_id) on delete set null (template_id),
  constraint whatsapp_automation_enabled_needs_template check (not enabled or template_id is not null)
);
create index if not exists whatsapp_automations_template_idx on public.whatsapp_automations(template_id, school_id);

create table if not exists public.whatsapp_message_queue (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  automation_id uuid,
  event_key text not null,
  idempotency_key text not null check (length(idempotency_key) between 3 and 300),
  recipient_phone text not null check (recipient_phone ~ '^\+[1-9][0-9]{7,14}$'),
  recipient_name text,
  student_person_id text,
  student_name text,
  template_id uuid,
  template_name text not null,
  template_language text not null,
  template_category text,
  parameter_format text not null default 'POSITIONAL',
  body_parameters jsonb not null default '[]'::jsonb check (jsonb_typeof(body_parameters) = 'array'),
  header_parameters jsonb not null default '[]'::jsonb check (jsonb_typeof(header_parameters) = 'array'),
  status text not null default 'queued' check (status in ('queued','processing','sent','failed','cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  wamid text,
  last_error_code text,
  last_error_message text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  -- Duplicate-message prevention: one queue row per business event + recipient per school.
  unique (school_id, idempotency_key),
  foreign key (automation_id, school_id) references public.whatsapp_automations(id, school_id) on delete set null (automation_id),
  foreign key (template_id, school_id) references public.whatsapp_templates(id, school_id) on delete set null (template_id)
);
create index if not exists whatsapp_queue_due_idx on public.whatsapp_message_queue(next_attempt_at) where status = 'queued';
create index if not exists whatsapp_queue_school_status_idx on public.whatsapp_message_queue(school_id, status, created_at desc);
create index if not exists whatsapp_queue_automation_idx on public.whatsapp_message_queue(automation_id, school_id);
create index if not exists whatsapp_queue_template_idx on public.whatsapp_message_queue(template_id, school_id);

create table if not exists public.whatsapp_message_logs (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  queue_id uuid unique,
  wamid text unique,
  event_key text,
  module text,
  recipient_phone text not null,
  recipient_name text,
  student_person_id text,
  student_name text,
  template_name text,
  template_language text,
  template_category text,
  status text not null default 'queued' check (status in ('queued','processing','sent','delivered','read','failed','cancelled')),
  attempts integer not null default 0,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  failure_code text,
  failure_reason text,
  pricing_category text,
  billable boolean,
  estimated_cost numeric(12,4),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (queue_id, school_id) references public.whatsapp_message_queue(id, school_id) on delete set null (queue_id)
);
create index if not exists whatsapp_logs_school_time_idx on public.whatsapp_message_logs(school_id, queued_at desc);
create index if not exists whatsapp_logs_school_status_idx on public.whatsapp_message_logs(school_id, status);
create index if not exists whatsapp_logs_queue_idx on public.whatsapp_message_logs(queue_id, school_id);

create table if not exists public.whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  -- Deterministic key built from Meta identifiers (wamid+status+timestamp, template id+event, ...): Meta retries
  -- the same delivery, so a duplicate insert is rejected and the event is processed only once.
  event_key text not null unique check (length(event_key) between 8 and 200),
  school_id text references public.school_tenants(school_id) on delete cascade,
  field text,
  waba_id text,
  phone_number_id text,
  payload jsonb not null,
  processed_at timestamptz,
  processing_error text,
  received_at timestamptz not null default now()
);
create index if not exists whatsapp_webhook_school_idx on public.whatsapp_webhook_events(school_id, received_at desc);

create table if not exists public.whatsapp_consent_records (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  status text not null check (status in ('opted_in','opted_out')),
  source text not null check (source in ('admission','admin','whatsapp_reply','import')),
  student_person_id text,
  note text check (note is null or length(note) <= 500),
  recorded_by uuid,
  recorded_at timestamptz not null default now(),
  unique (school_id, phone)
);

create table if not exists public.whatsapp_usage (
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  usage_month date not null check (usage_month = date_trunc('month', usage_month)::date),
  pricing_category text not null default 'unknown',
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  read_count integer not null default 0,
  failed_count integer not null default 0,
  billable_count integer not null default 0,
  estimated_cost numeric(14,4) not null default 0,
  currency text not null default 'INR',
  updated_at timestamptz not null default now(),
  primary key (school_id, usage_month, pricing_category)
);

------------------------------------------------------------------------------
-- 2. RLS: Admin of the same school can read. Nobody in the browser can write directly.
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['whatsapp_business_accounts','whatsapp_phone_numbers','whatsapp_connections','whatsapp_credentials',
    'whatsapp_templates','whatsapp_automations','whatsapp_message_queue','whatsapp_message_logs','whatsapp_webhook_events',
    'whatsapp_consent_records','whatsapp_usage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['whatsapp_business_accounts','whatsapp_phone_numbers','whatsapp_connections',
    'whatsapp_templates','whatsapp_automations','whatsapp_message_queue','whatsapp_message_logs','whatsapp_webhook_events',
    'whatsapp_consent_records','whatsapp_usage'] loop
    execute format('drop policy if exists "School admin reads own WhatsApp data" on public.%I', t);
    execute format('create policy "School admin reads own WhatsApp data" on public.%I for select to authenticated using ((select private.is_school_admin(school_id)))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- whatsapp_credentials: RLS on, zero policies, zero browser grants. Service role only.

------------------------------------------------------------------------------
-- 3. Helpers
------------------------------------------------------------------------------
create or replace function private.whatsapp_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end; $$;

do $$
declare t text;
begin
  foreach t in array array['whatsapp_business_accounts','whatsapp_phone_numbers','whatsapp_connections','whatsapp_templates',
    'whatsapp_automations','whatsapp_message_queue','whatsapp_message_logs'] loop
    execute format('drop trigger if exists %I on public.%I', t||'_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function private.whatsapp_touch_updated_at()', t||'_touch', t);
  end loop;
end $$;

-- Indian 10-digit numbers get +91. Returns E.164 or null.
create or replace function private.whatsapp_normalize_phone(p_raw text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d is null then null
    when length(d) = 10 and d ~ '^[6-9]' then '+91' || d
    when length(d) = 11 and d ~ '^0[6-9]' then '+91' || substr(d, 2)
    when length(d) between 11 and 15 and d ~ '^[1-9]' and d !~ '^0+$' then '+' || d
    else null end
  from (select nullif(regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g'), '') as d) x;
$$;

create or replace function private.whatsapp_module_for(p_event text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_event like 'admission%' then 'Admission'
    when p_event = 'student_absent' then 'Attendance'
    when p_event in ('fee_due_reminder','fee_pending','payment_confirmation','payment_receipt') then 'Finance'
    when p_event in ('exam_schedule','exam_reminder','academic_notice') then 'Academic'
    when p_event in ('route_change','transport_announcement','transport_update') then 'Transport'
    when p_event = 'connection_test' then 'Test'
    else 'General' end;
$$;

-- Parent recipients for a student. 'primary' = the contact chosen in Student Admission (Father/Mother/Guardian).
create or replace function private.whatsapp_student_recipients(p_school_id text, p_student_person_id text, p_rule text)
returns table(phone text, recipient_name text, student_name text)
language sql stable security definer set search_path = '' as $$
  with s as (
    select coalesce(nullif(p.details->>'name',''), p.full_name) as sname, p.details d
    from public.school_people p
    where p.school_id = p_school_id and p.person_id = p_student_person_id and p.record_type = 'Student'
    limit 1
  ), contacts as (
    select 'Father' rel, private.whatsapp_normalize_phone(coalesce(nullif(d->>'father_phone',''), d->>'father_mobile')) ph, d->>'father_name' nm, sname from s
    union all
    select 'Mother', private.whatsapp_normalize_phone(coalesce(nullif(d->>'mother_phone',''), d->>'mother_mobile')), d->>'mother_name', sname from s
    union all
    select 'Guardian', private.whatsapp_normalize_phone(coalesce(nullif(d->>'guardian_phone',''), d->>'guardian_mobile')), d->>'guardian_name', sname from s
  ), primary_rel as (
    select coalesce(nullif(d->>'primary_contact',''), 'Father') rel from s
  )
  select distinct on (c.ph) c.ph, nullif(btrim(c.nm), ''), c.sname
  from contacts c
  where c.ph is not null
    and (p_rule = 'all_parents'
      or c.rel = (select rel from primary_rel)
      -- fall back to the first available number when the chosen primary contact has none
      or (not exists (select 1 from contacts c2 where c2.ph is not null and c2.rel = (select rel from primary_rel))
          and c.rel = (select c3.rel from contacts c3 where c3.ph is not null order by case c3.rel when 'Father' then 1 when 'Mother' then 2 else 3 end limit 1)))
  order by c.ph;
$$;

create or replace function private.whatsapp_consent_allows(p_school_id text, p_phone text, p_mode text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.whatsapp_consent_records c where c.school_id = p_school_id and c.phone = p_phone and c.status = 'opted_out') then false
    when p_mode = 'explicit_opt_in' then exists (select 1 from public.whatsapp_consent_records c where c.school_id = p_school_id and c.phone = p_phone and c.status = 'opted_in')
    else true end;
$$;

------------------------------------------------------------------------------
-- 4. Enqueue (Automation validation → consent → recipient → queue). Never raises to the caller's transaction.
------------------------------------------------------------------------------
create or replace function private.whatsapp_enqueue(
  p_school_id text, p_event_key text, p_student_person_id text, p_context jsonb, p_idempotency_base text,
  p_phone_override text default null, p_name_override text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_conn public.whatsapp_connections;
  v_auto public.whatsapp_automations;
  v_tpl public.whatsapp_templates;
  v_ctx jsonb;
  v_rcpt record;
  v_params jsonb;
  v_header jsonb;
  v_var text;
  v_key text;
  v_val text;
  v_missing text;
  v_queue_id uuid;
  v_count integer := 0;
  v_idem text;
  v_school_name text;
begin
  select * into v_conn from public.whatsapp_connections where school_id = p_school_id;
  if not found or v_conn.status <> 'connected' or not v_conn.automation_active then return 0; end if;
  select * into v_auto from public.whatsapp_automations where school_id = p_school_id and event_key = p_event_key;
  if not found or not v_auto.enabled or v_auto.template_id is null then return 0; end if;
  select * into v_tpl from public.whatsapp_templates where id = v_auto.template_id and school_id = p_school_id;
  if not found or v_tpl.status <> 'APPROVED' then
    update public.whatsapp_automations set last_status = 'blocked', last_error = 'Selected template is not approved by Meta', last_triggered_at = now() where id = v_auto.id;
    return 0;
  end if;

  select school_name into v_school_name from public.school_tenants where school_id = p_school_id;
  v_ctx := jsonb_build_object('school_name', v_school_name, 'date', to_char((now() at time zone 'Asia/Kolkata')::date, 'DD Mon YYYY')) || coalesce(p_context, '{}'::jsonb);

  for v_rcpt in
    select r.phone, r.recipient_name, r.student_name from private.whatsapp_student_recipients(p_school_id, p_student_person_id, v_auto.recipient_rule) r
    where p_phone_override is null
    union all
    select private.whatsapp_normalize_phone(p_phone_override), p_name_override,
           (select coalesce(nullif(p.details->>'name',''), p.full_name) from public.school_people p where p.school_id = p_school_id and p.person_id = p_student_person_id limit 1)
    where p_phone_override is not null and private.whatsapp_normalize_phone(p_phone_override) is not null
  loop
    v_ctx := v_ctx || jsonb_build_object('student_name', coalesce(v_rcpt.student_name, v_ctx->>'student_name'),
                                         'parent_name', coalesce(v_rcpt.recipient_name, 'Parent'));
    -- Map template variables to Acadamix data (variable_map: template variable → Acadamix field; default same name).
    v_params := '[]'::jsonb; v_missing := null;
    foreach v_var in array v_tpl.variables loop
      v_key := coalesce(nullif(v_auto.variable_map->>v_var, ''), v_var);
      v_val := nullif(btrim(v_ctx->>v_key), '');
      if v_val is null then v_missing := coalesce(v_missing || ', ', '') || '{{' || v_var || '}}'; v_val := ''; end if;
      v_params := v_params || jsonb_build_array(jsonb_build_object('name', v_var, 'text', left(v_val, 1000)));
    end loop;
    v_header := '[]'::jsonb;
    foreach v_var in array v_tpl.header_variables loop
      v_key := coalesce(nullif(v_auto.variable_map->>('header.' || v_var), ''), nullif(v_auto.variable_map->>v_var, ''), v_var);
      v_val := nullif(btrim(v_ctx->>v_key), '');
      if v_val is null then v_missing := coalesce(v_missing || ', ', '') || '{{' || v_var || '}} (header)'; v_val := ''; end if;
      v_header := v_header || jsonb_build_array(jsonb_build_object('name', v_var, 'text', left(v_val, 60)));
    end loop;

    v_idem := left(p_event_key || ':' || p_idempotency_base || ':' || v_rcpt.phone, 300);
    insert into public.whatsapp_message_queue(school_id, automation_id, event_key, idempotency_key, recipient_phone, recipient_name,
      student_person_id, student_name, template_id, template_name, template_language, template_category, parameter_format,
      body_parameters, header_parameters, status, last_error_message)
    values (p_school_id, v_auto.id, p_event_key, v_idem, v_rcpt.phone, v_rcpt.recipient_name, p_student_person_id, v_rcpt.student_name,
      v_tpl.id, v_tpl.name, v_tpl.language, v_tpl.category, v_tpl.parameter_format, v_params, v_header,
      case when not private.whatsapp_consent_allows(p_school_id, v_rcpt.phone, v_conn.consent_mode) then 'cancelled'
           when v_missing is not null then 'cancelled' else 'queued' end,
      case when not private.whatsapp_consent_allows(p_school_id, v_rcpt.phone, v_conn.consent_mode) then 'Recipient has opted out or has not opted in'
           when v_missing is not null then 'Missing Acadamix data for ' || v_missing else null end)
    on conflict (school_id, idempotency_key) do nothing
    returning id into v_queue_id;

    if v_queue_id is not null then
      insert into public.whatsapp_message_logs(school_id, queue_id, event_key, module, recipient_phone, recipient_name, student_person_id,
        student_name, template_name, template_language, template_category, status, failure_reason)
      select q.school_id, q.id, q.event_key, private.whatsapp_module_for(q.event_key), q.recipient_phone, q.recipient_name, q.student_person_id,
        q.student_name, q.template_name, q.template_language, q.template_category, q.status, q.last_error_message
      from public.whatsapp_message_queue q where q.id = v_queue_id;
      v_count := v_count + 1;
      v_queue_id := null;
    end if;
  end loop;

  update public.whatsapp_automations
     set last_triggered_at = now(), last_status = case when v_count > 0 then 'queued' else 'no_new_recipients' end, last_error = null
   where id = v_auto.id;
  return v_count;
end; $$;
revoke all on function private.whatsapp_enqueue(text,text,text,jsonb,text,text,text) from public, anon, authenticated;

-- Wrapper used by triggers: a WhatsApp problem must never break the business write.
create or replace function private.whatsapp_safe_enqueue(
  p_school_id text, p_event_key text, p_student_person_id text, p_context jsonb, p_idempotency_base text,
  p_phone_override text default null, p_name_override text default null)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  return private.whatsapp_enqueue(p_school_id, p_event_key, p_student_person_id, p_context, p_idempotency_base, p_phone_override, p_name_override);
exception when others then
  begin
    update public.whatsapp_automations set last_status = 'error', last_error = left(sqlerrm, 500), last_triggered_at = now()
     where school_id = p_school_id and event_key = p_event_key;
  exception when others then null;
  end;
  return 0;
end; $$;
revoke all on function private.whatsapp_safe_enqueue(text,text,text,jsonb,text,text,text) from public, anon, authenticated;

-- Cheap pre-check so triggers do nothing for schools that have not activated WhatsApp.
create or replace function private.whatsapp_event_enabled(p_school_id text, p_event_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.whatsapp_connections c
    join public.whatsapp_automations a on a.school_id = c.school_id and a.event_key = p_event_key and a.enabled
    where c.school_id = p_school_id and c.status = 'connected' and c.automation_active);
$$;

------------------------------------------------------------------------------
-- 5. Acadamix event triggers
------------------------------------------------------------------------------
-- Admission confirmed (student record created in Admission)
create or replace function private.whatsapp_on_student_admitted()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.record_type = 'Student' and private.whatsapp_event_enabled(new.school_id, 'admission_confirmed') then
    perform private.whatsapp_safe_enqueue(new.school_id, 'admission_confirmed', new.person_id,
      jsonb_build_object('admission_number', new.person_id, 'student_name', coalesce(nullif(new.details->>'name',''), new.full_name),
        'standard', new.details->>'joining_standard', 'section', new.details->>'section', 'academic_year', new.details->>'academic_year'),
      'student:' || new.id::text);
  end if;
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_student_admitted on public.school_people;
create trigger whatsapp_student_admitted after insert on public.school_people
  for each row execute function private.whatsapp_on_student_admitted();

-- Student absent
create or replace function private.whatsapp_on_attendance_mark()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_date date; v_session text;
begin
  if upper(coalesce(new.attendance_status, '')) <> 'ABSENT' then return null; end if;
  if tg_op = 'UPDATE' and upper(coalesce(old.attendance_status, '')) = 'ABSENT' then return null; end if;
  if not private.whatsapp_event_enabled(new.school_id, 'student_absent') then return null; end if;
  select s.attendance_date, s.session_code into v_date, v_session from public.school_attendance_sessions s where s.id = new.session_id;
  perform private.whatsapp_safe_enqueue(new.school_id, 'student_absent', new.student_person_id,
    jsonb_build_object('admission_number', new.student_person_id,
      'attendance_date', to_char(coalesce(v_date, current_date), 'DD Mon YYYY'),
      'date', to_char(coalesce(v_date, current_date), 'DD Mon YYYY'), 'session', v_session),
    'absent:' || coalesce(v_date::text, '') || ':' || coalesce(v_session, '') || ':' || new.student_person_id);
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_attendance_absent on public.school_attendance_marks;
create trigger whatsapp_attendance_absent after insert or update of attendance_status on public.school_attendance_marks
  for each row execute function private.whatsapp_on_attendance_mark();

-- Fee payment → confirmation + receipt
create or replace function private.whatsapp_on_fee_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ctx jsonb; v_fee text;
begin
  if not (private.whatsapp_event_enabled(new.school_id, 'payment_confirmation') or private.whatsapp_event_enabled(new.school_id, 'payment_receipt')) then return null; end if;
  select f.fee_name into v_fee from public.school_fee_structures f where f.id = new.fee_structure_id;
  v_ctx := jsonb_build_object('admission_number', new.student_person_id, 'amount', to_char(new.paid_amount, 'FM99,99,99,990.00'),
    'receipt_number', new.receipt_number, 'payment_date', to_char(new.paid_on, 'DD Mon YYYY'), 'date', to_char(new.paid_on, 'DD Mon YYYY'),
    'payment_method', new.payment_method, 'fee_name', v_fee, 'academic_year', new.academic_year);
  perform private.whatsapp_safe_enqueue(new.school_id, 'payment_confirmation', new.student_person_id, v_ctx, 'payment:' || new.id::text);
  perform private.whatsapp_safe_enqueue(new.school_id, 'payment_receipt', new.student_person_id, v_ctx, 'receipt:' || new.id::text);
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_fee_payment on public.school_fee_payments;
create trigger whatsapp_fee_payment after insert on public.school_fee_payments
  for each row execute function private.whatsapp_on_fee_payment();

-- Exam schedule published → one message per exam per student (not one per subject row)
create or replace function private.whatsapp_on_exam_published()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_student record; v_first date; v_last date;
begin
  if not new.is_published then return null; end if;
  if tg_op = 'UPDATE' and old.is_published then return null; end if;
  if not private.whatsapp_event_enabled(new.school_id, 'exam_schedule') then return null; end if;
  select min(e.exam_date), max(e.exam_date) into v_first, v_last from public.school_exam_schedules e
   where e.school_id = new.school_id and e.academic_year = new.academic_year and e.exam_name = new.exam_name and e.standard_name = new.standard_name and e.is_published;
  for v_student in
    select p.person_id from public.school_people p
    where p.school_id = new.school_id and p.record_type = 'Student' and p.details->>'joining_standard' = new.standard_name
      and (coalesce(new.section_name, '') = '' or coalesce(p.details->>'section', '') = new.section_name)
  loop
    perform private.whatsapp_safe_enqueue(new.school_id, 'exam_schedule', v_student.person_id,
      jsonb_build_object('admission_number', v_student.person_id, 'exam_name', new.exam_name, 'standard', new.standard_name,
        'exam_date', to_char(coalesce(v_first, new.exam_date), 'DD Mon YYYY'),
        'exam_end_date', to_char(coalesce(v_last, new.exam_date), 'DD Mon YYYY'), 'subject_name', new.subject_name),
      'exam:' || new.academic_year || ':' || new.exam_name || ':' || new.standard_name || ':' || v_student.person_id);
  end loop;
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_exam_published on public.school_exam_schedules;
create trigger whatsapp_exam_published after insert or update of is_published on public.school_exam_schedules
  for each row execute function private.whatsapp_on_exam_published();

-- Bus route changed → parents of students with an active allotment on that route
create or replace function private.whatsapp_on_route_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_student record; v_hash text;
begin
  if (old.route_name, old.start_point, old.end_point, old.is_active) is not distinct from (new.route_name, new.start_point, new.end_point, new.is_active) then return null; end if;
  if not private.whatsapp_event_enabled(new.school_id, 'route_change') then return null; end if;
  v_hash := md5(concat_ws('|', new.route_name, new.start_point, new.end_point, new.is_active::text));
  for v_student in
    select distinct a.student_person_id from public.school_transport_allotments a
    where a.school_id = new.school_id and a.route_id = new.id and a.status = 'active'
  loop
    perform private.whatsapp_safe_enqueue(new.school_id, 'route_change', v_student.student_person_id,
      jsonb_build_object('admission_number', v_student.student_person_id, 'route_name', new.route_name, 'bus_route', new.route_name,
        'start_point', new.start_point, 'end_point', new.end_point, 'route_status', case when new.is_active then 'active' else 'suspended' end),
      'route:' || new.id::text || ':' || v_hash || ':' || v_student.student_person_id);
  end loop;
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_route_change on public.school_transport_routes;
create trigger whatsapp_route_change after update on public.school_transport_routes
  for each row execute function private.whatsapp_on_route_change();

-- Transport update: a student's bus / route / pickup stop allotment changed
create or replace function private.whatsapp_on_transport_allotment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_route text; v_bus text; v_stop text;
begin
  if tg_op = 'UPDATE' and (old.route_id, old.bus_id, old.pickup_stop_id, old.status) is not distinct from (new.route_id, new.bus_id, new.pickup_stop_id, new.status) then return null; end if;
  if not private.whatsapp_event_enabled(new.school_id, 'transport_update') then return null; end if;
  select r.route_name into v_route from public.school_transport_routes r where r.id = new.route_id;
  select b.registration_number into v_bus from public.school_transport_buses b where b.id = new.bus_id;
  select st.stop_name into v_stop from public.school_transport_stops st where st.id = new.pickup_stop_id;
  perform private.whatsapp_safe_enqueue(new.school_id, 'transport_update', new.student_person_id,
    jsonb_build_object('admission_number', new.student_person_id, 'route_name', v_route, 'bus_route', v_route, 'bus_number', v_bus,
      'pickup_stop', v_stop, 'transport_status', new.status, 'date', to_char(coalesce(new.start_date, current_date), 'DD Mon YYYY')),
    'allot:' || new.id::text || ':' || md5(concat_ws('|', new.route_id, new.bus_id, new.pickup_stop_id, new.status)));
  return null;
exception when others then return null;
end; $$;
drop trigger if exists whatsapp_transport_allotment on public.school_transport_allotments;
create trigger whatsapp_transport_allotment after insert or update on public.school_transport_allotments
  for each row execute function private.whatsapp_on_transport_allotment();

-- Announcements: the existing fan-out creates channel='whatsapp' rows. Route them to the school's OWN WhatsApp
-- queue (no shared sender). The original row is marked skipped so the Twilio dispatcher never sends it.
create or replace function private.whatsapp_route_announcement_delivery()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ann record; v_event text; v_n integer := 0;
begin
  if new.channel <> 'whatsapp' then return new; end if;
  select a.title, a.body, a.content_type into v_ann from public.school_announcements a where a.id = new.announcement_id;
  -- Announcements carry no category column, so the automation is chosen from the type and title keywords.
  v_event := case when v_ann.content_type = 'circular' then 'school_circular'
                  when v_ann.title ~* 'holiday|vacation|leave declared' then 'holiday_announcement'
                  when v_ann.title ~* '\m(bus|van|transport|route|pick ?up|drop)\M' then 'transport_announcement'
                  when v_ann.title ~* '\m(exam|examination|result|marks|syllabus|academic|test)\M' then 'academic_notice'
                  else 'important_notice' end;
  if private.whatsapp_event_enabled(new.school_id, v_event) then
    v_n := private.whatsapp_safe_enqueue(new.school_id, v_event, new.student_person_id,
      jsonb_build_object('title', v_ann.title, 'announcement_title', v_ann.title, 'body', left(v_ann.body, 900),
        'announcement_body', left(v_ann.body, 900), 'admission_number', new.student_person_id),
      'announcement:' || new.announcement_id::text, new.recipient_phone, new.recipient_name);
  end if;
  new.status := 'skipped';
  new.last_error := case when v_n > 0 then 'Routed to the school''s WhatsApp Business account'
                         when private.whatsapp_event_enabled(new.school_id, v_event) then 'WhatsApp message already queued or recipient not eligible'
                         else 'WhatsApp Business is not connected or this automation is off for the school' end;
  return new;
exception when others then
  new.status := 'skipped'; new.last_error := 'WhatsApp routing error';
  return new;
end; $$;
drop trigger if exists whatsapp_route_announcement on public.school_announcement_deliveries;
create trigger whatsapp_route_announcement before insert on public.school_announcement_deliveries
  for each row when (new.channel = 'whatsapp') execute function private.whatsapp_route_announcement_delivery();

-- Old WhatsApp rows still waiting for the shared Twilio sender are retired (never sent from a shared number).
update public.school_announcement_deliveries set status = 'skipped', last_error = 'Shared WhatsApp sender retired; connect the school''s own WhatsApp Business account'
 where channel = 'whatsapp' and status in ('pending','processing');

------------------------------------------------------------------------------
-- 6. Scheduled automations (fee due, fee pending, exam reminder). Runs daily at 09:00 IST.
------------------------------------------------------------------------------
create or replace function public.whatsapp_run_scheduled_automations()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_school record; v_row record; v_total integer := 0; v_days integer; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for v_school in select c.school_id from public.whatsapp_connections c where c.status = 'connected' and c.automation_active loop
    -- Fee due reminder: N days before due date, unpaid balance > 0
    if private.whatsapp_event_enabled(v_school.school_id, 'fee_due_reminder') then
      select greatest(0, least(30, coalesce((a.settings->>'days_before')::int, 3))) into v_days
        from public.whatsapp_automations a where a.school_id = v_school.school_id and a.event_key = 'fee_due_reminder';
      for v_row in
        select f.id fee_id, f.fee_name, f.due_date, p.person_id, f.amount - coalesce(sum(pay.paid_amount), 0) balance
        from public.school_fee_structures f
        join public.school_people p on p.school_id = f.school_id and p.record_type = 'Student' and p.details->>'joining_standard' = f.standard_name
        left join public.school_fee_payments pay on pay.school_id = f.school_id and pay.fee_structure_id = f.id and pay.student_person_id = p.person_id
        where f.school_id = v_school.school_id and f.is_active and f.due_date = v_today + v_days
        group by f.id, f.fee_name, f.due_date, f.amount, p.person_id
        having f.amount - coalesce(sum(pay.paid_amount), 0) > 0
      loop
        v_total := v_total + private.whatsapp_safe_enqueue(v_school.school_id, 'fee_due_reminder', v_row.person_id,
          jsonb_build_object('admission_number', v_row.person_id, 'fee_name', v_row.fee_name, 'amount', to_char(v_row.balance, 'FM99,99,99,990.00'),
            'due_date', to_char(v_row.due_date, 'DD Mon YYYY')),
          'feedue:' || v_row.fee_id::text || ':' || v_row.person_id);
      end loop;
    end if;
    -- Pending fee: overdue and unpaid, at most once per week per fee per student
    if private.whatsapp_event_enabled(v_school.school_id, 'fee_pending') then
      for v_row in
        select f.id fee_id, f.fee_name, f.due_date, p.person_id, f.amount - coalesce(sum(pay.paid_amount), 0) balance
        from public.school_fee_structures f
        join public.school_people p on p.school_id = f.school_id and p.record_type = 'Student' and p.details->>'joining_standard' = f.standard_name
        left join public.school_fee_payments pay on pay.school_id = f.school_id and pay.fee_structure_id = f.id and pay.student_person_id = p.person_id
        where f.school_id = v_school.school_id and f.is_active and f.due_date < v_today
        group by f.id, f.fee_name, f.due_date, f.amount, p.person_id
        having f.amount - coalesce(sum(pay.paid_amount), 0) > 0
      loop
        v_total := v_total + private.whatsapp_safe_enqueue(v_school.school_id, 'fee_pending', v_row.person_id,
          jsonb_build_object('admission_number', v_row.person_id, 'fee_name', v_row.fee_name, 'amount', to_char(v_row.balance, 'FM99,99,99,990.00'),
            'due_date', to_char(v_row.due_date, 'DD Mon YYYY')),
          'feepending:' || v_row.fee_id::text || ':' || to_char(v_today, 'IYYY-IW') || ':' || v_row.person_id);
      end loop;
    end if;
    -- Exam reminder: the day before the first paper of an exam
    if private.whatsapp_event_enabled(v_school.school_id, 'exam_reminder') then
      for v_row in
        select e.exam_name, e.standard_name, e.academic_year, min(e.exam_date) first_date, p.person_id
        from public.school_exam_schedules e
        join public.school_people p on p.school_id = e.school_id and p.record_type = 'Student' and p.details->>'joining_standard' = e.standard_name
          and (coalesce(e.section_name, '') = '' or coalesce(p.details->>'section', '') = e.section_name)
        where e.school_id = v_school.school_id and e.is_published
        group by e.exam_name, e.standard_name, e.academic_year, p.person_id
        having min(e.exam_date) = v_today + 1
      loop
        v_total := v_total + private.whatsapp_safe_enqueue(v_school.school_id, 'exam_reminder', v_row.person_id,
          jsonb_build_object('admission_number', v_row.person_id, 'exam_name', v_row.exam_name, 'standard', v_row.standard_name,
            'exam_date', to_char(v_row.first_date, 'DD Mon YYYY')),
          'examrem:' || v_row.academic_year || ':' || v_row.exam_name || ':' || v_row.standard_name || ':' || v_row.person_id);
      end loop;
    end if;
  end loop;
  return v_total;
end; $$;
revoke all on function public.whatsapp_run_scheduled_automations() from public, anon, authenticated;
grant execute on function public.whatsapp_run_scheduled_automations() to service_role;

------------------------------------------------------------------------------
-- 7. Delivery worker RPCs (service role only)
------------------------------------------------------------------------------
-- Claims due messages. Per-school cap per call = tenant-level rate limiting; stale 'processing' locks are recovered.
create or replace function public.whatsapp_claim_messages(p_batch integer default 50, p_per_school integer default 20)
returns table(id uuid, school_id text, recipient_phone text, template_name text, template_language text, parameter_format text,
              body_parameters jsonb, header_parameters jsonb, attempts integer, is_test boolean, phone_number_id text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update public.whatsapp_message_queue q set status = 'queued', locked_at = null
   where q.status = 'processing' and q.locked_at < now() - interval '10 minutes';
  return query
  with ranked as (
    select q.id, row_number() over (partition by q.school_id order by q.next_attempt_at, q.created_at) rn
    from public.whatsapp_message_queue q
    join public.whatsapp_connections c on c.school_id = q.school_id
    where q.status = 'queued' and q.next_attempt_at <= now()
      and c.status = 'connected' and (c.automation_active or q.is_test)
  ), picked as (
    select q.id from public.whatsapp_message_queue q
    join ranked r on r.id = q.id and r.rn <= greatest(1, least(p_per_school, 80))
    order by q.next_attempt_at
    limit greatest(1, least(p_batch, 200))
    for update of q skip locked
  ), upd as (
    update public.whatsapp_message_queue q set status = 'processing', locked_at = now(), attempts = q.attempts + 1
    from picked where q.id = picked.id
    returning q.*
  )
  select u.id, u.school_id, u.recipient_phone, u.template_name, u.template_language, u.parameter_format, u.body_parameters,
         u.header_parameters, u.attempts, u.is_test, pn.phone_number_id
  from upd u
  join public.whatsapp_connections c on c.school_id = u.school_id
  join public.whatsapp_phone_numbers pn on pn.id = c.phone_number_id and pn.school_id = u.school_id and pn.status = 'active';
end; $$;
revoke all on function public.whatsapp_claim_messages(integer, integer) from public, anon, authenticated;
grant execute on function public.whatsapp_claim_messages(integer, integer) to service_role;

-- p_outcome: sent | retry | failed | hold (connection problem: keep message, retry after reconnection)
create or replace function public.whatsapp_finish_message(p_id uuid, p_outcome text, p_wamid text default null,
  p_error_code text default null, p_error_message text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_q public.whatsapp_message_queue; v_final text;
begin
  if p_outcome not in ('sent','retry','failed','hold') then raise exception 'Invalid outcome'; end if;
  select * into v_q from public.whatsapp_message_queue where id = p_id and status = 'processing' for update;
  if not found then return; end if;
  if p_outcome = 'sent' then
    update public.whatsapp_message_queue set status = 'sent', wamid = p_wamid, locked_at = null, last_error_code = null, last_error_message = null where id = p_id;
    update public.whatsapp_message_logs set status = case when status in ('delivered','read') then status else 'sent' end,
      wamid = p_wamid, sent_at = coalesce(sent_at, now()), attempts = v_q.attempts, failure_code = null, failure_reason = null
     where queue_id = p_id;
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, sent_count)
    values (v_q.school_id, date_trunc('month', now() at time zone 'Asia/Kolkata')::date, lower(coalesce(v_q.template_category, 'unknown')), 1)
    on conflict (school_id, usage_month, pricing_category) do update set sent_count = public.whatsapp_usage.sent_count + 1, updated_at = now();
    if v_q.is_test then
      update public.whatsapp_connections set test_message_sent_at = now(), test_message_wamid = p_wamid, test_message_status = 'sent' where school_id = v_q.school_id;
    end if;
    return;
  end if;
  if p_outcome = 'hold' then
    update public.whatsapp_message_queue set status = 'queued', locked_at = null, attempts = greatest(0, attempts - 1),
      next_attempt_at = now() + interval '30 minutes', last_error_code = p_error_code, last_error_message = left(p_error_message, 1000)
     where id = p_id;
    update public.whatsapp_message_logs set status = 'queued', failure_code = p_error_code, failure_reason = left('Waiting for reconnection: ' || coalesce(p_error_message, ''), 1000) where queue_id = p_id;
    return;
  end if;
  v_final := case when p_outcome = 'retry' and v_q.attempts < v_q.max_attempts then 'queued' else 'failed' end;
  update public.whatsapp_message_queue set status = v_final, locked_at = null,
    next_attempt_at = case when v_final = 'queued' then now() + make_interval(secs => least(3600, 30 * power(2, v_q.attempts)::int)) else next_attempt_at end,
    last_error_code = p_error_code, last_error_message = left(p_error_message, 1000)
   where id = p_id;
  update public.whatsapp_message_logs set status = case when v_final = 'failed' then 'failed' else 'queued' end, attempts = v_q.attempts,
    failed_at = case when v_final = 'failed' then now() else failed_at end, failure_code = p_error_code, failure_reason = left(p_error_message, 1000)
   where queue_id = p_id;
  if v_final = 'failed' then
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, failed_count)
    values (v_q.school_id, date_trunc('month', now() at time zone 'Asia/Kolkata')::date, lower(coalesce(v_q.template_category, 'unknown')), 1)
    on conflict (school_id, usage_month, pricing_category) do update set failed_count = public.whatsapp_usage.failed_count + 1, updated_at = now();
    if v_q.is_test then update public.whatsapp_connections set test_message_status = 'failed', last_error_message = left(p_error_message, 500) where school_id = v_q.school_id; end if;
  end if;
end; $$;
revoke all on function public.whatsapp_finish_message(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_finish_message(uuid, text, text, text, text) to service_role;

-- Webhook status update. School comes from the verified phone_number_id mapping (resolved by the caller with
-- whatsapp_resolve_school) AND must match the message's own school: a status for another school's wamid is ignored.
create or replace function public.whatsapp_apply_status(p_school_id text, p_wamid text, p_status text, p_at timestamptz,
  p_error_code text default null, p_error_message text default null, p_pricing_category text default null, p_billable boolean default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_log public.whatsapp_message_logs; v_rank_old int; v_rank_new int; v_month date; v_cat text; v_rate numeric; v_cost numeric;
begin
  if p_status not in ('sent','delivered','read','failed') then return 'ignored_status'; end if;
  select * into v_log from public.whatsapp_message_logs where wamid = p_wamid and school_id = p_school_id for update;
  if not found then return 'unknown_message'; end if;
  v_rank_old := case v_log.status when 'sent' then 2 when 'delivered' then 3 when 'read' then 4 when 'failed' then 5 else 1 end;
  v_rank_new := case p_status when 'sent' then 2 when 'delivered' then 3 when 'read' then 4 else 5 end;
  v_month := date_trunc('month', coalesce(p_at, now()) at time zone 'Asia/Kolkata')::date;
  v_cat := lower(coalesce(p_pricing_category, v_log.pricing_category, v_log.template_category, 'unknown'));

  update public.whatsapp_message_logs set
    status = case
      when p_status = 'failed' and v_log.status in ('delivered','read') then v_log.status
      when p_status = 'failed' then 'failed'
      when v_log.status = 'failed' then v_log.status
      when v_rank_new > v_rank_old then p_status else v_log.status end,
    sent_at = case when p_status in ('sent','delivered','read') then coalesce(sent_at, p_at) else sent_at end,
    delivered_at = case when p_status in ('delivered','read') then coalesce(delivered_at, p_at) else delivered_at end,
    read_at = case when p_status = 'read' then coalesce(read_at, p_at) else read_at end,
    failed_at = case when p_status = 'failed' and v_log.status not in ('delivered','read') then coalesce(failed_at, p_at) else failed_at end,
    failure_code = case when p_status = 'failed' then p_error_code else failure_code end,
    failure_reason = case when p_status = 'failed' then left(p_error_message, 1000) else failure_reason end,
    pricing_category = coalesce(lower(p_pricing_category), pricing_category),
    billable = coalesce(p_billable, billable)
  where id = v_log.id;

  if p_status in ('delivered','read') and v_log.delivered_at is null then
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, delivered_count) values (p_school_id, v_month, v_cat, 1)
    on conflict (school_id, usage_month, pricing_category) do update set delivered_count = public.whatsapp_usage.delivered_count + 1, updated_at = now();
  end if;
  if p_status = 'read' and v_log.read_at is null then
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, read_count) values (p_school_id, v_month, v_cat, 1)
    on conflict (school_id, usage_month, pricing_category) do update set read_count = public.whatsapp_usage.read_count + 1, updated_at = now();
  end if;
  if p_status = 'failed' and v_log.status not in ('failed','delivered','read') then
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, failed_count) values (p_school_id, v_month, v_cat, 1)
    on conflict (school_id, usage_month, pricing_category) do update set failed_count = public.whatsapp_usage.failed_count + 1, updated_at = now();
  end if;
  -- Charge estimate once, when Meta first reports the message as billable.
  if coalesce(p_billable, false) and v_log.billable is distinct from true then
    select coalesce((c.rate_card->>v_cat)::numeric, 0) into v_rate from public.whatsapp_connections c where c.school_id = p_school_id;
    v_cost := coalesce(v_rate, 0);
    update public.whatsapp_message_logs set estimated_cost = v_cost where id = v_log.id;
    insert into public.whatsapp_usage(school_id, usage_month, pricing_category, billable_count, estimated_cost) values (p_school_id, v_month, v_cat, 1, v_cost)
    on conflict (school_id, usage_month, pricing_category) do update
      set billable_count = public.whatsapp_usage.billable_count + 1, estimated_cost = public.whatsapp_usage.estimated_cost + excluded.estimated_cost, updated_at = now();
  end if;
  if v_log.is_test then
    update public.whatsapp_connections set test_message_status = p_status where school_id = p_school_id and test_message_wamid = p_wamid;
  end if;
  return 'applied';
end; $$;
revoke all on function public.whatsapp_apply_status(text, text, text, timestamptz, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.whatsapp_apply_status(text, text, text, timestamptz, text, text, text, boolean) to service_role;

-- Webhook → school resolution. Only ACTIVE verified mappings count.
create or replace function public.whatsapp_resolve_school(p_phone_number_id text, p_waba_id text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select pn.school_id from public.whatsapp_phone_numbers pn where p_phone_number_id is not null and pn.phone_number_id = p_phone_number_id and pn.status = 'active'),
    (select w.school_id from public.whatsapp_business_accounts w where p_phone_number_id is null and p_waba_id is not null and w.waba_id = p_waba_id and w.status = 'active'));
$$;
revoke all on function public.whatsapp_resolve_school(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_resolve_school(text, text) to service_role;

-- Inbound STOP / START keywords → consent record (webhook only)
create or replace function public.whatsapp_record_reply_consent(p_school_id text, p_phone text, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_phone text := private.whatsapp_normalize_phone(p_phone);
begin
  if v_phone is null or p_status not in ('opted_in','opted_out') then return; end if;
  insert into public.whatsapp_consent_records(school_id, phone, status, source, note)
  values (p_school_id, v_phone, p_status, 'whatsapp_reply', 'Parent replied on WhatsApp')
  on conflict (school_id, phone) do update set status = excluded.status, source = 'whatsapp_reply', note = excluded.note, recorded_at = now(), recorded_by = null;
  if p_status = 'opted_out' then
    update public.whatsapp_message_queue set status = 'cancelled', last_error_message = 'Recipient opted out'
     where school_id = p_school_id and recipient_phone = v_phone and status = 'queued';
    update public.whatsapp_message_logs l set status = 'cancelled', failure_reason = 'Recipient opted out'
     where l.school_id = p_school_id and l.recipient_phone = v_phone and l.status = 'queued';
  end if;
end; $$;
revoke all on function public.whatsapp_record_reply_consent(text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_record_reply_consent(text, text, text) to service_role;

------------------------------------------------------------------------------
-- 8. Admin RPCs (browser). Each re-checks that auth.uid() is THIS school's Admin; school_id from the browser is
--    never trusted on its own.
------------------------------------------------------------------------------
create or replace function public.whatsapp_save_automation(p_school_id text, p_event_key text, p_enabled boolean,
  p_template_id uuid, p_variable_map jsonb, p_recipient_rule text, p_settings jsonb default '{}'::jsonb)
returns public.whatsapp_automations language plpgsql security definer set search_path = '' as $$
declare v_row public.whatsapp_automations; v_tpl public.whatsapp_templates; v_k text; v_v text;
begin
  if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change WhatsApp automations' using errcode = '42501'; end if;
  if p_template_id is not null then
    select * into v_tpl from public.whatsapp_templates where id = p_template_id and school_id = p_school_id;
    if not found then raise exception 'Template not found for this school'; end if;
    if p_enabled and v_tpl.status <> 'APPROVED' then raise exception 'Only Meta-approved templates can be used for automations'; end if;
  elsif p_enabled then raise exception 'Choose an approved template before enabling this automation';
  end if;
  if p_variable_map is null or jsonb_typeof(p_variable_map) <> 'object' then raise exception 'Invalid variable mapping'; end if;
  for v_k, v_v in select key, value from jsonb_each_text(p_variable_map) loop
    if v_k !~ '^(header\.)?[A-Za-z0-9_]{1,60}$' or v_v !~ '^[a-z_]{1,60}$' then raise exception 'Invalid variable mapping entry %', v_k; end if;
  end loop;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then p_settings := '{}'::jsonb; end if;
  p_settings := jsonb_strip_nulls(jsonb_build_object('days_before', greatest(0, least(30, coalesce((p_settings->>'days_before')::int, 3)))));
  insert into public.whatsapp_automations(school_id, event_key, enabled, template_id, variable_map, recipient_rule, settings, updated_by)
  values (p_school_id, p_event_key, coalesce(p_enabled, false), p_template_id, p_variable_map, coalesce(p_recipient_rule, 'primary'), p_settings, auth.uid())
  on conflict (school_id, event_key) do update set enabled = excluded.enabled, template_id = excluded.template_id, variable_map = excluded.variable_map,
    recipient_rule = excluded.recipient_rule, settings = excluded.settings, updated_by = excluded.updated_by
  returning * into v_row;
  perform private.write_audit(p_school_id, case when v_row.enabled then 'whatsapp_automation_enabled' else 'whatsapp_automation_saved' end,
    'WhatsApp Business', 'whatsapp_automation', p_event_key, jsonb_build_object('template', v_tpl.name, 'recipient_rule', v_row.recipient_rule));
  return v_row;
end; $$;
revoke all on function public.whatsapp_save_automation(text, text, boolean, uuid, jsonb, text, jsonb) from public, anon;
grant execute on function public.whatsapp_save_automation(text, text, boolean, uuid, jsonb, text, jsonb) to authenticated;

create or replace function public.whatsapp_set_consent(p_school_id text, p_phone text, p_status text, p_note text default null, p_student_person_id text default null)
returns public.whatsapp_consent_records language plpgsql security definer set search_path = '' as $$
declare v_row public.whatsapp_consent_records; v_phone text := private.whatsapp_normalize_phone(p_phone);
begin
  if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change WhatsApp consent' using errcode = '42501'; end if;
  if v_phone is null then raise exception 'Enter a valid mobile number'; end if;
  if p_status not in ('opted_in','opted_out') then raise exception 'Invalid consent status'; end if;
  insert into public.whatsapp_consent_records(school_id, phone, status, source, note, student_person_id, recorded_by)
  values (p_school_id, v_phone, p_status, 'admin', left(nullif(btrim(p_note), ''), 500), nullif(btrim(p_student_person_id), ''), auth.uid())
  on conflict (school_id, phone) do update set status = excluded.status, source = 'admin', note = excluded.note,
    student_person_id = coalesce(excluded.student_person_id, public.whatsapp_consent_records.student_person_id), recorded_by = excluded.recorded_by, recorded_at = now()
  returning * into v_row;
  if p_status = 'opted_out' then
    update public.whatsapp_message_queue set status = 'cancelled', last_error_message = 'Recipient opted out' where school_id = p_school_id and recipient_phone = v_phone and status = 'queued';
    update public.whatsapp_message_logs set status = 'cancelled', failure_reason = 'Recipient opted out' where school_id = p_school_id and recipient_phone = v_phone and status = 'queued';
  end if;
  perform private.write_audit(p_school_id, 'whatsapp_consent_' || p_status, 'WhatsApp Business', 'whatsapp_consent', right(v_phone, 4), '{}'::jsonb);
  return v_row;
end; $$;
revoke all on function public.whatsapp_set_consent(text, text, text, text, text) from public, anon;
grant execute on function public.whatsapp_set_consent(text, text, text, text, text) to authenticated;

create or replace function public.whatsapp_update_preferences(p_school_id text, p_consent_mode text, p_rate_card jsonb)
returns public.whatsapp_connections language plpgsql security definer set search_path = '' as $$
declare v_row public.whatsapp_connections; v_k text; v_v text; v_card jsonb := '{}'::jsonb;
begin
  if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change WhatsApp settings' using errcode = '42501'; end if;
  if p_consent_mode not in ('admission_consent','explicit_opt_in') then raise exception 'Invalid consent mode'; end if;
  if p_rate_card is not null then
    for v_k, v_v in select key, value from jsonb_each_text(p_rate_card) loop
      if v_k not in ('marketing','utility','authentication','service') or v_v !~ '^[0-9]{1,4}(\.[0-9]{1,4})?$' then raise exception 'Invalid rate for %', v_k; end if;
      v_card := v_card || jsonb_build_object(v_k, v_v::numeric);
    end loop;
  end if;
  insert into public.whatsapp_connections(school_id, consent_mode, rate_card) values (p_school_id, p_consent_mode, coalesce(nullif(v_card, '{}'::jsonb), '{"marketing":0.8631,"utility":0.115,"authentication":0.115,"service":0}'::jsonb))
  on conflict (school_id) do update set consent_mode = excluded.consent_mode,
    rate_card = case when v_card = '{}'::jsonb then public.whatsapp_connections.rate_card else public.whatsapp_connections.rate_card || v_card end
  returning * into v_row;
  perform private.write_audit(p_school_id, 'whatsapp_preferences_updated', 'WhatsApp Business', 'whatsapp_connection', p_school_id, jsonb_build_object('consent_mode', p_consent_mode));
  return v_row;
end; $$;
revoke all on function public.whatsapp_update_preferences(text, text, jsonb) from public, anon;
grant execute on function public.whatsapp_update_preferences(text, text, jsonb) to authenticated;

-- Retry a failed/cancelled message (not opted-out ones) or cancel a queued one.
create or replace function public.whatsapp_manage_message(p_school_id text, p_log_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_log public.whatsapp_message_logs; v_mode text;
begin
  if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can manage WhatsApp messages' using errcode = '42501'; end if;
  select * into v_log from public.whatsapp_message_logs where id = p_log_id and school_id = p_school_id;
  if not found or v_log.queue_id is null then raise exception 'Message not found'; end if;
  if p_action = 'cancel' then
    update public.whatsapp_message_queue set status = 'cancelled', last_error_message = 'Cancelled by Admin' where id = v_log.queue_id and school_id = p_school_id and status = 'queued';
    if found then update public.whatsapp_message_logs set status = 'cancelled', failure_reason = 'Cancelled by Admin' where id = p_log_id; end if;
  elsif p_action = 'retry' then
    select consent_mode into v_mode from public.whatsapp_connections where school_id = p_school_id;
    if not private.whatsapp_consent_allows(p_school_id, v_log.recipient_phone, coalesce(v_mode, 'admission_consent')) then raise exception 'This parent has opted out of WhatsApp messages'; end if;
    update public.whatsapp_message_queue set status = 'queued', attempts = 0, next_attempt_at = now(), last_error_code = null, last_error_message = null
     where id = v_log.queue_id and school_id = p_school_id and status in ('failed','cancelled');
    if found then update public.whatsapp_message_logs set status = 'queued', failure_code = null, failure_reason = null, failed_at = null where id = p_log_id; end if;
  else raise exception 'Invalid action';
  end if;
  perform private.write_audit(p_school_id, 'whatsapp_message_' || p_action, 'WhatsApp Business', 'whatsapp_message', p_log_id::text, '{}'::jsonb);
end; $$;
revoke all on function public.whatsapp_manage_message(text, uuid, text) from public, anon;
grant execute on function public.whatsapp_manage_message(text, uuid, text) to authenticated;

------------------------------------------------------------------------------
-- 9. Worker key + cron. The worker endpoint is public at the gateway, so cron proves itself with a random key kept
--    in Supabase Vault. The Edge Function checks it with whatsapp_worker_key_valid (service role only).
------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'whatsapp_worker_key') then
    perform vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'whatsapp_worker_key', 'Shared key for pg_cron → whatsapp-delivery-worker');
  end if;
end $$;

create or replace function public.whatsapp_worker_key_valid(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_key is not null and length(p_key) >= 32 and exists (select 1 from vault.decrypted_secrets s where s.name = 'whatsapp_worker_key' and s.decrypted_secret = p_key);
$$;
revoke all on function public.whatsapp_worker_key_valid(text) from public, anon, authenticated;
grant execute on function public.whatsapp_worker_key_valid(text) to service_role;

create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
  if exists (select 1 from cron.job where jobname = 'radx-whatsapp-delivery-worker') then perform cron.unschedule('radx-whatsapp-delivery-worker'); end if;
  perform cron.schedule('radx-whatsapp-delivery-worker', '* * * * *',
    $job$select net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/whatsapp-delivery-worker',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-radx-worker-key',
        (select decrypted_secret from vault.decrypted_secrets where name = 'whatsapp_worker_key')),
      body := '{"source":"cron"}'::jsonb, timeout_milliseconds := 25000)
     where exists (select 1 from public.whatsapp_message_queue where status in ('queued','processing') and next_attempt_at <= now());$job$);
  if exists (select 1 from cron.job where jobname = 'radx-whatsapp-scheduled-automations') then perform cron.unschedule('radx-whatsapp-scheduled-automations'); end if;
  -- 03:30 UTC = 09:00 IST
  perform cron.schedule('radx-whatsapp-scheduled-automations', '30 3 * * *', 'select public.whatsapp_run_scheduled_automations();');
end $$;

------------------------------------------------------------------------------
-- 10. Audit log module label (Admin Audit Log filters by module text)
------------------------------------------------------------------------------
comment on table public.whatsapp_connections is 'One row per school. Status "connected" only after server-side verification of the Meta phone number.';
comment on table public.whatsapp_credentials is 'AES-GCM encrypted Meta business tokens / registration PINs. Service role only. Never exposed to browsers.';

------------------------------------------------------------------------------
-- 11. Set up after Academic Year Management: fee reminders use the class of the fee's own year
------------------------------------------------------------------------------
do $$ begin
  if to_regprocedure('private.ay_patch_whatsapp()') is not null then perform private.ay_patch_whatsapp(); end if;
end $$;
