-- Minimal stand-ins for Supabase + existing Acadamix objects so the Control Center migrations can be tested on plain Postgres.
-- NOT a migration. Used only by supabase/tests/control-center/run.sh against a throwaway local database.
do $$ begin
 if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema extensions; create extension pgcrypto with schema extensions;
create schema auth; create schema vault; create schema cron; create schema net; create schema private; create schema storage; create schema supabase_migrations;
grant usage on schema public, private, auth, extensions to anon, authenticated, service_role;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now(), last_sign_in_at timestamptz,
  email_confirmed_at timestamptz, confirmation_sent_at timestamptz, recovery_sent_at timestamptz, email_change_sent_at timestamptz, banned_until timestamptz);
create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid, created_at timestamptz default now(), updated_at timestamptz, refreshed_at timestamp);
create table auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid, status text);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true),'')::json->>'sub')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
grant execute on function auth.uid(), auth.jwt() to public;

create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as
$$ insert into vault.secrets(name, description, secret) values (new_name, new_description, new_secret) returning id $$;
create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret from vault.secrets;

create table cron.job(jobid bigserial, jobname text primary key, schedule text, command text, active boolean default true);
create table cron.job_run_details(jobid bigint, status text, start_time timestamptz, return_message text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (n,s,c); select 1::bigint $$;
create table supabase_migrations.schema_migrations(version text, name text);

create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz);

create table private.company_admin_members(user_id uuid primary key, role text, status text);
create table public.school_tenants(id uuid default gen_random_uuid(), admin_user_id uuid, school_id text primary key, school_name text not null, admin_email text, school_logo_url text,
  created_at timestamptz default now(), address_line_1 text, address_line_2 text, pincode text, city_town text, state text, school_started_year int, student_strength int, bus_count int,
  staff_count int, teacher_count int, plan_code text, plan_status text default 'trial', plan_selected_at timestamptz, trial_started_at timestamptz, trial_ends_at timestamptz,
  registration_number text, school_short_name text, school_logo_path text, subscription_started_at timestamptz, subscription_ends_at timestamptz, storage_extra_bytes bigint not null default 0);
alter table public.school_tenants enable row level security;
create policy own on public.school_tenants for select to authenticated using (admin_user_id = auth.uid());
grant select on public.school_tenants to authenticated;
create table public.school_user_roles(id uuid primary key default gen_random_uuid(), school_id text, user_id uuid, email text, role text, allowed_pages text[], status text default 'active',
  created_at timestamptz default now(), person_id text, must_change_password boolean default false);
create table public.school_people(id uuid primary key default gen_random_uuid(), school_id text not null, person_id text not null, record_type text not null, full_name text,
  details jsonb not null default '{}', created_by uuid, created_at timestamptz default now(), updated_at timestamptz default now());
alter table public.school_people enable row level security;
create policy admin_all on public.school_people for all to authenticated using (true) with check (true);
grant select, insert on public.school_people to authenticated;
create table public.school_audit_logs(id bigserial primary key, school_id text, actor_user_id uuid, actor_email text, action text, entity_type text, entity_id text, details jsonb,
  created_at timestamptz default now(), module text, result text, request_token text);
create function private.is_school_admin(p_school_id text) returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = (select auth.uid())) $$;
create function private.write_audit(p_school_id text, p_action text, p_module text, p_entity_type text, p_entity_id text, p_details jsonb, p_result text default 'success', p_request_token text default null)
returns void language sql security definer set search_path='' as
$$ insert into public.school_audit_logs(school_id, actor_user_id, action, module, entity_type, entity_id, details, result, request_token) values (p_school_id, auth.uid(), p_action, p_module, p_entity_type, p_entity_id, p_details, p_result, p_request_token) $$;
create function private.new_request_token(p_prefix text) returns text language sql volatile set search_path = '' as $$
 select p_prefix||'-'||to_char(now(),'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)); $$;
create function private.is_company_admin() returns boolean language sql stable security definer set search_path = '' as $$ select false $$;

create table public.acadamix_plan_catalog(plan_code text primary key, display_name text, description text, price_inr numeric, billing_period text, trial_days int,
  storage_limit_bytes bigint, user_limit int, features text[] default '{}', restricted_after_expiry text[], sort_order int default 0, updated_at timestamptz);
insert into public.acadamix_plan_catalog(plan_code, display_name, sort_order) values ('BASIC','Basic',1),('PRO','Pro',2),('PREMIUM','Premium',3),('CUSTOM','Custom',4);
create table public.acadamix_storage_packages(id uuid primary key default gen_random_uuid(), package_code text unique, display_name text, extra_bytes bigint, price_inr numeric,
  billing_period text, is_active boolean default true, sort_order int default 0, created_at timestamptz default now());
create table public.school_registration_change_requests(id uuid primary key default gen_random_uuid(), school_id text, request_token text, current_registration_number text,
  requested_registration_number text, reason text, attachments jsonb default '[]', status text default 'submitted', reviewer_note text, reviewed_by uuid, reviewed_at timestamptz,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table public.school_subscription_requests(id uuid primary key default gen_random_uuid(), school_id text, request_token text, request_type text, storage_package_id uuid,
  requested_plan_code text, extra_bytes bigint, quoted_price_inr numeric, billing_period text, status text default 'pending', confirmed_by uuid, confirmed_at timestamptz,
  reviewer_note text, reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz default now());
create function public.review_subscription_request(p_request_id uuid, p_decision text, p_note text default null) returns public.school_subscription_requests
language plpgsql security definer set search_path = '' as $$ declare v public.school_subscription_requests; begin
 if not private.is_company_admin() then raise exception 'Only authorised Acadamix reviewers can review this request'; end if;
 update public.school_subscription_requests set status = p_decision, reviewer_note = p_note, reviewed_by = auth.uid(), reviewed_at = now() where id = p_request_id returning * into v;
 if p_decision = 'approved' and v.request_type = 'storage_upgrade' then update public.school_tenants set storage_extra_bytes = storage_extra_bytes + coalesce(v.extra_bytes,0) where school_id = v.school_id; end if;
 return v; end; $$;
create function public.review_registration_change_request(p_request_id uuid, p_decision text, p_note text default null) returns public.school_registration_change_requests
language plpgsql security definer set search_path = '' as $$ declare v public.school_registration_change_requests; begin
 if not private.is_company_admin() then raise exception 'Only authorised Acadamix reviewers can review this request'; end if;
 update public.school_registration_change_requests set status = p_decision, reviewer_note = p_note where id = p_request_id returning * into v; return v; end; $$;

create table public.ai_usage_logs(id bigserial primary key, school_id text, user_id uuid, conversation_id uuid, request_kind text, provider text, model text, input_tokens int, output_tokens int,
  cache_read_tokens int, tool_calls int, latency_ms int, status text, error_code text, estimated_cost_usd numeric, created_at timestamptz default now());
create table public.ai_platform_settings(id boolean primary key default true, service_enabled boolean default true, chat_effort text, max_output_tokens int, default_daily_request_limit int,
  default_monthly_token_limit bigint, per_user_minute_limit int, max_document_bytes int, max_documents_per_school int, usage_alert_percent int, data_processing_notice text, updated_by uuid, updated_at timestamptz);
insert into public.ai_platform_settings default values;
create table public.ai_platform_models(id uuid primary key default gen_random_uuid(), purpose text, provider text, model_id text, display_name text, priority int, is_enabled boolean,
  input_cost_per_mtok numeric, output_cost_per_mtok numeric, notes text, updated_by uuid, updated_at timestamptz);
create table public.ai_service_health(component text primary key, status text, latency_ms int, detail text, checked_at timestamptz default now());
create table public.ai_school_settings(school_id text primary key, status text, activated_at timestamptz, daily_request_limit int, monthly_token_limit bigint, suspended_reason text,
  last_verification jsonb, updated_at timestamptz);
create table public.ai_conversations(id uuid primary key default gen_random_uuid(), school_id text);
create table public.ai_messages(id uuid primary key default gen_random_uuid(), school_id text, conversation_id uuid, role text, content text, status text, input_tokens int, output_tokens int, created_at timestamptz default now());
create table public.sms_message_logs(id uuid primary key default gen_random_uuid(), school_id text, provider text, status text, failure_reason text, failure_code text, queued_at timestamptz default now(), failed_at timestamptz);
create table public.sms_usage(school_id text, month date, queued int default 0, submitted int default 0, delivered int default 0, failed int default 0);
create table public.sms_connections(school_id text primary key, status text, status_detail text, last_verified_at timestamptz, last_test_status text, balance numeric, monthly_limit int, is_simulated boolean);
create table public.school_bus_gps_devices(id uuid primary key default gen_random_uuid(), school_id text, provider_name text, device_label text, status text, last_seen_at timestamptz, integration_mode text);
create table public.school_announcement_deliveries(id uuid primary key default gen_random_uuid(), school_id text, channel text, status text);
