-- Teacher QR attendance portal: per-standard attendance sessions.
-- Every standard takes MORNING and AFTERNOON attendance. A standard that runs
-- special classes takes four: SPECIAL_MORNING, MORNING, AFTERNOON, SPECIAL_EVENING.

-- 1. Widen the session checks on both attendance tables.
do $$ declare c record; begin
  for c in select conname from pg_constraint
    where conrelid = 'public.school_attendance_sessions'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%session_code%'
  loop execute format('alter table public.school_attendance_sessions drop constraint %I', c.conname); end loop;
  for c in select conname from pg_constraint
    where conrelid = 'public.school_teacher_attendance'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%session_code%'
  loop execute format('alter table public.school_teacher_attendance drop constraint %I', c.conname); end loop;
end $$;
alter table public.school_attendance_sessions add constraint school_attendance_sessions_session_code_check
  check (session_code in ('SPECIAL_MORNING','MORNING','AFTERNOON','SPECIAL_EVENING'));
alter table public.school_teacher_attendance add constraint school_teacher_attendance_session_code_check
  check (session_code in ('SPECIAL_MORNING','MORNING','AFTERNOON','SPECIAL_EVENING'));

-- 2. Which standards run special classes.
create table if not exists public.school_standard_attendance_settings (
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  standard_name text not null,
  special_classes boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (school_id, standard_name)
);
alter table public.school_standard_attendance_settings enable row level security;

drop policy if exists "School admins manage attendance session settings" on public.school_standard_attendance_settings;
create policy "School admins manage attendance session settings" on public.school_standard_attendance_settings
  for all to authenticated
  using (exists (select 1 from public.school_tenants t where t.school_id = school_standard_attendance_settings.school_id and t.admin_user_id = (select auth.uid())))
  with check (exists (select 1 from public.school_tenants t where t.school_id = school_standard_attendance_settings.school_id and t.admin_user_id = (select auth.uid())));

drop policy if exists "School members read attendance session settings" on public.school_standard_attendance_settings;
create policy "School members read attendance session settings" on public.school_standard_attendance_settings
  for select to authenticated
  using (exists (select 1 from public.school_user_roles r where r.school_id = school_standard_attendance_settings.school_id and r.user_id = (select auth.uid()) and r.status = 'active'));

-- 3. Sessions a standard may take, in day order.
create or replace function public.school_attendance_sessions_for(p_school_id text, p_standard_name text)
returns text[] language sql stable security definer set search_path = '' as $$
  select case when coalesce((select s.special_classes from public.school_standard_attendance_settings s
                              where s.school_id = p_school_id and s.standard_name = p_standard_name), false)
    then array['SPECIAL_MORNING','MORNING','AFTERNOON','SPECIAL_EVENING']
    else array['MORNING','AFTERNOON'] end;
$$;
revoke all on function public.school_attendance_sessions_for(text, text) from public, anon;
grant execute on function public.school_attendance_sessions_for(text, text) to authenticated, service_role;

-- 4. Attendance RPCs: accept the standard's own sessions (bodies otherwise unchanged).
create or replace function public.check_in_school_teacher_attendance(p_school_id text, p_attendance_date date, p_session_code text, p_standard_name text, p_section_name text, p_teacher_person_id text)
 returns uuid language plpgsql set search_path to '' as $function$
declare v_id uuid;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
 if not (p_session_code = any(public.school_attendance_sessions_for(p_school_id, p_standard_name))) then raise exception 'Invalid attendance session for this standard'; end if;
 if not exists (
  select 1 from public.school_user_roles r
  join public.school_teacher_class_assignments a
   on a.school_id=r.school_id and a.teacher_person_id=r.person_id
  join public.school_people p
   on p.school_id=r.school_id and p.person_id=r.person_id and p.record_type='Teacher'
  where r.school_id=p_school_id
   and r.user_id=(select auth.uid())
   and r.status='active' and r.role='Teacher'
   and r.person_id=p_teacher_person_id
   and 'Attendance'=any(r.allowed_pages)
   and a.is_active
   and a.standard_name=p_standard_name
   and a.section_name=p_section_name
 ) then
  raise exception 'Only an active teacher assigned to this class and section can check in';
 end if;
 insert into public.school_teacher_attendance(
  school_id,attendance_date,session_code,teacher_person_id,
  checked_in_for_standard,checked_in_for_section,checked_in_by
 ) values (
  p_school_id,p_attendance_date,p_session_code,p_teacher_person_id,
  p_standard_name,p_section_name,(select auth.uid())
 ) on conflict (school_id,attendance_date,session_code,teacher_person_id) do nothing;
 select id into v_id from public.school_teacher_attendance
 where school_id=p_school_id and attendance_date=p_attendance_date
  and session_code=p_session_code and teacher_person_id=p_teacher_person_id;
 return v_id;
end;
$function$;

create or replace function public.submit_school_attendance(p_school_id text, p_attendance_date date, p_session_code text, p_standard_name text, p_section_name text, p_teacher_person_id text, p_marks jsonb, p_location_lat double precision default null, p_location_lng double precision default null, p_location_accuracy_m double precision default null)
 returns uuid language plpgsql set search_path to '' as $function$
declare
 v_session_id uuid;
 v_mark_count integer;
 v_student_count integer;
 v_is_assigned boolean;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;

 select exists(
  select 1 from public.school_user_roles r
  join public.school_teacher_class_assignments a
   on a.school_id=r.school_id and a.teacher_person_id=r.person_id
  where r.school_id=p_school_id
   and r.user_id=(select auth.uid())
   and r.status='active' and r.role='Teacher'
   and r.person_id=p_teacher_person_id
   and 'Attendance'=any(r.allowed_pages)
   and a.is_active and a.standard_name=p_standard_name
   and a.section_name=p_section_name
 ) into v_is_assigned;
 if not v_is_assigned then
  raise exception 'Only an active teacher assigned to this class and section can submit attendance';
 end if;
 if not (p_session_code = any(public.school_attendance_sessions_for(p_school_id, p_standard_name))) then raise exception 'Invalid attendance session for this standard'; end if;
 if not exists (
  select 1 from public.school_teacher_attendance t
  where t.school_id=p_school_id and t.attendance_date=p_attendance_date
   and t.session_code=p_session_code and t.teacher_person_id=p_teacher_person_id
   and t.checked_in_by=(select auth.uid()) and t.attendance_status='PRESENT'
 ) then raise exception 'Teacher check-in is required before submitting student attendance'; end if;
 if p_marks is null or jsonb_typeof(p_marks)<>'array' or jsonb_array_length(p_marks)=0 then raise exception 'Attendance marks are required'; end if;
 if not exists(select 1 from public.school_people p where p.school_id=p_school_id and p.person_id=p_teacher_person_id and p.record_type='Teacher') then raise exception 'Teacher record not found for this school'; end if;

 select count(*) into v_mark_count from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text);
 if v_mark_count<>jsonb_array_length(p_marks) then raise exception 'Invalid attendance payload'; end if;
 if exists(select 1 from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text) where m.student_person_id is null or m.attendance_status not in ('PRESENT','ABSENT')) then raise exception 'Invalid student attendance status'; end if;

 select count(*) into v_student_count
 from public.school_people p
 join jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text)
  on m.student_person_id=p.person_id
 where p.school_id=p_school_id and p.record_type='Student'
  and p.details->>'joining_standard'=p_standard_name
  and p.details->>'section'=p_section_name;
 if v_student_count<>v_mark_count then raise exception 'One or more students do not belong to this standard and section'; end if;

 insert into public.school_attendance_sessions(
  school_id,attendance_date,session_code,standard_name,section_name,teacher_person_id,submitted_by,
  location_lat,location_lng,location_accuracy_m
 ) values (
  p_school_id,p_attendance_date,p_session_code,p_standard_name,p_section_name,p_teacher_person_id,(select auth.uid()),
  p_location_lat,p_location_lng,p_location_accuracy_m
 ) returning id into v_session_id;

 insert into public.school_attendance_marks(school_id,session_id,student_person_id,attendance_status)
 select p_school_id,v_session_id,m.student_person_id,m.attendance_status
 from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text);
 return v_session_id;
end;
$function$;

create or replace function public.submit_school_attendance_qr(p_school_id text, p_attendance_date date, p_session_code text, p_standard_name text, p_section_name text, p_teacher_person_id text, p_marks jsonb, p_location_lat double precision default null, p_location_lng double precision default null, p_location_accuracy_m double precision default null)
 returns uuid language plpgsql set search_path to '' as $function$
declare v_session_id uuid; v_mark_count integer; v_student_count integer;
begin
 if not (p_session_code = any(public.school_attendance_sessions_for(p_school_id, p_standard_name))) then raise exception 'Invalid attendance session for this standard'; end if;
 if not exists (
  select 1 from public.school_teacher_attendance t
  join public.school_teacher_class_assignments a
   on a.school_id=t.school_id and a.teacher_person_id=t.teacher_person_id
   and a.standard_name=t.checked_in_for_standard and a.section_name=t.checked_in_for_section
  where t.school_id=p_school_id and t.attendance_date=p_attendance_date
   and t.session_code=p_session_code and t.teacher_person_id=p_teacher_person_id
   and t.checked_in_for_standard=p_standard_name and t.checked_in_for_section=p_section_name
   and t.attendance_status='PRESENT' and a.is_active
 ) then raise exception 'Teacher check-in is required before submitting student attendance'; end if;
 if not exists (
  select 1 from public.school_people p where p.school_id=p_school_id
   and p.person_id=p_teacher_person_id and p.record_type='Teacher'
 ) then raise exception 'Teacher record not found'; end if;
 if p_marks is null or jsonb_typeof(p_marks)<>'array' or jsonb_array_length(p_marks)=0 then raise exception 'Attendance marks are required'; end if;
 select count(*) into v_mark_count from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text);
 if v_mark_count<>jsonb_array_length(p_marks) then raise exception 'Invalid attendance payload'; end if;
 if exists(select 1 from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text)
  where m.student_person_id is null or m.attendance_status not in ('PRESENT','ABSENT')) then raise exception 'Invalid student attendance status'; end if;
 select count(*) into v_student_count
 from public.school_people p
 join jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text)
  on m.student_person_id=p.person_id
 where p.school_id=p_school_id and p.record_type='Student'
  and p.details->>'joining_standard'=p_standard_name
  and p.details->>'section'=p_section_name;
 if v_student_count<>v_mark_count then raise exception 'One or more students do not belong to this standard and section'; end if;
 insert into public.school_attendance_sessions(
  school_id,attendance_date,session_code,standard_name,section_name,teacher_person_id,submitted_by,
  location_lat,location_lng,location_accuracy_m
 ) values (
  p_school_id,p_attendance_date,p_session_code,p_standard_name,p_section_name,p_teacher_person_id,null,
  p_location_lat,p_location_lng,p_location_accuracy_m
 ) returning id into v_session_id;
 insert into public.school_attendance_marks(school_id,session_id,student_person_id,attendance_status)
 select p_school_id,v_session_id,m.student_person_id,m.attendance_status
 from jsonb_to_recordset(p_marks) as m(student_person_id text,attendance_status text);
 return v_session_id;
end;
$function$;
