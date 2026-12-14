-- Admin Control Centre (Settings redesign)
-- Additive only: new columns, tables, RPCs, buckets and guards. No data is deleted.
--  * School profile updates through an admin-only RPC (school_tenants has no UPDATE policy)
--  * School ID immutable; registration number changes only through an approved request
--  * Per-category people ID sequences with atomic allocation
--  * Append-only audit log with module / result / request token
--  * Real storage usage by category, plan catalog, storage packages and confirmed upgrade requests
--  * Password-management tracking columns (passwords themselves live only in Supabase Auth)

------------------------------------------------------------------------------
-- 0. Helpers
------------------------------------------------------------------------------
create or replace function private.is_company_admin()
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from private.company_admin_members m
  where m.user_id=(select auth.uid()) and m.status='active' and m.role in ('owner','admin','operator'));
$$;

create or replace function private.new_request_token(p_prefix text)
returns text language sql volatile set search_path = '' as $$
 select p_prefix||'-'||to_char(now() at time zone 'Asia/Kolkata','YYYYMMDD')||'-'||
  upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
$$;

------------------------------------------------------------------------------
-- 1. School profile columns
------------------------------------------------------------------------------
alter table public.school_tenants
  add column if not exists registration_number text,
  add column if not exists school_short_name text,
  add column if not exists school_logo_path text,
  add column if not exists subscription_started_at timestamptz,
  add column if not exists subscription_ends_at timestamptz,
  add column if not exists storage_extra_bytes bigint not null default 0;

alter table public.school_tenants
  drop constraint if exists school_tenants_short_name_check,
  add constraint school_tenants_short_name_check check (school_short_name is null or school_short_name ~ '^[A-Z0-9]{2,8}$'),
  drop constraint if exists school_tenants_registration_number_check,
  add constraint school_tenants_registration_number_check check (registration_number is null or length(btrim(registration_number)) between 3 and 40),
  drop constraint if exists school_tenants_storage_extra_check,
  add constraint school_tenants_storage_extra_check check (storage_extra_bytes >= 0);

-- School ID never changes; registration number only changes through an approved request
-- (or the very first time it is recorded).
create or replace function private.guard_school_tenant_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.school_id is distinct from old.school_id then
  raise exception 'School ID is permanent and cannot be changed';
 end if;
 if new.registration_number is distinct from old.registration_number
    and old.registration_number is not null
    and coalesce(current_setting('acadamix.registration_change_approved', true),'') <> 'on' then
  raise exception 'Registration number can only be changed through an approved modification request';
 end if;
 return new;
end; $$;
drop trigger if exists school_tenants_guard_identity on public.school_tenants;
create trigger school_tenants_guard_identity before update on public.school_tenants
for each row execute function private.guard_school_tenant_identity();

------------------------------------------------------------------------------
-- 2. Audit log: module/result/token, append-only, sanitised
------------------------------------------------------------------------------
alter table public.school_audit_logs
  add column if not exists module text,
  add column if not exists result text not null default 'success',
  add column if not exists request_token text;
alter table public.school_audit_logs
  drop constraint if exists school_audit_logs_result_check,
  add constraint school_audit_logs_result_check check (result in ('success','failure','pending'));
create index if not exists school_audit_logs_school_module_idx on public.school_audit_logs(school_id, module, created_at desc);

revoke update, delete, truncate on public.school_audit_logs from authenticated, anon;
revoke insert, select on public.school_audit_logs from anon;

create or replace function private.sanitize_audit_details(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
 select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
 from jsonb_each(coalesce(p,'{}'::jsonb)) as e(k, v)
 where k !~* '(password|passwd|secret|api_?key|access_?token|refresh_?token|otp|credential)';
$$;

create or replace function private.prepare_school_audit_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if (select auth.uid()) is not null then
  new.actor_user_id := (select auth.uid());
  new.actor_email := coalesce((select u.email from auth.users u where u.id=(select auth.uid())), new.actor_email);
 end if;
 new.details := private.sanitize_audit_details(new.details);
 new.created_at := now();
 if new.module is null then
  new.module := case
   when new.entity_type in ('school_user_role','user_password') then 'Users & Passwords'
   when new.entity_type like 'school_profile%' or new.entity_type like 'registration%' then 'School Profile'
   when new.entity_type like 'people_id%' then 'Common Setup'
   when new.entity_type like 'storage%' then 'Data & Storage'
   when new.entity_type like 'subscription%' then 'Plan & Subscription'
   when new.entity_type like 'school_design%' then 'School Design'
   else 'Settings' end;
 end if;
 return new;
end; $$;
drop trigger if exists school_audit_logs_prepare on public.school_audit_logs;
create trigger school_audit_logs_prepare before insert on public.school_audit_logs
for each row execute function private.prepare_school_audit_log();

create or replace function private.block_school_audit_log_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
 -- API users (anon / authenticated) can never change history. Platform maintenance
 -- (service role, cascades from tenant removal) is left to the database owner.
 if coalesce((select auth.role()),'') in ('anon','authenticated') then
  raise exception 'Audit records are append-only';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end; $$;
drop trigger if exists school_audit_logs_append_only on public.school_audit_logs;
create trigger school_audit_logs_append_only before update or delete on public.school_audit_logs
for each row execute function private.block_school_audit_log_changes();

create or replace function private.write_audit(p_school_id text, p_action text, p_module text, p_entity_type text,
  p_entity_id text, p_details jsonb, p_result text default 'success', p_request_token text default null)
returns void language sql security definer set search_path = '' as $$
 insert into public.school_audit_logs(school_id,actor_user_id,action,module,entity_type,entity_id,details,result,request_token)
 values(p_school_id,(select auth.uid()),p_action,p_module,p_entity_type,p_entity_id,coalesce(p_details,'{}'::jsonb),coalesce(p_result,'success'),p_request_token);
$$;

-- Client-side events (e.g. audit export) — admin only, action names restricted to a safe pattern.
create or replace function public.log_school_admin_event(p_school_id text, p_action text, p_module text,
  p_entity_type text, p_entity_id text default null, p_details jsonb default '{}'::jsonb, p_result text default 'success')
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can record settings events'; end if;
 if p_action !~ '^[a-z_]+\.[a-z_]+$' then raise exception 'Invalid audit action'; end if;
 perform private.write_audit(p_school_id,p_action,left(p_module,60),left(p_entity_type,60),left(p_entity_id,120),p_details,p_result,null);
end; $$;

-- Role account audit: richer details, skip password-tracking-only updates (logged explicitly).
create or replace function public.write_school_role_audit_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_action text; v_row public.school_user_roles; v_details jsonb;
begin
 if tg_op='UPDATE' and old.role=new.role and old.allowed_pages=new.allowed_pages and old.status=new.status
    and old.person_id is not distinct from new.person_id and old.email=new.email then
  return new;
 end if;
 if tg_op='DELETE' then v_row:=old; v_action:='role_user.deleted';
 elsif tg_op='UPDATE' then v_row:=new;
  v_action:=case when old.allowed_pages<>new.allowed_pages then 'role_user.access_updated'
                 when old.role<>new.role then 'role_user.role_modified'
                 when old.status<>new.status then 'role_user.status_changed'
                 else 'role_user.updated' end;
 else v_row:=new; v_action:=case when new.role='Teacher' then 'role_user.teacher_created' when new.role='Staff' then 'role_user.staff_created' else 'role_user.created' end;
 end if;
 v_details:=jsonb_build_object('email',v_row.email,'role',v_row.role,'person_id',v_row.person_id,'status',v_row.status,'pages',to_jsonb(v_row.allowed_pages));
 if tg_op='UPDATE' then v_details:=v_details||jsonb_build_object('previous_role',old.role,'previous_pages',to_jsonb(old.allowed_pages),'previous_status',old.status); end if;
 insert into public.school_audit_logs(school_id,actor_user_id,actor_email,action,module,entity_type,entity_id,details)
 values(v_row.school_id,coalesce((select auth.uid()),v_row.created_by),null,v_action,'Users & Passwords','school_user_role',coalesce(v_row.person_id,v_row.email),v_details);
 if tg_op='DELETE' then return old; end if;
 return new;
end; $$;

------------------------------------------------------------------------------
-- 3. School profile + logo RPCs
------------------------------------------------------------------------------
create or replace function public.update_school_profile(p_school_id text, p_school_name text,
  p_address_line_1 text, p_address_line_2 text, p_pincode text, p_city_town text, p_state text,
  p_school_started_year integer, p_registration_number text default null)
returns public.school_tenants language plpgsql security definer set search_path = '' as $$
declare v_old public.school_tenants; v_new public.school_tenants; v_changed text[] := '{}';
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can update the school profile'; end if;
 select * into v_old from public.school_tenants where school_id=p_school_id for update;
 if length(btrim(coalesce(p_school_name,''))) not between 2 and 160 then raise exception 'Enter the school name (2-160 characters)'; end if;
 if nullif(btrim(coalesce(p_pincode,'')),'') is not null and btrim(p_pincode) !~ '^[1-9][0-9]{5}$' then raise exception 'Enter a valid 6-digit pincode'; end if;
 if p_school_started_year is not null and (p_school_started_year < 1800 or p_school_started_year > extract(year from now())::int) then
  raise exception 'Enter a valid school starting year';
 end if;
 if nullif(btrim(coalesce(p_registration_number,'')),'') is not null then
  if v_old.registration_number is null then
   perform set_config('acadamix.registration_change_approved','off',true);
  elsif btrim(p_registration_number) <> v_old.registration_number then
   raise exception 'Registration number is protected. Raise a modification request instead';
  end if;
 end if;
 update public.school_tenants set
  school_name=btrim(p_school_name),
  address_line_1=nullif(btrim(coalesce(p_address_line_1,'')),''),
  address_line_2=nullif(btrim(coalesce(p_address_line_2,'')),''),
  pincode=nullif(btrim(coalesce(p_pincode,'')),''),
  city_town=nullif(btrim(coalesce(p_city_town,'')),''),
  state=nullif(btrim(coalesce(p_state,'')),''),
  school_started_year=p_school_started_year,
  registration_number=coalesce(registration_number,nullif(btrim(coalesce(p_registration_number,'')),''))
 where school_id=p_school_id returning * into v_new;
 if v_new.school_name is distinct from v_old.school_name then v_changed:=array_append(v_changed,'school_name'); end if;
 if v_new.address_line_1 is distinct from v_old.address_line_1 or v_new.address_line_2 is distinct from v_old.address_line_2 then v_changed:=array_append(v_changed,'address'); end if;
 if v_new.pincode is distinct from v_old.pincode then v_changed:=array_append(v_changed,'pincode'); end if;
 if v_new.city_town is distinct from v_old.city_town then v_changed:=array_append(v_changed,'city'); end if;
 if v_new.state is distinct from v_old.state then v_changed:=array_append(v_changed,'state'); end if;
 if v_new.school_started_year is distinct from v_old.school_started_year then v_changed:=array_append(v_changed,'school_started_year'); end if;
 if v_new.registration_number is distinct from v_old.registration_number then v_changed:=array_append(v_changed,'registration_number_recorded'); end if;
 if array_length(v_changed,1) > 0 then
  perform private.write_audit(p_school_id,'school_profile.updated','School Profile','school_profile',p_school_id,jsonb_build_object('fields',to_jsonb(v_changed)));
 end if;
 return v_new;
end; $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('school-branding','school-branding',true,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('school-admin-requests','school-admin-requests',false,5242880,array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "School admins upload branding" on storage.objects;
create policy "School admins upload branding" on storage.objects for insert to authenticated
with check (bucket_id='school-branding' and private.is_school_admin((storage.foldername(name))[1]));
drop policy if exists "School admins update branding" on storage.objects;
create policy "School admins update branding" on storage.objects for update to authenticated
using (bucket_id='school-branding' and private.is_school_admin((storage.foldername(name))[1]))
with check (bucket_id='school-branding' and private.is_school_admin((storage.foldername(name))[1]));
drop policy if exists "School admins delete branding" on storage.objects;
create policy "School admins delete branding" on storage.objects for delete to authenticated
using (bucket_id='school-branding' and private.is_school_admin((storage.foldername(name))[1]));
drop policy if exists "School admins read request files" on storage.objects;
create policy "School admins read request files" on storage.objects for select to authenticated
using (bucket_id='school-admin-requests' and (private.is_school_admin((storage.foldername(name))[1]) or private.is_company_admin()));
drop policy if exists "School admins upload request files" on storage.objects;
create policy "School admins upload request files" on storage.objects for insert to authenticated
with check (bucket_id='school-admin-requests' and private.is_school_admin((storage.foldername(name))[1]));

create or replace function public.set_school_logo(p_school_id text, p_logo_path text)
returns public.school_tenants language plpgsql security definer set search_path = '' as $$
declare v_row public.school_tenants; v_old text;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change the school logo'; end if;
 if p_logo_path is not null then
  if split_part(p_logo_path,'/',1)<>p_school_id then raise exception 'Logo must be stored in this school''s folder'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='school-branding' and o.name=p_logo_path) then
   raise exception 'Upload the logo file before saving';
  end if;
 end if;
 select school_logo_path into v_old from public.school_tenants where school_id=p_school_id;
 update public.school_tenants set school_logo_path=p_logo_path,
  school_logo_url=case when p_logo_path is null then null else school_logo_url end
 where school_id=p_school_id returning * into v_row;
 perform private.write_audit(p_school_id, case when p_logo_path is null then 'school_logo.removed' else 'school_logo.changed' end,
  'School Profile','school_profile_logo',p_school_id,jsonb_build_object('previous',v_old,'current',p_logo_path));
 return v_row;
end; $$;

------------------------------------------------------------------------------
-- 4. Registration number modification requests
------------------------------------------------------------------------------
create table if not exists public.school_registration_change_requests (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  request_token text not null unique,
  current_registration_number text,
  requested_registration_number text not null check (length(btrim(requested_registration_number)) between 3 and 40),
  reason text not null check (length(btrim(reason)) between 10 and 2000),
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments)='array'),
  status text not null default 'submitted' check (status in ('submitted','under_review','approved','rejected','withdrawn')),
  submitted_by uuid not null default auth.uid(),
  submitted_by_email text,
  reviewer_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists school_registration_change_one_open_idx
  on public.school_registration_change_requests(school_id) where status in ('submitted','under_review');
create index if not exists school_registration_change_school_idx on public.school_registration_change_requests(school_id, created_at desc);
alter table public.school_registration_change_requests enable row level security;
drop policy if exists "Admins read registration requests" on public.school_registration_change_requests;
create policy "Admins read registration requests" on public.school_registration_change_requests for select to authenticated
using (private.is_school_admin(school_id) or private.is_company_admin());
revoke all on public.school_registration_change_requests from anon;
revoke insert, update, delete on public.school_registration_change_requests from authenticated;
grant select on public.school_registration_change_requests to authenticated;

create or replace function public.submit_registration_change_request(p_school_id text, p_requested_number text,
  p_reason text, p_attachments jsonb default '[]'::jsonb)
returns public.school_registration_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_registration_change_requests; v_current text; v_item jsonb;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can raise this request'; end if;
 select registration_number into v_current from public.school_tenants where school_id=p_school_id;
 if length(btrim(coalesce(p_requested_number,''))) not between 3 and 40 then raise exception 'Enter the proposed registration number'; end if;
 if v_current is not null and btrim(p_requested_number)=v_current then raise exception 'The proposed number matches the current registration number'; end if;
 if length(btrim(coalesce(p_reason,''))) < 10 then raise exception 'Explain the reason for the change (at least 10 characters)'; end if;
 if jsonb_typeof(coalesce(p_attachments,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_attachments,'[]'::jsonb))>5 then raise exception 'Attach up to 5 supporting documents'; end if;
 for v_item in select * from jsonb_array_elements(coalesce(p_attachments,'[]'::jsonb)) loop
  if split_part(v_item->>'path','/',1)<>p_school_id
     or not exists(select 1 from storage.objects o where o.bucket_id='school-admin-requests' and o.name=v_item->>'path') then
   raise exception 'A supporting document could not be verified. Upload it again';
  end if;
 end loop;
 if exists(select 1 from public.school_registration_change_requests r where r.school_id=p_school_id and r.status in ('submitted','under_review')) then
  raise exception 'A registration number request is already open for this school';
 end if;
 insert into public.school_registration_change_requests(school_id,request_token,current_registration_number,requested_registration_number,reason,attachments,submitted_by,submitted_by_email)
 values(p_school_id,private.new_request_token('RNR'),v_current,btrim(p_requested_number),btrim(p_reason),coalesce(p_attachments,'[]'::jsonb),(select auth.uid()),
  (select u.email from auth.users u where u.id=(select auth.uid())))
 returning * into v_row;
 perform private.write_audit(p_school_id,'registration_request.submitted','School Profile','registration_request',v_row.id::text,
  jsonb_build_object('requested_number',v_row.requested_registration_number,'current_number',v_current,'attachments',jsonb_array_length(v_row.attachments)),'pending',v_row.request_token);
 return v_row;
end; $$;

create or replace function public.withdraw_registration_change_request(p_request_id uuid)
returns public.school_registration_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_registration_change_requests;
begin
 select * into v_row from public.school_registration_change_requests where id=p_request_id for update;
 if v_row.id is null or not private.is_school_admin(v_row.school_id) then raise exception 'Request not found'; end if;
 if v_row.status not in ('submitted','under_review') then raise exception 'Only open requests can be withdrawn'; end if;
 update public.school_registration_change_requests set status='withdrawn',updated_at=now() where id=p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id,'registration_request.withdrawn','School Profile','registration_request',v_row.id::text,'{}'::jsonb,'success',v_row.request_token);
 return v_row;
end; $$;

-- Authorised verification (Acadamix company admins only). Only an approval changes the number.
create or replace function public.review_registration_change_request(p_request_id uuid, p_decision text, p_note text default null)
returns public.school_registration_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_registration_change_requests;
begin
 if not private.is_company_admin() then raise exception 'Only authorised Acadamix reviewers can review this request'; end if;
 if p_decision not in ('under_review','approved','rejected') then raise exception 'Invalid decision'; end if;
 select * into v_row from public.school_registration_change_requests where id=p_request_id for update;
 if v_row.id is null then raise exception 'Request not found'; end if;
 if v_row.status not in ('submitted','under_review') then raise exception 'This request is already closed'; end if;
 if p_decision='approved' then
  perform set_config('acadamix.registration_change_approved','on',true);
  update public.school_tenants set registration_number=v_row.requested_registration_number where school_id=v_row.school_id;
  perform set_config('acadamix.registration_change_approved','off',true);
 end if;
 update public.school_registration_change_requests set status=p_decision,reviewer_note=p_note,reviewed_by=(select auth.uid()),
  reviewed_at=case when p_decision='under_review' then null else now() end,updated_at=now()
 where id=p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id,'registration_request.'||p_decision,'School Profile','registration_request',v_row.id::text,
  jsonb_build_object('requested_number',v_row.requested_registration_number),case when p_decision='rejected' then 'failure' when p_decision='approved' then 'success' else 'pending' end,v_row.request_token);
 return v_row;
end; $$;

------------------------------------------------------------------------------
-- 5. People ID sequences (atomic, per category)
------------------------------------------------------------------------------
create table if not exists public.school_people_id_sequences (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  category text not null check (category in ('student','teacher','staff','driver_cleaner')),
  prefix text not null check (prefix ~ '^[A-Z][A-Z0-9]{1,5}$'),
  next_value integer not null default 1 check (next_value between 1 and 99999999),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (school_id, category)
);
alter table public.school_people_id_sequences enable row level security;
drop policy if exists "Admins read people id sequences" on public.school_people_id_sequences;
create policy "Admins read people id sequences" on public.school_people_id_sequences for select to authenticated
using (private.is_school_admin(school_id));
revoke all on public.school_people_id_sequences from anon;
revoke insert, update, delete on public.school_people_id_sequences from authenticated;
grant select on public.school_people_id_sequences to authenticated;

-- Seed from the existing workspace counters so numbering continues where it is today.
insert into public.school_people_id_sequences(school_id,category,prefix,next_value)
select t.school_id, c.category,
  case when coalesce(w.people_id_settings->>c.prefix_key,'') ~ '^[A-Z][A-Z0-9]{1,5}$' and c.category<>'driver_cleaner'
       then w.people_id_settings->>c.prefix_key else c.default_prefix end,
  greatest(1, least(99999999, coalesce(case when c.category='driver_cleaner'
     then greatest(coalesce((w.people_id_settings->>'driverNext')::int,1),coalesce((w.people_id_settings->>'cleanerNext')::int,1))
     else (w.people_id_settings->>c.next_key)::int end,1)))
from public.school_tenants t
left join public.school_workspace_state w on w.school_id=t.school_id
cross join (values ('student','studentPrefix','studentNext','ADM'),('teacher','teacherPrefix','teacherNext','TCH'),
                   ('staff','staffPrefix','staffNext','STF'),('driver_cleaner','driverPrefix','driverNext','DC')) as c(category,prefix_key,next_key,default_prefix)
on conflict (school_id,category) do nothing;

create or replace function private.format_people_id(p_prefix text, p_short text, p_value integer)
returns text language sql immutable set search_path = '' as $$
 select p_prefix||coalesce('-'||nullif(p_short,''),'')||'-'||case when length(p_value::text)>5 then p_value::text else lpad(p_value::text,5,'0') end;
$$;

create or replace function public.allocate_school_person_id(p_school_id text, p_category text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_prefix text; v_next integer; v_short text; v_candidate text; v_guard integer := 0;
  v_page text := case p_category when 'student' then 'Create Student' when 'teacher' then 'Create Teacher'
    when 'staff' then 'Create Staff' when 'driver_cleaner' then 'Create Driver & Cleaner' end;
begin
 if v_page is null then raise exception 'Unknown people category'; end if;
 if not (private.is_school_admin(p_school_id) or exists(select 1 from public.school_user_roles r
    where r.school_id=p_school_id and r.user_id=(select auth.uid()) and r.status='active' and v_page=any(r.allowed_pages))) then
  raise exception 'You do not have permission to register this person type';
 end if;
 insert into public.school_people_id_sequences(school_id,category,prefix)
 values(p_school_id,p_category,case p_category when 'student' then 'ADM' when 'teacher' then 'TCH' when 'staff' then 'STF' else 'DC' end)
 on conflict (school_id,category) do nothing;
 select prefix,next_value into v_prefix,v_next from public.school_people_id_sequences
  where school_id=p_school_id and category=p_category for update;
 select school_short_name into v_short from public.school_tenants where school_id=p_school_id;
 loop
  v_candidate:=private.format_people_id(v_prefix,v_short,v_next);
  exit when not exists(select 1 from public.school_people p where p.school_id=p_school_id and lower(p.person_id)=lower(v_candidate));
  v_next:=v_next+1; v_guard:=v_guard+1;
  if v_guard>100000 then raise exception 'Could not find a free ID number'; end if;
 end loop;
 update public.school_people_id_sequences set next_value=v_next+1,updated_at=now() where school_id=p_school_id and category=p_category;
 return v_candidate;
end; $$;

create or replace function public.save_people_id_config(p_school_id text, p_short_name text, p_config jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cat text; v_prefix text; v_next integer; v_prefixes text[] := '{}'; v_before jsonb; v_after jsonb; v_old_short text; v_short text;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change ID settings'; end if;
 v_short:=nullif(upper(btrim(coalesce(p_short_name,''))),'');
 if v_short is not null and v_short !~ '^[A-Z0-9]{2,8}$' then raise exception 'School short name must be 2-8 letters or digits'; end if;
 foreach v_cat in array array['student','teacher','staff','driver_cleaner'] loop
  v_prefix:=upper(btrim(coalesce(p_config->v_cat->>'prefix','')));
  if v_prefix !~ '^[A-Z][A-Z0-9]{1,5}$' then raise exception 'Prefix for % must start with a letter and be 2-6 letters or digits', replace(v_cat,'_',' & '); end if;
  if v_prefix=any(v_prefixes) then raise exception 'Each people category needs a different prefix (% is repeated)', v_prefix; end if;
  v_prefixes:=v_prefixes||v_prefix;
  v_next:=coalesce((p_config->v_cat->>'next')::int,0);
  if v_next<1 or v_next>99999999 then raise exception 'Next number for % must be between 1 and 99999999', replace(v_cat,'_',' & '); end if;
 end loop;
 select jsonb_object_agg(category,jsonb_build_object('prefix',prefix,'next',next_value)) into v_before from public.school_people_id_sequences where school_id=p_school_id;
 select school_short_name into v_old_short from public.school_tenants where school_id=p_school_id;
 update public.school_tenants set school_short_name=v_short where school_id=p_school_id;
 foreach v_cat in array array['student','teacher','staff','driver_cleaner'] loop
  insert into public.school_people_id_sequences(school_id,category,prefix,next_value,updated_by,updated_at)
  values(p_school_id,v_cat,upper(btrim(p_config->v_cat->>'prefix')),(p_config->v_cat->>'next')::int,(select auth.uid()),now())
  on conflict (school_id,category) do update set prefix=excluded.prefix,next_value=excluded.next_value,updated_by=excluded.updated_by,updated_at=now();
 end loop;
 select jsonb_object_agg(category,jsonb_build_object('prefix',prefix,'next',next_value)) into v_after from public.school_people_id_sequences where school_id=p_school_id;
 perform private.write_audit(p_school_id,'people_id.updated','Common Setup','people_id_config',p_school_id,
  jsonb_build_object('short_name_before',v_old_short,'short_name_after',v_short,'before',v_before,'after',v_after));
 return jsonb_build_object('short_name',v_short,'sequences',v_after);
end; $$;

------------------------------------------------------------------------------
-- 6. Role access validation + password tracking (passwords stay in Supabase Auth only)
------------------------------------------------------------------------------
alter table public.school_user_roles
  add column if not exists must_change_password boolean not null default false,
  add column if not exists password_changed_at timestamptz,
  add column if not exists password_reset_status text not null default 'none',
  add column if not exists password_reset_at timestamptz;
alter table public.school_user_roles
  drop constraint if exists school_user_roles_password_reset_status_check,
  add constraint school_user_roles_password_reset_status_check
   check (password_reset_status in ('none','temporary_issued','admin_set','reset_email_sent','changed'));

create or replace function private.validate_school_role_pages()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.allowed_pages && array['Common Settings','Notifications','QR Attendance Passwords','Role Users','Audit Log','School Design',
     'School Profile','Common Setup','Users & Passwords','Data & Storage','Current Plan & Subscription','Settings']::text[] then
  raise exception 'Settings pages are restricted to the school Admin';
 end if;
 if coalesce(array_length(new.allowed_pages,1),0)>60 or exists(select 1 from unnest(new.allowed_pages) p where length(btrim(p))=0 or length(p)>60) then
  raise exception 'Invalid page access list';
 end if;
 return new;
end; $$;
drop trigger if exists school_user_roles_validate_pages on public.school_user_roles;
create trigger school_user_roles_validate_pages before insert or update of allowed_pages on public.school_user_roles
for each row execute function private.validate_school_role_pages();

-- Existing accounts: drop Settings pages that are now Admin-only (keeps everything else).
update public.school_user_roles
set allowed_pages=array(select p from unnest(allowed_pages) p where p not in ('Common Settings','Notifications','QR Attendance Passwords')),
    updated_at=now()
where allowed_pages && array['Common Settings','Notifications','QR Attendance Passwords']::text[];

-- Role-level page access (Roles & Permissions). New accounts start from these; Admin can apply to existing users.
create table if not exists public.school_role_access_templates (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  role text not null check (role in ('Cashier-Staff','Accountant-Staff','Principal','Assistant Principal','Correspondent','Academic Director','Teacher','Staff')),
  allowed_pages text[] not null default '{}',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (school_id, role)
);
alter table public.school_role_access_templates enable row level security;
drop policy if exists "Admins read role templates" on public.school_role_access_templates;
create policy "Admins read role templates" on public.school_role_access_templates for select to authenticated
using (private.is_school_admin(school_id));
revoke all on public.school_role_access_templates from anon;
revoke insert, update, delete on public.school_role_access_templates from authenticated;
grant select on public.school_role_access_templates to authenticated;
drop trigger if exists school_role_templates_validate_pages on public.school_role_access_templates;
create trigger school_role_templates_validate_pages before insert or update of allowed_pages on public.school_role_access_templates
for each row execute function private.validate_school_role_pages();

create or replace function public.save_role_access_template(p_school_id text, p_role text, p_pages text[], p_apply_to_existing boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_before text[]; v_count integer := 0;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change role permissions'; end if;
 select allowed_pages into v_before from public.school_role_access_templates where school_id=p_school_id and role=p_role;
 insert into public.school_role_access_templates(school_id,role,allowed_pages,updated_by,updated_at)
 values(p_school_id,p_role,coalesce(p_pages,'{}'),(select auth.uid()),now())
 on conflict (school_id,role) do update set allowed_pages=excluded.allowed_pages,updated_by=excluded.updated_by,updated_at=now();
 if p_apply_to_existing then
  update public.school_user_roles set allowed_pages=coalesce(p_pages,'{}'),updated_at=now()
  where school_id=p_school_id and role=p_role and allowed_pages is distinct from coalesce(p_pages,'{}');
  get diagnostics v_count = row_count;
 end if;
 perform private.write_audit(p_school_id,'role_permissions.updated','Users & Passwords','role_template',p_role,
  jsonb_build_object('role',p_role,'before',to_jsonb(v_before),'after',to_jsonb(p_pages),'applied_to_users',v_count));
 return v_count;
end; $$;
revoke all on function public.save_role_access_template(text,text,text[],boolean) from public, anon;
grant execute on function public.save_role_access_template(text,text,text[],boolean) to authenticated;

-- Signed-in user confirms they changed their own password (clears the forced-change flag).
create or replace function public.mark_my_password_changed(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role public.school_user_roles;
begin
 update public.school_user_roles set must_change_password=false,password_changed_at=now(),password_reset_status='changed',updated_at=now()
 where school_id=p_school_id and user_id=(select auth.uid()) returning * into v_role;
 if v_role.id is null then raise exception 'No role account found for this school'; end if;
 update auth.users set raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)-'must_change_password' where id=(select auth.uid());
 perform private.write_audit(p_school_id,'password.changed_by_user','Users & Passwords','user_password',coalesce(v_role.person_id,v_role.email),
  jsonb_build_object('email',v_role.email,'role',v_role.role));
end; $$;

------------------------------------------------------------------------------
-- 7. Plans, storage packages, subscription requests
------------------------------------------------------------------------------
create table if not exists public.acadamix_plan_catalog (
  plan_code text primary key check (plan_code in ('BASIC','PRO','PREMIUM','CUSTOM')),
  display_name text not null,
  description text,
  price_inr numeric(12,2) check (price_inr is null or price_inr >= 0),
  billing_period text check (billing_period is null or billing_period in ('monthly','quarterly','half_yearly','yearly')),
  trial_days integer check (trial_days is null or trial_days between 1 and 365),
  storage_limit_bytes bigint check (storage_limit_bytes is null or storage_limit_bytes > 0),
  user_limit integer check (user_limit is null or user_limit > 0),
  features text[] not null default '{}',
  restricted_after_expiry text[] not null default '{}',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);
-- Only facts that exist today (registration screen + complete-school-setup function).
-- Prices, limits and feature lists stay NULL/empty until Acadamix configures them.
insert into public.acadamix_plan_catalog(plan_code,display_name,description,trial_days,sort_order) values
 ('BASIC','Basic','Includes a 14-day free trial with full Basic access.',14,1),
 ('PRO','Pro','Plan details will be announced later.',null,2),
 ('PREMIUM','Premium','For schools that need a larger plan.',null,3),
 ('CUSTOM','Custom','Custom agreement for the school.',null,4)
on conflict (plan_code) do nothing;
alter table public.acadamix_plan_catalog enable row level security;
drop policy if exists "Signed-in users read plan catalog" on public.acadamix_plan_catalog;
create policy "Signed-in users read plan catalog" on public.acadamix_plan_catalog for select to authenticated using (true);
revoke all on public.acadamix_plan_catalog from anon;
revoke insert, update, delete on public.acadamix_plan_catalog from authenticated;
grant select on public.acadamix_plan_catalog to authenticated;

create table if not exists public.acadamix_storage_packages (
  id uuid primary key default gen_random_uuid(),
  package_code text not null unique,
  display_name text not null,
  extra_bytes bigint not null check (extra_bytes > 0),
  price_inr numeric(12,2) not null check (price_inr >= 0),
  billing_period text not null check (billing_period in ('one_time','monthly','quarterly','half_yearly','yearly')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.acadamix_storage_packages enable row level security;
drop policy if exists "Signed-in users read storage packages" on public.acadamix_storage_packages;
create policy "Signed-in users read storage packages" on public.acadamix_storage_packages for select to authenticated using (is_active);
revoke all on public.acadamix_storage_packages from anon;
revoke insert, update, delete on public.acadamix_storage_packages from authenticated;
grant select on public.acadamix_storage_packages to authenticated;

create table if not exists public.school_subscription_requests (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  request_token text not null unique,
  request_type text not null check (request_type in ('storage_upgrade','plan_change')),
  storage_package_id uuid references public.acadamix_storage_packages(id),
  requested_plan_code text references public.acadamix_plan_catalog(plan_code),
  extra_bytes bigint,
  quoted_price_inr numeric(12,2),
  billing_period text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now(),
  reviewer_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists school_subscription_requests_one_pending_idx
  on public.school_subscription_requests(school_id, request_type) where status='pending';
alter table public.school_subscription_requests enable row level security;
drop policy if exists "Admins read subscription requests" on public.school_subscription_requests;
create policy "Admins read subscription requests" on public.school_subscription_requests for select to authenticated
using (private.is_school_admin(school_id) or private.is_company_admin());
revoke all on public.school_subscription_requests from anon;
revoke insert, update, delete on public.school_subscription_requests from authenticated;
grant select on public.school_subscription_requests to authenticated;

-- Nothing is charged here: the request records the Admin's explicit confirmation and the quoted
-- package; billing/activation happens only after Acadamix approves it.
create or replace function public.request_subscription_change(p_school_id text, p_request_type text,
  p_storage_package_id uuid default null, p_plan_code text default null, p_confirmed boolean default false)
returns public.school_subscription_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_subscription_requests; v_pkg public.acadamix_storage_packages; v_plan public.acadamix_plan_catalog;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can request plan or storage changes'; end if;
 if not coalesce(p_confirmed,false) then raise exception 'Confirm the change before submitting'; end if;
 if p_request_type='storage_upgrade' then
  select * into v_pkg from public.acadamix_storage_packages where id=p_storage_package_id and is_active;
  if v_pkg.id is null then raise exception 'Select an available storage package'; end if;
 elsif p_request_type='plan_change' then
  select * into v_plan from public.acadamix_plan_catalog where plan_code=p_plan_code;
  if v_plan.plan_code is null then raise exception 'Select an available plan'; end if;
 else raise exception 'Unknown request type'; end if;
 if exists(select 1 from public.school_subscription_requests r where r.school_id=p_school_id and r.request_type=p_request_type and r.status='pending') then
  raise exception 'A % request is already pending', replace(p_request_type,'_',' ');
 end if;
 insert into public.school_subscription_requests(school_id,request_token,request_type,storage_package_id,requested_plan_code,extra_bytes,quoted_price_inr,billing_period,confirmed_by)
 values(p_school_id,private.new_request_token(case when p_request_type='storage_upgrade' then 'STU' else 'PLN' end),p_request_type,v_pkg.id,v_plan.plan_code,
  v_pkg.extra_bytes,coalesce(v_pkg.price_inr,v_plan.price_inr),coalesce(v_pkg.billing_period,v_plan.billing_period),(select auth.uid()))
 returning * into v_row;
 perform private.write_audit(p_school_id,case when p_request_type='storage_upgrade' then 'storage.upgrade_requested' else 'subscription.change_requested' end,
  case when p_request_type='storage_upgrade' then 'Data & Storage' else 'Plan & Subscription' end,
  case when p_request_type='storage_upgrade' then 'storage_request' else 'subscription_request' end, v_row.id::text,
  jsonb_build_object('package',v_pkg.display_name,'plan',v_plan.plan_code,'extra_bytes',v_row.extra_bytes,'quoted_price_inr',v_row.quoted_price_inr,'billing_period',v_row.billing_period),
  'pending',v_row.request_token);
 return v_row;
end; $$;

create or replace function public.cancel_subscription_request(p_request_id uuid)
returns public.school_subscription_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_subscription_requests;
begin
 select * into v_row from public.school_subscription_requests where id=p_request_id for update;
 if v_row.id is null or not private.is_school_admin(v_row.school_id) then raise exception 'Request not found'; end if;
 if v_row.status<>'pending' then raise exception 'Only pending requests can be cancelled'; end if;
 update public.school_subscription_requests set status='cancelled' where id=p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id,'subscription.request_cancelled',case when v_row.request_type='storage_upgrade' then 'Data & Storage' else 'Plan & Subscription' end,
  'subscription_request',v_row.id::text,'{}'::jsonb,'success',v_row.request_token);
 return v_row;
end; $$;

create or replace function public.review_subscription_request(p_request_id uuid, p_decision text, p_note text default null)
returns public.school_subscription_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_subscription_requests; v_months integer;
begin
 if not private.is_company_admin() then raise exception 'Only authorised Acadamix reviewers can review this request'; end if;
 if p_decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
 select * into v_row from public.school_subscription_requests where id=p_request_id for update;
 if v_row.id is null then raise exception 'Request not found'; end if;
 if v_row.status<>'pending' then raise exception 'This request is already closed'; end if;
 if p_decision='approved' then
  if v_row.request_type='storage_upgrade' then
   update public.school_tenants set storage_extra_bytes=storage_extra_bytes+coalesce(v_row.extra_bytes,0) where school_id=v_row.school_id;
  else
   v_months:=case v_row.billing_period when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 when 'yearly' then 12 else null end;
   update public.school_tenants set plan_code=v_row.requested_plan_code,plan_status='active',plan_selected_at=now(),
    subscription_started_at=now(),subscription_ends_at=case when v_months is null then null else now()+make_interval(months=>v_months) end
   where school_id=v_row.school_id;
  end if;
 end if;
 update public.school_subscription_requests set status=p_decision,reviewer_note=p_note,reviewed_by=(select auth.uid()),reviewed_at=now()
 where id=p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id,case when v_row.request_type='storage_upgrade' then 'storage.upgrade_' else 'subscription.change_' end||p_decision,
  case when v_row.request_type='storage_upgrade' then 'Data & Storage' else 'Plan & Subscription' end,'subscription_request',v_row.id::text,
  jsonb_build_object('note',p_note),case when p_decision='approved' then 'success' else 'failure' end,v_row.request_token);
 return v_row;
end; $$;

------------------------------------------------------------------------------
-- 8. Actual storage usage by category (from storage.objects)
------------------------------------------------------------------------------
create or replace function public.get_school_storage_usage(p_school_id text)
returns table(category text, used_bytes bigint, file_count integer)
language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can view storage usage'; end if;
 return query
 with objs as (
  select o.bucket_id, split_part(o.name,'/',2) as seg2, coalesce((o.metadata->>'size')::bigint,0) as size
  from storage.objects o where split_part(o.name,'/',1)=p_school_id
 ), typed as (
  select case
    when o.bucket_id='school-person-documents' then
      case (select p.record_type from public.school_people p where p.school_id=p_school_id and p.person_id=o.seg2 limit 1)
        when 'Student' then 'student_documents'
        when 'Teacher' then 'staff_documents' when 'Staff' then 'staff_documents' when 'Driver & Cleaner' then 'staff_documents'
        else 'other' end
    when o.bucket_id='school-branding' then 'logos_images'
    when o.bucket_id like '%academic%' then 'academic_files'
    when o.bucket_id like '%exam%' then 'exam_documents'
    else 'other' end as category, o.size
  from objs o
 )
 select c.category, coalesce(sum(t.size),0)::bigint, count(t.size)::int
 from (values ('student_documents'),('staff_documents'),('logos_images'),('academic_files'),('exam_documents'),('other')) as c(category)
 left join typed t on t.category=c.category
 group by c.category;
end; $$;

------------------------------------------------------------------------------
-- 9. School Design changes recorded in the audit log (at most once per 10 minutes)
------------------------------------------------------------------------------
create or replace function private.audit_school_design_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if not exists(select 1 from public.school_audit_logs a where a.school_id=new.school_id and a.action='school_design.modified'
   and a.created_at > now()-interval '10 minutes') then
  insert into public.school_audit_logs(school_id,actor_user_id,action,module,entity_type,entity_id,details)
  values(new.school_id,(select auth.uid()),'school_design.modified','School Design','school_design',new.school_id,'{}'::jsonb);
 end if;
 return new;
end; $$;
drop trigger if exists school_design_projects_audit on public.school_design_projects;
create trigger school_design_projects_audit after insert or update on public.school_design_projects
for each row execute function private.audit_school_design_change();

------------------------------------------------------------------------------
-- 10. Grants
------------------------------------------------------------------------------
revoke all on function public.update_school_profile(text,text,text,text,text,text,text,integer,text) from public, anon;
revoke all on function public.set_school_logo(text,text) from public, anon;
revoke all on function public.submit_registration_change_request(text,text,text,jsonb) from public, anon;
revoke all on function public.withdraw_registration_change_request(uuid) from public, anon;
revoke all on function public.review_registration_change_request(uuid,text,text) from public, anon;
revoke all on function public.allocate_school_person_id(text,text) from public, anon;
revoke all on function public.save_people_id_config(text,text,jsonb) from public, anon;
revoke all on function public.mark_my_password_changed(text) from public, anon;
revoke all on function public.request_subscription_change(text,text,uuid,text,boolean) from public, anon;
revoke all on function public.cancel_subscription_request(uuid) from public, anon;
revoke all on function public.review_subscription_request(uuid,text,text) from public, anon;
revoke all on function public.get_school_storage_usage(text) from public, anon;
revoke all on function public.log_school_admin_event(text,text,text,text,text,jsonb,text) from public, anon;
grant execute on function public.update_school_profile(text,text,text,text,text,text,text,integer,text) to authenticated;
grant execute on function public.set_school_logo(text,text) to authenticated;
grant execute on function public.submit_registration_change_request(text,text,text,jsonb) to authenticated;
grant execute on function public.withdraw_registration_change_request(uuid) to authenticated;
grant execute on function public.review_registration_change_request(uuid,text,text) to authenticated;
grant execute on function public.allocate_school_person_id(text,text) to authenticated;
grant execute on function public.save_people_id_config(text,text,jsonb) to authenticated;
grant execute on function public.mark_my_password_changed(text) to authenticated;
grant execute on function public.request_subscription_change(text,text,uuid,text,boolean) to authenticated;
grant execute on function public.cancel_subscription_request(uuid) to authenticated;
grant execute on function public.review_subscription_request(uuid,text,text) to authenticated;
grant execute on function public.get_school_storage_usage(text) to authenticated;
grant execute on function public.log_school_admin_event(text,text,text,text,text,jsonb,text) to authenticated;
revoke all on function private.write_audit(text,text,text,text,text,jsonb,text,text) from public, anon, authenticated;
