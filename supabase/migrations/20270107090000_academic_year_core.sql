-- Academic Year Management, part 1: years, records per year, closing checklist, read-only history.
-- A student keeps one permanent row in school_people. What belongs to one year (class, section, group, roll number, result of
-- the year) is kept in academic_year_students, linked to that same row. Nothing here closes a year, promotes or deletes by itself.
-- Every table is reached only through functions that check the school Admin.

create table if not exists public.academic_years (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on delete cascade,
 name text not null check (name ~ '^20[0-9]{2}-[0-9]{2}$'),
 starts_on date not null, ends_on date not null check (ends_on > starts_on and ends_on < starts_on + 550),
 notice_days integer not null default 45 check (notice_days between 0 and 180),
 status text not null default 'upcoming' check (status in ('upcoming','active','closing','archived')),
 settings jsonb not null default '{}'::jsonb,
 closing_started_at timestamptz, closing_started_by uuid, records_confirmed_at timestamptz, records_confirmed_by uuid,
 activated_at timestamptz, activated_by uuid, archived_at timestamptz, archived_by uuid,
 created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (school_id, name), unique (school_id, id));
create unique index if not exists academic_years_one_current on public.academic_years(school_id) where status in ('active','closing');
create unique index if not exists academic_years_one_upcoming on public.academic_years(school_id) where status = 'upcoming';

/** One row per student and year. Written when a year closes, and never changed after that. */
create table if not exists public.academic_year_students (
 school_id text not null references public.school_tenants(school_id) on delete cascade,
 academic_year text not null, person_id text not null, admission_number text not null, full_name text not null,
 standard text not null default '', section text not null default '', group_name text not null default '', roll_number text not null default '',
 outcome text not null default 'studying', outcome_note text, details jsonb not null default '{}'::jsonb, recorded_at timestamptz not null default now(),
 primary key (school_id, academic_year, person_id),
 foreign key (school_id, academic_year) references public.academic_years(school_id, name) on delete cascade,
 foreign key (school_id, person_id) references public.school_people(school_id, person_id) on update cascade);
create index if not exists academic_year_students_person on public.academic_year_students(school_id, person_id);
create index if not exists academic_year_students_class on public.academic_year_students(school_id, academic_year, standard, section);

/** What the school looked like at the end of a year: teacher allotments, sections, bus places, staff. */
create table if not exists public.academic_year_snapshots (
 school_id text not null references public.school_tenants(school_id) on delete cascade, academic_year text not null, kind text not null,
 data jsonb not null, recorded_at timestamptz not null default now(), primary key (school_id, academic_year, kind),
 foreign key (school_id, academic_year) references public.academic_years(school_id, name) on delete cascade);

/** A checklist item the Admin accepted although records are missing. The reason stays on record. */
create table if not exists public.academic_year_accepted (
 year_id uuid not null references public.academic_years(id) on delete cascade, item text not null, issues integer not null,
 reason text not null check (length(btrim(reason)) between 5 and 500), accepted_by uuid not null default auth.uid(), accepted_at timestamptz not null default now(),
 primary key (year_id, item));

do $$ declare t text; begin
 foreach t in array array['academic_years','academic_year_students','academic_year_snapshots','academic_year_accepted'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); end loop; end $$;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function private.ay_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function private.ay_admin(p_school_id text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can use Academic Year Management' using errcode = '42501'; end if; end; $$;

/** Sensitive steps need a password entered in the last 30 minutes, not only an open browser. */
create or replace function private.ay_recent_login()
returns void language plpgsql stable security definer set search_path = '' as $$
declare v double precision;
begin
 select max((x->>'timestamp')::double precision) into v from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr') = 'array' then auth.jwt()->'amr' else '[]' end) x where jsonb_typeof(x) = 'object';
 if v is null or v < extract(epoch from now()) - 1800 then raise exception 'Enter your password again to continue' using errcode = 'P0001', hint = 'REAUTH'; end if;
end; $$;

create or replace function private.ay_log(p_school_id text, p_action text, p_entity text, p_id text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$ select private.write_audit(p_school_id, 'academic_year.'||p_action, 'Academic Year', p_entity, p_id, p_details) $$;

create or replace function private.ay_current(p_school_id text)
returns public.academic_years language sql stable security definer set search_path = '' as $$ select * from public.academic_years where school_id = p_school_id and status in ('active','closing') $$;
create or replace function private.ay_upcoming(p_school_id text)
returns public.academic_years language sql stable security definer set search_path = '' as $$ select * from public.academic_years where school_id = p_school_id and status = 'upcoming' $$;

/** The standards of the school in its own order, from the Standards page. */
create or replace function private.ay_standards(p_school_id text)
returns table(ord integer, name text, sections text[], groups text[], group_sections jsonb) language sql stable security definer set search_path = '' as $$
 select x.o::integer, x.v->>'name', coalesce((select array_agg(s order by n) from jsonb_array_elements_text(case when jsonb_typeof(x.v->'sections') = 'array' then x.v->'sections' else '[]' end) with ordinality q(s, n)), '{}'),
  case when jsonb_typeof(x.v->'groups') = 'array' then coalesce((select array_agg(g order by n) from jsonb_array_elements_text(x.v->'groups') with ordinality q(g, n)), '{}') end,
  case when jsonb_typeof(x.v->'groupSections') = 'object' then x.v->'groupSections' else '{}' end
 from public.school_workspace_state w, jsonb_array_elements(case when jsonb_typeof(w.standards) = 'array' then w.standards else '[]' end) with ordinality x(v, o) where w.school_id = p_school_id and coalesce(x.v->>'name', '') <> '' $$;
create or replace function private.ay_order(p_school_id text, p_standard text)
returns integer language sql stable security definer set search_path = '' as $$ select coalesce((select ord from private.ay_standards(p_school_id) where name = p_standard), 999) $$;

/** The standard that follows: the Admin's own rule if there is one, otherwise the next standard in the school's list. '' means the student completes school. */
create or replace function private.ay_next(p_school_id text, p_settings jsonb, p_standard text)
returns text language sql stable security definer set search_path = '' as $$
 select case when p_settings->'progression' ? p_standard then p_settings->'progression'->>p_standard
  else coalesce((select b.name from private.ay_standards(p_school_id) a join private.ay_standards(p_school_id) b on b.ord > a.ord where a.name = p_standard order by b.ord limit 1), '') end $$;

/** Students of the current year: active, and not already admitted for a later year. */
create or replace function private.ay_students(p_school_id text, p_year text)
returns setof public.school_people language sql stable security definer set search_path = '' as $$
 select s.* from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and private.sub_person_counts(s.details)
  and coalesce(nullif(s.details->>'academic_year', ''), p_year) <= p_year $$;

create or replace function private.ay_admission(s public.school_people)
returns text language sql immutable set search_path = '' as $$ select coalesce(nullif(btrim(s.details->>'admission_number'), ''), s.person_id) $$;

/**
 * The class of a student in a given year. Fees, dues and reminders of an older year must use this, because school_people only knows
 * the class of today. Years the school has not set up here keep the earlier behaviour.
 */
create or replace function private.ay_standard_in(p_school_id text, p_person text, p_year text, p_details jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_status text; v_own text := coalesce(p_details->>'academic_year', '');
begin
 select status into v_status from public.academic_years where school_id = p_school_id and name = p_year;
 if v_status is null then return private.student_standard(p_details); end if;
 if v_status = 'archived' then return coalesce((select standard from public.academic_year_students where school_id = p_school_id and academic_year = p_year and person_id = p_person), ''); end if;
 if v_status = 'upcoming' and v_own <> p_year then return ''; end if;
 if v_own > p_year then return ''; end if;
 return private.student_standard(p_details);
end; $$;

/** Whether a fee of that year belongs to this student. Dues of a finished year follow the class of that year. */
create or replace function private.ay_fee_applies(p_school_id text, p_person text, p_year text, p_details jsonb, p_fee_standard text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_status text; v_own text := coalesce(p_details->>'academic_year', '');
begin
 select status into v_status from public.academic_years where school_id = p_school_id and name = p_year;
 if v_status = 'archived' then return exists (select 1 from public.academic_year_students where school_id = p_school_id and academic_year = p_year and person_id = p_person and p_fee_standard in ('All Standards', standard)); end if;
 if v_status is not null and (v_own > p_year or (v_status = 'upcoming' and v_own <> p_year) or (v_own < p_year and not private.sub_person_counts(p_details))) then return false; end if;
 return p_fee_standard in ('All Standards', private.student_standard(p_details));
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure x from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like 'ay\_%' loop execute format('revoke all on function %s from public, anon, authenticated', f.x); end loop; end $$;

-- ---------------------------------------------------------------------
-- Years
-- ---------------------------------------------------------------------
/** For every signed-in user of the school: which year the app works in, and for the Admin whether it is time to prepare the closing. */
create or replace function public.academic_year_current(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.academic_years; n public.academic_years;
begin
 if not private.is_school_user(p_school_id) then raise exception 'You do not belong to this school' using errcode = '42501'; end if;
 c := private.ay_current(p_school_id); n := private.ay_upcoming(p_school_id);
 return jsonb_build_object('name', c.name, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'status', c.status, 'next', n.name, 'archived', coalesce((select jsonb_agg(name order by name desc) from public.academic_years where school_id = p_school_id and status = 'archived'), '[]'),
  'closing_due', c.status = 'active' and private.ay_today() >= c.ends_on - c.notice_days and private.is_school_admin(p_school_id), 'days_left', c.ends_on - private.ay_today());
end; $$;

create or replace function private.ay_year_json(y public.academic_years)
returns jsonb language sql stable security definer set search_path = '' as $$
 select case when y.id is not null then jsonb_build_object('id', y.id, 'name', y.name, 'starts_on', y.starts_on, 'ends_on', y.ends_on, 'notice_days', y.notice_days, 'status', y.status, 'settings', y.settings, 'closing_started_at', y.closing_started_at, 'records_confirmed_at', y.records_confirmed_at,
  'activated_at', y.activated_at, 'archived_at', y.archived_at, 'archived_by', (select email from auth.users where id = y.archived_by), 'students', (select count(*) from public.academic_year_students s where s.school_id = y.school_id and s.academic_year = y.name)) end $$;

create or replace function public.academic_year_list(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.ay_admin(p_school_id);
 return jsonb_build_object('today', private.ay_today(), 'years', coalesce((select jsonb_agg(private.ay_year_json(y) order by y.name desc) from public.academic_years y where y.school_id = p_school_id), '[]'),
  'standards', coalesce((select jsonb_agg(jsonb_build_object('name', s.name, 'sections', to_jsonb(s.sections), 'groups', to_jsonb(s.groups), 'next', private.ay_next(p_school_id, coalesce((private.ay_current(p_school_id)).settings, '{}'), s.name)) order by s.ord) from private.ay_standards(p_school_id) s), '[]'),
  'exams', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.exam_name, 'year', e.academic_year, 'classes', e.classes) order by e.start_date desc) from public.school_exams e where e.school_id = p_school_id and e.status = 'published'), '[]'));
end; $$;

/** Creates a year or changes its dates. The first year of a school becomes the active one; later ones wait until the Admin activates them. */
create or replace function public.academic_year_save(p_school_id text, p_name text, p_starts date, p_ends date, p_notice_days integer default 45, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; c public.academic_years;
begin
 perform private.ay_admin(p_school_id);
 perform pg_advisory_xact_lock(hashtextextended('academic_year:'||p_school_id, 0));
 if p_starts is null or p_ends is null or p_ends <= p_starts then raise exception 'The end date must be after the start date'; end if;
 if p_ends - p_starts not between 90 and 549 then raise exception 'An academic year must be between 3 and 18 months long'; end if;
 if coalesce(p_name, '') !~ '^20[0-9]{2}-[0-9]{2}$' or right(p_name, 2)::integer <> (left(p_name, 4)::integer + 1) % 100 then raise exception 'Write the year like 2026-27'; end if;
 if abs(extract(year from p_starts)::integer - left(p_name, 4)::integer) > 1 then raise exception 'The start date does not belong to %', p_name; end if;
 if exists (select 1 from public.academic_years where school_id = p_school_id and name = p_name and id is distinct from p_id) then raise exception '% exists already', p_name; end if;
 c := private.ay_current(p_school_id);
 if p_id is not null then
  select * into y from public.academic_years where school_id = p_school_id and id = p_id for update;
  if y.id is null then raise exception 'This academic year does not exist'; end if;
  if y.status = 'archived' then raise exception '% is archived and read-only', y.name; end if;
  if y.name <> p_name and y.status <> 'upcoming' and (exists (select 1 from public.school_fee_structures where school_id = p_school_id and academic_year = y.name) or exists (select 1 from public.school_exams where school_id = p_school_id and academic_year = y.name)
    or exists (select 1 from public.school_academic_subjects where school_id = p_school_id and academic_year = y.name)) then raise exception 'Records exist for %, so its name cannot change', y.name; end if;
 end if;
 if exists (select 1 from public.academic_years o where o.school_id = p_school_id and o.id is distinct from p_id and daterange(o.starts_on, o.ends_on, '[]') && daterange(p_starts, p_ends, '[]')) then raise exception 'These dates overlap another academic year'; end if;
 if p_id is null then
  if c.id is not null and p_starts <= c.ends_on then raise exception 'The next year must start after % ends', c.name; end if;
  if c.id is not null and exists (select 1 from public.academic_years where school_id = p_school_id and status = 'upcoming') then raise exception 'The next academic year is already created. Change it instead.'; end if;
  insert into public.academic_years(school_id, name, starts_on, ends_on, notice_days, status, activated_at, activated_by)
  values (p_school_id, p_name, p_starts, p_ends, coalesce(p_notice_days, 45), case when c.id is null then 'active' else 'upcoming' end, case when c.id is null then now() end, case when c.id is null then auth.uid() end) returning * into y;
  perform private.ay_log(p_school_id, 'year_created', 'academic_year', y.name, jsonb_build_object('from', p_starts, 'to', p_ends, 'status', y.status));
 else
  if y.status = 'upcoming' and c.id is not null and p_starts <= c.ends_on then raise exception 'The next year must start after % ends', c.name; end if;
  update public.academic_years set name = p_name, starts_on = p_starts, ends_on = p_ends, notice_days = coalesce(p_notice_days, notice_days), updated_at = now() where id = p_id;
  perform private.ay_log(p_school_id, 'year_changed', 'academic_year', p_name, jsonb_build_object('from', jsonb_build_array(y.name, y.starts_on, y.ends_on, y.notice_days), 'to', jsonb_build_array(p_name, p_starts, p_ends, p_notice_days)));
  select * into y from public.academic_years where id = p_id;
 end if;
 return private.ay_year_json(y);
end; $$;

/** Rules used for promotion: the order of standards, how sections are proposed, and the exam that decides group eligibility. */
create or replace function public.academic_year_save_rules(p_school_id text, p_section_rule text, p_progression jsonb default null, p_exam uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; k text; v text; seen text[]; cur text;
begin
 perform private.ay_admin(p_school_id);
 select * into y from public.academic_years where id = (private.ay_current(p_school_id)).id for update;
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 if p_section_rule not in ('same','even','manual') then raise exception 'Choose how sections are proposed'; end if;
 if p_exam is not null and not exists (select 1 from public.school_exams where school_id = p_school_id and id = p_exam) then raise exception 'This exam does not exist'; end if;
 if p_progression is not null then
  if jsonb_typeof(p_progression) <> 'object' then raise exception 'The order of standards is not valid'; end if;
  for k, v in select * from jsonb_each_text(p_progression) loop
   if not exists (select 1 from private.ay_standards(p_school_id) where name = k) or (v <> '' and not exists (select 1 from private.ay_standards(p_school_id) where name = v)) then raise exception '% is not a standard of this school', case when v = '' then k else v end; end if;
  end loop;
  for k in select name from private.ay_standards(p_school_id) loop
   seen := '{}'; cur := k;
   while cur <> '' loop
    if cur = any(seen) then raise exception 'The order of standards goes round in a circle at %', cur; end if;
    seen := seen || cur; cur := private.ay_next(p_school_id, jsonb_build_object('progression', p_progression), cur);
   end loop;
  end loop;
 end if;
 update public.academic_years set settings = settings || jsonb_strip_nulls(jsonb_build_object('section_rule', p_section_rule, 'progression', p_progression)) || jsonb_build_object('exam', p_exam), updated_at = now() where id = y.id;
 perform private.ay_log(p_school_id, 'rules_changed', 'academic_year', y.name, jsonb_build_object('sections', p_section_rule, 'progression', p_progression, 'exam', p_exam));
 if y.status = 'closing' then perform private.ay_propose(y.id, null); end if;
end; $$;

-- ---------------------------------------------------------------------
-- Closing checklist: real counts from the school's records
-- ---------------------------------------------------------------------
create or replace function private.ay_check(p_school_id text, p_from date, p_to date, p_year text)
returns table(ord integer, item text, label text, total bigint, issues jsonb) language plpgsql stable security definer set search_path = '' as $$
declare v_to date := least(p_to, private.ay_today());
begin
 return query
 with st as materialized (select s.person_id, s.full_name, s.details d, private.student_standard(s.details) std, coalesce(s.details->>'section', '') sec, private.ay_admission(s) adm from private.ay_students(p_school_id, p_year) s),
 cls as materialized (select std, sec, count(*) n from st where std <> '' group by 1, 2),
 emp as materialized (select p.* from public.school_people p where p.school_id = p_school_id and p.record_type <> 'Student' and private.sub_person_counts(p.details)),
 ses as materialized (select a.attendance_date dt, a.standard_name std, a.section_name sec, count(*) n from public.school_attendance_sessions a where a.school_id = p_school_id and a.attendance_date between p_from and v_to group by 1, 2, 3),
 days as (select dt from ses group by 1),
 papers as materialized (select q.* from public.school_exam_schedules q where q.school_id = p_school_id and q.academic_year = p_year and exists (select 1 from public.school_exams e where e.id = q.exam_id and e.status = 'published')),
 due as materialized (select s.person_id, s.full_name, f.id fee, f.amount - coalesce((select sum(x.discount_amount) from public.school_fee_discounts x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = s.person_id and x.status = 'approved'), 0)
   - coalesce((select sum(x.paid_amount) from public.school_fee_payments x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = s.person_id), 0) left_
  from public.school_fee_structures f join st s on f.standard_name in ('All Standards', s.std) where f.school_id = p_school_id and f.academic_year = p_year and f.is_active),
 subj as materialized (select c.std, c.sec, b.subject_name from cls c join public.school_academic_subjects b on b.school_id = p_school_id and b.academic_year = p_year and b.is_active and b.standard_name = c.std and (coalesce(b.group_name, '') = '' or c.sec like b.group_name||'-%' or c.sec = b.group_name)),
 allot as materialized (select a.* from public.school_teacher_class_assignments a where a.school_id = p_school_id and a.is_active),
 bus as materialized (select a.*, p.full_name from public.school_transport_allotments a join public.school_people p on p.school_id = a.school_id and p.person_id = a.student_person_id where a.school_id = p_school_id and a.status = 'active'),
 found(o, i, text_, n, sample) as (
  select 1, 1, 'students without a standard', count(*), array_agg(full_name||' ('||adm||')') from st where std = ''
  union all select 1, 2, 'students without a section', count(*), array_agg(full_name||' ('||std||')') from st where std <> '' and sec = '' and exists (select 1 from private.ay_standards(p_school_id) z where z.name = std and cardinality(z.sections) > 0)
  union all select 1, 3, 'admission numbers used twice', count(*), array_agg(adm) from (select adm from st group by adm having count(*) > 1) q
  union all select 1, 4, 'students without a parent phone number', count(*), array_agg(full_name||' ('||adm||')') from st where not exists (select 1 from private.tp_contacts(d))
  union all select 2, 1, 'teachers without a phone number', count(*), array_agg(full_name) from emp where record_type = 'Teacher' and coalesce(nullif(details->>'phone', ''), nullif(details->>'mobile', '')) is null
  union all select 2, 2, 'staff, drivers or cleaners without a phone number', count(*), array_agg(full_name) from emp where record_type <> 'Teacher' and coalesce(nullif(details->>'phone', ''), nullif(details->>'mobile', '')) is null
  union all select 3, 1, 'classes without any attendance this year', count(*), array_agg(std||' '||sec) from cls where not exists (select 1 from ses where ses.std = cls.std and ses.sec = cls.sec)
  union all select 3, 2, 'class days without attendance, on days other classes were marked', count(*), array_agg(c.std||' '||c.sec||', '||to_char(d.dt, 'DD Mon') order by d.dt desc) from cls c cross join days d
   where exists (select 1 from ses where ses.std = c.std and ses.sec = c.sec) and not exists (select 1 from ses where ses.std = c.std and ses.sec = c.sec and ses.dt = d.dt)
  union all select 4, 1, 'exams that are still a draft', count(*), array_agg(exam_name) from public.school_exams where school_id = p_school_id and academic_year = p_year and status = 'draft'
  union all select 4, 2, 'classes without any exam this year', count(*), array_agg(std||' '||sec) from cls where not exists (select 1 from papers q where q.standard_name = cls.std and q.section_name in ('', cls.sec))
  union all select 5, 1, 'papers whose marks are not submitted', count(*), array_agg(exam_name||', '||standard_name||' '||section_name||' '||subject_name) from papers where not is_published
  union all select 5, 2, 'missing marks in submitted papers', count(*), array_agg(s.full_name||', '||q.exam_name||' '||q.subject_name) from papers q join st s on s.std = q.standard_name and q.section_name in ('', s.sec) where q.is_published and not exists (select 1 from public.school_exam_marks m where m.school_id = p_school_id and m.exam_schedule_id = q.id and m.student_person_id = s.person_id)
  union all select 6, 1, 'standards without a fee structure', count(*), array_agg(std) from (select distinct std from cls where not exists (select 1 from public.school_fee_structures f where f.school_id = p_school_id and f.academic_year = p_year and f.is_active and f.standard_name in ('All Standards', cls.std))) q
  union all select 6, 2, 'payments without a signed receipt', count(*), array_agg(receipt_number) from public.school_fee_payments where school_id = p_school_id and academic_year = p_year and receipt_id is null
  union all select 7, 1, 'students with a fee balance, Rs.'||trim(to_char(coalesce(sum(t), 0), 'FM99,99,99,99,990.00'))||' in all', count(*), array_agg(full_name||' Rs.'||trim(to_char(t, 'FM99,99,99,990')) order by t desc) from (select full_name, sum(left_) t from due where left_ > 0 group by person_id, full_name) q
  union all select 8, 1, 'bus places without a stop', count(*), array_agg(full_name) from bus where pickup_stop_id is null
  union all select 8, 2, 'bus trips that were never ended', count(*), array_agg(route_name||', '||to_char(trip_date, 'DD Mon')) from public.transport_trips where school_id = p_school_id and trip_date between p_from and v_to and status = 'running' and trip_date < private.ay_today()
  union all select 9, 1, 'classes without a timetable', count(*), array_agg(std||' '||sec) from cls where not exists (select 1 from public.school_academic_timetable t where t.school_id = p_school_id and t.academic_year = p_year and t.standard_name = cls.std and t.section_name = cls.sec)
  union all select 9, 2, 'timetable periods without a teacher', count(*), array_agg(standard_name||' '||section_name||' period '||period_number) from public.school_academic_timetable where school_id = p_school_id and academic_year = p_year and teacher_person_id is null
  union all select 10, 1, 'standards without subjects', count(*), array_agg(std) from (select distinct std from cls where not exists (select 1 from subj where subj.std = cls.std)) q
  union all select 10, 2, 'subjects without a teacher', count(*), array_agg(std||' '||sec||' '||subject_name) from subj where not exists (select 1 from allot a where a.standard_name = subj.std and a.section_name = subj.sec and lower(a.subject_name) = lower(subj.subject_name))
  union all select 10, 3, 'classes without a class teacher', count(*), array_agg(std||' '||sec) from cls where not exists (select 1 from allot a where a.standard_name = cls.std and a.section_name = cls.sec and a.subject_name is null)
  union all select 11, 1, 'students without any admission document', count(*), array_agg(full_name||' ('||adm||')') from st where not exists (select 1 from public.school_person_documents x where x.school_id = p_school_id and x.person_id = st.person_id)
  union all select 11, 2, 'students without a date of birth', count(*), array_agg(full_name||' ('||adm||')') from st where coalesce(nullif(d->>'dob', ''), nullif(d->>'date_of_birth', '')) is null
  union all select 12, 1, 'no activity is recorded for this year', 1, null where not exists (select 1 from public.school_audit_logs where school_id = p_school_id and created_at >= p_from and created_at < p_to + 1)),
 items(o, i, l, t) as (values
  (1, 'students', 'Student Records', (select count(*) from st)), (2, 'staff', 'Teacher and Staff Records', (select count(*) from emp)), (3, 'attendance', 'Attendance Reports', (select coalesce(sum(n), 0)::bigint from ses)),
  (4, 'exams', 'Examination Results', (select count(*) from public.school_exams where school_id = p_school_id and academic_year = p_year)), (5, 'marks', 'Marks and Performance', (select count(*) from public.school_exam_marks m join papers q on q.id = m.exam_schedule_id where m.school_id = p_school_id)),
  (6, 'fees', 'Fee Collection Reports', (select count(*) from public.school_fee_payments where school_id = p_school_id and academic_year = p_year)), (7, 'balances', 'Pending Fee Balances', (select count(distinct person_id) from due)), (8, 'transport', 'Transport Records', (select count(*) from bus)),
  (9, 'timetable', 'Timetable', (select count(*) from public.school_academic_timetable where school_id = p_school_id and academic_year = p_year)), (10, 'subjects', 'Subject Allocation', (select count(*) from allot)), (11, 'admission', 'Admission Records', (select count(*) from public.school_person_documents x join st on st.person_id = x.person_id where x.school_id = p_school_id)),
  (12, 'audit', 'Audit Logs', (select count(*) from public.school_audit_logs where school_id = p_school_id and created_at >= p_from and created_at < p_to + 1)))
 select items.o, items.i, items.l, items.t, coalesce((select jsonb_agg(jsonb_build_object('text', f.text_, 'count', f.n, 'examples', to_jsonb(f.sample[1:25])) order by f.i) from found f where f.o = items.o and f.n > 0), '[]') from items order by 1;
end; $$;

create or replace function private.ay_checklist(y public.academic_years)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('item', c.item, 'label', c.label, 'total', c.total, 'issues', c.issues, 'count', q.n,
   'accepted', case when q.n > 0 and a.item is not null and a.issues >= q.n then jsonb_build_object('reason', a.reason, 'at', a.accepted_at, 'by', (select email from auth.users where id = a.accepted_by)) end) order by c.ord), '[]')
 from private.ay_check(y.school_id, y.starts_on, y.ends_on, y.name) c cross join lateral (select coalesce(sum((i->>'count')::integer), 0)::integer n from jsonb_array_elements(c.issues) i) q
 left join public.academic_year_accepted a on a.year_id = y.id and a.item = c.item $$;
create or replace function private.ay_open_items(p jsonb)
returns integer language sql immutable set search_path = '' as $$ select count(*)::integer from jsonb_array_elements(p) x where (x->>'count')::integer > 0 and jsonb_typeof(x->'accepted') = 'null' $$;

create or replace function public.academic_year_checklist(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id); y := private.ay_current(p_school_id);
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 return private.ay_checklist(y);
end; $$;

/** Accepting is allowed only with a written reason. If more records go missing later, the item opens again. */
create or replace function public.academic_year_accept(p_school_id text, p_item text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_n integer;
begin
 perform private.ay_admin(p_school_id); y := private.ay_current(p_school_id);
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise exception 'Write why these records can stay as they are'; end if;
 select (x->>'count')::integer into v_n from jsonb_array_elements(private.ay_checklist(y)) x where x->>'item' = p_item;
 if v_n is null then raise exception 'This item is not on the checklist'; elsif v_n = 0 then raise exception 'Nothing is missing here'; end if;
 insert into public.academic_year_accepted(year_id, item, issues, reason) values (y.id, p_item, v_n, btrim(p_reason)) on conflict (year_id, item) do update set issues = excluded.issues, reason = excluded.reason, accepted_by = auth.uid(), accepted_at = now();
 perform private.ay_log(p_school_id, 'missing_records_accepted', 'academic_year', y.name, jsonb_build_object('item', p_item, 'missing', v_n, 'reason', btrim(p_reason)));
end; $$;

create or replace function public.academic_year_start_closing(p_school_id text, p_confirm text)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id); perform private.ay_recent_login();
 select * into y from public.academic_years where id = (private.ay_current(p_school_id)).id for update;
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 if y.status = 'closing' then raise exception 'The closing of % has already started', y.name; end if;
 if btrim(coalesce(p_confirm, '')) <> y.name then raise exception 'Type % to confirm', y.name; end if;
 if private.ay_today() < y.ends_on - greatest(y.notice_days, 60) then raise exception '% ends on %. Closing can start from %.', y.name, to_char(y.ends_on, 'DD Mon YYYY'), to_char(y.ends_on - greatest(y.notice_days, 60), 'DD Mon YYYY'); end if;
 update public.academic_years set status = 'closing', closing_started_at = now(), closing_started_by = auth.uid(), updated_at = now() where id = y.id returning * into y;
 perform private.ay_prepare(y);
 perform private.ay_log(p_school_id, 'closing_started', 'academic_year', y.name, '{}');
end; $$;
create or replace function public.academic_year_stop_closing(p_school_id text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id);
 select * into y from public.academic_years where id = (private.ay_current(p_school_id)).id for update;
 if y.status is distinct from 'closing' then raise exception 'No closing is running'; end if;
 if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Write why the closing is stopped'; end if;
 update public.academic_years set status = 'active', closing_started_at = null, records_confirmed_at = null, records_confirmed_by = null, updated_at = now() where id = y.id;
 perform private.ay_log(p_school_id, 'closing_stopped', 'academic_year', y.name, jsonb_build_object('reason', btrim(p_reason)));
end; $$;
/** The Admin confirms that the records are complete. Refused while an item is open. */
create or replace function public.academic_year_confirm_records(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_list jsonb;
begin
 perform private.ay_admin(p_school_id);
 select * into y from public.academic_years where id = (private.ay_current(p_school_id)).id for update;
 if y.status is distinct from 'closing' then raise exception 'Start the closing first'; end if;
 v_list := private.ay_checklist(y);
 if private.ay_open_items(v_list) > 0 then raise exception 'These records are incomplete: %. Correct them, or accept them with a reason.', (select string_agg(x->>'label', ', ') from jsonb_array_elements(v_list) x where (x->>'count')::integer > 0 and jsonb_typeof(x->'accepted') = 'null'); end if;
 update public.academic_years set records_confirmed_at = now(), records_confirmed_by = auth.uid(), updated_at = now() where id = y.id;
 perform private.ay_log(p_school_id, 'records_confirmed', 'academic_year', y.name, jsonb_build_object('accepted', (select coalesce(jsonb_agg(x->>'label'), '[]') from jsonb_array_elements(v_list) x where jsonb_typeof(x->'accepted') = 'object')));
end; $$;

-- ---------------------------------------------------------------------
-- An archived year is read-only, whoever asks and from whichever page
-- ---------------------------------------------------------------------
create or replace function private.ay_restoring() returns boolean language sql stable set search_path = '' as $$ select coalesce(current_setting('radx.ay_restore', true), '') = 'on' $$;

create or replace function private.ay_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end; o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; v_school text := r->>'school_id'; v_year text; k text := tg_argv[0]; x jsonb;
begin
 if private.ay_restoring() or not exists (select 1 from public.academic_years where school_id = v_school and status = 'archived') then return case when tg_op = 'DELETE' then old else new end; end if;
 -- the whole school is being removed by RADX: nothing to protect any more
 if tg_op = 'DELETE' and not exists (select 1 from public.school_tenants where school_id = v_school) then return old; end if;
 foreach x in array array[r, o] loop
  continue when x is null;
  v_year := case k
   when 'year' then x->>'academic_year'
   when 'date' then (select name from public.academic_years where school_id = v_school and (x->>tg_argv[1])::date between starts_on and ends_on)
   when 'session' then (select y.name from public.school_attendance_sessions s join public.academic_years y on y.school_id = s.school_id and s.attendance_date between y.starts_on and y.ends_on where s.id = (x->>'session_id')::uuid)
   when 'paper' then (select academic_year from public.school_exam_schedules where id = (x->>'exam_schedule_id')::uuid)
   when 'exam' then (select academic_year from public.school_exams where id = (x->>'exam_id')::uuid)
   when 'receipt' then (select academic_year from public.school_fee_receipts where id = (x->>'receipt_id')::uuid) end;
  if exists (select 1 from public.academic_years where school_id = v_school and name = v_year and status = 'archived') then raise exception 'Academic year % is archived. Its records are read-only.', v_year using errcode = '42501'; end if;
 end loop;
 return case when tg_op = 'DELETE' then old else new end;
end; $$;
revoke all on function private.ay_guard(), private.ay_restoring() from public, anon, authenticated;

do $$ declare v record; begin
 for v in select * from (values
  ('school_academic_subjects','insert or update or delete','''year'''), ('school_academic_timetable','insert or update or delete','''year'''), ('school_timetable_periods','insert or update or delete','''year'''), ('school_timetable_fixed_blocks','insert or update or delete','''year'''),
  ('school_subject_period_requirements','insert or update or delete','''year'''), ('school_academic_submissions','insert or update or delete','''year'''), ('school_exams','insert or update or delete','''year'''), ('school_exam_schedules','insert or update or delete','''year'''),
  ('school_exam_seat_publications','insert or update or delete','''year'''), ('school_exam_plan_runs','insert or update or delete','''year'''), ('school_exam_marks','insert or update or delete','''paper'''), ('school_exam_seat_assignments','insert or update or delete','''paper'''), ('school_exam_releases','insert or update or delete','''exam'''),
  ('school_attendance_sessions','insert or update or delete','''date'',''attendance_date'''), ('school_attendance_marks','insert or update or delete','''session'''), ('school_teacher_attendance','insert or update or delete','''date'',''attendance_date'''), ('school_timetable_proxy_assignments','insert or update or delete','''date'',''replacement_date'''),
  ('school_fee_structures','insert or update or delete','''year'''), ('school_fee_payments','update or delete','''year'''), ('school_fee_receipts','update or delete','''year'''), ('school_fee_discounts','update or delete','''receipt'''), ('school_fee_signatures','update or delete','''receipt'''),   -- old balances can still be paid, but nothing recorded can change
  ('hostel_visitors','delete','''date'',''entry_at'''), ('transport_trips','delete','''date'',''trip_date''')) t(tab, ops, args) loop
  execute format('drop trigger if exists aa_academic_year_read_only on public.%I', v.tab);
  execute format('create trigger aa_academic_year_read_only before %s on public.%I for each row execute function private.ay_guard(%s)', v.ops, v.tab, v.args);
 end loop; end $$;

/** The records of a finished year cannot be changed either, and a student in them cannot be deleted. */
create or replace function private.ay_guard_history()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if private.ay_restoring() or not exists (select 1 from public.school_tenants where school_id = old.school_id) then return case when tg_op = 'DELETE' then old else new end; end if;
 if tg_table_name = 'school_people' then
  if exists (select 1 from public.academic_year_students s join public.academic_years y on y.school_id = s.school_id and y.name = s.academic_year and y.status = 'archived' where s.school_id = old.school_id and s.person_id = old.person_id) then
   raise exception '% belongs to an archived academic year, so the record cannot be deleted. Mark the student inactive instead.', old.full_name; end if;
  return old;
 end if;
 if tg_table_name = 'academic_years' then
  if old.status = 'archived' and (tg_op = 'DELETE' or new.status <> 'archived' or (new.name, new.starts_on, new.ends_on) is distinct from (old.name, old.starts_on, old.ends_on)) then raise exception '% is archived and read-only', old.name; end if;
 elsif exists (select 1 from public.academic_years where school_id = old.school_id and name = old.academic_year and status = 'archived') and (tg_op = 'DELETE' or (to_jsonb(new) - 'person_id') <> (to_jsonb(old) - 'person_id')) then
  raise exception 'Academic year % is archived. Its records are read-only.', old.academic_year using errcode = '42501';
 end if;
 return case when tg_op = 'DELETE' then old else new end;
end; $$;
revoke all on function private.ay_guard_history() from public, anon, authenticated;
drop trigger if exists aa_academic_year_history on public.school_people; create trigger aa_academic_year_history before delete on public.school_people for each row execute function private.ay_guard_history();
drop trigger if exists aa_academic_year_history on public.academic_years; create trigger aa_academic_year_history before update or delete on public.academic_years for each row execute function private.ay_guard_history();
drop trigger if exists aa_academic_year_history on public.academic_year_students; create trigger aa_academic_year_history before update or delete on public.academic_year_students for each row execute function private.ay_guard_history();
drop trigger if exists aa_academic_year_history on public.academic_year_snapshots; create trigger aa_academic_year_history before update or delete on public.academic_year_snapshots for each row execute function private.ay_guard_history();

-- ---------------------------------------------------------------------
-- Existing functions that used the class of today for the fees of an older year
-- ---------------------------------------------------------------------
select private.swap_in_function('public.collect_school_fee(text,jsonb)'::regprocedure, 'f.standard_name not in (''All Standards'', private.student_standard(st.details))', 'not private.ay_fee_applies(p_school_id, st.person_id, f.academic_year, st.details, f.standard_name)');
select private.swap_in_function('public.collect_school_fee(text,jsonb)'::regprocedure, 'x.standard_name in (''All Standards'', private.student_standard(st.details))', 'private.ay_fee_applies(p_school_id, st.person_id, v_year, st.details, x.standard_name)');
select private.swap_in_function('public.sms_run_scheduled_automations()'::regprocedure, 'coalesce(nullif(sp.details->>''joining_standard'',''''), sp.details->>''standard'') = f.standard_name', 'private.sub_person_counts(sp.details) and private.ay_standard_in(sp.school_id, sp.person_id, f.academic_year, sp.details) = f.standard_name');
-- WhatsApp is set up on its own and may come later: its migration calls this again, so the order does not matter
create or replace function private.ay_patch_whatsapp()
returns void language plpgsql set search_path = '' as $$
begin
 if to_regprocedure('public.whatsapp_run_scheduled_automations()') is null then return; end if;
 perform private.swap_in_function(to_regprocedure('public.whatsapp_run_scheduled_automations()'), 'p.details->>''joining_standard'' = f.standard_name', 'private.sub_person_counts(p.details) and private.ay_standard_in(p.school_id, p.person_id, f.academic_year, p.details) = f.standard_name');
end; $$;
revoke all on function private.ay_patch_whatsapp() from public, anon, authenticated;
select private.ay_patch_whatsapp();

/** Fee pages also learn the class a student had in finished years, and which years are set up. */
create or replace function public.get_fee_people(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.has_page(p_school_id, array['Finance','Fees','Pending Fees']) then raise exception 'You cannot open the fee records of this school' using errcode = '42501'; end if;
 return jsonb_build_object(
  'years', coalesce((select jsonb_object_agg(y.name, y.status) from public.academic_years y where y.school_id = p_school_id), '{}'::jsonb),
  'students', coalesce((select jsonb_agg(jsonb_build_object('id', p.person_id, 'name', p.full_name, 'classes', h.classes, 'details', (
     select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(p.details) e(k, v)
      where k in ('admission_number','roll_number','joining_standard','standard','section','academic_group','academic_year','status','father_name','father_phone','father_mobile','mother_name','mother_phone','mother_mobile','guardian_name','guardian_phone','guardian_mobile','guardian_relationship','primary_contact'))) order by p.full_name, p.person_id)
    from public.school_people p left join (select person_id, jsonb_object_agg(academic_year, standard) classes from public.academic_year_students where school_id = p_school_id group by 1) h on h.person_id = p.person_id where p.school_id = p_school_id and p.record_type = 'Student'), '[]'::jsonb),
  'staff', coalesce((select jsonb_agg(jsonb_build_object('id', p.person_id, 'name', p.full_name, 'type', p.record_type) order by p.full_name, p.person_id)
    from public.school_people p where p.school_id = p_school_id and p.record_type in ('Teacher','Staff')), '[]'::jsonb));
end; $$;
