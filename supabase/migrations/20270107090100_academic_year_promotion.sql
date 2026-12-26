-- Academic Year Management, part 2: promotion decisions and the separate group selection for Higher Secondary.
-- A decision is only a plan until the Admin activates the next year. A student who moves into a standard with groups is never placed
-- by a rule: only an approved selection gives a group and a section.

create table if not exists public.academic_year_groups (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on delete cascade,
 year_id uuid not null references public.academic_years(id) on delete cascade, standard text not null,
 name text not null check (length(btrim(name)) between 2 and 60), code text not null check (length(btrim(code)) between 1 and 12), description text check (length(description) <= 500),
 subjects text[] not null default '{}', capacity integer not null check (capacity between 1 and 2000), sections text[] not null default '{}',
 min_overall numeric(5,2) check (min_overall between 0 and 100), min_subjects jsonb not null default '[]'::jsonb, teachers jsonb not null default '[]'::jsonb,
 is_open boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index if not exists academic_year_groups_name on public.academic_year_groups(year_id, standard, lower(name));
create unique index if not exists academic_year_groups_code on public.academic_year_groups(year_id, standard, lower(code));

create table if not exists public.academic_year_promotions (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on delete cascade,
 year_id uuid not null references public.academic_years(id) on delete cascade, person_id text not null,
 track text not null default 'normal' check (track in ('normal','groups','final','unplaced')),
 status text not null default 'pending' check (status in ('pending','promoted','retained','completed','group_pending','group_submitted','group_review','group_approved','waitlisted','rejected','transferred','inactive')),
 from_standard text not null default '', from_section text not null default '', from_group text not null default '',
 to_standard text not null default '', to_section text not null default '', to_group text not null default '', section_manual boolean not null default false,
 reason text, leave_date date, decided_by uuid, decided_at timestamptz, applied_at timestamptz,
 group_id uuid references public.academic_year_groups(id) on delete restrict, selected_at timestamptz, selected_by text check (selected_by in ('family','office')), waitlisted_at timestamptz, message text,
 change_group_id uuid references public.academic_year_groups(id) on delete restrict, change_note text, change_at timestamptz,
 percent numeric(5,2) check (percent between 0 and 100), override_reason text, reminders integer not null default 0, reminded_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (year_id, person_id), foreign key (school_id, person_id) references public.school_people(school_id, person_id) on update cascade);
create index if not exists academic_year_promotions_status on public.academic_year_promotions(year_id, status);
create index if not exists academic_year_promotions_person on public.academic_year_promotions(school_id, person_id);
create index if not exists academic_year_promotions_group on public.academic_year_promotions(group_id) where group_id is not null;

/** Everything that happened to one application, including phone calls with the family. */
create table if not exists public.academic_year_group_events (
 id bigint generated always as identity primary key, promotion_id uuid not null references public.academic_year_promotions(id) on delete cascade,
 kind text not null, group_name text, note text, by_family boolean not null default false, by_user uuid default auth.uid(), at timestamptz not null default now());
create index if not exists academic_year_group_events_promotion on public.academic_year_group_events(promotion_id, at);

do $$ declare t text; begin
 foreach t in array array['academic_year_groups','academic_year_promotions','academic_year_group_events'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); end loop; end $$;

-- ---------------------------------------------------------------------
-- Proposals
-- ---------------------------------------------------------------------
create or replace function private.ay_sections(p_school_id text, p_standard text, p_group text)
returns text[] language sql stable security definer set search_path = '' as $$
 select coalesce((select case when s.groups is not null and coalesce(p_group, '') <> '' then coalesce((select array_agg(x order by n) from jsonb_array_elements_text(case when jsonb_typeof(s.group_sections->p_group) = 'array' then s.group_sections->p_group else '[]' end) with ordinality q(x, n)), '{}') else s.sections end
  from private.ay_standards(p_school_id) s where s.name = p_standard), '{}') $$;

/** Works out the next standard and the section by the school's own rules. Never touches a decided row's outcome or a section chosen by hand. */
create or replace function private.ay_propose(p_year uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_rule text;
begin
 select * into y from public.academic_years where id = p_year; v_rule := coalesce(y.settings->>'section_rule', 'same');
 with std as materialized (select s.*, private.ay_next(y.school_id, y.settings, s.name) nxt from private.ay_standards(y.school_id) s),
 n as (select p.id, case when a.name is null then 'unplaced' when a.nxt = '' then 'final' when a.groups is null and b.groups is not null then 'groups' else 'normal' end track, coalesce(a.nxt, '') nxt, case when b.groups is not null and a.groups is not null then p.from_group else '' end grp
  from public.academic_year_promotions p left join std a on a.name = p.from_standard left join std b on b.name = a.nxt
  where p.year_id = p_year and p.applied_at is null and p.status in ('pending','group_pending') and (p_ids is null or p.id = any(p_ids)))
 update public.academic_year_promotions p set track = n.track, to_standard = n.nxt, to_group = n.grp, status = case when n.track = 'groups' then 'group_pending' else 'pending' end,
  to_section = case when n.track = 'normal' and p.section_manual and p.to_standard = n.nxt then p.to_section else '' end, section_manual = p.section_manual and n.track = 'normal' and p.to_standard = n.nxt, updated_at = now()
 from n where n.id = p.id;
 update public.academic_year_promotions p set to_section = q.section, updated_at = now() from (
  select r.id, case v_rule when 'same' then case when r.from_section = any(z.sections) then r.from_section else '' end
    when 'even' then case when cardinality(z.sections) = 0 then '' else z.sections[1 + ((row_number() over (partition by r.to_standard, r.to_group order by lower(s.full_name), s.person_id) - 1) % cardinality(z.sections))::integer] end else '' end section
  from public.academic_year_promotions r join public.school_people s on s.school_id = r.school_id and s.person_id = r.person_id cross join lateral (select private.ay_sections(y.school_id, r.to_standard, r.to_group) sections offset 0) z
  where r.year_id = p_year and r.track = 'normal' and r.status in ('pending','promoted') and not r.section_manual and r.applied_at is null) q
 where p.id = q.id and p.to_section <> q.section;
end; $$;

/** Keeps the list in step with the student records while the year is closing. */
create or replace function private.ay_prepare(y public.academic_years)
returns void language plpgsql security definer set search_path = '' as $$
declare v_new uuid[]; v_moved uuid[];
begin
 if y.status <> 'closing' then return; end if;
 delete from public.academic_year_promotions p where p.year_id = y.id and p.applied_at is null and p.status in ('pending','group_pending') and not exists (select 1 from private.ay_students(y.school_id, y.name) s where s.person_id = p.person_id);
 with x as (insert into public.academic_year_promotions(school_id, year_id, person_id, from_standard, from_section, from_group)
  select y.school_id, y.id, s.person_id, private.student_standard(s.details), coalesce(s.details->>'section', ''), coalesce(s.details->>'academic_group', '') from private.ay_students(y.school_id, y.name) s
  on conflict (year_id, person_id) do nothing returning id) select array_agg(id) into v_new from x;
 with x as (update public.academic_year_promotions p set from_standard = private.student_standard(s.details), from_section = coalesce(s.details->>'section', ''), from_group = coalesce(s.details->>'academic_group', ''), status = case when p.status in ('transferred','inactive') then p.status else 'pending' end, updated_at = now()
  from public.school_people s where p.year_id = y.id and p.applied_at is null and p.group_id is null and s.school_id = p.school_id and s.person_id = p.person_id
   and (p.from_standard, p.from_section, p.from_group) is distinct from (private.student_standard(s.details), coalesce(s.details->>'section', ''), coalesce(s.details->>'academic_group', '')) returning p.id) select array_agg(id) into v_moved from x;
 if v_new is not null or v_moved is not null then perform private.ay_propose(y.id, coalesce(v_new, '{}') || coalesce(v_moved, '{}')); end if;
end; $$;

create or replace function private.ay_pick_year(p_school_id text, p_year text)
returns public.academic_years language sql stable security definer set search_path = '' as $$
 select * from public.academic_years where school_id = p_school_id and case when p_year is null then status in ('active','closing') else name = p_year end $$;

/** One page of the promotion list with the totals the filters need. */
create or replace function public.academic_year_promotions(p_school_id text, p_filter jsonb default '{}', p_limit integer default 50, p_offset integer default 0, p_year text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_q text := lower(btrim(coalesce(p_filter->>'search', ''))); v jsonb;
begin
 perform private.ay_admin(p_school_id); y := private.ay_pick_year(p_school_id, p_year);
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 perform private.ay_prepare(y);
 with a as materialized (select p.*, s.full_name, private.ay_admission(s) adm, s.photo_path, g.name group_name, private.ay_order(p_school_id, p.from_standard) ord from public.academic_year_promotions p join public.school_people s on s.school_id = p.school_id and s.person_id = p.person_id left join public.academic_year_groups g on g.id = p.group_id where p.year_id = y.id),
 f as (select * from a where (coalesce(p_filter->>'standard', '') = '' or from_standard = p_filter->>'standard') and (coalesce(p_filter->>'section', '') = '' or from_section = p_filter->>'section') and (coalesce(p_filter->>'status', '') = '' or status = p_filter->>'status')
   and (coalesce(p_filter->>'group', '') = '' or group_id::text = p_filter->>'group' or coalesce(nullif(to_group, ''), from_group) = p_filter->>'group') and (v_q = '' or lower(full_name) like '%'||v_q||'%' or lower(adm) like '%'||v_q||'%')),
 pg as (select * from f order by ord, from_section, lower(full_name), person_id limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0))
 select jsonb_build_object('year', y.name, 'status', y.status, 'next', coalesce((private.ay_upcoming(p_school_id)).name, case when y.status = 'archived' then (select name from public.academic_years where school_id = p_school_id and name > y.name order by name limit 1) end),
  'total', (select count(*) from f), 'counts', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from a group by 1) q), '{}'),
  'classes', coalesce((select jsonb_agg(jsonb_build_object('standard', from_standard, 'section', from_section, 'to', nxt, 'track', track, 'students', n, 'open', o) order by ord, from_section) from (select ord, from_standard, from_section, max(to_standard) filter (where status <> 'retained') nxt, min(track) track, count(*) n, count(*) filter (where status in ('pending','group_pending')) o from a group by 1, 2, 3) q), '[]'),
  'no_section', (select count(*) from a where track = 'normal' and status in ('pending','promoted') and to_section = '' and cardinality(private.ay_sections(p_school_id, to_standard, to_group)) > 0),
  'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'person_id', person_id, 'name', full_name, 'photo', photo_path, 'admission', adm, 'from', from_standard, 'section', from_section, 'group', from_group, 'to', to_standard, 'to_section', to_section, 'to_group', to_group, 'manual', section_manual, 'track', track, 'status', status, 'selected', group_name, 'reason', reason, 'applied', applied_at is not null) order by ord, from_section, lower(full_name), person_id) from pg), '[]')) into v;
 return v;
end; $$;

/**
 * Decides for the whole school, standards, sections or chosen students. For more than chosen students only undecided ones are touched,
 * so a decision made for one student is never overwritten by a later bulk step. Students of the group selection are always left out of Promote.
 */
create or replace function public.academic_year_decide(p_school_id text, p_scope jsonb, p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_ids uuid[]; v_single boolean := p_scope ? 'ids'; v_reason text := nullif(btrim(left(coalesce(p_data->>'reason', ''), 500)), ''); v_done integer := 0; v_groups integer := 0; v_nosec integer := 0; v_unplaced integer := 0; v_section text := btrim(coalesce(p_data->>'section', '')); v_bad text;
begin
 perform private.ay_admin(p_school_id);
 select * into y from public.academic_years where id = (private.ay_current(p_school_id)).id for update;
 if y.status is distinct from 'closing' then raise exception 'Start the closing of the academic year first'; end if;
 if p_action not in ('promote','retain','transfer','inactive','section','reset') then raise exception 'Unknown action'; end if;
 perform private.ay_prepare(y);
 select array_agg(p.id) into v_ids from public.academic_year_promotions p where p.year_id = y.id and p.applied_at is null and case
   when v_single then p.id::text in (select jsonb_array_elements_text(p_scope->'ids'))
   when p_scope ? 'sections' then exists (select 1 from jsonb_array_elements(p_scope->'sections') x where x->>'standard' = p.from_standard and x->>'section' = p.from_section)
   when p_scope ? 'standards' then p.from_standard in (select jsonb_array_elements_text(p_scope->'standards')) else coalesce((p_scope->>'all')::boolean, false) end
  and (v_single or p.status in ('pending','group_pending') or p_action = 'section');
 if v_ids is null then raise exception 'There is nobody left to decide in this selection'; end if;
 if p_action = 'promote' then
  select count(*) filter (where track = 'groups'), count(*) filter (where track = 'unplaced'), count(*) filter (where track = 'normal' and to_section = '' and cardinality(private.ay_sections(p_school_id, to_standard, to_group)) > 0) into v_groups, v_unplaced, v_nosec
  from public.academic_year_promotions where id = any(v_ids);
  -- someone retained or marked as leaving before gets a fresh proposal first
  update public.academic_year_promotions set status = 'pending', reason = null, leave_date = null, section_manual = false where id = any(v_ids) and status in ('retained','transferred','inactive') and group_id is null;
  perform private.ay_propose(y.id, v_ids);
  update public.academic_year_promotions p set status = case track when 'final' then 'completed' else 'promoted' end, reason = null, decided_by = auth.uid(), decided_at = now(), updated_at = now()
  where id = any(v_ids) and track in ('normal','final') and status = 'pending' and (track = 'final' or to_section <> '' or cardinality(private.ay_sections(p_school_id, to_standard, to_group)) = 0);
  get diagnostics v_done = row_count;
 elsif p_action = 'retain' then
  if v_reason is null then raise exception 'Write the reason for retaining'; end if;
  update public.academic_year_promotions set status = 'retained', to_standard = from_standard, to_section = from_section, to_group = from_group, group_id = null, change_group_id = null, waitlisted_at = null, reason = v_reason, decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = any(v_ids) and from_standard <> '';
  get diagnostics v_done = row_count;
 elsif p_action in ('transfer','inactive') then
  if v_reason is null then raise exception 'Write the reason'; end if;
  update public.academic_year_promotions set status = case p_action when 'transfer' then 'transferred' else 'inactive' end, to_standard = '', to_section = '', to_group = '', group_id = null, change_group_id = null, waitlisted_at = null, reason = v_reason, leave_date = coalesce(nullif(p_data->>'date', '')::date, y.ends_on), decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = any(v_ids);
  get diagnostics v_done = row_count;
 elsif p_action = 'section' then
  select from_standard||' to '||to_standard into v_bad from public.academic_year_promotions where id = any(v_ids) and (status not in ('pending','promoted','retained') or track = 'groups' and status <> 'retained' or not (v_section = any(private.ay_sections(p_school_id, to_standard, to_group)))) limit 1;
  if v_bad is not null then raise exception 'Section % does not exist for %', coalesce(nullif(v_section, ''), '(none)'), v_bad; end if;
  update public.academic_year_promotions set to_section = v_section, section_manual = true, updated_at = now() where id = any(v_ids); get diagnostics v_done = row_count;
 else
  update public.academic_year_promotions set status = 'pending', reason = null, leave_date = null, section_manual = false, group_id = null, change_group_id = null, waitlisted_at = null, decided_by = null, decided_at = null, updated_at = now() where id = any(v_ids); get diagnostics v_done = row_count;
  perform private.ay_propose(y.id, v_ids);
 end if;
 if v_done > 0 then perform private.ay_log(p_school_id, 'students_'||case p_action when 'promote' then 'promoted' when 'retain' then 'retained' when 'transfer' then 'transferred' when 'inactive' then 'inactivated' when 'section' then 'section_changed' else 'decision_reset' end, 'promotion', y.name,
  jsonb_strip_nulls(jsonb_build_object('students', v_done, 'scope', case when v_single then to_jsonb((select array_agg(person_id) from (select person_id from public.academic_year_promotions where id = any(v_ids) limit 50) q)) else p_scope end, 'section', nullif(v_section, ''), 'reason', v_reason))); end if;
 return jsonb_build_object('done', v_done, 'groups', v_groups, 'no_section', v_nosec, 'unplaced', v_unplaced);
end; $$;

-- ---------------------------------------------------------------------
-- Higher Secondary groups
-- ---------------------------------------------------------------------
/** The year whose students are choosing: the closing one, or the last archived one while places are still open, otherwise the present one for preparation. */
create or replace function private.ay_hs_year(p_school_id text)
returns public.academic_years language sql stable security definer set search_path = '' as $$
 select y.* from public.academic_years y where y.school_id = p_school_id and y.status <> 'upcoming'
 order by (y.status = 'closing') desc, (y.status = 'archived' and exists (select 1 from public.academic_year_promotions p where p.year_id = y.id and p.track = 'groups' and p.applied_at is null and p.status in ('group_pending','group_submitted','group_review','waitlisted','rejected'))) desc, (y.status = 'active') desc, y.name desc limit 1 $$;

create or replace function private.ay_group_taken(p_group uuid)
returns integer language sql stable security definer set search_path = '' as $$ select count(*)::integer from public.academic_year_promotions where group_id = p_group and status = 'group_approved' $$;

/** The marks of the chosen exam as percentages, for one student. */
create or replace function private.ay_marks(p_school_id text, p_person text, p_exam uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
 select case when count(*) > 0 then jsonb_build_object('overall', round(sum(case when m.is_absent then 0 else m.marks_obtained end) * 100 / nullif(sum(q.max_marks), 0), 2), 'subjects', jsonb_object_agg(lower(q.subject_name), round(case when m.is_absent then 0 else m.marks_obtained end * 100 / q.max_marks, 2))) end
 from public.school_exam_marks m join public.school_exam_schedules q on q.school_id = m.school_id and q.id = m.exam_schedule_id and q.is_published where m.school_id = p_school_id and m.student_person_id = p_person and q.exam_id = p_exam $$;

/** eligible, not_eligible with the reasons, or unknown when the marks that are needed do not exist. */
create or replace function private.ay_eligible(g public.academic_year_groups, p_marks jsonb, p_percent numeric)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_all numeric := coalesce(p_percent, (p_marks->>'overall')::numeric); x jsonb; v numeric; v_no jsonb := '[]'; v_miss boolean := false;
begin
 if g.min_overall is not null then if v_all is null then v_miss := true; elsif v_all < g.min_overall then v_no := v_no || jsonb_build_object('need', g.min_overall, 'has', v_all); end if; end if;
 for x in select * from jsonb_array_elements(g.min_subjects) loop
  v := (p_marks->'subjects'->>lower(x->>'subject'))::numeric;
  if v is null then v_miss := true; elsif v < (x->>'min')::numeric then v_no := v_no || jsonb_build_object('subject', x->>'subject', 'need', (x->>'min')::numeric, 'has', v); end if;
 end loop;
 return jsonb_build_object('status', case when jsonb_array_length(v_no) > 0 then 'not_eligible' when v_miss then 'unknown' else 'eligible' end, 'reasons', v_no, 'percent', v_all);
end; $$;

create or replace function private.ay_group_json(g public.academic_year_groups, p_admin boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', g.id, 'name', g.name, 'code', g.code, 'description', g.description, 'standard', g.standard, 'subjects', to_jsonb(g.subjects), 'min_overall', g.min_overall, 'min_subjects', g.min_subjects, 'capacity', g.capacity, 'taken', t.n, 'free', greatest(g.capacity - t.n, 0), 'open', g.is_open)
  || case when p_admin then jsonb_build_object('sections', to_jsonb(g.sections), 'waiting', (select count(*) from public.academic_year_promotions where group_id = g.id and status = 'waitlisted'),
   'applied', (select count(*) from public.academic_year_promotions where group_id = g.id and status in ('group_submitted','group_review')), 'teachers', coalesce((select jsonb_agg(x||jsonb_build_object('name', p.full_name)) from jsonb_array_elements(g.teachers) x left join public.school_people p on p.school_id = g.school_id and p.person_id = x->>'teacher'), '[]')) else '{}' end
 from (select private.ay_group_taken(g.id) n) t $$;

create or replace function public.academic_year_hs(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_from text; v_to text;
begin
 perform private.ay_admin(p_school_id); y := private.ay_hs_year(p_school_id);
 if y.id is null then raise exception 'Set up the current academic year first'; end if;
 perform private.ay_prepare(y);
 select a.name, b.name into v_from, v_to from private.ay_standards(p_school_id) a join private.ay_standards(p_school_id) b on b.name = private.ay_next(p_school_id, y.settings, a.name) where a.groups is null and b.groups is not null order by a.ord limit 1;
 return jsonb_build_object('year', y.name, 'year_status', y.status, 'from', v_from, 'to', v_to, 'next', coalesce((private.ay_upcoming(p_school_id)).name, (select name from public.academic_years where school_id = p_school_id and name > y.name order by name limit 1)),
  'open', coalesce((y.settings->>'hs_open')::boolean, false), 'until', y.settings->>'hs_until', 'exam', y.settings->>'exam', 'exam_name', (select exam_name from public.school_exams where id = (y.settings->>'exam')::uuid),
  'total', (select count(*) from public.academic_year_promotions where year_id = y.id and track = 'groups'), 'students', (select count(*) from private.ay_students(p_school_id, y.name) s where private.student_standard(s.details) = v_from),
  'counts', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.academic_year_promotions where year_id = y.id and track = 'groups' group by 1) q), '{}'),
  'groups', coalesce((select jsonb_agg(private.ay_group_json(g, true) order by g.name) from public.academic_year_groups g where g.year_id = y.id and g.standard = v_to), '[]'),
  'known_groups', coalesce((select to_jsonb(s.groups) from private.ay_standards(p_school_id) s where s.name = v_to), '[]'), 'known_sections', coalesce((select s.group_sections from private.ay_standards(p_school_id) s where s.name = v_to), '{}'),
  'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', person_id, 'name', full_name) order by full_name) from public.school_people where school_id = p_school_id and record_type = 'Teacher' and private.sub_person_counts(details)), '[]'));
end; $$;

/** Families can choose only while this is on. */
create or replace function public.academic_year_hs_open(p_school_id text, p_open boolean, p_until date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id); y := private.ay_hs_year(p_school_id);
 if p_open and y.status = 'active' then raise exception 'Start the closing of % first', y.name; end if;
 if p_open and not exists (select 1 from public.academic_year_groups where year_id = y.id and is_open) then raise exception 'Add at least one group first'; end if;
 if p_open and p_until < private.ay_today() then raise exception 'The last day is in the past'; end if;
 update public.academic_years set settings = settings || jsonb_build_object('hs_open', p_open, 'hs_until', p_until), updated_at = now() where id = y.id;
 perform private.ay_log(p_school_id, case when p_open then 'group_selection_opened' else 'group_selection_closed' end, 'group_selection', y.name, jsonb_build_object('until', p_until));
end; $$;

/** Adds the group and its sections to the school's Standards, which every other page uses. Returns the list the open browser must show. */
create or replace function private.ay_sync_group(p_school_id text, p_standard text, p_group text, p_sections text[])
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb; i integer; x jsonb;
begin
 select standards into v from public.school_workspace_state where school_id = p_school_id for update;
 for i in 0..coalesce(jsonb_array_length(v), 0) - 1 loop
  x := v->i;
  if jsonb_typeof(x->'groups') = 'array' then      -- the group list is shared by every standard with groups, sections are not
   if not exists (select 1 from jsonb_array_elements_text(x->'groups') g where g = p_group) then x := jsonb_set(x, '{groups}', (x->'groups') || to_jsonb(p_group)); end if;
   if jsonb_typeof(x->'groupSections') is distinct from 'object' then x := jsonb_set(x, '{groupSections}', '{}'); end if;
   if not (x->'groupSections') ? p_group then x := jsonb_set(x, array['groupSections', p_group], '[]'); end if;
   if x->>'name' = p_standard then
    x := jsonb_set(x, array['groupSections', p_group], (select coalesce(jsonb_agg(s order by n), '[]') from (select s, min(n) n from (select s, n from jsonb_array_elements_text(x->'groupSections'->p_group) with ordinality q(s, n) union all select s, n + 1000 from unnest(p_sections) with ordinality q(s, n)) a group by s) b));
    x := jsonb_set(x, '{sections}', (select coalesce(jsonb_agg(s order by n), '[]') from (select s, min(n) n from (select s, n from jsonb_array_elements_text(coalesce(x->'sections', '[]')) with ordinality q(s, n) union all select s, n + 1000 from unnest(p_sections) with ordinality q(s, n)) a group by s) b));
   end if;
   v := jsonb_set(v, array[i::text], x);
  end if;
 end loop;
 update public.school_workspace_state set standards = v, updated_at = now() where school_id = p_school_id and standards is distinct from v;
end; $$;

create or replace function public.academic_year_group_save(p_school_id text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; g public.academic_year_groups; v_id uuid := nullif(p->>'id', '')::uuid; v_to text; v_name text := upper(regexp_replace(btrim(coalesce(p->>'name', '')), '\s+', ' ', 'g')); v_code text := upper(btrim(coalesce(p->>'code', ''))); v_sub text[]; v_sec text[]; v_cap integer; v_min numeric; v_mins jsonb; v_teach jsonb; v_known text;
begin
 perform private.ay_admin(p_school_id); y := private.ay_hs_year(p_school_id); v_to := public.academic_year_hs(p_school_id)->>'to';
 if v_to is null then raise exception 'No standard of this school has groups. Add them under Academic, Standards.'; end if;
 if length(v_name) not between 2 and 60 then raise exception 'Enter the group name'; end if; if length(v_code) not between 1 and 12 then raise exception 'Enter a short code of up to 12 letters'; end if;
 select g2 into v_known from private.ay_standards(p_school_id) s, unnest(s.groups) g2 where s.name = v_to and lower(g2) = lower(v_name); v_name := coalesce(v_known, v_name);
 begin v_cap := (p->>'capacity')::integer; v_min := nullif(p->>'min_overall', '')::numeric; exception when others then raise exception 'Seats and percentages must be numbers'; end;
 if v_cap is null or v_cap not between 1 and 2000 then raise exception 'Enter the number of seats'; end if; if v_min not between 0 and 100 then raise exception 'A percentage is between 0 and 100'; end if;
 select coalesce(array_agg(s order by n), '{}') into v_sub from (select btrim(s) s, min(n) n from jsonb_array_elements_text(coalesce(p->'subjects', '[]')) with ordinality q(s, n) where btrim(s) <> '' group by 1) a;
 if cardinality(v_sub) not between 1 and 15 then raise exception 'Add the subjects of this group'; end if;
 select coalesce(array_agg(s order by n), '{}') into v_sec from (select case when upper(btrim(s)) like upper(v_name)||'-%' then upper(btrim(s)) else upper(v_name)||'-'||upper(regexp_replace(btrim(s), '\s+', '-', 'g')) end s, min(n) n from jsonb_array_elements_text(coalesce(p->'sections', '[]')) with ordinality q(s, n) where btrim(s) <> '' group by 1) a;
 if cardinality(v_sec) not between 1 and 10 then raise exception 'Add at least one section, such as A'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('subject', btrim(x->>'subject'), 'min', (x->>'min')::numeric)), '[]') into v_mins from jsonb_array_elements(coalesce(p->'min_subjects', '[]')) x where btrim(coalesce(x->>'subject', '')) <> '' and coalesce(x->>'min', '') <> '';
 if exists (select 1 from jsonb_array_elements(v_mins) x where (x->>'min')::numeric not between 0 and 100) then raise exception 'A percentage is between 0 and 100'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('subject', x->>'subject', 'teacher', x->>'teacher')), '[]') into v_teach from jsonb_array_elements(coalesce(p->'teachers', '[]')) x where coalesce(x->>'teacher', '') <> '';
 if exists (select 1 from jsonb_array_elements(v_teach) x where not exists (select 1 from public.school_people t where t.school_id = p_school_id and t.person_id = x->>'teacher' and t.record_type = 'Teacher')) then raise exception 'Choose teachers of this school'; end if;
 if v_id is not null then
  select * into g from public.academic_year_groups where id = v_id and school_id = p_school_id and year_id = y.id for update;
  if g.id is null then raise exception 'This group does not exist'; end if;
  if v_cap < private.ay_group_taken(g.id) then raise exception '% students are approved already, so there cannot be fewer seats', private.ay_group_taken(g.id); end if;
  if g.name <> v_name and exists (select 1 from public.academic_year_promotions where group_id = g.id and status = 'group_approved') then raise exception 'Students are approved for this group, so its name cannot change'; end if;
  if exists (select 1 from public.academic_year_promotions where group_id = g.id and status = 'group_approved' and to_section <> all(v_sec)) then raise exception 'Approved students are in a section you removed'; end if;
 end if;
 begin
  if v_id is null then insert into public.academic_year_groups(school_id, year_id, standard, name, code, description, subjects, capacity, sections, min_overall, min_subjects, teachers, is_open)
   values (p_school_id, y.id, v_to, v_name, v_code, nullif(btrim(left(coalesce(p->>'description', ''), 500)), ''), v_sub, v_cap, v_sec, v_min, v_mins, v_teach, coalesce((p->>'open')::boolean, true)) returning * into g;
  else update public.academic_year_groups set name = v_name, code = v_code, description = nullif(btrim(left(coalesce(p->>'description', ''), 500)), ''), subjects = v_sub, capacity = v_cap, sections = v_sec, min_overall = v_min, min_subjects = v_mins, teachers = v_teach, is_open = coalesce((p->>'open')::boolean, true), updated_at = now() where id = v_id returning * into g; end if;
 exception when unique_violation then raise exception 'Another group already has this name or code'; end;
 perform private.ay_sync_group(p_school_id, v_to, v_name, v_sec);
 perform private.ay_log(p_school_id, case when v_id is null then 'group_added' else 'group_changed' end, 'group', g.id::text, jsonb_build_object('group', v_name, 'seats', v_cap, 'sections', v_sec));
 return jsonb_build_object('id', g.id, 'standards', (select standards from public.school_workspace_state where school_id = p_school_id));
end; $$;
create or replace function public.academic_year_group_delete(p_school_id text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 perform private.ay_admin(p_school_id);
 if exists (select 1 from public.academic_year_promotions where school_id = p_school_id and (group_id = p_id or change_group_id = p_id)) then raise exception 'Students have chosen this group. Close it for new selections instead.'; end if;
 delete from public.academic_year_groups where school_id = p_school_id and id = p_id returning name into v;
 if v is null then raise exception 'This group does not exist'; end if;
 perform private.ay_log(p_school_id, 'group_removed', 'group', p_id::text, jsonb_build_object('group', v));
end; $$;

create or replace function public.academic_year_hs_list(p_school_id text, p_filter jsonb default '{}', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years; v_q text := lower(btrim(coalesce(p_filter->>'search', ''))); v jsonb;
begin
 perform private.ay_admin(p_school_id); y := private.ay_hs_year(p_school_id);
 with f as materialized (select p.*, s.full_name, s.photo_path, s.details, private.ay_admission(s) adm from public.academic_year_promotions p join public.school_people s on s.school_id = p.school_id and s.person_id = p.person_id
   where p.year_id = y.id and p.track = 'groups' and (coalesce(p_filter->>'status', '') = '' or p.status = p_filter->>'status' or (p_filter->>'status' = 'change' and p.change_group_id is not null)) and (coalesce(p_filter->>'section', '') = '' or p.from_section = p_filter->>'section') and (coalesce(p_filter->>'group', '') = '' or p.group_id::text = p_filter->>'group')
   and (v_q = '' or lower(s.full_name) like '%'||v_q||'%' or lower(private.ay_admission(s)) like '%'||v_q||'%')),
 pg as (select * from f order by case when status = 'waitlisted' then waitlisted_at end, from_section, lower(full_name), person_id limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0))
 select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'person_id', r.person_id, 'name', r.full_name, 'photo', r.photo_path, 'admission', r.adm, 'from', r.from_standard, 'section', r.from_section, 'status', r.status, 'group_id', r.group_id, 'group', g.name,
   'free', case when g.id is not null then greatest(g.capacity - private.ay_group_taken(g.id), 0) end, 'capacity', g.capacity, 'sections', to_jsonb(g.sections), 'eligible', case when g.id is not null then private.ay_eligible(g, m.v, r.percent) end, 'marks', m.v, 'percent', r.percent, 'to_section', r.to_section, 'selected_at', r.selected_at, 'selected_by', r.selected_by, 'message', r.message, 'override', r.override_reason,
   'waiting', case when r.status = 'waitlisted' then (select count(*) from public.academic_year_promotions w where w.group_id = r.group_id and w.status = 'waitlisted' and w.waitlisted_at <= r.waitlisted_at) end, 'change', case when c.id is not null then jsonb_build_object('group', c.name, 'note', r.change_note, 'at', r.change_at) end,
   'reminders', r.reminders, 'reminded_at', r.reminded_at, 'phone', (select x.phone from private.tp_contacts(r.details) x limit 1), 'applied', r.applied_at is not null,
   'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'group', e.group_name, 'note', e.note, 'family', e.by_family, 'at', e.at) order by e.at desc, e.id desc) from (select * from public.academic_year_group_events where promotion_id = r.id order by at desc, id desc limit 20) e), '[]')) order by case when r.status = 'waitlisted' then r.waitlisted_at end, r.from_section, lower(r.full_name), r.person_id)
  from pg r left join public.academic_year_groups g on g.id = r.group_id left join public.academic_year_groups c on c.id = r.change_group_id cross join lateral (select private.ay_marks(p_school_id, r.person_id, (y.settings->>'exam')::uuid) v) m), '[]')) into v;
 return v;
end; $$;

/** One selection, by the family in the portal or by the office for a family without the portal. */
create or replace function private.ay_select(p_promotion uuid, p_group uuid, p_note text, p_family boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.academic_year_promotions; g public.academic_year_groups; y public.academic_years;
begin
 select * into r from public.academic_year_promotions where id = p_promotion for update; select * into y from public.academic_years where id = r.year_id;
 select * into g from public.academic_year_groups where id = p_group and year_id = r.year_id and school_id = r.school_id;
 if r.id is null or r.track <> 'groups' then raise exception 'There is no group selection for this student'; end if;
 if g.id is null or not g.is_open then raise exception 'This group cannot be chosen'; end if;
 if r.applied_at is not null or r.status = 'group_approved' then raise exception 'The group is approved already. Ask the school office for a change.'; end if;
 if r.status not in ('group_pending','group_submitted','group_review','waitlisted','rejected') then raise exception 'This student does not choose a group'; end if;
 if r.group_id = g.id and r.status in ('group_submitted','group_review','waitlisted') and r.change_group_id is null then raise exception '% is chosen already', g.name; end if;
 if p_family and r.status in ('group_review','waitlisted') then       -- the school is already working on it, so this is a request and not a change
  if r.group_id = g.id then update public.academic_year_promotions set change_group_id = null, change_note = null, change_at = null, updated_at = now() where id = r.id; insert into public.academic_year_group_events(promotion_id, kind, group_name, by_family, by_user) values (r.id, 'change_withdrawn', g.name, true, null); return 'withdrawn'; end if;
  update public.academic_year_promotions set change_group_id = g.id, change_note = nullif(btrim(left(coalesce(p_note, ''), 300)), ''), change_at = now(), updated_at = now() where id = r.id;
  insert into public.academic_year_group_events(promotion_id, kind, group_name, note, by_family, by_user) values (r.id, 'change_requested', g.name, nullif(btrim(left(coalesce(p_note, ''), 300)), ''), true, null);
  return 'change_requested';
 end if;
 update public.academic_year_promotions set group_id = g.id, status = case when p_family then 'group_submitted' else 'group_review' end, selected_at = now(), selected_by = case when p_family then 'family' else 'office' end, message = null, waitlisted_at = null, change_group_id = null, change_note = null, change_at = null, override_reason = null, to_section = '', updated_at = now() where id = r.id;
 insert into public.academic_year_group_events(promotion_id, kind, group_name, note, by_family, by_user) values (r.id, 'selected', g.name, nullif(btrim(left(coalesce(p_note, ''), 300)), ''), p_family, case when p_family then null else auth.uid() end);
 return 'selected';
end; $$;

/** Places an approved student of an already activated year in the class. Before the activation this happens for everyone together. */
create or replace function private.ay_place(r public.academic_year_promotions, p_year text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 update public.school_people s set details = (s.details - 'group_status') || jsonb_build_object('joining_standard', r.to_standard, 'section', r.to_section, 'academic_group', r.to_group, 'academic_year', p_year), updated_at = now() where s.school_id = r.school_id and s.person_id = r.person_id;
 perform private.ay_rolls(r.school_id, p_year, r.to_standard, r.to_section);
 perform private.ay_group_subjects(r.group_id, p_year);
 update public.academic_year_promotions set applied_at = now(), updated_at = now() where id = r.id;
end; $$;

/** The subjects of a group, added to the next year's subjects of that standard when they are not there yet. */
create or replace function private.ay_group_subjects(p_group uuid, p_year text)
returns void language sql security definer set search_path = '' as $$
 insert into public.school_academic_subjects(school_id, academic_year, standard_name, subject_name, subject_type, group_name, created_by)
 select g.school_id, p_year, g.standard, s, 'Core', g.name, auth.uid() from public.academic_year_groups g, unnest(g.subjects) s where g.id = p_group
  and not exists (select 1 from public.school_academic_subjects x where x.school_id = g.school_id and x.academic_year = p_year and x.standard_name = g.standard and lower(x.subject_name) = lower(s) and coalesce(x.group_name, '') in ('', g.name)) $$;

/** Roll numbers as on the Standards page: two digits of the year, two of the standard, then the A to Z place in the section. */
create or replace function private.ay_rolls(p_school_id text, p_year text, p_standard text default null, p_section text default null)
returns void language sql security definer set search_path = '' as $$
 with x as (select s.id, substr(p_year, 3, 2)||lpad(substring(private.student_standard(s.details) from '\d+'), 2, '0') prefix, row_number() over (partition by private.student_standard(s.details), s.details->>'section' order by lower(s.full_name), s.person_id) n
  from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and s.details->>'academic_year' = p_year and coalesce(s.details->>'section', '') <> '' and private.sub_person_counts(s.details)
   and (p_standard is null or private.student_standard(s.details) = p_standard) and (p_section is null or s.details->>'section' = p_section))
 update public.school_people s set details = s.details || jsonb_build_object('roll_number', x.prefix||case when x.n < 100 then lpad(x.n::text, 2, '0') else x.n::text end), updated_at = now() from x
 where s.id = x.id and x.prefix is not null and s.details->>'roll_number' is distinct from x.prefix||case when x.n < 100 then lpad(x.n::text, 2, '0') else x.n::text end $$;

create or replace function public.academic_year_hs_select(p_school_id text, p_id uuid, p_group uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.ay_admin(p_school_id);
 if not exists (select 1 from public.academic_year_promotions where id = p_id and school_id = p_school_id) then raise exception 'This student is not on the list'; end if;
 perform private.ay_select(p_id, p_group, p_note, false);
 perform private.ay_log(p_school_id, 'group_entered', 'group_selection', (select person_id from public.academic_year_promotions where id = p_id), jsonb_build_object('group', (select name from public.academic_year_groups where id = p_group)));
end; $$;

/** Approve, reject, waitlist, ask for another selection, and the smaller steps around them. Seats are counted under a lock, so a group can never be overfilled. */
create or replace function public.academic_year_hs_decide(p_school_id text, p_id uuid, p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.academic_year_promotions; g public.academic_year_groups; y public.academic_years; v_year text; v_note text := nullif(btrim(left(coalesce(p_data->>'note', ''), 500)), ''); v_section text := nullif(btrim(coalesce(p_data->>'section', '')), ''); e jsonb; v_taken integer;
begin
 perform private.ay_admin(p_school_id);
 -- group first, then the student: the same order everywhere, so two decisions never wait for each other
 select * into g from public.academic_year_groups where id = (select case when p_action = 'accept_change' then change_group_id else group_id end from public.academic_year_promotions where id = p_id and school_id = p_school_id) for update;
 select * into r from public.academic_year_promotions where id = p_id and school_id = p_school_id and track = 'groups' for update;
 if r.id is null then raise exception 'This student is not on the list'; end if;
 select * into y from public.academic_years where id = r.year_id;
 if r.status in ('retained','transferred','inactive') then raise exception 'This student is marked as %. Change that under Student Promotion first.', r.status; end if;
 if r.applied_at is not null then raise exception 'This student is already placed in %. Change the class under Academic, Standards.', r.to_section; end if;
 if y.status = 'active' then raise exception 'Start the closing of % first', y.name; end if;
 if p_action = 'approve' then
  if g.id is null or r.status not in ('group_submitted','group_review','waitlisted') then raise exception 'There is no selection to approve'; end if;
  v_taken := private.ay_group_taken(g.id);
  if v_taken >= g.capacity then raise exception 'All % seats of % are taken. Waitlist the student or ask for another selection.', g.capacity, g.name; end if;
  v_section := coalesce(v_section, case when cardinality(g.sections) = 1 then g.sections[1] end);
  if v_section is null or not (v_section = any(g.sections)) then raise exception 'Choose a section of %', g.name; end if;
  e := private.ay_eligible(g, private.ay_marks(p_school_id, r.person_id, (y.settings->>'exam')::uuid), r.percent);
  if e->>'status' <> 'eligible' and length(coalesce(v_note, '')) < 5 then raise exception '%', case e->>'status' when 'unknown' then 'The marks needed for the eligibility check are missing. Write why you approve anyway.' else 'The student does not meet the requirements. Write why you approve anyway.' end using hint = 'OVERRIDE'; end if;
  update public.academic_year_promotions set status = 'group_approved', to_group = g.name, to_section = v_section, override_reason = case when e->>'status' <> 'eligible' then v_note end, message = null, waitlisted_at = null, change_group_id = null, change_note = null, change_at = null, decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id returning * into r;
  insert into public.academic_year_group_events(promotion_id, kind, group_name, note) values (r.id, 'approved', g.name, v_note);
  if y.status = 'archived' then
   select name into v_year from public.academic_years where school_id = p_school_id and name > y.name and status in ('active','closing') order by name limit 1;
   if v_year is null then raise exception 'There is no active academic year'; end if;
   perform private.ay_place(r, v_year);
  end if;
 elsif p_action = 'review' then
  if r.status <> 'group_submitted' then return jsonb_build_object('status', r.status); end if;
  update public.academic_year_promotions set status = 'group_review', updated_at = now() where id = r.id; insert into public.academic_year_group_events(promotion_id, kind, group_name) values (r.id, 'review', g.name);
 elsif p_action in ('reject','return') then
  if r.status not in ('group_submitted','group_review','waitlisted') then raise exception 'There is no selection to answer'; end if;
  if length(coalesce(v_note, '')) < 5 then raise exception 'Write the reason. The family sees it.'; end if;
  update public.academic_year_promotions set status = case p_action when 'reject' then 'rejected' else 'group_pending' end, group_id = case p_action when 'reject' then group_id end, message = v_note, waitlisted_at = null, change_group_id = null, change_note = null, change_at = null, to_section = '', to_group = '', decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id;
  insert into public.academic_year_group_events(promotion_id, kind, group_name, note) values (r.id, case p_action when 'reject' then 'rejected' else 'returned' end, g.name, v_note);
 elsif p_action = 'waitlist' then
  if r.status not in ('group_submitted','group_review') then raise exception 'There is no selection to put on the waiting list'; end if;
  update public.academic_year_promotions set status = 'waitlisted', waitlisted_at = clock_timestamp(), message = v_note, decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id;
  insert into public.academic_year_group_events(promotion_id, kind, group_name, note) values (r.id, 'waitlisted', g.name, v_note);
 elsif p_action in ('accept_change','decline_change') then
  if r.change_group_id is null or r.status = 'group_approved' then raise exception 'No change was requested'; end if;
  if p_action = 'accept_change' then update public.academic_year_promotions set group_id = change_group_id, status = 'group_review', waitlisted_at = null, change_group_id = null, change_note = null, change_at = null, message = null, updated_at = now() where id = r.id;
  else update public.academic_year_promotions set change_group_id = null, change_note = null, change_at = null, message = v_note, updated_at = now() where id = r.id; end if;
  insert into public.academic_year_group_events(promotion_id, kind, group_name, note) values (r.id, case p_action when 'accept_change' then 'change_accepted' else 'change_declined' end, (select name from public.academic_year_groups where id = r.change_group_id), v_note);
 elsif p_action = 'undo' then
  if r.status <> 'group_approved' then raise exception 'There is no approval to undo'; end if;
  if length(coalesce(v_note, '')) < 5 then raise exception 'Write why the approval is undone'; end if;
  update public.academic_year_promotions set status = 'group_review', to_group = '', to_section = '', override_reason = null, updated_at = now() where id = r.id; insert into public.academic_year_group_events(promotion_id, kind, group_name, note) values (r.id, 'approval_undone', g.name, v_note);
 elsif p_action = 'percent' then
  begin update public.academic_year_promotions set percent = nullif(p_data->>'percent', '')::numeric, updated_at = now() where id = r.id; exception when others then raise exception 'Enter a percentage between 0 and 100'; end;
  insert into public.academic_year_group_events(promotion_id, kind, note) values (r.id, 'percent', coalesce(nullif(p_data->>'percent', ''), 'removed'));
 elsif p_action = 'follow_up' then
  if v_note is null then raise exception 'Write what was agreed'; end if;
  insert into public.academic_year_group_events(promotion_id, kind, note) values (r.id, 'follow_up', v_note);
 else raise exception 'Unknown action'; end if;
 perform private.ay_log(p_school_id, 'group_'||p_action, 'group_selection', r.person_id, jsonb_strip_nulls(jsonb_build_object('group', g.name, 'section', v_section, 'note', v_note, 'percent', p_data->>'percent')));
 return jsonb_build_object('status', (select status from public.academic_year_promotions where id = r.id), 'left', case when g.id is not null then g.capacity - private.ay_group_taken(g.id) end);
end; $$;

/** A reminder through the announcements the families already receive. At most one a day for each student. */
create or replace function public.academic_year_hs_remind(p_school_id text, p_ids uuid[], p_channels text[] default array['in_app','push'])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years; v_rows record; v_all uuid[]; v_chunk uuid[]; v_people jsonb; v_sent integer := 0; i integer;
begin
 perform private.ay_admin(p_school_id); y := private.ay_hs_year(p_school_id);
 if not coalesce((y.settings->>'hs_open')::boolean, false) then raise exception 'Open the selection for families first'; end if;
 if not (p_channels <@ array['in_app','push','sms','whatsapp']) or cardinality(p_channels) = 0 then raise exception 'Choose how the reminder is sent'; end if;
 select array_agg(id) into v_all from (select id from public.academic_year_promotions where school_id = p_school_id and year_id = y.id and status in ('group_pending','rejected') and track = 'groups' and (p_ids is null or id = any(p_ids)) and (reminded_at is null or reminded_at < now() - interval '20 hours') order by person_id for update) q;
 if v_all is null then raise exception 'Everybody in this selection was reminded in the last day, or has chosen already'; end if;
 for i in 0..(cardinality(v_all) - 1) / 200 loop
  v_chunk := v_all[i * 200 + 1:(i + 1) * 200];
  select jsonb_agg(jsonb_build_object('student', person_id)) into v_people from public.academic_year_promotions where id = any(v_chunk);
  insert into public.school_announcements(school_id, title, body, content_type, audience_type, targets, status, published_at, expires_at, delivery_channels, priority, created_by)
  values (p_school_id, 'Choose the group for the next academic year', 'Please choose the Higher Secondary group for your child in the parent portal'||coalesce(' by '||to_char((y.settings->>'hs_until')::date, 'DD Mon YYYY'), '')||'. Open the portal, tap your child and then Group selection. If you need help, contact the school office.', 'message', 'students', v_people, 'published', now(), coalesce(((y.settings->>'hs_until')::date + 1)::timestamptz, now() + interval '21 days'), array(select distinct unnest(p_channels)), 'important', auth.uid());
  v_sent := v_sent + cardinality(v_chunk);
 end loop;
 update public.academic_year_promotions set reminders = reminders + 1, reminded_at = now() where id = any(v_all);
 insert into public.academic_year_group_events(promotion_id, kind) select unnest(v_all), 'reminded';
 perform private.ay_log(p_school_id, 'group_reminder_sent', 'group_selection', y.name, jsonb_build_object('students', v_sent, 'channels', p_channels));
 return jsonb_build_object('sent', v_sent);
end; $$;

-- ---------------------------------------------------------------------
-- Parent portal: only through the transport-api service, with the family's own session
-- ---------------------------------------------------------------------
create or replace function private.ay_family_row(p public.transport_parents, p_student text)
returns public.academic_year_promotions language plpgsql stable security definer set search_path = '' as $$
declare r public.academic_year_promotions;
begin
 perform private.pp_child(p, p_student);
 select * into r from public.academic_year_promotions where school_id = p.school_id and person_id = p_student and track = 'groups' and year_id = (private.ay_hs_year(p.school_id)).id;
 return r;
end; $$;

create or replace function public.transport_api_portal_groups(p_session_hash text, p_student text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); r public.academic_year_promotions := private.ay_family_row(p, p_student); y public.academic_years; m jsonb; v_open boolean;
begin
 if r.id is null then return jsonb_build_object('on', false); end if;
 select * into y from public.academic_years where id = r.year_id;
 v_open := coalesce((y.settings->>'hs_open')::boolean, false) and coalesce((y.settings->>'hs_until')::date >= private.ay_today(), true);
 if (r.status in ('retained','transferred','inactive')) or (not coalesce((y.settings->>'hs_open')::boolean, false) and r.selected_at is null) then return jsonb_build_object('on', false); end if;
 m := private.ay_marks(p.school_id, r.person_id, (y.settings->>'exam')::uuid);
 -- marks reach a family only after the school has shared that exam; eligibility is then decided by the office
 if not exists (select 1 from public.school_exam_releases l where l.school_id = p.school_id and l.exam_id = (y.settings->>'exam')::uuid and l.standard_name = r.from_standard) then m := null; end if;
 return jsonb_build_object('on', true, 'open', v_open and r.applied_at is null and r.status <> 'group_approved', 'until', y.settings->>'hs_until', 'to', r.to_standard, 'year', coalesce((select name from public.academic_years where school_id = p.school_id and name > y.name order by name limit 1), ''), 'status', r.status, 'group', r.group_id, 'section', case when r.status = 'group_approved' then r.to_section end, 'message', r.message, 'change', r.change_group_id, 'selected_at', r.selected_at,
  'waiting', case when r.status = 'waitlisted' then (select count(*) from public.academic_year_promotions w where w.group_id = r.group_id and w.status = 'waitlisted' and w.waitlisted_at <= r.waitlisted_at) end,
  'groups', coalesce((select jsonb_agg(private.ay_group_json(g, false)||jsonb_build_object('eligible', private.ay_eligible(g, m, r.percent)) order by g.name) from public.academic_year_groups g where g.year_id = y.id and g.standard = r.to_standard and (g.is_open or g.id in (r.group_id, r.change_group_id))), '[]'));
end; $$;

create or replace function public.transport_api_portal_group_select(p_session_hash text, p_student text, p_group uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); r public.academic_year_promotions := private.ay_family_row(p, p_student); y public.academic_years; v text;
begin
 select * into y from public.academic_years where id = r.year_id;
 if r.id is null or not coalesce((y.settings->>'hs_open')::boolean, false) or (y.settings->>'hs_until')::date < private.ay_today() then perform private.tp_fail(409, 'The group selection is closed. Please contact the school office.'); end if;
 begin v := private.ay_select(r.id, p_group, p_note, true); exception when raise_exception then perform private.tp_fail(409, sqlerrm); end;
 insert into public.school_audit_logs(school_id, action, module, entity_type, entity_id, details) values (p.school_id, 'academic_year.group_'||v, 'Academic Year', 'group_selection', r.person_id, jsonb_build_object('by', 'family', 'group', (select name from public.academic_year_groups where id = p_group)));
 return jsonb_build_object('result', v);
end; $$;
