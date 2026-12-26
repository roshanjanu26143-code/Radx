-- Academic Year Management, part 4: backups that can be checked, downloads that are recorded, and restoring without overwriting.
-- The Admin's browser reads the records page by page, builds the package and encrypts it. The server keeps the hash of every page it gave
-- out, so it can tell afterwards whether the package holds exactly those records. The password is never sent here.

create table if not exists public.academic_year_backups (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on delete cascade, academic_year text not null, version integer not null,
 status text not null default 'building' check (status in ('building','uploading','verified','failed')), with_files boolean not null default true,
 counts jsonb not null, mark text not null, manifest jsonb, size_bytes bigint, part_count integer, parts jsonb not null default '[]'::jsonb, checks jsonb, copy jsonb,
 created_by uuid not null default auth.uid(), created_at timestamptz not null default now(), verified_at timestamptz, key_saved_at timestamptz, error text,
 unique (school_id, academic_year, version), foreign key (school_id, academic_year) references public.academic_years(school_id, name) on delete cascade);
/** What the server gave out: one line per page, with its SHA-256. */
create table if not exists public.academic_year_backup_pages (
 backup_id uuid not null references public.academic_year_backups(id) on delete cascade, dataset text not null, after_key text not null, row_count integer not null, sha256 text not null, next_key text, primary key (backup_id, dataset, after_key));
/** Downloads of single categories. The pages can be read for two hours, only by the Admin who asked. */
create table if not exists public.academic_year_exports (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on delete cascade, academic_year text not null, categories text[] not null, format text not null, created_by uuid not null default auth.uid(), created_at timestamptz not null default now());
do $$ declare t text; begin
 foreach t in array array['academic_year_backups','academic_year_backup_pages','academic_year_exports'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); end loop; end $$;

-- Encrypted parts only. There is deliberately no policy: the browser reaches this bucket only through short links made by the academic-archive service.
insert into storage.buckets(id, name, public, file_size_limit) values ('academic-archives', 'academic-archives', false, 26214400) on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

/** The people whose records belong to a year. */
create or replace function private.ay_year_people(p_school_id text, p_year text)
returns setof text language sql stable security definer set search_path = '' as $$
 select r.person_id from public.academic_year_students r join public.academic_years y on y.school_id = r.school_id and y.name = r.academic_year and y.status = 'archived' where r.school_id = p_school_id and r.academic_year = p_year
 union select s.person_id from public.school_people s where s.school_id = p_school_id and s.record_type = 'Student' and exists (select 1 from public.academic_years y where y.school_id = p_school_id and y.name = p_year and y.status <> 'archived')
  and (private.sub_person_counts(s.details) and coalesce(nullif(s.details->>'academic_year', ''), p_year) <= p_year or not private.sub_person_counts(s.details) and coalesce(nullif(s.details->>'academic_year', ''), p_year) = p_year) $$;

/** Every kind of record in a package. $1 school, $2 year, $3 first day, $4 last day. "tab" is set when the rows can be restored into that table. */
create or replace function private.ay_datasets()
returns table(ord integer, name text, category text, label text, tab text, src text) language sql immutable set search_path = '' as $$ values
 (1, 'school', 'students', 'School', null, 'select t.school_id k, jsonb_build_object(''school_id'', t.school_id, ''school_name'', t.school_name, ''registration_number'', t.registration_number, ''address'', concat_ws('', '', t.address_line_1, t.address_line_2, t.city_town, t.state, t.pincode), ''phone'', t.contact_phone) r from public.school_tenants t where t.school_id = $1'),
 (2, 'standards', 'students', 'Standards and sections', null, 'select t.school_id k, jsonb_build_object(''standards'', coalesce((select data from public.academic_year_snapshots z where z.school_id = $1 and z.academic_year = $2 and z.kind = ''standards''), t.standards)) r from public.school_workspace_state t where t.school_id = $1'),
 (3, 'students', 'students', 'Students', 'school_people', 'select t.person_id k, to_jsonb(t) r from public.school_people t where t.school_id = $1 and t.person_id in (select private.ay_year_people($1, $2))'),
 (4, 'year_students', 'students', 'Class of each student in the year', 'academic_year_students', 'select t.person_id k, to_jsonb(t) r from public.academic_year_students t where t.school_id = $1 and t.academic_year = $2'),
 (5, 'teachers', 'teachers', 'Teachers', 'school_people', 'select t.person_id k, to_jsonb(t) r from public.school_people t where t.school_id = $1 and t.record_type = ''Teacher'''),
 (6, 'staff', 'staff', 'Staff, drivers and cleaners', 'school_people', 'select t.person_id k, to_jsonb(t) r from public.school_people t where t.school_id = $1 and t.record_type not in (''Student'', ''Teacher'')'),
 (7, 'documents', 'students', 'Admission documents', 'school_person_documents', 'select t.id::text k, to_jsonb(t) r from public.school_person_documents t where t.school_id = $1'),
 (8, 'teacher_allotments', 'teachers', 'Teacher allotments', 'school_teacher_class_assignments', 'select t.id::text k, to_jsonb(t) r from public.school_teacher_class_assignments t where t.school_id = $1'),
 (9, 'year_end', 'reports', 'School at the end of the year', 'academic_year_snapshots', 'select t.kind k, to_jsonb(t) r from public.academic_year_snapshots t where t.school_id = $1 and t.academic_year = $2'),
 (10, 'attendance', 'attendance', 'Student attendance', 'school_attendance_sessions', 'select t.id::text k, to_jsonb(t) || jsonb_build_object(''marks'', coalesce((select jsonb_agg(jsonb_build_array(m.id, m.student_person_id, m.attendance_status, m.created_at) order by m.student_person_id) from public.school_attendance_marks m where m.session_id = t.id), ''[]'')) r from public.school_attendance_sessions t where t.school_id = $1 and t.attendance_date between $3 and $4'),
 (11, 'teacher_attendance', 'attendance', 'Teacher attendance', 'school_teacher_attendance', 'select t.id::text k, to_jsonb(t) r from public.school_teacher_attendance t where t.school_id = $1 and t.attendance_date between $3 and $4'),
 (12, 'subjects', 'timetable', 'Subjects', 'school_academic_subjects', 'select t.id::text k, to_jsonb(t) r from public.school_academic_subjects t where t.school_id = $1 and t.academic_year = $2'),
 (13, 'periods', 'timetable', 'Period times', 'school_timetable_periods', 'select t.id::text k, to_jsonb(t) r from public.school_timetable_periods t where t.school_id = $1 and t.academic_year = $2'),
 (14, 'timetable', 'timetable', 'Timetable', 'school_academic_timetable', 'select t.id::text k, to_jsonb(t) r from public.school_academic_timetable t where t.school_id = $1 and t.academic_year = $2'),
 (15, 'substitutions', 'timetable', 'Substitutions', 'school_timetable_proxy_assignments', 'select t.id::text k, to_jsonb(t) r from public.school_timetable_proxy_assignments t where t.school_id = $1 and t.replacement_date between $3 and $4'),
 (16, 'exams', 'examination', 'Exams', 'school_exams', 'select t.id::text k, to_jsonb(t) r from public.school_exams t where t.school_id = $1 and t.academic_year = $2'),
 (17, 'exam_papers', 'examination', 'Exam papers', 'school_exam_schedules', 'select t.id::text k, to_jsonb(t) r from public.school_exam_schedules t where t.school_id = $1 and t.academic_year = $2'),
 (18, 'exam_shared', 'examination', 'Results shared with families', 'school_exam_releases', 'select t.exam_id||''/''||t.standard_name k, to_jsonb(t) r from public.school_exam_releases t join public.school_exams e on e.id = t.exam_id where t.school_id = $1 and e.academic_year = $2'),
 (19, 'exam_seating', 'examination', 'Seating plans', null, 'select t.id::text k, to_jsonb(t) r from public.school_exam_seat_publications t where t.school_id = $1 and t.academic_year = $2'),
 (20, 'marks', 'marks', 'Marks', 'school_exam_marks', 'select t.id::text k, to_jsonb(t) r from public.school_exam_marks t join public.school_exam_schedules q on q.school_id = t.school_id and q.id = t.exam_schedule_id where t.school_id = $1 and q.academic_year = $2'),
 (21, 'fee_structures', 'fees', 'Fee structure', 'school_fee_structures', 'select t.id::text k, to_jsonb(t) r from public.school_fee_structures t where t.school_id = $1 and t.academic_year = $2'),
 (22, 'fee_receipts', 'fees', 'Receipts', 'school_fee_receipts', 'select t.id::text k, to_jsonb(t) r from public.school_fee_receipts t where t.school_id = $1 and t.academic_year = $2'),
 (23, 'fee_payments', 'fees', 'Payments', 'school_fee_payments', 'select t.id::text k, to_jsonb(t) r from public.school_fee_payments t where t.school_id = $1 and t.academic_year = $2'),
 (24, 'fee_discounts', 'fees', 'Discounts', 'school_fee_discounts', 'select t.id::text k, to_jsonb(t) r from public.school_fee_discounts t join public.school_fee_receipts q on q.school_id = t.school_id and q.id = t.receipt_id where t.school_id = $1 and q.academic_year = $2'),
 (25, 'fee_signatures', 'fees', 'Receipt signatures', 'school_fee_signatures', 'select t.id::text k, to_jsonb(t) r from public.school_fee_signatures t join public.school_fee_receipts q on q.school_id = t.school_id and q.id = t.receipt_id where t.school_id = $1 and q.academic_year = $2'),
 (26, 'routes', 'transport', 'Routes', 'school_transport_routes', 'select t.id::text k, to_jsonb(t) r from public.school_transport_routes t where t.school_id = $1'),
 (27, 'stops', 'transport', 'Stops', 'school_transport_stops', 'select t.id::text k, to_jsonb(t) r from public.school_transport_stops t where t.school_id = $1'),
 (28, 'buses', 'transport', 'Buses', 'school_transport_buses', 'select t.id::text k, to_jsonb(t) r from public.school_transport_buses t where t.school_id = $1'),
 (29, 'bus_places', 'transport', 'Students on buses', 'school_transport_allotments', 'select t.id::text k, to_jsonb(t) r from public.school_transport_allotments t where t.school_id = $1'),
 (30, 'bus_trips', 'transport', 'Bus trips', null, 'select t.id::text k, to_jsonb(t) - ''last_lat'' - ''last_lng'' r from public.transport_trips t where t.school_id = $1 and t.trip_date between $3 and $4'),
 (31, 'hostel_students', 'students', 'Hostel students', 'hostel_students', 'select t.id::text k, to_jsonb(t) r from public.hostel_students t where t.school_id = $1 and t.joined_on <= $4 and coalesce(t.left_on, $4) >= $3'),
 (32, 'hostel_leaves', 'students', 'Hostel leave', 'hostel_leaves', 'select t.id::text k, to_jsonb(t) r from public.hostel_leaves t where t.school_id = $1 and t.from_date between $3 and $4'),
 (33, 'hostel_visitors', 'students', 'Hostel visitors', 'hostel_visitors', 'select t.id::text k, to_jsonb(t) r from public.hostel_visitors t where t.school_id = $1 and (t.entry_at at time zone ''Asia/Kolkata'')::date between $3 and $4'),
 (34, 'announcements', 'reports', 'Announcements', null, 'select t.id::text k, to_jsonb(t) r from public.school_announcements t where t.school_id = $1 and (t.created_at at time zone ''Asia/Kolkata'')::date between $3 and $4'),
 (35, 'submissions', 'reports', 'Submitted reports', 'school_academic_submissions', 'select t.id::text k, to_jsonb(t) r from public.school_academic_submissions t where t.school_id = $1 and t.academic_year = $2'),
 (36, 'group_choices', 'reports', 'Higher Secondary groups', null, 'select t.id::text k, to_jsonb(t) r from public.academic_year_groups t join public.academic_years y on y.id = t.year_id where t.school_id = $1 and y.name = $2'),
 (37, 'promotions', 'reports', 'Promotion decisions', null, 'select t.id::text k, to_jsonb(t) r from public.academic_year_promotions t join public.academic_years y on y.id = t.year_id where t.school_id = $1 and y.name = $2'),
 (38, 'audit_logs', 'audit', 'Audit log', null, 'select lpad(t.id::text, 20, ''0'') k, to_jsonb(t) r from public.school_audit_logs t where t.school_id = $1 and t.created_at >= $3 and t.created_at < $4 + 1') $$;

create or replace function private.ay_dataset_count(y public.academic_years, p_src text)
returns bigint language plpgsql stable security definer set search_path = '' as $$ declare n bigint; begin execute 'select count(*) from ('||p_src||') q' into n using y.school_id, y.name, y.starts_on, y.ends_on; return n; end; $$;

/** Changes whenever a record of the year changes, so a backup made before is recognised as older. */
create or replace function private.ay_mark(y public.academic_years)
returns text language sql stable security definer set search_path = '' as $$
 select md5(concat_ws('|',
  (select concat(count(*), max(updated_at)) from public.school_people where school_id = y.school_id), (select concat(count(*), max(submitted_at)) from public.school_attendance_sessions where school_id = y.school_id and attendance_date between y.starts_on and y.ends_on),
  (select concat(count(*), max(m.updated_at), sum(m.marks_obtained)) from public.school_exam_marks m join public.school_exam_schedules q on q.id = m.exam_schedule_id where m.school_id = y.school_id and q.academic_year = y.name), (select concat(count(*), max(updated_at)) from public.school_exam_schedules where school_id = y.school_id and academic_year = y.name), (select concat(count(*), max(updated_at)) from public.school_exams where school_id = y.school_id and academic_year = y.name),
  (select concat(count(*), max(created_at)) from public.school_fee_payments where school_id = y.school_id and academic_year = y.name), (select concat(count(*), max(updated_at)) from public.school_fee_structures where school_id = y.school_id and academic_year = y.name), (select concat(count(*), max(approved_at), max(revoked_at)) from public.school_fee_discounts where school_id = y.school_id),
  (select concat(count(*), max(updated_at)) from public.school_academic_timetable where school_id = y.school_id and academic_year = y.name), (select concat(count(*), max(updated_at)) from public.school_academic_subjects where school_id = y.school_id and academic_year = y.name), (select concat(count(*), max(updated_at)) from public.school_teacher_class_assignments where school_id = y.school_id),
  (select concat(count(*), max(uploaded_at)) from public.school_person_documents where school_id = y.school_id), (select concat(count(*), max(updated_at)) from public.school_transport_allotments where school_id = y.school_id))) $$;

create or replace function private.ay_backup_json(b public.academic_year_backups)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', b.id, 'year', b.academic_year, 'version', b.version, 'status', b.status, 'with_files', b.with_files, 'size', b.size_bytes, 'parts', b.part_count, 'records', (select coalesce(sum(v::bigint), 0) from jsonb_each_text(b.counts) x(k, v)), 'files', b.manifest->'files', 'sha256', b.manifest->>'package_sha256', 'checks', b.checks, 'copy', b.copy, 'created_at', b.created_at, 'created_by', (select email from auth.users where id = b.created_by), 'verified_at', b.verified_at, 'key_saved', b.key_saved_at is not null, 'error', b.error) $$;

/** none, key (password not confirmed), stale (records changed since), ready. */
create or replace function private.ay_backup_state(y public.academic_years)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.academic_year_backups; s text;
begin
 select * into b from public.academic_year_backups where school_id = y.school_id and academic_year = y.name and status = 'verified' order by version desc limit 1;
 s := case when b.id is null then 'none' when b.key_saved_at is null then 'key' when y.status <> 'archived' and b.mark <> private.ay_mark(y) then 'stale' else 'ready' end;
 return jsonb_build_object('state', s, 'last', case when b.id is not null then private.ay_backup_json(b) end, 'text', case s when 'none' then 'There is no verified backup of '||y.name when 'key' then 'Confirm that the password of the backup is stored safely' when 'stale' then 'Records changed after the last verified backup' else 'Verified backup, version '||b.version end);
end; $$;

create or replace function public.academic_year_backups(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.ay_admin(p_school_id);
 return jsonb_build_object('backups', coalesce((select jsonb_agg(private.ay_backup_json(b) order by b.created_at desc) from public.academic_year_backups b where b.school_id = p_school_id and not (b.status = 'building' and b.created_at < now() - interval '1 day')), '[]'),
  'years', coalesce((select jsonb_agg(jsonb_build_object('name', y.name, 'status', y.status, 'state', private.ay_backup_state(y)) order by y.name desc) from public.academic_years y where y.school_id = p_school_id and y.status <> 'upcoming'), '[]'),
  'categories', (select jsonb_agg(jsonb_build_object('category', category, 'sets', sets)) from (select category, jsonb_agg(jsonb_build_object('name', name, 'label', label) order by ord) sets from private.ay_datasets() group by 1) q));
end; $$;

create or replace function private.ay_year_named(p_school_id text, p_year text)
returns public.academic_years language plpgsql stable security definer set search_path = '' as $$
declare y public.academic_years;
begin
 perform private.ay_admin(p_school_id); select * into y from public.academic_years where school_id = p_school_id and name = p_year and status <> 'upcoming';
 if y.id is null then raise exception 'This academic year does not exist'; end if; return y;
end; $$;

create or replace function public.academic_year_backup_start(p_school_id text, p_year text, p_with_files boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years := private.ay_year_named(p_school_id, p_year); b public.academic_year_backups; v_counts jsonb;
begin
 perform private.ay_recent_login();
 perform pg_advisory_xact_lock(hashtextextended('academic_backup:'||p_school_id, 0));
 update public.academic_year_backups set status = 'failed', error = 'Stopped before it was finished' where school_id = p_school_id and status in ('building','uploading') and (created_by = auth.uid() or created_at < now() - interval '6 hours');
 if exists (select 1 from public.academic_year_backups where school_id = p_school_id and status in ('building','uploading')) then raise exception 'Another backup is being made right now'; end if;
 perform private.ay_log(p_school_id, 'backup_started', 'backup', p_year, jsonb_build_object('documents', p_with_files));
 select jsonb_object_agg(d.name, private.ay_dataset_count(y, d.src)) into v_counts from private.ay_datasets() d;
 insert into public.academic_year_backups(school_id, academic_year, version, with_files, counts, mark) values (p_school_id, p_year, coalesce((select max(version) from public.academic_year_backups where school_id = p_school_id and academic_year = p_year), 0) + 1, p_with_files, v_counts, private.ay_mark(y)) returning * into b;
 return jsonb_build_object('id', b.id, 'version', b.version, 'created_at', b.created_at, 'year', private.ay_year_json(y), 'counts', v_counts, 'sets', (select jsonb_agg(jsonb_build_object('name', name, 'category', category, 'label', label) order by ord) from private.ay_datasets()));
end; $$;

create or replace function public.academic_year_export_start(p_school_id text, p_year text, p_categories text[], p_format text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y public.academic_years := private.ay_year_named(p_school_id, p_year); v uuid;
begin
 perform private.ay_recent_login();
 if p_format not in ('pdf','xlsx','csv','zip') or coalesce(cardinality(p_categories), 0) = 0 or exists (select 1 from unnest(p_categories) c where c not in (select category from private.ay_datasets())) then raise exception 'Choose what to download'; end if;
 insert into public.academic_year_exports(school_id, academic_year, categories, format) values (p_school_id, p_year, p_categories, p_format) returning id into v;
 perform private.ay_log(p_school_id, 'records_downloaded', 'export', p_year, jsonb_build_object('records', p_categories, 'format', p_format));
 return jsonb_build_object('id', v, 'year', private.ay_year_json(y), 'sets', (select jsonb_agg(jsonb_build_object('name', name, 'category', category, 'label', label) order by ord) from private.ay_datasets() where category = any(p_categories) or name in ('school','students','year_students','exam_papers','teachers','fee_structures')));
end; $$;

/** One page of one kind of record, as exact text with its hash. The next page starts after "next". */
create or replace function public.academic_year_export_page(p_school_id text, p_job uuid, p_dataset text, p_after text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups; x public.academic_year_exports; y public.academic_years; d record; v_text text; v_n integer; v_last text; v_hash text; v_limit integer;
begin
 perform private.ay_admin(p_school_id);
 select * into b from public.academic_year_backups where id = p_job and school_id = p_school_id and created_by = auth.uid() and status = 'building';
 if b.id is null then select * into x from public.academic_year_exports where id = p_job and school_id = p_school_id and created_by = auth.uid() and created_at > now() - interval '2 hours'; if x.id is null then raise exception 'This download has ended. Start it again.'; end if; end if;
 select * into y from public.academic_years where school_id = p_school_id and name = coalesce(b.academic_year, x.academic_year);
 select * into d from private.ay_datasets() where name = p_dataset and (b.id is not null or category = any(x.categories) or name in ('school','students','year_students','exam_papers','teachers','fee_structures'));
 if d.name is null then raise exception 'These records are not part of this download'; end if;
 v_limit := case p_dataset when 'attendance' then 100 when 'fee_signatures' then 100 when 'exam_seating' then 20 else 2000 end;
 execute 'select coalesce(jsonb_agg(r order by k), ''[]'')::text, count(*)::integer, max(k) from (select k collate "C" k, r from ('||d.src||') z where k collate "C" > $5 order by 1 limit $6) q' into v_text, v_n, v_last using y.school_id, y.name, y.starts_on, y.ends_on, coalesce(p_after, ''), v_limit;
 if v_n < v_limit then v_last := null; end if;
 v_hash := encode(sha256(convert_to(v_text, 'UTF8')), 'hex');
 if b.id is not null then insert into public.academic_year_backup_pages(backup_id, dataset, after_key, row_count, sha256, next_key) values (b.id, p_dataset, coalesce(p_after, ''), v_n, v_hash, v_last) on conflict (backup_id, dataset, after_key) do update set row_count = excluded.row_count, sha256 = excluded.sha256, next_key = excluded.next_key; end if;
 return jsonb_build_object('text', v_text, 'rows', v_n, 'sha256', v_hash, 'next', v_last);
end; $$;

/** Admission documents and photos that belong to the package. */
create or replace function public.academic_year_backup_files(p_school_id text, p_job uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.academic_year_backups;
begin
 perform private.ay_admin(p_school_id); select * into b from public.academic_year_backups where id = p_job and school_id = p_school_id and created_by = auth.uid() and status = 'building';
 if b.id is null then raise exception 'This backup has ended. Start it again.'; end if;
 if not b.with_files then return '[]'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name, 'size', coalesce(nullif(o.metadata->>'size', '')::bigint, 0)) order by o.bucket_id, o.name) from storage.objects o where o.bucket_id in ('school-admission-documents','school-person-documents','school-person-photos') and split_part(o.name, '/', 1) = p_school_id), '[]');
end; $$;

/** The package is built. Refused when a page is missing, so an incomplete package never gets as far as the store. */
create or replace function public.academic_year_backup_begin_upload(p_school_id text, p_id uuid, p_manifest jsonb, p_size bigint, p_parts integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups; v_bad text; c jsonb;
begin
 perform private.ay_admin(p_school_id); select * into b from public.academic_year_backups where id = p_id and school_id = p_school_id and created_by = auth.uid() and status in ('building','uploading') for update;
 if b.id is null then raise exception 'This backup has ended. Start it again.'; end if;
 select string_agg(k, ', ') into v_bad from jsonb_each_text(b.counts) q(k, n) where not exists (select 1 from public.academic_year_backup_pages p where p.backup_id = b.id and p.dataset = q.k and p.next_key is null)
  or exists (select 1 from public.academic_year_backup_pages p where p.backup_id = b.id and p.dataset = q.k and p.next_key is not null and not exists (select 1 from public.academic_year_backup_pages z where z.backup_id = b.id and z.dataset = q.k and z.after_key = p.next_key));
 if v_bad is not null then raise exception 'These records were not read completely: %', v_bad; end if;
 if p_size not between 1 and 20000000000 or p_parts not between 1 and 1000 or jsonb_typeof(p_manifest) <> 'object' or length(p_manifest::text) > 2000 then raise exception 'The backup details are not valid'; end if;
 if not private.sub_can_upload(p_school_id||'/backup', jsonb_build_object('size', p_size)) then raise exception 'There is not enough storage for this backup. Add storage under Settings, Data & Storage, or leave the documents out.'; end if;
 update public.academic_year_backups set status = 'uploading', manifest = p_manifest, size_bytes = p_size, part_count = p_parts where id = b.id;
 return jsonb_build_object('folder', p_school_id||'/'||b.academic_year||'/'||b.id);
end; $$;

/** Called by the academic-archive service with the Admin's own sign-in, before it makes any link. */
create or replace function public.academic_year_backup_open(p_school_id text, p_id uuid, p_for text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups;
begin
 perform private.ay_admin(p_school_id); select * into b from public.academic_year_backups where id = p_id and school_id = p_school_id;
 if b.id is null then raise exception 'This backup does not exist'; end if;
 if p_for in ('upload','check') then if b.status <> 'uploading' or b.created_by <> auth.uid() then raise exception 'This backup has ended. Start it again.'; end if;
 elsif p_for = 'download' then
  if b.status <> 'verified' then raise exception 'Only a verified backup can be downloaded'; end if;
  perform private.ay_recent_login(); perform private.ay_log(p_school_id, 'backup_downloaded', 'backup', b.id::text, jsonb_build_object('year', b.academic_year, 'version', b.version, 'bytes', b.size_bytes));
 elsif p_for = 'copy' then if b.status <> 'verified' then raise exception 'Only a verified backup is copied'; end if;
 elsif p_for = 'discard' then if b.status <> 'failed' then raise exception 'Only a failed backup can be removed'; end if; perform private.ay_log(p_school_id, 'failed_backup_removed', 'backup', b.id::text, jsonb_build_object('year', b.academic_year, 'version', b.version));
 else raise exception 'Unknown request'; end if;
 return jsonb_build_object('folder', p_school_id||'/'||b.academic_year||'/'||b.id, 'parts', b.part_count, 'stored', b.parts, 'size', b.size_bytes, 'year', b.academic_year, 'version', b.version);
end; $$;

/** Only the service: a part is stored and the service itself has read it back and calculated this hash. */
create or replace function public.academic_archive_part_stored(p_id uuid, p_n integer, p_size bigint, p_sha256 text)
returns void language sql security definer set search_path = '' as $$
 update public.academic_year_backups set parts = (select jsonb_agg(x order by (x->>'n')::integer) from (select x from jsonb_array_elements(parts) x where (x->>'n')::integer <> p_n union all select jsonb_build_object('n', p_n, 'size', p_size, 'sha256', p_sha256)) q) where id = p_id and status = 'uploading' $$;
/** A part is in the second store and was read back there with the same hash. The copy counts when every part is. */
create or replace function public.academic_archive_copied(p_id uuid, p_n integer, p_store text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups; v jsonb;
begin
 select * into b from public.academic_year_backups where id = p_id and status = 'verified' for update;
 if b.id is null then raise exception 'Only a verified backup is copied'; end if;
 select jsonb_agg(n order by n) into v from (select p_n n union select x::integer from jsonb_array_elements_text(case when b.copy->>'store' = p_store then b.copy->'parts' else '[]' end) x) q;
 v := jsonb_build_object('store', p_store, 'parts', v, 'ok', jsonb_array_length(v) = b.part_count, 'at', now());
 update public.academic_year_backups set copy = v where id = p_id;
 if (v->>'ok')::boolean and not coalesce((b.copy->>'ok')::boolean, false) then insert into public.school_audit_logs(school_id, action, module, entity_type, entity_id, details) values (b.school_id, 'academic_year.backup_copied', 'Academic Year', 'backup', b.id::text, jsonb_build_object('year', b.academic_year, 'version', b.version, 'store', p_store)); end if;
 return v;
end; $$;
create or replace function public.academic_archive_discarded(p_id uuid)
returns void language sql security definer set search_path = '' as $$ delete from public.academic_year_backups where id = p_id and status = 'failed' $$;
revoke all on function public.academic_archive_part_stored(uuid,integer,bigint,text), public.academic_archive_copied(uuid,integer,text), public.academic_archive_discarded(uuid) from public, anon, authenticated;
grant execute on function public.academic_archive_part_stored(uuid,integer,bigint,text), public.academic_archive_copied(uuid,integer,text), public.academic_archive_discarded(uuid) to service_role;

/**
 * Decides whether a backup is verified. The browser has read the stored, encrypted package again, opened every file and calculated the hashes.
 * This compares them with what the server gave out and with the parts the service has checked. Any difference makes the backup fail.
 */
create or replace function public.academic_year_backup_verify(p_school_id text, p_id uuid, p_found jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups; v_missing integer; v_wrong integer; v_parts integer; v_rows bigint; v_exp bigint; c jsonb; v_ok boolean; f jsonb := coalesce(p_found->'files', '{}');
begin
 perform private.ay_admin(p_school_id); select * into b from public.academic_year_backups where id = p_id and school_id = p_school_id and created_by = auth.uid() and status = 'uploading' for update;
 if b.id is null then raise exception 'This backup has ended. Start it again.'; end if;
 select count(*) filter (where x.v is null), count(*) filter (where x.v->>'sha256' <> p.sha256 or (x.v->>'rows')::integer <> p.row_count), sum((x.v->>'rows')::bigint) into v_missing, v_wrong, v_rows
  from public.academic_year_backup_pages p left join lateral (select v from jsonb_array_elements(coalesce(p_found->'pages', '[]')) v where v->>'dataset' = p.dataset and v->>'after' = p.after_key limit 1) x on true where p.backup_id = b.id;
 select sum(n::bigint) into v_exp from jsonb_each_text(b.counts) q(k, n);
 -- records may be added while the backup runs, so the pages themselves decide; both numbers are kept in the report
 select count(*) into v_parts from jsonb_array_elements(coalesce(p_found->'parts', '[]')) x join lateral (select 1 from jsonb_array_elements(b.parts) s where s->>'n' = x->>'n' and s->>'sha256' = x->>'sha256' and s->>'size' = x->>'size') z on true;
 c := jsonb_build_array(
  jsonb_build_object('key', 'files', 'label', 'All expected files exist', 'ok', v_missing = 0 and coalesce((f->>'missing')::integer, 1) = 0 and coalesce((f->>'expected')::integer, 0) = coalesce((f->>'found')::integer, -1), 'detail', coalesce(f->>'found', '0')||' of '||coalesce(f->>'expected', '0')||' files found'),
  jsonb_build_object('key', 'hashes', 'label', 'No file is damaged (SHA-256)', 'ok', v_wrong = 0 and v_missing = 0 and coalesce((f->>'damaged')::integer, 1) = 0, 'detail', case when v_wrong + coalesce((f->>'damaged')::integer, 0) = 0 then 'Every hash matches' else (v_wrong + coalesce((f->>'damaged')::integer, 0))||' files do not match' end),
  jsonb_build_object('key', 'counts', 'label', 'Record counts match', 'ok', v_rows is not distinct from (select sum(row_count) from public.academic_year_backup_pages where backup_id = b.id) and v_rows >= v_exp, 'detail', coalesce(v_rows, 0)||' records in the package, '||v_exp||' in the school when it started'),
  jsonb_build_object('key', 'store', 'label', 'The stored encrypted package is complete', 'ok', v_parts = b.part_count and jsonb_array_length(b.parts) = b.part_count and (select sum((s->>'size')::bigint) from jsonb_array_elements(b.parts) s) = b.size_bytes, 'detail', v_parts||' of '||b.part_count||' parts read back and matched'),
  jsonb_build_object('key', 'school', 'label', 'The package belongs to this school and year', 'ok', p_found->>'school_id' = p_school_id and p_found->>'year' = b.academic_year, 'detail', coalesce(p_found->>'school_id', '?')||', '||coalesce(p_found->>'year', '?')));
 v_ok := not exists (select 1 from jsonb_array_elements(c) x where not (x->>'ok')::boolean);
 update public.academic_year_backups set status = case when v_ok then 'verified' else 'failed' end, checks = c, verified_at = case when v_ok then now() end, error = case when not v_ok then (select 'Checks that failed: '||string_agg(x->>'label', '; ') from jsonb_array_elements(c) x where not (x->>'ok')::boolean) end where id = b.id returning * into b;
 perform private.write_audit(p_school_id, 'academic_year.backup_checked', 'Academic Year', 'backup', b.id::text, jsonb_build_object('year', b.academic_year, 'version', b.version, 'records', v_rows, 'checks', c), case when v_ok then 'success' else 'failure' end);
 return private.ay_backup_json(b);
end; $$;

create or replace function public.academic_year_backup_failed(p_school_id text, p_id uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.ay_admin(p_school_id);
 update public.academic_year_backups set status = 'failed', error = left(p_error, 300) where id = p_id and school_id = p_school_id and created_by = auth.uid() and status in ('building','uploading');
 if found then perform private.write_audit(p_school_id, 'academic_year.backup_checked', 'Academic Year', 'backup', p_id::text, jsonb_build_object('error', left(p_error, 300)), 'failure'); end if;
end; $$;
create or replace function public.academic_year_backup_key_saved(p_school_id text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.ay_admin(p_school_id);
 update public.academic_year_backups set key_saved_at = now() where id = p_id and school_id = p_school_id and status = 'verified' and key_saved_at is null;
 if found then perform private.ay_log(p_school_id, 'backup_key_confirmed', 'backup', p_id::text, '{}'); end if;
end; $$;

-- ---------------------------------------------------------------------
-- Restoring: adds rows that are missing, never changes or removes a row that exists
-- ---------------------------------------------------------------------
/** Messages to families must not go out again for restored rows. */
do $$ declare t record; begin
 for t in select tgrelid::regclass tab, tgname, pg_get_triggerdef(oid) def from pg_trigger where not tgisinternal and tgrelid in ('public.school_people'::regclass, 'public.school_attendance_marks'::regclass, 'public.school_fee_payments'::regclass, 'public.school_exam_schedules'::regclass, 'public.school_transport_allotments'::regclass)
   and tgname in ('platform_track_student','whatsapp_student_admitted','sms_student_admitted','sms_attendance_absent','whatsapp_attendance_absent','sms_fee_payment','whatsapp_fee_payment','whatsapp_exam_published','whatsapp_transport_allotment') and pg_get_triggerdef(oid) not like '%radx.ay_restore%' loop
  if t.def like '% WHEN (%' then raise exception 'Trigger % already has a condition', t.tgname; end if;
  execute format('drop trigger %I on %s', t.tgname, t.tab);
  execute replace(t.def, ' EXECUTE FUNCTION ', ' WHEN (coalesce(current_setting(''radx.ay_restore'', true), '''') <> ''on'') EXECUTE FUNCTION ');
 end loop; end $$;

create or replace function private.ay_restore_backup(p_school_id text, p_id uuid)
returns public.academic_year_backups language plpgsql stable security definer set search_path = '' as $$
declare b public.academic_year_backups;
begin
 perform private.ay_admin(p_school_id); perform private.ay_recent_login();
 select * into b from public.academic_year_backups where id = p_id;
 if b.id is null then raise exception 'This backup is not known here. Contact RADX Support to register it.'; end if;
 if b.school_id <> p_school_id then raise exception 'This backup belongs to another school' using errcode = '42501'; end if;
 if b.status <> 'verified' then raise exception 'Only a verified backup can be restored'; end if;
 return b;
end; $$;

/** One page of the package. The text must be exactly what this server gave out. With p_check nothing is saved; the answer tells what would be added. */
create or replace function public.academic_year_restore_page(p_school_id text, p_id uuid, p_dataset text, p_after text, p_text text, p_check boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.academic_year_backups := private.ay_restore_backup(p_school_id, p_id); d record; v_rows jsonb; x jsonb; v_added integer := 0; v_kids integer := 0; v_refused integer := 0; v_why text; n integer; v_sql text; v_known uuid[];
begin
 if not exists (select 1 from public.academic_year_backup_pages where backup_id = b.id and dataset = p_dataset and after_key = coalesce(p_after, '') and sha256 = encode(sha256(convert_to(p_text, 'UTF8')), 'hex')) then raise exception 'This file was changed or is damaged. Nothing was restored from it.'; end if;
 select * into d from private.ay_datasets() where name = p_dataset;
 if d.tab is null then return jsonb_build_object('rows', 0, 'added', 0, 'refused', 0, 'kept', true); end if;
 v_rows := p_text::jsonb;
 -- an account that no longer exists is replaced by the Admin who restores
 select coalesce(array_agg(id), '{}') into v_known from auth.users where id::text in (select distinct v from jsonb_array_elements(v_rows) r, jsonb_each_text(r) e(k, v) where k like '%\_by' and v ~ '^[0-9a-f-]{36}$');
 v_sql := format('insert into public.%I select (jsonb_populate_record(null::public.%I, $1)).* on conflict do nothing', d.tab, d.tab);
 begin
  perform set_config('radx.ay_restore', 'on', true);
  for x in select (select jsonb_object_agg(k, case when k like '%\_by' and jsonb_typeof(v) = 'string' and v#>>'{}' ~ '^[0-9a-f-]{36}$' and not ((v#>>'{}')::uuid = any(v_known)) then to_jsonb(auth.uid()) else v end) from jsonb_each(r) e(k, v)) from jsonb_array_elements(v_rows) r loop
   if x->>'school_id' is distinct from p_school_id then raise exception 'A record of another school was found' using errcode = '42501'; end if;
   begin execute v_sql using x - 'marks'; get diagnostics n = row_count; v_added := v_added + n;
    if p_dataset = 'attendance' then insert into public.school_attendance_marks(id, school_id, session_id, student_person_id, attendance_status, created_at) select (m->>0)::uuid, p_school_id, (x->>'id')::uuid, m->>1, m->>2, (m->>3)::timestamptz from jsonb_array_elements(x->'marks') m on conflict do nothing; get diagnostics n = row_count; v_kids := v_kids + n; end if;
   exception when insufficient_privilege then raise; when others then v_refused := v_refused + 1; v_why := coalesce(v_why, sqlerrm); end;
  end loop;
  perform set_config('radx.ay_restore', '', true);
  if p_check then raise exception 'only a check' using errcode = 'AYCHK'; end if;
 exception when sqlstate 'AYCHK' then null; end;
 perform set_config('radx.ay_restore', '', true);
 if not p_check and v_added + v_kids > 0 then perform private.ay_log(p_school_id, 'records_restored', 'backup', b.id::text, jsonb_build_object('year', b.academic_year, 'version', b.version, 'records', d.label, 'added', v_added + v_kids, 'refused', v_refused)); end if;
 return jsonb_strip_nulls(jsonb_build_object('rows', jsonb_array_length(v_rows), 'added', v_added + v_kids, 'refused', v_refused, 'why', v_why));
end; $$;
/** Files of the package that are not in the school's storage any more. */
create or replace function public.academic_year_restore_files(p_school_id text, p_id uuid, p_files jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.academic_year_backups := private.ay_restore_backup(p_school_id, p_id);
begin
 return coalesce((select jsonb_agg(x) from jsonb_array_elements(p_files) x where x->>'bucket' in ('school-admission-documents','school-person-documents','school-person-photos') and split_part(x->>'path', '/', 1) = p_school_id and not exists (select 1 from storage.objects o where o.bucket_id = x->>'bucket' and o.name = x->>'path')), '[]');
end; $$;

/** For RADX after a loss of the whole database: makes a package known again from its own manifest, so the Admin can restore it. Service role only. */
create or replace function public.academic_archive_register(p_school_id text, p_manifest jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := (p_manifest->>'backup_id')::uuid;
begin
 if p_manifest->>'school_id' <> p_school_id then raise exception 'The package belongs to another school'; end if;
 insert into public.academic_years(school_id, name, starts_on, ends_on, status) values (p_school_id, p_manifest->>'academic_year', (p_manifest->>'starts_on')::date, (p_manifest->>'ends_on')::date, case when exists (select 1 from public.academic_years where school_id = p_school_id and status in ('active','closing')) then 'archived' else 'active' end) on conflict (school_id, name) do nothing;
 insert into public.academic_year_backups(id, school_id, academic_year, version, status, counts, mark, manifest, created_by, created_at, verified_at, key_saved_at) select v, p_school_id, p_manifest->>'academic_year', (p_manifest->>'archive_version')::integer, 'verified', p_manifest->'record_counts', 'registered', jsonb_build_object('registered', true), t.admin_user_id, (p_manifest->>'created_at')::timestamptz, now(), now() from public.school_tenants t where t.school_id = p_school_id;
 insert into public.academic_year_backup_pages(backup_id, dataset, after_key, row_count, sha256) select v, x->>'dataset', x->>'after', (x->>'rows')::integer, x->>'sha256' from jsonb_array_elements(p_manifest->'files') x where x ? 'dataset';
 return v;
end; $$;
revoke all on function public.academic_archive_register(text,jsonb) from public, anon, authenticated; grant execute on function public.academic_archive_register(text,jsonb) to service_role;

-- ---------------------------------------------------------------------
-- History of the module, and who may call what
-- ---------------------------------------------------------------------
create or replace function public.academic_year_audit(p_school_id text, p_filter jsonb default '{}', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := lower(btrim(coalesce(p_filter->>'search', '')));
begin
 perform private.ay_admin(p_school_id);
 return (with f as materialized (select * from public.school_audit_logs where school_id = p_school_id and module = 'Academic Year' and (coalesce(p_filter->>'action', '') = '' or action = p_filter->>'action') and (coalesce(p_filter->>'from', '') = '' or (created_at at time zone 'Asia/Kolkata')::date >= (p_filter->>'from')::date) and (coalesce(p_filter->>'to', '') = '' or (created_at at time zone 'Asia/Kolkata')::date <= (p_filter->>'to')::date)
   and (v_q = '' or lower(concat_ws(' ', action, actor_email, entity_id, details::text)) like '%'||v_q||'%'))
  select jsonb_build_object('total', (select count(*) from f), 'actions', coalesce((select jsonb_agg(distinct action) from public.school_audit_logs where school_id = p_school_id and module = 'Academic Year'), '[]'), 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', created_at, 'by', actor_email, 'action', action, 'on', entity_id, 'details', details, 'result', result) order by id desc) from (select * from f order by id desc limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0)) q), '[]')));
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure x, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname like 'ay\_%') or (n.nspname = 'public' and (p.proname like 'academic\_year\_%' or p.proname like 'transport\_api\_portal\_group%')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.x);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.x, case when f.proname like 'transport%' then 'service_role' else 'authenticated' end); end if;
 end loop; end $$;
