-- Hostel Management, part 1: tables, rights, settings, rooms, allocation and attendance.
-- Students, employees, logins and money stay in their existing tables; everything here only refers to them.
-- No table below is readable by a browser role. The portal goes through the hostel_* functions, which check the page, the hostel role,
-- the building and the school's plan on every call.
begin;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.hostel_settings (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 30000),
 updated_by uuid references auth.users(id) on delete set null, updated_at timestamptz not null default now()
);
create table if not exists public.hostel_buildings (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 name text not null check (length(btrim(name)) between 2 and 80), code text not null check (code ~ '^[A-Z0-9-]{1,12}$'),
 hostel_type text not null check (hostel_type in ('boys','girls')), address text not null default '' check (length(address) <= 300),
 floors smallint not null check (floors between 1 and 50), warden_person_id text,
 status text not null default 'active' check (status in ('active','maintenance')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (school_id, id),
 foreign key (school_id, warden_person_id) references public.school_people(school_id, person_id) on update cascade on delete set null (warden_person_id)
);
create unique index if not exists hostel_buildings_code on public.hostel_buildings(school_id, code);
create unique index if not exists hostel_buildings_name on public.hostel_buildings(school_id, lower(btrim(name)));

create table if not exists public.hostel_rooms (
 id uuid primary key default gen_random_uuid(), school_id text not null, building_id uuid not null,
 room_number text not null check (length(btrim(room_number)) between 1 and 20), floor smallint not null check (floor between 0 and 49),
 room_type text not null check (length(room_type) between 1 and 40), beds smallint not null check (beds between 1 and 100),
 facilities text[] not null default '{}', status text not null default 'active' check (status in ('active','maintenance')), note text not null default '' check (length(note) <= 300),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (school_id, id),
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete restrict
);
create unique index if not exists hostel_rooms_number on public.hostel_rooms(building_id, lower(btrim(room_number)));
create index if not exists hostel_rooms_school on public.hostel_rooms(school_id, building_id, floor);

-- One row for each stay in one bed. A move closes the row and opens the next, so the rows are the history.
create table if not exists public.hostel_allocations (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null,
 building_id uuid not null, room_id uuid not null, bed_number smallint not null check (bed_number between 1 and 100), academic_year text not null default '',
 joined_on date not null, left_on date, status text not null default 'active' check (status in ('active','transferred','left')),
 note text not null default '', end_reason text not null default '', previous_id uuid references public.hostel_allocations(id) on delete set null,
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 ended_by uuid references auth.users(id) on delete set null, ended_at timestamptz,
 check ((status = 'active') = (left_on is null)), check (left_on is null or left_on >= joined_on),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete restrict,
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete restrict,
 foreign key (school_id, room_id) references public.hostel_rooms(school_id, id) on update cascade on delete restrict
);
-- The database itself keeps one student in one bed and one bed for one student, whatever a screen sends.
create unique index if not exists hostel_allocations_one_bed_each on public.hostel_allocations(school_id, student_person_id) where status = 'active';
create unique index if not exists hostel_allocations_one_student_each on public.hostel_allocations(room_id, bed_number) where status = 'active';
create index if not exists hostel_allocations_building on public.hostel_allocations(school_id, building_id, joined_on);
create index if not exists hostel_allocations_student on public.hostel_allocations(school_id, student_person_id, joined_on desc);

create table if not exists public.hostel_staff (
 school_id text not null, person_id text not null, role text not null check (role in ('Chief Warden','Warden','Assistant Warden','Hostel Supervisor','Mess Manager','Cook','Cleaning Staff','Security Staff','Maintenance Staff')),
 all_buildings boolean not null default false, building_ids uuid[] not null default '{}', responsibilities text not null default '' check (length(responsibilities) <= 500),
 permissions text[] not null default '{}', active boolean not null default true, updated_at timestamptz not null default now(),
 user_id uuid references auth.users(id) on delete set null, -- the login this employee uses; chosen by the Admin
 primary key (school_id, person_id), unique (school_id, user_id),
 foreign key (school_id, person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create table if not exists public.hostel_attendance (
 id bigint generated always as identity primary key, school_id text not null, student_person_id text not null, building_id uuid not null, room_id uuid not null,
 on_date date not null, session text not null, status text not null check (status in ('present','absent','leave','permission')), note text not null default '' check (length(note) <= 200),
 marked_by uuid references auth.users(id) on delete set null, marked_at timestamptz not null default now(),
 unique (school_id, student_person_id, on_date, session),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade,
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete cascade,
 foreign key (school_id, room_id) references public.hostel_rooms(school_id, id) on update cascade on delete cascade
);
create index if not exists hostel_attendance_day on public.hostel_attendance(school_id, on_date, session, building_id);

create table if not exists public.hostel_leaves (
 id uuid primary key default gen_random_uuid(), school_id text not null, leave_no text not null, student_person_id text not null, building_id uuid not null,
 leave_type text not null, from_date date not null, to_date date not null, reason text not null check (length(btrim(reason)) between 3 and 500),
 contact_name text not null default '', contact_phone text not null, destination text not null check (length(btrim(destination)) between 2 and 200), expected_return timestamptz not null,
 requested_by text not null check (requested_by in ('Student','Parent','Staff')),
 status text not null default 'pending' check (status in ('pending','reviewed','approved','rejected','cancelled')),
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 reviewed_by uuid references auth.users(id) on delete set null, reviewed_at timestamptz, review_note text not null default '',
 decided_by uuid references auth.users(id) on delete set null, decided_at timestamptz, decision_note text not null default '',
 departed_at timestamptz, returned_at timestamptz,
 unique (school_id, leave_no), check (to_date >= from_date), check (returned_at is null or returned_at >= departed_at), check (departed_at is null or status = 'approved'),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade,
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete cascade
);
create index if not exists hostel_leaves_student on public.hostel_leaves(school_id, student_person_id, from_date desc);
create index if not exists hostel_leaves_open on public.hostel_leaves(school_id, status, created_at desc);

create table if not exists public.hostel_visitors (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null, building_id uuid not null,
 visitor_name text not null check (length(btrim(visitor_name)) between 2 and 100), mobile text not null, relationship text not null check (length(btrim(relationship)) between 2 and 40), purpose text not null check (length(btrim(purpose)) between 2 and 200),
 id_type text not null default '', id_verified boolean not null default false, photo_path text,
 status text not null default 'pending' check (status in ('pending','approved','rejected','inside','left')),
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 decided_by uuid references auth.users(id) on delete set null, decided_at timestamptz, decision_note text not null default '', entry_at timestamptz, exit_at timestamptz,
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade,
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete cascade
);
create index if not exists hostel_visitors_day on public.hostel_visitors(school_id, created_at desc);

create table if not exists public.hostel_complaints (
 id uuid primary key default gen_random_uuid(), school_id text not null, complaint_no text not null, building_id uuid not null, room_id uuid, student_person_id text,
 category text not null check (category in ('Electrical','Plumbing','Cleaning','Food','Room facilities','Water supply','Internet','Other')),
 description text not null check (length(btrim(description)) between 5 and 1000), photo_path text, priority text not null check (priority in ('low','medium','high','urgent')),
 raised_by text not null default 'Staff' check (raised_by in ('Student','Staff')), assigned_person_id text,
 status text not null default 'pending' check (status in ('pending','assigned','in_progress','resolved','rejected')),
 due_at timestamptz not null, resolution text not null default '', log jsonb not null default '[]',
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), resolved_at timestamptz,
 unique (school_id, complaint_no),
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete cascade,
 foreign key (school_id, room_id) references public.hostel_rooms(school_id, id) on update cascade on delete set null (room_id),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete set null (student_person_id),
 foreign key (school_id, assigned_person_id) references public.school_people(school_id, person_id) on update cascade on delete set null (assigned_person_id)
);
create index if not exists hostel_complaints_open on public.hostel_complaints(school_id, status, created_at desc);

create table if not exists public.hostel_menus (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade, on_date date not null, meal text not null,
 items text not null check (length(btrim(items)) between 1 and 400), special text not null default '' check (length(special) <= 200), published boolean not null default false,
 updated_by uuid references auth.users(id) on delete set null, updated_at timestamptz not null default now(), primary key (school_id, on_date, meal)
);
create table if not exists public.hostel_food_preferences (
 school_id text not null, student_person_id text not null, diet text not null check (diet in ('Vegetarian','Non-vegetarian','Eggetarian','Jain','Vegan')), allergies text not null default '' check (length(allergies) <= 200), note text not null default '' check (length(note) <= 200),
 updated_at timestamptz not null default now(), primary key (school_id, student_person_id),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create table if not exists public.hostel_meal_marks (
 school_id text not null, on_date date not null, meal text not null, student_person_id text not null, taken boolean not null, marked_by uuid references auth.users(id) on delete set null, marked_at timestamptz not null default now(),
 primary key (school_id, on_date, meal, student_person_id),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create table if not exists public.hostel_mess_expenses (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade, building_id uuid,
 on_date date not null, category text not null check (category in ('Groceries','Vegetables and fruit','Milk and dairy','Meat and eggs','Gas and fuel','Wages','Equipment','Other')),
 description text not null check (length(btrim(description)) between 2 and 200), amount numeric(12,2) not null check (amount > 0 and amount <> 'NaN'), vendor text not null default '', bill_no text not null default '',
 cancelled_at timestamptz, cancel_reason text not null default '', created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete set null (building_id)
);
create index if not exists hostel_mess_expenses_day on public.hostel_mess_expenses(school_id, on_date desc);
create table if not exists public.hostel_food_feedback (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text, on_date date not null, meal text not null, rating smallint not null check (rating between 1 and 5), comment text not null default '' check (length(comment) <= 500),
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 foreign key (school_id) references public.school_tenants(school_id) on update cascade on delete cascade,
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete set null (student_person_id)
);
create index if not exists hostel_food_feedback_day on public.hostel_food_feedback(school_id, on_date desc);
create table if not exists private.hostel_counters (school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade, kind text not null, last_number integer not null, primary key (school_id, kind));

do $$ declare t text; begin
 foreach t in array array['hostel_settings','hostel_buildings','hostel_rooms','hostel_allocations','hostel_staff','hostel_attendance','hostel_leaves','hostel_visitors','hostel_complaints','hostel_menus','hostel_food_preferences','hostel_meal_marks','hostel_mess_expenses','hostel_food_feedback'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from anon, authenticated', t);
  execute format('grant all on public.%I to service_role', t);
 end loop;
end $$;
revoke all on private.hostel_counters from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Plan feature. New, so it can be added to the versions already published: nothing a school had changes.
-- ---------------------------------------------------------------------
insert into public.subscription_modules(module_key, name, sort_order) values ('hostel','Hostel Management',17) on conflict (module_key) do nothing;
do $$ begin
 if exists (select 1 from public.subscription_feature_catalog where feature_key = 'hostel.management') then return; end if;
 insert into public.subscription_feature_catalog(feature_key, module_key, name, description, enforcement, sort_order)
 values ('hostel.management','hostel','Hostel Management','Buildings, rooms, allocation, attendance, visitors, mess, complaints, leave and hostel fees','server',210);
 alter table public.subscription_plan_features disable trigger sub_guard_version_child;
 insert into public.subscription_plan_features(version_id, feature_key, is_enabled)
 select v.id, 'hostel.management', p.code in ('BASIC','PRO','PREMIUM','CUSTOM') from public.subscription_plan_versions v join public.subscription_plans p on p.id = v.plan_id on conflict do nothing;
 alter table public.subscription_plan_features enable trigger sub_guard_version_child;
end $$;

-- ---------------------------------------------------------------------
-- Logins. Create Staff already links the new login to its Staff record, but this check only knew teachers and refused it.
-- The page list grows with the 13 hostel pages.
-- ---------------------------------------------------------------------
create or replace function public.validate_school_role_person_link() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.person_id is not null and (new.role not in ('Teacher','Staff') or not exists (select 1 from public.school_people p where p.school_id = new.school_id and p.person_id = new.person_id and p.record_type = new.role)) then
  raise exception 'A Teacher or Staff login must be linked to a profile of the same kind in this school'; end if;
 return new;
end; $$;
select private.swap_in_function('private.validate_school_role_pages()', 'coalesce(array_length(new.allowed_pages,1),0)>60', 'coalesce(array_length(new.allowed_pages,1),0)>100');

-- ---------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------
create or replace function private.hostel_pages() returns text[] language sql immutable set search_path = '' as $$
 select array['Hostel Overview','Hostel Buildings','Rooms & Beds','Hostel Allocation','Hostel Attendance','Hostel Visitors','Food & Mess','Hostel Complaints','Hostel Fees','Hostel Leave','Hostel Staff','Hostel Reports','Hostel Settings'] $$;
/** Each action and the page it belongs to. */
create or replace function private.hostel_rights() returns table(right_key text, page text) language sql immutable set search_path = '' as $$
 values ('buildings','Hostel Buildings'),('buildings','Rooms & Beds'),('allocate','Hostel Allocation'),('attendance','Hostel Attendance'),('visitor_register','Hostel Visitors'),('visitor_approve','Hostel Visitors'),
  ('mess','Food & Mess'),('complaints','Hostel Complaints'),('fees','Hostel Fees'),('leave_review','Hostel Leave'),('leave_approve','Hostel Leave'),('movement','Hostel Leave'),('settings','Hostel Settings') $$;
/** The hostel staff record of the signed-in user. The Admin links the login to the employee. */
create or replace function private.hostel_me(p_school_id text) returns public.hostel_staff language sql stable security definer set search_path = '' as $$
 select s.* from public.school_user_roles r join public.hostel_staff s on s.school_id = r.school_id and s.user_id = r.user_id
 where r.school_id = p_school_id and r.user_id = (select auth.uid()) and r.status = 'active' $$;
/** Admin: everything. Others: the page must be open to them and the hostel role must hold the right. */
create or replace function private.hostel_can(p_school_id text, p_right text) returns boolean language sql stable security definer set search_path = '' as $$
 select private.is_school_admin(p_school_id) or coalesce((select m.active and p_right = any(m.permissions) from private.hostel_me(p_school_id) m), false)
  and private.has_page(p_school_id, array(select page from private.hostel_rights() where right_key = p_right)) $$;
/** The buildings a user works with; null means all. Someone with a page but no hostel role (a Principal) sees every building and changes nothing. */
create or replace function private.hostel_scope(p_school_id text) returns uuid[] language sql stable security definer set search_path = '' as $$
 select case when private.is_school_admin(p_school_id) then null
  else (select case when m.person_id is null then null when not m.active then '{}'::uuid[] when m.all_buildings then null else m.building_ids end from (select 1) one left join private.hostel_me(p_school_id) m on true) end $$;
create or replace function private.hostel_sees(p_scope uuid[], p_building uuid) returns boolean language sql immutable set search_path = '' as $$ select p_scope is null or p_building = any(p_scope) $$;

/** For reading: signed in, one of the pages, and the module in the plan. An ended subscription can still read. */
create or replace function private.hostel_open(p_school_id text, p_pages text[]) returns void language plpgsql security definer set search_path = '' as $$
declare e jsonb;
begin
 if (select auth.uid()) is null or not private.has_page(p_school_id, p_pages) then raise exception 'You cannot open this hostel page' using errcode = '42501'; end if;
 e := private.sub_entitlements_tx(p_school_id);
 if private.sub_feature_block(e, 'hostel.management') = 'not_in_plan' then perform private.sub_require_feature(p_school_id, 'hostel.management', e); end if;
end; $$;
/** For changing: the right, the building and the plan. */
create or replace function private.hostel_act(p_school_id text, p_rights text[], p_building uuid default null) returns void language plpgsql security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not exists (select 1 from unnest(p_rights) r where private.hostel_can(p_school_id, r)) then raise exception 'Your hostel role does not allow this' using errcode = '42501'; end if;
 if p_building is not null and not private.hostel_sees(private.hostel_scope(p_school_id), p_building) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if;
 perform private.sub_require_feature(p_school_id, 'hostel.management');
end; $$;
create or replace function private.hostel_lock(p_school_id text) returns void language sql set search_path = '' as $$ select pg_advisory_xact_lock(hashtextextended('acadamix_hostel:'||p_school_id, 0)) $$;
create or replace function private.hostel_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function private.hostel_day(p timestamptz) returns date language sql immutable set search_path = '' as $$ select (p at time zone 'Asia/Kolkata')::date $$;
/** Audit log and activity timeline are the same rows. */
create or replace function private.hostel_log(p_school_id text, p_action text, p_entity text, p_id text, p_building uuid, p_text text, p_more jsonb default '{}') returns void language sql security definer set search_path = '' as $$
 select private.write_audit(p_school_id, 'hostel.'||p_action, 'Hostel', p_entity, p_id, jsonb_build_object('text', p_text, 'building_id', p_building) || p_more) $$;
create or replace function private.hostel_number(p_school_id text, p_kind text) returns text language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 insert into private.hostel_counters values (p_school_id, p_kind, 1) on conflict (school_id, kind) do update set last_number = private.hostel_counters.last_number + 1 returning last_number into n;
 return p_kind||'-'||lpad(n::text, 5, '0');
end; $$;
create or replace function private.hostel_text(p jsonb, p_key text, p_max integer default 200) returns text language sql immutable set search_path = '' as $$ select left(btrim(coalesce(p->>p_key, '')), p_max) $$;

-- ---------------------------------------------------------------------
-- Settings: the school's own values over these
-- ---------------------------------------------------------------------
create or replace function private.hostel_defaults() returns jsonb language sql immutable set search_path = '' as $$ select '{
 "room_types":[{"name":"Single","beds":1},{"name":"Double","beds":2},{"name":"Triple","beds":3},{"name":"Dormitory","beds":20}],
 "facilities":["Attached bathroom","Fan","Air conditioner","Study table","Cupboard","Balcony","Hot water"],
 "sessions":[{"key":"morning","name":"Morning","time":"06:30"},{"key":"evening","name":"Evening","time":"18:00"},{"key":"night","name":"Night","time":"21:00"}],
 "attendance":{"back_days":3,"absent_days":3},
 "leave":{"review_required":true,"max_days":30,"types":["Home visit","Medical","Festival","Family function","Emergency","Other"]},
 "visitors":{"approval_required":true,"id_required":true,"from":"09:00","to":"18:00"},
 "meals":[{"key":"breakfast","name":"Breakfast","time":"07:30"},{"key":"lunch","name":"Lunch","time":"12:30"},{"key":"snacks","name":"Evening snacks","time":"16:30"},{"key":"dinner","name":"Dinner","time":"19:30"}],
 "complaint_hours":{"urgent":4,"high":24,"medium":72,"low":168},
 "alerts":{"capacity":true,"attendance":true,"leave":true,"fees":true,"maintenance":true,"visitors":true,"occupancy":true},
 "role_permissions":{"Chief Warden":["buildings","allocate","attendance","visitor_register","visitor_approve","mess","complaints","leave_review","leave_approve","movement"],
  "Warden":["allocate","attendance","visitor_register","visitor_approve","complaints","leave_review","movement"],"Assistant Warden":["attendance","visitor_register","leave_review","movement"],"Hostel Supervisor":["attendance","complaints","movement"],
  "Mess Manager":["mess"],"Cook":[],"Cleaning Staff":[],"Security Staff":["visitor_register","movement"],"Maintenance Staff":[]}}'::jsonb $$;
create or replace function private.hostel_config(p_school_id text) returns jsonb language sql stable security definer set search_path = '' as $$
 select private.hostel_defaults() || coalesce((select settings from public.hostel_settings where school_id = p_school_id), '{}') $$;

create or replace function public.hostel_save_settings(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare k text; x jsonb; n integer; v_time constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$'; d jsonb := private.hostel_defaults(); c jsonb := private.hostel_config(p_school_id);
begin
 perform private.hostel_act(p_school_id, array['settings']);
 if jsonb_typeof(p) is distinct from 'object' or p = '{}' then raise exception 'Nothing to save'; end if;
 for k in select jsonb_object_keys(p) loop
  if not d ? k or jsonb_typeof(p->k) <> jsonb_typeof(d->k) then raise exception 'Unknown setting: %', left(k, 40); end if;
 end loop;
 if p ? 'role_permissions' and not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change what a hostel role may do' using errcode = '42501'; end if;
 if p ? 'room_types' then
  if jsonb_array_length(p->'room_types') not between 1 and 20 then raise exception 'Keep between 1 and 20 room categories'; end if;
  if exists (select 1 from jsonb_array_elements(p->'room_types') r where coalesce(length(btrim(r->>'name')), 0) not between 1 and 40 or coalesce(r->>'beds','') !~ '^[0-9]{1,3}$' or (r->>'beds')::int not between 1 and 100)
   or (select count(distinct lower(btrim(r->>'name'))) from jsonb_array_elements(p->'room_types') r) <> jsonb_array_length(p->'room_types') then raise exception 'Every room category needs its own name and 1 to 100 beds'; end if;
  select string_agg(distinct r.room_type, ', ') into k from public.hostel_rooms r where r.school_id = p_school_id and not exists (select 1 from jsonb_array_elements(p->'room_types') t where t->>'name' = r.room_type);
  if k is not null then raise exception 'Rooms still use this category: %', k; end if;
 end if;
 foreach k in array array['sessions','meals'] loop
  if p ? k then
   if jsonb_array_length(p->k) not between 1 and 8 then raise exception 'Keep between 1 and 8 entries'; end if;
   if exists (select 1 from jsonb_array_elements(p->k) r where coalesce(r->>'key','') !~ '^[a-z0-9_]{1,30}$' or coalesce(length(btrim(r->>'name')), 0) not between 1 and 40 or coalesce(r->>'time','') !~ v_time)
    or (select count(distinct r->>'key') from jsonb_array_elements(p->k) r) <> jsonb_array_length(p->k) then raise exception 'Every entry needs a name and a time'; end if;
  end if;
 end loop;
 if p ? 'visitors' then
  x := p->'visitors';
  if jsonb_typeof(x->'approval_required') is distinct from 'boolean' or jsonb_typeof(x->'id_required') is distinct from 'boolean' or coalesce(x->>'from','') !~ v_time or coalesce(x->>'to','') !~ v_time or x->>'from' >= x->>'to' then raise exception 'Visiting hours need a start before their end'; end if;
 end if;
 if p ? 'leave' then
  x := p->'leave';
  if jsonb_typeof(x->'review_required') is distinct from 'boolean' or coalesce(x->>'max_days','') !~ '^[0-9]{1,3}$' or (x->>'max_days')::int not between 1 and 180 or jsonb_typeof(x->'types') is distinct from 'array' or jsonb_array_length(x->'types') not between 1 and 20
   or exists (select 1 from jsonb_array_elements_text(x->'types') t where length(btrim(t)) not between 1 and 40) then raise exception 'Leave rules need 1 to 180 days and at least one type'; end if;
 end if;
 if p ? 'attendance' then
  x := p->'attendance';
  if coalesce(x->>'back_days','') !~ '^[0-9]{1,2}$' or (x->>'back_days')::int not between 0 and 60 or coalesce(x->>'absent_days','') !~ '^[0-9]{1,2}$' or (x->>'absent_days')::int not between 1 and 30 then raise exception 'Attendance rules are outside their range'; end if;
 end if;
 if p ? 'complaint_hours' then
  foreach k in array array['urgent','high','medium','low'] loop n := case when coalesce(p->'complaint_hours'->>k,'') ~ '^[0-9]{1,4}$' then (p->'complaint_hours'->>k)::int end; if n is null or n not between 1 and 2000 then raise exception 'Enter the hours for every priority'; end if; end loop;
 end if;
 if p ? 'alerts' and exists (select 1 from jsonb_each(p->'alerts') a where jsonb_typeof(a.value) <> 'boolean' or not d->'alerts' ? a.key) then raise exception 'Unknown alert'; end if;
 if p ? 'facilities' and (jsonb_array_length(p->'facilities') > 40 or exists (select 1 from jsonb_array_elements_text(p->'facilities') t where length(btrim(t)) not between 1 and 40)) then raise exception 'Up to 40 facilities with short names'; end if;
 if p ? 'role_permissions' and exists (select 1 from jsonb_each(p->'role_permissions') r cross join lateral jsonb_array_elements_text(r.value) v where not d->'role_permissions' ? r.key or v not in (select right_key from private.hostel_rights())) then raise exception 'Unknown permission'; end if;
 insert into public.hostel_settings(school_id, settings, updated_by) values (p_school_id, p, (select auth.uid()))
 on conflict (school_id) do update set settings = public.hostel_settings.settings || excluded.settings, updated_by = excluded.updated_by, updated_at = now();
 select string_agg(q, ', ') into k from jsonb_object_keys(p) q where c->q is distinct from p->q;
 if k is not null then perform private.hostel_log(p_school_id, 'settings_changed', 'hostel_settings', p_school_id, null, 'Hostel settings changed: '||replace(k, '_', ' ')); end if;
end; $$;

-- ---------------------------------------------------------------------
-- What every hostel page starts with
-- ---------------------------------------------------------------------
create or replace function private.hostel_contacts(d jsonb) returns jsonb language sql immutable set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('relation', c.relation, 'name', c.name, 'phone', c.phone) order by (c.relation = d->>'primary_contact') desc nulls last), '[]') from private.tp_contacts(d) c $$;
create or replace function private.hostel_student_json(s public.school_people, p_contacts boolean) returns jsonb language sql stable set search_path = '' as $$
 select jsonb_build_object('id', s.person_id, 'name', s.full_name, 'admission_no', coalesce(nullif(s.details->>'admission_number', ''), s.person_id), 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section', ''),
  'gender', coalesce(s.details->>'gender', ''), 'photo', s.photo_path) || case when p_contacts then jsonb_build_object('contacts', private.hostel_contacts(s.details)) else '{}' end $$;
/** Away with permission on a day. "Out" is a student who has really left and is not back. */
create or replace function private.hostel_leave_on(p_school_id text, p_student text, p_date date, out leave_id uuid, out is_out boolean, out since date) language sql stable security definer set search_path = '' as $$
 select l.id, l.departed_at is not null, coalesce(private.hostel_day(l.departed_at), l.from_date) from public.hostel_leaves l where l.school_id = p_school_id and l.student_person_id = p_student and l.status = 'approved'
  and p_date >= coalesce(private.hostel_day(l.departed_at), l.from_date)
  and case when l.returned_at is not null then p_date < private.hostel_day(l.returned_at) when l.departed_at is not null then true else p_date <= l.to_date end
 order by (l.departed_at is not null) desc, l.from_date desc limit 1 $$;

create or replace function public.hostel_context(p_school_id text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[]; m public.hostel_staff; v_admin boolean := private.is_school_admin(p_school_id); v_contacts boolean;
begin
 perform private.hostel_open(p_school_id, private.hostel_pages());
 v := private.hostel_scope(p_school_id); m := private.hostel_me(p_school_id);
 v_contacts := private.has_page(p_school_id, array['Hostel Allocation','Hostel Leave','Hostel Visitors','Hostel Attendance']);
 return jsonb_build_object('today', private.hostel_today(), 'settings', private.hostel_config(p_school_id),
  'me', jsonb_build_object('admin', v_admin, 'person_id', m.person_id, 'role', m.role, 'rights', (select coalesce(jsonb_agg(distinct right_key), '[]') from private.hostel_rights() where private.hostel_can(p_school_id, right_key))),
  'buildings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code, 'type', b.hostel_type, 'address', b.address, 'floors', b.floors, 'status', b.status, 'warden_id', b.warden_person_id,
     'warden', (select p.full_name from public.school_people p where p.school_id = b.school_id and p.person_id = b.warden_person_id)) order by b.name) from public.hostel_buildings b where b.school_id = p_school_id and private.hostel_sees(v, b.id)), '[]'),
  'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'building_id', r.building_id, 'number', r.room_number, 'floor', r.floor, 'type', r.room_type, 'beds', r.beds, 'facilities', r.facilities, 'status', r.status, 'note', r.note) order by r.floor, length(r.room_number), r.room_number)
     from public.hostel_rooms r where r.school_id = p_school_id and private.hostel_sees(v, r.building_id)), '[]'),
  'residents', coalesce((select jsonb_agg(private.hostel_student_json(s, v_contacts) || jsonb_build_object('allocation_id', a.id, 'building_id', a.building_id, 'room_id', a.room_id, 'bed', a.bed_number, 'joined_on', a.joined_on, 'year', a.academic_year, 'left_school', not private.sub_person_counts(s.details),
      'out', exists (select 1 from public.hostel_leaves l where l.school_id = a.school_id and l.student_person_id = a.student_person_id and l.departed_at is not null and l.returned_at is null)) order by s.full_name, s.person_id)
     from public.hostel_allocations a join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id where a.school_id = p_school_id and a.status = 'active' and private.hostel_sees(v, a.building_id)), '[]'),
  'staff', coalesce((select jsonb_agg(jsonb_build_object('id', h.person_id, 'name', p.full_name, 'role', h.role) order by p.full_name) from public.hostel_staff h join public.school_people p on p.school_id = h.school_id and p.person_id = h.person_id where h.school_id = p_school_id and h.active), '[]'));
end; $$;

-- ---------------------------------------------------------------------
-- Buildings
-- ---------------------------------------------------------------------
create or replace function private.hostel_make_warden(p_school_id text, p_building uuid, p_person text) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not exists (select 1 from public.school_people where school_id = p_school_id and person_id = p_person and record_type in ('Teacher','Staff')) then raise exception 'Choose a teacher or staff member of this school as warden'; end if;
 insert into public.hostel_staff(school_id, person_id, role, building_ids, permissions)
 values (p_school_id, p_person, 'Warden', array[p_building], array(select jsonb_array_elements_text(private.hostel_config(p_school_id)->'role_permissions'->'Warden')))
 on conflict (school_id, person_id) do update set active = true, updated_at = now(), building_ids = case when p_building = any(public.hostel_staff.building_ids) then public.hostel_staff.building_ids else public.hostel_staff.building_ids || p_building end;
end; $$;
create or replace function public.hostel_save_building(p_school_id text, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id','')::uuid; b public.hostel_buildings; o public.hostel_buildings; v_warden text := nullif(p->>'warden_id','');
begin
 perform private.hostel_act(p_school_id, array['buildings'], v_id);
 if v_id is null and private.hostel_scope(p_school_id) is not null then raise exception 'Only the Admin or staff for all buildings can add a building' using errcode = '42501'; end if;
 perform private.hostel_lock(p_school_id);
 if v_id is not null then select * into o from public.hostel_buildings where school_id = p_school_id and id = v_id; if not found then raise exception 'This building was not found'; end if; end if;
 if v_warden is distinct from o.warden_person_id and not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change the warden' using errcode = '42501'; end if;
 if coalesce(p->>'type','') not in ('boys','girls') or coalesce(p->>'status','active') not in ('active','maintenance') then raise exception 'Choose boys or girls and a status'; end if;
 if coalesce(p->>'floors','') !~ '^[0-9]{1,2}$' or (p->>'floors')::int not between 1 and 50 then raise exception 'Enter 1 to 50 floors'; end if;
 if length(private.hostel_text(p,'name')) not between 2 and 80 then raise exception 'Enter the building name'; end if;
 if upper(private.hostel_text(p,'code')) !~ '^[A-Z0-9-]{1,12}$' then raise exception 'The code can hold up to 12 letters, numbers and dashes'; end if;
 if o.id is not null then
  if o.hostel_type <> p->>'type' and exists (select 1 from public.hostel_allocations where building_id = o.id and status = 'active') then raise exception 'Students live in this building, so its type cannot change'; end if;
  if exists (select 1 from public.hostel_rooms where building_id = o.id and floor >= (p->>'floors')::int) then raise exception 'There are rooms on a higher floor. Move or delete them first'; end if;
  update public.hostel_buildings set name = private.hostel_text(p,'name'), code = upper(private.hostel_text(p,'code')), hostel_type = p->>'type', address = private.hostel_text(p,'address',300), floors = (p->>'floors')::int, status = coalesce(p->>'status','active'), warden_person_id = v_warden, updated_at = now() where id = o.id returning * into b;
 else
  insert into public.hostel_buildings(school_id, name, code, hostel_type, address, floors, status, warden_person_id)
  values (p_school_id, private.hostel_text(p,'name'), upper(private.hostel_text(p,'code')), p->>'type', private.hostel_text(p,'address',300), (p->>'floors')::int, coalesce(p->>'status','active'), v_warden) returning * into b;
 end if;
 if v_warden is not null and v_warden is distinct from o.warden_person_id then perform private.hostel_make_warden(p_school_id, b.id, v_warden); end if;
 perform private.hostel_log(p_school_id, case when o.id is null then 'building_created' else 'building_changed' end, 'hostel_building', b.id::text, b.id, b.name||case when o.id is null then ' was added' when o.status <> b.status then case b.status when 'active' then ' is open again' else ' is under maintenance' end else ' was changed' end);
 return b.id;
exception when unique_violation then raise exception 'Another building has this name or code'; end; $$;
create or replace function public.hostel_delete_building(p_school_id text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare b public.hostel_buildings;
begin
 perform private.hostel_act(p_school_id, array['buildings'], p_id); perform private.hostel_lock(p_school_id);
 if exists (select 1 from public.hostel_rooms where school_id = p_school_id and building_id = p_id) then raise exception 'Delete the rooms of this building first'; end if;
 delete from public.hostel_buildings where school_id = p_school_id and id = p_id returning * into b;
 if b.id is null then raise exception 'This building was not found'; end if;
 update public.hostel_staff set building_ids = array_remove(building_ids, p_id) where school_id = p_school_id and p_id = any(building_ids);
 perform private.hostel_log(p_school_id, 'building_deleted', 'hostel_building', p_id::text, null, b.name||' was deleted');
exception when foreign_key_violation then raise exception 'This building has records, so it stays. Set it to maintenance instead'; end; $$;

-- ---------------------------------------------------------------------
-- Rooms
-- ---------------------------------------------------------------------
/** Saves one room, or adds up to 60 with running numbers. */
create or replace function public.hostel_save_room(p_school_id text, p jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id','')::uuid; o public.hostel_rooms; b public.hostel_buildings; v_beds int; v_max int; n int := coalesce(nullif(p->>'count','')::int, 1); v_no text := private.hostel_text(p,'number',20); v_fac text[]; v_status text := coalesce(nullif(p->>'status',''),'active'); v_floor int; i int;
begin
 perform private.hostel_act(p_school_id, array['buildings'], nullif(p->>'building_id','')::uuid); perform private.hostel_lock(p_school_id);
 if v_id is not null then select * into o from public.hostel_rooms where school_id = p_school_id and id = v_id; if not found then raise exception 'This room was not found'; end if; perform private.hostel_act(p_school_id, array['buildings'], o.building_id); n := 1; end if;
 select * into b from public.hostel_buildings where school_id = p_school_id and id = coalesce(o.building_id, nullif(p->>'building_id','')::uuid);
 if b.id is null then raise exception 'Choose a building'; end if;
 if v_no = '' then raise exception 'Enter the room number'; end if;
 if coalesce(p->>'floor','') !~ '^[0-9]{1,2}$' or (p->>'floor')::int >= b.floors then raise exception '% has % floors, counted from the ground floor', b.name, b.floors; end if;
 v_floor := (p->>'floor')::int;
 select (t->>'beds')::int into v_max from jsonb_array_elements(private.hostel_config(p_school_id)->'room_types') t where t->>'name' = p->>'type';
 if v_max is null then raise exception 'Choose a room category'; end if;
 v_beds := case when coalesce(p->>'beds','') ~ '^[0-9]{1,3}$' then (p->>'beds')::int else 0 end;
 if v_beds not between 1 and v_max then raise exception 'A % room can have 1 to % beds', p->>'type', v_max; end if;
 if v_status not in ('active','maintenance') then raise exception 'Choose a status'; end if;
 select coalesce(array_agg(distinct left(btrim(f), 40)), '{}') into v_fac from jsonb_array_elements_text(coalesce(p->'facilities','[]')) f where btrim(f) <> '';
 if cardinality(v_fac) > 40 then raise exception 'Too many facilities'; end if;
 if o.id is not null then
  if exists (select 1 from public.hostel_allocations where room_id = o.id and status = 'active' and bed_number > v_beds) then raise exception 'A student sleeps in a bed that would be removed. Move the student first'; end if;
  if v_status = 'maintenance' and exists (select 1 from public.hostel_allocations where room_id = o.id and status = 'active') then raise exception 'Move the students out before closing this room for maintenance'; end if;
  update public.hostel_rooms set room_number = v_no, floor = v_floor, room_type = p->>'type', beds = v_beds, facilities = v_fac, status = v_status, note = private.hostel_text(p,'note',300), updated_at = now() where id = o.id;
  perform private.hostel_log(p_school_id, 'room_changed', 'hostel_room', o.id::text, b.id, 'Room '||v_no||', '||b.code||case when o.status <> v_status then case v_status when 'active' then ' is available again' else ' is closed for maintenance' end else ' was changed' end, jsonb_build_object('beds', v_beds));
  return 1;
 end if;
 if n not between 1 and 60 then raise exception 'Add 1 to 60 rooms at a time'; end if;
 if n > 1 and v_no !~ '[0-9]{1,6}$' then raise exception 'To add several rooms, the first number must end in digits'; end if;
 for i in 0..n - 1 loop
  insert into public.hostel_rooms(school_id, building_id, room_number, floor, room_type, beds, facilities, status, note)
  values (p_school_id, b.id, case when i = 0 then v_no else regexp_replace(v_no, '[0-9]{1,6}$', '')||lpad(((substring(v_no from '[0-9]{1,6}$'))::int + i)::text, length(substring(v_no from '[0-9]{1,6}$')), '0') end, v_floor, p->>'type', v_beds, v_fac, v_status, private.hostel_text(p,'note',300));
 end loop;
 perform private.hostel_log(p_school_id, 'room_created', 'hostel_room', null, b.id, case when n = 1 then 'Room '||v_no||' was added to '||b.name else n||' rooms from '||v_no||' were added to '||b.name end, jsonb_build_object('beds', v_beds, 'rooms', n));
 return n;
exception when unique_violation then raise exception 'A room with this number exists in the building'; end; $$;
create or replace function public.hostel_delete_room(p_school_id text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare r public.hostel_rooms;
begin
 select * into r from public.hostel_rooms where school_id = p_school_id and id = p_id;
 perform private.hostel_act(p_school_id, array['buildings'], r.building_id); perform private.hostel_lock(p_school_id);
 if r.id is null then raise exception 'This room was not found'; end if;
 if exists (select 1 from public.hostel_allocations where room_id = p_id) then raise exception 'Students have stayed in this room, so its history is kept. Mark it for maintenance instead'; end if;
 delete from public.hostel_rooms where id = p_id;
 perform private.hostel_log(p_school_id, 'room_deleted', 'hostel_room', p_id::text, r.building_id, 'Room '||r.room_number||' was deleted');
end; $$;

-- ---------------------------------------------------------------------
-- Allocation
-- ---------------------------------------------------------------------
/** Students of the school who are still here, for the allocation page. */
create or replace function public.hostel_candidates(p_school_id text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 perform private.hostel_open(p_school_id, array['Hostel Allocation']);
 if not private.hostel_can(p_school_id, 'allocate') then raise exception 'Your hostel role does not allow this' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(private.hostel_student_json(s, false) || jsonb_build_object('year', coalesce(s.details->>'academic_year', '')) order by s.full_name, s.person_id) from public.school_people s
  where s.school_id = p_school_id and s.record_type = 'Student' and private.sub_person_counts(s.details) and not exists (select 1 from public.hostel_allocations a where a.school_id = s.school_id and a.student_person_id = s.person_id and a.status = 'active')), '[]');
end; $$;
/** The one place that decides whether a student may take a bed. Called with the school's hostel lock held. */
create or replace function private.hostel_check_bed(p_school_id text, s public.school_people, p_room uuid, p_bed integer) returns public.hostel_rooms language plpgsql security definer set search_path = '' as $$
declare r public.hostel_rooms; b public.hostel_buildings; g text := lower(btrim(coalesce(s.details->>'gender','')));
begin
 select * into r from public.hostel_rooms where school_id = p_school_id and id = p_room; select * into b from public.hostel_buildings where id = r.building_id;
 if r.id is null then raise exception 'Choose a room'; end if;
 perform private.hostel_act(p_school_id, array['allocate'], r.building_id);
 if b.status <> 'active' then raise exception '% is under maintenance', b.name; end if;
 if r.status <> 'active' then raise exception 'Room % is closed for maintenance', r.room_number; end if;
 if g = '' then raise exception 'The admission record of % has no gender. Add it before allocating a bed', s.full_name; end if;
 if (b.hostel_type = 'boys' and g in ('female','f','girl')) or (b.hostel_type = 'girls' and g in ('male','m','boy')) then raise exception '% is a % hostel, which does not match the admission record of %', b.name, b.hostel_type, s.full_name; end if;
 if p_bed is null or p_bed not between 1 and r.beds then raise exception 'Room % has % beds', r.room_number, r.beds; end if;
 if (select count(*) from public.hostel_allocations where room_id = r.id and status = 'active' and student_person_id <> s.person_id) >= r.beds then raise exception 'Room % is full', r.room_number; end if;
 if exists (select 1 from public.hostel_allocations where room_id = r.id and bed_number = p_bed and status = 'active') then raise exception 'Bed % in room % is already taken', p_bed, r.room_number; end if;
 return r;
end; $$;
create or replace function public.hostel_allocate(p_school_id text, p_student text, p_room uuid, p_bed integer, p_joined date, p_year text default '', p_note text default '') returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.school_people; r public.hostel_rooms; v uuid;
begin
 perform private.hostel_act(p_school_id, array['allocate']); perform private.hostel_lock(p_school_id);
 select * into s from public.school_people where school_id = p_school_id and person_id = p_student and record_type = 'Student';
 if s.id is null then raise exception 'Choose a student of this school'; end if;
 if not private.sub_person_counts(s.details) then raise exception '% has left the school', s.full_name; end if;
 if exists (select 1 from public.hostel_allocations where school_id = p_school_id and student_person_id = p_student and status = 'active') then raise exception '% already has a bed. Use Transfer to move the student', s.full_name; end if;
 r := private.hostel_check_bed(p_school_id, s, p_room, p_bed);
 if p_joined is null or p_joined > private.hostel_today() or p_joined < private.hostel_today() - 1500 then raise exception 'Enter a joining date that is not in the future'; end if;
 if exists (select 1 from public.hostel_allocations where school_id = p_school_id and student_person_id = p_student and left_on > p_joined) then raise exception 'The student had another bed on this date'; end if;
 insert into public.hostel_allocations(school_id, student_person_id, building_id, room_id, bed_number, academic_year, joined_on, note, created_by) values (p_school_id, p_student, r.building_id, r.id, p_bed, left(coalesce(p_year,''), 20), p_joined, left(btrim(coalesce(p_note,'')), 300), (select auth.uid())) returning id into v;
 perform private.hostel_log(p_school_id, 'allocated', 'hostel_allocation', v::text, r.building_id, s.full_name||' moved into room '||r.room_number||', bed '||p_bed, jsonb_build_object('student', p_student, 'joined_on', p_joined));
 return v;
exception when unique_violation then raise exception 'This bed or student was allocated a moment ago. Check the room again'; end; $$;
create or replace function public.hostel_transfer(p_school_id text, p_allocation uuid, p_room uuid, p_bed integer, p_on date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; s public.school_people; r public.hostel_rooms; v uuid; v_from text;
begin
 perform private.hostel_act(p_school_id, array['allocate']); perform private.hostel_lock(p_school_id);
 select * into a from public.hostel_allocations where school_id = p_school_id and id = p_allocation and status = 'active';
 if a.id is null then raise exception 'This student has no bed to move from'; end if;
 perform private.hostel_act(p_school_id, array['allocate'], a.building_id);
 if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give the reason for the transfer'; end if;
 if p_on is null or p_on > private.hostel_today() or p_on < a.joined_on then raise exception 'The transfer date must be between the joining date and today'; end if;
 select * into s from public.school_people where school_id = p_school_id and person_id = a.student_person_id;
 r := private.hostel_check_bed(p_school_id, s, p_room, p_bed);
 select room_number into v_from from public.hostel_rooms where id = a.room_id;
 update public.hostel_allocations set status = 'transferred', left_on = p_on, end_reason = left(btrim(p_reason), 300), ended_by = (select auth.uid()), ended_at = now() where id = a.id;
 insert into public.hostel_allocations(school_id, student_person_id, building_id, room_id, bed_number, academic_year, joined_on, note, previous_id, created_by) values (p_school_id, a.student_person_id, r.building_id, r.id, p_bed, a.academic_year, p_on, left(btrim(p_reason), 300), a.id, (select auth.uid())) returning id into v;
 update public.hostel_leaves set building_id = r.building_id where school_id = p_school_id and student_person_id = a.student_person_id and returned_at is null and status in ('pending','reviewed','approved');
 perform private.hostel_log(p_school_id, 'transferred', 'hostel_allocation', v::text, r.building_id, s.full_name||' moved from room '||v_from||' to room '||r.room_number||', bed '||p_bed, jsonb_build_object('student', a.student_person_id, 'from', a.id, 'on', p_on, 'reason', left(btrim(p_reason), 300)));
 return v;
exception when unique_violation then raise exception 'This bed was taken a moment ago. Check the room again'; end; $$;
create or replace function public.hostel_vacate(p_school_id text, p_allocation uuid, p_on date, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; v_name text;
begin
 perform private.hostel_act(p_school_id, array['allocate']); perform private.hostel_lock(p_school_id);
 select * into a from public.hostel_allocations where school_id = p_school_id and id = p_allocation and status = 'active';
 if a.id is null then raise exception 'This student has no bed'; end if;
 perform private.hostel_act(p_school_id, array['allocate'], a.building_id);
 if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give the reason for leaving'; end if;
 if p_on is null or p_on > private.hostel_today() or p_on < a.joined_on then raise exception 'The leaving date must be between the joining date and today'; end if;
 if exists (select 1 from public.hostel_leaves where school_id = p_school_id and student_person_id = a.student_person_id and departed_at is not null and returned_at is null) then raise exception 'The student is out on leave. Record the return first'; end if;
 update public.hostel_allocations set status = 'left', left_on = p_on, end_reason = left(btrim(p_reason), 300), ended_by = (select auth.uid()), ended_at = now() where id = a.id;
 update public.hostel_leaves set status = 'cancelled', decision_note = 'Left the hostel' where school_id = p_school_id and student_person_id = a.student_person_id and departed_at is null and status in ('pending','reviewed','approved');
 select full_name into v_name from public.school_people where school_id = p_school_id and person_id = a.student_person_id;
 perform private.hostel_log(p_school_id, 'vacated', 'hostel_allocation', a.id::text, a.building_id, v_name||' left the hostel', jsonb_build_object('student', a.student_person_id, 'on', p_on, 'reason', left(btrim(p_reason), 300)));
end; $$;
create or replace function public.hostel_history(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Allocation','Rooms & Beds']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'student_id', a.student_person_id, 'student', s.full_name, 'standard', private.student_standard(s.details), 'section', coalesce(s.details->>'section',''), 'building', b.name, 'room', r.room_number, 'bed', a.bed_number, 'joined_on', a.joined_on, 'left_on', a.left_on, 'status', a.status, 'note', a.note, 'end_reason', a.end_reason, 'year', a.academic_year) order by coalesce(a.ended_at, a.created_at) desc)
  from public.hostel_allocations a join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id join public.hostel_buildings b on b.id = a.building_id join public.hostel_rooms r on r.id = a.room_id
  where a.school_id = p_school_id and private.hostel_sees(v, a.building_id) and a.joined_on <= p_to and coalesce(a.left_on, 'infinity') >= p_from), '[]');
end; $$;

-- ---------------------------------------------------------------------
-- Attendance
-- ---------------------------------------------------------------------
/** Who sleeps where on a day. On the day of a transfer the new room counts; on the day of leaving the student no longer counts. */
create or replace function private.hostel_on(p_school_id text, p_date date) returns setof public.hostel_allocations language sql stable security definer set search_path = '' as $$
 select * from public.hostel_allocations a where a.school_id = p_school_id and a.joined_on <= p_date and (a.left_on is null or a.left_on > p_date) $$;
create or replace function public.hostel_attendance_sheet(p_school_id text, p_date date, p_session text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Attendance']); v := private.hostel_scope(p_school_id);
 return coalesce((select jsonb_agg(private.hostel_student_json(s, false) || jsonb_build_object('building_id', a.building_id, 'room_id', a.room_id, 'bed', a.bed_number, 'status', m.status, 'note', coalesce(m.note, ''), 'marked_at', m.marked_at, 'leave', l.leave_id is not null, 'out', coalesce(l.is_out, false)) order by s.full_name)
  from private.hostel_on(p_school_id, p_date) a join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id
  left join public.hostel_attendance m on m.school_id = a.school_id and m.student_person_id = a.student_person_id and m.on_date = p_date and m.session = p_session
  left join lateral private.hostel_leave_on(p_school_id, a.student_person_id, p_date) l on true where private.hostel_sees(v, a.building_id)), '[]');
end; $$;
create or replace function public.hostel_mark_attendance(p_school_id text, p_date date, p_session text, p_marks jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare c jsonb := private.hostel_config(p_school_id); v uuid[]; x record; n integer := 0; v_name text;
begin
 perform private.hostel_act(p_school_id, array['attendance']); v := private.hostel_scope(p_school_id);
 select e->>'name' into v_name from jsonb_array_elements(c->'sessions') e where e->>'key' = p_session;
 if v_name is null then raise exception 'This attendance session does not exist'; end if;
 if p_date is null or p_date > private.hostel_today() then raise exception 'Attendance cannot be marked for a future day'; end if;
 if p_date < private.hostel_today() - (c->'attendance'->>'back_days')::int and not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change attendance this old' using errcode = '42501'; end if;
 if jsonb_typeof(p_marks) is distinct from 'array' or jsonb_array_length(p_marks) not between 1 and 5000 then raise exception 'Nothing to save'; end if;
 for x in select e->>'student' student, e->>'status' status, left(btrim(coalesce(e->>'note','')), 200) note, a.building_id, a.room_id, a.id aid, l.is_out, l.since from jsonb_array_elements(p_marks) e
   left join private.hostel_on(p_school_id, p_date) a on a.student_person_id = e->>'student' left join lateral private.hostel_leave_on(p_school_id, e->>'student', p_date) l on true loop
  if x.aid is null then raise exception 'A student in this list did not live in the hostel on this day'; end if;
  if not private.hostel_sees(v, x.building_id) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if;
  if x.status is null or x.status not in ('present','absent','leave','permission') then raise exception 'Choose a status for every student'; end if;
  -- someone who left on approved leave and is not back cannot be present or absent
  insert into public.hostel_attendance(school_id, student_person_id, building_id, room_id, on_date, session, status, note, marked_by) values (p_school_id, x.student, x.building_id, x.room_id, p_date, p_session, case when x.is_out and x.since < p_date then 'leave' else x.status end, x.note, (select auth.uid()))
  on conflict (school_id, student_person_id, on_date, session) do update set status = excluded.status, note = excluded.note, building_id = excluded.building_id, room_id = excluded.room_id, marked_by = excluded.marked_by, marked_at = now()
   where (public.hostel_attendance.status, public.hostel_attendance.note) is distinct from (excluded.status, excluded.note);
  n := n + 1;
 end loop;
 for x in select b.id, b.name, count(*) all_n, count(*) filter (where m.status = 'absent') absent from public.hostel_attendance m join public.hostel_buildings b on b.id = m.building_id where m.school_id = p_school_id and m.on_date = p_date and m.session = p_session and m.student_person_id in (select e->>'student' from jsonb_array_elements(p_marks) e) group by b.id, b.name loop
  perform private.hostel_log(p_school_id, 'attendance_saved', 'hostel_attendance', p_date||':'||p_session, x.id, v_name||' attendance of '||x.name||': '||x.all_n||' marked, '||x.absent||' absent', jsonb_build_object('date', p_date, 'session', p_session, 'marked', x.all_n, 'absent', x.absent));
 end loop;
 return n;
end; $$;
create or replace function public.hostel_attendance_history(p_school_id text, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Attendance']); v := private.hostel_scope(p_school_id);
 if p_to - p_from > 400 then raise exception 'Choose up to 400 days'; end if;
 return jsonb_build_object(
  'days', coalesce((select jsonb_agg(to_jsonb(d) order by d.on_date desc, d.session) from (select on_date, session, building_id, count(*) filter (where status='present') present, count(*) filter (where status='absent') absent, count(*) filter (where status='leave') leave, count(*) filter (where status='permission') permission
    from public.hostel_attendance where school_id = p_school_id and on_date between p_from and p_to and private.hostel_sees(v, building_id) group by 1, 2, 3) d), '[]'),
  'students', coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from (select m.student_person_id id, s.full_name as name, private.student_standard(s.details) standard, coalesce(s.details->>'section','') section, m.building_id, m.room_id, count(*) filter (where status='present') present, count(*) filter (where status='absent') absent, count(*) filter (where status='leave') leave, count(*) filter (where status='permission') permission
    from public.hostel_attendance m join public.school_people s on s.school_id = m.school_id and s.person_id = m.student_person_id where m.school_id = p_school_id and m.on_date between p_from and p_to and private.hostel_sees(v, m.building_id) group by 1, 2, 3, 4, 5, 6) d), '[]'));
end; $$;
commit;
