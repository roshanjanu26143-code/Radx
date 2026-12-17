-- Minimal Supabase + Acadamix exam objects (shapes match production) to run the exam seating migration on scratch Postgres 16.
do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; end if; end $$;
create extension if not exists pgcrypto;
create schema auth; create schema private;
grant usage on schema public, auth to anon, authenticated, service_role;
grant usage on schema private to authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table public.school_tenants(school_id text primary key, school_name text, admin_user_id uuid);
create table public.school_people(school_id text references public.school_tenants, person_id text, full_name text, record_type text, details jsonb default '{}', primary key(school_id, person_id));
create table public.school_audit_logs(id bigserial, school_id text, actor_user_id uuid, action text, module text, entity_type text, entity_id text, details jsonb, result text, request_token text);
create table public.school_exam_schedules(id uuid primary key default gen_random_uuid(), school_id text not null, academic_year text not null, exam_name text not null, standard_name text not null, section_name text not null, subject_name text not null, exam_date date not null, start_time time, end_time time, unique(school_id, id));
create table public.school_exam_rooms(id uuid primary key default gen_random_uuid(), school_id text not null, room_name text not null, capacity int not null check (capacity > 0), is_active bool not null default true, bench_layout jsonb not null default '[]', floor_number int not null default 0, wing_side text not null default 'North Side', unique(school_id, id), unique(school_id, room_name));
create table public.school_exam_seat_assignments(id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants on delete cascade, exam_schedule_id uuid not null, student_person_id text not null, room_id uuid not null, exam_date date not null, start_time time not null, end_time time not null, bench_number int not null check (bench_number > 0), seat_number int not null check (seat_number > 0), created_by uuid, created_at timestamptz not null default now(),
  constraint school_exam_seat_room_fk foreign key (school_id, room_id) references public.school_exam_rooms(school_id, id) on delete restrict,
  constraint school_exam_seat_schedule_fk foreign key (school_id, exam_schedule_id) references public.school_exam_schedules(school_id, id) on delete cascade,
  constraint school_exam_seat_student_fk foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on delete cascade,
  constraint school_exam_seat_unique_place unique (school_id, room_id, exam_date, start_time, end_time, bench_number, seat_number),
  constraint school_exam_seat_unique_student unique (school_id, exam_schedule_id, student_person_id));
create table public.school_exam_room_duties(id uuid primary key default gen_random_uuid(), school_id text not null, room_id uuid not null, exam_date date not null, start_time time not null, end_time time not null, exam_name text not null, invigilator_person_id text, standard_coordinator_person_id text, exam_supervisor_person_id text, rounds_staff_person_id text, cleaner_person_id text, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(school_id, room_id, exam_date, start_time, end_time));
create function private.can_manage_exam_schedule(p_school_id text) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.school_tenants t where t.school_id=p_school_id and t.admin_user_id=(select auth.uid())) $$;
create function private.write_audit(p_school_id text, p_action text, p_module text, p_entity_type text, p_entity_id text, p_details jsonb, p_result text default 'success', p_request_token text default null) returns void language sql security definer set search_path='' as $$ insert into public.school_audit_logs(school_id,actor_user_id,action,module,entity_type,entity_id,details,result,request_token) values(p_school_id,(select auth.uid()),p_action,p_module,p_entity_type,p_entity_id,coalesce(p_details,'{}'),coalesce(p_result,'success'),p_request_token) $$;
alter table public.school_exam_seat_assignments enable row level security;
create policy "Exam managers manage seat assignments" on public.school_exam_seat_assignments for all using (private.can_manage_exam_schedule(school_id)) with check (private.can_manage_exam_schedule(school_id));
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema private to authenticated;
