-- Exam seating driven by the saved School Design.
-- * school_exam_rooms.design_meta: building / floor / room / geometry facts written by the School Design sync.
-- * seat assignments keep the real bench identifier, seat position and readable seat reference.
-- * school_exam_seat_publications: immutable published seating snapshots (rooms + seats) per exam, with revisions.
-- * while an exam's seating is published, its seat rows cannot change until an authorised revision is opened.

alter table public.school_exam_rooms
  add column if not exists design_meta jsonb not null default '{}'::jsonb;

alter table public.school_exam_seat_assignments
  add column if not exists bench_label text,
  add column if not exists seat_label text,
  add column if not exists seat_ref text;

create table if not exists public.school_exam_seat_publications (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  academic_year text not null,
  exam_name text not null,
  revision integer not null check (revision > 0),
  status text not null default 'published' check (status in ('published', 'revising', 'superseded')),
  rooms jsonb not null default '[]'::jsonb,
  seats jsonb not null default '[]'::jsonb,
  seat_count integer not null default 0,
  published_by uuid default auth.uid(),
  published_at timestamptz not null default now(),
  revision_reason text,
  revision_opened_by uuid,
  revision_opened_at timestamptz,
  unique (school_id, academic_year, exam_name, revision)
);
create index if not exists school_exam_seat_publications_lookup on public.school_exam_seat_publications(school_id, academic_year, exam_name, revision desc);

alter table public.school_exam_seat_publications enable row level security;
drop policy if exists "Exam managers read seat publications" on public.school_exam_seat_publications;
create policy "Exam managers read seat publications" on public.school_exam_seat_publications
  for select to authenticated using (private.can_manage_exam_schedule(school_id));
-- writes only through the security definer functions below
revoke all on public.school_exam_seat_publications from anon;
revoke insert, update, delete, truncate on public.school_exam_seat_publications from authenticated;
grant select on public.school_exam_seat_publications to authenticated;

-- true while the latest publication of the exam that owns this schedule is 'published'
create or replace function private.exam_seating_locked(p_school_id text, p_exam_schedule_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((
    select p.status = 'published'
    from public.school_exam_schedules s
    join public.school_exam_seat_publications p
      on p.school_id = s.school_id and p.academic_year = s.academic_year and p.exam_name = s.exam_name
    where s.school_id = p_school_id and s.id = p_exam_schedule_id
    order by p.revision desc limit 1
  ), false)
$$;

create or replace function private.guard_published_exam_seats()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_school text := case when tg_op = 'DELETE' then old.school_id else new.school_id end;
  v_schedule uuid := case when tg_op = 'DELETE' then old.exam_schedule_id else new.exam_schedule_id end;
begin
  -- cascaded deletes (schedule or student removed) are always allowed
  if tg_op = 'DELETE' and (
    not exists (select 1 from public.school_exam_schedules s where s.school_id = old.school_id and s.id = old.exam_schedule_id)
    or not exists (select 1 from public.school_people p where p.school_id = old.school_id and p.person_id = old.student_person_id)
  ) then
    return old;
  end if;
  if private.exam_seating_locked(v_school, v_schedule)
     or (tg_op = 'UPDATE' and private.exam_seating_locked(old.school_id, old.exam_schedule_id)) then
    raise exception 'This exam''s seating is published. Open an authorised revision before changing seat allocations.'
      using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists guard_published_exam_seats on public.school_exam_seat_assignments;
create trigger guard_published_exam_seats
  before insert or update or delete on public.school_exam_seat_assignments
  for each row execute function private.guard_published_exam_seats();

-- Save a (draft) seat plan. Same contract as before plus bench / seat identifiers.
create or replace function public.save_school_exam_seat_plan(p_school_id text, p_seats jsonb, p_duties jsonb)
returns integer language plpgsql security definer set search_path to '' as $function$
declare
  v_count integer := 0;
  v_locked text;
begin
  if not private.can_manage_exam_schedule(p_school_id) then
    raise exception 'Not authorized to manage exam seat allotments for this school.';
  end if;
  if jsonb_typeof(p_seats) <> 'array' or jsonb_typeof(p_duties) <> 'array' then
    raise exception 'Seat and duty plans must be JSON arrays.';
  end if;
  select s.exam_name into v_locked
  from (select distinct x.exam_schedule_id from jsonb_to_recordset(p_seats) as x(exam_schedule_id uuid)) ids
  join public.school_exam_schedules s on s.school_id = p_school_id and s.id = ids.exam_schedule_id
  where private.exam_seating_locked(p_school_id, s.id) limit 1;
  if v_locked is not null then
    raise exception 'Seating for % is published. Open an authorised revision before changing it.', v_locked;
  end if;
  -- one student per exam and one student per physical seat per time slot
  if exists (
    select 1 from jsonb_to_recordset(p_seats) as x(exam_schedule_id uuid, student_person_id text)
    group by x.exam_schedule_id, x.student_person_id having count(*) > 1
  ) then raise exception 'A student appears more than once in the seat plan.'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_seats) as x(room_id uuid, exam_date date, start_time time, end_time time, bench_number integer, seat_number integer)
    group by x.room_id, x.exam_date, x.start_time, x.end_time, x.bench_number, x.seat_number having count(*) > 1
  ) then raise exception 'Two students are assigned to the same seat.'; end if;

  delete from public.school_exam_seat_assignments
  where school_id = p_school_id
    and exam_schedule_id in (select distinct x.exam_schedule_id from jsonb_to_recordset(p_seats) as x(exam_schedule_id uuid));
  insert into public.school_exam_seat_assignments(
    school_id, exam_schedule_id, student_person_id, room_id, exam_date, start_time, end_time,
    bench_number, seat_number, bench_label, seat_label, seat_ref, created_by)
  select p_school_id, x.exam_schedule_id, x.student_person_id, x.room_id, x.exam_date, x.start_time, x.end_time,
    x.bench_number, x.seat_number, nullif(x.bench_label, ''), nullif(x.seat_label, ''), nullif(x.seat_ref, ''), (select auth.uid())
  from jsonb_to_recordset(p_seats) as x(
    exam_schedule_id uuid, student_person_id text, room_id uuid, exam_date date, start_time time, end_time time,
    bench_number integer, seat_number integer, bench_label text, seat_label text, seat_ref text);
  get diagnostics v_count = row_count;

  insert into public.school_exam_room_duties(
    school_id, room_id, exam_date, start_time, end_time, exam_name, invigilator_person_id,
    standard_coordinator_person_id, exam_supervisor_person_id, rounds_staff_person_id, cleaner_person_id, created_by, updated_at)
  select p_school_id, x.room_id, x.exam_date, x.start_time, x.end_time, x.exam_name, x.invigilator_person_id,
    x.standard_coordinator_person_id, x.exam_supervisor_person_id, x.rounds_staff_person_id, x.cleaner_person_id, (select auth.uid()), now()
  from jsonb_to_recordset(p_duties) as x(
    room_id uuid, exam_date date, start_time time, end_time time, exam_name text,
    invigilator_person_id text, standard_coordinator_person_id text, exam_supervisor_person_id text,
    rounds_staff_person_id text, cleaner_person_id text)
  on conflict (school_id, room_id, exam_date, start_time, end_time) do update set
    exam_name = excluded.exam_name,
    invigilator_person_id = excluded.invigilator_person_id,
    standard_coordinator_person_id = excluded.standard_coordinator_person_id,
    exam_supervisor_person_id = excluded.exam_supervisor_person_id,
    rounds_staff_person_id = excluded.rounds_staff_person_id,
    cleaner_person_id = excluded.cleaner_person_id,
    updated_at = now();
  return v_count;
end;
$function$;

-- Publish the saved seating of an exam: freezes the seats and the room layouts they were made from.
create or replace function public.publish_school_exam_seat_plan(p_school_id text, p_academic_year text, p_exam_name text)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_rev integer;
  v_status text;
  v_seats jsonb;
  v_rooms jsonb;
  v_count integer;
begin
  if not private.can_manage_exam_schedule(p_school_id) then
    raise exception 'Not authorized to publish exam seating for this school.';
  end if;
  select revision, status into v_rev, v_status from public.school_exam_seat_publications
  where school_id = p_school_id and academic_year = p_academic_year and exam_name = p_exam_name
  order by revision desc limit 1 for update;
  if v_status = 'published' then
    raise exception 'Seating for % is already published (revision %).', p_exam_name, v_rev;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'exam_schedule_id', a.exam_schedule_id, 'student_person_id', a.student_person_id, 'room_id', a.room_id,
      'exam_date', a.exam_date, 'start_time', a.start_time, 'end_time', a.end_time,
      'bench_number', a.bench_number, 'seat_number', a.seat_number,
      'bench_label', a.bench_label, 'seat_label', a.seat_label, 'seat_ref', a.seat_ref,
      'student_name', p.full_name, 'roll', coalesce(p.details->>'roll_number', p.details->>'admission_number', p.person_id),
      'standard_name', s.standard_name, 'section_name', s.section_name, 'subject_name', s.subject_name)
      order by a.exam_date, a.start_time, a.room_id, a.bench_number, a.seat_number), '[]'::jsonb), count(*)
    into v_seats, v_count
  from public.school_exam_seat_assignments a
  join public.school_exam_schedules s on s.school_id = a.school_id and s.id = a.exam_schedule_id
  left join public.school_people p on p.school_id = a.school_id and p.person_id = a.student_person_id
  where a.school_id = p_school_id and s.academic_year = p_academic_year and s.exam_name = p_exam_name;
  if v_count = 0 then
    raise exception 'Save a seat plan for % before publishing it.', p_exam_name;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'room_name', r.room_name, 'capacity', r.capacity,
      'bench_layout', r.bench_layout, 'design_meta', r.design_meta, 'floor_number', r.floor_number, 'wing_side', r.wing_side)), '[]'::jsonb)
    into v_rooms
  from public.school_exam_rooms r
  where r.school_id = p_school_id and r.id in (select (x->>'room_id')::uuid from jsonb_array_elements(v_seats) x);

  update public.school_exam_seat_publications set status = 'superseded'
  where school_id = p_school_id and academic_year = p_academic_year and exam_name = p_exam_name and status <> 'superseded';
  insert into public.school_exam_seat_publications(school_id, academic_year, exam_name, revision, status, rooms, seats, seat_count)
  values (p_school_id, p_academic_year, p_exam_name, coalesce(v_rev, 0) + 1, 'published', v_rooms, v_seats, v_count);
  perform private.write_audit(p_school_id, 'exam_seating.published', 'Examinations', 'exam_seating', p_exam_name,
    jsonb_build_object('academic_year', p_academic_year, 'revision', coalesce(v_rev, 0) + 1, 'seats', v_count));
  return coalesce(v_rev, 0) + 1;
end;
$$;

-- Authorised revision: unlocks a published exam's seating for changes. The published snapshot is kept.
create or replace function public.open_school_exam_seat_revision(p_school_id text, p_academic_year text, p_exam_name text, p_reason text)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_id uuid;
  v_rev integer;
begin
  if not private.can_manage_exam_schedule(p_school_id) then
    raise exception 'Not authorized to revise exam seating for this school.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give a reason (at least 5 characters) for revising published seating.';
  end if;
  select id, revision into v_id, v_rev from public.school_exam_seat_publications
  where school_id = p_school_id and academic_year = p_academic_year and exam_name = p_exam_name and status = 'published'
  order by revision desc limit 1 for update;
  if v_id is null then
    raise exception 'Seating for % is not published.', p_exam_name;
  end if;
  update public.school_exam_seat_publications
  set status = 'revising', revision_reason = trim(p_reason), revision_opened_by = auth.uid(), revision_opened_at = now()
  where id = v_id;
  perform private.write_audit(p_school_id, 'exam_seating.revision_opened', 'Examinations', 'exam_seating', p_exam_name,
    jsonb_build_object('academic_year', p_academic_year, 'revision', v_rev, 'reason', trim(p_reason)));
  return v_rev;
end;
$$;

revoke all on function public.publish_school_exam_seat_plan(text, text, text) from public, anon;
revoke all on function public.open_school_exam_seat_revision(text, text, text, text) from public, anon;
revoke all on function public.save_school_exam_seat_plan(text, jsonb, jsonb) from public, anon;
grant execute on function public.publish_school_exam_seat_plan(text, text, text) to authenticated;
grant execute on function public.open_school_exam_seat_revision(text, text, text, text) to authenticated;
grant execute on function public.save_school_exam_seat_plan(text, jsonb, jsonb) to authenticated;
