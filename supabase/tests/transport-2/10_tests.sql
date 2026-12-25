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

-- ---------- who may do what ----------
set role authenticated; select tt.me('b2') \g /dev/null
select tt.no('a user without the page cannot open Bus Devices', format('select public.transport_devices_overview(%L)', :'s1'), 'cannot open');
select tt.no('nor make an activation QR', format('select public.transport_create_device_code(%L,%L)', :'s1', :'bus'), 'cannot open');
select tt.me('a2') \g /dev/null
select tt.no('another school cannot make one for this bus', format('select public.transport_create_device_code(%L,%L)', :'s2', :'bus'), 'not found');
select tt.no('another school cannot open this school', format('select public.transport_parents_overview(%L)', :'s1'), 'cannot open');
select tt.me('b1') \g /dev/null
select tt.ok('a user with the page can', jsonb_array_length(public.transport_devices_overview(:'s1')->'buses') = 2);
select tt.no('but Parent Access is a separate page', format('select public.transport_parents_overview(%L)', :'s1'), 'cannot open');
select tt.no('tables cannot be read around the functions', 'select * from public.transport_devices', 'permission denied');
select tt.no('sign-in data cannot be read', 'select * from public.transport_parents', 'permission denied');
select tt.no('portal users cannot call device functions', $$select public.transport_api_device_state('x')$$, 'permission denied');
set role anon;
select tt.no('visitors cannot call parent functions', $$select public.transport_api_parent_home('x')$$, 'permission denied');
select tt.no('visitors cannot call portal functions', $$select public.transport_devices_overview('x')$$, 'permission denied');
set role authenticated;

-- ---------- device ----------
select tt.me('a1') \g /dev/null
select public.transport_save_settings(:'s1','{"school_lat":12.78,"school_lng":78.7552,"near_minutes":5}') \g /dev/null
select public.transport_create_device_code(:'s1', :'bus')->>'code' as c1 \gset
select public.transport_create_device_code(:'s1', :'bus')->>'code' as c2 \gset
reset role; select tt.me('') \g /dev/null
select tt.ok('only hashes are stored', not exists (select 1 from public.transport_device_codes where code_hash in (:'c1', :'c2')) and exists (select 1 from public.transport_device_codes where code_hash = tt.sha(:'c2')));
set role service_role;
select tt.no('a newer QR cancels the older one', format('select public.transport_api_device_peek(tt.sha(%L))', :'c1'), 'not valid');
select tt.ok('the QR names the school and the bus', (select x->'school'->>'name' = 'School One' and x->'bus'->>'number' = '7' from public.transport_api_device_peek(tt.sha(:'c2')) x));
select public.transport_api_device_activate(tt.sha(:'c2'), tt.sha('dev1'), '{"platform":"Android","model":"Test phone","version":"1"}') \g /dev/null
select tt.no('a QR works once', format('select public.transport_api_device_activate(tt.sha(%L), %L, %L)', :'c2', 'h', '{}'), 'already been used');
select tt.ok('the device knows its bus, driver and route', (select x->'driver'->>'name' = 'Kumar' and x->'route'->>'name' = 'North' and x->'bus'->>'registration' = 'TN 23 A 1' from public.transport_api_device_state(tt.sha('dev1')) x));
select tt.no('an unknown device is refused', $$select public.transport_api_device_state('nope')$$, 'not registered');
set role authenticated; select tt.me('a1') \g /dev/null
select tt.no('a second device needs Replace', format('select public.transport_create_device_code(%L,%L)', :'s1', :'bus'), 'Replace device');

-- ---------- parents ----------
select public.transport_parents_overview(:'s1')->>'qr_token' as qr \gset
select tt.no('no code for a number without a bus student', format('select public.transport_create_parent_codes(%L, array[%L])', :'s1', '+919999999999'), 'belongs to no student');
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as pc \gset
select public.transport_create_parent_codes(:'s1', array['+919876500003'])->0->>'code' as pc3 \gset
set role service_role; select tt.me('') \g /dev/null
select tt.ok('the school QR names the school', public.transport_api_school(:'qr')->>'id' = :'s1');
select tt.no('an unknown school QR is refused', $$select public.transport_api_school('zzz')$$, 'not valid');
select tt.ok('the number alone is not enough', not (public.transport_api_parent_code(:'s1','9876500001','')->>'ok')::boolean);
select tt.ok('a wrong number and a wrong code get the same answer', public.transport_api_parent_code(:'s1','9876500001','AAAA-AAAA') = public.transport_api_parent_code(:'s1','9111111111','AAAA-AAAA'));
select tt.ok('the code of another parent does not work', not (public.transport_api_parent_code(:'s1','9876500001',:'pc3')->>'ok')::boolean);
select tt.ok('the code works at its own school only', not (public.transport_api_parent_code(:'s2','9876500001',:'pc')->>'ok')::boolean);
select tt.ok('the right code is accepted, in any writing', (public.transport_api_parent_code(:'s1','+91 98765 00001',lower(replace(:'pc','-',' ')))->>'ok')::boolean);
select tt.ok('a short password is refused', public.transport_api_parent_code(:'s1','9876500001',:'pc','short','x','')->>'error' like 'Choose a password%');
select tt.ok('activation signs the parent in', (public.transport_api_parent_code(:'s1','9876500001',:'pc','longpassword',tt.sha('p1'),'ua')->>'ok')::boolean);
select tt.ok('the code is used up', not (public.transport_api_parent_code(:'s1','9876500001',:'pc','otherpassword',tt.sha('px'),'ua')->>'ok')::boolean);
select tt.ok('both children are found, from father and mother numbers', (select jsonb_agg(c->>'name') from jsonb_array_elements(public.transport_api_parent_home(tt.sha('p1'))->'children') c) = '["Asha","Bala"]');
select tt.ok('each with the right bus', (select jsonb_agg(c->'transport'->>'registration') from jsonb_array_elements(public.transport_api_parent_home(tt.sha('p1'))->'children') c) = '["TN 23 A 1","TN 23 A 2"]');
select tt.ok('the driver number is not shared unless the school says so', public.transport_api_parent_home(tt.sha('p1'))::text not like '%9000000009%');
select tt.no('another child is refused', format('select public.transport_api_parent_live(tt.sha(%L), %L)', 'p1', 'ST3'), 'not linked');
select tt.no('its history too', format('select public.transport_api_parent_history(tt.sha(%L), %L)', 'p1', 'ST3'), 'not linked');
select tt.ok('sign in with the password', (public.transport_api_parent_login(:'s1','9876500001','longpassword',tt.sha('p2'),'ua')->>'ok')::boolean);
select tt.ok('five wrong passwords lock the account', (select bool_and(not (public.transport_api_parent_login(:'s1','9876500001','bad'||g,tt.sha('z'||g),'ua')->>'ok')::boolean) from generate_series(1,5) g) and public.transport_api_parent_login(:'s1','9876500001','longpassword',tt.sha('zz'),'ua')->>'status' = '429');
select tt.ok('the lock does not sign out phones already in use', public.transport_api_parent_home(tt.sha('p1')) is not null);
select tt.ok('activate the third parent', (public.transport_api_parent_code(:'s1','9876500003',:'pc3','longpassword',tt.sha('p3'),'ua')->>'ok')::boolean);
select tt.ok('rate limit counts', (select array_agg(public.transport_api_rate('k', 2, 3600)) from generate_series(1,3)) = array[true,true,false]);

-- ---------- drives. drive(token, start, metres per step, seconds per step, steps, offset north in metres) ----------
reset role;
create function tt.drive(p_token text, p_from timestamptz, p_x float8, p_step float8, p_secs int, p_n int, p_north float8 default 0) returns jsonb language sql as $$
 select public.transport_api_device_sync(tt.sha(p_token), (select jsonb_agg(jsonb_build_object('lat', 12.78 + p_north/111195, 'lng', 78.70 + (p_x + g*p_step)/108440.0, 'speed', p_step/p_secs*3.6, 'heading', 90, 'accuracy', 12, 't', round(extract(epoch from p_from)*1000 + g*p_secs*1000))) from generate_series(0, p_n-1) g), '{"battery":80,"charging":true,"queued":0,"gps":"ok","network":"online"}') $$;
create function tt.trip() returns public.transport_trips language sql stable as $$ select * from public.transport_trips where bus_id = '40000000-0000-0000-0000-000000000001' order by started_at desc limit 1 $$;
create function tt.reached() returns text language sql stable as $$ select string_agg(stop_key, ',' order by seq) from (select case stop_key when 'school' then 'school' else right(stop_key,1) end stop_key, seq from public.transport_trip_stops where trip_id = (tt.trip()).id and arrived_at is not null) q $$;

-- outside every plan a position is stored, but no trip begins and parents see nothing
select now()-interval '3 hours' as t0 \gset
select tt.ok('positions are stored', (tt.drive('dev1', :'t0', -500, 100, 10, 3)->>'accepted')::int = 3);
select tt.ok('sending the same ones again stores nothing twice', (tt.drive('dev1', :'t0', -500, 100, 10, 3) is not null) and (select count(*) from public.school_bus_gps_positions) = 3);
select tt.ok('no trip without a plan or the driver', not exists (select 1 from public.transport_trips));
select tt.ok('so the place of the bus is not shown to parents', public.transport_api_parent_live(tt.sha('p1'),'ST1')->'position' = 'null');
select tt.ok('bad positions are left out, good ones kept', (select (x->>'accepted')::int = 1 and (x->>'refused')::int = 5 from public.transport_api_device_sync(tt.sha('dev1'), jsonb_build_array(
 '{"lat":0,"lng":0,"t":1}', '{"lat":"x","lng":1,"t":1}', '{"lat":95,"lng":1,"t":1}', jsonb_build_object('lat',12.7,'lng',78.7,'t',extract(epoch from now()+interval '1 hour')*1000), jsonb_build_object('lat',12.7,'lng',78.7,'t',extract(epoch from now()-interval '90 hours')*1000), jsonb_build_object('lat',12.7799,'lng',78.695,'t',round(extract(epoch from now()-interval '170 minutes')*1000))), '{}') x));

-- three complete trips on earlier days teach the road and the usual times (240 s for each 2 km)
insert into public.transport_trip_schedules(id,school_id,bus_id,direction,start_time,end_time,weekdays) select '50000000-0000-0000-0000-000000000001',:'s1',:'bus','morning',time '00:00',time '23:59','{1,2,3,4,5,6,7}';
do $$ declare d int; base timestamptz; begin
 foreach d in array array[3,2,1] loop
  base := date_trunc('day', (now() at time zone 'Asia/Kolkata') - make_interval(days => d)) at time zone 'Asia/Kolkata' + interval '7 hours';
  if base < now() - interval '71 hours' then base := now() - interval '71 hours'; end if;
  perform tt.drive('dev1', base, -600, 83.3, 10, 90);
 end loop; end $$;
select tt.ok('trips start by themselves and end at school', (select count(*) = 3 and bool_and(status = 'completed' and end_reason = 'arrived' and started_by = 'schedule') from public.transport_trips));
select tt.ok('every stop was reached in order', tt.reached() = '1,2,3,school');
select tt.ok('the road was learned once', (select count(*) = 1 and min(jsonb_array_length(points)) > 50 from public.transport_route_paths));
select tt.ok('old trips do not send messages', not exists (select 1 from public.transport_notifications));

-- today's trip, live
select tt.drive('dev1', now()-interval '200 seconds', -200, 83.3, 10, 20) \g /dev/null
select tt.ok('a new trip runs', (tt.trip()).status = 'running' and tt.reached() = '1');
select tt.ok('estimates come from earlier trips', (select bool_and(eta_basis = 'history') and count(*) = 3 from public.transport_trip_stops where trip_id = (tt.trip()).id and eta is not null));
select tt.ok('the estimate for stop 2 is close to the truth', (select abs(extract(epoch from eta - now()) - (2000-(-200+19*83.3))/8.33) < 45 from public.transport_trip_stops where trip_id = (tt.trip()).id and seq = 2));
select tt.ok('estimates go in the order of the stops', (select bool_and(eta > before) from (select eta, lag(eta) over (order by seq) before from public.transport_trip_stops where trip_id = (tt.trip()).id and eta is not null) q where before is not null));
select tt.ok('the parent sees the live bus', (select x->'position'->>'lat' like '12.78%' and x->'trip'->>'status' = 'running' and x->>'stop_key' like '%002' and x->>'channel' like 'bus-%' from public.transport_api_parent_live(tt.sha('p1'),'ST1') x));
select tt.ok('the other child''s bus is not running', public.transport_api_parent_live(tt.sha('p1'),'ST2')->'trip' = 'null');
select tt.ok('both parents of this bus hear that it started', (select count(*) = 2 from public.transport_notifications where kind = 'trip_started'));
select tt.ok('only the parent at stop 2 hears that it is near', (select count(*) = 1 and min(student_ids[1]) = 'ST1' from public.transport_notifications where kind = 'near' and title like '%Stop 2'));
select tt.ok('two children with one number: only the one on this bus is named', (select student_ids = array['ST1'] from public.transport_notifications n join public.transport_parents p on p.id = n.parent_id where kind = 'trip_started' and p.phone = '+919876500001'));

-- a detour: 900 m north of the road for more than a minute
update public.transport_trips set last_at = last_at where id = (tt.trip()).id;
select tt.drive('dev1', now()+interval '1 second', 1400, 1, 10, 9, 900) \g /dev/null
select tt.ok('a detour is noticed', (tt.trip()).deviating and exists (select 1 from public.transport_events where kind = 'deviation'));
select tt.ok('parents are not alarmed by it', not exists (select 1 from public.transport_notifications where kind = 'deviation'));
select tt.drive('dev1', now()+interval '92 seconds', 1500, 1, 5, 2) \g /dev/null
select tt.ok('and its end too', not (tt.trip()).deviating and exists (select 1 from public.transport_events where kind = 'deviation_over'));

-- lost signal
update public.transport_trips set last_at = now()-interval '7 minutes' where status = 'running';
select private.tp_tick() \g /dev/null
select tt.ok('a lost signal is noticed', (tt.trip()).gps_lost and exists (select 1 from public.transport_events where kind = 'gps_lost'));
select tt.ok('and no arrival time is made up meanwhile', not exists (select 1 from public.transport_trip_stops where trip_id = (tt.trip()).id and eta is not null) and not (public.transport_api_parent_live(tt.sha('p1'),'ST1')::text ~ '"eta": "'));
-- the driver ends it
select public.transport_api_device_trip(tt.sha('dev1'),'end',null) \g /dev/null
select tt.ok('the driver can end a trip', (tt.trip()).end_reason = 'driver');
select public.transport_api_device_trip(tt.sha('dev1'),'start','evening') \g /dev/null
select tt.ok('and start the evening trip: school first, stops the other way round', (select string_agg(right(stop_key,1), '' order by seq) = 'l321' from public.transport_trip_stops where trip_id = (tt.trip()).id));
select tt.no('two trips at once are refused', $$select public.transport_api_device_trip(tt.sha('dev1'),'start','morning')$$, 'already running');
-- lateness: planned 25 minutes ago, not reached
update public.transport_trip_stops set planned_at = now()-interval '25 minutes' where trip_id = (tt.trip()).id and seq = 1;
select private.tp_tick() \g /dev/null
select private.tp_tick() \g /dev/null
select tt.ok('a late bus is noticed once', (tt.trip()).delay_minutes between 25 and 26 and (select count(*) = 1 from public.transport_events where kind = 'delayed'));
update public.transport_trips set started_at = now()-interval '5 hours' where status = 'running';
select private.tp_tick() \g /dev/null
select tt.ok('a forgotten trip ends by itself', (select end_reason = 'timeout' from public.transport_trips where direction = 'evening'));

-- a changed stop makes the learned road invalid
update public.school_transport_stops set longitude = longitude + 0.001 where stop_order = 1 and school_id = :'s1';
select tt.ok('moving a stop forgets the learned road', not exists (select 1 from public.transport_route_paths));

-- ---------- replace, revoke ----------
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_device_code(:'s1', :'bus', true)->>'code' as c3 \gset
set role service_role; select tt.me('') \g /dev/null
select tt.ok('the old device works until the new one is ready', public.transport_api_device_state(tt.sha('dev1')) is not null);
select public.transport_api_device_activate(tt.sha(:'c3'), tt.sha('dev2'), '{"model":"New phone"}') \g /dev/null
select tt.no('then it is refused', $$select public.transport_api_device_sync(tt.sha('dev1'),'[]','{}')$$, 'taken over');
reset role;
select tt.ok('the movement history stays with the bus', (select count(*) > 250 from public.school_bus_gps_positions where bus_id = :'bus') and (select count(*) = 1 from public.school_bus_gps_devices where bus_id = :'bus'));
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_revoke_device(:'s1', :'bus', 'Lost') \g /dev/null
set role service_role; select tt.me('') \g /dev/null
select tt.no('a revoked device is refused at once', $$select public.transport_api_device_state(tt.sha('dev2'))$$, 'switched this device off');
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as pc4 \gset
select public.transport_revoke_parent(:'s1','+919876500001') \g /dev/null
set role service_role; select tt.me('') \g /dev/null
select tt.no('a revoked parent is signed out', $$select public.transport_api_parent_home(tt.sha('p1'))$$, 'sign in');
select tt.ok('and an open code of theirs is void', not (public.transport_api_parent_code(:'s1','9876500001',:'pc4')->>'ok')::boolean);
reset role;
update public.school_people set details = details||'{"father_phone":"9876511111"}' where school_id = :'s1' and person_id = 'ST3';
select tt.ok('a number taken out of the admission record loses the child at once', jsonb_array_length(public.transport_api_parent_home(tt.sha('p3'))->'children') = 0);
update public.school_tenants set account_status = 'suspended' where school_id = :'s1';
select tt.no('a suspended school is closed to parents', $$select public.transport_api_parent_home(tt.sha('p3'))$$, 'paused');
select tt.ok('the audit log has it all, without codes', (select count(distinct action) >= 7 from public.school_audit_logs where module = 'Transport') and not exists (select 1 from public.school_audit_logs where details::text like '%'||:'c3'||'%'));
