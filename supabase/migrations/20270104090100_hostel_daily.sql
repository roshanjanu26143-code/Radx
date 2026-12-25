-- Hostel Management, part 2: visitors, leave, complaints, mess, hostel staff, files.
begin;

-- ---------------------------------------------------------------------
-- Pictures of visitors and complaints: private bucket, path {school_id}/{visitors|complaints}/{uuid}.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types) values ('hostel-files','hostel-files',false,3145728,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create or replace function private.hostel_file_page(p_kind text) returns text[] language sql immutable set search_path = '' as $$ select case p_kind when 'visitors' then array['Hostel Visitors'] when 'complaints' then array['Hostel Complaints'] else '{}'::text[] end $$;
/** A picture is seen with the record it belongs to, so the building rule of the record applies. */
create or replace function private.hostel_file_seen(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
 select private.has_page(split_part(p_path,'/',1), private.hostel_file_page(split_part(p_path,'/',2))) and (
  exists (select 1 from public.hostel_visitors v where v.school_id = split_part(p_path,'/',1) and v.photo_path = p_path and private.hostel_sees(private.hostel_scope(v.school_id), v.building_id))
  or exists (select 1 from public.hostel_complaints c where c.school_id = split_part(p_path,'/',1) and c.photo_path = p_path and private.hostel_sees(private.hostel_scope(c.school_id), c.building_id))) $$;
create or replace function private.hostel_photo_seen(p_school_id text, p_person_id text) returns boolean language sql stable security definer set search_path = '' as $$
 select private.has_page(p_school_id, private.hostel_pages()) and exists (select 1 from public.hostel_allocations a where a.school_id = p_school_id and a.student_person_id = p_person_id and private.hostel_sees(private.hostel_scope(p_school_id), a.building_id)) $$;
drop policy if exists "Hostel staff add pictures" on storage.objects;
create policy "Hostel staff add pictures" on storage.objects for insert to authenticated with check (bucket_id = 'hostel-files' and private.has_page((storage.foldername(name))[1], private.hostel_file_page((storage.foldername(name))[2])));
drop policy if exists "Hostel staff see pictures" on storage.objects;
create policy "Hostel staff see pictures" on storage.objects for select to authenticated using (bucket_id = 'hostel-files' and private.hostel_file_seen(name));
drop policy if exists "Hostel staff see photos of hostel students" on storage.objects;
create policy "Hostel staff see photos of hostel students" on storage.objects for select to authenticated using (bucket_id = 'school-person-photos' and private.hostel_photo_seen((storage.foldername(name))[1], (storage.foldername(name))[2]));
create or replace function private.hostel_file_ok(p_school_id text, p_kind text, p_path text) returns text language plpgsql stable security definer set search_path = '' as $$
begin
 if nullif(p_path, '') is null then return null; end if;
 if split_part(p_path,'/',1) <> p_school_id or split_part(p_path,'/',2) <> p_kind or not exists (select 1 from storage.objects o where o.bucket_id = 'hostel-files' and o.name = p_path) then raise exception 'The picture could not be verified. Add it again'; end if;
 return p_path;
end; $$;

/** The bed of a student today; every record about a student starts here. */
create or replace function private.hostel_resident(p_school_id text, p_student text) returns public.hostel_allocations language plpgsql stable security definer set search_path = '' as $$
declare a public.hostel_allocations;
begin
 select * into a from public.hostel_allocations where school_id = p_school_id and student_person_id = p_student and status = 'active';
 if a.id is null then raise exception 'Choose a student who lives in the hostel'; end if;
 if not private.hostel_sees(private.hostel_scope(p_school_id), a.building_id) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if;
 return a;
end; $$;
create or replace function private.hostel_name(p_school_id text, p_person text) returns text language sql stable security definer set search_path = '' as $$ select full_name from public.school_people where school_id = p_school_id and person_id = p_person $$;
create or replace function private.hostel_user(p_school_id text, p_user uuid) returns text language sql stable security definer set search_path = '' as $$
 select coalesce((select p.full_name from public.hostel_staff h join public.school_people p on p.school_id = h.school_id and p.person_id = h.person_id where h.school_id = p_school_id and h.user_id = p_user),
  (select r.email from public.school_user_roles r where r.school_id = p_school_id and r.user_id = p_user), (select 'School Admin' from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = p_user)) $$;
/** Name, class and room as every list shows them. */
create or replace function private.hostel_who(p_school_id text, p_student text, p_date date default null) returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('student_id', s.person_id, 'student', s.full_name, 'photo', s.photo_path, 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section',''), 'room', r.room_number, 'room_id', r.id)
 from public.school_people s left join lateral (select room_id from public.hostel_allocations a where a.school_id = s.school_id and a.student_person_id = s.person_id and (p_date is null or a.joined_on <= p_date) order by a.joined_on desc, a.created_at desc limit 1) a on true left join public.hostel_rooms r on r.id = a.room_id
 where s.school_id = p_school_id and s.person_id = p_student $$;

-- ---------------------------------------------------------------------
-- Visitors
-- ---------------------------------------------------------------------
create or replace function public.hostel_visitors_list(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Visitors']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(to_jsonb(x) - 'school_id' - 'created_by' - 'decided_by' - 'student_person_id' || private.hostel_who(p_school_id, x.student_person_id, private.hostel_day(x.created_at)) || jsonb_build_object('decided', private.hostel_user(p_school_id, x.decided_by)) order by x.created_at desc)
  from public.hostel_visitors x where x.school_id = p_school_id and private.hostel_sees(v, x.building_id) and (private.hostel_day(x.created_at) between p_from and p_to or x.status in ('pending','approved','inside'))), '[]');
end; $$;
create or replace function public.hostel_register_visitor(p_school_id text, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; v uuid; v_phone text := private.sms_normalize_phone(p->>'mobile'); v_ask boolean := (private.hostel_config(p_school_id)->'visitors'->>'approval_required')::boolean;
begin
 perform private.hostel_act(p_school_id, array['visitor_register','visitor_approve']);
 a := private.hostel_resident(p_school_id, p->>'student_id');
 if length(private.hostel_text(p,'name')) < 2 then raise exception 'Enter the visitor''s name'; end if;
 if v_phone is null then raise exception 'Enter a valid 10-digit mobile number'; end if;
 if length(private.hostel_text(p,'relationship',40)) < 2 or length(private.hostel_text(p,'purpose')) < 2 then raise exception 'Enter the relationship and the purpose of the visit'; end if;
 insert into public.hostel_visitors(school_id, student_person_id, building_id, visitor_name, mobile, relationship, purpose, id_type, id_verified, photo_path, status, created_by)
 values (p_school_id, a.student_person_id, a.building_id, private.hostel_text(p,'name',100), v_phone, private.hostel_text(p,'relationship',40), private.hostel_text(p,'purpose'), private.hostel_text(p,'id_type',40), coalesce((p->>'id_verified')::boolean, false), private.hostel_file_ok(p_school_id, 'visitors', p->>'photo_path'), case when v_ask then 'pending' else 'approved' end, (select auth.uid())) returning id into v;
 perform private.hostel_log(p_school_id, 'visitor_registered', 'hostel_visitor', v::text, a.building_id, private.hostel_text(p,'name',100)||' came to visit '||private.hostel_name(p_school_id, a.student_person_id), jsonb_build_object('student', a.student_person_id));
 return v;
end; $$;
/** approve, reject, entry, exit */
create or replace function public.hostel_visitor_step(p_school_id text, p_id uuid, p_step text, p_note text default '', p_id_verified boolean default null) returns void language plpgsql security definer set search_path = '' as $$
declare x public.hostel_visitors; c jsonb := private.hostel_config(p_school_id)->'visitors'; v_clock text := to_char(now() at time zone 'Asia/Kolkata', 'HH24:MI'); v_what text;
begin
 perform private.hostel_act(p_school_id, case when p_step in ('approve','reject') then array['visitor_approve'] else array['visitor_register','visitor_approve'] end);
 select * into x from public.hostel_visitors where school_id = p_school_id and id = p_id for update;
 if x.id is null then raise exception 'This visit was not found'; end if;
 perform private.hostel_act(p_school_id, array['visitor_register','visitor_approve'], x.building_id);
 if p_step in ('approve','reject') then
  if x.status <> 'pending' then raise exception 'This visit has already been decided'; end if;
  if p_step = 'reject' and length(btrim(coalesce(p_note,''))) < 3 then raise exception 'Give the reason'; end if;
  update public.hostel_visitors set status = case p_step when 'approve' then 'approved' else 'rejected' end, decided_by = (select auth.uid()), decided_at = now(), decision_note = left(btrim(coalesce(p_note,'')), 200) where id = x.id;
  v_what := case p_step when 'approve' then ' was approved to visit ' else ' was refused a visit to ' end;
 elsif p_step = 'entry' then
  if x.status <> 'approved' then raise exception 'This visit is not approved'; end if;
  if (c->>'id_required')::boolean and not coalesce(p_id_verified, x.id_verified) then raise exception 'Check the visitor''s ID before entry'; end if;
  if (v_clock < c->>'from' or v_clock > c->>'to') and not private.hostel_can(p_school_id, 'visitor_approve') then raise exception 'Visiting hours are % to %. Outside them, staff who may approve visitors must record the entry', c->>'from', c->>'to'; end if;
  update public.hostel_visitors set status = 'inside', entry_at = now(), id_verified = coalesce(p_id_verified, id_verified) where id = x.id; v_what := ' entered to visit ';
 elsif p_step = 'exit' then
  if x.status <> 'inside' then raise exception 'This visitor is not inside'; end if;
  update public.hostel_visitors set status = 'left', exit_at = now() where id = x.id; v_what := ' left after visiting ';
 else raise exception 'Unknown step'; end if;
 perform private.hostel_log(p_school_id, 'visitor_'||case p_step when 'approve' then 'approved' when 'reject' then 'rejected' else p_step end, 'hostel_visitor', x.id::text, x.building_id, x.visitor_name||v_what||private.hostel_name(p_school_id, x.student_person_id), jsonb_build_object('student', x.student_person_id));
end; $$;

-- ---------------------------------------------------------------------
-- Leave
-- ---------------------------------------------------------------------
create or replace function public.hostel_leaves_list(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Leave']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(to_jsonb(x) - 'school_id' - 'created_by' - 'reviewed_by' - 'decided_by' - 'student_person_id' || private.hostel_who(p_school_id, x.student_person_id, x.to_date)
   || jsonb_build_object('created', private.hostel_user(p_school_id, x.created_by), 'reviewed', private.hostel_user(p_school_id, x.reviewed_by), 'decided', private.hostel_user(p_school_id, x.decided_by), 'own_review', x.reviewed_by = (select auth.uid()), 'overdue', x.departed_at is not null and x.returned_at is null and x.expected_return < now()) order by x.created_at desc)
  from public.hostel_leaves x where x.school_id = p_school_id and private.hostel_sees(v, x.building_id) and ((x.from_date <= p_to and x.to_date >= p_from) or x.status in ('pending','reviewed') or (x.departed_at is not null and x.returned_at is null))), '[]');
end; $$;
create or replace function public.hostel_request_leave(p_school_id text, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; c jsonb := private.hostel_config(p_school_id)->'leave'; v uuid; v_no text; v_phone text := private.sms_normalize_phone(p->>'contact_phone'); f date; t date; e timestamptz;
begin
 perform private.hostel_act(p_school_id, array['leave_review','leave_approve','movement']); a := private.hostel_resident(p_school_id, p->>'student_id');
 begin f := (p->>'from_date')::date; t := (p->>'to_date')::date; e := (p->>'expected_return')::timestamp at time zone 'Asia/Kolkata'; exception when others then raise exception 'Enter valid dates'; end;
 if f is null or t is null or e is null or t < f then raise exception 'The leave needs a first day, a last day and a return time'; end if;
 if f < private.hostel_today() - 7 then raise exception 'The first day is too far in the past'; end if;
 if t - f + 1 > (c->>'max_days')::int then raise exception 'A leave can be up to % days', c->>'max_days'; end if;
 if private.hostel_day(e) < t or private.hostel_day(e) > t + 1 then raise exception 'The return must be on the last day or the day after'; end if;
 if not c->'types' ? coalesce(p->>'leave_type','') then raise exception 'Choose a leave type'; end if;
 if length(private.hostel_text(p,'reason',500)) < 3 or length(private.hostel_text(p,'destination')) < 2 then raise exception 'Enter the reason and the destination'; end if;
 if v_phone is null then raise exception 'Enter a valid mobile number of the parent or guardian'; end if;
 if coalesce(p->>'requested_by','') not in ('Student','Parent','Staff') then raise exception 'Choose who asked for the leave'; end if;
 perform private.hostel_lock(p_school_id);
 if exists (select 1 from public.hostel_leaves l where l.school_id = p_school_id and l.student_person_id = a.student_person_id and l.status in ('pending','reviewed','approved') and l.returned_at is null and (l.from_date <= t and l.to_date >= f or l.departed_at is not null)) then raise exception 'This student already has a leave for these days'; end if;
 v_no := private.hostel_number(p_school_id, 'LV');
 insert into public.hostel_leaves(school_id, leave_no, student_person_id, building_id, leave_type, from_date, to_date, reason, contact_name, contact_phone, destination, expected_return, requested_by, created_by)
 values (p_school_id, v_no, a.student_person_id, a.building_id, p->>'leave_type', f, t, private.hostel_text(p,'reason',500), private.hostel_text(p,'contact_name',100), v_phone, private.hostel_text(p,'destination'), e, p->>'requested_by', (select auth.uid())) returning id into v;
 perform private.hostel_log(p_school_id, 'leave_requested', 'hostel_leave', v::text, a.building_id, private.hostel_name(p_school_id, a.student_person_id)||' asked for leave, '||to_char(f,'DD Mon')||' to '||to_char(t,'DD Mon'), jsonb_build_object('leave', v_no, 'student', a.student_person_id));
 return v;
end; $$;
/** review, approve, reject, cancel, depart, return */
create or replace function public.hostel_leave_step(p_school_id text, p_id uuid, p_step text, p_note text default '') returns void language plpgsql security definer set search_path = '' as $$
declare x public.hostel_leaves; v_need boolean := (private.hostel_config(p_school_id)->'leave'->>'review_required')::boolean; v_who uuid := (select auth.uid()); v_note text := left(btrim(coalesce(p_note,'')), 300); v_name text; v_text text; v_today date := private.hostel_today();
begin
 perform private.hostel_act(p_school_id, case p_step when 'review' then array['leave_review'] when 'approve' then array['leave_approve'] when 'reject' then array['leave_review','leave_approve'] when 'cancel' then array['leave_review','leave_approve'] else array['movement'] end);
 select * into x from public.hostel_leaves where school_id = p_school_id and id = p_id for update;
 if x.id is null then raise exception 'This leave was not found'; end if;
 perform private.hostel_act(p_school_id, array['leave_review','leave_approve','movement'], x.building_id);
 v_name := private.hostel_name(p_school_id, x.student_person_id);
 if p_step = 'review' then
  if x.status <> 'pending' then raise exception 'This leave has already been reviewed'; end if;
  update public.hostel_leaves set status = 'reviewed', reviewed_by = v_who, reviewed_at = now(), review_note = v_note where id = x.id; v_text := 'Leave of '||v_name||' was reviewed by the warden';
 elsif p_step = 'approve' then
  if x.status = 'pending' and v_need then raise exception 'The warden must review this leave first'; end if;
  if x.status not in ('pending','reviewed') then raise exception 'This leave has already been decided'; end if;
  if v_need and x.reviewed_by = v_who and not private.is_school_admin(p_school_id) then raise exception 'Someone other than the reviewing warden must approve this leave' using errcode = '42501'; end if;
  if x.to_date < v_today then raise exception 'These days are already over'; end if;
  update public.hostel_leaves set status = 'approved', decided_by = v_who, decided_at = now(), decision_note = v_note where id = x.id;
  update public.hostel_attendance set status = 'leave', note = 'Leave '||x.leave_no, marked_by = v_who, marked_at = now() where school_id = p_school_id and student_person_id = x.student_person_id and on_date between x.from_date and x.to_date and status = 'absent';
  v_text := 'Leave of '||v_name||' was approved, '||to_char(x.from_date,'DD Mon')||' to '||to_char(x.to_date,'DD Mon');
 elsif p_step = 'reject' then
  if x.status not in ('pending','reviewed') then raise exception 'This leave has already been decided'; end if;
  if length(v_note) < 3 then raise exception 'Give the reason'; end if;
  update public.hostel_leaves set status = 'rejected', decided_by = v_who, decided_at = now(), decision_note = v_note where id = x.id; v_text := 'Leave of '||v_name||' was rejected';
 elsif p_step = 'cancel' then
  if x.departed_at is not null or x.status not in ('pending','reviewed','approved') then raise exception 'This leave can no longer be cancelled'; end if;
  update public.hostel_leaves set status = 'cancelled', decision_note = v_note where id = x.id; v_text := 'Leave of '||v_name||' was cancelled';
 elsif p_step = 'depart' then
  if x.status <> 'approved' or x.departed_at is not null then raise exception 'Only an approved leave can start'; end if;
  if x.from_date > v_today then raise exception 'This leave starts on %', to_char(x.from_date,'DD Mon YYYY'); end if;
  if x.to_date < v_today then raise exception 'These days are already over'; end if;
  update public.hostel_leaves set departed_at = now() where id = x.id;
  update public.hostel_attendance set status = 'leave', note = 'Leave '||x.leave_no, marked_by = v_who, marked_at = now() where school_id = p_school_id and student_person_id = x.student_person_id and on_date = v_today and status = 'absent';
  v_text := v_name||' left the hostel for '||x.destination;
 elsif p_step = 'return' then
  if x.departed_at is null or x.returned_at is not null then raise exception 'This student is not out on this leave'; end if;
  update public.hostel_leaves set returned_at = now() where id = x.id; v_text := v_name||' came back to the hostel'||case when x.expected_return < now() then ', later than planned' else '' end;
 else raise exception 'Unknown step'; end if;
 perform private.hostel_log(p_school_id, 'leave_'||case p_step when 'review' then 'reviewed' when 'approve' then 'approved' when 'reject' then 'rejected' when 'cancel' then 'cancelled' when 'depart' then 'departed' else 'returned' end, 'hostel_leave', x.id::text, x.building_id, v_text, jsonb_build_object('leave', x.leave_no, 'student', x.student_person_id));
end; $$;

-- ---------------------------------------------------------------------
-- Complaints
-- ---------------------------------------------------------------------
create or replace function public.hostel_complaints_list(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[]; m public.hostel_staff := private.hostel_me(p_school_id);
begin
 perform private.hostel_open(p_school_id, array['Hostel Complaints']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(to_jsonb(x) - 'school_id' - 'created_by' - 'student_person_id' || jsonb_build_object('student_id', x.student_person_id, 'student', private.hostel_name(p_school_id, x.student_person_id), 'room', (select room_number from public.hostel_rooms where id = x.room_id),
   'assigned', private.hostel_name(p_school_id, x.assigned_person_id), 'mine', x.assigned_person_id = m.person_id, 'overdue', x.status in ('pending','assigned','in_progress') and x.due_at < now()) order by x.created_at desc)
  from public.hostel_complaints x where x.school_id = p_school_id and private.hostel_sees(v, x.building_id) and (private.hostel_day(x.created_at) between p_from and p_to or x.status in ('pending','assigned','in_progress'))), '[]');
end; $$;
create or replace function public.hostel_raise_complaint(p_school_id text, p jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; v_b uuid := nullif(p->>'building_id','')::uuid; v_r uuid := nullif(p->>'room_id','')::uuid; v_no text; v uuid; h jsonb := private.hostel_config(p_school_id)->'complaint_hours';
begin
 -- anyone who has the page may report a problem; working on it needs the right
 perform private.hostel_open(p_school_id, array['Hostel Complaints']); perform private.sub_require_feature(p_school_id, 'hostel.management');
 if nullif(p->>'student_id','') is not null then a := private.hostel_resident(p_school_id, p->>'student_id'); v_b := a.building_id; v_r := coalesce(v_r, a.room_id); end if;
 if v_r is not null then select building_id into v_b from public.hostel_rooms where school_id = p_school_id and id = v_r; end if;
 if not exists (select 1 from public.hostel_buildings where school_id = p_school_id and id = v_b) then raise exception 'Choose a building, room or student'; end if;
 if not private.hostel_sees(private.hostel_scope(p_school_id), v_b) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if;
 if coalesce(p->>'category','') not in ('Electrical','Plumbing','Cleaning','Food','Room facilities','Water supply','Internet','Other') then raise exception 'Choose a category'; end if;
 if coalesce(p->>'priority','') not in ('low','medium','high','urgent') then raise exception 'Choose a priority'; end if;
 if length(private.hostel_text(p,'description',1000)) < 5 then raise exception 'Describe the problem'; end if;
 v_no := private.hostel_number(p_school_id, 'HC');
 insert into public.hostel_complaints(school_id, complaint_no, building_id, room_id, student_person_id, category, description, photo_path, priority, raised_by, due_at, created_by, log)
 values (p_school_id, v_no, v_b, v_r, a.student_person_id, p->>'category', private.hostel_text(p,'description',1000), private.hostel_file_ok(p_school_id, 'complaints', p->>'photo_path'), p->>'priority', case when p->>'raised_by' = 'Student' and a.id is not null then 'Student' else 'Staff' end, now() + make_interval(hours => (h->>(p->>'priority'))::int), (select auth.uid()),
  jsonb_build_array(jsonb_build_object('at', now(), 'by', private.hostel_user(p_school_id, (select auth.uid())), 'text', 'Reported'))) returning id into v;
 perform private.hostel_log(p_school_id, 'complaint_raised', 'hostel_complaint', v::text, v_b, v_no||': '||(p->>'category')||' problem reported'||coalesce(' in room '||(select room_number from public.hostel_rooms where id = v_r), ''), jsonb_build_object('priority', p->>'priority'));
 return v_no;
end; $$;
/** assign, start, resolve, reject, priority. The assigned employee may start and resolve without the right to manage complaints. */
create or replace function public.hostel_complaint_step(p_school_id text, p_id uuid, p_step text, p_value text default '', p_note text default '') returns void language plpgsql security definer set search_path = '' as $$
declare x public.hostel_complaints; m public.hostel_staff := private.hostel_me(p_school_id); v_text text; v_note text := left(btrim(coalesce(p_note,'')), 500);
begin
 perform private.hostel_open(p_school_id, array['Hostel Complaints']); perform private.sub_require_feature(p_school_id, 'hostel.management');
 select * into x from public.hostel_complaints where school_id = p_school_id and id = p_id for update;
 if x.id is null then raise exception 'This complaint was not found'; end if;
 if not (p_step in ('start','resolve') and m.active is true and x.assigned_person_id = m.person_id and private.hostel_sees(private.hostel_scope(p_school_id), x.building_id)) then perform private.hostel_act(p_school_id, array['complaints'], x.building_id); end if;
 if x.status in ('resolved','rejected') then raise exception 'This complaint is closed'; end if;
 if p_step = 'assign' then
  if not exists (select 1 from public.hostel_staff where school_id = p_school_id and person_id = p_value and active) then raise exception 'Choose a member of the hostel staff'; end if;
  update public.hostel_complaints set assigned_person_id = p_value, status = case when status = 'pending' then 'assigned' else status end where id = x.id; v_text := 'Assigned to '||private.hostel_name(p_school_id, p_value);
 elsif p_step = 'start' then
  if x.assigned_person_id is null then raise exception 'Assign the complaint first'; end if;
  update public.hostel_complaints set status = 'in_progress' where id = x.id; v_text := 'Work started';
 elsif p_step in ('resolve','reject') then
  if length(v_note) < 3 then raise exception 'Write what was done, or why it is rejected'; end if;
  update public.hostel_complaints set status = case p_step when 'resolve' then 'resolved' else 'rejected' end, resolution = v_note, resolved_at = now() where id = x.id; v_text := case p_step when 'resolve' then 'Resolved' else 'Rejected' end||': '||v_note;
 elsif p_step = 'priority' then
  if p_value not in ('low','medium','high','urgent') then raise exception 'Choose a priority'; end if;
  update public.hostel_complaints set priority = p_value, due_at = created_at + make_interval(hours => (private.hostel_config(p_school_id)->'complaint_hours'->>p_value)::int) where id = x.id; v_text := 'Priority set to '||p_value;
 else raise exception 'Unknown step'; end if;
 update public.hostel_complaints set log = log || jsonb_build_object('at', now(), 'by', private.hostel_user(p_school_id, (select auth.uid())), 'text', v_text) where id = x.id;
 perform private.hostel_log(p_school_id, 'complaint_'||case p_step when 'assign' then 'assigned' when 'start' then 'started' when 'resolve' then 'resolved' when 'reject' then 'rejected' else 'priority_changed' end, 'hostel_complaint', x.id::text, x.building_id, x.complaint_no||': '||v_text);
end; $$;

-- ---------------------------------------------------------------------
-- Food and mess
-- ---------------------------------------------------------------------
create or replace function public.hostel_mess(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[]; v_edit boolean := private.hostel_can(p_school_id, 'mess');
begin
 perform private.hostel_open(p_school_id, array['Food & Mess']); v := private.hostel_scope(p_school_id);
 if p_to - p_from > 100 then raise exception 'Choose up to 100 days'; end if;
 return jsonb_build_object(
  'menus', coalesce((select jsonb_agg(jsonb_build_object('date', on_date, 'meal', meal, 'items', items, 'special', special, 'published', published)) from public.hostel_menus where school_id = p_school_id and on_date between p_from and p_to and (published or v_edit)), '[]'),
  'preferences', coalesce((select jsonb_agg(jsonb_build_object('student_id', f.student_person_id, 'diet', f.diet, 'allergies', f.allergies, 'note', f.note)) from public.hostel_food_preferences f join public.hostel_allocations a on a.school_id = f.school_id and a.student_person_id = f.student_person_id and a.status = 'active' where f.school_id = p_school_id and private.hostel_sees(v, a.building_id)), '[]'),
  'meals', coalesce((select jsonb_agg(to_jsonb(d) order by d.date desc, d.meal) from (select m.on_date date, m.meal, count(*) filter (where m.taken) taken, count(*) filter (where not m.taken) skipped from public.hostel_meal_marks m where m.school_id = p_school_id and m.on_date between p_from and p_to
     and (v is null or exists (select 1 from public.hostel_allocations a where a.school_id = m.school_id and a.student_person_id = m.student_person_id and a.joined_on <= m.on_date and (a.left_on is null or a.left_on > m.on_date) and a.building_id = any(v))) group by 1, 2) d), '[]'),
  'expenses', case when v_edit then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'date', e.on_date, 'category', e.category, 'description', e.description, 'amount', e.amount, 'vendor', e.vendor, 'bill_no', e.bill_no, 'building_id', e.building_id, 'cancelled', e.cancelled_at is not null, 'cancel_reason', e.cancel_reason) order by e.on_date desc, e.created_at desc) from public.hostel_mess_expenses e where e.school_id = p_school_id and e.on_date between p_from and p_to and (e.building_id is null or private.hostel_sees(v, e.building_id))), '[]') end,
  'feedback', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'date', f.on_date, 'meal', f.meal, 'rating', f.rating, 'comment', f.comment, 'student', private.hostel_name(p_school_id, f.student_person_id)) order by f.on_date desc, f.created_at desc) from public.hostel_food_feedback f where f.school_id = p_school_id and f.on_date between p_from and p_to), '[]'));
end; $$;
create or replace function private.hostel_meal_ok(p_school_id text, p_meal text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from jsonb_array_elements(private.hostel_config(p_school_id)->'meals') m where m->>'key' = p_meal) $$;
/** Rows of {date, meal, items, special}. An empty dish list removes the entry. Changed entries keep their published state. */
create or replace function public.hostel_save_menu(p_school_id text, p_rows jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare x jsonb; n integer := 0;
begin
 perform private.hostel_act(p_school_id, array['mess']);
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 300 then raise exception 'Nothing to save'; end if;
 for x in select * from jsonb_array_elements(p_rows) loop
  if not private.hostel_meal_ok(p_school_id, x->>'meal') or (x->>'date')::date not between private.hostel_today() - 60 and private.hostel_today() + 400 then raise exception 'This meal or date is not possible'; end if;
  if private.hostel_text(x,'items',400) = '' then delete from public.hostel_menus where school_id = p_school_id and on_date = (x->>'date')::date and meal = x->>'meal';
  else insert into public.hostel_menus(school_id, on_date, meal, items, special, updated_by) values (p_school_id, (x->>'date')::date, x->>'meal', private.hostel_text(x,'items',400), private.hostel_text(x,'special',200), (select auth.uid()))
   on conflict (school_id, on_date, meal) do update set items = excluded.items, special = excluded.special, updated_by = excluded.updated_by, updated_at = now(); end if;
  n := n + 1;
 end loop;
 return n;
end; $$;
create or replace function public.hostel_publish_menu(p_school_id text, p_from date, p_to date, p_published boolean) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 perform private.hostel_act(p_school_id, array['mess']);
 update public.hostel_menus set published = p_published, updated_at = now() where school_id = p_school_id and on_date between p_from and p_to and published <> p_published; get diagnostics n = row_count;
 if n = 0 then raise exception 'There is nothing to change in these days'; end if;
 perform private.hostel_log(p_school_id, case when p_published then 'menu_published' else 'menu_withdrawn' end, 'hostel_menu', p_from::text, null, 'Menu of '||to_char(p_from,'DD Mon')||' to '||to_char(p_to,'DD Mon')||case when p_published then ' was published' else ' was withdrawn' end);
 return n;
end; $$;
create or replace function public.hostel_save_preference(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations;
begin
 perform private.hostel_act(p_school_id, array['mess']); a := private.hostel_resident(p_school_id, p->>'student_id');
 if coalesce(p->>'diet','') not in ('Vegetarian','Non-vegetarian','Eggetarian','Jain','Vegan') then raise exception 'Choose a food preference'; end if;
 insert into public.hostel_food_preferences(school_id, student_person_id, diet, allergies, note) values (p_school_id, a.student_person_id, p->>'diet', private.hostel_text(p,'allergies'), private.hostel_text(p,'note'))
 on conflict (school_id, student_person_id) do update set diet = excluded.diet, allergies = excluded.allergies, note = excluded.note, updated_at = now();
end; $$;
create or replace function public.hostel_meal_sheet(p_school_id text, p_date date, p_meal text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Food & Mess']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(jsonb_build_object('id', a.student_person_id, 'name', private.hostel_name(p_school_id, a.student_person_id), 'room_id', a.room_id, 'building_id', a.building_id, 'taken', m.taken, 'out', coalesce(l.is_out, false), 'diet', f.diet, 'allergies', f.allergies) order by private.hostel_name(p_school_id, a.student_person_id))
  from private.hostel_on(p_school_id, p_date) a left join public.hostel_meal_marks m on m.school_id = a.school_id and m.student_person_id = a.student_person_id and m.on_date = p_date and m.meal = p_meal left join public.hostel_food_preferences f on f.school_id = a.school_id and f.student_person_id = a.student_person_id
  left join lateral private.hostel_leave_on(p_school_id, a.student_person_id, p_date) l on true where private.hostel_sees(v, a.building_id)), '[]');
end; $$;
create or replace function public.hostel_save_meals(p_school_id text, p_date date, p_meal text, p_marks jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer; v uuid[];
begin
 perform private.hostel_act(p_school_id, array['mess']); v := private.hostel_scope(p_school_id);
 if not private.hostel_meal_ok(p_school_id, p_meal) or p_date is null or p_date > private.hostel_today() or p_date < private.hostel_today() - 31 then raise exception 'Meals can be recorded for the last 31 days'; end if;
 insert into public.hostel_meal_marks(school_id, on_date, meal, student_person_id, taken, marked_by)
 select p_school_id, p_date, p_meal, a.student_person_id, (e->>'taken')::boolean, (select auth.uid()) from jsonb_array_elements(p_marks) e join private.hostel_on(p_school_id, p_date) a on a.student_person_id = e->>'student' where private.hostel_sees(v, a.building_id) and jsonb_typeof(e->'taken') = 'boolean'
 on conflict (school_id, on_date, meal, student_person_id) do update set taken = excluded.taken, marked_by = excluded.marked_by, marked_at = now(); get diagnostics n = row_count;
 if n = 0 then raise exception 'Nothing to save'; end if;
 return n;
end; $$;
create or replace function public.hostel_add_expense(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_b uuid := nullif(p->>'building_id','')::uuid; v_amount numeric; v_day date; v uuid;
begin
 perform private.hostel_act(p_school_id, array['mess'], v_b);
 begin v_amount := round((p->>'amount')::numeric, 2); v_day := (p->>'date')::date; exception when others then raise exception 'Enter a valid amount and date'; end;
 if v_amount is null or v_amount = 'NaN' or v_amount <= 0 or v_amount > 99999999 then raise exception 'Enter a valid amount'; end if;
 if v_day is null or v_day > private.hostel_today() or v_day < private.hostel_today() - 400 then raise exception 'Enter a valid date'; end if;
 if v_b is not null and not exists (select 1 from public.hostel_buildings where school_id = p_school_id and id = v_b) then raise exception 'Choose a building'; end if;
 insert into public.hostel_mess_expenses(school_id, building_id, on_date, category, description, amount, vendor, bill_no, created_by) values (p_school_id, v_b, v_day, p->>'category', private.hostel_text(p,'description'), v_amount, private.hostel_text(p,'vendor',100), private.hostel_text(p,'bill_no',40), (select auth.uid())) returning id into v;
 perform private.hostel_log(p_school_id, 'expense_added', 'hostel_expense', v::text, v_b, 'Mess expense of Rs.'||trim(to_char(v_amount,'FM99999990.00'))||' recorded', jsonb_build_object('amount', v_amount));
exception when check_violation or not_null_violation then raise exception 'Choose a category and describe the expense'; end; $$;
create or replace function public.hostel_cancel_expense(p_school_id text, p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.hostel_mess_expenses;
begin
 select * into e from public.hostel_mess_expenses where school_id = p_school_id and id = p_id; perform private.hostel_act(p_school_id, array['mess'], e.building_id);
 if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give the reason'; end if;
 update public.hostel_mess_expenses set cancelled_at = now(), cancel_reason = left(btrim(p_reason), 200) where id = e.id and cancelled_at is null; if not found then raise exception 'This expense was not found'; end if;
 perform private.hostel_log(p_school_id, 'expense_cancelled', 'hostel_expense', p_id::text, e.building_id, 'A mess expense of Rs.'||trim(to_char(e.amount,'FM99999990.00'))||' was cancelled', jsonb_build_object('reason', left(btrim(p_reason), 200)));
end; $$;
create or replace function public.hostel_add_feedback(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations;
begin
 perform private.hostel_open(p_school_id, array['Food & Mess']); perform private.sub_require_feature(p_school_id, 'hostel.management');
 if nullif(p->>'student_id','') is not null then a := private.hostel_resident(p_school_id, p->>'student_id'); end if;
 if not private.hostel_meal_ok(p_school_id, p->>'meal') or coalesce(p->>'rating','') !~ '^[1-5]$' or coalesce(p->>'date','') !~ '^\d{4}-\d\d-\d\d$' or (p->>'date')::date not between private.hostel_today() - 31 and private.hostel_today() then raise exception 'Choose the meal, a recent date and 1 to 5 stars'; end if;
 insert into public.hostel_food_feedback(school_id, student_person_id, on_date, meal, rating, comment, created_by) values (p_school_id, a.student_person_id, (p->>'date')::date, p->>'meal', (p->>'rating')::int, private.hostel_text(p,'comment',500), (select auth.uid()));
end; $$;

-- ---------------------------------------------------------------------
-- Hostel staff
-- ---------------------------------------------------------------------
create or replace function public.hostel_staff_list(p_school_id text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_admin boolean := private.is_school_admin(p_school_id);
begin
 perform private.hostel_open(p_school_id, array['Hostel Staff']);
 return jsonb_build_object('staff', coalesce((select jsonb_agg(jsonb_build_object('id', h.person_id, 'name', p.full_name, 'photo', p.photo_path, 'type', p.record_type, 'phone', coalesce(nullif(p.details->>'phone',''), p.details->>'mobile'), 'role', h.role, 'all_buildings', h.all_buildings, 'building_ids', h.building_ids, 'responsibilities', h.responsibilities, 'permissions', h.permissions, 'active', h.active,
    'login', (select jsonb_build_object('user_id', case when v_admin then r.user_id end, 'email', case when v_admin then r.email end, 'active', r.status = 'active' and r.role <> 'Teacher', 'pages', array(select x from unnest(r.allowed_pages) x where x = any(private.hostel_pages()))) from public.school_user_roles r where r.school_id = h.school_id and r.user_id = h.user_id)) order by h.active desc, p.full_name)
   from public.hostel_staff h join public.school_people p on p.school_id = h.school_id and p.person_id = h.person_id where h.school_id = p_school_id), '[]'),
  'logins', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'email', r.email, 'role', r.role, 'person_id', r.person_id, 'active', r.status = 'active', 'pages', (select count(*) from unnest(r.allowed_pages) x where x = any(private.hostel_pages()))) order by r.email) from public.school_user_roles r where r.school_id = p_school_id and r.role <> 'Teacher'), '[]') end,
  'employees', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', p.person_id, 'name', p.full_name, 'type', p.record_type, 'work', coalesce(p.details->>'work_role','')) order by p.full_name) from public.school_people p where p.school_id = p_school_id and p.record_type in ('Teacher','Staff','Driver & Cleaner') and private.sub_person_counts(p.details)
     and not exists (select 1 from public.hostel_staff h where h.school_id = p.school_id and h.person_id = p.person_id)), '[]') end);
end; $$;
create or replace function public.hostel_save_staff(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_person text := p->>'person_id'; v_name text; v_b uuid[]; v_p text[]; v_active boolean := coalesce((p->>'active')::boolean, true); v_login uuid := nullif(p->>'user_id','')::uuid;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can assign hostel staff' using errcode = '42501'; end if;
 perform private.sub_require_feature(p_school_id, 'hostel.management');
 select full_name into v_name from public.school_people where school_id = p_school_id and person_id = v_person and record_type in ('Teacher','Staff','Driver & Cleaner');
 if v_name is null then raise exception 'Choose an employee of this school'; end if;
 v_b := array(select distinct x::uuid from jsonb_array_elements_text(coalesce(p->'building_ids','[]')) x); v_p := array(select distinct x from jsonb_array_elements_text(coalesce(p->'permissions','[]')) x order by 1);
 if exists (select 1 from unnest(v_b) x where not exists (select 1 from public.hostel_buildings b where b.school_id = p_school_id and b.id = x)) then raise exception 'A building was not found'; end if;
 if exists (select 1 from unnest(v_p) x where x not in (select right_key from private.hostel_rights())) then raise exception 'Unknown permission'; end if;
 if v_login is not null and not exists (select 1 from public.school_user_roles where school_id = p_school_id and user_id = v_login and role <> 'Teacher') then raise exception 'Choose a login of this school'; end if;
 if exists (select 1 from public.hostel_staff where school_id = p_school_id and user_id = v_login and person_id <> v_person) then raise exception 'This login already belongs to another member of the hostel staff'; end if;
 insert into public.hostel_staff(school_id, person_id, role, all_buildings, building_ids, responsibilities, permissions, active, user_id) values (p_school_id, v_person, p->>'role', coalesce((p->>'all_buildings')::boolean, false), v_b, private.hostel_text(p,'responsibilities',500), v_p, v_active, v_login)
 on conflict (school_id, person_id) do update set role = excluded.role, all_buildings = excluded.all_buildings, building_ids = excluded.building_ids, responsibilities = excluded.responsibilities, permissions = excluded.permissions, active = excluded.active, user_id = excluded.user_id, updated_at = now();
 if not v_active then update public.hostel_buildings set warden_person_id = null, updated_at = now() where school_id = p_school_id and warden_person_id = v_person; end if;
 perform private.hostel_log(p_school_id, 'staff_changed', 'hostel_staff', v_person, null, v_name||case when v_active then ' is '||(p->>'role') else ' no longer works in the hostel' end, jsonb_build_object('role', p->>'role', 'permissions', v_p, 'buildings', v_b, 'login', v_login, 'all_buildings', coalesce((p->>'all_buildings')::boolean, false)));
exception when check_violation or not_null_violation then raise exception 'Choose a hostel role'; end; $$;
commit;
