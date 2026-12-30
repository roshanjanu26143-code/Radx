-- Install a RADX product on any device from its own web address: Windows, Mac, Linux, Android and iPhone or iPad.
-- The browser installs the web app, so there is no file, no key and no certificate. The Windows installer (.exe) stays
-- a separate, optional download with its own releases.
-- The address and the devices are set for each product in RADX Control Center, Products. Applying it again changes nothing.

alter table public.release_products add column if not exists install_url text;
alter table public.release_products add column if not exists install_platforms text[] not null default '{}';
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'release_products_install_url_check') then
  alter table public.release_products add constraint release_products_install_url_check check (install_url is null or install_url ~ '^https://[a-z0-9.-]+(:[0-9]+)?(/[^\s]*)?$');
 end if;
 if not exists (select 1 from pg_constraint where conname = 'release_products_install_platforms_check') then
  alter table public.release_products add constraint release_products_install_platforms_check check (install_platforms <@ array['windows','mac','linux','android','ios']);
  -- Only the first time, so that a later choice in Control Center is kept.
  update public.release_products set install_url = 'https://radx-os.vercel.app/install', install_platforms = array['windows','mac','linux','android','ios'] where slug = 'acadamix';
 end if;
end $$;

-- The same functions as before, with the two new fields.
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
    install_url = case when p_params ? 'install_url' then nullif(btrim(coalesce(p_params->>'install_url', '')), '') else x.install_url end,
    install_platforms = case when p_params ? 'install_platforms' then array(select jsonb_array_elements_text(p_params->'install_platforms')) else x.install_platforms end,
    launched_at = case when p_params ? 'launched_at' then nullif(p_params->>'launched_at', '')::date else x.launched_at end,
    -- A retired product disappears from the public website.
    is_public = case when coalesce(p_params->>'status', x.status) = 'retired' then false else x.is_public end,
    updated_by = v.user_id, updated_at = now()
  where x.slug = v_slug returning to_jsonb(x) - 'updated_by' into n;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'product.'||p_action, 'product', v_slug, null, o, n, v_reason);
 return n;
exception
 when check_violation then raise exception 'Check the values: the address name uses lower-case letters, digits and dashes (and cannot be a reserved website word), the app and install links start with https://, the devices are known ones, and the colour looks like #2563eb.';
 when unique_violation then raise exception 'A product with the address name "%" already exists', v_slug;
end; $$;

create or replace function public.release_public_list()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'channels', (select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'description', c.description) order by c.sort_order) from public.release_channels c where c.is_public),
  'products', (select coalesce(jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'tagline', p.tagline, 'summary', p.summary, 'features', p.features,
     'install', case when p.install_url is not null and cardinality(p.install_platforms) > 0 and p.status = 'live' then jsonb_build_object('url', p.install_url, 'platforms', p.install_platforms) end,
     'latest', (select private.release_public_json(l) from private.release_latest(p.id, array['stable']) l where l.id is not null),
     'releases', (select coalesce(jsonb_agg(private.release_public_json(r) order by r.version_key desc), '[]') from public.app_releases r join public.release_channels c on c.code = r.channel and c.is_public where r.product_id = p.id and r.status in ('published','deprecated'))
    ) order by p.sort_order), '[]') from public.release_products p where p.is_public));
$$;

------------------------------------------------------------------------------
-- Website texts that said "Windows only". A text that RADX has changed in the meantime is left alone.
------------------------------------------------------------------------------
create or replace function pg_temp.swap(p_key text, p_path text[], p_old text, p_new jsonb) returns void language plpgsql as $$
begin
 update public.website_pages set draft = jsonb_set(draft, p_path, p_new) where key = p_key and draft #>> p_path = p_old;
 update public.website_pages set published = jsonb_set(published, p_path, p_new) where key = p_key and published #>> p_path = p_old;
end; $$;
create temp table before_texts on commit drop as select key, published, published_title, published_description from public.website_pages;

select pg_temp.swap('support', '{faq,0,a}', 'No. The desktop application is for Windows computers only.', '"Yes. Open the Download page on that device and choose Install. It is the same app everywhere, with the same sign-in."');
select pg_temp.swap('support', '{faq,2,a}', 'The app tells you when a new version is available, and you choose when to install it. RADX marks an update as required only for a security or compatibility reason.', '"The installed app always opens the newest version, so there is nothing to do. Only the separate Windows installer asks before it updates."');
select pg_temp.swap('support', '{installation,0,title}', 'Download the installer', '"Open the Download page"');
select pg_temp.swap('support', '{installation,0,text}', 'Open the Download page and choose “Download for Windows” next to your product. The file name starts with the name of the product and ends with .exe.', '"Use the computer, phone or tablet that should have the app, and choose Install next to your product."');
select pg_temp.swap('support', '{installation,1,title}', 'Check the publisher', '"Choose Install"');
select pg_temp.swap('support', '{installation,1,text}', 'Open the file. Windows shows the publisher’s name. If Windows shows a warning or an unknown publisher on a Stable release, stop and contact support.', '"The page knows your device. In Chrome and Edge one button installs the app. In Safari on a Mac, iPhone or iPad the page shows the two steps."');
select pg_temp.swap('support', '{installation,2,title}', 'Follow the steps', '"Open the app"');
select pg_temp.swap('support', '{installation,2,text}', 'Choose the folder and whether you want a desktop shortcut. The app is added to the Start menu.', '"It is in the Start menu, the Dock, the list of apps or on the home screen, like every other app."');
select pg_temp.swap('support', '{requirements,0,label}', 'Computer', '"Device"');
select pg_temp.swap('support', '{requirements,0,value}', 'Windows desktop or laptop, 64-bit (x64)', '"Windows, Mac or Linux computer, Android phone or tablet, iPhone or iPad. The management pages need a computer or tablet screen to work comfortably."');
select pg_temp.swap('support', '{requirements,1,label}', 'Windows version', '"Browser for installing"');
select pg_temp.swap('support', '{requirements,1,value}', 'Shown for each version on the Download page', '"Chrome or Edge on Windows, Linux, Mac and Android. Safari on a Mac with macOS Sonoma or newer, and on iPhone and iPad."');
select pg_temp.swap('support', '{requirements,3,value}', 'About 500 MB free', '"A few MB. The separate Windows installer needs about 500 MB."');
select pg_temp.swap('support', '{requirements,5,label}', 'Microsoft Edge WebView2', '"Microsoft Edge WebView2 (Windows installer only)"');
select pg_temp.swap('download', '{description}', 'Official RADX applications for Windows, straight from RADX.', '"Install RADX apps on your computer, phone or tablet, straight from RADX."');
select pg_temp.swap('acadamix', '{hero,lead}', 'School management in one Windows application, from the first admission form to the last exam seat.', '"School management in one application, from the first admission form to the last exam seat. For Windows, Mac, Linux, phones and tablets."');
update public.website_pages set description = 'Install RADX apps on Windows, Mac, Linux, Android, iPhone and iPad.', published_description = case when published is null then published_description else 'Install RADX apps on Windows, Mac, Linux, Android, iPhone and iPad.' end
 where key = 'download' and description = 'Official RADX applications for Windows, with version details, release notes and checksums.';
update public.website_pages set title = 'RADX Acadamix | School-management software', published_title = case when published is null then published_title else 'RADX Acadamix | School-management software' end
 where key = 'acadamix' and title = 'RADX Acadamix | School-management software for Windows';
update public.website_pages set description = replace(description, ' for Windows.', '.'), published_description = replace(published_description, ' for Windows.', '.')
 where key = 'acadamix' and description like '%school-management application for Windows.';
update public.release_products set updated_at = now(), summary = replace(summary, 'in one Windows application:', 'in one application:') where slug = 'acadamix' and summary like 'School management in one Windows application:%';

-- Every changed page gets a revision, so that the earlier text can be restored in Control Center.
with changed as (
 update public.website_pages p set revision = p.revision + 1, published_at = now() from before_texts b
  where b.key = p.key and p.published is not null and (b.published, b.published_title, b.published_description) is distinct from (p.published, p.published_title, p.published_description)
 returning p.key, p.revision, p.published_title, p.published_description, p.published)
insert into public.website_page_revisions(page_key, revision, title, description, content) select * from changed;
