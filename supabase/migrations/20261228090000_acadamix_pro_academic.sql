-- Acadamix pro upgrade, part 1: page rights, permanent standard QR, exam lifecycle, marks, seating link, allotment and announcements.
-- Additive and safe to run again. No existing row is deleted.
begin;

------------------------------------------------------------------------------
-- 1. Page rights. Older rules check other names than the menu grants ("Exam Schedules" / "Exam Schedule"), so staff with a page were
--    refused by the database. The menu name is stored as before and the matching rule names are kept next to it.
------------------------------------------------------------------------------
create or replace function private.role_page_rules()
returns table(page text, rule text) language sql immutable set search_path = '' as $$
 values ('Exam Schedule','Exam Schedules'), ('Student Performance','Performance'), ('Student Performance','Student Results'),
  ('Standards','Standard'), ('Students','Students Data'), ('Bus Students','Allotment');
$$;
-- p_adopt: turn an old rule name that stands alone into its menu page first (used once, for rows saved before this update)
create or replace function private.role_pages(p_pages text[], p_adopt boolean default false)
returns text[] language sql immutable set search_path = '' as $$
 with given as (select distinct btrim(p) p from unnest(coalesce(p_pages,'{}')) p),
 pages as (
  select p from given where p not in (select rule from private.role_page_rules())
  union select r.page from private.role_page_rules() r join given g on g.p = r.rule where p_adopt)
 select coalesce(array_agg(p order by p), '{}') from (select p from pages union select r.rule from private.role_page_rules() r join pages on pages.p = r.page) x;
$$;
create or replace function private.apply_role_page_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.role <> 'Teacher' then new.allowed_pages := private.role_pages(new.allowed_pages); end if;
 return new;
end; $$;
revoke all on function private.role_page_rules(), private.role_pages(text[],boolean), private.apply_role_page_rules() from public, anon, authenticated;
update public.school_user_roles set allowed_pages = private.role_pages(allowed_pages, true)
 where role <> 'Teacher' and allowed_pages is distinct from private.role_pages(allowed_pages, true);
create or replace trigger a_school_user_roles_page_rules before insert or update of allowed_pages, role on public.school_user_roles
 for each row execute function private.apply_role_page_rules();

-- An active, non-teacher account of this school that holds one of these pages, or the school Admin.
create or replace function private.has_page(p_school_id text, p_pages text[])
returns boolean language sql stable security definer set search_path = '' as $$
 select private.is_school_admin(p_school_id) or (not private.school_is_suspended(p_school_id) and exists (
  select 1 from public.school_user_roles r where r.school_id = p_school_id and r.user_id = (select auth.uid()) and r.status = 'active'
   and r.role <> 'Teacher' and r.allowed_pages && p_pages));
$$;
revoke all on function private.has_page(text,text[]) from public, anon;
grant execute on function private.has_page(text,text[]) to authenticated;

drop policy if exists "Attendance report users read sessions" on public.school_attendance_sessions;
create policy "Attendance report users read sessions" on public.school_attendance_sessions for select to authenticated using (private.has_page(school_id, array['Attendance Reports','Attendance']));
drop policy if exists "Attendance report users read marks" on public.school_attendance_marks;
create policy "Attendance report users read marks" on public.school_attendance_marks for select to authenticated using (private.has_page(school_id, array['Attendance Reports','Attendance']));
drop policy if exists "Attendance report users read teacher check-ins" on public.school_teacher_attendance;
create policy "Attendance report users read teacher check-ins" on public.school_teacher_attendance for select to authenticated using (private.has_page(school_id, array['Attendance Reports','Attendance']));
drop policy if exists "Page users read the people they work with" on public.school_people;
create policy "Page users read the people they work with" on public.school_people for select to authenticated using (
 (record_type = 'Student' and private.has_page(school_id, array['Attendance Reports','Attendance','Finance','Fees','Pending Fees']))
 or (record_type in ('Teacher','Staff') and private.has_page(school_id, array['Attendance Reports','Attendance','Fees','Finance']))
 or (record_type = 'Driver & Cleaner' and private.has_page(school_id, array['Live tracking'])));
drop policy if exists "Page users read teacher allotments" on public.school_teacher_class_assignments;
create policy "Page users read teacher allotments" on public.school_teacher_class_assignments for select to authenticated using (private.has_page(school_id, array['Attendance Reports','Attendance','Exam Schedules','Seat Allotment']));

------------------------------------------------------------------------------
-- 2. One permanent QR for each standard. The row id is its permanent identity.
------------------------------------------------------------------------------
create or replace function private.guard_standard_qr()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if tg_op = 'DELETE' then
  if exists (select 1 from public.school_tenants t where t.school_id = old.school_id) then raise exception 'The QR code of a standard is permanent and cannot be removed'; end if;
  return old;
 end if;
 if new.id is distinct from old.id or new.school_id is distinct from old.school_id or new.qr_token is distinct from old.qr_token
    or new.standard_name is distinct from old.standard_name or (old.is_active and not new.is_active) then
  raise exception 'The QR code of a standard is permanent and cannot be changed';
 end if;
 return new;
end; $$;
revoke all on function private.guard_standard_qr() from public, anon, authenticated;
create or replace trigger guard_standard_qr before update or delete on public.school_classroom_qr for each row execute function private.guard_standard_qr();

drop policy if exists "Page users read standard QR" on public.school_classroom_qr;
create policy "Page users read standard QR" on public.school_classroom_qr for select to authenticated using (private.has_page(school_id, array['Standard','Timetable','Attendance']));

-- Gives a QR to each standard that has none, and returns them all. Existing codes are never touched.
create or replace function public.ensure_standard_qr(p_school_id text, p_standards text[])
returns table(id uuid, standard_name text, qr_token text, created_at timestamptz) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
 if not private.has_page(p_school_id, array['Standard','Timetable','Attendance']) then raise exception 'You do not have access to standard QR codes'; end if;
 if coalesce(array_length(p_standards,1),0) > 40 then raise exception 'Too many standards'; end if;
 insert into public.school_classroom_qr(school_id, standard_name)
 select p_school_id, s from (select distinct btrim(x) s from unnest(coalesce(p_standards,'{}')) x) y where length(s) between 1 and 60
 on conflict (school_id, standard_name) do nothing;
 return query select q.id, q.standard_name::text, q.qr_token::text, q.created_at from public.school_classroom_qr q where q.school_id = p_school_id order by q.standard_name;
end; $$;
revoke all on function public.ensure_standard_qr(text,text[]) from public, anon;
grant execute on function public.ensure_standard_qr(text,text[]) to authenticated;

------------------------------------------------------------------------------
-- 3. Examinations: one record for each exam, with draft and published states. Papers stay in school_exam_schedules.
--    school_exam_schedules.is_published keeps its old meaning in the data: the marks of that paper are submitted and locked.
------------------------------------------------------------------------------
create table if not exists public.school_exams (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on delete cascade,
 academic_year text not null check (academic_year ~ '^20[0-9]{2}-[0-9]{2}$'),
 exam_name text not null check (length(btrim(exam_name)) between 2 and 120),
 exam_type text not null default 'Other' check (exam_type in ('Unit Test','Monthly Test','Quarterly','Half Yearly','Annual','Pre-Board','Practical','Other')),
 start_date date not null, end_date date not null,
 classes jsonb not null default '[]', instructions text check (length(instructions) <= 4000),
 status text not null default 'draft' check (status in ('draft','published')),
 published_at timestamptz, published_by uuid, reopened_at timestamptz, reopen_reason text,
 created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (school_id, academic_year, exam_name), unique (school_id, id), check (end_date >= start_date)
);
alter table public.school_exams enable row level security;
revoke all on public.school_exams from anon, authenticated; grant select on public.school_exams to authenticated; grant all on public.school_exams to service_role;
drop policy if exists "Exam users read exams" on public.school_exams;
create policy "Exam users read exams" on public.school_exams for select to authenticated using (private.has_page(school_id, array['Exam Schedules','Seat Allotment','Marks Entry','Performance']));

alter table public.school_exam_schedules add column if not exists exam_id uuid,
 add column if not exists marks_submitted_at timestamptz, add column if not exists marks_submitted_by uuid;
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'school_exam_schedules_exam_fk') then
  alter table public.school_exam_schedules add constraint school_exam_schedules_exam_fk foreign key (school_id, exam_id) references public.school_exams(school_id, id);
 end if;
end $$;
create index if not exists school_exam_schedules_exam_idx on public.school_exam_schedules(school_id, exam_id);

-- Exams made before this update. One that already has marks, seats or results counts as published, so that work continues.
insert into public.school_exams(school_id, academic_year, exam_name, start_date, end_date, classes, instructions, status, published_at, created_by, created_at)
select s.school_id, s.academic_year, s.exam_name, min(s.exam_date), max(s.exam_date),
 (select jsonb_agg(distinct jsonb_build_object('standard', c.standard_name, 'section', c.section_name)) from public.school_exam_schedules c where c.school_id = s.school_id and c.academic_year = s.academic_year and c.exam_name = s.exam_name),
 max(s.instructions),
 case when bool_or(s.is_published or exists (select 1 from public.school_exam_marks m where m.exam_schedule_id = s.id) or exists (select 1 from public.school_exam_seat_assignments a where a.exam_schedule_id = s.id)) then 'published' else 'draft' end,
 case when bool_or(s.is_published or exists (select 1 from public.school_exam_marks m where m.exam_schedule_id = s.id) or exists (select 1 from public.school_exam_seat_assignments a where a.exam_schedule_id = s.id)) then now() end,
 null, min(s.created_at)
from public.school_exam_schedules s
where s.exam_id is null and s.academic_year ~ '^20[0-9]{2}-[0-9]{2}$' and length(btrim(s.exam_name)) between 2 and 120 and exists (select 1 from public.school_tenants t where t.school_id = s.school_id)
group by 1, 2, 3 on conflict (school_id, academic_year, exam_name) do nothing;
-- the plan guard counts these as writes by RADX, not by the school
update public.school_exam_schedules s set exam_id = e.id from public.school_exams e
 where s.exam_id is null and e.school_id = s.school_id and e.academic_year = s.academic_year and e.exam_name = s.exam_name;

-- All problems that stop publishing. The same list is shown on screen.
create or replace function private.exam_problems(p_exam public.school_exams)
returns jsonb language sql stable security definer set search_path = '' as $$
 with p as (select s.* from public.school_exam_schedules s where s.school_id = p_exam.school_id and s.exam_id = p_exam.id),
 x as (
  select 1 o, 'empty' kind, 'Add at least one paper.' message, null::uuid paper, null::uuid other where not exists (select 1 from p)
  union all select 2, 'time', p.subject_name||' for '||p.standard_name||' '||p.section_name||' has no start or end time.', p.id, null from p where p.start_time is null or p.end_time is null
  union all select 3, 'date', p.subject_name||' for '||p.standard_name||' '||p.section_name||' is on '||to_char(p.exam_date,'DD Mon YYYY')||', outside the exam dates.', p.id, null from p where p.exam_date not between p_exam.start_date and p_exam.end_date
  union all select 4, 'overlap', a.standard_name||' '||a.section_name||' has '||a.subject_name||' and '||b.subject_name||case when b.exam_name <> a.exam_name then ' ('||b.exam_name||')' else '' end||' at the same time on '||to_char(a.exam_date,'DD Mon YYYY')||'.', a.id, b.id
   from p a join public.school_exam_schedules b on b.school_id = a.school_id and b.standard_name = a.standard_name and b.section_name = a.section_name and b.exam_date = a.exam_date and b.id <> a.id
    and a.start_time < b.end_time and b.start_time < a.end_time and (b.exam_id is distinct from a.exam_id or a.id < b.id)
    left join public.school_exams be on be.id = b.exam_id
   where b.exam_id = p_exam.id or be.status = 'published'
 ) select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'message', message, 'paper', paper, 'other', other) order by o, message), '[]') from x;
$$;
revoke all on function private.exam_problems(public.school_exams) from public, anon, authenticated;

create or replace function private.need_exam(p_school_id text, p_exam_id uuid)
returns public.school_exams language plpgsql security definer set search_path = '' as $$
declare v public.school_exams;
begin
 if not private.has_page(p_school_id, array['Exam Schedules']) then raise exception 'You do not have access to change exam schedules'; end if;
 select * into v from public.school_exams where school_id = p_school_id and id = p_exam_id for update;
 if v.id is null then raise exception 'Examination not found'; end if;
 return v;
end; $$;
revoke all on function private.need_exam(text,uuid) from public, anon, authenticated;

create or replace function public.save_school_exam(p_school_id text, p_exam jsonb, p_papers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.school_exams; r record; v_name text := btrim(coalesce(p_exam->>'exam_name','')); v_keep uuid[] := '{}'; v_id uuid; v_start date; v_end date;
begin
 if not private.has_page(p_school_id, array['Exam Schedules']) then raise exception 'You do not have access to change exam schedules'; end if;
 if jsonb_typeof(p_papers) is distinct from 'array' or jsonb_array_length(p_papers) > 2000 then raise exception 'The list of papers is not valid'; end if;
 if length(v_name) not between 2 and 120 then raise exception 'Enter the examination name'; end if;
 if coalesce(p_exam->>'academic_year','') !~ '^20[0-9]{2}-[0-9]{2}$' then raise exception 'Choose the academic year'; end if;
 v_start := nullif(p_exam->>'start_date','')::date; v_end := nullif(p_exam->>'end_date','')::date;
 if v_start is null or v_end is null or v_end < v_start then raise exception 'Enter a start date and an end date that is not before it'; end if;
 if v_end - v_start > 200 then raise exception 'An examination cannot run for more than 200 days'; end if;
 if nullif(p_exam->>'id','') is not null then
  e := private.need_exam(p_school_id, (p_exam->>'id')::uuid);
  if e.status = 'published' then raise exception 'This schedule is published. Reopen it before changing it.'; end if;
 end if;
 if exists (select 1 from public.school_exams x where x.school_id = p_school_id and x.academic_year = p_exam->>'academic_year' and lower(x.exam_name) = lower(v_name) and x.id is distinct from e.id) then
  raise exception 'An examination named % already exists in %', v_name, p_exam->>'academic_year'; end if;
 if e.id is null then
  insert into public.school_exams(school_id, academic_year, exam_name, exam_type, start_date, end_date, classes, instructions)
  values (p_school_id, p_exam->>'academic_year', v_name, coalesce(nullif(p_exam->>'exam_type',''),'Other'), v_start, v_end, coalesce(p_exam->'classes','[]'), nullif(btrim(coalesce(p_exam->>'instructions','')),'')) returning * into e;
 else
  if (e.academic_year, e.exam_name) is distinct from (p_exam->>'academic_year', v_name) and exists (select 1 from public.school_exam_seat_publications s where s.school_id = p_school_id and s.academic_year = e.academic_year and s.exam_name = e.exam_name) then
   raise exception 'This examination has published seating, so its name and academic year cannot change'; end if;
  update public.school_exams set academic_year = p_exam->>'academic_year', exam_name = v_name, exam_type = coalesce(nullif(p_exam->>'exam_type',''),'Other'), start_date = v_start, end_date = v_end,
   classes = coalesce(p_exam->'classes','[]'), instructions = nullif(btrim(coalesce(p_exam->>'instructions','')),''), updated_at = now() where id = e.id returning * into e;
 end if;
 for r in select * from jsonb_to_recordset(p_papers) as x(id uuid, standard text, section text, subject text, exam_date date, start_time time, end_time time, max_marks numeric, pass_marks numeric, instructions text) loop
  if coalesce(btrim(r.standard),'') = '' or coalesce(btrim(r.subject),'') = '' or r.exam_date is null then raise exception 'Every paper needs a standard, a subject and a date'; end if;
  if r.start_time is not null and r.end_time is not null and r.end_time <= r.start_time then raise exception '% for % % must end after it starts', r.subject, r.standard, coalesce(r.section,''); end if;
  if r.end_time - r.start_time not between interval '15 minutes' and interval '10 hours' then raise exception '% for % must last between 15 minutes and 10 hours', r.subject, r.standard; end if;
  if coalesce(r.max_marks,0) <= 0 or coalesce(r.pass_marks,-1) < 0 or r.pass_marks > r.max_marks then raise exception 'Check the maximum and pass marks of % for %', r.subject, r.standard; end if;
  v_id := null;
  select s.id into v_id from public.school_exam_schedules s where s.school_id = p_school_id and s.exam_id = e.id and s.standard_name = btrim(r.standard) and s.section_name = btrim(coalesce(r.section,'')) and s.subject_name = btrim(r.subject);
  if v_id is null then
   insert into public.school_exam_schedules(school_id, exam_id, academic_year, exam_name, standard_name, section_name, subject_name, exam_date, start_time, end_time, duration_minutes, max_marks, pass_marks, instructions, created_by)
   values (p_school_id, e.id, e.academic_year, e.exam_name, btrim(r.standard), btrim(coalesce(r.section,'')), btrim(r.subject), r.exam_date, r.start_time, r.end_time,
    coalesce((extract(epoch from r.end_time - r.start_time)/60)::int, 180), r.max_marks, r.pass_marks, nullif(btrim(coalesce(r.instructions,'')),''), (select auth.uid())) returning id into v_id;
  else
   if v_id = any(v_keep) then raise exception '% is listed twice for % %', r.subject, r.standard, coalesce(r.section,''); end if;
   if exists (select 1 from public.school_exam_marks m where m.exam_schedule_id = v_id and m.marks_obtained > r.max_marks) then raise exception 'Marks above % are already saved for % in % %', r.max_marks, r.subject, r.standard, coalesce(r.section,''); end if;
   update public.school_exam_schedules set academic_year = e.academic_year, exam_name = e.exam_name, exam_date = r.exam_date, start_time = r.start_time, end_time = r.end_time,
    duration_minutes = coalesce((extract(epoch from r.end_time - r.start_time)/60)::int, 180), max_marks = r.max_marks, pass_marks = r.pass_marks, instructions = nullif(btrim(coalesce(r.instructions,'')),''), updated_at = now() where id = v_id;
   -- seats belong to a date and time; a moved paper must be seated again
   delete from public.school_exam_seat_assignments a where a.exam_schedule_id = v_id and (a.exam_date, a.start_time, a.end_time) is distinct from (r.exam_date, r.start_time, r.end_time);
  end if;
  v_keep := array_append(v_keep, v_id);
 end loop;
 if exists (select 1 from public.school_exam_schedules s join public.school_exam_marks m on m.exam_schedule_id = s.id where s.exam_id = e.id and s.id <> all(v_keep)) then
  raise exception 'A paper with saved marks cannot be removed from the schedule'; end if;
 delete from public.school_exam_schedules s where s.exam_id = e.id and s.id <> all(v_keep);
 perform private.write_audit(p_school_id, 'exam_schedule.saved', 'Exam Schedule', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name, 'papers', coalesce(array_length(v_keep,1),0)));
 return jsonb_build_object('id', e.id, 'problems', private.exam_problems(e));
end; $$;

create or replace function public.check_school_exam(p_school_id text, p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin return private.exam_problems(private.need_exam(p_school_id, p_exam_id)); end; $$;

-- The timetable SMS used to wait for the old "published" switch, which means "marks locked" now. It goes out when the schedule is published.
create or replace function private.sms_exam_timetable(p_exam public.school_exams)
returns void language plpgsql security definer set search_path = '' as $$
declare c record; p public.school_people;
begin
 if not private.sms_automation_on(p_exam.school_id, 'academic.exam_timetable') then return; end if;
 for c in select s.standard_name, s.section_name, min(s.exam_date) first_day, min(s.id::text) sid from public.school_exam_schedules s where s.exam_id = p_exam.id group by 1, 2 loop
  for p in select * from public.school_people sp where sp.school_id = p_exam.school_id and sp.record_type = 'Student'
    and coalesce(nullif(sp.details->>'joining_standard',''), sp.details->>'standard') = c.standard_name and (c.section_name = '' or sp.details->>'section' = c.section_name) loop
   perform private.sms_enqueue_student(p_exam.school_id, 'academic.exam_timetable', 'exam.timetable:'||p_exam.academic_year||':'||p_exam.exam_name, p,
    jsonb_build_object('exam_name', p_exam.exam_name, 'exam_date', to_char(c.first_day,'DD-Mon-YYYY')), 'school_exam_schedules', c.sid);
  end loop;
 end loop;
exception when others then raise warning 'sms exam hook: %', sqlerrm;
end; $$;
revoke all on function private.sms_exam_timetable(public.school_exams) from public, anon, authenticated;
drop trigger if exists sms_exam_published on public.school_exam_schedules;

create or replace function public.publish_school_exam(p_school_id text, p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.school_exams; v jsonb;
begin
 e := private.need_exam(p_school_id, p_exam_id);
 if e.status = 'published' then raise exception 'This schedule is already published'; end if;
 perform pg_advisory_xact_lock(hashtextextended('exam:'||p_school_id, 0));
 v := private.exam_problems(e);
 if jsonb_array_length(v) > 0 then return jsonb_build_object('published', false, 'problems', v); end if;
 update public.school_exams set status = 'published', published_at = now(), published_by = (select auth.uid()), updated_at = now() where id = e.id returning * into e;
 perform private.write_audit(p_school_id, 'exam_schedule.published', 'Exam Schedule', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name));
 perform private.sms_exam_timetable(e);
 return jsonb_build_object('published', true, 'problems', '[]'::jsonb);
end; $$;

create or replace function public.reopen_school_exam(p_school_id text, p_exam_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.school_exams;
begin
 e := private.need_exam(p_school_id, p_exam_id);
 if e.status <> 'published' then raise exception 'This schedule is already a draft'; end if;
 if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'Give a reason of at least 5 characters'; end if;
 if exists (select 1 from public.school_exam_schedules s where s.exam_id = e.id and s.is_published) then raise exception 'Marks are already submitted for this examination, so its schedule cannot be reopened'; end if;
 if exists (select 1 from public.school_exam_schedules s where s.exam_id = e.id and private.exam_seating_locked(p_school_id, s.id)) then raise exception 'The seating of this examination is published. Open a seating revision first.'; end if;
 update public.school_exams set status = 'draft', reopened_at = now(), reopen_reason = btrim(p_reason), updated_at = now() where id = e.id;
 perform private.write_audit(p_school_id, 'exam_schedule.reopened', 'Exam Schedule', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name, 'reason', btrim(p_reason)));
end; $$;

create or replace function public.delete_school_exam(p_school_id text, p_exam_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.school_exams;
begin
 e := private.need_exam(p_school_id, p_exam_id);
 if e.status <> 'draft' then raise exception 'Only a draft can be deleted'; end if;
 if exists (select 1 from public.school_exam_schedules s join public.school_exam_marks m on m.exam_schedule_id = s.id where s.exam_id = e.id)
  or exists (select 1 from public.school_exam_seat_publications s where s.school_id = p_school_id and s.academic_year = e.academic_year and s.exam_name = e.exam_name) then
  raise exception 'This examination has saved marks or seating, so it cannot be deleted'; end if;
 delete from public.school_exam_schedules where exam_id = e.id;
 delete from public.school_exams where id = e.id;
 perform private.write_audit(p_school_id, 'exam_schedule.deleted', 'Exam Schedule', 'school_exam', e.id::text, jsonb_build_object('exam', e.exam_name));
end; $$;
revoke all on function public.save_school_exam(text,jsonb,jsonb), public.check_school_exam(text,uuid), public.publish_school_exam(text,uuid), public.reopen_school_exam(text,uuid,text), public.delete_school_exam(text,uuid) from public, anon;
grant execute on function public.save_school_exam(text,jsonb,jsonb), public.check_school_exam(text,uuid), public.publish_school_exam(text,uuid), public.reopen_school_exam(text,uuid,text), public.delete_school_exam(text,uuid) to authenticated;
-- one way in: papers change only through the functions above
revoke insert, update, delete on public.school_exam_schedules from authenticated, anon;

------------------------------------------------------------------------------
-- 4. Marks: draft, submit, correct. Only the Mark Entry page may write.
------------------------------------------------------------------------------
alter table public.school_exam_marks add column if not exists is_absent boolean not null default false;
alter table public.school_exam_marks alter column marks_obtained drop not null;
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'school_exam_marks_absent_check') then
  alter table public.school_exam_marks add constraint school_exam_marks_absent_check check (is_absent = (marks_obtained is null));
 end if;
end $$;

create or replace function private.can_write_exam_marks(p_school_id text, p_exam_schedule_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select (select auth.uid()) is not null and exists (select 1 from public.school_exam_schedules e join public.school_exams x on x.id = e.exam_id and x.status = 'published'
  where e.school_id = p_school_id and e.id = p_exam_schedule_id and not e.is_published and private.has_page(p_school_id, array['Marks Entry']));
$$;

create or replace function public.save_exam_marks(p_school_id text, p_exam_schedule_id uuid, p_marks jsonb, p_submit boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.school_exam_schedules; v_missing integer; v_changes jsonb; v_saved integer;
begin
 if not private.has_page(p_school_id, array['Marks Entry']) then raise exception 'You do not have access to Mark Entry'; end if;
 if jsonb_typeof(p_marks) is distinct from 'array' or jsonb_array_length(p_marks) > 500 then raise exception 'The marks list is not valid'; end if;
 select * into e from public.school_exam_schedules where school_id = p_school_id and id = p_exam_schedule_id for update;
 if e.id is null then raise exception 'Examination paper not found'; end if;
 if not exists (select 1 from public.school_exams x where x.id = e.exam_id and x.status = 'published') then raise exception 'Publish the exam schedule before entering marks'; end if;
 if e.is_published then raise exception 'These marks are submitted. Open a correction before changing them.'; end if;
 create temp table if not exists _marks(student text primary key, marks numeric, absent boolean, remarks text) on commit drop; truncate pg_temp._marks;
 begin
  insert into pg_temp._marks select btrim(x.student_person_id), case when coalesce(x.is_absent,false) then null else x.marks_obtained end, coalesce(x.is_absent,false), nullif(left(btrim(coalesce(x.remarks,'')),300),'')
  from jsonb_to_recordset(p_marks) as x(student_person_id text, marks_obtained numeric, is_absent boolean, remarks text);
 exception when unique_violation or not_null_violation then raise exception 'A student is listed twice or is missing'; when invalid_text_representation then raise exception 'Marks must be numbers'; end;
 if exists (select 1 from pg_temp._marks m where m.marks < 0 or m.marks > e.max_marks) then raise exception 'Marks must be between 0 and %', trim_scale(e.max_marks); end if;
 if exists (select 1 from pg_temp._marks m where m.marks <> round(m.marks, 2)) then raise exception 'Marks can have at most two decimals'; end if;
 if exists (select 1 from pg_temp._marks m where not exists (select 1 from public.school_people s where s.school_id = p_school_id and s.person_id = m.student and s.record_type = 'Student'
   and s.details->>'joining_standard' = e.standard_name and (e.section_name = '' or coalesce(s.details->>'section','') = e.section_name))) then raise exception 'One or more students do not belong to this class and section'; end if;
 -- after a submission every change is recorded with the old and the new mark
 if e.marks_submitted_at is not null then
  select jsonb_agg(jsonb_build_object('student', m.student, 'from', case when o.is_absent then 'AB' else o.marks_obtained::text end, 'to', case when m.absent then 'AB' else m.marks::text end)) into v_changes
  from pg_temp._marks m left join public.school_exam_marks o on o.exam_schedule_id = e.id and o.student_person_id = m.student
  where (o.marks_obtained, coalesce(o.is_absent,false)) is distinct from (m.marks, m.absent);
 end if;
 delete from public.school_exam_marks o using pg_temp._marks m where o.exam_schedule_id = e.id and o.student_person_id = m.student and m.marks is null and not m.absent;
 insert into public.school_exam_marks(school_id, exam_schedule_id, student_person_id, marks_obtained, is_absent, remarks, entered_by, updated_at)
 select p_school_id, e.id, m.student, m.marks, m.absent, m.remarks, (select auth.uid()), now() from pg_temp._marks m where m.marks is not null or m.absent
 on conflict (school_id, exam_schedule_id, student_person_id) do update set marks_obtained = excluded.marks_obtained, is_absent = excluded.is_absent, remarks = excluded.remarks, entered_by = excluded.entered_by, updated_at = now()
  where (public.school_exam_marks.marks_obtained, public.school_exam_marks.is_absent, public.school_exam_marks.remarks) is distinct from (excluded.marks_obtained, excluded.is_absent, excluded.remarks);
 if v_changes is not null then perform private.write_audit(p_school_id, 'exam_marks.corrected', 'Mark Entry', 'exam_paper', e.id::text, jsonb_build_object('exam', e.exam_name, 'class', e.standard_name||' '||e.section_name, 'subject', e.subject_name, 'changes', v_changes)); end if;
 select count(*) into v_saved from public.school_exam_marks where exam_schedule_id = e.id;
 select count(*) into v_missing from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and s.details->>'joining_standard' = e.standard_name
  and (e.section_name = '' or coalesce(s.details->>'section','') = e.section_name) and not exists (select 1 from public.school_exam_marks m where m.exam_schedule_id = e.id and m.student_person_id = s.person_id);
 if p_submit then
  if v_missing > 0 then raise exception 'Enter a mark or Absent for every student before submitting. % still missing.', v_missing; end if;
  if v_saved = 0 then raise exception 'There are no students in this class'; end if;
  update public.school_exam_schedules set is_published = true, marks_submitted_at = now(), marks_submitted_by = (select auth.uid()), updated_at = now() where id = e.id;
  perform private.write_audit(p_school_id, 'exam_marks.submitted', 'Mark Entry', 'exam_paper', e.id::text, jsonb_build_object('exam', e.exam_name, 'class', e.standard_name||' '||e.section_name, 'subject', e.subject_name, 'students', v_saved));
 end if;
 return jsonb_build_object('saved', v_saved, 'missing', v_missing, 'submitted', p_submit);
end; $$;

create or replace function public.reopen_exam_marks(p_school_id text, p_exam_schedule_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.school_exam_schedules;
begin
 -- a correction needs the Admin, or an account that runs both the exam schedule and mark entry
 if not (private.has_page(p_school_id, array['Marks Entry']) and private.has_page(p_school_id, array['Exam Schedules'])) then raise exception 'Only the school Admin or an exam manager can open a correction'; end if;
 if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'Give a reason of at least 5 characters'; end if;
 select * into e from public.school_exam_schedules where school_id = p_school_id and id = p_exam_schedule_id for update;
 if e.id is null or not e.is_published then raise exception 'These marks are not submitted'; end if;
 update public.school_exam_schedules set is_published = false, updated_at = now() where id = e.id;
 perform private.write_audit(p_school_id, 'exam_marks.reopened', 'Mark Entry', 'exam_paper', e.id::text, jsonb_build_object('exam', e.exam_name, 'class', e.standard_name||' '||e.section_name, 'subject', e.subject_name, 'reason', btrim(p_reason)));
end; $$;
revoke all on function public.save_exam_marks(text,uuid,jsonb,boolean), public.reopen_exam_marks(text,uuid,text) from public, anon;
grant execute on function public.save_exam_marks(text,uuid,jsonb,boolean), public.reopen_exam_marks(text,uuid,text) to authenticated;
revoke insert, update, delete on public.school_exam_marks from authenticated, anon;
revoke execute on function public.save_school_exam_marks(text,uuid,jsonb), public.save_school_exam_marks_batch(text,jsonb) from authenticated;
do $$ begin
 if to_regprocedure('public.publish_school_ai_exam_plan(uuid)') is not null then revoke execute on function public.publish_school_ai_exam_plan(uuid) from authenticated; end if;
end $$;

------------------------------------------------------------------------------
-- 5. Seats only for a published schedule.
------------------------------------------------------------------------------
create or replace function private.require_published_exam_for_seats()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if not exists (select 1 from public.school_exam_schedules s join public.school_exams e on e.id = s.exam_id and e.status = 'published'
   where s.school_id = new.school_id and s.id = new.exam_schedule_id and (s.exam_date, s.start_time, s.end_time) = (new.exam_date, new.start_time, new.end_time)) then
  raise exception 'Seats can only be allotted for a published exam schedule. Load the schedule again.'; end if;
 return new;
end; $$;
revoke all on function private.require_published_exam_for_seats() from public, anon, authenticated;
create or replace trigger require_published_exam before insert on public.school_exam_seat_assignments for each row execute function private.require_published_exam_for_seats();

------------------------------------------------------------------------------
-- 6. Teacher allotment: one teacher for each subject of a section, one class teacher for each section, and a safe reassignment.
------------------------------------------------------------------------------
create or replace function private.guard_teacher_allotment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_other text;
begin
 if not new.is_active or (tg_op = 'UPDATE' and old.is_active and (old.standard_name, old.section_name, old.subject_name, old.teacher_person_id) is not distinct from (new.standard_name, new.section_name, new.subject_name, new.teacher_person_id)) then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended('allot:'||new.school_id||new.standard_name||new.section_name, 0));
 select coalesce(p.full_name, a.teacher_person_id) into v_other from public.school_teacher_class_assignments a left join public.school_people p on p.school_id = a.school_id and p.person_id = a.teacher_person_id
 where a.school_id = new.school_id and a.standard_name = new.standard_name and a.section_name = new.section_name and a.is_active and a.id <> new.id
  and lower(coalesce(a.subject_name,'')) = lower(coalesce(new.subject_name,'')) limit 1;
 if v_other is not null then raise exception '% % already has % for %. Reassign it instead of adding a second teacher.', new.standard_name, new.section_name, v_other, coalesce(new.subject_name, 'class teacher'); end if;
 return new;
end; $$;
revoke all on function private.guard_teacher_allotment() from public, anon, authenticated;
create or replace trigger guard_teacher_allotment before insert or update on public.school_teacher_class_assignments for each row execute function private.guard_teacher_allotment();

create or replace function public.reassign_teacher_allotment(p_school_id text, p_assignment_id uuid, p_teacher_person_id text)
returns integer language plpgsql security definer set search_path = '' as $$
declare a public.school_teacher_class_assignments; v_moved integer := 0;
begin
 if not private.has_page(p_school_id, array['Teacher Allotment']) then raise exception 'You do not have access to teacher allotment'; end if;
 select * into a from public.school_teacher_class_assignments where school_id = p_school_id and id = p_assignment_id and is_active for update;
 if a.id is null then raise exception 'This allotment no longer exists'; end if;
 if a.teacher_person_id = p_teacher_person_id then raise exception 'Choose a different teacher'; end if;
 if not exists (select 1 from public.school_people where school_id = p_school_id and person_id = p_teacher_person_id and record_type = 'Teacher') then raise exception 'Teacher not found'; end if;
 update public.school_teacher_class_assignments set is_active = false, updated_at = now() where id = a.id;
 update public.school_teacher_class_assignments set is_active = true, updated_at = now() where school_id = p_school_id and teacher_person_id = p_teacher_person_id
  and standard_name = a.standard_name and section_name = a.section_name and subject_name is not distinct from a.subject_name;
 if not found then insert into public.school_teacher_class_assignments(school_id, teacher_person_id, standard_name, section_name, subject_name) values (p_school_id, p_teacher_person_id, a.standard_name, a.section_name, a.subject_name); end if;
 -- the timetable follows; its own rules refuse a teacher who is busy at that time, and then nothing changes
 if a.subject_name is not null then
  update public.school_academic_timetable t set teacher_person_id = p_teacher_person_id from public.school_academic_subjects s
  where t.school_id = p_school_id and s.id = t.subject_id and s.subject_name = a.subject_name and t.standard_name = a.standard_name and t.section_name = a.section_name and t.teacher_person_id = a.teacher_person_id;
  get diagnostics v_moved = row_count;
 end if;
 perform private.write_audit(p_school_id, 'teacher_allotment.reassigned', 'Teacher Allotment', 'teacher_allotment', a.id::text, jsonb_build_object('class', a.standard_name||' '||a.section_name, 'subject', a.subject_name, 'from', a.teacher_person_id, 'to', p_teacher_person_id, 'lessons_moved', v_moved));
 return v_moved;
end; $$;
revoke all on function public.reassign_teacher_allotment(text,uuid,text) from public, anon;
grant execute on function public.reassign_teacher_allotment(text,uuid,text) to authenticated;

------------------------------------------------------------------------------
-- 7. Announcements: several classes, teachers, or everyone; an end date also ends a published notice.
------------------------------------------------------------------------------
alter table public.school_announcements add column if not exists targets jsonb not null default '[]';
alter table public.school_announcements drop constraint if exists school_announcements_audience_type_check;
alter table public.school_announcements add constraint school_announcements_audience_type_check check (audience_type in ('all','standard','section','classes','teachers','everyone'));
alter table public.school_announcements drop constraint if exists school_announcements_audience_check;
alter table public.school_announcements add constraint school_announcements_audience_check check (
 (audience_type in ('all','teachers','everyone') and standard_name is null and section_name is null) or (audience_type = 'standard' and standard_name is not null and section_name is null)
 or (audience_type = 'section' and standard_name is not null and section_name is not null)
 or (audience_type = 'classes' and standard_name is null and section_name is null and jsonb_typeof(targets) = 'array' and jsonb_array_length(targets) between 1 and 200));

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
  where p.school_id = new.school_id and length(ph.digits) between 10 and 15 and (
   (p.record_type = 'Student' and (new.audience_type in ('all','everyone') or (new.audience_type in ('standard','section') and p.details->>'joining_standard' = new.standard_name and (new.audience_type = 'standard' or p.details->>'section' = new.section_name))
     or (new.audience_type = 'classes' and exists (select 1 from jsonb_array_elements(new.targets) t where t->>'standard' = p.details->>'joining_standard' and (coalesce(t->>'section','') = '' or t->>'section' = p.details->>'section')))))
   -- teachers have no parent inbox and no push registration
   or (p.record_type = 'Teacher' and new.audience_type in ('teachers','everyone') and ch.channel in ('sms','whatsapp')))
 ) x order by phone, channel, person_id
 on conflict (announcement_id, recipient_phone, channel) do nothing;
 insert into public.school_parent_inbox(school_id, announcement_id, student_person_id, recipient_name, recipient_phone, title, body, attachments)
 select d.school_id, d.announcement_id, d.student_person_id, d.recipient_name, d.recipient_phone, new.title, new.body, new.attachments
 from public.school_announcement_deliveries d where d.announcement_id = new.id and d.channel = 'in_app'
 on conflict (announcement_id, recipient_phone) do nothing;
 update public.school_announcement_deliveries set status = 'sent', sent_at = now(), last_error = null where announcement_id = new.id and channel = 'in_app' and status = 'pending';
 return new;
end; $$;
create or replace function public.process_due_school_announcements()
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer := 0;
begin
 update public.school_announcements set status = 'expired', updated_at = now() where status in ('scheduled','published') and expires_at is not null and expires_at <= now();
 update public.school_announcements set status = 'published', published_at = now(), updated_at = now() where status = 'scheduled' and scheduled_for <= now() and (expires_at is null or expires_at > now());
 get diagnostics changed = row_count; return changed;
end; $$;

-- Exam reminder SMS: follow the published schedule, not the marks switch.
do $$ declare v text; begin
 select pg_get_functiondef(p.oid) into v from pg_proc p where p.oid = to_regprocedure('public.sms_run_scheduled_automations()');
 if v like '%es.is_published%' then execute replace(v, 'es.is_published', 'exists (select 1 from public.school_exams x where x.id = es.exam_id and x.status = ''published'')'); end if;
end $$;
select private.sub_attach_guards();
commit;
