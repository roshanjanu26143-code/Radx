-- What the web app itself reads, for browser tests only. NOT a migration.
create table if not exists public.school_workspace_state(school_id text primary key, standards jsonb default '[]', routes jsonb default '[]', buses jsonb default '[]', people_id_settings jsonb, session_settings jsonb, updated_at timestamptz default now());
create table if not exists public.school_design_versions(id uuid primary key default gen_random_uuid(), school_id text, name text, design jsonb, created_at timestamptz default now());
create table if not exists public.school_exam_rooms(id uuid primary key default gen_random_uuid(), school_id text, room_name text, capacity int, is_active boolean default true);
grant all on public.school_workspace_state, public.school_design_versions, public.school_exam_rooms, public.school_design_projects to authenticated;
insert into public.school_workspace_state(school_id, standards) values ('SA','[{"name":"Standard 10","sections":["A","B"]}]'),('SB','[]') on conflict do nothing;
insert into public.school_design_projects(school_id, design, revision) values ('SA', '{"schemaVersion":1,"name":"Greenfield","campus":{"width":90,"depth":60,"id":"campus","name":"Campus","groundColor":"#dfe7d8"},
 "buildings":[{"id":"b1","name":"Block A","code":"BLK-A","wing":"North Side","wallThickness":0.23,"color":"#E9DFCB","x":0,"z":0,"width":40,"depth":18,"rotation":0,"floors":[{"id":"f0","level":0,"name":"Ground Floor","height":3.4},{"id":"f1","level":1,"name":"First Floor","height":3.4},{"id":"f2","level":2,"name":"Second Floor","height":3.4}]}],
 "rooms":[{"id":"r1","buildingId":"b1","floorId":"f0","number":"1","name":"Office","type":"office","x":-14,"z":-5,"width":10,"depth":7,"rotation":0},
  {"id":"r2","buildingId":"b1","floorId":"f2","number":"201","name":"Class 10A","type":"classroom","x":-14,"z":-5,"width":10,"depth":7,"rotation":0},
  {"id":"r3","buildingId":"b1","floorId":"f2","number":"202","name":"Class 10B","type":"classroom","x":-3,"z":-5,"width":10,"depth":7,"rotation":0},
  {"id":"r4","buildingId":"b1","floorId":"f2","number":"203","name":"Science Lab","type":"laboratory","x":12,"z":-5,"width":14,"depth":7,"rotation":0}],"objects":[]}', 1)
 on conflict (school_id) do update set design = excluded.design;
-- staff may read their own role and school, as in the real project
grant select on public.school_user_roles, public.school_people to authenticated;
drop policy if exists test_own_role on public.school_user_roles; create policy test_own_role on public.school_user_roles for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists test_member on public.school_tenants; create policy test_member on public.school_tenants for select to authenticated using (exists (select 1 from public.school_user_roles r where r.school_id = school_tenants.school_id and r.user_id = (select auth.uid())));
-- the test may run at night
insert into public.safety_rules(school_id, category_key, is_enabled, priority, min_confidence, persist_seconds, cooldown_seconds) select 'SA', category_key, false, default_priority, default_confidence, default_persist_seconds, default_cooldown_seconds from public.safety_categories where category_key = 'after_hours_movement';
-- the Teacher Portal: classroom QR, one allotment and a password (teacher-pass)
create table if not exists public.school_classroom_qr(school_id text, standard_name text, qr_token text primary key, is_active boolean default true);
create table if not exists public.school_teacher_class_assignments(school_id text, teacher_person_id text, standard_name text, section_name text, subject_name text, is_active boolean default true);
create table if not exists public.school_teacher_attendance_credentials(school_id text, teacher_person_id text, password_salt text, password_hash text, failed_attempts int default 0, locked_until timestamptz, updated_at timestamptz, primary key (school_id, teacher_person_id));
create table if not exists public.school_attendance_sessions(id uuid primary key default gen_random_uuid(), school_id text, standard_name text, section_name text, session_code text, attendance_date date, submitted_at timestamptz default now());
create or replace function public.school_attendance_sessions_for(p_school_id text, p_standard_name text) returns text[] language sql stable as $$ select array['MORNING','AFTERNOON'] $$;
grant all on public.school_classroom_qr, public.school_teacher_class_assignments, public.school_teacher_attendance_credentials, public.school_attendance_sessions, public.school_tenants, public.school_people, public.school_user_roles, public.school_workspace_state to service_role;
insert into public.school_classroom_qr values ('SA','Standard 10','test-classroom-qr',true) on conflict do nothing;
insert into public.school_teacher_class_assignments select 'SA','T1','Standard 10','A','Science' where not exists (select 1 from public.school_teacher_class_assignments);
insert into public.school_teacher_attendance_credentials(school_id,teacher_person_id,password_salt,password_hash) values ('SA','T1','MDEyMzQ1Njc4OWFiY2RlZg==','Xpk9c2jlo5WR7JJ1l9X2pMa6nrSjmDbEf2zajNpwvbo=') on conflict do nothing;
