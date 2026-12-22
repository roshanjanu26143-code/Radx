-- RADX official website, part 2: editable content, settings, media and the public contact form.
-- Content is edited in RADX Control Center (Website & Application Releases). Drafts are never returned to the website.

create table if not exists public.website_pages (
  key text primary key check (key ~ '^[a-z][a-z_]{1,30}$'),
  sort_order integer not null default 0,
  title text not null check (length(title) between 3 and 120),
  description text not null default '' check (length(description) <= 320),
  draft jsonb not null check (jsonb_typeof(draft) = 'object' and length(draft::text) < 100000),
  published jsonb,
  published_title text,
  published_description text,
  revision integer not null default 0,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  published_by uuid,
  published_at timestamptz
);
create table if not exists public.website_page_revisions (
  page_key text not null references public.website_pages(key) on delete cascade,
  revision integer not null,
  title text not null,
  description text not null,
  content jsonb not null,
  published_by uuid,
  published_at timestamptz not null default now(),
  primary key (page_key, revision)
);
create table if not exists public.website_settings (
  id boolean primary key default true check (id),
  site_url text check (site_url ~ '^https://[a-z0-9.-]+$'),
  company_name text not null default 'RADX' check (length(btrim(company_name)) between 2 and 80),
  tagline text not null default 'Intelligent Technology. Simplified Management.' check (length(tagline) <= 160),
  support_email text check (support_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  support_phone text check (length(support_phone) <= 40),
  address text check (length(address) <= 400),
  notice text not null default '' check (length(notice) <= 240),
  contact_enabled boolean not null default true,
  indexing_enabled boolean not null default false,
  show_plans boolean not null default true,
  update_public_key text check (length(update_public_key) between 40 and 400),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.website_settings(id, support_email) select true, s.support_email from public.platform_settings s on conflict do nothing;
insert into public.website_settings(id) values (true) on conflict do nothing;

create table if not exists public.website_media (
  path text primary key,
  label text not null default '' check (length(label) <= 120),
  size bigint,
  mime_type text,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
 foreach t in array array['website_pages','website_page_revisions','website_settings','website_media'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on table public.%I from anon, authenticated', t);
 end loop;
end $$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('radx-website', 'radx-website', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

-- Website messages arrive in Control Center > Requests, next to requests from schools.
do $$ declare c text; begin
 select conname into c from pg_constraint where conrelid = 'public.platform_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%technical_support%' and pg_get_constraintdef(oid) not like '%website_contact%';
 if c is not null then
  execute format('alter table public.platform_requests drop constraint %I', c);
  alter table public.platform_requests add constraint platform_requests_category_check check (category in ('school_registration','profile_change','subscription_upgrade','storage_extension','account_recovery','technical_support','platform_access','feature_request','other','website_contact'));
 end if;
end $$;

create or replace function public.website_contact(p_name text, p_email text, p_topic text, p_message text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_no text;
begin
 if not (select contact_enabled from public.website_settings where id) then raise exception 'contact_closed'; end if;
 if length(btrim(coalesce(p_name,''))) not between 2 and 120 or coalesce(p_email,'') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(p_email) > 200 or length(btrim(coalesce(p_message,''))) not between 10 and 4000 then raise exception 'invalid_message'; end if;
 insert into public.platform_requests(request_no, category, title, description, priority, submitted_by_email)
 values (private.new_request_token('WEB'), 'website_contact', left('Website: '||coalesce(nullif(btrim(p_topic),''),'Message')||' from '||btrim(p_name),160), btrim(p_message), 'normal', lower(btrim(p_email))) returning request_no into v_no;
 return v_no;
end; $$;

-- Published content only.
create or replace function public.website_public()
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'settings', (select to_jsonb(s) - array['id','updated_by','updated_at','update_public_key'] from public.website_settings s where s.id),
  'pages', (select coalesce(jsonb_object_agg(p.key, jsonb_build_object('title', p.published_title, 'description', p.published_description, 'content', p.published, 'updated_at', p.published_at)), '{}') from public.website_pages p where p.published is not null),
  'plans', case when (select show_plans from public.website_settings where id) then public.get_published_plans(null) end) || public.release_public_list();
$$;

create or replace function public.cc_website()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('website.read');
 return jsonb_build_object('can_manage', private.platform_has_perm(v.role_code, 'website.manage'), 'is_owner', v.role_code = 'super_owner',
  'settings', (select to_jsonb(s) - array['id','updated_by'] from public.website_settings s where s.id),
  'pages', (select jsonb_agg(to_jsonb(p) - array['updated_by','published_by'] || jsonb_build_object('has_changes', (p.draft, p.title, p.description) is distinct from (p.published, p.published_title, p.published_description),
     'revisions', (select coalesce(jsonb_agg(jsonb_build_object('revision', r.revision, 'published_at', r.published_at, 'by', (select a.email from public.platform_admins a where a.user_id = r.published_by)) order by r.revision desc), '[]') from public.website_page_revisions r where r.page_key = p.key)) order by p.sort_order) from public.website_pages p),
  'products', (select jsonb_agg(to_jsonb(p) - 'updated_by' order by p.sort_order) from public.release_products p),
  'media', (select coalesce(jsonb_agg(to_jsonb(m) - 'uploaded_by' order by m.created_at desc), '[]') from public.website_media m));
end; $$;

create or replace function public.cc_website_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; o jsonb; n jsonb; p public.website_pages; rv public.website_page_revisions; v_target text;
begin
 v := private.platform_require('website.manage'); v_reason := private.platform_need_reason(p_reason); p_params := coalesce(p_params, '{}'::jsonb);
 if p_action in ('page_save','page_publish','page_restore') then
  v_target := p_params->>'key'; select * into p from public.website_pages where key = v_target for update;
  if p.key is null then raise exception 'Page not found'; end if;
  o := jsonb_build_object('revision', p.revision, 'title', p.title);
  if p_action = 'page_save' then
   if jsonb_typeof(p_params->'content') is distinct from 'object' then raise exception 'Page content is missing'; end if;
   update public.website_pages set title = btrim(p_params->>'title'), description = btrim(coalesce(p_params->>'description','')), draft = p_params->'content', updated_by = v.user_id, updated_at = now() where key = p.key;
  elsif p_action = 'page_publish' then
   update public.website_pages set published = draft, published_title = title, published_description = description, revision = revision + 1, published_by = v.user_id, published_at = now() where key = p.key returning * into p;
   insert into public.website_page_revisions(page_key, revision, title, description, content, published_by) values (p.key, p.revision, p.title, p.description, p.published, v.user_id);
  else
   select * into rv from public.website_page_revisions where page_key = p.key and revision = (p_params->>'revision')::int;
   if rv.page_key is null then raise exception 'That revision was not found'; end if;
   update public.website_pages set title = rv.title, description = rv.description, draft = rv.content, updated_by = v.user_id, updated_at = now() where key = p.key;
  end if;
  select jsonb_build_object('revision', w.revision, 'title', w.title) into n from public.website_pages w where w.key = v_target;
 elsif p_action = 'product' then
  v_target := p_params->>'slug'; select to_jsonb(x) into o from public.release_products x where x.slug = v_target;
  if o is null then raise exception 'Product not found'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_params->'features','[]')) f where coalesce(f->>'status','') not in ('available','beta','coming_soon') or coalesce(btrim(f->>'title'),'') = '') then raise exception 'Every feature needs a name and a status: available, beta or coming soon'; end if;
  update public.release_products x set name = coalesce(btrim(p_params->>'name'), x.name), tagline = coalesce(btrim(p_params->>'tagline'), x.tagline), summary = coalesce(btrim(p_params->>'summary'), x.summary), features = coalesce(p_params->'features', x.features), is_public = coalesce((p_params->>'is_public')::boolean, x.is_public), updated_by = v.user_id, updated_at = now()
  where x.slug = v_target returning to_jsonb(x) into n;
 elsif p_action = 'settings' then
  v_target := 'website'; select to_jsonb(s) into o from public.website_settings s where id;
  if p_params ? 'update_public_key' and v.role_code <> 'super_owner' then raise exception 'forbidden:releases.manage' using errcode = '42501'; end if;
  update public.website_settings s set
   site_url = case when p_params ? 'site_url' then nullif(rtrim(btrim(p_params->>'site_url'),'/'),'') else site_url end, company_name = coalesce(btrim(p_params->>'company_name'), company_name), tagline = coalesce(btrim(p_params->>'tagline'), tagline),
   support_email = case when p_params ? 'support_email' then nullif(btrim(p_params->>'support_email'),'') else support_email end, support_phone = case when p_params ? 'support_phone' then nullif(btrim(p_params->>'support_phone'),'') else support_phone end,
   address = case when p_params ? 'address' then nullif(btrim(p_params->>'address'),'') else address end, notice = coalesce(btrim(p_params->>'notice'), notice), contact_enabled = coalesce((p_params->>'contact_enabled')::boolean, contact_enabled),
   indexing_enabled = coalesce((p_params->>'indexing_enabled')::boolean, indexing_enabled), show_plans = coalesce((p_params->>'show_plans')::boolean, show_plans),
   update_public_key = case when p_params ? 'update_public_key' then nullif(btrim(p_params->>'update_public_key'),'') else update_public_key end, updated_by = v.user_id, updated_at = now()
  where id returning to_jsonb(s) into n;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'website.'||p_action, 'website', v_target, null, o, n, v_reason);
 return n;
exception when check_violation then raise exception 'One of the values is too long or has the wrong format. The website address must look like https://www.example.com.';
end; $$;

create or replace function public.website_internal_media(p_admin uuid, p_path text, p_label text, p_size bigint, p_mime text, p_ip text, p_ua text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.platform_admins;
begin
 select * into a from public.platform_admins where user_id = p_admin and status = 'active';
 if a.user_id is null or not private.platform_has_perm(a.role_code, 'website.manage') then raise exception 'forbidden:website.manage' using errcode = '42501'; end if;
 insert into public.website_media(path, label, size, mime_type, uploaded_by) values (p_path, left(p_label,120), p_size, p_mime, p_admin);
 perform private.platform_security_audit(p_admin, a.email, 'website.media_added', 'website', p_path, jsonb_build_object('label', p_label, 'size', p_size), 'success', p_ip, p_ua);
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'website\_%' or p.proname in ('cc_website','cc_website_action')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'cc\_%' then 'authenticated' else 'service_role' end);
 end loop;
end $$;

------------------------------------------------------------------------------
-- First content. Everything below is edited in Control Center afterwards; applying this again changes nothing.
------------------------------------------------------------------------------
insert into public.release_products(slug, name, tagline, summary, features, sort_order) values
 ('acadamix','RADX Acadamix','Intelligent Technology. Simplified Management.','School management in one Windows application: admissions, academics, timetable, exams, attendance, transport, fees and campus planning.',
 '[{"key": "overview", "title": "Overview dashboard", "description": "Students, attendance, fees and transport for the day, on one page.", "status": "available", "points": ["Live totals from the school’s own records", "Academic, finance, transport and attendance views"], "image": "/screens/dashboard.webp"}, {"key": "admission", "title": "Admission management", "description": "Admit students and register teachers, staff, drivers and cleaners, each with their own ID number.", "status": "available", "points": ["Automatic admission and staff numbers", "Checklist of required documents for every person", "Private document storage"], "image": "/screens/documents.webp"}, {"key": "academic", "title": "Academic management", "description": "Standards, sections, subjects and higher-secondary groups, set up once and used everywhere.", "status": "available", "points": ["Subject and teacher allotment", "Marks entry and student performance", "Printable class registers"], "image": null}, {"key": "timetable", "title": "Timetable management", "description": "Generate a weekly timetable that checks teacher, room and period clashes before you publish it.", "status": "available", "points": ["Fixed events and combined limits", "Manual editing with clash warnings", "Print and download"], "image": "/screens/timetable.webp"}, {"key": "exams", "title": "Examination management", "description": "Plan exam dates, then seat every student using the real benches in your rooms.", "status": "available", "points": ["Exam schedules by standard", "Seats mixed by class, automatically or by hand", "Seat slips and invigilator charts to print"], "image": "/screens/exam-seating.webp"}, {"key": "attendance", "title": "Attendance management", "description": "Teachers scan the classroom QR code and mark attendance from a phone.", "status": "available", "points": ["Morning, afternoon and special classes", "Teachers are checked in at the same time", "Reports by class, date and student"], "image": "/screens/attendance.webp"}, {"key": "transport", "title": "Transport management", "description": "Buses, routes, stops, drivers and the students on each bus.", "status": "available", "points": ["Seat capacity checks", "Live bus position with a supported GPS device"], "image": null}, {"key": "people", "title": "Peoples management", "description": "One directory for students, teachers, staff, drivers and parents.", "status": "available", "points": ["Families grouped by phone number", "Announcements and circulars"], "image": null}, {"key": "finance", "title": "Finance management", "description": "Fee structures, collections, receipts and pending fees.", "status": "available", "points": ["Fee structures by standard", "Printable receipts", "Pending fee lists"], "image": null}, {"key": "school-design", "title": "School Design", "description": "Draw your campus once in 2D, walk through it in 3D, and use it for class rooms and exam seating.", "status": "available", "points": ["Buildings, floors, rooms and furniture to scale", "Give every section a room that fits", "Exam seating on the same plan"], "image": "/screens/school-design.webp"}, {"key": "ai", "title": "AI assistant", "description": "Ask about attendance, fees, exams or timetables in plain words. It answers from your school’s records and asks before it saves anything.", "status": "available", "points": ["Follows each user’s access rights", "Drafts circulars and records for you to confirm", "Reads school documents you add"], "image": "/screens/ai-assistant.webp"}, {"key": "notifications", "title": "Notifications", "description": "Tell parents and staff about circulars, attendance and fees.", "status": "available", "points": ["SMS through the school’s own approved sender", "Announcements with attachments", "WhatsApp Business connection is being prepared"], "image": null}, {"key": "reports", "title": "Reports and analytics", "description": "Attendance, performance, fee and transport reports you can print or export.", "status": "available", "points": ["PDF and spreadsheet exports", "Advanced analytics are planned"], "image": null}, {"key": "campus-safety", "title": "Campus Safety AI", "description": "Alerts staff when a camera sees something that needs a look, such as people in a closed area. A person always decides what happens next.", "status": "coming_soon", "points": ["No face recognition", "No automatic discipline"], "image": "/screens/campus-safety.webp"}, {"key": "cctv", "title": "CCTV integration", "description": "Place each school camera on your School Design plan and see it with its room and floor.", "status": "coming_soon", "points": ["Works through a small program at the school", "Camera passwords stay at the school"], "image": null}]'::jsonb,1)
on conflict (slug) do nothing;
insert into public.website_pages(key, sort_order, title, description, draft) values
 ('home',1,'RADX | Smarter technology for a better-connected world','RADX makes software for organisations. RADX Acadamix is a school-management application for Windows: admissions, timetables, exams, attendance, fees and transport.',
  '{"hero": {"title": "Smarter Technology for a Better-Connected World.", "lead": "RADX builds software that keeps an organisation’s people, places and records in one system. Our first product, RADX Acadamix, runs the whole school day.", "image": "/screens/dashboard.webp", "image_alt": "RADX Acadamix dashboard showing students, attendance, fees and transport"}, "overview": {"title": "One school, one system", "body": "Admission, timetable, exam hall, bus and fee counter usually live in separate files. Acadamix keeps them on the same records, so a change in one place is right everywhere else."}, "capabilities": [{"title": "Plan the academic year", "text": "Standards, subjects, teachers, a clash-checked timetable and the exam calendar.", "image": "/screens/timetable.webp"}, {"title": "Seat an exam in minutes", "text": "Draw your rooms once. Acadamix seats every student on real benches and prints the slips.", "image": "/screens/exam-seating.webp"}, {"title": "See the campus as it is", "text": "A plan of every building, floor and room, in 2D and 3D, that the rest of the system uses.", "image": "/screens/school-design.webp"}, {"title": "Ask, instead of searching", "text": "The assistant answers from your own records and asks you before it saves anything.", "image": "/screens/ai-assistant.webp"}], "benefits": [{"title": "Enter it once", "text": "A student admitted this morning is on the class register, the bus list and the fee list straight away."}, {"title": "Mistakes stopped early", "text": "Timetable clashes, full buses and rooms that are too small are caught before they are saved."}, {"title": "Each person sees their part", "text": "The cashier sees fees. The academic director sees academics. The Admin decides."}], "security": {"title": "School records are private records", "body": "Acadamix is used for children’s data, so access is limited by default.", "points": ["Every school’s data is kept apart by rules in the database, not only on the screen.", "Documents are stored privately and opened with links that expire.", "Changes by administrators are written to an audit log.", "Updates to the Windows app are checked against the RADX signature before they are installed."]}, "subscription": {"title": "Plans for a school’s size", "body": "Prices come from the current RADX price list. There are no automatic charges."}, "support": {"title": "Talk to the people who make it", "body": "Questions before you buy, help with installing, or a problem in the app: write to the RADX team."}}'::jsonb),
 ('acadamix',2,'RADX Acadamix | School-management software for Windows','Admissions, academics, timetable, exams, attendance, transport, fees and campus planning in one school-management application for Windows.',
  '{"hero": {"title": "RADX Acadamix", "lead": "School management in one Windows application, from the first admission form to the last exam seat."}, "explorer": {"title": "Everything the school office does", "body": "Choose an area to see what is in it. Anything not released yet is marked."}}'::jsonb),
 ('download',3,'Download RADX Acadamix for Windows','Get the official RADX Acadamix desktop application for Windows, with version details, release notes and checksums.',
  '{"title": "Download RADX Acadamix", "description": "Get the official RADX Acadamix desktop application for Windows.", "no_stable": {"title": "The first Stable release is being prepared", "body": "A Stable release appears here as soon as RADX publishes one that is signed and tested. We do not offer a placeholder file."}, "verify": {"title": "Check your download", "body": "Open PowerShell in your Downloads folder and run the command below. The result must match the SHA-256 value shown for your version."}}'::jsonb),
 ('support',4,'Support | RADX','Install RADX Acadamix, check system requirements, solve common problems and contact the RADX team.',
  '{"title": "Support", "lead": "Install the app, solve a problem, or write to us.", "installation": [{"title": "Download the installer", "text": "Open the Download page and choose “Download for Windows”. The file name starts with RADX-Acadamix and ends with .exe."}, {"title": "Check the publisher", "text": "Open the file. Windows shows the publisher’s name. If Windows shows a warning or an unknown publisher on a Stable release, stop and contact support."}, {"title": "Follow the steps", "text": "Choose the folder and whether you want a desktop shortcut. The app is added to the Start menu."}, {"title": "Sign in", "text": "Enter your School ID, email and password. They are the same as on the web."}], "requirements": [{"label": "Computer", "value": "Windows desktop or laptop, 64-bit (x64)"}, {"label": "Windows version", "value": "Shown for each version on the Download page"}, {"label": "Memory", "value": "4 GB, or 8 GB if you use the 3D school plan"}, {"label": "Disk space", "value": "About 500 MB free"}, {"label": "Internet", "value": "Needed to sign in and work. School data is not stored on the computer."}, {"label": "Microsoft Edge WebView2", "value": "Already part of Windows 11 and current Windows 10. The installer adds it if it is missing."}], "troubleshooting": [{"q": "Windows says it protected my PC", "a": "Windows SmartScreen shows this for new software that few people have downloaded yet, even when it is signed. Check that the publisher is RADX and the SHA-256 value matches the Download page. If either is different, do not open the file."}, {"q": "The window stays white or closes at once", "a": "Install the Microsoft Edge WebView2 Runtime from Microsoft, restart the computer and open the app again."}, {"q": "The update did not install", "a": "Your current version keeps working. Open Help, then Check for updates, to try again. You can also download the newest installer from this website and run it. You do not need to uninstall first."}, {"q": "A new version causes a problem", "a": "Uninstall the app in Windows Settings, then install an earlier version from the Version history page. Your school data is on the RADX server and is not removed."}, {"q": "I cannot sign in", "a": "Check your School ID first. A school Admin can reset passwords in Settings, Users & Passwords."}], "faq": [{"q": "Is there a version for Android, iPhone, Mac or Linux?", "a": "No. The desktop application is for Windows computers only."}, {"q": "Is my data stored on my computer?", "a": "No. The app shows data from your school’s RADX account. Uninstalling the app does not delete school records."}, {"q": "Do updates install by themselves?", "a": "The app tells you when a new version is available, and you choose when to install it. RADX marks an update as required only for a security or compatibility reason."}, {"q": "What is a Beta version?", "a": "An early version for schools that agreed to test. It can contain faults and is always marked Beta. Use Stable for daily work."}], "contact": {"title": "Contact support", "body": "Tell us your School ID if you have one, what you were doing and what you saw. Please do not send passwords or student records."}}'::jsonb),
 ('about',5,'About RADX','RADX is a software company in India that builds connected systems for organisations, starting with schools.',
  '{"title": "About RADX", "lead": "RADX is a software company from India. We build systems that connect the people, places and records of an organisation.", "sections": [{"title": "What we believe", "body": "Most office work is copying the same facts from one place to another. Good software removes the copying. It should be clear enough to use without a training course and honest about what it cannot do."}, {"title": "How we use AI", "body": "AI in RADX products suggests, drafts and points things out. A person confirms anything that changes a record or affects someone. We do not use face recognition."}, {"title": "Our products", "body": "RADX Acadamix is our school-management application. More products will be listed here when they are ready to use."}]}'::jsonb),
 ('privacy',6,'Privacy | RADX website','What the RADX website and download centre collect, and what they do not.',
  '{"title": "Privacy on this website", "lead": "This page is about the RADX website and the download centre. Data inside RADX Acadamix belongs to your school.", "sections": [{"title": "Downloads", "body": "We count downloads per day, version and channel. We do not store your IP address, name or device with a download. To stop abuse, a scrambled code made from your IP address is kept for up to two days."}, {"title": "The desktop app", "body": "The app asks our server whether a newer version exists. It sends its version number and, once a day, a marker that lets us count how many copies use each version. It sends no identifier."}, {"title": "When you write to us", "body": "If you use the contact form we keep your name, email address and message to answer you."}, {"title": "Cookies", "body": "This website sets no tracking cookies. Your light or dark choice is saved in your own browser."}]}'::jsonb)
on conflict (key) do nothing;
update public.website_pages set published = draft, published_title = title, published_description = description, published_at = now(), revision = 1 where published is null;
insert into public.website_page_revisions(page_key, revision, title, description, content) select key, revision, published_title, published_description, published from public.website_pages where revision = 1 on conflict do nothing;
