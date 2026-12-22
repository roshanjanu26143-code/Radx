-- Minimal stand-ins for Supabase + existing Acadamix objects. NOT a migration; local throwaway database only.
do $$ begin
 if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth; create schema private; create schema storage;
grant usage on schema public, private, auth, storage to anon, authenticated;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text, metadata jsonb);
create function storage.foldername(name text) returns text[] language sql immutable as
$$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
alter table storage.objects enable row level security;
grant select, insert, delete on storage.objects to authenticated;
create table public.school_tenants(school_id text primary key, admin_user_id uuid, account_status text default 'active');
create table public.school_people(id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants on delete cascade, person_id text not null, record_type text, full_name text, details jsonb default '{}', unique(school_id,person_id));
create table public.school_user_roles(school_id text, user_id uuid, role text, status text, allowed_pages text[]);
create table public.school_audit_logs(id bigserial primary key, school_id text, actor_user_id uuid, action text, module text, entity_type text, entity_id text, details jsonb);
create function private.is_school_admin(p_school_id text) returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.school_tenants t where t.school_id=p_school_id and t.admin_user_id=(select auth.uid()) and t.account_status<>'suspended') $$;
create function private.school_is_suspended(p_school_id text) returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.school_tenants t where t.school_id=p_school_id and t.account_status='suspended') $$;
grant execute on all functions in schema private to authenticated;
create function private.write_audit(p_school_id text, p_action text, p_module text, p_entity_type text, p_entity_id text, p_details jsonb, p_result text default 'success', p_request_token text default null)
returns void language sql security definer set search_path='' as
$$ insert into public.school_audit_logs(school_id,actor_user_id,action,module,entity_type,entity_id,details) values (p_school_id,(select auth.uid()),p_action,p_module,p_entity_type,p_entity_id,p_details) $$;
