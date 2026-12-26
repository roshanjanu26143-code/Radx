-- Which phone is offered which version. Runs after 10_tests.sql on the same database: Parent Portal 2.0.0 is live there.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = error;
select tt.me('f1');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
create function tt.pub(v text, extra jsonb) returns text language plpgsql as $$ declare b uuid := tt.build('parent_portal', 'bbbbbbb-'||(select count(*)+100 from public.software_builds)); begin
 return tt.act('publish_version', jsonb_build_object('product','parent_portal','build_id',b,'version',v,'title','Release '||v,'notes','[{"category":"features","body":"Something new"}]'::jsonb)||extra)->>'id'; end $$;
create function tt.go(v text, extra jsonb default '{}') returns text language sql as $$ select tt.act('update', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal', v),'confirm',v)||extra)->>'id' $$;
create function tt.see(t text, v text) returns jsonb language sql as $$ select public.software_check('parent_portal', tt.sha(t), v, 'Android') $$;
create function tt.tell(t text, e text, f text, g text, x text default null) returns jsonb language sql as $$ select public.software_phone_event('parent_portal', tt.sha(t), e, f, g, x) $$;
create function tt.set(v text, p jsonb) returns jsonb language sql as $$ select public.cc_software_version('settings', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal', v))||p, 'a test reason') $$;
-- state, version and problem of a phone, read again after each step of the same statement
create function tt.st(t text) returns text language plpgsql volatile as $$ begin return (select concat_ws(' ', i.state, i.version, i.error) from public.software_installs i join public.transport_parent_sessions s on s.id::text = i.install_key where s.token_hash = tt.sha(t)); end $$;
create function tt.rel(v text) returns text language plpgsql volatile as $$ begin return (select concat_ws(' ', x.audience, x.rollout_percent, x.released_at is not null, (select count(*) from public.software_version_schools q where q.version_id = x.id)) from public.software_versions x where x.product_code = 'parent_portal' and x.version = v); end $$;
create or replace function tt.live(p text) returns text language plpgsql volatile as $$ begin return private.software_live_version(p); end $$;
create function tt.page(v text) returns text language plpgsql volatile as $$ begin return coalesce(public.software_page('parent_portal', v)->>'version', 'original'); end $$;
create function tt.top() returns text language sql as $$ select version from public.software_versions where product_code = 'parent_portal' order by version_key desc limit 1 $$;
update public.software_versions set released_at = null where product_code = 'parent_portal' and version_key > private.release_semver('2.0.0');
select tt.ok('2.0.0 is live', tt.live('parent_portal') = '2.0.0');

-- ---------- publishing form ----------
select tt.no('a version for chosen schools needs a school', $$select tt.pub('3.0.0','{"audience":"selected","schools":[]}')$$, 'at least one school');
select tt.no('an unknown school is refused', $$select tt.pub('3.0.0','{"audience":"selected","schools":["NOPE"]}')$$, 'at least one school');
select tt.no('an unknown type is refused', $$select tt.pub('3.0.0','{"update_type":"huge"}')$$, 'update type');
select tt.no('a deadline in the past is refused', $$select tt.pub('3.0.0','{"update_type":"critical","required_by":"2020-01-01"}')$$, 'deadline');
select tt.no('no rollout of 0 percent', $$select tt.pub('3.0.0','{"rollout_percent":0}')$$, 'percent');
select tt.pub('3.0.0', jsonb_build_object('audience','selected','schools',jsonb_build_array(:'s1'),'update_type','optional')) as v3 \gset
select tt.ok('nothing is offered before UPDATE NOW', tt.see('t1','2.0.0') is null and tt.see('t3','2.0.0') is null);

-- ---------- some schools ----------
select tt.go('3.0.0') as u3 \gset
select tt.ok('the update for one school works', tt.work(true) = 'succeeded');
select tt.ok('the live version for everybody else stays', tt.live('parent_portal') = '2.0.0' and tt.page(null) = '2.0.0' and (select partial from public.software_updates where id = :'u3'));
select tt.ok('a phone of the school is offered it', tt.see('t1','2.0.0') @> '{"version":"3.0.0","type":"optional","replace":false,"title":"Release 3.0.0"}');
select tt.ok('a phone of another school is not', tt.see('t3','2.0.0') is null);
select tt.ok('an unknown token learns nothing', tt.see('nope','2.0.0') is null and tt.tell('nope','started','2.0.0','3.0.0') is null);
select tt.ok('a phone that has it gets its page, others the live one', tt.page('3.0.0') = '3.0.0' and tt.page('2.0.0') = '2.0.0' and tt.page('9.9.9') = '2.0.0' and tt.page('x'' or 1=1') = '2.0.0');
select tt.no('the same update cannot be started twice', $$select tt.go('3.0.0')$$, 'already offered');
select tt.ok('later is noted', tt.tell('t1','later','2.0.0','3.0.0')->>'ok' = 'true' and tt.st('t1') = 'later 2.0.0' and tt.see('t1','2.0.0')->>'version' = '3.0.0' and tt.st('t1') = 'later 2.0.0');
select tt.ok('starting names the files with their checksums', tt.tell('t1','started','2.0.0','3.0.0')->'files'->0 @> '{"path":"a.js","sha256":"x","size":10}');
select tt.ok('a phone of another school cannot start it', tt.tell('t3','started','2.0.0','3.0.0') = '{"ok":false}');
select tt.ok('started is not shown as updated', tt.st('t1') = 'started 2.0.0');
select tt.ok('a failure is kept with its reason', tt.tell('t1','failed','2.0.0','3.0.0','damaged')->>'ok' = 'true' and tt.st('t1') = 'failed 2.0.0 damaged');
select tt.ok('the list shows it', (select x->>'state' = 'failed' and x->>'wants' = '3.0.0' and x->>'error' = 'damaged' and x->>'platform' = 'Android' from jsonb_array_elements(public.cc_software_phones(jsonb_build_object('state','failed'))->'rows') x));
select tt.ok('the phone starts the new version and says so', tt.see('t1','3.0.0') is null and tt.st('t1') = 'updated 3.0.0');
select tt.ok('every step is in the history', (select array_agg(e.event order by e.id) from public.software_install_events e where e.to_version = '3.0.0') = array['offered','later','started','failed','updated']);
select tt.ok('the school list counts it as current', (select (x->>'current')::int = 1 and (x->>'unknown')::int = 1 from jsonb_array_elements(public.cc_software()->'installs') x where x->>'code' = 'parent_portal' and x->>'school_id' = :'s1'));

-- ---------- everyone ----------
select tt.no('all schools only through a checked update', $$select tt.set('3.0.0','{"audience":"all"}')$$, 'Release to everyone');
select tt.go('3.0.0','{"everyone":true}') as x \gset
select tt.ok('a failed check goes back to one school', tt.work(false) = 'failed' and tt.live('parent_portal') = '2.0.0' and tt.rel('3.0.0') = 'selected 100 t 1' and tt.see('t3','2.0.0') is null);
select tt.go('3.0.0','{"everyone":true}') as x \gset
select tt.ok('released to everyone', tt.work(true) = 'succeeded' and tt.live('parent_portal') = '3.0.0' and tt.see('t3','2.0.0')->>'version' = '3.0.0' and tt.page(null) = '3.0.0');
select tt.ok('a phone that waits keeps its page', tt.page('2.0.0') = '2.0.0' and tt.page('original') = 'original');
alter table public.software_builds disable trigger user; -- a finished build never changes; here one stands in for the build of 1.0.0
update public.software_builds set html = replace(html, 'radx-updates', 'radx-older') where id = (select build_id from public.software_versions where product_code = 'parent_portal' and version = '2.0.0');
select tt.ok('a version without the notice follows the live one, so no phone stays behind', tt.page('2.0.0') = '3.0.0');
update public.software_builds set html = replace(html, 'radx-older', 'radx-updates') where html like '%radx-older%';
alter table public.software_builds enable trigger user;
select tt.no('a live version stays for all schools', format($$select tt.set('3.0.0','{"audience":"selected","schools":["%s"]}')$$, :'s1'), 'Roll back');

-- ---------- critical and the deadline ----------
select tt.pub('3.1.0', jsonb_build_object('update_type','critical','required_by',now() + interval '2 days')) as v31 \gset
select tt.go('3.1.0') as x \gset
select tt.work(true) as w \gset
select tt.ok('critical with a deadline', tt.see('t3','2.0.0')->>'type' = 'critical' and (tt.see('t3','2.0.0')->>'required_by')::timestamptz > now() + interval '1 day' and tt.page('3.0.0') = '3.0.0');
select tt.pub('3.2.0','{"update_type":"optional"}') as v32 \gset
select tt.go('3.2.0') as x \gset
select tt.work(true) as w \gset
select tt.ok('a critical version in between still counts', tt.see('t3','3.0.0') @> '{"version":"3.2.0","type":"critical"}' and tt.see('t3','3.1.0') @> '{"version":"3.2.0","type":"optional"}');
update public.software_versions set required_by = now() - interval '1 minute' where id = :'v31';
select tt.ok('after the deadline the old page is not given out any more', tt.page('3.0.0') = '3.2.0' and tt.page('original') = '3.2.0' and tt.page('3.1.0') = '3.1.0');

-- ---------- a share of the phones ----------
insert into public.transport_parent_sessions(parent_id, token_hash) select '10000000-0000-0000-0000-000000000002', tt.sha('m'||n) from generate_series(1,400) n;
select tt.pub('3.3.0','{"rollout_percent":10}') as v33 \gset
select tt.go('3.3.0') as x \gset
select tt.work(true) as w \gset
create function tt.share() returns bigint language sql volatile as $$ select count(*) from generate_series(1,400) n where tt.see('m'||n,'3.2.0')->>'version' = '3.3.0' $$;
select tt.share() as s10 \gset
create table tt.first as select n from generate_series(1,400) n where tt.see('m'||n,'3.2.0')->>'version' = '3.3.0';
select tt.ok('about 10 percent are offered it ('||:s10||' of 400)', :s10 between 18 and 70 and tt.live('parent_portal') = '3.2.0');
select tt.set('3.3.0','{"rollout_percent":50}') is not null as x \gset
select tt.share() as s50 \gset
select tt.ok('then about half, the first ones included ('||:s50||')', :s50 between 150 and 250 and not exists (select 1 from tt.first f where tt.see('m'||f.n,'3.2.0') is null));
select tt.ok('the overview counts the same phones, and t3 with the old 2.0.0', (select (x->>'older')::int = :s50 + 1 and (x->>'current')::int = 400 - :s50 from jsonb_array_elements(public.cc_software()->'installs') x where x->>'code' = 'parent_portal' and x->>'school_id' = :'s2') and (public.cc_software_phones(jsonb_build_object('school',:'s2','version','3.2.0','state','older'))->>'total')::int = :s50);
select tt.set('3.3.0','{"paused":true}') is not null as x \gset
select tt.ok('paused: nobody new is offered it, and a phone that has it keeps it', tt.share() = 0 and tt.see('m1','3.3.0') is null and tt.page('3.3.0') = '3.3.0');
select public.cc_software_version('recall', jsonb_build_object('product','parent_portal','target',:'v33'), 'a test reason') is not null as x \gset
select tt.ok('taken back: phones that have it go back by themselves', tt.see('m1','3.3.0') @> '{"version":"3.2.0","replace":true}' and tt.page('3.3.0') = '3.2.0');

-- ---------- rollback ----------
select tt.act('rollback', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0')) is not null as x \gset
select tt.ok('a failed rollback leaves every version where it was', tt.work(false) = 'failed' and tt.live('parent_portal') = '3.2.0' and tt.page('3.1.0') = '3.1.0' and tt.see('m1','3.2.0') is null);
select tt.act('rollback', jsonb_build_object('product','parent_portal','target',tt.ver('parent_portal','2.0.0'),'confirm','2.0.0')) is not null as x \gset
select tt.ok('rolled back', tt.work(true) = 'succeeded' and tt.live('parent_portal') = '2.0.0' and tt.page('3.2.0') = '2.0.0');
select tt.ok('newer phones are told to go back, others nothing', tt.see('m1','3.2.0') @> '{"version":"2.0.0","replace":true}' and tt.see('m2','2.0.0') is null and tt.see('m1','original')->>'version' = '2.0.0');
select tt.act('rollback', '{"product":"parent_portal","confirm":"original"}') is not null as x \gset
select tt.ok('back to the original page', tt.work(true) = 'succeeded' and tt.page(null) = 'original' and tt.page('2.0.0') = 'original' and tt.see('m1','2.0.0') @> '{"version":"original","replace":true}' and tt.see('m1','original') is null);

-- ---------- who may see and do what ----------
select tt.ok('no phone number, token or key leaves the database', (public.cc_software_phones()::text||public.cc_software_activity()::text) !~ '900000000|token|install_key' and not exists (select 1 from public.transport_parent_sessions s where position(s.id::text in public.cc_software_phones()::text||public.cc_software_activity()::text) > 0));
select tt.me('f2');
select tt.ok('another admin can look', (public.cc_software_phones()->>'total')::int > 0 and jsonb_array_length(public.cc_software_schools()) = 2);
select tt.no('but not change a version', $$select tt.set('2.0.0','{"update_type":"optional"}')$$, 'forbidden');
select tt.me('a1');
select tt.no('a school sees none of it', $$select public.cc_software_phones()$$, 'not_platform_admin');
set role anon;
select tt.ok('the website may ask for a page', public.software_page('parent_portal', null) = '{"managed":false}');
select tt.no('visitors cannot ask as a phone', $$select public.software_check('parent_portal','x','original')$$, 'permission denied');
select tt.no('visitors cannot read the history', $$select * from public.software_install_events$$, 'permission denied');
reset role;
