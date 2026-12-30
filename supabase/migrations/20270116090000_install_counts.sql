-- How many devices installed each product from its web address, for RADX Control Center, Products.
-- Daily totals for each kind of device only: no name, address or identifier. A removed app is not subtracted, because a
-- browser does not report that. Applying it again changes nothing.
create table if not exists public.release_install_daily (
  day date not null,
  product_id uuid not null references public.release_products(id) on delete cascade,
  platform text not null check (platform in ('windows','mac','linux','chromeos','android','ios')),
  total integer not null default 0,
  primary key (day, product_id, platform)
);
alter table public.release_install_daily enable row level security;
revoke all on table public.release_install_daily from anon, authenticated;

-- Called by the radx-site function only. False for an unknown product or device.
create or replace function public.release_record_install(p_product text, p_platform text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 select id into v_id from public.release_products where slug = p_product and status = 'live' and install_url is not null;
 if v_id is null or p_platform is null or p_platform not in ('windows','mac','linux','chromeos','android','ios') then return false; end if;
 insert into public.release_install_daily as i (day, product_id, platform, total) values ((now() at time zone 'Asia/Kolkata')::date, v_id, p_platform, 1)
 on conflict (day, product_id, platform) do update set total = i.total + 1;
 return true;
end; $$;
revoke all on function public.release_record_install(text, text) from public, anon, authenticated;
grant execute on function public.release_record_install(text, text) to service_role;

-- The same function as before, with the installations.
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
     'install_url', p.install_url, 'install_platforms', p.install_platforms,
     'sort_order', p.sort_order, 'created_at', p.created_at, 'updated_at', p.updated_at,
     'customers', case p.slug when 'acadamix' then (select jsonb_build_object('total', count(*),
         'active', count(*) filter (where t.account_status = 'active' and t.plan_status in ('active','trial')),
         'suspended', count(*) filter (where t.account_status = 'suspended')) from public.school_tenants t) else null end,
     'latest_release', (select r.version from public.app_releases r where r.product_id = p.id and r.status = 'published' and r.channel = 'stable' order by r.version_key desc limit 1),
     'releases_published', (select count(*) from public.app_releases r where r.product_id = p.id and r.status = 'published'),
     'downloads_30d', (select coalesce(sum(d.total), 0) from public.release_download_daily d where d.product_id = p.id and d.outcome = 'started' and d.day > current_date - 30),
     'installs', (select jsonb_build_object('total', coalesce(sum(i.total), 0), 'last_30d', coalesce(sum(i.total) filter (where i.day > (now() at time zone 'Asia/Kolkata')::date - 30), 0), 'since', min(i.day),
         'by_platform', (select coalesce(jsonb_object_agg(g.platform, g.n), '{}') from (select x.platform, sum(x.total) n from public.release_install_daily x where x.product_id = p.id group by x.platform) g))
       from public.release_install_daily i where i.product_id = p.id)
    ) order by p.sort_order, p.created_at), '[]') from public.release_products p));
end; $$;
