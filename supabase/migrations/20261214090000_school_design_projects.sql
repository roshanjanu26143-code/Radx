-- School Design: one saved design document per school plus a version history.
-- Rooms that take part in exams stay in public.school_exam_rooms (Seat Allotment's source),
-- linked from the design by id, so no room data is duplicated here.
create table if not exists public.school_design_projects (
  school_id text primary key,
  name text not null default 'School campus',
  design jsonb not null check (jsonb_typeof(design) = 'object'),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table if not exists public.school_design_versions (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_design_projects(school_id) on delete cascade,
  revision integer not null,
  label text not null default 'Saved design',
  design jsonb not null check (jsonb_typeof(design) = 'object'),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists school_design_versions_school_idx on public.school_design_versions(school_id, created_at desc);

alter table public.school_design_projects enable row level security;
alter table public.school_design_versions enable row level security;
grant select, insert, update on public.school_design_projects to authenticated;
grant select, insert on public.school_design_versions to authenticated;

drop policy if exists "Exam managers read school design" on public.school_design_projects;
drop policy if exists "Admins insert school design" on public.school_design_projects;
drop policy if exists "Admins update school design" on public.school_design_projects;
create policy "Exam managers read school design" on public.school_design_projects for select to authenticated
  using (private.is_school_admin(school_id) or private.can_manage_exam_schedule(school_id));
create policy "Admins insert school design" on public.school_design_projects for insert to authenticated
  with check (private.is_school_admin(school_id));
create policy "Admins update school design" on public.school_design_projects for update to authenticated
  using (private.is_school_admin(school_id)) with check (private.is_school_admin(school_id));

drop policy if exists "Admins read school design versions" on public.school_design_versions;
drop policy if exists "Admins insert school design versions" on public.school_design_versions;
create policy "Admins read school design versions" on public.school_design_versions for select to authenticated
  using (private.is_school_admin(school_id));
create policy "Admins insert school design versions" on public.school_design_versions for insert to authenticated
  with check (private.is_school_admin(school_id));
