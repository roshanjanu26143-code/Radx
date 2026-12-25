-- Hostel: which students live there, who is away (and so absent), and who came to visit.
-- Name, class, photo and parents are never copied. They are read from the student record, so a change there shows here at once.
-- The tables are closed to the browser. The hostel_* functions check the school, the page of the login and the subscription.
begin;

create table if not exists public.hostel_students (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null,
 room text not null default '' check (length(room) <= 30), joined_on date not null, left_on date check (left_on >= joined_on),
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create unique index if not exists hostel_students_once on public.hostel_students(school_id, student_person_id) where left_on is null;

create table if not exists public.hostel_leaves (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null,
 from_date date not null, to_date date not null, reason text not null default '' check (length(reason) <= 200),
 back_on date, -- the first day in the hostel again
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 check (to_date >= from_date and back_on >= from_date),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create unique index if not exists hostel_leaves_open on public.hostel_leaves(school_id, student_person_id) where back_on is null;
create index if not exists hostel_leaves_student on public.hostel_leaves(school_id, student_person_id, from_date);

create table if not exists public.hostel_visitors (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null,
 name text not null check (length(btrim(name)) between 2 and 100), phone text not null, relation text not null default '' check (length(relation) <= 40), purpose text not null default '' check (length(purpose) <= 200),
 entry_at timestamptz not null default now(), exit_at timestamptz check (exit_at >= entry_at),
 created_by uuid references auth.users(id) on delete set null,
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create index if not exists hostel_visitors_day on public.hostel_visitors(school_id, entry_at desc);

do $$ declare t text; begin
 foreach t in array array['hostel_students','hostel_leaves','hostel_visitors'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant all on public.%I to service_role', t);
 end loop;
end $$;

create or replace function private.hostel_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function private.hostel_open(p_school_id text, p_pages text[]) returns void language plpgsql security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not private.has_page(p_school_id, p_pages) then raise exception 'You cannot open this hostel page' using errcode = '42501'; end if;
end; $$;
/** For changes: the page, and a subscription that is not ended. */
create or replace function private.hostel_change(p_school_id text, p_page text) returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_open(p_school_id, array[p_page]);
 perform private.sub_require_feature(p_school_id, 'peoples.records');
end; $$;
create or replace function private.hostel_log(p_school_id text, p_action text, p_student text, p_more jsonb default '{}') returns void language sql security definer set search_path = '' as $$
 select private.write_audit(p_school_id, 'hostel.'||p_action, 'Hostel', 'student', p_student, p_more) $$;
/** What the lists show of a student, read from the student record. */
create or replace function private.hostel_person(s public.school_people) returns jsonb language sql stable set search_path = '' as $$
 select jsonb_build_object('id', s.person_id, 'name', s.full_name, 'photo', s.photo_path, 'admission_no', coalesce(nullif(s.details->>'admission_number', ''), s.person_id), 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section', ''), 'gender', coalesce(s.details->>'gender', ''),
  'parent', (select jsonb_build_object('relation', c.relation, 'name', c.name, 'phone', c.phone) from private.tp_contacts(s.details) c order by (c.relation = s.details->>'primary_contact') desc nulls last limit 1)) $$;

/** Everyone who lived in the hostel on a day. On leave means absent, until the student is marked as back. */
create or replace function public.hostel_students_list(p_school_id text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.hostel_today(); d date := coalesce(p_on, v_today);
begin
 perform private.hostel_open(p_school_id, array['Hostel Students','Hostel Visitors']);
 return coalesce((select jsonb_agg(private.hostel_person(s) || jsonb_build_object('room', h.room, 'joined_on', h.joined_on, 'absent', a.id is not null, 'leave', case when l.id is not null then jsonb_build_object('from', l.from_date, 'to', l.to_date, 'reason', l.reason) end) order by s.full_name)
  from public.hostel_students h join public.school_people s on s.school_id = h.school_id and s.person_id = h.student_person_id
  left join lateral (select x.* from public.hostel_leaves x where x.school_id = h.school_id and x.student_person_id = h.student_person_id and d >= x.from_date
    and case when x.back_on is null then d <= greatest(x.to_date, v_today) else d < x.back_on end order by x.from_date desc limit 1) a on true
  left join public.hostel_leaves l on l.id = coalesce(a.id, (select o.id from public.hostel_leaves o where d = v_today and o.school_id = h.school_id and o.student_person_id = h.student_person_id and o.back_on is null))
  where h.school_id = p_school_id and h.joined_on <= d and (h.left_on is null or h.left_on > d)), '[]');
end; $$;

/** Students of the school who are not in the hostel. */
create or replace function public.hostel_candidates(p_school_id text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.hostel_open(p_school_id, array['Hostel Students']);
 return coalesce((select jsonb_agg(private.hostel_person(s) - 'parent' order by s.full_name) from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student'
  and not exists (select 1 from public.hostel_students h where h.school_id = s.school_id and h.student_person_id = s.person_id and h.left_on is null)), '[]');
end; $$;

create or replace function public.hostel_add_students(p_school_id text, p_students text[], p_room text default '') returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
 perform private.hostel_change(p_school_id, 'Hostel Students');
 for r in select s.person_id from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and s.person_id = any(p_students) loop
  insert into public.hostel_students(school_id, student_person_id, room, joined_on, created_by) values (p_school_id, r.person_id, left(btrim(coalesce(p_room, '')), 30), private.hostel_today(), (select auth.uid())) on conflict do nothing;
  if found then n := n + 1; perform private.hostel_log(p_school_id, 'student_added', r.person_id); end if;
 end loop;
 if n = 0 then raise exception 'Choose a student who is not in the hostel yet'; end if;
 return n;
end; $$;

create or replace function public.hostel_set_room(p_school_id text, p_student text, p_room text) returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_change(p_school_id, 'Hostel Students');
 update public.hostel_students set room = left(btrim(coalesce(p_room, '')), 30) where school_id = p_school_id and student_person_id = p_student and left_on is null;
 if not found then raise exception 'This student is not in the hostel'; end if;
 perform private.hostel_log(p_school_id, 'room_changed', p_student, jsonb_build_object('room', left(btrim(coalesce(p_room, '')), 30)));
end; $$;

/** Takes a student off the list. Past leave and visits stay. */
create or replace function public.hostel_remove_student(p_school_id text, p_student text) returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_change(p_school_id, 'Hostel Students');
 update public.hostel_students set left_on = private.hostel_today() where school_id = p_school_id and student_person_id = p_student and left_on is null;
 if not found then raise exception 'This student is not in the hostel'; end if;
 update public.hostel_leaves set back_on = greatest(from_date, private.hostel_today()) where school_id = p_school_id and student_person_id = p_student and back_on is null;
 perform private.hostel_log(p_school_id, 'student_removed', p_student);
end; $$;

create or replace function public.hostel_mark_leave(p_school_id text, p_student text, p_from date, p_to date, p_reason text default '') returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_change(p_school_id, 'Hostel Students');
 if not exists (select 1 from public.hostel_students where school_id = p_school_id and student_person_id = p_student and left_on is null) then raise exception 'This student is not in the hostel'; end if;
 if p_from is null or p_to is null or p_to < p_from then raise exception 'The last day must not be before the first day'; end if;
 if p_from < private.hostel_today() - 31 or p_to > p_from + 120 then raise exception 'Check the leave dates'; end if;
 if exists (select 1 from public.hostel_leaves where school_id = p_school_id and student_person_id = p_student and (back_on is null or (back_on > from_date and back_on > p_from and from_date <= p_to))) then raise exception 'This student already has leave on these days. Mark them as back first'; end if;
 insert into public.hostel_leaves(school_id, student_person_id, from_date, to_date, reason, created_by) values (p_school_id, p_student, p_from, p_to, left(btrim(coalesce(p_reason, '')), 200), (select auth.uid()));
 perform private.hostel_log(p_school_id, 'leave_marked', p_student, jsonb_build_object('from', p_from, 'to', p_to));
end; $$;

/** The student is present again from today. Leave that has not begun is cancelled. */
create or replace function public.hostel_mark_back(p_school_id text, p_student text) returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_change(p_school_id, 'Hostel Students');
 update public.hostel_leaves set back_on = greatest(from_date, private.hostel_today()) where school_id = p_school_id and student_person_id = p_student and back_on is null;
 if not found then raise exception 'This student is not on leave'; end if;
 perform private.hostel_log(p_school_id, 'student_back', p_student);
end; $$;

/** Visits of the chosen days, and everyone who is still inside. */
create or replace function public.hostel_visitors_list(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.hostel_open(p_school_id, array['Hostel Visitors']);
 return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'phone', v.phone, 'relation', v.relation, 'purpose', v.purpose, 'entry_at', v.entry_at, 'exit_at', v.exit_at, 'student', private.hostel_person(s) - 'parent') order by v.entry_at desc)
  from public.hostel_visitors v join public.school_people s on s.school_id = v.school_id and s.person_id = v.student_person_id
  where v.school_id = p_school_id and (v.exit_at is null or (v.entry_at at time zone 'Asia/Kolkata')::date between p_from and p_to)), '[]');
end; $$;

create or replace function public.hostel_visitor_entry(p_school_id text, p_student text, p_name text, p_phone text, p_relation text default '', p_purpose text default '') returns uuid language plpgsql security definer set search_path = '' as $$
declare v_phone text := private.sms_normalize_phone(p_phone); v uuid;
begin
 perform private.hostel_change(p_school_id, 'Hostel Visitors');
 if not exists (select 1 from public.hostel_students where school_id = p_school_id and student_person_id = p_student and left_on is null) then raise exception 'Choose a hostel student'; end if;
 if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the visitor''s name'; end if;
 if v_phone is null then raise exception 'Enter a valid 10-digit mobile number'; end if;
 insert into public.hostel_visitors(school_id, student_person_id, name, phone, relation, purpose, created_by) values (p_school_id, p_student, left(btrim(p_name), 100), v_phone, left(btrim(coalesce(p_relation, '')), 40), left(btrim(coalesce(p_purpose, '')), 200), (select auth.uid())) returning id into v;
 perform private.hostel_log(p_school_id, 'visitor_entry', p_student, jsonb_build_object('visit', v));
 return v;
end; $$;

create or replace function public.hostel_visitor_exit(p_school_id text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_student text;
begin
 perform private.hostel_change(p_school_id, 'Hostel Visitors');
 update public.hostel_visitors set exit_at = now() where school_id = p_school_id and id = p_id and exit_at is null returning student_person_id into v_student;
 if not found then raise exception 'This visitor has already left'; end if;
 perform private.hostel_log(p_school_id, 'visitor_exit', v_student, jsonb_build_object('visit', p_id));
end; $$;

/** Someone who may open the hostel lists also sees the photos of the students in them. */
create or replace function private.hostel_photo_seen(p_school_id text, p_student text) returns boolean language sql stable security definer set search_path = '' as $$
 select private.has_page(p_school_id, array['Hostel Students','Hostel Visitors']) and exists (select 1 from public.hostel_students h where h.school_id = p_school_id and h.student_person_id = p_student) $$;
drop policy if exists "Hostel staff see photos of hostel students" on storage.objects;
create policy "Hostel staff see photos of hostel students" on storage.objects for select to authenticated using (bucket_id = 'school-person-photos' and private.hostel_photo_seen((storage.foldername(name))[1], (storage.foldername(name))[2]));

-- Create Staff links the new login to its Staff record, but this check only knew teachers and refused it. A warden needs such a login.
create or replace function public.validate_school_role_person_link() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.person_id is not null and (new.role not in ('Teacher','Staff') or not exists (select 1 from public.school_people p where p.school_id = new.school_id and p.person_id = new.person_id and p.record_type = new.role)) then
  raise exception 'A Teacher or Staff login must be linked to a profile of the same kind in this school'; end if;
 return new;
end; $$;

do $$ declare f regprocedure; begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') and p.proname like 'hostel\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
  if f::text not like 'private.%' then execute format('grant execute on function %s to authenticated', f); end if;
 end loop;
 grant execute on function private.hostel_photo_seen(text, text) to authenticated;
end $$;
commit;
