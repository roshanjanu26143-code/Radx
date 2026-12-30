-- Product integrations: which database, file storage and hosting project belongs to each RADX product.
-- Every product has its own projects, so the Control Center shows them on the product's own pages.
--
-- Rules enforced here:
--  * this table holds names and addresses only. Passwords, keys and connection strings are refused;
--  * reading needs connectors.read, changing needs products.manage, every change needs a reason and is audited;
--  * numbers are totals only (sizes and counts): no table, bucket or file name leaves this function.

create table if not exists public.product_integrations (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.release_products(id) on delete cascade,
  kind text not null check (kind in ('database','storage','hosting')),
  provider text not null check (provider in ('supabase','vercel','other')),
  project_name text not null check (length(btrim(project_name)) between 2 and 80),
  project_ref text check (project_ref ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
  team text check (team ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  region text check (region ~ '^[a-z0-9-]{2,40}$'),
  dashboard_url text check (dashboard_url ~ '^https://[a-z0-9.-]+(/[^\s?#@]*)?$'),
  note text not null default '' check (length(note) <= 300),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_integrations_place_check check (case provider
    when 'supabase' then kind in ('database','storage') and project_ref is not null and project_ref ~ '^[a-z0-9]{20}$'
    when 'vercel' then kind = 'hosting' and project_ref is not null and team is not null
    else dashboard_url is not null end),
  constraint product_integrations_no_secret_check check (
    concat_ws(' ', project_name, project_ref, dashboard_url, note) !~* '(postgres(ql)?://|password\s*[:=]|sb_secret_|sbp_|service_role|eyJ[A-Za-z0-9_-]{10,}|secret\s*[:=]|token\s*[:=])')
);
create unique index if not exists product_integrations_once_idx on public.product_integrations(product_id, kind, provider, coalesce(project_ref, dashboard_url));
alter table public.product_integrations enable row level security;
revoke all on table public.product_integrations from public, anon, authenticated;
grant select on table public.product_integrations to service_role;

-- Acadamix uses the shared RADX project and the radx-os site. Links of other products are added in the Control Center.
insert into public.product_integrations(product_id, kind, provider, project_name, project_ref, team, region)
select p.id, x.kind, x.provider, x.name, x.ref, x.team, x.region from public.release_products p,
 (values ('database','supabase','Smart','rofbsjdsxqwbccnoyvyp',null,'ap-south-1'), ('storage','supabase','Smart','rofbsjdsxqwbccnoyvyp',null,'ap-south-1'),
         ('hosting','vercel','radx-os','radx-os','roshanjanu26143-5842s-projects',null)) as x(kind, provider, name, ref, team, region)
where p.slug = 'acadamix' and not exists (select 1 from public.product_integrations i where i.product_id = p.id);

create or replace function public.cc_product_integrations(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_product public.release_products;
begin
 v := private.platform_require('connectors.read');
 select * into v_product from public.release_products where slug = lower(btrim(coalesce(p_slug, '')));
 if v_product.id is null then raise exception 'Product not found'; end if;
 return jsonb_build_object(
  'can_manage', private.platform_has_perm(v.role_code, 'products.manage'),
  'app_url', v_product.app_url,
  'items', (select coalesce(jsonb_agg(to_jsonb(i) - 'updated_by' - 'product_id' order by i.kind, i.created_at, i.id), '[]') from public.product_integrations i where i.product_id = v_product.id));
end; $$;

create or replace function public.cc_product_integration_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_product uuid; v_slug text; v_id uuid; o jsonb; n jsonb;
begin
 v := private.platform_require('products.manage'); v_reason := private.platform_need_reason(p_reason); p_params := coalesce(p_params, '{}'::jsonb);
 v_slug := lower(btrim(coalesce(p_params->>'slug', ''))); v_id := nullif(p_params->>'id', '')::uuid;
 select id into v_product from public.release_products where slug = v_slug;
 if v_product is null then raise exception 'Product not found'; end if;
 if v_id is not null then
  select to_jsonb(i) - 'updated_by' into o from public.product_integrations i where i.id = v_id and i.product_id = v_product for update;
  if o is null then raise exception 'This link no longer exists'; end if;
 end if;
 if p_action = 'save' then
  if v_id is null then
   insert into public.product_integrations(product_id, kind, provider, project_name, project_ref, team, region, dashboard_url, note, updated_by)
   values (v_product, p_params->>'kind', p_params->>'provider', btrim(p_params->>'project_name'), nullif(btrim(p_params->>'project_ref'), ''), nullif(btrim(p_params->>'team'), ''),
     nullif(btrim(p_params->>'region'), ''), nullif(btrim(p_params->>'dashboard_url'), ''), coalesce(btrim(p_params->>'note'), ''), v.user_id)
   returning to_jsonb(product_integrations.*) - 'updated_by' into n;
  else
   -- The kind never changes: a database link stays a database link.
   update public.product_integrations i set provider = p_params->>'provider', project_name = btrim(p_params->>'project_name'), project_ref = nullif(btrim(p_params->>'project_ref'), ''),
     team = nullif(btrim(p_params->>'team'), ''), region = nullif(btrim(p_params->>'region'), ''), dashboard_url = nullif(btrim(p_params->>'dashboard_url'), ''),
     note = coalesce(btrim(p_params->>'note'), ''), updated_by = v.user_id, updated_at = now()
   where i.id = v_id returning to_jsonb(i) - 'updated_by' into n;
  end if;
 elsif p_action = 'remove' then
  if v_id is null then raise exception 'This link no longer exists'; end if;
  delete from public.product_integrations where id = v_id;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'product.integration_'||p_action, 'product', v_slug, null, o, n, v_reason);
 return coalesce(n, jsonb_build_object('removed', true));
exception
 when check_violation or not_null_violation then raise exception 'Check the values: a Supabase project ID has 20 lower-case letters and digits, Vercel needs the project and team name, a dashboard link starts with https://, and passwords or keys are never stored here.';
 when unique_violation then raise exception 'This project is already linked to the product';
end; $$;

-- Totals of the project this database runs in. Other projects are asked through the Supabase Management API by the Edge Function.
create or replace function public.product_internal_usage()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('database_bytes', pg_database_size(current_database()), 'version', current_setting('server_version'),
  'tables', (select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog','information_schema','auth','storage','realtime','vault','extensions','graphql','cron','net','supabase_migrations','supabase_functions')),
  'buckets', (select count(*) from storage.buckets),
  'files', (select count(*) from storage.objects),
  'file_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects));
$$;

revoke all on function public.cc_product_integrations(text) from public, anon, authenticated;
revoke all on function public.cc_product_integration_action(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.product_internal_usage() from public, anon, authenticated;
grant execute on function public.cc_product_integrations(text) to authenticated;
grant execute on function public.cc_product_integration_action(text, jsonb, text) to authenticated;
grant execute on function public.product_internal_usage() to service_role;
