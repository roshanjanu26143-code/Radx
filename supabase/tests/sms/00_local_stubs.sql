-- Minimal stand-ins for Supabase + existing Acadamix objects so the SMS migration can be tested on plain Postgres.
-- NOT a migration. Used only by supabase/tests/sms/run.sh against a throwaway local database.
do $$ begin
 if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create extension if not exists pgcrypto;
create schema auth; create schema vault; create schema cron; create schema net; create schema private;
grant usage on schema public, private, auth to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant execute on function auth.uid() to public;

create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as
$$ insert into vault.secrets(name, description, secret) values (new_name, new_description, new_secret) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as
$$ update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name) where id = secret_id $$;
create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret from vault.secrets;

create table cron.job(jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n,s,c); select 1::bigint $$;

create table public.school_tenants(school_id text primary key, school_name text not null, school_short_name text, admin_user_id uuid);
create table public.school_audit_logs(id bigserial primary key, school_id text, actor_user_id uuid, action text, module text, entity_type text, entity_id text, details jsonb, result text, request_token text, created_at timestamptz default now());
create function private.is_school_admin(p_school_id text) returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = (select auth.uid())) $$;
grant execute on function private.is_school_admin(text) to authenticated;
create function private.write_audit(p_school_id text, p_action text, p_module text, p_entity_type text, p_entity_id text, p_details jsonb, p_result text default 'success', p_request_token text default null)
returns void language sql security definer set search_path='' as
$$ insert into public.school_audit_logs(school_id, actor_user_id, action, module, entity_type, entity_id, details, result) values (p_school_id, auth.uid(), p_action, p_module, p_entity_type, p_entity_id, p_details, p_result) $$;

create table public.school_people(id uuid primary key default gen_random_uuid(), school_id text not null, person_id text not null, record_type text not null, full_name text, details jsonb not null default '{}', created_by uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.school_attendance_sessions(id uuid primary key default gen_random_uuid(), school_id text, attendance_date date, session_code text, standard_name text, section_name text);
create table public.school_attendance_marks(id uuid primary key default gen_random_uuid(), school_id text, session_id uuid, student_person_id text, attendance_status text check (attendance_status in ('PRESENT','ABSENT')), created_at timestamptz default now());
create table public.school_fee_structures(id uuid primary key default gen_random_uuid(), school_id text, academic_year text, standard_name text, fee_name text, amount numeric, due_date date, is_active boolean default true);
create table public.school_fee_payments(id uuid primary key default gen_random_uuid(), school_id text, fee_structure_id uuid, student_person_id text, academic_year text, receipt_number text, paid_amount numeric, payment_method text, paid_on date, created_at timestamptz default now());
create table public.school_exam_schedules(id uuid primary key default gen_random_uuid(), school_id text, academic_year text, exam_name text, standard_name text, section_name text, subject_name text, exam_date date, is_published boolean default false);
create table public.school_transport_routes(id uuid primary key default gen_random_uuid(), school_id text, route_name text, start_point text, end_point text, is_active boolean default true, updated_at timestamptz default now());
create table public.school_transport_allotments(id uuid primary key default gen_random_uuid(), school_id text, student_person_id text, route_id uuid, status text default 'active');
create table public.school_announcements(id uuid primary key default gen_random_uuid(), school_id text, title text);
create table public.school_announcement_deliveries(id uuid primary key default gen_random_uuid(), school_id text, announcement_id uuid, student_person_id text, recipient_name text, recipient_phone text, channel text, status text default 'pending', provider_message_id text, last_error text, sent_at timestamptz);
