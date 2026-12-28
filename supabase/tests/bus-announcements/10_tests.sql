-- Run through run.sh on a local database only. Each line says what was checked; any failure stops the run.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
create schema tt; grant usage on schema tt to public;
create function tt.ok(l text, b boolean) returns text language plpgsql as $$ begin if b is not true then raise exception 'FAILED: %', l; end if; return 'ok - '||l; end $$;
create function tt.no(l text, q text, pat text) returns text language plpgsql as $$ begin begin execute q; exception when others then
 if sqlerrm !~* pat then raise exception 'FAILED: % (other error: %)', l, sqlerrm; end if; return 'ok - '||l; end; raise exception 'FAILED: % (it was allowed)', l; end $$;
create function tt.me(p text) returns void language sql as $$ select set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', ('00000000-0000-0000-0000-0000000000'||p), 'role','authenticated','aal','aal2')::text end, false) $$;
create function tt.sha(t text) returns text language sql as $$ select encode(extensions.digest(t,'sha256'),'hex') $$;

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','b1','b2']) x;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'),
 ('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values
 (:'s1','ST1','Student','Asha','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 5","section":"A","father_name":"Ravi","father_phone":"98765 00001"}'),
 (:'s1','ST2','Student','Bala','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"B","mother_name":"Mala","mother_mobile":"+919876500001"}'),
 (:'s1','ST3','Student','Chitra','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"B","father_phone":"9876500003"}'),
 (:'s1','D1','Driver & Cleaner','Kumar','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000009"}'),
 (:'s2','ST1','Student','Other','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 5","section":"A","father_phone":"9876500001"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values
 (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Principal',array['Bus Devices'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b2','b2@t.test','Cashier-Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1');
insert into public.school_transport_routes(id,school_id,route_name,start_point,end_point) values ('20000000-0000-0000-0000-000000000001',:'s1','North','Town','School'),('20000000-0000-0000-0000-000000000002',:'s2','Other','Town','School');
-- a road going east along latitude 12.78; 0.01 degree of longitude is about 1.08 km. Stops at 0, 2, 4 km and the school at 6 km.
insert into public.school_transport_stops(id,school_id,route_id,stop_name,stop_order,latitude,longitude) select ('30000000-0000-0000-0000-00000000000'||g)::uuid, :'s1','20000000-0000-0000-0000-000000000001','Stop '||g,g,12.78,78.70+(g-1)*0.0184 from generate_series(1,3) g;
insert into public.school_transport_buses(id,school_id,route_id,registration_number,bus_number,driver_person_id) values
 ('40000000-0000-0000-0000-000000000001',:'s1','20000000-0000-0000-0000-000000000001','TN 23 A 1','7','D1'),('40000000-0000-0000-0000-000000000002',:'s1','20000000-0000-0000-0000-000000000001','TN 23 A 2',null,null),('40000000-0000-0000-0000-000000000003',:'s2','20000000-0000-0000-0000-000000000002','TN 23 B 9',null,null);
insert into public.school_transport_allotments(school_id,student_person_id,route_id,bus_id,pickup_stop_id,start_date) values
 (:'s1','ST1','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',current_date-30),
 (:'s1','ST2','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001',current_date-30),
 (:'s1','ST3','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003',current_date-30);
\set bus 40000000-0000-0000-0000-000000000001
\set bus2 40000000-0000-0000-0000-000000000002
insert into public.transport_parents(school_id, phone, status, activated_at) values (:'s1','+919876500001','active',now()),(:'s1','+919876500003','active',now()),(:'s2','+919876500001','active',now());
insert into public.transport_parent_sessions(parent_id, token_hash) select id, tt.sha(case when school_id = :'s2' then 'other' else 'p'||right(phone, 1) end) from public.transport_parents;
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_save_settings(:'s1','{"school_lat":12.78,"school_lng":78.7552,"near_minutes":5}') \g /dev/null
select public.transport_create_device_code(:'s1', :'bus')->>'code' as c1 \gset
select public.transport_create_device_code(:'s1', :'bus2')->>'code' as c2 \gset
reset role; select tt.me('') \g /dev/null
select public.transport_api_device_activate(tt.sha(:'c1'), tt.sha('dev1'), '{}') \g /dev/null
select public.transport_api_device_activate(tt.sha(:'c2'), tt.sha('dev2'), '{}') \g /dev/null

-- time passes for everything that is stored, then the phone sends one position: metres east of stop 1, accuracy
create function tt.age(s int) returns void language plpgsql as $$ declare d interval := make_interval(secs => s); begin
 update public.school_bus_gps_positions set recorded_at = recorded_at - d where recorded_at > now() - interval '2 days';
 update public.transport_trips set started_at = started_at - d, ended_at = ended_at - d, last_at = last_at - d, eta_at = eta_at - d, doubt_at = doubt_at - d where true;
 update public.transport_trip_stops set arrived_at = arrived_at - d, departed_at = departed_at - d, eta = eta - d, told_eta = told_eta - d, held_at = held_at - d, planned_at = planned_at - d where true;
 update public.transport_notifications set at = at - d, data = data || jsonb_strip_nulls(jsonb_build_object('eta', (data->>'eta')::timestamptz - d)) where true; end $$;
create function tt.go(s int, x float8, acc int default 10, token text default 'dev1') returns void language plpgsql as $$ begin perform tt.age(s);
 perform public.transport_api_device_sync(tt.sha(token), jsonb_build_array(jsonb_build_object('lat',12.78,'lng',78.70+x/108440.0,'speed',36,'heading',90,'accuracy',acc,'t',round(extract(epoch from clock_timestamp())*1000))), '{}'); end $$;
create function tt.trip() returns public.transport_trips language sql stable as $$ select * from public.transport_trips where bus_id = '40000000-0000-0000-0000-000000000001' order by started_at desc limit 1 $$;
/** what the parent of one student has heard, in order */
create function tt.heard(p text) returns text language sql stable as $$ select coalesce(string_agg(kind, ',' order by id), '') from public.transport_notifications where p = any(student_ids) and kind <> 'trip_started' $$;
create function tt.x() returns int language sql stable as $$ select round((last_lng - 78.70) * 108440)::int from tt.trip() $$;

-- ---------- the steps before a stop ----------
select public.transport_api_device_trip(tt.sha('dev1'),'start','morning') \g /dev/null
select tt.go(30, -3000 + g * 300) from generate_series(1, 14) g \g /dev/null
select tt.ok('the bus of stop 3 is not announced too early', (select extract(epoch from eta - now()) > 300 from public.transport_trip_stops where trip_id = (tt.trip()).id and seq = 3) and tt.heard('ST3') = '');
select tt.go(50, 1700) \g /dev/null
select tt.go(20, 1900) \g /dev/null
select tt.ok('5 minutes before: approaching, once', tt.heard('ST3') = 'near');
select tt.ok('with the arrival time and the name of the child, as facts', (select data->>'stop' = 'Stop 3' and data->>'names' = 'Chitra' and (data->>'eta')::timestamptz between now() + interval '3 minutes' and now() + interval '5 minutes 5 seconds' from public.transport_notifications where kind = 'near' and 'ST3' = any(student_ids)));

-- ---------- poor GPS ----------
select tt.go(10, 2600, 300) \g /dev/null
select tt.ok('a vague position does not move the bus', tt.x() = 1900 and exists (select 1 from public.transport_events where kind = 'gps_weak'));
select tt.go(5, 9000) \g /dev/null
select tt.ok('a jump of 7 km does not move it either', tt.x() = 1900 and exists (select 1 from public.transport_events where kind = 'gps_jump') and tt.heard('ST3') = 'near');
select tt.go(5, 2050) \g /dev/null
select tt.ok('the next true position does', tt.x() = 2050 and (tt.trip()).doubt_at is null);
select tt.ok('no stop was marked by the jump', (select count(*) = 0 from public.transport_trip_stops where trip_id = (tt.trip()).id and seq > 2 and (passed or arrived_at is not null)));

-- ---------- held up ----------
select tt.go(30, 2050 + g) from generate_series(1, 15) g \g /dev/null
select tt.ok('standing in traffic: the new time is told', tt.heard('ST3') like 'near,held_up%');
select tt.ok('not with every position', (select count(*) = 2 from public.transport_notifications where kind = 'held_up' and 'ST3' = any(student_ids)));
select tt.ok('the parent at the stop already passed hears nothing about it', tt.heard('ST1') !~ 'held_up');

-- ---------- very near, one minute, there, gone ----------
delete from public.transport_notifications where kind = 'held_up';
update public.transport_trip_stops set told_eta = now() + interval '1 hour' where trip_id = (tt.trip()).id;
select tt.go(20, 2064 + g * 200) from generate_series(1, 6) g \g /dev/null
select tt.go(10, 3264 + g * 100, 80) from generate_series(1, 2) g \g /dev/null
select tt.ok('very near, once', tt.heard('ST3') = 'near,very_near');
select tt.go(10, 3560, 80) \g /dev/null
select tt.ok('one minute is not said without an exact position', (select extract(epoch from eta - now()) <= 75 from public.transport_trip_stops where trip_id = (tt.trip()).id and seq = 3) and tt.heard('ST3') = 'near,very_near');
select tt.go(5, 3610, 10) \g /dev/null
select tt.ok('with one it is', tt.heard('ST3') = 'near,very_near,one_minute');
select tt.go(10, 3700) \g /dev/null
select tt.go(20, 3900) \g /dev/null
select tt.go(5, 3950) \g /dev/null
select tt.ok('arrived, once', tt.heard('ST3') = 'near,very_near,one_minute,stop_reached');
select tt.go(20, 4150) \g /dev/null
select tt.go(5, 4230) \g /dev/null
select tt.go(5, 4290) \g /dev/null
select tt.ok('departed, once', tt.heard('ST3') = 'near,very_near,one_minute,stop_reached,departed');
select private.tp_tick() from generate_series(1, 3) \g /dev/null
select tt.ok('the minute job repeats nothing', tt.heard('ST3') = 'near,very_near,one_minute,stop_reached,departed');
select tt.ok('a bus first seen close by says only the most urgent step', tt.heard('ST1') !~ 'near,very_near,near' and (select count(*) = count(distinct (parent_id, trip_id, kind)) from public.transport_notifications where kind <> 'held_up'));

-- ---------- lost signal ----------
select tt.age(400) \g /dev/null
select private.tp_tick() \g /dev/null
select tt.ok('a lost signal: no arrival time and no announcement is made up', (tt.trip()).gps_lost and not exists (select 1 from public.transport_trip_stops where trip_id = (tt.trip()).id and eta is not null) and tt.heard('ST3') like '%departed');

-- ---------- after the trip ----------
select public.transport_api_device_trip(tt.sha('dev1'),'end',null) \g /dev/null
select count(*) as n0 from public.school_bus_gps_positions \gset
select tt.go(10, 5200) \g /dev/null
select tt.ok('after the trip no position is kept', (select count(*) = :n0 from public.school_bus_gps_positions));
select tt.ok('and the phone is told to rest', (select public.transport_api_device_state(tt.sha('dev1'))->'config'->>'track' = 'false'));
insert into public.transport_trip_schedules(school_id,bus_id,direction,start_time,end_time,weekdays) values (:'s1',:'bus','evening','00:00','23:59','{1,2,3,4,5,6,7}');
select tt.ok('a planned trip wakes it, also without internet', (select x->>'track' = 'true' and (x->>'from')::timestamptz < now() from private.tp_device_config(:'s1', :'bus') x));

-- ---------- the parent's phone ----------
select tt.ok('the voice is off until the parent wants it', (select not coalesce((notify->>'voice')::boolean, false) from public.transport_parents where school_id = :'s1' and phone like '%3'));
select public.transport_api_parent_prefs(tt.sha('p3'), '{"notify":{"voice":true,"hack":true},"language":"ta"}') \g /dev/null
select tt.ok('voice and language are kept with the parent, nothing else is', (select notify->>'voice' = 'true' and not notify ? 'hack' and language = 'ta' from public.transport_parents where school_id = :'s1' and phone like '%3'));
select tt.ok('the history of one child', (select jsonb_array_length(x->'items') = 6 and x->'items'->0->>'kind' = 'departed' from public.transport_api_portal_said(tt.sha('p3'),'ST3') x));
select tt.no('another child is refused', $$select public.transport_api_portal_said(tt.sha('p1'),'ST3')$$, 'not linked');
select tt.ok('two children, two buses: each has its own history', not (public.transport_api_portal_said(tt.sha('p1'),'ST2')::text ~ 'ST1') and jsonb_array_length(public.transport_api_portal_said(tt.sha('p1'),'ST2')->'items') = 0 and jsonb_array_length(public.transport_api_portal_said(tt.sha('p1'),'ST1')->'items') > 0);
select tt.ok('the same number at another school hears nothing of this one', public.transport_api_portal_said(tt.sha('other'))->'items' = '[]' and public.transport_api_portal_said(tt.sha('other'),'ST1')->'items' = '[]');
select public.transport_api_device_trip(tt.sha('dev2'),'start','morning') \g /dev/null
select tt.ok('right now: only messages of the last minutes', (select jsonb_agg(i->>'kind') = '["trip_started"]' and x->'items'->0->'students' = '["ST2"]' from public.transport_api_portal_said(tt.sha('p1')) x, jsonb_array_elements(x->'items') i group by x));
update public.school_people set details = details||'{"father_phone":"9876511111"}' where school_id = :'s1' and person_id = 'ST3';
select tt.ok('a child taken off the number takes its history along', public.transport_api_portal_said(tt.sha('p3'))->'items' = '[]');
select tt.no('and is refused at once', $$select public.transport_api_portal_said(tt.sha('p3'),'ST3')$$, 'not linked');
update public.school_people set details = details||'{"father_phone":"9876500003"}' where school_id = :'s1' and person_id = 'ST3';

-- ---------- the school's own wording ----------
set role authenticated; select tt.me('b2') \g /dev/null
select tt.no('a user without the page cannot change it', format('select public.transport_save_announcements(%L, %L)', :'s1', '{}'), 'cannot open');
select tt.me('a2') \g /dev/null
select tt.no('nor can another school', format('select public.transport_save_announcements(%L, %L)', :'s1', '{}'), 'cannot open');
select tt.me('b1') \g /dev/null
select public.transport_save_announcements(:'s1','{"off":["departed"],"texts":{"ta":{"near":"{bus} வருகிறது, {minutes}"},"en":{"stop_reached":"{bus} is here."}}}') \g /dev/null
select tt.ok('it is kept for each language', (select x->'texts'->'ta'->>'near' = '{bus} வருகிறது, {minutes}' and x->'off' = '["departed"]' and (x->>'voices')::int = 1 from public.transport_announcements(:'s1') x));
select tt.no('a sentence cannot ask for an unknown fact', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"texts":{"en":{"departed":"{bus} left, {minutes}"}}}'), 'cannot be used');
select tt.no('nor hide which bus it is', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"texts":{"en":{"near":"The bus is near"}}}'), 'must name the bus');
select tt.no('nor hold a web address', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"texts":{"en":{"near":"{bus} see https://x.test"}}}'), 'web address');
select tt.ok('a school begins with the female voice', public.transport_announcements(:'s1')->>'voice' = 'female');
select public.transport_save_announcements(:'s1','{"voice":"male"}') \g /dev/null
select tt.ok('the school chooses the voice, and nothing else changes', (select x->>'voice' = 'male' and x->'off' = '["departed"]' and x->'texts'->'en'->>'stop_reached' = '{bus} is here.' from public.transport_announcements(:'s1') x));
select tt.no('there are only two voices', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"voice":"robot"}'), 'female or the male');
select tt.no('and one of them is needed', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"voice":null}'), 'female or the male');
select tt.no('unknown announcements are refused', format('select public.transport_save_announcements(%L, %L)', :'s1', '{"off":["trip_started"]}'), 'not known');
select tt.no('the table cannot be read around the functions', 'select * from public.transport_announcement_texts', 'permission denied');
select public.transport_save_announcements(:'s1','{"texts":{"en":{"stop_reached":""}}}') \g /dev/null
select tt.ok('an empty text brings the standard sentence back', public.transport_announcements(:'s1')->'texts'->'en' = '{}');
reset role; select tt.me('') \g /dev/null
select tt.ok('the phone of the parent gets the wording of its language', public.transport_api_portal_said(tt.sha('p3'))->'texts'->>'near' like '%வருகிறது%');
select count(*) as d0 from public.transport_notifications where kind = 'departed' \gset
select private.tp_tell(tt.trip(), 'departed', now(), 'x', 'y', '30000000-0000-0000-0000-000000000003', 'again') \g /dev/null
select tt.ok('an announcement that is switched off is not made', (select count(*) = :d0 from public.transport_notifications where kind = 'departed'));
update public.transport_parent_sessions set push = '{"endpoint":"https://fcm.googleapis.com/x"}' where token_hash = tt.sha('p3');
insert into public.transport_notifications(parent_id, trip_id, kind, title, body, student_ids, dedupe) select id, (tt.trip()).id, 'near', 't', 'b', '{ST3}', 'push1' from public.transport_parents where school_id = :'s1' and phone like '%3';
select tt.ok('a push message carries it too', (select x->>'text' like '%வருகிறது%' from jsonb_array_elements(public.transport_api_push_claim(10)) x where x->>'kind' = 'near'));
insert into public.transport_notifications(parent_id, trip_id, kind, title, body, student_ids, dedupe) select p.id, (tt.trip()).id, k.kind, 't', 'b', '{ST3}', 'push2'||k.kind from public.transport_parents p cross join (values (1,'very_near'),(2,'stop_reached')) k(o, kind) where p.school_id = :'s1' and p.phone like '%3' order by k.o;
select tt.ok('"very near" is not sent any more once the bus has arrived', (select jsonb_agg(x->>'kind') = '["stop_reached"]' from jsonb_array_elements(public.transport_api_push_claim(10)) x));

-- ---------- use ----------
select tt.ok('positions and announcements are counted each day', (select gps_updates between 30 and 60 and announcements >= 8 from public.transport_usage_daily where school_id = :'s1' and day = private.stg_today()));
select tt.ok('results of examinations are not', (select announcements from public.transport_usage_daily where school_id = :'s1') = (select count(*) from public.transport_notifications n join public.transport_parents p on p.id = n.parent_id where p.school_id = :'s1' and n.trip_id is not null) + 2);  -- two "held up" were deleted above

-- ---------- packages: the school ----------
set role authenticated; select tt.me('a1') \g /dev/null
select tt.ok('a school that is there already starts on Free, watched and not limited', (select x->'package'->>'package_code' = 'FREE' and x->'package'->>'enforcement' = 'monitor' and (x->'usage'->>'active_buses')::int = 2 and (x->'usage'->>'percent')::numeric = 200 from public.transport_package_overview(:'s1') x));
select tt.ok('five packages with the agreed limits and prices', (select string_agg(concat_ws(' ', k->>'code', k->>'price_paise', k->>'bus_limit', k->>'student_limit'), ', ' order by o) = 'FREE 0 1 100, STARTER 29900 3 300, GROWTH 69900 10 1000, PREMIUM 149900 25 3000, CUSTOM 0' from jsonb_array_elements(public.transport_package_overview(:'s1')->'packages') with ordinality q(k, o)));
select tt.no('the price must be confirmed', format('select public.transport_request_package(%L,%L)', :'s1', 'STARTER'), 'Confirm the price');
select tt.me('b1') \g /dev/null
select tt.no('only the Admin of the school can ask', format('select public.transport_request_package(%L,%L,null,true)', :'s1', 'STARTER'), 'Only the school Admin');
select tt.me('a2') \g /dev/null
select tt.no('another school cannot see the package', format('select public.transport_package_overview(%L)', :'s1'), 'cannot open');
select tt.no('nor ask for it', format('select public.transport_request_package(%L,%L,null,true)', :'s1', 'STARTER'), 'Only the school Admin');
select tt.no('a school cannot open the dashboard of RADX', 'select public.cc_tp_overview()', 'gateway_required');
select tt.no('nor set its own package', format('select public.cc_tp_action(%L,%L,%L)', 'assign', json_build_object('school_id', :'s2', 'code', 'PREMIUM'), 'because'), 'gateway_required');
select tt.no('nor write the tables', 'update public.transport_subscriptions set price_paise = 0', 'permission denied');
select tt.no('nor read what others use', 'select * from public.transport_usage_daily', 'permission denied');
select tt.me('a1') \g /dev/null
select public.transport_request_package(:'s1','STARTER','We bought a third bus',true) \g /dev/null
select tt.no('one request at a time', format('select public.transport_request_package(%L,%L,null,true)', :'s1', 'GROWTH'), 'already waiting');
select tt.ok('nothing changes before RADX decides', (select x->'package'->>'package_code' = 'FREE' and x->'request'->>'status' = 'pending' from public.transport_package_overview(:'s1') x));

-- ---------- packages: RADX ----------
reset role;
select (date_trunc('month', private.stg_today()) + interval '1 month')::date as nextm \gset
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000f1','owner@t.test'),('00000000-0000-0000-0000-0000000000f2','reader@t.test'),('00000000-0000-0000-0000-0000000000f3','tech@t.test');
insert into public.platform_admins(user_id,email,full_name,role_code,must_change_password) values ('00000000-0000-0000-0000-0000000000f1','owner@t.test','Owner','super_owner',false),('00000000-0000-0000-0000-0000000000f2','reader@t.test','Reader','read_only_analyst',false),('00000000-0000-0000-0000-0000000000f3','tech@t.test','Tech','technical_admin',false);
create function tt.radx(p text) returns void language sql security definer as $$ select tt.me(p), set_config('request.headers', json_build_object('x-radx-gateway', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret'))::text, false) $$;
create function tt.row(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.cc_tp_overview()->'schools') x where x->>'school_id' = p $$;
create function tt.do(a text, p jsonb, r text default 'Agreed by phone') returns jsonb language sql as $$ select public.cc_tp_action(a, p, r) $$;
select private.platform_collect() \g /dev/null
select tt.ok('RADX was told of the request, and of a full package once', (select count(*) = 1 from public.platform_notifications where title like 'Transport package request:%') and (select count(*) = 1 from public.platform_notifications where title like 'Transport 200\% used:%'));
select tt.ok('and so was the school', (select count(*) = 1 from public.billing_notifications where school_id = :'s1' and kind = 'transport_usage' and severity = 'warning'));
set role authenticated; select tt.radx('f1') \g /dev/null
select tt.ok('the dashboard shows package, buses, students, use and share', (select x->>'school_name' = 'School One' and (x->>'buses')::int = 2 and (x->>'active_buses')::int = 2 and (x->>'students')::int = 3 and (x->>'gps_today')::int > 30 and (x->>'announcements_today')::int > 7 and (x->>'percent')::numeric = 200 and x->'request'->>'package_code' = 'STARTER' from tt.row(:'s1') x));
select tt.ok('it holds no place, child or parent', public.cc_tp_overview()::text !~ '(12\.78|Asha|Bala|98765)' and public.cc_tp_school(:'s1')::text !~ '(12\.78|Asha|Bala|98765)');
select tt.no('every change needs a reason', format('select public.cc_tp_action(%L,%L,%L)', 'enforcement', json_build_object('school_id', :'s1', 'enforcement', 'enforce'), ''), 'reason');
select tt.radx('f2') \g /dev/null
select tt.no('a read-only user cannot change a package', format('select tt.do(%L,%L)', 'assign', json_build_object('school_id', :'s1', 'code', 'PREMIUM')), 'forbidden');
select tt.radx('f3') \g /dev/null
select tt.ok('someone without billing rights sees use, but no money', (select x->'revenue_paise' = 'null' and not (x->'schools'->0 ? 'price_paise') from public.cc_tp_overview() x) and public.cc_tp_school(:'s1')->'charges' = 'null');
select tt.radx('f1') \g /dev/null
select tt.do('decide_request', jsonb_build_object('request_id', tt.row(:'s1')->'request'->>'id', 'decision', 'approve')) \g /dev/null
select tt.ok('approved: the limits count at once, the price from next month', (select x->>'package_code' = 'STARTER' and (x->>'bus_limit')::int = 3 and (x->>'price_paise')::int = 0 and (x->'pending'->>'price_paise')::int = 29900 and (x->>'pending_from')::date = :'nextm' and x->'request' = 'null' from tt.row(:'s1') x));
select tt.ok('this month costs nothing', (public.cc_tp_overview()->>'revenue_paise')::int = 0);
reset role;
select private.tp_run_packages() \g /dev/null
select tt.ok('and nothing is written to an invoice', not exists (select 1 from public.transport_month_charges) and not exists (select 1 from public.storage_adjustments));
-- the first of next month
update public.transport_subscriptions set pending_from = date_trunc('month', private.stg_today())::date where school_id = :'s1';
select private.tp_run_packages() from generate_series(1,3) \g /dev/null
select tt.ok('from the next month there is one invoice line for each month', (select count(*) = 1 and min(amount_paise) = 29900 from public.transport_month_charges where school_id = :'s1') and (select count(*) = 1 and min(amount_paise) = 29900 and min(description) like 'Transport package Starter, %' and min(status) = 'pending' from public.storage_adjustments where school_id = :'s1'));
select tt.ok('the school was told first', exists (select 1 from public.billing_notifications where school_id = :'s1' and title like 'Starter transport package from%' and body like '%299.00%'));
set role authenticated; select tt.radx('f1') \g /dev/null
select tt.ok('the monthly revenue is right', (public.cc_tp_overview()->>'revenue_paise')::int = 29900 and (select (x->>'amount_paise')::int = 29900 from jsonb_array_elements(public.cc_tp_overview()->'months') x order by x->>'month' desc limit 1));
select tt.do('assign', jsonb_build_object('school_id', :'s1', 'code', 'GROWTH', 'enforce', true)) \g /dev/null
select tt.ok('a later upgrade keeps the price of this month', (select x->>'package_code' = 'GROWTH' and (x->>'bus_limit')::int = 10 and (x->>'price_paise')::int = 29900 and (x->'pending'->>'price_paise')::int = 69900 and x->>'enforcement' = 'enforce' from tt.row(:'s1') x));
select tt.do('assign', jsonb_build_object('school_id', :'s1', 'code', 'FREE')) \g /dev/null
select tt.ok('a downgrade waits for the next month', (select x->>'package_code' = 'GROWTH' and x->'pending'->>'package_code' = 'FREE' from tt.row(:'s1') x));
reset role;
update public.transport_subscriptions set pending_from = date_trunc('month', private.stg_today())::date where school_id = :'s1'; select private.tp_run_packages() \g /dev/null
select tt.ok('then it holds, and no second line is written', (select package_code = 'FREE' and paid_from is null and price_paise = 0 from public.transport_subscriptions where school_id = :'s1') and (select count(*) = 1 from public.transport_month_charges where school_id = :'s1'));
select tt.ok('two buses stay although Free has one', (select count(*) = 2 from public.school_transport_buses where school_id = :'s1' and status = 'active'));
select tt.no('but a further one is refused, in clear words', format('insert into public.school_transport_buses(school_id,route_id,registration_number) values (%L,%L,%L)', :'s1', '20000000-0000-0000-0000-000000000001', 'TN 23 A 3'), 'Free transport package allows 1 active bus');
insert into public.school_transport_buses(school_id,route_id,registration_number,status) values (:'s1','20000000-0000-0000-0000-000000000001','TN 23 A 3','maintenance');
select tt.no('also when it is set active later', $$update public.school_transport_buses set status = 'active' where registration_number = 'TN 23 A 3'$$, 'allows 1 active bus');
update public.transport_subscriptions set student_limit = 3 where school_id = :'s1';
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'s1','ST4','Student','Deva','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"B"}');
select tt.no('and a student above the limit', format('insert into public.school_transport_allotments(school_id,student_person_id,route_id,bus_id) values (%L,%L,%L,%L)', :'s1', 'ST4', '20000000-0000-0000-0000-000000000001', :'bus'), 'allows 3 bus students');
select tt.ok('the GPS interval of the package counts now', (private.tp_device_config(:'s1', :'bus')->>'moving_seconds')::int = 30 and (private.tp_device_config(:'s2', '40000000-0000-0000-0000-000000000003')->>'moving_seconds')::int = 10);

-- ---------- 80 % ----------
update public.transport_subscriptions set enforcement = 'monitor', bus_limit = null, student_limit = 5, alert_step = 0 where school_id = :'s1';
insert into public.school_transport_allotments(school_id,student_person_id,route_id,bus_id) values (:'s1','ST4','20000000-0000-0000-0000-000000000001',:'bus');
select tt.ok('80 % is reported once, to the school and to RADX', (select count(*) = 1 from public.billing_notifications where school_id = :'s1' and title = 'Transport package 80% used' and body like '4 of 5 bus students%Nothing extra is charged%') and (select count(*) = 1 from public.platform_events where payload->>'title' = 'Transport 80% used: School One'));
update public.school_transport_allotments set notes = 'x' where school_id = :'s1';
select tt.ok('not again while it stays there', (select count(*) = 1 from public.billing_notifications where school_id = :'s1' and title = 'Transport package 80% used'));
select tt.ok('use above a limit is never charged', (select count(*) = 1 from public.storage_adjustments where school_id = :'s1'));

-- ---------- the price list ----------
set role authenticated; select tt.radx('f1') \g /dev/null
select tt.do('assign', jsonb_build_object('school_id', :'s2', 'code', 'STARTER')) \g /dev/null
select tt.do('save_package', '{"code":"STARTER","price_paise":34900,"bus_limit":4,"student_limit":350,"gps_seconds":20,"daily_gps":null}') \g /dev/null
select tt.ok('a new price does not change what a school agreed to', (select (x->'pending'->>'price_paise')::int = 29900 and (x->>'bus_limit')::int = 3 from tt.row(:'s2') x));
select tt.do('cancel_pending', jsonb_build_object('school_id', :'s2')) \g /dev/null
select tt.do('save_package', '{"code":"STARTER","price_paise":34900,"apply":true}') \g /dev/null
select tt.ok('unless RADX applies it, from next month and with a message', (select (x->'pending'->>'price_paise')::int = 34900 and (x->>'price_paise')::int = 0 from tt.row(:'s2') x));
select tt.no('Free stays free', $$select tt.do('save_package', '{"code":"FREE","price_paise":100}')$$, 'has no price');
select tt.no('a strange limit is refused', $$select tt.do('save_package', '{"code":"GROWTH","bus_limit":-3}')$$, 'outside its allowed range');
select tt.do('assign', jsonb_build_object('school_id', :'s2', 'code', 'CUSTOM', 'price_paise', 250000, 'bus_limit', 60, 'student_limit', 9000, 'gps_seconds', 5)) \g /dev/null
select tt.ok('a custom package has its own limits and price', (select x->>'package_code' = 'CUSTOM' and (x->>'bus_limit')::int = 60 and (x->'pending'->>'price_paise')::int = 250000 from tt.row(:'s2') x));
select tt.ok('everything is in the audit trail and in the history', (select jsonb_array_length(x->'history') >= 4 from public.cc_tp_school(:'s2') x));
reset role;
select tt.ok('with the reason', (select count(*) >= 8 and bool_and(reason is not null) from public.platform_audit_logs where action like 'transport.%'));
select private.stg_issue(:'s1', null) \g /dev/null
select tt.ok('the package line is on the next RADX invoice', (select lines::text like '%Transport package Starter%' from public.subscription_invoices where school_id = :'s1' order by issued_at desc limit 1));
select tt.ok('nobody but the functions may write', not exists (select 1 from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name in ('transport_packages','transport_subscriptions','transport_package_requests','transport_month_charges','transport_usage_daily','transport_announcement_texts')));
select tt.ok('no helper is open to browsers', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname like 'tp\_%' or p.proname like 'transport\_api\_%') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))));
