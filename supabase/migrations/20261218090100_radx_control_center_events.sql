-- RADX Control Center - part 2: school suspension, events, notifications, requests, usage, billing,
-- email, connectors, health records, collector and retention jobs.
-- Additive only. Existing school rows are never copied: platform tables reference them by school_id.

------------------------------------------------------------------------------
-- 1. School account status (suspension) with server-side enforcement
------------------------------------------------------------------------------
alter table public.school_tenants
  add column if not exists account_status text not null default 'active',
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_reason text;

do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'school_tenants_account_status_check') then
  alter table public.school_tenants add constraint school_tenants_account_status_check check (account_status in ('active','suspended'));
 end if;
end $$;

create or replace function private.school_is_suspended(p_school_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.school_tenants t where t.school_id = p_school_id and t.account_status = 'suspended');
$$;
revoke all on function private.school_is_suspended(text) from public, anon;
grant execute on function private.school_is_suspended(text) to authenticated;

-- A suspended school's admin loses admin rights in every RPC that uses this helper.
create or replace function private.is_school_admin(p_school_id text)
returns boolean language sql stable security definer set search_path = '' as $function$
 select exists(
  select 1 from public.school_tenants t
  where t.school_id = p_school_id
   and t.admin_user_id = (select auth.uid())
   and t.account_status <> 'suspended'
 );
$function$;

-- Restrictive policy on every school-scoped table: signed-in school users cannot read or write a suspended school's data.
-- (school_tenants itself stays readable so the app can show the suspension notice.)
do $$ declare r record; begin
 for r in select c.table_name from information_schema.columns c
   join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
   where c.table_schema = 'public' and c.column_name = 'school_id' and c.data_type = 'text'
     and c.table_name <> 'school_tenants' and c.table_name not like 'platform\_%'
 loop
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.table_name and policyname = 'radx_block_suspended_school') then
   execute format('create policy radx_block_suspended_school on public.%I as restrictive for all to authenticated using (not private.school_is_suspended(school_id)) with check (not private.school_is_suspended(school_id))', r.table_name);
  end if;
 end loop;
end $$;

-- Public notice for the Acadamix app (maintenance banner + own school suspension state). No private data.
create or replace function public.get_platform_notice(p_school_id text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'maintenance_mode', s.maintenance_mode,
  'maintenance_message', case when s.maintenance_mode then s.maintenance_message else '' end,
  'school_suspended', case when p_school_id is null then false else exists(
     select 1 from public.school_tenants t where t.school_id = p_school_id and t.account_status = 'suspended'
       and (t.admin_user_id = (select auth.uid()) or exists(select 1 from public.school_user_roles r where r.school_id = t.school_id and r.user_id = (select auth.uid()))))
   end)
 from public.platform_settings s where s.id;
$$;
revoke all on function public.get_platform_notice(text) from public;
grant execute on function public.get_platform_notice(text) to anon, authenticated;

------------------------------------------------------------------------------
-- 2. Platform events (idempotent) and notifications
------------------------------------------------------------------------------
create table if not exists public.platform_events (
  id bigserial primary key,
  event_type text not null,
  idempotency_key text not null unique,
  school_id text,
  source text not null,
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  last_error text
);
create index if not exists platform_events_pending_idx on public.platform_events(id) where processed_at is null;
create index if not exists platform_events_type_idx on public.platform_events(event_type, occurred_at desc);
create index if not exists platform_events_school_idx on public.platform_events(school_id, occurred_at desc);
create index if not exists platform_events_occurred_idx on public.platform_events(occurred_at desc);

create or replace function private.platform_emit(p_type text, p_key text, p_school text, p_source text, p_payload jsonb, p_at timestamptz default now())
returns void language sql security definer set search_path = '' as $$
 insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at)
 values (p_type, p_key, p_school, p_source, coalesce(p_payload, '{}'::jsonb), coalesce(p_at, now()))
 on conflict (idempotency_key) do nothing;
$$;

create table if not exists public.platform_notifications (
  id bigserial primary key,
  event_id bigint references public.platform_events(id) on delete set null,
  dedupe_key text not null unique,
  category text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  title text not null,
  body text not null default '',
  link text,
  school_id text,
  created_at timestamptz not null default now()
);
create index if not exists platform_notifications_created_idx on public.platform_notifications(created_at desc);

create table if not exists public.platform_notification_reads (
  notification_id bigint not null references public.platform_notifications(id) on delete cascade,
  admin_id uuid not null references public.platform_admins(user_id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, admin_id)
);

-- Realtime read access: active, MFA-verified admins with notifications.read only.
create or replace function private.platform_can_read_notifications()
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2' and exists(
  select 1 from public.platform_admins a where a.user_id = (select auth.uid()) and a.status = 'active'
   and private.platform_has_perm(a.role_code, 'notifications.read'));
$$;
revoke all on function private.platform_can_read_notifications() from public, anon;
grant execute on function private.platform_can_read_notifications() to authenticated;

------------------------------------------------------------------------------
-- 3. Requests (one workflow for new requests and existing school request tables)
------------------------------------------------------------------------------
create table if not exists public.platform_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique,
  school_id text references public.school_tenants(school_id) on update cascade on delete set null,
  category text not null check (category in ('school_registration','profile_change','subscription_upgrade','storage_extension',
    'account_recovery','technical_support','platform_access','feature_request','other')),
  title text not null,
  description text not null default '',
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'new' check (status in ('new','under_review','approved','rejected','in_progress','resolved')),
  assigned_to uuid references public.platform_admins(user_id) on delete set null,
  source_table text,
  source_id text,
  submitted_by uuid,
  submitted_by_email text,
  resolution text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index if not exists platform_requests_source_idx on public.platform_requests(source_table, source_id) where source_table is not null;
create index if not exists platform_requests_status_idx on public.platform_requests(status, created_at desc);
create index if not exists platform_requests_school_idx on public.platform_requests(school_id, created_at desc);

create table if not exists public.platform_request_notes (
  id bigserial primary key,
  request_id uuid not null references public.platform_requests(id) on delete cascade,
  author_id uuid,
  author_email text,
  kind text not null check (kind in ('internal','reply','status','school_message')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists platform_request_notes_req_idx on public.platform_request_notes(request_id, created_at);

create or replace function private.platform_request_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 begin
  perform private.platform_emit('platform_request.created', 'request:'||new.id, new.school_id, 'requests',
    jsonb_build_object('request_id', new.id, 'request_no', new.request_no, 'category', new.category, 'priority', new.priority, 'title', new.title), new.created_at);
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_request_created after insert on public.platform_requests for each row execute function private.platform_request_created();

-- Link (not copy) existing school request rows into the workflow.
create or replace function private.platform_link_school_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cat text; v_title text; v_desc text; v_status text;
begin
 begin
  if tg_table_name = 'school_registration_change_requests' then
   v_cat := 'profile_change';
   v_title := 'Registration number change to '||coalesce(new.requested_registration_number,'');
   v_desc := coalesce(new.reason,'');
   v_status := case new.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'withdrawn' then 'resolved'
                 when 'under_review' then 'under_review' else 'new' end;
  else
   v_cat := case when new.request_type = 'storage_upgrade' then 'storage_extension' else 'subscription_upgrade' end;
   v_title := case when new.request_type = 'storage_upgrade' then 'Storage extension request' else 'Plan change to '||coalesce(new.requested_plan_code,'') end;
   v_desc := coalesce(new.reviewer_note,'');
   v_status := case new.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'cancelled' then 'resolved' else 'new' end;
  end if;
  if tg_op = 'INSERT' then
   insert into public.platform_requests(request_no, school_id, category, title, description, status, source_table, source_id, created_at)
   values (coalesce(new.request_token, private.new_request_token('REQ')), new.school_id, v_cat, v_title, v_desc, v_status, tg_table_name, new.id::text, new.created_at)
   on conflict do nothing;
  elsif new.status is distinct from old.status then
   update public.platform_requests set status = v_status, updated_at = now(),
     resolved_at = case when v_status in ('approved','rejected','resolved') then now() else null end,
     resolution = case when new.status in ('withdrawn','cancelled') then 'Withdrawn by the school' else resolution end
   where source_table = tg_table_name and source_id = new.id::text and status is distinct from v_status;
  end if;
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_link_registration_request after insert or update of status on public.school_registration_change_requests
 for each row execute function private.platform_link_school_request();
create or replace trigger platform_link_subscription_request after insert or update of status on public.school_subscription_requests
 for each row execute function private.platform_link_school_request();

-- Backfill links for rows that already exist (no school data is copied, only a reference and title).
insert into public.platform_requests(request_no, school_id, category, title, description, status, source_table, source_id, created_at)
select r.request_token, r.school_id, 'profile_change', 'Registration number change to '||coalesce(r.requested_registration_number,''), coalesce(r.reason,''),
  case r.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'withdrawn' then 'resolved' when 'under_review' then 'under_review' else 'new' end,
  'school_registration_change_requests', r.id::text, r.created_at
from public.school_registration_change_requests r
on conflict do nothing;
insert into public.platform_requests(request_no, school_id, category, title, description, status, source_table, source_id, created_at)
select r.request_token, r.school_id, case when r.request_type = 'storage_upgrade' then 'storage_extension' else 'subscription_upgrade' end,
  case when r.request_type = 'storage_upgrade' then 'Storage extension request' else 'Plan change to '||coalesce(r.requested_plan_code,'') end, '',
  case r.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'cancelled' then 'resolved' else 'new' end,
  'school_subscription_requests', r.id::text, r.created_at
from public.school_subscription_requests r
on conflict do nothing;

-- Platform admins with requests.manage may review the existing request types through the Control Center.
create or replace function private.is_company_admin()
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from private.company_admin_members m
  where m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner','admin','operator'))
 or (coalesce(current_setting('radx.platform_review', true), '') = 'on'
     and coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
     and exists(select 1 from public.platform_admins a where a.user_id = (select auth.uid()) and a.status = 'active'
                and private.platform_has_perm(a.role_code, 'requests.manage')));
$$;

-- School side: a school admin can raise a request to RADX and read RADX replies.
create or replace function public.submit_platform_request(p_school_id text, p_category text, p_title text, p_description text, p_priority text default 'normal')
returns public.platform_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.platform_requests; v_email text;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can send requests to RADX'; end if;
 if p_category not in ('account_recovery','technical_support','platform_access','feature_request','storage_extension','subscription_upgrade','other') then
  raise exception 'Choose a request category'; end if;
 if length(btrim(coalesce(p_title,''))) < 4 then raise exception 'Enter a short title'; end if;
 if length(coalesce(p_description,'')) > 4000 then raise exception 'Description is too long (4000 characters max)'; end if;
 if (select count(*) from public.platform_requests where school_id = p_school_id and created_at > now() - interval '1 hour') >= 10 then
  raise exception 'Too many requests in the last hour. Please wait and try again.'; end if;
 select email into v_email from auth.users where id = (select auth.uid());
 insert into public.platform_requests(request_no, school_id, category, title, description, priority, submitted_by, submitted_by_email)
 values (private.new_request_token('REQ'), p_school_id, p_category, left(btrim(p_title),160), coalesce(p_description,''),
   case when p_priority in ('low','normal','high','urgent') then p_priority else 'normal' end, (select auth.uid()), v_email)
 returning * into v_row;
 perform private.write_audit(p_school_id, 'radx_request.submitted', 'RADX Support', 'platform_request', v_row.id::text,
   jsonb_build_object('category', p_category), 'success', v_row.request_no);
 return v_row;
end; $$;

create or replace function public.list_my_platform_requests(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can view RADX requests'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'request_no', r.request_no, 'category', r.category, 'title', r.title,
   'description', r.description, 'priority', r.priority, 'status', r.status, 'resolution', r.resolution, 'created_at', r.created_at, 'updated_at', r.updated_at,
   'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', n.kind, 'body', n.body, 'created_at', n.created_at) order by n.created_at)
      from public.platform_request_notes n where n.request_id = r.id and n.kind in ('reply','school_message','status')), '[]'::jsonb))
   order by r.created_at desc) from public.platform_requests r where r.school_id = p_school_id), '[]'::jsonb);
end; $$;

create or replace function public.add_platform_request_message(p_school_id text, p_request_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can reply'; end if;
 if not exists(select 1 from public.platform_requests where id = p_request_id and school_id = p_school_id) then raise exception 'Request not found'; end if;
 if length(btrim(coalesce(p_body,''))) < 1 or length(p_body) > 4000 then raise exception 'Message must be 1-4000 characters'; end if;
 insert into public.platform_request_notes(request_id, author_id, kind, body) values (p_request_id, (select auth.uid()), 'school_message', btrim(p_body));
 update public.platform_requests set updated_at = now() where id = p_request_id;
 perform private.platform_emit('platform_request.message', 'request_msg:'||p_request_id||':'||extract(epoch from clock_timestamp())::text, p_school_id, 'requests',
   jsonb_build_object('request_id', p_request_id));
end; $$;

revoke all on function public.submit_platform_request(text,text,text,text,text) from public, anon;
revoke all on function public.list_my_platform_requests(text) from public, anon;
revoke all on function public.add_platform_request_message(text,uuid,text) from public, anon;
grant execute on function public.submit_platform_request(text,text,text,text,text) to authenticated;
grant execute on function public.list_my_platform_requests(text) to authenticated;
grant execute on function public.add_platform_request_message(text,uuid,text) to authenticated;

------------------------------------------------------------------------------
-- 4. Usage, limits, billing, email, connectors, health, maps
------------------------------------------------------------------------------
create table if not exists public.platform_usage_daily (
  day date not null,
  school_id text not null default '',
  metric text not null,
  value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, school_id, metric)
);
create index if not exists platform_usage_daily_metric_idx on public.platform_usage_daily(metric, day);

create table if not exists public.platform_school_limits (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
  storage_limit_bytes bigint check (storage_limit_bytes is null or storage_limit_bytes >= 0),
  user_limit integer check (user_limit is null or user_limit >= 0),
  student_limit integer check (student_limit is null or student_limit >= 0),
  ai_daily_requests integer check (ai_daily_requests is null or ai_daily_requests >= 0),
  ai_monthly_tokens bigint check (ai_monthly_tokens is null or ai_monthly_tokens >= 0),
  sms_monthly integer check (sms_monthly is null or sms_monthly >= 0),
  whatsapp_monthly integer check (whatsapp_monthly is null or whatsapp_monthly >= 0),
  email_monthly integer check (email_monthly is null or email_monthly >= 0),
  notes text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_payments (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_payment_id text not null,
  provider_order_id text,
  school_id text references public.school_tenants(school_id) on update cascade on delete set null,
  amount numeric(12,2) not null,
  currency text not null default 'INR',
  status text not null check (status in ('created','authorized','captured','failed','refunded','partially_refunded')),
  kind text not null default 'subscription' check (kind in ('subscription','storage','custom','other')),
  plan_code text,
  invoice_no text unique,
  refunded_amount numeric(12,2) not null default 0,
  failure_reason text,
  webhook_event_id bigint,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_payment_id)
);
create index if not exists platform_payments_school_idx on public.platform_payments(school_id, created_at desc);

create table if not exists public.platform_payment_webhook_events (
  id bigserial primary key,
  provider text not null,
  event_id text not null,
  event_type text,
  signature_valid boolean not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'received' check (status in ('received','processed','ignored','failed','rejected')),
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);

create table if not exists public.platform_discounts (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  kind text not null check (kind in ('percent','amount')),
  value numeric(12,2) not null check (value > 0),
  reason text not null,
  valid_until date,
  status text not null default 'active' check (status in ('active','revoked','expired')),
  created_by uuid,
  created_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  check (kind <> 'percent' or value <= 100)
);

create table if not exists public.platform_email_templates (
  code text primary key check (code ~ '^[a-z_]{3,60}$'),
  name text not null,
  category text not null,
  subject text not null,
  body_text text not null,
  is_active boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.platform_email_templates(code, name, category, subject, body_text) values
 ('admin_notification','Administrator notification','platform','[RADX] {{title}}','{{title}}\n\n{{body}}\n\nOpen RADX Control Center: {{link}}'),
 ('request_reply','Reply to a school request','requests','[Acadamix] Update on request {{request_no}}','Hello,\n\nRADX has replied to your request {{request_no}}:\n\n{{message}}\n\nRADX Support'),
 ('subscription_expiring','Subscription expiring','billing','Your Acadamix subscription ends on {{date}}','Hello,\n\nYour Acadamix {{plan}} subscription ends on {{date}}. Contact RADX to renew.\n\nRADX'),
 ('payment_failed','Payment failed','billing','Acadamix payment failed','Hello,\n\nA payment of {{amount}} for {{school}} failed: {{reason}}.\n\nRADX')
on conflict (code) do nothing;

create table if not exists public.platform_email_logs (
  id bigserial primary key,
  school_id text,
  category text not null,
  template_code text,
  recipient text not null,
  subject text not null,
  body_text text not null default '',
  provider text,
  provider_message_id text,
  status text not null default 'queued' check (status in ('queued','sending','sent','delivered','failed','bounced','skipped')),
  error text,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists platform_email_logs_status_idx on public.platform_email_logs(status, next_attempt_at);
create index if not exists platform_email_logs_created_idx on public.platform_email_logs(created_at desc);

create or replace function private.platform_email_status_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 begin
  if new.status in ('sent','delivered') and (tg_op = 'INSERT' or old.status is distinct from new.status) and new.status = 'sent' then
   perform private.platform_emit('email.sent', 'email_sent:'||new.id, new.school_id, 'email', jsonb_build_object('email_id', new.id, 'category', new.category));
  elsif new.status in ('failed','bounced') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
   perform private.platform_emit('email.failed', 'email_failed:'||new.id, new.school_id, 'email', jsonb_build_object('email_id', new.id, 'category', new.category, 'error', left(new.error,200)));
  end if;
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_email_status_event after insert or update of status on public.platform_email_logs for each row execute function private.platform_email_status_event();

create table if not exists public.platform_integrations (
  provider text primary key,
  category text not null,
  display_name text not null,
  scope text not null default 'platform' check (scope in ('platform','per_school')),
  required_secrets text[] not null default '{}',
  status text not null default 'unknown' check (status in ('unknown','connected','not_configured','error','disabled')),
  detail text,
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
insert into public.platform_integrations(provider, category, display_name, scope, required_secrets) values
 ('resend','email','Resend (platform email)','platform', array['RESEND_API_KEY','RADX_EMAIL_FROM']),
 ('razorpay','payments','Razorpay (subscriptions)','platform', array['RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','RAZORPAY_WEBHOOK_SECRET']),
 ('gemini','ai','Google Gemini (Acadamix AI)','platform', array['GEMINI_API_KEY']),
 ('anthropic','ai','Anthropic Claude (Acadamix AI)','platform', array['ANTHROPIC_API_KEY']),
 ('msg91','sms','MSG91 SMS','per_school', array[]::text[]),
 ('whatsapp_cloud','whatsapp','WhatsApp Business (Meta Cloud API)','per_school', array['META_APP_ID','META_APP_SECRET','WHATSAPP_TOKEN_ENCRYPTION_KEY']),
 ('openstreetmap','maps','OpenStreetMap tiles + Nominatim geocoding','platform', array[]::text[]),
 ('google_maps','maps','Google Maps Platform','platform', array['GOOGLE_MAPS_API_KEY']),
 ('google_workspace','google','Google services','platform', array['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET']),
 ('vercel','deployments','Vercel deployments API','platform', array['VERCEL_API_TOKEN']),
 ('supabase_management','database','Supabase Management API (backups)','platform', array['SUPABASE_MANAGEMENT_TOKEN']),
 ('gps_gateway','gps','Bus GPS gateway','per_school', array[]::text[])
on conflict (provider) do nothing;

create table if not exists public.platform_service_health (
  id bigserial primary key,
  component text not null,
  category text not null default 'service',
  status text not null check (status in ('ok','degraded','down','not_configured','unknown')),
  latency_ms integer,
  detail jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now()
);
create index if not exists platform_service_health_component_idx on public.platform_service_health(component, checked_at desc);
create index if not exists platform_service_health_checked_idx on public.platform_service_health(checked_at desc);

create table if not exists public.platform_dependency_scans (
  id bigserial primary key,
  app text not null,
  source text not null default 'osv.dev',
  started_by uuid,
  scanned_at timestamptz not null default now(),
  packages jsonb not null default '[]'::jsonb,
  vulnerabilities jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb
);

create table if not exists public.platform_school_locations (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
  latitude numeric(9,6) not null check (latitude between -90 and 90),
  longitude numeric(9,6) not null check (longitude between -180 and 180),
  source text not null check (source in ('manual','geocoded')),
  label text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_collector_cursors (
  source text primary key,
  last_at timestamptz,
  last_id text,
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 5. Event sources: triggers on school tables (never block the school write)
------------------------------------------------------------------------------
create or replace function private.platform_track_school_tenant()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 begin
  if tg_op = 'INSERT' then
   perform private.platform_emit('school.created', 'school_created:'||new.school_id, new.school_id, 'school_tenants',
     jsonb_build_object('school_name', new.school_name, 'city', new.city_town, 'state', new.state, 'plan', new.plan_code), new.created_at);
  else
   if new.account_status = 'suspended' and old.account_status is distinct from 'suspended' then
    perform private.platform_emit('school.suspended', 'school_suspended:'||new.school_id||':'||extract(epoch from now())::bigint, new.school_id, 'school_tenants',
      jsonb_build_object('reason', new.suspended_reason));
   elsif new.account_status = 'active' and old.account_status = 'suspended' then
    perform private.platform_emit('school.reactivated', 'school_reactivated:'||new.school_id||':'||extract(epoch from now())::bigint, new.school_id, 'school_tenants', '{}'::jsonb);
   end if;
   if (new.school_name, new.address_line_1, new.address_line_2, new.city_town, new.state, new.pincode, new.plan_code, new.plan_status, new.registration_number, new.school_logo_path)
      is distinct from (old.school_name, old.address_line_1, old.address_line_2, old.city_town, old.state, old.pincode, old.plan_code, old.plan_status, old.registration_number, old.school_logo_path) then
    perform private.platform_emit('school.updated', 'school_updated:'||new.school_id||':'||extract(epoch from clock_timestamp())::text, new.school_id, 'school_tenants',
      jsonb_build_object('plan', new.plan_code, 'plan_status', new.plan_status));
   end if;
  end if;
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_track_school_tenant after insert or update on public.school_tenants for each row execute function private.platform_track_school_tenant();

create or replace function private.platform_track_student()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 begin
  if new.record_type = 'Student' then
   perform private.platform_emit('student.admitted', 'student:'||new.id, new.school_id, 'school_people',
     jsonb_build_object('standard', new.details->>'standard'), new.created_at);
  end if;
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_track_student after insert on public.school_people for each row execute function private.platform_track_student();

create or replace function private.platform_track_security_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 begin
  perform private.platform_emit('security.alert.created', 'security:'||new.id, new.school_id, 'security',
    jsonb_build_object('security_event_id', new.id, 'kind', new.kind, 'severity', new.severity, 'title', new.title), new.created_at);
 exception when others then null; end;
 return new;
end; $$;
create or replace trigger platform_track_security_event after insert on public.platform_security_events for each row execute function private.platform_track_security_event();

------------------------------------------------------------------------------
-- 6. Collector: sweeps sources with cursors, raises scheduled alerts, turns events into notifications, rolls up usage.
--    Idempotent (unique idempotency/dedupe keys) and retried (attempts/last_error) - safe to run every minute.
------------------------------------------------------------------------------
create or replace function private.platform_school_for_path(p_name text)
returns text language sql stable security definer set search_path = '' as $$
 select t.school_id from public.school_tenants t where t.school_id = split_part(p_name, '/', 1);
$$;

create or replace function private.platform_rollup_usage(p_day date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_from timestamptz := (p_day::timestamp at time zone 'Asia/Kolkata'); v_to timestamptz := ((p_day + 1)::timestamp at time zone 'Asia/Kolkata');
        v_today boolean := p_day = (now() at time zone 'Asia/Kolkata')::date;
begin
 -- Flow metrics (can be recomputed for any day)
 insert into public.platform_usage_daily(day, school_id, metric, value, updated_at)
 select p_day, x.school_id, x.metric, x.value, now() from (
  select school_id, 'ai_requests' metric, count(*)::numeric value from public.ai_usage_logs where created_at >= v_from and created_at < v_to group by 1
  union all select school_id, 'ai_failed', count(*) from public.ai_usage_logs where created_at >= v_from and created_at < v_to and status <> 'success' group by 1
  union all select school_id, 'ai_tokens', sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) from public.ai_usage_logs where created_at >= v_from and created_at < v_to group by 1
  union all select school_id, 'ai_cost_usd', sum(coalesce(estimated_cost_usd,0)) from public.ai_usage_logs where created_at >= v_from and created_at < v_to group by 1
  union all select school_id, 'sms_sent', count(*) from public.sms_message_logs where queued_at >= v_from and queued_at < v_to and status in ('submitted','sent','delivered') group by 1
  union all select school_id, 'sms_failed', count(*) from public.sms_message_logs where queued_at >= v_from and queued_at < v_to and status = 'failed' group by 1
  union all select coalesce(school_id,''), 'emails_sent', count(*) from public.platform_email_logs where created_at >= v_from and created_at < v_to and status in ('sent','delivered') group by 1
  union all select coalesce(school_id,''), 'emails_failed', count(*) from public.platform_email_logs where created_at >= v_from and created_at < v_to and status in ('failed','bounced') group by 1
  union all select school_id, 'students_admitted', count(*) from public.school_people where created_at >= v_from and created_at < v_to and record_type = 'Student' group by 1
  union all select private.platform_school_for_path(name), 'files_uploaded', count(*) from storage.objects where created_at >= v_from and created_at < v_to and private.platform_school_for_path(name) is not null group by 1
  union all select '', 'api_requests', count(*) from public.platform_api_requests where created_at >= v_from and created_at < v_to
  union all select '', 'schools_registered', count(*) from public.school_tenants where created_at >= v_from and created_at < v_to
  union all select '', 'users_created', count(*) from auth.users where created_at >= v_from and created_at < v_to
 ) x where x.school_id is not null
 on conflict (day, school_id, metric) do update set value = excluded.value, updated_at = now();

 -- WhatsApp logs only exist once that module is installed.
 if to_regclass('public.whatsapp_message_logs') is not null then
  execute format($q$insert into public.platform_usage_daily(day, school_id, metric, value, updated_at)
    select %L::date, school_id, 'whatsapp_sent', count(*), now() from public.whatsapp_message_logs where created_at >= %L and created_at < %L group by 1
    on conflict (day, school_id, metric) do update set value = excluded.value, updated_at = now()$q$, p_day, v_from, v_to);
 end if;

 -- Snapshot metrics: only recorded for the current day (history starts when tracking starts).
 if v_today then
  insert into public.platform_usage_daily(day, school_id, metric, value, updated_at)
  select p_day, x.school_id, x.metric, x.value, now() from (
   select private.platform_school_for_path(name) school_id, 'storage_bytes' metric, sum(coalesce((metadata->>'size')::bigint,0))::numeric value
     from storage.objects where private.platform_school_for_path(name) is not null group by 1
   union all select '', 'storage_bytes', coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0) from storage.objects
   union all select school_id, 'students', count(*) from public.school_people where record_type = 'Student' group by 1
   union all select school_id, 'staff', count(*) from public.school_people where record_type <> 'Student' group by 1
   union all select '', 'students', count(*) from public.school_people where record_type = 'Student'
   union all select '', 'schools', count(*) from public.school_tenants
   union all select '', 'auth_users', count(*) from auth.users
   union all select '', 'db_size_bytes', pg_database_size(current_database())
   union all select '', 'active_users', count(distinct s.user_id) from auth.sessions s where coalesce(s.refreshed_at, s.updated_at, s.created_at) >= v_from
   union all select coalesce(t.school_id, r.school_id), 'active_users', count(distinct s.user_id) from auth.sessions s
     left join public.school_tenants t on t.admin_user_id = s.user_id
     left join public.school_user_roles r on r.user_id = s.user_id
     where coalesce(s.refreshed_at, s.updated_at, s.created_at) >= v_from and coalesce(t.school_id, r.school_id) is not null group by 1
  ) x where x.school_id is not null
  on conflict (day, school_id, metric) do update set value = excluded.value, updated_at = now();
 end if;
end; $$;

create or replace function private.platform_notify_from_event(e public.platform_events)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cat text; v_pri text; v_title text; v_body text := ''; v_link text; v_key text := 'event:'||e.id;
        v_school_name text; v_set public.platform_settings; v_nid bigint; v_rank int; v_min int;
begin
 select school_name into v_school_name from public.school_tenants where school_id = e.school_id;
 case e.event_type
  when 'school.created' then v_cat:='schools'; v_pri:='high'; v_title:='New school registered: '||coalesce(e.payload->>'school_name', e.school_id); v_link:='/schools/'||e.school_id;
   v_body := concat_ws(', ', e.payload->>'city', e.payload->>'state');
  when 'school.suspended' then v_cat:='schools'; v_pri:='normal'; v_title:='School suspended: '||coalesce(v_school_name, e.school_id); v_link:='/schools/'||e.school_id;
  when 'platform_request.created' then v_cat:='requests'; v_pri:=case when e.payload->>'priority' = 'urgent' then 'critical' when e.payload->>'priority' = 'high' then 'high' else 'normal' end;
   v_title:='New request '||coalesce(e.payload->>'request_no','')||': '||coalesce(e.payload->>'title',''); v_link:='/requests/'||(e.payload->>'request_id'); v_body := coalesce(v_school_name,'');
  when 'platform_request.message' then v_cat:='requests'; v_pri:='normal'; v_title:='School replied on a request'; v_link:='/requests/'||(e.payload->>'request_id'); v_body := coalesce(v_school_name,'');
  when 'payment.failed' then v_cat:='billing'; v_pri:='high'; v_title:='Payment failed'||coalesce(' for '||v_school_name,''); v_link:='/billing'; v_body := coalesce(e.payload->>'reason','');
  when 'payment.succeeded' then v_cat:='billing'; v_pri:='low'; v_title:='Payment received'||coalesce(' from '||v_school_name,''); v_link:='/billing'; v_body := coalesce(e.payload->>'amount','');
  when 'subscription.expiring' then v_cat:='billing'; v_pri:='normal'; v_title:=coalesce(v_school_name,e.school_id)||': '||coalesce(e.payload->>'kind','subscription')||' ends '||coalesce(e.payload->>'ends_on',''); v_link:='/schools/'||e.school_id;
  when 'subscription.expired' then v_cat:='billing'; v_pri:='high'; v_title:=coalesce(v_school_name,e.school_id)||': '||coalesce(e.payload->>'kind','subscription')||' has expired'; v_link:='/schools/'||e.school_id;
  when 'ai.usage.high' then v_cat:='ai'; v_pri:='high'; v_title:='High AI usage'||coalesce(': '||v_school_name,''); v_link:='/ai'; v_body := (e.payload->>'requests')||' requests today';
  when 'storage.limit.warning' then v_cat:='storage'; v_pri:='high'; v_title:='Storage limit warning: '||coalesce(v_school_name,e.school_id); v_link:='/storage'; v_body := (e.payload->>'percent')||'% of the limit used';
  when 'service.down' then v_cat:='system'; v_pri:='critical'; v_title:='Service problem: '||coalesce(e.payload->>'component',''); v_link:='/dependencies'; v_body := coalesce(e.payload->>'detail','');
   v_key := 'service_down:'||coalesce(e.payload->>'component','')||':'||to_char(date_trunc('hour', e.occurred_at),'YYYYMMDDHH24');
  when 'database.error' then v_cat:='database'; v_pri:='critical'; v_title:='Database check failed'; v_link:='/database'; v_body := coalesce(e.payload->>'detail','');
   v_key := 'db_error:'||to_char(date_trunc('hour', e.occurred_at),'YYYYMMDDHH24');
  when 'security.alert.created' then v_cat:='security'; v_pri:=case e.payload->>'severity' when 'critical' then 'critical' when 'high' then 'high' when 'medium' then 'normal' else 'low' end;
   v_title:='Security alert: '||coalesce(e.payload->>'title',''); v_link:='/security';
  when 'connector.failed' then v_cat:='connectors'; v_pri:='normal'; v_title:='Connector failures: '||coalesce(e.payload->>'provider','')||coalesce(' at '||v_school_name,''); v_link:='/connectors';
   v_key := 'connector:'||coalesce(e.school_id,'')||':'||coalesce(e.payload->>'provider','')||':'||to_char(e.occurred_at at time zone 'Asia/Kolkata','YYYYMMDD');
   v_body := coalesce(e.payload->>'reason','');
  when 'email.failed' then v_cat:='emails'; v_pri:='normal'; v_title:='Email delivery failed'; v_link:='/emails';
   v_key := 'email_failed:'||to_char(e.occurred_at at time zone 'Asia/Kolkata','YYYYMMDDHH24'); v_body := coalesce(e.payload->>'error','');
  else return;
 end case;

 insert into public.platform_notifications(event_id, dedupe_key, category, priority, title, body, link, school_id)
 values (e.id, v_key, v_cat, v_pri, left(v_title,200), left(v_body,500), v_link, e.school_id)
 on conflict (dedupe_key) do nothing returning id into v_nid;

 if v_nid is not null then
  select * into v_set from public.platform_settings where id;
  v_rank := array_position(array['low','normal','high','critical'], v_pri);
  v_min := array_position(array['low','normal','high','critical'], v_set.notify_min_priority);
  if v_set.notify_email_enabled and v_rank >= v_min then
   insert into public.platform_email_logs(category, template_code, recipient, subject, body_text, dedupe_key)
   select 'admin_notification', 'admin_notification', r, '[RADX] '||left(v_title,150), v_title||E'\n\n'||v_body||E'\n\nOpen RADX Control Center: '||coalesce(v_link,'/'),
     'notif:'||v_nid||':'||lower(r)
   from unnest(v_set.notify_email_to) r where r ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'
   on conflict (dedupe_key) do nothing;
  end if;
 end if;
end; $$;

create or replace function private.platform_collect()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cur public.platform_collector_cursors; v_max timestamptz; v_maxid bigint; r record; e public.platform_events;
        v_set public.platform_settings; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_n int := 0; v_ok int := 0; v_fail int := 0;
        v_limit bigint; v_used bigint; v_pct numeric;
begin
 if not pg_try_advisory_xact_lock(hashtext('radx_platform_collect')) then return jsonb_build_object('skipped', true); end if;
 select * into v_set from public.platform_settings where id;

 -- AI requests
 select * into v_cur from public.platform_collector_cursors where source = 'ai_usage_logs';
 select max(id) into v_maxid from (select id from public.ai_usage_logs where id > coalesce(v_cur.last_id,'0')::bigint order by id limit 2000) s;
 if v_maxid is not null then
  insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at)
  select case when l.status = 'success' then 'ai.request.completed' else 'ai.request.failed' end, 'ai:'||l.id, l.school_id, 'ai_usage_logs',
    jsonb_build_object('model', l.model, 'kind', l.request_kind, 'tokens', coalesce(l.input_tokens,0)+coalesce(l.output_tokens,0), 'latency_ms', l.latency_ms, 'error_code', l.error_code),
    l.created_at
  from public.ai_usage_logs l where l.id > coalesce(v_cur.last_id,'0')::bigint and l.id <= v_maxid
  on conflict (idempotency_key) do nothing;
  insert into public.platform_collector_cursors(source, last_id, updated_at) values ('ai_usage_logs', v_maxid::text, now())
  on conflict (source) do update set last_id = excluded.last_id, updated_at = now();
 end if;

 -- File uploads
 select * into v_cur from public.platform_collector_cursors where source = 'storage.objects';
 select max(created_at) into v_max from (select created_at from storage.objects where created_at > coalesce(v_cur.last_at, '-infinity') order by created_at limit 2000) s;
 if v_max is not null then
  insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at)
  select 'file.uploaded', 'file:'||o.id, private.platform_school_for_path(o.name), 'storage',
    jsonb_build_object('bucket', o.bucket_id, 'size', coalesce((o.metadata->>'size')::bigint,0), 'mimetype', o.metadata->>'mimetype'), o.created_at
  from storage.objects o where o.created_at > coalesce(v_cur.last_at, '-infinity') and o.created_at <= v_max
  on conflict (idempotency_key) do nothing;
  insert into public.platform_collector_cursors(source, last_at, updated_at) values ('storage.objects', v_max, now())
  on conflict (source) do update set last_at = excluded.last_at, updated_at = now();
 end if;

 -- New user accounts
 select * into v_cur from public.platform_collector_cursors where source = 'auth.users';
 select max(created_at) into v_max from (select created_at from auth.users where created_at > coalesce(v_cur.last_at, '-infinity') order by created_at limit 2000) s;
 if v_max is not null then
  insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at)
  select 'user.created', 'user:'||u.id,
    coalesce((select t.school_id from public.school_tenants t where t.admin_user_id = u.id limit 1), (select ur.school_id from public.school_user_roles ur where ur.user_id = u.id limit 1)),
    'auth', jsonb_build_object('platform_admin', exists(select 1 from public.platform_admins a where a.user_id = u.id)), u.created_at
  from auth.users u where u.created_at > coalesce(v_cur.last_at, '-infinity') and u.created_at <= v_max
  on conflict (idempotency_key) do nothing;
  insert into public.platform_collector_cursors(source, last_at, updated_at) values ('auth.users', v_max, now())
  on conflict (source) do update set last_at = excluded.last_at, updated_at = now();
 end if;

 -- SMS connector failures
 select * into v_cur from public.platform_collector_cursors where source = 'sms_message_logs';
 select max(failed_at) into v_max from (select failed_at from public.sms_message_logs where failed_at > coalesce(v_cur.last_at, '-infinity') order by failed_at limit 2000) s;
 if v_max is not null then
  insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at)
  select 'connector.failed', 'sms_failed:'||m.id, m.school_id, 'sms', jsonb_build_object('provider', m.provider, 'reason', left(m.failure_reason,200), 'code', m.failure_code), m.failed_at
  from public.sms_message_logs m where m.failed_at > coalesce(v_cur.last_at, '-infinity') and m.failed_at <= v_max
  on conflict (idempotency_key) do nothing;
  insert into public.platform_collector_cursors(source, last_at, updated_at) values ('sms_message_logs', v_max, now())
  on conflict (source) do update set last_at = excluded.last_at, updated_at = now();
 end if;

 -- Scheduled alerts (one per school per day)
 for r in select t.school_id, t.plan_code, t.plan_status, t.trial_ends_at, t.subscription_ends_at from public.school_tenants t where t.account_status = 'active' loop
  if r.plan_status = 'trial' and r.trial_ends_at is not null then
   if r.trial_ends_at < now() then
    perform private.platform_emit('subscription.expired', 'trial_expired:'||r.school_id||':'||to_char(r.trial_ends_at,'YYYYMMDD'), r.school_id, 'scheduler',
      jsonb_build_object('kind','trial','ends_on', to_char(r.trial_ends_at at time zone 'Asia/Kolkata','DD Mon YYYY')));
   elsif r.trial_ends_at < now() + make_interval(days => coalesce((v_set.thresholds->>'trial_expiry_warn_days')::int,3)) then
    perform private.platform_emit('subscription.expiring', 'trial_expiring:'||r.school_id||':'||to_char(r.trial_ends_at,'YYYYMMDD'), r.school_id, 'scheduler',
      jsonb_build_object('kind','trial','ends_on', to_char(r.trial_ends_at at time zone 'Asia/Kolkata','DD Mon YYYY')));
   end if;
  elsif r.plan_status = 'active' and r.subscription_ends_at is not null then
   if r.subscription_ends_at < now() then
    perform private.platform_emit('subscription.expired', 'sub_expired:'||r.school_id||':'||to_char(r.subscription_ends_at,'YYYYMMDD'), r.school_id, 'scheduler',
      jsonb_build_object('kind','subscription','ends_on', to_char(r.subscription_ends_at at time zone 'Asia/Kolkata','DD Mon YYYY')));
   elsif r.subscription_ends_at < now() + make_interval(days => coalesce((v_set.thresholds->>'subscription_expiry_warn_days')::int,7)) then
    perform private.platform_emit('subscription.expiring', 'sub_expiring:'||r.school_id||':'||to_char(r.subscription_ends_at,'YYYYMMDD'), r.school_id, 'scheduler',
      jsonb_build_object('kind','subscription','ends_on', to_char(r.subscription_ends_at at time zone 'Asia/Kolkata','DD Mon YYYY')));
   end if;
  end if;

  -- Storage limit: school override, else plan limit (+ purchased extra). No limit configured = no warning.
  select coalesce(l.storage_limit_bytes, case when p.storage_limit_bytes is null then null else p.storage_limit_bytes + coalesce(t.storage_extra_bytes,0) end)
   into v_limit from public.school_tenants t left join public.platform_school_limits l on l.school_id = t.school_id
   left join public.acadamix_plan_catalog p on p.plan_code = t.plan_code where t.school_id = r.school_id;
  if v_limit is not null and v_limit > 0 then
   select coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0) into v_used from storage.objects where split_part(name,'/',1) = r.school_id;
   v_pct := round(v_used * 100.0 / v_limit, 1);
   if v_pct >= coalesce((v_set.thresholds->>'storage_warn_percent')::numeric, 80) then
    perform private.platform_emit('storage.limit.warning', 'storage_warn:'||r.school_id||':'||v_today, r.school_id, 'scheduler',
      jsonb_build_object('percent', v_pct, 'used_bytes', v_used, 'limit_bytes', v_limit));
   end if;
  end if;
 end loop;

 -- High AI usage today
 for r in select school_id, count(*) n from public.ai_usage_logs where created_at >= (v_today::timestamp at time zone 'Asia/Kolkata') group by 1 loop
  if r.n >= coalesce((v_set.thresholds->>'ai_school_daily_requests_warn')::int, 200) then
   perform private.platform_emit('ai.usage.high', 'ai_high:'||r.school_id||':'||v_today, r.school_id, 'scheduler', jsonb_build_object('requests', r.n));
  end if;
 end loop;

 -- AI provider health reported by the Acadamix AI function
 for r in select component, status, detail, checked_at from public.ai_service_health where status not in ('ok','healthy','operational','not_configured') loop
  perform private.platform_emit('service.down', 'ai_health:'||r.component||':'||to_char(date_trunc('hour', r.checked_at),'YYYYMMDDHH24'), null, 'ai_service_health',
    jsonb_build_object('component', 'AI '||r.component, 'detail', left(coalesce(r.detail, r.status),300)), r.checked_at);
 end loop;

 -- Process pending events into notifications (retry up to 5 times)
 for e in select * from public.platform_events where processed_at is null and attempts < 5 order by id limit 1000 loop
  v_n := v_n + 1;
  begin
   perform private.platform_notify_from_event(e);
   update public.platform_events set processed_at = now(), attempts = attempts + 1, last_error = null where id = e.id;
   v_ok := v_ok + 1;
  exception when others then
   update public.platform_events set attempts = attempts + 1, last_error = left(sqlerrm, 300) where id = e.id;
   v_fail := v_fail + 1;
  end;
 end loop;

 perform private.platform_rollup_usage(v_today);
 if extract(hour from now() at time zone 'Asia/Kolkata') < 1 then perform private.platform_rollup_usage(v_today - 1); end if;

 return jsonb_build_object('events_processed', v_n, 'ok', v_ok, 'failed', v_fail);
end; $$;

create or replace function private.platform_retention()
returns void language plpgsql security definer set search_path = '' as $$
begin
 delete from public.platform_api_requests where created_at < now() - interval '90 days';
 delete from public.platform_rate_limits where window_start < now() - interval '1 day';
 delete from public.platform_login_attempts where created_at < now() - interval '365 days';
 delete from public.platform_service_health where checked_at < now() - interval '30 days';
 delete from public.platform_events where processed_at is not null and occurred_at < now() - interval '400 days'
   and event_type in ('file.uploaded','ai.request.completed','ai.request.failed','student.admitted','user.created','email.sent');
 delete from public.platform_email_logs where created_at < now() - interval '400 days';
end; $$;

-- Backfill: register the existing schools and students as events once, so trends start from real history.
insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at, processed_at)
select 'school.created', 'school_created:'||t.school_id, t.school_id, 'backfill',
  jsonb_build_object('school_name', t.school_name, 'city', t.city_town, 'state', t.state, 'plan', t.plan_code), t.created_at, now()
from public.school_tenants t on conflict (idempotency_key) do nothing;
insert into public.platform_events(event_type, idempotency_key, school_id, source, payload, occurred_at, processed_at)
select 'student.admitted', 'student:'||p.id, p.school_id, 'backfill', jsonb_build_object('standard', p.details->>'standard'), p.created_at, now()
from public.school_people p where p.record_type = 'Student' on conflict (idempotency_key) do nothing;

------------------------------------------------------------------------------
-- 7. RLS, grants, realtime, cron
------------------------------------------------------------------------------
do $$ declare t text; begin
 foreach t in array array['platform_events','platform_notifications','platform_notification_reads','platform_requests','platform_request_notes',
   'platform_usage_daily','platform_school_limits','platform_payments','platform_payment_webhook_events','platform_discounts',
   'platform_email_templates','platform_email_logs','platform_integrations','platform_service_health','platform_dependency_scans',
   'platform_school_locations','platform_collector_cursors'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

grant select on table public.platform_notifications to authenticated;
do $$ begin
 if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'platform_notifications' and policyname = 'platform_admins_read_notifications') then
  create policy platform_admins_read_notifications on public.platform_notifications for select to authenticated using ((select private.platform_can_read_notifications()));
 end if;
 if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'platform_notifications') then
  alter publication supabase_realtime add table public.platform_notifications;
 end if;
end $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname in ('platform_emit','platform_request_created','platform_link_school_request','platform_email_status_event',
     'platform_track_school_tenant','platform_track_student','platform_track_security_event','platform_school_for_path','platform_rollup_usage',
     'platform_notify_from_event','platform_collect','platform_retention','platform_audit_digest','platform_audit_chain','platform_block_changes',
     'platform_guard_admin_account','platform_guard_school_account','platform_request_header','platform_client_ip','platform_need_reason')
 loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
end $$;

do $$ begin
 if exists (select 1 from pg_namespace where nspname = 'cron') then
  if not exists (select 1 from cron.job where jobname = 'radx-platform-collector') then
   perform cron.schedule('radx-platform-collector', '* * * * *', 'select private.platform_collect();');
  end if;
  if not exists (select 1 from cron.job where jobname = 'radx-platform-retention') then
   perform cron.schedule('radx-platform-retention', '17 3 * * *', 'select private.platform_retention();');
  end if;
  if not exists (select 1 from cron.job where jobname = 'radx-platform-health') then
   perform cron.schedule('radx-platform-health', '*/10 * * * *', $job$
    select net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/platform-admin',
     headers := jsonb_build_object('Content-Type','application/json','x-radx-cron-secret',
       (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_cron_secret')),
     body := '{"action":"cron.health"}'::jsonb, timeout_milliseconds := 30000);
   $job$);
  end if;
  if not exists (select 1 from cron.job where jobname = 'radx-platform-email-dispatch') then
   perform cron.schedule('radx-platform-email-dispatch', '*/2 * * * *', $job$
    select net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/platform-admin',
     headers := jsonb_build_object('Content-Type','application/json','x-radx-cron-secret',
       (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_cron_secret')),
     body := '{"action":"cron.emails"}'::jsonb, timeout_milliseconds := 30000)
    where exists (select 1 from public.platform_email_logs where status = 'queued' and next_attempt_at <= now());
   $job$);
  end if;
 end if;
end $$;

------------------------------------------------------------------------------
-- 8. Service-role helpers for the platform-admin Edge Function
------------------------------------------------------------------------------
-- Ends every session (and refresh token) of a platform administrator, e.g. after suspension or a password reset.
create or replace function public.platform_revoke_sessions(p_user uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
 if not exists(select 1 from public.platform_admins where user_id = p_user) then raise exception 'Not a platform administrator'; end if;
 delete from auth.sessions where user_id = p_user;
 get diagnostics v_n = row_count;
 return v_n;
end; $$;

-- Claims queued emails for sending (safe with concurrent workers).
create or replace function public.platform_claim_emails(p_limit integer)
returns setof public.platform_email_logs language sql security definer set search_path = '' as $$
 update public.platform_email_logs e set status = 'sending', attempts = e.attempts + 1, updated_at = now()
 where e.id in (select id from public.platform_email_logs where status = 'queued' and next_attempt_at <= now() order by id limit least(greatest(p_limit,1),50) for update skip locked)
 returning e.*;
$$;

do $$ declare f text; begin
 foreach f in array array['platform_revoke_sessions(uuid)','platform_claim_emails(integer)'] loop
  execute format('revoke all on function public.%s from public, anon, authenticated', f);
  execute format('grant execute on function public.%s to service_role', f);
 end loop;
end $$;
