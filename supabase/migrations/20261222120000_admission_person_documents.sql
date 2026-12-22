-- Admission > Documentation: required documents for students, teachers, staff, drivers and cleaners.
--  * Private bucket (Aadhaar, PAN and bank proofs), readable only by the school Admin and by
--    role users who were given the "Documentation" page. The older school-person-documents bucket is
--    readable by every "Teachers" / "Students" page user, so it is not reused here.
--  * One row per uploaded file. A person can have up to 5 files for each document (e.g. front and back).
--  * Uploads and removals are written to the append-only audit log.
-- Object path: <school_id>/<person_id>/<doc_type>/<uuid>.<ext>

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('school-admission-documents','school-admission-documents',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create or replace function private.can_manage_person_documents(p_school_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select private.is_school_admin(p_school_id) or (
  not private.school_is_suspended(p_school_id)
  and exists(select 1 from public.school_user_roles r
   where r.school_id=p_school_id and r.user_id=(select auth.uid()) and r.status='active'
    and r.role<>'Teacher' and 'Documentation'=any(r.allowed_pages)));
$$;
revoke all on function private.can_manage_person_documents(text) from public, anon;
grant execute on function private.can_manage_person_documents(text) to authenticated;

-- Which documents each kind of person has to give. Kept in step with src/features/admission-documents/requirements.ts.
create or replace function private.person_document_types(p_record_type text)
returns text[] language sql immutable set search_path = '' as $$
 select case p_record_type
  when 'Student' then array['transfer_certificate','community_certificate','nativity_certificate','birth_certificate','aadhaar']
  when 'Teacher' then array['degree_certificate','pan_card','aadhaar','nativity_certificate','bank_details']
  when 'Staff' then array['degree_certificate','pan_card','aadhaar','nativity_certificate','bank_details']
  when 'Driver & Cleaner' then array['driving_license','pan_card','aadhaar','nativity_certificate','bank_details']
  else array[]::text[] end;
$$;

create table if not exists public.school_person_documents (
 id uuid primary key default gen_random_uuid(),
 school_id text not null,
 person_id text not null,
 doc_type text not null,
 file_name text not null check (length(btrim(file_name)) between 1 and 200),
 storage_path text not null unique,
 mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
 size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
 uploaded_by uuid references auth.users(id) on delete set null,
 uploaded_at timestamptz not null default now(),
 foreign key (school_id, person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create index if not exists school_person_documents_person_idx on public.school_person_documents(school_id, person_id, doc_type);
create index if not exists school_person_documents_uploader_idx on public.school_person_documents(uploaded_by);

create or replace function private.prepare_person_document()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_type text;
begin
 -- Locking the person keeps the 5-file limit correct when two people upload at once.
 select p.record_type into v_type from public.school_people p
  where p.school_id=new.school_id and p.person_id=new.person_id for update;
 if v_type is null then raise exception 'This person is not registered in the school'; end if;
 if not (new.doc_type = any(private.person_document_types(v_type))) then
  raise exception 'This document is not on the list for %', v_type;
 end if;
 if new.storage_path not like replace(replace(replace(new.school_id||'/'||new.person_id||'/'||new.doc_type||'/','\','\\'),'%','\%'),'_','\_')||'%' then
  raise exception 'The file is stored in the wrong place';
 end if;
 if (select count(*) from public.school_person_documents d
     where d.school_id=new.school_id and d.person_id=new.person_id and d.doc_type=new.doc_type) >= 5 then
  raise exception 'A document can have at most 5 files. Remove one first';
 end if;
 new.uploaded_by := (select auth.uid());
 new.uploaded_at := now();
 return new;
end; $$;
revoke all on function private.prepare_person_document() from public, anon, authenticated;
create or replace trigger school_person_documents_prepare before insert on public.school_person_documents
for each row execute function private.prepare_person_document();

create or replace function private.audit_person_document()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_row public.school_person_documents;
begin
 v_row := case when tg_op='DELETE' then old else new end;
 -- Skip cascades from removing a whole school.
 if exists(select 1 from public.school_tenants t where t.school_id=v_row.school_id) then
  perform private.write_audit(v_row.school_id,
   case when tg_op='DELETE' then 'person_document.removed' else 'person_document.uploaded' end,
   'Admission','person_document',v_row.person_id,
   jsonb_build_object('document',v_row.doc_type));
 end if;
 return null;
end; $$;
revoke all on function private.audit_person_document() from public, anon, authenticated;
create or replace trigger school_person_documents_audit after insert or delete on public.school_person_documents
for each row execute function private.audit_person_document();

alter table public.school_person_documents enable row level security;
revoke all on public.school_person_documents from anon, authenticated;
grant select, insert, delete on public.school_person_documents to authenticated;

create policy "Documentation users read documents" on public.school_person_documents
for select to authenticated using (private.can_manage_person_documents(school_id));
create policy "Documentation users add documents" on public.school_person_documents
for insert to authenticated with check (private.can_manage_person_documents(school_id));
create policy "Admin or uploader removes documents" on public.school_person_documents
for delete to authenticated using (
 private.is_school_admin(school_id)
 or (private.can_manage_person_documents(school_id) and uploaded_by=(select auth.uid())));

create policy "Documentation users upload admission files" on storage.objects
for insert to authenticated with check (
 bucket_id='school-admission-documents' and private.can_manage_person_documents((storage.foldername(name))[1]));
create policy "Documentation users read admission files" on storage.objects
for select to authenticated using (
 bucket_id='school-admission-documents' and private.can_manage_person_documents((storage.foldername(name))[1]));
create policy "Admin or uploader removes admission files" on storage.objects
for delete to authenticated using (
 bucket_id='school-admission-documents' and (
  private.is_school_admin((storage.foldername(name))[1])
  or (private.can_manage_person_documents((storage.foldername(name))[1]) and owner_id=(select auth.uid())::text)));

-- Names and document state only: a Documentation user does not need read access to full profiles.
-- One JSON value, so schools with more than 1,000 people are not cut off by the API row limit.
create or replace function public.get_person_documents_overview(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.can_manage_person_documents(p_school_id) then
  raise exception 'You do not have permission to open Documentation';
 end if;
 return jsonb_build_object(
  'people', coalesce((select jsonb_agg(jsonb_build_object(
     'id',p.person_id,'type',p.record_type,'name',p.full_name,
     'work_role',coalesce(p.details->>'work_role',p.details->>'role'),
     'standard',p.details->>'joining_standard','section',p.details->>'section') order by p.full_name, p.person_id)
    from public.school_people p where p.school_id=p_school_id),'[]'::jsonb),
  'documents', coalesce((select jsonb_agg(jsonb_build_object(
     'id',d.id,'person_id',d.person_id,'doc_type',d.doc_type,'file_name',d.file_name,'storage_path',d.storage_path,
     'mime_type',d.mime_type,'size_bytes',d.size_bytes,'uploaded_at',d.uploaded_at,
     'can_remove',private.is_school_admin(p_school_id) or d.uploaded_by=(select auth.uid())) order by d.uploaded_at)
    from public.school_person_documents d where d.school_id=p_school_id),'[]'::jsonb));
end; $$;
revoke all on function public.get_person_documents_overview(text) from public, anon;
grant execute on function public.get_person_documents_overview(text) to authenticated;

-- Settings > Data & Storage: count the new bucket under student / staff documents.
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
    when o.bucket_id in ('school-person-documents','school-admission-documents') then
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
