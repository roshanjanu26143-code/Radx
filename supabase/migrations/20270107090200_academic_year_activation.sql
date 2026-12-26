-- Academic Year Management, part 3: preparing the next year, activating it in one step, and reading finished years.

/** Teachers the Admin has chosen for the next year. Nothing is copied from the old year unless the Admin keeps it class by class. */
create table if not exists public.academic_year_teacher_plan (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on delete cascade, year_id uuid not null references public.academic_years(id) on delete cascade,
 standard text not null, section text not null, subject text, teacher_person_id text not null, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
 foreign key (school_id, teacher_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade);
create unique index if not exists academic_year_teacher_plan_one on public.academic_year_teacher_plan(year_id, standard, section, lower(coalesce(subject, '')));
alter table public.academic_year_teacher_plan enable row level security;
revoke all on public.academic_year_teacher_plan from public, anon, authenticated;

/** The classes of the next year with the number of students the decisions give them. */
create or replace function private.ay_next_classes(p_school_id text)
returns table(standard text, section text, group_name text, students bigint) language sql stable security definer set search_path = '' as $$
 with y as (select * from private.ay_current(p_school_id)), n as (select * from private.ay_upcoming(p_school_id)),
 k as (select p.to_standard st, p.to_section se, p.to_group gr from public.academic_year_promotions p, y where p.year_id = y.id and p.status in ('promoted','retained','group_approved')
  union all select private.student_standard(s.details), coalesce(s.details->>'section', ''), coalesce(s.details->>'academic_group', '') from public.school_people s, n where s.school_id = p_school_id and s.record_type = 'Student' and s.details->>'academic_year' = n.name and private.sub_person_counts(s.details)),
 a as (select z.name st, x se, '' gr, 0 c from private.ay_standards(p_school_id) z, unnest(z.sections) x)
 select st, se, max(gr), sum(c)::bigint from (select st, se, gr, 1 c from k where st <> '' union all select * from a) q group by st, se order by private.ay_order(p_school_id, st), se $$;

create or replace function public.academic_year_setup(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years; n public.academic_years;
begin
 perform private.ay_admin(p_school_id); y := private.ay_current(p_school_id); n := private.ay_upcoming(p_school_id);
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 return jsonb_build_object('year', y.name, 'status', y.status, 'next', private.ay_year_json(n), 'reviewed', coalesce(n.settings->'reviewed', '{}'),
  'classes', coalesce((select jsonb_agg(jsonb_build_object('standard', c.standard, 'section', c.section, 'group', c.group_name, 'students', c.students)) from private.ay_next_classes(p_school_id) c), '[]'),
  'now', coalesce((select jsonb_agg(jsonb_build_object('standard', a.standard_name, 'section', a.section_name, 'subject', a.subject_name, 'teacher', a.teacher_person_id) order by a.subject_name nulls first) from public.school_teacher_class_assignments a where a.school_id = p_school_id and a.is_active), '[]'),
  'plan', coalesce((select jsonb_agg(jsonb_build_object('standard', t.standard, 'section', t.section, 'subject', t.subject, 'teacher', t.teacher_person_id) order by t.subject nulls first) from public.academic_year_teacher_plan t where t.year_id = n.id), '[]'),
  'group_teachers', coalesce((select jsonb_agg(jsonb_build_object('standard', g.standard, 'sections', to_jsonb(g.sections), 'subject', x->>'subject', 'teacher', x->>'teacher')) from public.academic_year_groups g, jsonb_array_elements(g.teachers) x where g.year_id = y.id), '[]'),
  'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', person_id, 'name', full_name) order by full_name) from public.school_people where school_id = p_school_id and record_type = 'Teacher' and private.sub_person_counts(details)), '[]'),
  'subjects', coalesce((select jsonb_agg(jsonb_build_object('standard', q.standard_name, 'now', q.a, 'next', q.b) order by private.ay_order(p_school_id, q.standard_name)) from (select standard_name, coalesce(jsonb_agg(subject_name order by subject_name) filter (where academic_year = y.name), '[]') a, coalesce(jsonb_agg(subject_name order by subject_name) filter (where academic_year = n.name), '[]') b
     from public.school_academic_subjects where school_id = p_school_id and is_active and academic_year in (y.name, n.name) group by 1) q), '[]'),
  'periods', jsonb_build_object('now', (select count(*) from public.school_timetable_periods where school_id = p_school_id and academic_year = y.name and is_active), 'next', (select count(*) from public.school_timetable_periods where school_id = p_school_id and academic_year = n.name and is_active)),
  'special', coalesce((select jsonb_agg(standard_name order by private.ay_order(p_school_id, standard_name)) from public.school_standard_attendance_settings where school_id = p_school_id and special_classes), '[]'),
  'admitted', (select count(*) from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and s.details->>'academic_year' = n.name));
end; $$;

create or replace function private.ay_need_next(p_school_id text)
returns public.academic_years language plpgsql security definer set search_path = '' as $$
declare n public.academic_years;
begin
 perform private.ay_admin(p_school_id); select * into n from public.academic_years where school_id = p_school_id and status = 'upcoming' for update;
 if n.id is null then raise exception 'Create the next academic year first'; end if;
 return n;
end; $$;
/** Marks one part of the preparation as looked at. Changing that part later opens it again. */
create or replace function public.academic_year_setup_review(p_school_id text, p_step text, p_done boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.academic_years := private.ay_need_next(p_school_id);
begin
 if p_step not in ('sections','teachers','subjects','timetable','exams','attendance') then raise exception 'Unknown step'; end if;
 update public.academic_years set settings = jsonb_set(settings, '{reviewed}', case when p_done then coalesce(settings->'reviewed', '{}')||jsonb_build_object(p_step, now()) else coalesce(settings->'reviewed', '{}') - p_step end), updated_at = now() where id = n.id;
 perform private.ay_log(p_school_id, case when p_done then 'setup_reviewed' else 'setup_reopened' end, 'academic_year', n.name, jsonb_build_object('part', p_step));
end; $$;
create or replace function public.academic_year_plan_save(p_school_id text, p_standard text, p_section text, p_rows jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.academic_years := private.ay_need_next(p_school_id); v integer;
begin
 if not (coalesce(p_section, '') = any(private.ay_sections(p_school_id, p_standard, null))) then raise exception 'This class does not exist'; end if;
 if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 40 then raise exception 'The list of teachers is not valid'; end if;
 if exists (select 1 from jsonb_array_elements(p_rows) x where not exists (select 1 from public.school_people t where t.school_id = p_school_id and t.person_id = x->>'teacher' and t.record_type = 'Teacher' and private.sub_person_counts(t.details))) then raise exception 'Choose teachers who work at this school'; end if;
 delete from public.academic_year_teacher_plan where year_id = n.id and standard = p_standard and section = p_section;
 begin insert into public.academic_year_teacher_plan(school_id, year_id, standard, section, subject, teacher_person_id) select p_school_id, n.id, p_standard, p_section, nullif(btrim(x->>'subject'), ''), x->>'teacher' from jsonb_array_elements(p_rows) x;
 exception when unique_violation then raise exception 'A subject can have one teacher in a class'; end;
 get diagnostics v = row_count;
 perform private.ay_log(p_school_id, 'teachers_planned', 'class', p_standard||' '||p_section, jsonb_build_object('year', n.name, 'teachers', v));
end; $$;
/** Copies the subject list of the chosen standards after the Admin has looked at it. Subjects that are there already stay. */
create or replace function public.academic_year_copy_subjects(p_school_id text, p_standards text[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n public.academic_years := private.ay_need_next(p_school_id); y public.academic_years := private.ay_current(p_school_id); v integer;
begin
 insert into public.school_academic_subjects(school_id, academic_year, standard_name, subject_code, subject_name, subject_type, group_name, is_active, created_by)
 select s.school_id, n.name, s.standard_name, s.subject_code, s.subject_name, s.subject_type, s.group_name, true, auth.uid() from public.school_academic_subjects s where s.school_id = p_school_id and s.academic_year = y.name and s.is_active and s.standard_name = any(p_standards)
  and not exists (select 1 from public.school_academic_subjects x where x.school_id = s.school_id and x.academic_year = n.name and x.standard_name = s.standard_name and lower(x.subject_name) = lower(s.subject_name) and coalesce(x.group_name, '') = coalesce(s.group_name, ''));
 get diagnostics v = row_count;
 if v > 0 then perform private.ay_log(p_school_id, 'subjects_copied', 'academic_year', n.name, jsonb_build_object('standards', p_standards, 'subjects', v)); end if;
 return v;
end; $$;
create or replace function public.academic_year_copy_periods(p_school_id text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n public.academic_years := private.ay_need_next(p_school_id); y public.academic_years := private.ay_current(p_school_id); v integer;
begin
 if exists (select 1 from public.school_timetable_periods where school_id = p_school_id and academic_year = n.name) then raise exception 'Period times for % exist already', n.name; end if;
 insert into public.school_timetable_periods(school_id, academic_year, period_number, period_label, start_time, end_time, is_break, is_active) select school_id, n.name, period_number, period_label, start_time, end_time, is_break, true from public.school_timetable_periods where school_id = p_school_id and academic_year = y.name and is_active;
 get diagnostics v = row_count;
 perform private.ay_log(p_school_id, 'periods_copied', 'academic_year', n.name, jsonb_build_object('periods', v));
 return v;
end; $$;

-- ---------------------------------------------------------------------
-- What is still missing before the next year can start
-- ---------------------------------------------------------------------
create or replace function private.ay_blockers(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years := private.ay_current(p_school_id); n public.academic_years := private.ay_upcoming(p_school_id); b jsonb; v integer; v_nosec integer; o jsonb := '[]';
begin
 if y.status is distinct from 'closing' then return '[{"key":"closing","text":"The closing has not started"}]'; end if;
 if y.records_confirmed_at is null then o := o || '{"key":"records","text":"The records are not confirmed as complete"}'::jsonb; end if;
 b := private.ay_backup_state(y);
 if b->>'state' <> 'ready' then o := o || jsonb_build_object('key', 'backup', 'text', b->>'text', 'stale', b->>'state' = 'stale'); end if;
 select count(*) filter (where status = 'pending'), count(*) filter (where status in ('promoted','retained') and to_section = '' and cardinality(private.ay_sections(p_school_id, to_standard, to_group)) > 0) into v, v_nosec from public.academic_year_promotions where year_id = y.id;
 if v > 0 then o := o || jsonb_build_object('key', 'promotion', 'text', v||case when v = 1 then ' student is' else ' students are' end||' not decided yet'); end if;
 if v_nosec > 0 then o := o || jsonb_build_object('key', 'sections', 'text', v_nosec||case when v_nosec = 1 then ' student has' else ' students have' end||' no section for the next year'); end if;
 if not exists (select 1 from public.academic_year_promotions where year_id = y.id) then o := o || '{"key":"promotion","text":"There are no students in this year"}'::jsonb; end if;
 if n.id is null then o := o || '{"key":"next","text":"The next academic year is not created"}'::jsonb;
 else select 6 - count(*) into v from jsonb_object_keys(coalesce(n.settings->'reviewed', '{}')) k where k in ('sections','teachers','subjects','timetable','exams','attendance'); if v > 0 then o := o || jsonb_build_object('key', 'setup', 'text', v||case when v = 1 then ' part' else ' parts' end||' of the new year setup not reviewed'); end if; end if;
 return o;
end; $$;

/** Closes the old year and starts the next one in a single step: either everything below happens, or nothing. */
create or replace function public.academic_year_activate(p_school_id text, p_confirm text, p_accept_older_backup boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; n public.academic_years; v_open jsonb; v jsonb; v_teachers integer;
begin
 perform private.ay_admin(p_school_id); perform private.ay_recent_login();
 perform pg_advisory_xact_lock(hashtextextended('academic_year:'||p_school_id, 0));
 select * into y from public.academic_years where school_id = p_school_id and status in ('active','closing') for update; select * into n from public.academic_years where school_id = p_school_id and status = 'upcoming' for update;
 if y.id is null or n.id is null then raise exception 'Create the next academic year first'; end if;
 if btrim(coalesce(p_confirm, '')) <> n.name then raise exception 'Type % to confirm', n.name; end if;
 lock table public.school_people in share row exclusive mode;     -- nobody is admitted or edited between the snapshot and the change
 perform private.ay_prepare(y);
 select coalesce(jsonb_agg(x), '[]') into v_open from jsonb_array_elements(private.ay_blockers(p_school_id)) x where not (coalesce(p_accept_older_backup, false) and x->>'key' = 'backup' and coalesce((x->>'stale')::boolean, false));
 if jsonb_array_length(v_open) > 0 then raise exception '%', (select string_agg(x->>'text', '. ') from jsonb_array_elements(v_open) x)||'.'; end if;

 -- 1. The finished year, exactly as it was
 insert into public.academic_year_snapshots(school_id, academic_year, kind, data) values
  (p_school_id, y.name, 'standards', coalesce((select standards from public.school_workspace_state where school_id = p_school_id), '[]')),
  (p_school_id, y.name, 'teacher_allotments', coalesce((select jsonb_agg(jsonb_build_object('standard', a.standard_name, 'section', a.section_name, 'subject', a.subject_name, 'teacher', a.teacher_person_id, 'name', p.full_name)) from public.school_teacher_class_assignments a left join public.school_people p on p.school_id = a.school_id and p.person_id = a.teacher_person_id where a.school_id = p_school_id and a.is_active), '[]')),
  (p_school_id, y.name, 'staff', coalesce((select jsonb_agg(jsonb_build_object('person_id', person_id, 'type', record_type, 'name', full_name, 'details', details) order by record_type, full_name) from public.school_people where school_id = p_school_id and record_type <> 'Student'), '[]')),
  (p_school_id, y.name, 'transport', coalesce((select jsonb_agg(jsonb_build_object('student', a.student_person_id, 'route', r.route_name, 'bus', b.registration_number, 'stop', s.stop_name, 'monthly_fee', a.monthly_fee, 'from', a.start_date, 'to', a.end_date, 'status', a.status)) from public.school_transport_allotments a left join public.school_transport_routes r on r.id = a.route_id left join public.school_transport_buses b on b.id = a.bus_id left join public.school_transport_stops s on s.id = a.pickup_stop_id where a.school_id = p_school_id), '[]')),
  (p_school_id, y.name, 'hostel', coalesce((select jsonb_agg(jsonb_build_object('student', student_person_id, 'room', room, 'from', joined_on, 'to', left_on)) from public.hostel_students where school_id = p_school_id), '[]'))
 on conflict (school_id, academic_year, kind) do update set data = excluded.data, recorded_at = now();
 insert into public.academic_year_students(school_id, academic_year, person_id, admission_number, full_name, standard, section, group_name, roll_number, outcome, outcome_note, details)
 select p_school_id, y.name, s.person_id, private.ay_admission(s), s.full_name, private.student_standard(s.details), coalesce(s.details->>'section', ''), coalesce(s.details->>'academic_group', ''), coalesce(s.details->>'roll_number', ''),
  case when p.status like 'group\_%' and p.status <> 'group_approved' or p.status in ('waitlisted','rejected') then 'group_pending' else p.status end, p.reason, s.details
 from public.academic_year_promotions p join public.school_people s on s.school_id = p.school_id and s.person_id = p.person_id where p.year_id = y.id
 on conflict (school_id, academic_year, person_id) do nothing;
 -- students who left during the year
 insert into public.academic_year_students(school_id, academic_year, person_id, admission_number, full_name, standard, section, group_name, roll_number, outcome, details)
 select p_school_id, y.name, s.person_id, private.ay_admission(s), s.full_name, private.student_standard(s.details), coalesce(s.details->>'section', ''), coalesce(s.details->>'academic_group', ''), coalesce(s.details->>'roll_number', ''), case when lower(btrim(s.details->>'status')) = 'transferred' then 'transferred' else 'inactive' end, s.details
 from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and not private.sub_person_counts(s.details) and coalesce(nullif(s.details->>'academic_year', ''), y.name) = y.name
 on conflict (school_id, academic_year, person_id) do nothing;

 -- 2. The same student rows move on. Nobody is created or deleted, and admission numbers stay.
 update public.school_people s set updated_at = now(), details = (s.details - 'roll_number' - 'group_status') || jsonb_build_object('admission_standard', coalesce(nullif(s.details->>'admission_standard', ''), private.student_standard(s.details))) ||
  case when p.status in ('promoted','retained','group_approved') then jsonb_build_object('joining_standard', p.to_standard, 'section', p.to_section, 'academic_group', p.to_group, 'academic_year', n.name)
   when p.status in ('completed','transferred','inactive') then jsonb_build_object('status', case p.status when 'completed' then 'Graduated' when 'transferred' then 'Transferred' else 'Inactive' end, 'left_on', coalesce(p.leave_date, y.ends_on), 'last_standard', p.from_standard, 'last_section', p.from_section, 'joining_standard', '', 'section', '', 'academic_group', '')
   else jsonb_build_object('joining_standard', '', 'section', '', 'academic_group', '', 'academic_year', n.name, 'group_status', 'Waiting for the group in '||p.to_standard, 'last_standard', p.from_standard, 'last_section', p.from_section) end
 from public.academic_year_promotions p where p.year_id = y.id and s.school_id = p.school_id and s.person_id = p.person_id;
 update public.school_people set details = details - 'standard' where school_id = p_school_id and record_type = 'Student' and details ? 'standard' and details ? 'joining_standard';
 update public.academic_year_promotions set applied_at = now(), updated_at = now() where year_id = y.id and status in ('promoted','retained','completed','transferred','inactive','group_approved');
 perform private.ay_rolls(p_school_id, n.name);

 -- 3. Teachers: last year's allotments end, only the reviewed plan starts
 update public.school_teacher_class_assignments set is_active = false, updated_at = now() where school_id = p_school_id and is_active;
 insert into public.school_teacher_class_assignments(school_id, teacher_person_id, standard_name, section_name, subject_name, is_active) select school_id, teacher_person_id, standard, section, subject, true from public.academic_year_teacher_plan where year_id = n.id;
 get diagnostics v_teachers = row_count;
 perform private.ay_group_subjects(g.id, n.name) from public.academic_year_groups g where g.year_id = y.id and exists (select 1 from public.academic_year_promotions where group_id = g.id and status = 'group_approved');

 -- 4. The years change places
 update public.academic_years set status = 'archived', archived_at = now(), archived_by = auth.uid(), updated_at = now() where id = y.id;
 update public.academic_years set status = 'active', activated_at = now(), activated_by = auth.uid(), updated_at = now() where id = n.id;
 select jsonb_object_agg(status, c) into v from (select status, count(*) c from public.academic_year_promotions where year_id = y.id group by 1) q;
 perform private.ay_log(p_school_id, 'year_activated', 'academic_year', n.name, jsonb_build_object('archived', y.name, 'students', v, 'teachers', v_teachers, 'older_backup_accepted', p_accept_older_backup));
 return jsonb_build_object('archived', y.name, 'active', n.name, 'students', v);
end; $$;

-- ---------------------------------------------------------------------
-- Overview
-- ---------------------------------------------------------------------
create or replace function public.academic_year_overview(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; n public.academic_years; h public.academic_years; v_list jsonb; v_p jsonb; v_setup integer; b jsonb;
begin
 perform private.ay_admin(p_school_id); y := private.ay_current(p_school_id); n := private.ay_upcoming(p_school_id); h := private.ay_hs_year(p_school_id);
 if y.id is null then return jsonb_build_object('today', private.ay_today(), 'year', null); end if;
 perform private.ay_prepare(y);
 v_list := private.ay_checklist(y); b := private.ay_backup_state(y);
 select jsonb_build_object('total', count(*), 'open', count(*) filter (where status = 'pending'), 'decided', count(*) filter (where track <> 'groups' and status <> 'pending'), 'normal', count(*) filter (where track <> 'groups'), 'groups', count(*) filter (where track = 'groups'),
   'counts', (select coalesce(jsonb_object_agg(status, c), '{}') from (select status, count(*) c from public.academic_year_promotions where year_id = y.id group by 1) q)) into v_p from public.academic_year_promotions where year_id = y.id;
 select count(*) into v_setup from jsonb_object_keys(coalesce(n.settings->'reviewed', '{}')) k where k in ('sections','teachers','subjects','timetable','exams','attendance');
 return jsonb_build_object('today', private.ay_today(), 'year', private.ay_year_json(y), 'next', private.ay_year_json(n), 'closing_due', private.ay_today() >= y.ends_on - y.notice_days, 'can_start', private.ay_today() >= y.ends_on - greatest(y.notice_days, 60), 'days_left', y.ends_on - private.ay_today(),
  'students', (select count(*) from private.ay_students(p_school_id, y.name)), 'teachers', (select count(*) from public.school_people where school_id = p_school_id and record_type = 'Teacher' and private.sub_person_counts(details)),
  'standards', (select count(*) from private.ay_standards(p_school_id)), 'sections', (select coalesce(sum(cardinality(sections)), 0) from private.ay_standards(p_school_id)),
  'archived', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'at', archived_at) order by name desc) from public.academic_years where school_id = p_school_id and status = 'archived'), '[]'),
  'checklist', jsonb_build_object('total', jsonb_array_length(v_list), 'open', private.ay_open_items(v_list), 'missing', (select coalesce(sum((x->>'count')::integer), 0) from jsonb_array_elements(v_list) x)), 'backup', b, 'promotion', v_p, 'setup', jsonb_build_object('done', v_setup, 'total', 6),
  'waiting_groups', case when h.status = 'archived' then (select count(*) from public.academic_year_promotions where year_id = h.id and track = 'groups' and applied_at is null) else 0 end,
  'leavers', (select count(*) from public.academic_year_promotions p where p.year_id = y.id and p.status in ('completed','transferred','inactive') and (exists (select 1 from public.school_transport_allotments a where a.school_id = p_school_id and a.student_person_id = p.person_id and a.status = 'active') or exists (select 1 from public.hostel_students s where s.school_id = p_school_id and s.student_person_id = p.person_id and s.left_on is null))),
  'blockers', case when y.status = 'closing' then private.ay_blockers(p_school_id) else '[]' end);
end; $$;

-- ---------------------------------------------------------------------
-- Archived years, read only
-- ---------------------------------------------------------------------
create or replace function public.academic_year_history(p_school_id text, p_year text, p_filter jsonb default '{}', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years; v_q text := lower(btrim(coalesce(p_filter->>'search', '')));
begin
 perform private.ay_admin(p_school_id); select * into y from public.academic_years where school_id = p_school_id and name = p_year and status = 'archived';
 if y.id is null then raise exception 'This year is not archived'; end if;
 return (with a as materialized (select r.*, private.ay_order(p_school_id, r.standard) ord from public.academic_year_students r where r.school_id = p_school_id and r.academic_year = p_year),
  f as (select * from a where (coalesce(p_filter->>'standard', '') = '' or standard = p_filter->>'standard') and (coalesce(p_filter->>'section', '') = '' or section = p_filter->>'section') and (coalesce(p_filter->>'outcome', '') = '' or outcome = p_filter->>'outcome') and (v_q = '' or lower(full_name) like '%'||v_q||'%' or lower(admission_number) like '%'||v_q||'%')),
  pg as (select * from f order by ord, section, lower(full_name), person_id limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0))
  select jsonb_build_object('year', private.ay_year_json(y), 'total', (select count(*) from f), 'classes', coalesce((select jsonb_agg(jsonb_build_object('standard', standard, 'section', section, 'students', c) order by ord, section) from (select ord, standard, section, count(*) c from a group by 1, 2, 3) q), '[]'),
   'outcomes', coalesce((select jsonb_object_agg(outcome, c) from (select outcome, count(*) c from a group by 1) q), '{}'),
   'rows', coalesce((select jsonb_agg(jsonb_build_object('person_id', pg.person_id, 'admission', admission_number, 'name', pg.full_name, 'standard', standard, 'section', section, 'group', group_name, 'roll', roll_number, 'outcome', outcome, 'note', outcome_note, 'photo', p.photo_path,
     'now', case when private.sub_person_counts(p.details) then nullif(concat_ws(' ', private.student_standard(p.details), p.details->>'section'), '') else p.details->>'status' end) order by ord, section, lower(pg.full_name), pg.person_id) from pg join public.school_people p on p.school_id = pg.school_id and p.person_id = pg.person_id), '[]')));
end; $$;

/** Totals of one finished year: classes, attendance, results, fees, teachers, transport. */
create or replace function public.academic_year_history_summary(p_school_id text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id); select * into y from public.academic_years where school_id = p_school_id and name = p_year and status = 'archived';
 if y.id is null then raise exception 'This year is not archived'; end if;
 return jsonb_build_object(
  'attendance', coalesce((select jsonb_agg(jsonb_build_object('standard', q.a, 'section', q.b, 'sessions', q.s, 'percent', round(q.p * 100.0 / nullif(q.t, 0), 1)) order by private.ay_order(p_school_id, q.a), q.b) from (select s.standard_name a, s.section_name b, count(distinct s.id) s, count(m.id) t, count(m.id) filter (where m.attendance_status = 'PRESENT') p from public.school_attendance_sessions s left join public.school_attendance_marks m on m.session_id = s.id where s.school_id = p_school_id and s.attendance_date between y.starts_on and y.ends_on group by 1, 2) q), '[]'),
  'exams', coalesce((select jsonb_agg(jsonb_build_object('exam', q.e, 'standard', q.a, 'section', q.b, 'papers', q.papers, 'average', q.avg, 'passed', q.pass, 'marks', q.t) order by q.d, private.ay_order(p_school_id, q.a), q.b) from (select k.exam_name e, min(k.exam_date) d, k.standard_name a, k.section_name b, count(distinct k.id) papers, round(avg(coalesce(m.marks_obtained, 0) * 100 / k.max_marks), 1) avg, count(m.id) t, count(m.id) filter (where m.marks_obtained >= k.pass_marks) pass from public.school_exam_schedules k join public.school_exam_marks m on m.exam_schedule_id = k.id where k.school_id = p_school_id and k.academic_year = p_year group by k.exam_name, k.standard_name, k.section_name) q), '[]'),
  'fees', jsonb_build_object('collected', (select coalesce(sum(paid_amount), 0) from public.school_fee_payments where school_id = p_school_id and academic_year = p_year), 'payments', (select count(*) from public.school_fee_payments where school_id = p_school_id and academic_year = p_year), 'discounts', (select coalesce(sum(d.discount_amount), 0) from public.school_fee_discounts d join public.school_fee_structures f on f.id = d.fee_structure_id where d.school_id = p_school_id and d.status = 'approved' and f.academic_year = p_year),
    'expected', (select coalesce(sum(f.amount), 0) from public.school_fee_structures f join public.academic_year_students s on s.school_id = f.school_id and s.academic_year = f.academic_year and f.standard_name in ('All Standards', s.standard) where f.school_id = p_school_id and f.academic_year = p_year and f.is_active)),
  'teachers', coalesce((select data from public.academic_year_snapshots where school_id = p_school_id and academic_year = p_year and kind = 'teacher_allotments'), '[]'), 'transport', coalesce((select jsonb_array_length(data) from public.academic_year_snapshots where school_id = p_school_id and academic_year = p_year and kind = 'transport'), 0),
  'staff', coalesce((select jsonb_agg(x - 'details') from public.academic_year_snapshots s, jsonb_array_elements(s.data) x where s.school_id = p_school_id and s.academic_year = p_year and s.kind = 'staff'), '[]'));
end; $$;

/** One student through all years: the permanent identity, and for each year what belonged to that year. */
create or replace function public.academic_year_history_student(p_school_id text, p_person text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.school_people;
begin
 perform private.ay_admin(p_school_id); select * into s from public.school_people where school_id = p_school_id and person_id = p_person and record_type = 'Student';
 if s.id is null then raise exception 'This student does not exist'; end if;
 return jsonb_build_object('id', s.person_id, 'name', s.full_name, 'admission', private.ay_admission(s), 'photo', s.photo_path, 'status', coalesce(nullif(s.details->>'status', ''), 'Active'), 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section', ''), 'group_status', s.details->>'group_status', 'admission_standard', coalesce(s.details->>'admission_standard', private.student_standard(s.details)),
  'years', coalesce((select jsonb_agg(jsonb_build_object('year', y.name, 'status', y.status, 'standard', coalesce(r.standard, private.student_standard(s.details)), 'section', coalesce(r.section, s.details->>'section', ''), 'group', coalesce(r.group_name, s.details->>'academic_group', ''), 'roll', coalesce(r.roll_number, s.details->>'roll_number', ''), 'outcome', r.outcome, 'note', r.outcome_note,
    'attendance', coalesce((select jsonb_agg(jsonb_build_object('month', q.m, 'sessions', q.t, 'present', q.p) order by q.m) from (select to_char(a.attendance_date, 'YYYY-MM') m, count(*) t, count(*) filter (where k.attendance_status = 'PRESENT') p from public.school_attendance_marks k join public.school_attendance_sessions a on a.id = k.session_id where k.school_id = p_school_id and k.student_person_id = p_person and a.attendance_date between y.starts_on and y.ends_on group by 1) q), '[]'),
    'exams', coalesce((select jsonb_agg(q.x order by q.d) from (select min(k.exam_date) d, jsonb_build_object('name', k.exam_name, 'date', min(k.exam_date), 'percent', round(sum(coalesce(m.marks_obtained, 0)) * 100 / nullif(sum(k.max_marks), 0), 1), 'papers', jsonb_agg(jsonb_build_object('subject', k.subject_name, 'mark', m.marks_obtained, 'max', k.max_marks, 'pass', k.pass_marks, 'absent', m.is_absent, 'remarks', m.remarks) order by k.subject_name)) x from public.school_exam_marks m join public.school_exam_schedules k on k.school_id = m.school_id and k.id = m.exam_schedule_id where m.school_id = p_school_id and m.student_person_id = p_person and k.academic_year = y.name group by k.exam_name) q), '[]'),
    'fees', coalesce((select jsonb_agg(jsonb_build_object('fee', f.fee_name, 'amount', f.amount, 'discount', d.v, 'paid', p.v, 'due', greatest(f.amount - d.v - p.v, 0)) order by f.due_date, f.fee_name) from public.school_fee_structures f cross join lateral (select coalesce(sum(discount_amount), 0) v from public.school_fee_discounts x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = p_person and x.status = 'approved') d cross join lateral (select coalesce(sum(paid_amount), 0) v from public.school_fee_payments x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = p_person) p
      where f.school_id = p_school_id and f.academic_year = y.name and (p.v > 0 or d.v > 0 or f.is_active and private.ay_fee_applies(p_school_id, p_person, y.name, s.details, f.standard_name))), '[]'),
    'transport', case when y.status = 'archived' then coalesce((select jsonb_agg(x) from public.academic_year_snapshots z, jsonb_array_elements(z.data) x where z.school_id = p_school_id and z.academic_year = y.name and z.kind = 'transport' and x->>'student' = p_person), '[]') else coalesce((select jsonb_agg(jsonb_build_object('route', t.route_name, 'bus', b.registration_number, 'stop', o.stop_name, 'monthly_fee', a.monthly_fee, 'from', a.start_date, 'to', a.end_date, 'status', a.status)) from public.school_transport_allotments a left join public.school_transport_routes t on t.id = a.route_id left join public.school_transport_buses b on b.id = a.bus_id left join public.school_transport_stops o on o.id = a.pickup_stop_id where a.school_id = p_school_id and a.student_person_id = p_person), '[]') end)
    order by y.name desc) from public.academic_years y left join public.academic_year_students r on r.school_id = y.school_id and r.academic_year = y.name and r.person_id = p_person where y.school_id = p_school_id and (r.person_id is not null or (y.status in ('active','closing') and private.sub_person_counts(s.details) and coalesce(nullif(s.details->>'academic_year', ''), y.name) <= y.name))), '[]'));
end; $$;
