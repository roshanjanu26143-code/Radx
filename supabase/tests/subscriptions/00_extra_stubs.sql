-- Extra stand-ins for Acadamix tables the subscription guards attach to. NOT a migration.
create table public.school_design_projects(school_id text primary key, name text default 'x', design jsonb not null default '{}', updated_at timestamptz default now());
create table public.school_exam_seat_assignments(id uuid primary key default gen_random_uuid(), school_id text, student_person_id text);
create table public.school_fee_payments(id uuid primary key default gen_random_uuid(), school_id text, amount numeric);
create table public.sms_provider_accounts(id uuid primary key default gen_random_uuid(), school_id text);
create table public.sms_message_queue(id uuid primary key default gen_random_uuid(), school_id text, message_id uuid);
create table public.ai_documents(id uuid primary key default gen_random_uuid(), school_id text);
alter table storage.objects enable row level security;
create policy up on storage.objects for insert to authenticated with check (private.is_school_admin(split_part(name,'/',1)));
grant usage on schema storage to authenticated; grant insert, select on storage.objects to authenticated;
do $$ declare t text; begin foreach t in array array['school_design_projects','school_exam_seat_assignments','school_fee_payments','sms_connections','sms_provider_accounts','ai_documents'] loop
 execute format('alter table public.%I enable row level security', t); execute format('create policy a on public.%I for all to authenticated using (private.is_school_admin(school_id)) with check (private.is_school_admin(school_id))', t);
 execute format('grant select, insert, update on public.%I to authenticated', t); end loop; end $$;
drop policy admin_all on public.school_people;
create policy admin_all on public.school_people for all to authenticated using (private.is_school_admin(school_id)) with check (private.is_school_admin(school_id));
grant update on public.school_people to authenticated;
alter table public.school_tenants add constraint school_tenants_plan_code_check check (plan_code is null or plan_code in ('BASIC','PRO','PREMIUM','CUSTOM'));
alter table public.school_tenants add constraint school_tenants_plan_status_check check (plan_status in ('setup_pending','trial','pending_payment','expired','active'));
create function public.ai_internal_check_quota(p_school_id text, p_user_id uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select '{"allowed":true,"reason":null,"max_output_tokens":1000}'::jsonb $$;
alter default privileges in schema public grant all on tables to service_role; grant all on all tables in schema public to service_role;
