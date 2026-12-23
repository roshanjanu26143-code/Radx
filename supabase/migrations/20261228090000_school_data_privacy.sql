-- Records inside a school are readable only by that school's own users.
-- RADX company users keep: school name and contact details, plan and billing, and the number and size of images, files and data.
-- They lose: people lists and accounts, AI conversations, database rows, file names, kinds of documents, names of school tables and school activity rows.
-- Safe to run again. Nothing in any school table is changed or deleted.

-- 1. The three screens that opened school records now refuse everyone, Super Owner included.
create or replace function public.cc_school_people(p_school_id text, p_kind text, p_reason text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
 perform private.platform_require('schools.read');
 raise exception 'School records are private to the school. RADX can see counts only.';
end; $function$;

create or replace function public.cc_ai_conversation(p_conversation_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
 perform private.platform_require('ai.read');
 raise exception 'AI conversations are private to the school. RADX can see usage counts only.';
end; $function$;

create or replace function public.cc_database_preview(p_table text, p_limit integer, p_offset integer, p_reason text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
 perform private.platform_require('database.read');
 raise exception 'Database rows cannot be opened. RADX can see table sizes and row counts only.';
end; $function$;

-- The permissions behind those screens no longer mean anything (role grants go with them by cascade).
delete from public.platform_permissions where code in ('schools.data', 'ai.prompts', 'database.explore');

-- 2. Sign-in emails RADX may see (masked): its own administrators and each school's contact address.
create or replace function private.cc_contact_account(p_user_id uuid)
returns boolean language sql stable security definer set search_path to '' as $function$
 select exists(select 1 from public.platform_admins a where a.user_id = p_user_id)
     or exists(select 1 from public.school_tenants t where t.admin_user_id = p_user_id);
$function$;
revoke all on function private.cc_contact_account(uuid) from public, anon, authenticated;

-- 3. Remove single fields from the larger overview functions. Each edit must match exactly, or the migration stops.
create or replace function pg_temp.edit_function(p_name text, p_old text, p_new text) returns void language plpgsql as $edit$
declare v_oid oid; v_def text; v_hits int;
begin
 select p.oid, pg_get_functiondef(p.oid) into strict v_oid, v_def from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = p_name;
 v_hits := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
 if v_hits = 0 and position(p_new in v_def) > 0 then return; end if; -- already applied
 if v_hits <> 1 then raise exception '% has changed: expected one match, found %', p_name, v_hits; end if;
 execute replace(v_def, p_old, p_new);
end; $edit$;

-- Users: school accounts are counted, never listed or searchable. A school's contact email is on its school page.
select pg_temp.edit_function('cc_users_list',
 $a$where (p_kind is null or p_kind = '' or b.kind = p_kind)$a$,
 $b$where b.kind = 'platform_admin' and (p_kind is null or p_kind = '' or b.kind = p_kind)$b$);

-- Emails: recent sign-in emails of school staff are counted, never listed.
select pg_temp.edit_function('cc_emails_overview',
 $a$from auth.users where confirmation_sent_at > now() - interval '30 days'
        union all$a$,
 $b$from auth.users where private.cc_contact_account(id) and confirmation_sent_at > now() - interval '30 days'
        union all$b$);
select pg_temp.edit_function('cc_emails_overview',
 $a$from auth.users where recovery_sent_at > now() - interval '30 days'
        union all$a$,
 $b$from auth.users where private.cc_contact_account(id) and recovery_sent_at > now() - interval '30 days'
        union all$b$);
select pg_temp.edit_function('cc_emails_overview',
 $a$from auth.users where email_change_sent_at > now() - interval '30 days'
       ) y$a$,
 $b$from auth.users where private.cc_contact_account(id) and email_change_sent_at > now() - interval '30 days'
       ) y$b$);

-- Storage: only images and files, by number and size. Single files, folders and document kinds go.
select pg_temp.edit_function('cc_storage_overview',
 $a$from (select * from storage.objects order by coalesce((metadata->>'size')::bigint,0) desc limit 25) o)$a$,
 $b$from (select * from storage.objects where false) o)$b$);
select pg_temp.edit_function('cc_storage_overview',
 $a$from storage.buckets b left join (select bucket_id, sum($a$,
 $b$from (values ('Files', false, null::bigint), ('Images', false, null)) b(id, public, file_size_limit) left join (select case when metadata->>'mimetype' like 'image/%' then 'Images' else 'Files' end bucket_id, sum($b$);
select pg_temp.edit_function('cc_storage_overview',
 $a$(select metadata->>'mimetype' m, count(*) n$a$,
 $b$(select case when metadata->>'mimetype' like 'image/%' then 'Images' else 'Files' end m, count(*) n$b$);
select pg_temp.edit_function('cc_school_detail',
 $a$(select bucket_id, sum(coalesce((metadata->>'size')::bigint,0)) b, count(*) n from storage.objects where split_part(name,'/',1) = t.school_id$a$,
 $b$(select case when metadata->>'mimetype' like 'image/%' then 'Images' else 'Files' end bucket_id, sum(coalesce((metadata->>'size')::bigint,0)) b, count(*) n from storage.objects where split_part(name,'/',1) = t.school_id$b$);

-- Database: query text can hold values, so running queries show timing only and statements are limited to normalised ones.
select pg_temp.edit_function('cc_database_overview',
 $a$'seconds', extract(epoch from now() - query_start)::int, 'query', left(query, 160))$a$,
 $b$'seconds', extract(epoch from now() - query_start)::int)$b$);
select pg_temp.edit_function('cc_database_overview',
 $a$where query not ilike '%pg_stat_statements%' order by$a$,
 $b$where query not ilike '%pg_stat_statements%' and query ~* '^\s*(select|insert|update|delete|with)\M' order by$b$);

-- Tables that hold school data are not listed; the total database size still includes them.
select pg_temp.edit_function('cc_database_overview',
 $a$where s.schemaname in ('public','private','storage'))$a$,
 $b$where s.schemaname in ('public','private') and s.relname !~ '^(school_|safety_|sms_|whatsapp_|ai_)'
       and not exists(select 1 from pg_attribute k where k.attrelid = s.relid and k.attname = 'school_id' and not k.attisdropped))$b$);

-- Logs: a school's own activity rows and message failure texts go; the failure code stays.
select pg_temp.edit_function('cc_logs',
 $a$from public.school_audit_logs where v_src in ('all','school') and created_at$a$,
 $b$from public.school_audit_logs where false and created_at$b$);
select pg_temp.edit_function('cc_logs',
 $a$'SMS failed: '||coalesce(failure_reason,'')$a$,
 $b$'SMS failed: '||coalesce(failure_code,'')$b$);

-- School page and overview: totals stay; the per-standard breakdown, activity rows and student events go.
select pg_temp.edit_function('cc_school_detail',
 $a$from public.school_people where school_id = t.school_id and record_type = 'Student' group by 1) x)$a$,
 $b$from public.school_people where false group by 1) x)$b$);
select pg_temp.edit_function('cc_school_detail',
 $a$from public.school_audit_logs a where a.school_id = t.school_id order by$a$,
 $b$from public.school_audit_logs a where false order by$b$);
select pg_temp.edit_function('cc_school_detail',
 $a$from public.platform_events where school_id = t.school_id order by$a$,
 $b$from public.platform_events where school_id = t.school_id and event_type not in ('ai.request.completed','file.uploaded','student.admitted') order by$b$);
select pg_temp.edit_function('cc_overview',
 $a$where event_type not in ('ai.request.completed','file.uploaded') order by$a$,
 $b$where event_type not in ('ai.request.completed','file.uploaded','student.admitted') order by$b$);

-- 4. Signed-out visitors have no reason to touch any table. Row rules already returned nothing; now the door is shut too.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- 5. Files a school attaches to a request open only for that school's admin.
do $$ begin
 if exists(select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'School admins read request files') then
  alter policy "School admins read request files" on storage.objects
   using (bucket_id = 'school-admin-requests' and private.is_school_admin((storage.foldername(name))[1]));
 end if;
end $$;

-- 6. Old company-side read access to a school's AI settings and usage rows. RADX gets the totals from its own functions.
do $$ declare r record; begin
 for r in select tablename, policyname from pg_policies where schemaname = 'public'
   and tablename in ('ai_role_permissions','ai_school_capabilities','ai_school_settings','ai_usage_logs')
   and cmd = 'SELECT' and qual = '(private.is_school_admin(school_id) OR private.is_company_admin())' loop
  execute format('alter policy %I on public.%I using (private.is_school_admin(school_id))', r.policyname, r.tablename);
 end loop;
end $$;
