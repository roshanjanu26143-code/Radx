\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
create function pg_temp.ok(p boolean, l text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', l; end if; raise warning 'ok %', l; end; $$;
create function pg_temp.err(p_sql text, p_like text, l text) returns void language plpgsql as $$ begin
 begin execute p_sql; exception when others then if sqlerrm like p_like then raise warning 'ok %', l; return; end if; raise exception 'FAIL % (got: %)', l, sqlerrm; end;
 raise exception 'FAIL % (no error)', l; end; $$;
create function pg_temp.act(p_uid text, p_admin boolean default true, p_aal text default 'aal2') returns void language plpgsql security definer as $$ begin
 perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'aal', p_aal, 'role', 'authenticated')::text end, false);
 perform set_config('request.headers', case when p_admin then json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text else '{}' end, false); end; $$;
-- Release id by version, and a shorthand for Super Owner actions on it.
create function pg_temp.rid(p text) returns uuid language sql security definer as $$ select id from public.app_releases where version = p $$;
create function pg_temp.go(a text, v text, x jsonb default '{}') returns jsonb language sql as $$ select public.cc_release_action(a, jsonb_build_object('id', pg_temp.rid(v)) || x, 'automated test') $$;
create function pg_temp.mk(v text, c text) returns jsonb language sql as $$ select public.cc_release_action('create', jsonb_build_object('product_id', (public.cc_releases()->'products'->0->>'id'), 'version', v, 'channel', c, 'min_windows', 'Windows 10 (64-bit)'), 'automated test') $$;
create function pg_temp.file(v text, sig text default 'signed', fv text default null, usig boolean default true) returns void language sql security definer as $$
 select public.release_internal_set_file(pg_temp.rid(v), '00000000-0000-0000-0000-0000000000f1', '1.1.1.1', 'test', jsonb_build_object('path', 'p/'||v||'/'||gen_random_uuid()||'.exe', 'size', 4000000, 'sha256', encode(extensions.digest(v||sig, 'sha256'), 'hex'), 'version', coalesce(fv, v), 'update_signature', 'c2ln', 'update_signature_ok', usig, 'signature_status', sig, 'signature_subject', 'RADX')) $$;
create function pg_temp.notes(v text) returns jsonb language sql as $$ select pg_temp.go('notes', v, '{"notes":[{"category":"fixes","body":"Fixed a thing"},{"category":"features","body":"Added a thing"}]}') $$;
create function pg_temp.ship(v text, c text) returns void language plpgsql as $$ begin
 perform pg_temp.mk(v, c); perform pg_temp.file(v); perform pg_temp.notes(v); perform pg_temp.go('testing', v); perform pg_temp.go('confirm_signature', v); perform pg_temp.go('publish', v); end; $$;
create function pg_temp.pub() returns jsonb language sql security definer as $$ select public.website_public() $$;
create function pg_temp.dl(p text, t text default null, s text default 'website') returns jsonb language sql security definer as $$ select public.release_resolve_download('acadamix', p, s, t) $$;
create function pg_temp.upd(v text, c text default 'stable', t text default null, f boolean default false) returns jsonb language sql security definer as $$ select public.release_update_check('acadamix', v, c, t, f) $$;
grant execute on all functions in schema pg_temp to public;
\set OWNER '''00000000-0000-0000-0000-0000000000f1'''
\set PADMIN '''00000000-0000-0000-0000-0000000000f2'''
\set SCHOOL '''00000000-0000-0000-0000-0000000000a1'''
insert into auth.users(id, email) values (:OWNER,'owner@radx.test'),(:PADMIN,'padmin@radx.test'),(:SCHOOL,'a@school.test');
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values (:OWNER,'owner@radx.test','Owner','super_owner',false),(:PADMIN,'padmin@radx.test','Admin','platform_admin',false);
insert into school_tenants(school_id, school_name, admin_user_id, admin_email, state) values ('SA','School A',:SCHOOL,'a@school.test','Tamil Nadu');

-- Versions
select pg_temp.ok(private.release_semver('1.10.0') > private.release_semver('1.9.9') and private.release_semver('1.2.0') > private.release_semver('1.2.0-beta.4') and private.release_semver('1.2.0-beta.1') > private.release_semver('1.2.0-alpha.9'), 'versions sort by number, not by text');
select pg_temp.ok(private.release_semver('1.2') is null and private.release_semver('v1.2.3') is null and private.release_semver('01.2.3') is null and private.release_semver('1.2.3-rc.1') is null and private.release_semver('1.2.3; drop') is null, 'wrong version numbers are refused');

-- Who may do what
select pg_temp.act(:SCHOOL, false); set role authenticated;
select pg_temp.err($$select cc_release_action('create','{}','automated test')$$, 'gateway_required', 'a school admin cannot create a release');
select pg_temp.err($$select * from app_releases$$, '%permission denied%', 'a school admin cannot read the release table');
select pg_temp.err($$select release_resolve_download('acadamix','latest','website')$$, '%permission denied%', 'browsers cannot call the download function directly');
select pg_temp.err($$select website_public()$$, '%permission denied%', 'browsers cannot call the website function directly');
select pg_temp.act(:SCHOOL, true);
select pg_temp.err($$select cc_releases()$$, 'not_platform_admin', 'a school admin is refused even with the gateway');
select pg_temp.act(:PADMIN);
select pg_temp.ok((cc_releases()->>'can_manage')::boolean = false, 'a Platform Administrator can only look');
select pg_temp.err($$select cc_release_action('create','{}','automated test')$$, 'forbidden:%', 'a Platform Administrator cannot create a release');
select pg_temp.err($$select cc_release_upload_target(gen_random_uuid())$$, 'forbidden:%', 'a Platform Administrator cannot upload an installer');
select pg_temp.err($$select cc_website_action('settings','{"notice":"x"}','automated test')$$, 'forbidden:%', 'website editing needs its own permission');
select pg_temp.act(:OWNER, true, 'aal1');
select pg_temp.err($$select cc_release_action('create','{}','automated test')$$, 'mfa_required', 'the Super Owner needs the second factor');
reset role;
select pg_temp.err($$insert into platform_role_permissions values ('technical_admin','releases.manage')$$, '%Super Owner%', 'the publish right cannot be given to another role');
select pg_temp.err($$select release_internal_set_file(gen_random_uuid(), '00000000-0000-0000-0000-0000000000f2','','','{}')$$, 'forbidden:%', 'the server refuses an installer from anyone but the Super Owner');

-- Nothing published yet
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest' = 'null'::jsonb and pg_temp.pub()->'products'->0->'releases' = '[]'::jsonb, 'no release is shown before one is published');
select pg_temp.ok(pg_temp.dl('latest')->>'code' = 'no_stable_release', 'no download without a Stable release');

-- Draft to published
select pg_temp.act(:OWNER); set role authenticated;
select pg_temp.err($$select cc_release_action('create','{}','no')$$, '%reason%', 'every change needs a reason');
select pg_temp.err($$select pg_temp.mk('1.0.0-beta.1','stable')$$, 'Check the version%', 'Stable cannot carry a beta number');
select pg_temp.err($$select pg_temp.mk('1.0.0','beta')$$, 'Check the version%', 'Beta needs a beta number');
select pg_temp.ok(pg_temp.mk('1.0.0','stable')->>'status' = 'draft', 'a new release is a draft');
select pg_temp.err($$select pg_temp.mk('1.0.0','stable')$$, 'This version already exists%', 'a version number is never reused');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, '%Testing%', 'a draft cannot be published directly');
select pg_temp.go('testing','1.0.0');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'Upload the Windows installer%', 'no installer, no publication');
select pg_temp.file('1.0.0','unsigned');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'Stable releases must be signed%', 'an unsigned installer cannot be Stable');
select pg_temp.file('1.0.0','signed','0.9.0');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'The version inside the installer%', 'the installer must carry the same version');
select pg_temp.file('1.0.0','signed',null,false);
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'The update signature%', 'the update signature must be valid');
select pg_temp.file('1.0.0','invalid');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, '%changed after signing%', 'a changed installer is refused');
select pg_temp.file('1.0.0');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'Confirm on a Windows%', 'the publisher signature must be confirmed');
select pg_temp.go('confirm_signature','1.0.0');
select pg_temp.err($$select pg_temp.go('publish','1.0.0')$$, 'Add at least one release note%', 'release notes are required');
select pg_temp.notes('1.0.0');
select pg_temp.ok(pg_temp.pub()->'products'->0->'releases' = '[]'::jsonb and pg_temp.dl(pg_temp.rid('1.0.0')::text)->>'code' = 'not_found', 'a testing release stays private');
select pg_temp.go('publish','1.0.0');
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest'->>'version' = '1.0.0' and pg_temp.pub()->'products'->0->'latest'->'notes'->0->>'category' = 'features', 'the published release is the latest, with notes in order');
select pg_temp.ok(pg_temp.pub()::text !~ 'p/1.0.0/|created_by|update_signature|owner@radx', 'storage paths and administrators are not exposed');
select pg_temp.ok((pg_temp.dl('latest')->>'ok')::boolean and pg_temp.dl('latest')->>'file_name' = 'RADX-Acadamix-1.0.0-Setup.exe', 'the latest download is the real installer');
select pg_temp.err($$select cc_release_upload_target(pg_temp.rid('1.0.0'))$$, '%locked%', 'a published installer cannot be replaced');
select pg_temp.err($$select pg_temp.file('1.0.0')$$, '%locked%', 'not even by the server function');
reset role;
select pg_temp.err($$update app_releases set sha256 = repeat('a',64) where version = '1.0.0'$$, '%locked%', 'nor by a direct database change');
select pg_temp.err($$delete from app_releases where version = '1.0.0'$$, '%cannot be deleted%', 'a published release cannot be deleted');
set role authenticated;

-- Beta, alpha and testers
select pg_temp.mk('1.1.0-beta.1','beta'); select pg_temp.file('1.1.0-beta.1','unsigned'); select pg_temp.notes('1.1.0-beta.1'); select pg_temp.go('testing','1.1.0-beta.1'); select pg_temp.go('publish','1.1.0-beta.1');
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest'->>'version' = '1.0.0', 'a Beta never becomes the default download');
select pg_temp.ok((select x->>'signed' = 'false' and x->>'channel' = 'beta' from jsonb_array_elements(pg_temp.pub()->'products'->0->'releases') x limit 1), 'an unsigned Beta is shown as Beta and unsigned');
select pg_temp.ship('1.2.0-alpha.1','alpha');
select pg_temp.ok(pg_temp.pub()::text !~ 'alpha.1' and pg_temp.dl(pg_temp.rid('1.2.0-alpha.1')::text)->>'code' = 'not_found', 'a private channel is invisible');
select pg_temp.ok(pg_temp.upd('1.0.0')->'update' = 'null'::jsonb and pg_temp.upd('1.0.0','beta')->>'channel_granted' = 'false' and pg_temp.upd('1.0.0','beta')->'update' = 'null'::jsonb, 'no Beta update without a tester code');
select set_config('t.code', cc_release_action('tester_add','{"label":"Pilot school","channel":"alpha"}','automated test')->>'code', false);
select pg_temp.ok(pg_temp.upd('1.0.0','beta',current_setting('t.code'))->'update'->>'version' = '1.1.0-beta.1' and pg_temp.upd('1.0.0','alpha',current_setting('t.code'))->'update'->>'version' = '1.2.0-alpha.1', 'a tester code opens the test channels');
select pg_temp.ok((pg_temp.dl(pg_temp.rid('1.2.0-alpha.1')::text, current_setting('t.code'), 'app')->>'ok')::boolean, 'a tester can download from a private channel');
select cc_release_action('tester_set', jsonb_build_object('id', cc_releases()->'testers'->0->>'id', 'is_active', false), 'automated test');
select pg_temp.ok(pg_temp.upd('1.0.0','alpha',current_setting('t.code'))->'update' = 'null'::jsonb, 'a switched-off tester code stops working');
select pg_temp.ok(cc_releases()::text !~ 'code_hash' and cc_releases()::text !~ current_setting('t.code'), 'the tester code is never shown again');

-- Updates
select pg_temp.ship('1.0.1','stable'); select pg_temp.ship('1.10.0','stable');
select pg_temp.ok(pg_temp.upd('1.0.0')->'update'->>'version' = '1.10.0' and (pg_temp.upd('1.0.0')->'update'->>'mandatory')::boolean = false and pg_temp.upd('1.10.0')->'update' = 'null'::jsonb, 'the app is offered the newest Stable version');
select pg_temp.err($$select pg_temp.go('update','1.0.1','{"is_mandatory":true}')$$, 'Check the version%', 'a required update needs a security or compatibility reason');
select pg_temp.go('update','1.0.1','{"is_mandatory":true,"mandatory_reason":"security"}');
select pg_temp.ok((pg_temp.upd('1.0.0')->'update'->>'mandatory')::boolean and (pg_temp.upd('1.0.1')->'update'->>'mandatory')::boolean = false, 'a required update in between makes the newest one required, only for older versions');

-- Deprecated, withdrawn, restored
select pg_temp.go('deprecate','1.0.0','{"status_note":"Use 1.10.0"}');
select pg_temp.ok((pg_temp.dl(pg_temp.rid('1.0.0')::text)->>'ok')::boolean and pg_temp.pub()::text ~ 'Use 1.10.0', 'a deprecated version stays available with its note');
select pg_temp.go('withdraw','1.10.0');
select pg_temp.ok(pg_temp.pub()::text !~ '"1\.10\.0"' and pg_temp.dl(pg_temp.rid('1.10.0')::text)->>'code' = 'withdrawn' and pg_temp.pub()->'products'->0->'latest'->>'version' = '1.0.1', 'a withdrawn version disappears and the one before is the latest again');
select pg_temp.ok((pg_temp.upd('1.10.0')->>'installed_withdrawn')::boolean and pg_temp.upd('1.10.0')->'go_back_to'->>'version' = '1.0.1', 'an installed withdrawn version is told which version to go back to');
select pg_temp.go('restore','1.10.0');
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest'->>'version' = '1.10.0', 'an eligible release can be restored');
select pg_temp.go('withdraw','1.10.0','{"is_unsafe":true}');
select pg_temp.err($$select pg_temp.go('restore','1.10.0')$$, '%unsafe%', 'an unsafe release can never come back');

-- Scheduling
select pg_temp.mk('1.11.0','stable'); select pg_temp.file('1.11.0'); select pg_temp.notes('1.11.0'); select pg_temp.go('testing','1.11.0');
select pg_temp.err($$select pg_temp.go('schedule','1.11.0', jsonb_build_object('scheduled_for', now() + interval '1 day'))$$, 'Confirm on a Windows%', 'an unfinished release cannot be scheduled');
select pg_temp.go('confirm_signature','1.11.0');
select pg_temp.err($$select pg_temp.go('schedule','1.11.0', jsonb_build_object('scheduled_for', now() - interval '1 day'))$$, '%future%', 'the time must be in the future');
select pg_temp.go('schedule','1.11.0', jsonb_build_object('scheduled_for', now() + interval '1 day'));
reset role; select private.release_publish_due();
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest'->>'version' = '1.0.1' and pg_temp.dl(pg_temp.rid('1.11.0')::text)->>'code' = 'not_found', 'a scheduled release is private until its time');
update app_releases set scheduled_for = now() - interval '1 second' where version = '1.11.0'; select private.release_publish_due();
select pg_temp.ok(pg_temp.pub()->'products'->0->'latest'->>'version' = '1.11.0', 'it is published at its time');
set role authenticated;

-- Numbers
select pg_temp.dl('not-a-uuid'); select pg_temp.dl('latest');
select pg_temp.upd('1.0.1','stable',null,true), pg_temp.upd('1.0.1','stable',null,true), pg_temp.upd('9.9.9','stable',null,true);
select pg_temp.ok((cc_release_analytics(null,null)->>'failed')::int > 0, 'failed requests are counted');
reset role;
select release_record_download((select id from release_products limit 1),'1.0.1','stable','website',true), release_record_download((select id from release_products limit 1),'1.0.1','stable','app',true);
set role authenticated;
select pg_temp.ok((a->>'total')::int = 2 and a->'by_version'->0->>'version' = '1.0.1' and a->'active_versions' = '[{"version":"1.0.1","installs":2}]'::jsonb and jsonb_array_length(a->'by_day') = 30, 'downloads and active versions are totals per day') from cc_release_analytics(null,null) a;
reset role;
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_name in ('release_download_daily','release_active_daily') and column_name ~ 'ip|agent|device|email|user'), 'no personal data in the statistics');
set role authenticated;

-- Website content
select cc_website_action('page_save', jsonb_build_object('key','about','title','About us','content',jsonb_build_object('title','Draft text')), 'automated test');
select pg_temp.ok(pg_temp.pub()->'pages'->'about'->'content'->>'title' = 'About RADX' and pg_temp.pub()::text !~ 'Draft text', 'a saved draft is not public');
select cc_website_action('page_publish', '{"key":"about"}', 'automated test');
select pg_temp.ok(pg_temp.pub()->'pages'->'about'->'content'->>'title' = 'Draft text', 'publishing makes it public');
select cc_website_action('page_restore', '{"key":"about","revision":1}', 'automated test'); select cc_website_action('page_publish', '{"key":"about"}', 'automated test');
select pg_temp.ok(pg_temp.pub()->'pages'->'about'->'content'->>'title' = 'About RADX', 'an earlier revision can be brought back');
select pg_temp.err($$select cc_website_action('product','{"slug":"acadamix","features":[{"title":"X","status":"done"}]}','automated test')$$, 'Every feature%', 'every feature needs an honest status');
select pg_temp.err($$select cc_website_action('settings','{"site_url":"javascript:alert(1)"}','automated test')$$, 'One of the values%', 'the website address must be https');
select pg_temp.ok(pg_temp.pub()->'settings' ? 'update_public_key' = false and jsonb_array_length(pg_temp.pub()->'plans'->'plans') >= 0, 'settings and plans come from the database');
reset role;

-- RADX is the company, with any number of products
select pg_temp.ok(p->'home'->'content' ? 'products' and not p->'home'->'content' ? 'capabilities' and p->'acadamix'->'content' ? 'capabilities' and p->'acadamix'->'content'->'security'->>'title' = 'School records are private records' and p->'acadamix'->'content'->'hero'->>'title' = 'RADX Acadamix', 'the home page is about RADX and the school texts are on the Acadamix page') from (select pg_temp.pub()->'pages' p) x;
select pg_temp.ok((select content ? 'capabilities' from website_page_revisions where page_key = 'home' and revision = 1), 'the earlier home page can still be brought back');
insert into release_products(slug, name, summary, features, is_public, sort_order) values ('clinic-one','RADX Clinic One','A made-up product for this test.','[]',false,2);
select pg_temp.ok(jsonb_array_length(pg_temp.pub()->'products') = 1 and not pg_temp.pub()->'pages' ? 'clinic-one', 'a new product is not on the website before RADX shows it');
select pg_temp.ok((select draft->'hero'->>'title' = 'RADX Clinic One' and published is null from website_pages where key = 'clinic-one'), 'a new product gets its own unpublished page');
update release_products set is_public = true where slug = 'clinic-one';
select pg_temp.ok(jsonb_array_length(pg_temp.pub()->'products') = 2 and pg_temp.pub()->'products'->1->>'slug' = 'clinic-one' and not pg_temp.pub()->'pages' ? 'clinic-one', 'a public product is listed, its unfinished page is not');
select pg_temp.err($$insert into release_products(slug, name) values ('download','Download')$$, '%release_products_slug_reserved%', 'a product cannot take the address of a website page');
insert into app_releases(product_id, version, channel, created_by) select id, '1.0.1', 'stable', '00000000-0000-0000-0000-0000000000f1' from release_products where slug = 'clinic-one';
select release_internal_set_file((select r.id from app_releases r join release_products p on p.id = r.product_id where p.slug = 'clinic-one'), '00000000-0000-0000-0000-0000000000f1', '1.1.1.1', 'test', jsonb_build_object('path','x/y.exe','size',4000000,'sha256',repeat('a',64),'version','1.0.1','signature_status','unsigned'));
select pg_temp.ok((select r.file_name = 'RADX-Clinic-One-1.0.1-Setup.exe' from app_releases r join release_products p on p.id = r.product_id where p.slug = 'clinic-one'), 'two products can use the same version number and the installer is named after its product');
select pg_temp.ok((release_resolve_download('clinic-one', (select r.id::text from app_releases r join release_products p on p.id = r.product_id where p.slug = 'acadamix' and r.status = 'published' limit 1), 'website')->>'code') = 'not_found', 'a release is only handed out under its own product');
select pg_temp.ok(website_contact('Asha','asha@school.test','Buying','We would like a demonstration.') like 'WEB-%', 'the website can send a message');
select pg_temp.ok(exists (select 1 from platform_requests where category = 'website_contact' and school_id is null), 'a website message arrives in Requests');
select pg_temp.err($$select website_contact('A','x','','short')$$, 'invalid_message', 'an incomplete message is refused');
select pg_temp.ok((select count(*) > 20 from platform_audit_logs where action like 'release.%' or action like 'website.%') and exists (select 1 from platform_audit_logs where action = 'release.published_on_schedule'), 'every change is in the audit log');
select pg_temp.act(:OWNER); set role authenticated;
select pg_temp.ok((cc_audit_verify()->>'ok')::boolean or cc_audit_verify()::text ~ 'intact|"valid": true', 'the audit chain is intact');
