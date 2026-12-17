-- Teacher logins are for QR attendance only. Whatever page list an Admin sends,
-- a Teacher account (and the Teacher role template) keeps exactly ['Attendance'].
-- The Teacher's login password is also their Teacher Attendance Portal password
-- (checked by the qr-attendance edge function).

create or replace function private.force_teacher_attendance_only()
returns trigger language plpgsql set search_path to '' as $$
begin
  if new.role = 'Teacher' then
    new.allowed_pages := array['Attendance']::text[];
  end if;
  return new;
end; $$;

drop trigger if exists school_user_roles_teacher_attendance_only on public.school_user_roles;
create trigger school_user_roles_teacher_attendance_only before insert or update of allowed_pages, role on public.school_user_roles
for each row execute function private.force_teacher_attendance_only();

drop trigger if exists school_role_templates_teacher_attendance_only on public.school_role_access_templates;
create trigger school_role_templates_teacher_attendance_only before insert or update of allowed_pages, role on public.school_role_access_templates
for each row execute function private.force_teacher_attendance_only();

-- Existing rows.
update public.school_user_roles set allowed_pages = array['Attendance']::text[]
  where role = 'Teacher' and allowed_pages is distinct from array['Attendance']::text[];
update public.school_role_access_templates set allowed_pages = array['Attendance']::text[]
  where role = 'Teacher' and allowed_pages is distinct from array['Attendance']::text[];
