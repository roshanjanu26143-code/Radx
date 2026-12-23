-- RADX product registry: RADX is the parent company, Acadamix is its first product, more will follow.
-- One registry for the whole platform: public.release_products (already used by releases, downloads, the update check
-- and the public website) gains the fields the Control Center needs. No new product table, no school table changed.
--
-- Rules enforced here:
--  * only an active, MFA-verified admin holding products.manage (Super Owner by default) can add or change a product;
--  * a new product is created hidden from the public website (is_public = false) and "in development";
--  * products are never deleted (releases and download history point at them); they are retired instead;
--  * every change is written to the hash-chained platform audit log with a reason.

------------------------------------------------------------------------------
-- 1. Registry columns
------------------------------------------------------------------------------
alter table public.release_products add column if not exists status text not null default 'in_development';
alter table public.release_products add column if not exists app_url text;
alter table public.release_products add column if not exists customer_label text not null default 'Customers';
alter table public.release_products add column if not exists accent_color text;
alter table public.release_products add column if not exists launched_at date;

do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'release_products_status_check') then
  alter table public.release_products add constraint release_products_status_check check (status in ('live','in_development','planned','retired'));
 end if;
 if not exists (select 1 from pg_constraint where conname = 'release_products_app_url_check') then
  alter table public.release_products add constraint release_products_app_url_check check (app_url is null or app_url ~ '^https://[a-z0-9.-]+(:[0-9]+)?(/[^\s]*)?$');
 end if;
 if not exists (select 1 from pg_constraint where conname = 'release_products_customer_label_check') then
  alter table public.release_products add constraint release_products_customer_label_check check (length(btrim(customer_label)) between 2 and 40);
 end if;
 if not exists (select 1 from pg_constraint where conname = 'release_products_accent_color_check') then
  alter table public.release_products add constraint release_products_accent_color_check check (accent_color is null or accent_color ~ '^#[0-9a-fA-F]{6}$');
 end if;
end $$;

-- Acadamix is the live product. Only fills values that were never set, so later edits are kept.
update public.release_products set status = 'live', customer_label = 'Schools',
  app_url = coalesce(app_url, 'https://radx-os.vercel.app')
 where slug = 'acadamix' and status = 'in_development';

------------------------------------------------------------------------------
-- 2. Permission
------------------------------------------------------------------------------
insert into public.platform_permissions(code, module, description, is_sensitive) values
 ('products.manage','Products','Add RADX products and change their name, status and links',true)
on conflict (code) do nothing;
-- Only the Super Owner holds it by default (super_owner holds every permission).

------------------------------------------------------------------------------
-- 3. Control Center functions
------------------------------------------------------------------------------
-- Any active admin can see the product list (it drives the product switcher); customer numbers come from each
-- product's own records. Only Acadamix has customer records today; other products report null, never a made-up number.
create or replace function public.cc_products()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require(null);
 return jsonb_build_object(
  'can_manage', private.platform_has_perm(v.role_code, 'products.manage'),
  'products', (select coalesce(jsonb_agg(jsonb_build_object(
     'id', p.id, 'slug', p.slug, 'name', p.name, 'tagline', p.tagline, 'status', p.status, 'app_url', p.app_url,
     'customer_label', p.customer_label, 'accent_color', p.accent_color, 'launched_at', p.launched_at, 'is_public', p.is_public,
     'sort_order', p.sort_order, 'created_at', p.created_at, 'updated_at', p.updated_at,
     'customers', case p.slug when 'acadamix' then (select jsonb_build_object('total', count(*),
         'active', count(*) filter (where t.account_status = 'active' and t.plan_status in ('active','trial')),
         'suspended', count(*) filter (where t.account_status = 'suspended')) from public.school_tenants t) else null end,
     'latest_release', (select r.version from public.app_releases r where r.product_id = p.id and r.status = 'published' and r.channel = 'stable' order by r.version_key desc limit 1),
     'releases_published', (select count(*) from public.app_releases r where r.product_id = p.id and r.status = 'published'),
     'downloads_30d', (select coalesce(sum(d.total), 0) from public.release_download_daily d where d.product_id = p.id and d.outcome = 'started' and d.day > current_date - 30)
    ) order by p.sort_order, p.created_at), '[]') from public.release_products p));
end; $$;

create or replace function public.cc_product_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; o jsonb; n jsonb; v_slug text;
begin
 v := private.platform_require('products.manage'); v_reason := private.platform_need_reason(p_reason); p_params := coalesce(p_params, '{}'::jsonb);
 v_slug := lower(btrim(coalesce(p_params->>'slug', '')));
 if p_action = 'create' then
  if exists (select 1 from public.release_products where slug = v_slug) then raise exception 'A product with the address name "%" already exists', v_slug; end if;
  insert into public.release_products(slug, name, tagline, status, app_url, customer_label, accent_color, is_public, sort_order, updated_by)
  values (v_slug, btrim(p_params->>'name'), coalesce(btrim(p_params->>'tagline'), ''),
          coalesce(p_params->>'status', 'in_development'), nullif(btrim(coalesce(p_params->>'app_url', '')), ''),
          coalesce(nullif(btrim(coalesce(p_params->>'customer_label', '')), ''), 'Customers'), nullif(btrim(coalesce(p_params->>'accent_color', '')), ''),
          false, coalesce((select max(sort_order) + 1 from public.release_products), 0), v.user_id)
  returning to_jsonb(release_products.*) - 'updated_by' into n;
 elsif p_action = 'update' then
  select to_jsonb(x) - 'updated_by' into o from public.release_products x where x.slug = v_slug for update;
  if o is null then raise exception 'Product not found'; end if;
  if v_slug = 'acadamix' and p_params->>'status' = 'retired' then raise exception 'Acadamix has live schools and cannot be retired here'; end if;
  update public.release_products x set
    name = coalesce(btrim(p_params->>'name'), x.name),
    tagline = coalesce(btrim(p_params->>'tagline'), x.tagline),
    status = coalesce(p_params->>'status', x.status),
    app_url = case when p_params ? 'app_url' then nullif(btrim(coalesce(p_params->>'app_url', '')), '') else x.app_url end,
    customer_label = coalesce(nullif(btrim(coalesce(p_params->>'customer_label', '')), ''), x.customer_label),
    accent_color = case when p_params ? 'accent_color' then nullif(btrim(coalesce(p_params->>'accent_color', '')), '') else x.accent_color end,
    launched_at = case when p_params ? 'launched_at' then nullif(p_params->>'launched_at', '')::date else x.launched_at end,
    -- A retired product disappears from the public website.
    is_public = case when coalesce(p_params->>'status', x.status) = 'retired' then false else x.is_public end,
    updated_by = v.user_id, updated_at = now()
  where x.slug = v_slug returning to_jsonb(x) - 'updated_by' into n;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'product.'||p_action, 'product', v_slug, null, o, n, v_reason);
 return n;
exception
 when check_violation then raise exception 'Check the values: the address name uses lower-case letters, digits and dashes (and cannot be a reserved website word), the app link starts with https://, and the colour looks like #2563eb.';
 when unique_violation then raise exception 'A product with the address name "%" already exists', v_slug;
end; $$;

revoke all on function public.cc_products() from public, anon, authenticated;
revoke all on function public.cc_product_action(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.cc_products() to authenticated;
grant execute on function public.cc_product_action(text, jsonb, text) to authenticated;
