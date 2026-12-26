-- Run through run.sh on a local database only. Each line says what was checked; any failure stops the run.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = error;
create schema tt; grant usage on schema tt to public;
create function tt.ok(l text, b boolean) returns text language plpgsql as $$ begin if b is not true then raise exception 'FAILED: %', l; end if; return 'ok - '||l; end $$;
create function tt.no(l text, q text, pat text) returns text language plpgsql as $$ begin begin execute q; exception when others then
 if sqlerrm !~* pat then raise exception 'FAILED: % (other error: %)', l, sqlerrm; end if; return 'ok - '||l; end; raise exception 'FAILED: % (it was allowed)', l; end $$;
create function tt.me(p text) returns void language sql security definer as $$ select set_config('request.jwt.claims', json_build_object('sub', ('00000000-0000-0000-0000-0000000000'||p), 'role','authenticated','aal','aal2')::text, false),
 set_config('request.headers', json_build_object('x-radx-gateway', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret'))::text, false) $$;
create function tt.act(a text, p jsonb) returns jsonb language sql as $$ select public.cc_software_action(a, p, 'a test reason') $$;
create function tt.build(p text, b text) returns uuid language plpgsql as $$ declare r jsonb; begin
 r := public.software_build_start(jsonb_build_object('product', p, 'build', b, 'commit', repeat('a',40), 'message', 'Change', 'run_url', 'https://github.com/x', 'html', '<meta name="radx-updates" content="1" />'||repeat('<p>'||b||'</p>', 20), 'files', '[{"path":"a.js","sha256":"x","size":10,"type":"text/javascript"}]'::jsonb));
 perform public.software_build_finish((r->>'id')::uuid); return (r->>'id')::uuid; end $$;
create function tt.live(p text) returns text language sql as $$ select private.software_live_version(p) $$;
create function tt.ver(p text, v text) returns text language sql as $$ select id::text from public.software_versions where product_code = p and version = v $$;
-- one whole run of the worker; ok = false: the check after the switch fails
create function tt.work(ok boolean) returns text language plpgsql as $$ declare j jsonb := public.software_worker_claim(); i uuid := (j->>'id')::uuid; l uuid := (j->>'lease')::uuid; begin
 if j is null then return 'nothing'; end if;
 perform public.software_worker_switch(i, l); perform public.software_worker_step(i, l, 70, 'Checking');
 if ok then perform public.software_worker_finish(i, l, true); else perform public.software_worker_restore(i, l, 'The live address answered with another version.'); perform public.software_worker_finish(i, l, false, null, true); end if;
 return (select status from public.software_updates where id = i); end $$;
create function tt.sha(t text) returns text language sql as $$ select encode(extensions.digest(t,'sha256'),'hex') $$;

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','f1','f2']) x;
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values ('00000000-0000-0000-0000-0000000000f1','f1@t.test','Owner','super_owner',false),('00000000-0000-0000-0000-0000000000f2','f2@t.test','Admin','platform_admin',false);
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'),('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
select tt.build('parent_portal','aaaaaaa-1') as b1 \gset
select tt.build('parent_portal','aaaaaaa-2') as b2 \gset
select tt.build('bus_portal','aaaaaaa-1') as bb \gset

-- ---------- who may do what ----------
select tt.me('f2');
select tt.ok('another admin can look', (public.cc_software()->>'can_manage')::boolean = false and jsonb_array_length(public.cc_software()->'products') = 3);
select tt.no('another admin cannot publish', $$select tt.act('publish_version','{}')$$, 'forbidden');
select tt.me('a1');
select tt.no('a school admin sees nothing', $$select public.cc_software()$$, 'not_platform_admin');
set role anon;
select tt.no('visitors cannot read the tables', $$select * from public.software_versions$$, 'permission denied');
select tt.no('visitors cannot run the worker', $$select public.software_worker_claim()$$, 'permission denied');
select tt.no('visitors cannot start a build', $$select public.software_build_start('{}')$$, 'permission denied');
select tt.ok('the website learns that nothing is managed yet', public.software_live('parent_portal') @> '{"managed":false}');
reset role; set role authenticated;
select tt.no('signed-in people cannot switch', $$select public.software_worker_switch(gen_random_uuid(),gen_random_uuid())$$, 'permission denied');
reset role;
select tt.me('f1');

-- ---------- publishing ----------
select tt.no('a version needs notes', format($$select tt.act('publish_version','{"product":"parent_portal","build_id":"%s","version":"2.0.0","notes":[]}')$$, :'b1'), 'release note');
select tt.no('a version needs a proper number', format($$select tt.act('publish_version','{"product":"parent_portal","build_id":"%s","version":"2.0","notes":[{"category":"fixes","body":"Something"}]}')$$, :'b1'), '1\.2\.3');
select tt.no('a build of another app is refused', format($$select tt.act('publish_version','{"product":"bus_portal","build_id":"%s","version":"2.0.0","notes":[{"category":"fixes","body":"Something"}]}')$$, :'b1'), 'finished build');
select tt.act('publish_version', jsonb_build_object('product','parent_portal','build_id',:'b1','version','2.0.0','notes','[{"category":"features","body":"First version"}]'::jsonb)) is not null as x \gset
select tt.act('publish_version', jsonb_build_object('product','parent_portal','build_id',:'b2','version','2.1.0','notes','[{"category":"fixes","body":"Second version"}]'::jsonb)) is not null as x \gset
select tt.act('publish_version', jsonb_build_object('product','bus_portal','build_id',:'bb','version','2.0.0','notes','[{"category":"features","body":"Bus version"}]'::jsonb)) is not null as x \gset
select tt.no('version numbers only go up', format($$select tt.act('publish_version','{"product":"parent_portal","build_id":"%s","version":"2.0.5","notes":[{"category":"fixes","body":"Something"}]}')$$, :'b2'), 'higher than 2\.1\.0');
select tt.ok('publishing changes nothing that is live', tt.live('parent_portal') = 'original');
select tt.no('a finished build is locked', $$update public.software_builds set html = repeat('x', 200)$$, 'cannot be changed');

-- ---------- update ----------
select tt.no('an update must be confirmed', format($$select tt.act('update','{"product":"parent_portal","target":"%s"}')$$, tt.ver('parent_portal','2.0.0')), 'Confirm');
select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0')) is not null as x \gset
select tt.ok('an update waits for the worker and is not a success', (select status = 'queued' and progress = 0 from public.software_updates));
select tt.no('one update of an app at a time', format($$select tt.act('update','{"product":"parent_portal","target":"%s","confirm":"2.1.0"}')$$, tt.ver('parent_portal','2.1.0')), 'already running');
select tt.no('the database refuses a success that was not checked', $$update public.software_updates set status = 'succeeded', progress = 100, switched_at = now()$$, 'check constraint');
select public.software_worker_claim() as j \gset
select tt.ok('a second worker finds nothing', public.software_worker_claim() is null);
select tt.no('no success before the switch', format($$select public.software_worker_finish('%s','%s',true)$$, :'j'::jsonb->>'id', :'j'::jsonb->>'lease'), 'Not switched');
select tt.no('a wrong lease is refused', format($$select public.software_worker_switch('%s', gen_random_uuid())$$, :'j'::jsonb->>'id'), 'lease_lost');
select public.software_worker_switch((:'j'::jsonb->>'id')::uuid, (:'j'::jsonb->>'lease')::uuid);
select tt.ok('after the switch it is still being checked', (select status = 'verifying' and verified_at is null from public.software_updates));
update public.software_updates set lease_until = now() - interval '1 second';
select public.software_worker_claim() as k \gset
select tt.ok('a stopped worker is replaced and knows that the switch was done', (:'k'::jsonb->>'switched')::boolean and :'k'::jsonb->>'status' = 'verifying');
select public.software_worker_finish((:'k'::jsonb->>'id')::uuid, (:'k'::jsonb->>'lease')::uuid, true);
select tt.ok('the update is complete', (select status = 'succeeded' and verified_at is not null and progress = 100 from public.software_updates) and tt.live('parent_portal') = '2.0.0');
select tt.ok('the other two apps did not move', tt.live('bus_portal') = 'original' and tt.live('acadamix_desktop') is null and (select live_since is null from public.software_products where code = 'bus_portal'));
set role anon;
select tt.ok('the website gets the new page', public.software_live('parent_portal')->>'html' like '%aaaaaaa-1%' and public.software_live('bus_portal') @> '{"managed":false}');
reset role;
select tt.ok('admins are told', exists (select 1 from public.platform_notifications where title = 'RADX Parent Portal updated to 2.0.0'));

-- ---------- failure ----------
select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.1.0'),'confirm','2.1.0')) is not null as x \gset
select tt.ok('a failed check ends as failed', tt.work(false) = 'failed');
select tt.ok('and the earlier version is back', tt.live('parent_portal') = '2.0.0' and (select restored from public.software_updates order by created_at desc limit 1));
select tt.ok('the failure is told', exists (select 1 from public.platform_notifications where title like '%failed' and priority = 'high'));

-- ---------- both apps at the same time ----------
select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.1.0'),'confirm','2.1.0')) is not null as x \gset
select tt.act('update', jsonb_build_object('product','bus_portal','target',tt.ver('bus_portal','2.0.0'),'confirm','2.0.0')) is not null as x \gset
select tt.ok('two apps can be updated side by side', tt.work(true) = 'succeeded' and tt.work(false) = 'failed' and tt.work(true) = 'nothing');
select tt.ok('a failure of one leaves the other', tt.live('parent_portal') = '2.1.0' and tt.live('bus_portal') = 'original');

-- ---------- rollback ----------
select tt.no('older versions are not an update', format($$select tt.act('update','{"product":"parent_portal","target":"%s","confirm":"2.0.0"}')$$, tt.ver('parent_portal','2.0.0')), 'Use Roll back');
select tt.no('the live version cannot be withdrawn', format($$select tt.act('withdraw_version','{"product":"parent_portal","target":"%s"}')$$, tt.ver('parent_portal','2.1.0')), 'is live');
select tt.act('rollback', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0','withdraw',true)) is not null as x \gset
select tt.work(true) as w \gset
select tt.ok('rolled back', :'w' = 'succeeded' and tt.live('parent_portal') = '2.0.0' and (select status = 'withdrawn' from public.software_versions where version = '2.1.0'));
select tt.no('a withdrawn version cannot be installed', format($$select tt.act('update','{"product":"parent_portal","target":"%s","confirm":"2.1.0"}')$$, tt.ver('parent_portal','2.1.0')), 'withdrawn');
select tt.act('rollback', '{"product":"parent_portal","confirm":"original"}') is not null as x \gset
select tt.work(true) as w \gset
select tt.ok('back to the page that comes with the website', :'w' = 'succeeded' and tt.live('parent_portal') = 'original');

-- ---------- schedule ----------
select tt.no('not in the past', format($$select tt.act('update','{"product":"parent_portal","target":"%s","confirm":"2.0.0","scheduled_for":"2020-01-01T00:00:00Z"}')$$, tt.ver('parent_portal','2.0.0')), 'future');
select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0','scheduled_for',now()+interval '1 hour'))->>'id' as sid \gset
select tt.ok('nothing happens before the time', tt.work(true) = 'nothing');
select tt.act('cancel', jsonb_build_object('id', :'sid')) is not null as x \gset
select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0','scheduled_for',now()+interval '1 hour'))->>'id' as sid \gset
update public.software_updates set scheduled_for = now() - interval '1 minute' where id = :'sid';
select tt.work(true) as w \gset
select tt.ok('at the time it runs like any update', :'w' = 'succeeded' and tt.live('parent_portal') = '2.0.0');
select tt.no('a finished update cannot be cancelled', format($$select tt.act('cancel','{"id":"%s"}')$$, :'sid'), 'already started');

-- ---------- the Windows app ----------
create function tt.release(v text, ch text) returns text language plpgsql as $$ declare i uuid; begin
 insert into public.app_releases(product_id, version, channel, min_windows, created_by) select id, v, ch, 'Windows 10', '00000000-0000-0000-0000-0000000000f1' from public.release_products where slug = 'acadamix' returning id into i;
 insert into public.app_release_notes(release_id, category, body) values (i, 'features', 'Something new');
 update public.app_releases set file_path = v, file_version = v, file_name = 'x.exe', file_size = 5, sha256 = repeat('a',64), update_signature = 's', update_signature_ok = true, signature_status = 'unsigned', file_verified_at = now(), status = 'testing' where id = i; return i::text; end $$;
select tt.release('1.0.0-beta.1','beta') as r1 \gset
select tt.release('1.0.0-beta.2','beta') as r2 \gset
select tt.release('1.0.0','stable') as r3 \gset
select tt.no('an unsigned Stable version is refused', format($$select tt.act('update','{"product":"acadamix_desktop","target":"%s","confirm":"1.0.0"}')$$, :'r3'), 'signed');
select tt.act('update', jsonb_build_object('product','acadamix_desktop','target',:'r1','confirm','1.0.0-beta.1')) is not null as x \gset
select tt.work(true) as w \gset
select tt.ok('a Windows version goes live', :'w' = 'succeeded' and tt.live('acadamix_desktop') = '1.0.0-beta.1');
select tt.act('update', jsonb_build_object('product','acadamix_desktop','target',:'r2','confirm','1.0.0-beta.2')) is not null as x \gset
select tt.work(false) as w \gset
select tt.ok('a failed check takes it back', :'w' = 'failed' and tt.live('acadamix_desktop') = '1.0.0-beta.1' and (select status = 'withdrawn' from public.app_releases where id = :'r2'));
select tt.release('1.0.0-beta.3','beta') as r4 \gset
select tt.act('update', jsonb_build_object('product','acadamix_desktop','target',:'r4','confirm','1.0.0-beta.3')) is not null as x \gset
select tt.ok('the next one works', tt.work(true) = 'succeeded');
select tt.act('rollback', jsonb_build_object('product','acadamix_desktop','target',:'r1','confirm','1.0.0-beta.1')) is not null as x \gset
select tt.work(false) as w \gset
select tt.ok('a failed rollback leaves the newer one', :'w' = 'failed' and tt.live('acadamix_desktop') = '1.0.0-beta.3');
select tt.act('rollback', jsonb_build_object('product','acadamix_desktop','target',:'r1','confirm','1.0.0-beta.1')) is not null as x \gset
select tt.work(true) as w \gset
select tt.ok('a rollback offers the older one again', :'w' = 'succeeded' and tt.live('acadamix_desktop') = '1.0.0-beta.1' and tt.live('parent_portal') = '2.0.0');

-- ---------- who runs which version ----------
insert into public.transport_parents(id, school_id, phone, status) values ('10000000-0000-0000-0000-000000000001',:'s1','9000000001','active'),('10000000-0000-0000-0000-000000000002',:'s2','9000000002','active');
insert into public.transport_parent_sessions(parent_id, token_hash) values ('10000000-0000-0000-0000-000000000001',tt.sha('t1')),('10000000-0000-0000-0000-000000000001',tt.sha('t2')),('10000000-0000-0000-0000-000000000002',tt.sha('t3'));
select tt.ok('a phone reports and learns the live version', public.software_seen('parent_portal', tt.sha('t1'), 'original') = '2.0.0' and public.software_seen('parent_portal', tt.sha('t3'), '2.0.0') = '2.0.0');
select tt.ok('made-up versions and tokens are not stored', public.software_seen('parent_portal', tt.sha('t2'), '99.0.0') = '2.0.0' and public.software_seen('parent_portal', 'nope', '2.0.0') = '2.0.0' and (select count(*) = 2 from public.software_installs));
select tt.me('a1'); set role authenticated; select public.report_desktop_version('20000000-0000-0000-0000-000000000001','1.0.0-beta.1'); select public.report_desktop_version('20000000-0000-0000-0000-000000000002','7.7.7'); reset role;
select tt.me('a2'); select public.report_desktop_version('20000000-0000-0000-0000-000000000001','1.0.0-beta.1');
select tt.ok('a computer counts for the school that uses it', (select count(*) = 1 and max(school_id) = :'s1' from public.software_installs where product_code = 'acadamix_desktop'));
select tt.me('f1');
select public.cc_software()->'installs' as i \gset
select tt.ok('School One has one older and one unknown phone', (select (x->>'total')::int = 2 and (x->>'older')::int = 1 and (x->>'unknown')::int = 1 from jsonb_array_elements(:'i'::jsonb) x where x->>'code' = 'parent_portal' and x->>'school_id' = :'s1'));
select tt.ok('School Two is up to date', (select (x->>'older')::int = 0 and (x->>'current')::int = 1 from jsonb_array_elements(:'i'::jsonb) x where x->>'code' = 'parent_portal' and x->>'school_id' = :'s2'));
select tt.ok('no phone number or key leaves the database', :'i' !~ '900000000|t1|token|install_key');
select tt.ok('each step is in the audit log', (select count(*) >= 20 from public.platform_audit_logs where action like 'software.%'));
select tt.ok('an update shows its log', jsonb_array_length(public.cc_software_update(:'sid')->'logs') >= 3 and not public.cc_software_update(:'sid') ? 'lease');
