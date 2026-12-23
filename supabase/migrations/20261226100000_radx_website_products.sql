-- RADX is the company, RADX Acadamix is its first product. This makes the public website and the installers work for any
-- number of products. public.release_products is the one list of RADX products (Control Center adds to it).
-- Applying it again changes nothing.

------------------------------------------------------------------------------
-- 1. Every product has its own address on the website: /<slug>
------------------------------------------------------------------------------
do $$ begin
 if not exists (select 1 from pg_constraint where conrelid = 'public.release_products'::regclass and conname = 'release_products_slug_reserved') then
  alter table public.release_products add constraint release_products_slug_reserved check (slug not in
   ('about','api','content','download','downloads','get','home','news','plans','privacy','product','products','release-notes','robots','screens','sitemap','support','terms','versions'));
 end if;
end $$;

-- A product page has the same key as the product.
alter table public.website_pages drop constraint if exists website_pages_key_check;
alter table public.website_pages add constraint website_pages_key_check check (key ~ '^[a-z][a-z0-9_-]{1,40}$');

-- A new product gets an unpublished page to write in Website Content. Until it is published, the website uses the
-- summary and the features of the product.
create or replace function private.website_product_page()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 insert into public.website_pages(key, sort_order, title, description, draft) values (new.slug, 100 + new.sort_order, left(new.name, 113)||' | RADX', left(new.summary, 320),
  jsonb_build_object('hero', jsonb_build_object('title', new.name, 'lead', new.summary),
   'overview', jsonb_build_object('title', '', 'body', ''), 'capabilities', '[]'::jsonb, 'benefits', '[]'::jsonb,
   'security', jsonb_build_object('title', '', 'body', '', 'points', '[]'::jsonb),
   'explorer', jsonb_build_object('title', 'What it does', 'body', 'Choose an area to see what is in it. Anything not released yet is marked.')))
 on conflict (key) do nothing;
 return new;
end; $$;
revoke all on function private.website_product_page() from public, anon, authenticated;
create or replace trigger website_product_page after insert on public.release_products for each row execute function private.website_product_page();

------------------------------------------------------------------------------
-- 2. The installer is named after its product (it was always RADX-Acadamix)
------------------------------------------------------------------------------
create or replace function public.release_internal_set_file(p_release_id uuid, p_admin uuid, p_ip text, p_ua text, p_file jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.app_releases; e text;
begin
 select email into e from public.platform_admins where user_id = p_admin and status = 'active' and role_code = 'super_owner';
 if e is null then raise exception 'forbidden:releases.manage' using errcode = '42501'; end if;
 update public.app_releases a set file_path = p_file->>'path', file_name = coalesce(nullif(btrim(regexp_replace(p.name, '[^A-Za-z0-9]+', '-', 'g'), '-'), ''), p.slug)||'-'||a.version||'-Setup.exe', file_size = (p_file->>'size')::bigint, sha256 = p_file->>'sha256', file_version = p_file->>'version',
  update_signature = p_file->>'update_signature', update_signature_ok = coalesce((p_file->>'update_signature_ok')::boolean, false), signature_status = p_file->>'signature_status', signature_subject = left(p_file->>'signature_subject', 200), file_verified_at = now()
 from public.release_products p
 where p.id = a.product_id and a.id = p_release_id and a.status in ('draft','testing') and a.published_at is null returning a.* into r;
 if r.id is null then raise exception 'The installer of this release is locked'; end if;
 perform private.platform_security_audit(p_admin, e, 'release.installer_verified', 'app_release', r.id::text, jsonb_build_object('version', r.version, 'sha256', r.sha256, 'size', r.file_size, 'signature', r.signature_status, 'update_signature_ok', r.update_signature_ok, 'file_version', r.file_version), 'success', p_ip, p_ua);
end; $$;
revoke all on function public.release_internal_set_file(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.release_internal_set_file(uuid, uuid, text, text, jsonb) to service_role;

------------------------------------------------------------------------------
-- 3. Content: the home page presents the company, the school texts move to the Acadamix page.
--    Texts that RADX has edited are moved as they are. A shared text is only replaced while it is still the first one.
------------------------------------------------------------------------------
create or replace function pg_temp.swap(c jsonb, path text[], old text, new text) returns jsonb language sql immutable as $$
 select case when c #>> path = old then jsonb_set(c, path, to_jsonb(new)) else c end;
$$;
create or replace function pg_temp.company_home(h jsonb) returns jsonb language sql immutable as $$
 select pg_temp.swap(h - array['capabilities','security','subscription'], '{hero,lead}',
   'RADX builds software that keeps an organisation’s people, places and records in one system. Our first product, RADX Acadamix, runs the whole school day.',
   'RADX is a software company. Every product we make keeps one kind of organisation’s people, places and records in one system.')
  || $j${
   "overview": {"title": "One company, a product for each field", "body": "A school does not work like a shop or a clinic. RADX makes a separate product for each kind of organisation, and builds them all to the same standard."},
   "products": {"title": "Our products", "body": "Each product has its own page, downloads and version history. New products appear here when RADX announces them."},
   "benefits": [
    {"title": "One record, used everywhere", "text": "Information is entered once. Every part of the product works from the same record."},
    {"title": "People decide", "text": "AI can suggest and draft. A person confirms anything that changes a record."},
    {"title": "Official downloads only", "text": "Installers come from RADX, with a published checksum and release notes for every version."}]}$j$::jsonb
$$;

create or replace function pg_temp.shared(c jsonb) returns jsonb language sql immutable as $$
 select pg_temp.swap(pg_temp.swap(pg_temp.swap(pg_temp.swap(pg_temp.swap(pg_temp.swap(c,
  '{title}', 'Download RADX Acadamix', 'Download centre'),
  '{description}', 'Get the official RADX Acadamix desktop application for Windows.', 'Official RADX applications for Windows, straight from RADX.'),
  '{installation,0,text}', 'Open the Download page and choose “Download for Windows”. The file name starts with RADX-Acadamix and ends with .exe.', 'Open the Download page and choose “Download for Windows” next to your product. The file name starts with the name of the product and ends with .exe.'),
  '{sections,2,title}', 'Our products', 'Our company and our products'),
  '{sections,2,body}', 'RADX Acadamix is our school-management application. More products will be listed here when they are ready to use.', 'RADX is the company behind every product on this website. RADX Acadamix, for schools, is the first. Each product has its own page, downloads and version history.'),
  '{lead}', 'This page is about the RADX website and the download centre. Data inside RADX Acadamix belongs to your school.', 'This page is about the RADX website and the download centre. Data inside a RADX product belongs to the organisation that uses it.');
$$;
create or replace function pg_temp.shared_title(t text) returns text language sql immutable as $$
 select case t when 'Download RADX Acadamix for Windows' then 'Download centre | RADX'
  when 'Get the official RADX Acadamix desktop application for Windows, with version details, release notes and checksums.' then 'Official RADX applications for Windows, with version details, release notes and checksums.'
  when 'Install RADX Acadamix, check system requirements, solve common problems and contact the RADX team.' then 'Install a RADX application, check system requirements, solve common problems and contact the RADX team.' else t end;
$$;

do $$ declare h public.website_pages; a public.website_pages; begin
 select * into h from public.website_pages where key = 'home' for update; select * into a from public.website_pages where key = 'acadamix' for update;
 if h.key is null or a.key is null or not (h.draft ? 'capabilities') or h.draft ? 'products' then return; end if;
 update public.website_pages set draft = (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(h.draft) x(k, v) where k in ('overview','capabilities','benefits','security','subscription')) || a.draft,
  published = case when a.published is not null and h.published is not null then (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(h.published) x(k, v) where k in ('overview','capabilities','benefits','security','subscription')) || a.published else a.published end
 where key = 'acadamix';
 update public.website_pages set draft = pg_temp.company_home(h.draft), published = case when h.published is not null then pg_temp.company_home(h.published) end,
  title = replace(h.title, 'RADX | Smarter technology for a better-connected world', 'RADX | Software for schools and other organisations'),
  published_title = replace(h.published_title, 'RADX | Smarter technology for a better-connected world', 'RADX | Software for schools and other organisations'),
  description = replace(h.description, 'RADX makes software for organisations. RADX Acadamix is a school-management application for Windows: admissions, timetables, exams, attendance, fees and transport.', 'RADX is a software company with a separate product for each kind of organisation. The first is RADX Acadamix, for schools.'),
  published_description = replace(h.published_description, 'RADX makes software for organisations. RADX Acadamix is a school-management application for Windows: admissions, timetables, exams, attendance, fees and transport.', 'RADX is a software company with a separate product for each kind of organisation. The first is RADX Acadamix, for schools.')
 where key = 'home';

 -- Pages that every product shares.
 update public.website_pages p set draft = pg_temp.shared(p.draft), published = pg_temp.shared(p.published),
  title = pg_temp.shared_title(p.title), published_title = pg_temp.shared_title(p.published_title), description = pg_temp.shared_title(p.description), published_description = pg_temp.shared_title(p.published_description)
 where p.key in ('download','support','about','privacy');

 -- The change is a new revision, so the earlier texts can be brought back.
 update public.website_pages p set revision = p.revision + 1, published_at = now() where p.published is not null and p.key in ('home','acadamix','download','support','about','privacy')
  and p.published is distinct from (select r.content from public.website_page_revisions r where r.page_key = p.key and r.revision = p.revision);
 insert into public.website_page_revisions(page_key, revision, title, description, content) select key, revision, published_title, published_description, published from public.website_pages where published is not null on conflict do nothing;
end $$;
