-- Teachers have no access to the app. Teacher logins exist only so the Teacher
-- Attendance Portal (qr-attendance edge function, service role) can check the
-- teacher's password. With no allowed pages, page-gated RLS gives a Teacher JWT
-- nothing, and the web app signs Teacher sessions out.

create or replace function private.force_teacher_attendance_only()
returns trigger language plpgsql set search_path to '' as $$
begin
  if new.role = 'Teacher' then
    new.allowed_pages := array[]::text[];
  end if;
  return new;
end; $$;

update public.school_user_roles set allowed_pages = array[]::text[]
  where role = 'Teacher' and allowed_pages is distinct from array[]::text[];
update public.school_role_access_templates set allowed_pages = array[]::text[]
  where role = 'Teacher' and allowed_pages is distinct from array[]::text[];
