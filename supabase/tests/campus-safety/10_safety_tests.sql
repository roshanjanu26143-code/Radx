\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
create function pg_temp.ok(p boolean, l text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', l; end if; raise warning 'ok %', l; end; $$;
create function pg_temp.err(p_sql text, p_like text, l text) returns void language plpgsql as $$ begin
 begin execute p_sql; exception when others then if sqlerrm like p_like then raise warning 'ok %', l; return; end if; raise exception 'FAIL % (got: %)', l, sqlerrm; end;
 raise exception 'FAIL % (no error)', l; end; $$;
-- act as a signed-in person; null = nobody
create function pg_temp.act(p_uid text, p_admin boolean default false) returns void language plpgsql as $$ begin
 perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'aal', 'aal2', 'role', 'authenticated')::text end, false);
 perform set_config('request.headers', case when p_admin then json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text else '{}' end, false); end; $$;
grant execute on all functions in schema pg_temp to public;
create table test_vars(k text primary key, v text); grant all on test_vars to public;
create function pg_temp.g(p text) returns text language sql as $$ select v from test_vars where k = p $$;
create function pg_temp.put(p text, q text) returns void language sql as $$ insert into test_vars values (p,q) on conflict (k) do update set v = excluded.v $$;
grant execute on all functions in schema pg_temp to public;
\set A '''00000000-0000-0000-0000-0000000000a1'''
\set PRI '''00000000-0000-0000-0000-0000000000a2'''
\set AP '''00000000-0000-0000-0000-0000000000a3'''
\set COR '''00000000-0000-0000-0000-0000000000a4'''
\set STAFF '''00000000-0000-0000-0000-0000000000a5'''
\set TEA '''00000000-0000-0000-0000-0000000000a6'''
\set B '''00000000-0000-0000-0000-0000000000b1'''
\set OWNER '''00000000-0000-0000-0000-0000000000f1'''
insert into auth.users(id,email) values (:A,'a@t.test'),(:PRI,'p@t.test'),(:AP,'ap@t.test'),(:COR,'c@t.test'),(:STAFF,'s@t.test'),(:TEA,'t@t.test'),(:B,'b@t.test'),(:OWNER,'o@radx.test');
insert into auth.mfa_factors(user_id,status) values (:OWNER,'verified');
insert into platform_admins(user_id,email,full_name,role_code,must_change_password) values (:OWNER,'o@radx.test','Owner','super_owner',false);
insert into school_tenants(school_id,school_name,admin_user_id,admin_email,state) values ('SA','School A',:A,'a@t.test','Tamil Nadu'),('SB','School B',:B,'b@t.test','Kerala');
insert into school_people(school_id,person_id,record_type,full_name,details) values ('SA','P1','Staff','Priya Principal','{}'),('SA','P2','Staff','Arun Assistant','{}'),('SA','P3','Staff','Chitra Correspondent','{}'),('SA','P4','Staff','Sam Staff','{}'),
 ('SA','T1','Teacher','Tara Teacher','{"phone":"9876543210"}'),('SA','T2','Teacher','Tom Teacher','{"phone":""}'),('SA','S1','Student','Secret Student','{"phone":"9000000000"}');
insert into school_user_roles(school_id,user_id,email,role,person_id) values ('SA',:PRI,'p@t.test','Principal','P1'),('SA',:AP,'ap@t.test','Assistant Principal','P2'),('SA',:COR,'c@t.test','Correspondent','P3'),('SA',:STAFF,'s@t.test','Staff','P4'),('SA',:TEA,'t@t.test','Teacher','T1');
insert into custom_school_entitlements(school_id,feature_key,feature_enabled,reason) select s,f,true,'test' from unnest(array['SA','SB']) s, unnest(array['school_design.workspace']) f where exists (select 1 from subscription_feature_catalog where feature_key = f);
select set_config('session_replication_role','replica',false);
insert into school_design_projects(school_id,design,revision) values ('SA','{"classSeats":{"x":"Secret Student"},"buildings":[{"id":"b1","name":"Block A","code":"A","x":0,"z":0,"width":40,"depth":20,"floors":[{"id":"f0","level":0,"name":"Ground floor","height":3.5},{"id":"f1","level":1,"name":"First floor","height":3.5}]}],"rooms":[{"id":"r1","buildingId":"b1","floorId":"f1","number":"101","name":"Class 10A","type":"classroom","x":-10,"z":-5,"width":8,"depth":6},{"id":"r2","buildingId":"b1","floorId":"f1","number":"109","name":"Girls Toilet","type":"other","x":10,"z":-5,"width":6,"depth":6}]}',7);
select set_config('session_replication_role','origin',false);

-- Release and plan --------------------------------------------------------
select pg_temp.act(:A); set role authenticated;
select pg_temp.ok(not (safety_my_access('SA')->>'available')::boolean, 'hidden until RADX releases it');
select pg_temp.err($$select safety_pair_gateway('SA','Main gateway')$$, '%not released%', 'nothing works before release');
select pg_temp.err($$select cc_safety_update('settings','{"is_available":true}','turn it on')$$, 'gateway_required', 'a school cannot use RADX functions');
reset role; select pg_temp.act(:OWNER,true); set role authenticated;
select cc_safety_update('settings','{"is_available":true}','Release for testing');
reset role; select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$select safety_pair_gateway('SA','Main gateway')$$, '%not included in your%', 'not in plan: refused even though the module is released');
reset role;
insert into custom_school_entitlements(school_id,feature_key,feature_enabled,reason) select s,f,true,'test' from unnest(array['SA','SB']) s, unnest(array['campus_safety.monitoring','campus_safety.detect_movement','campus_safety.detect_incident','campus_safety.reports']) f;
insert into custom_school_entitlements(school_id,limit_key,limit_mode,limit_value,reason) select s,k,'set',v,'test' from unnest(array['SA','SB']) s, (values ('safety_cameras',3),('safety_processing_hours_month',10),('safety_evidence_bytes',1000000),('safety_retention_days',30)) x(k,v);
update school_subscriptions set enforcement = 'monitor' where school_id = 'SB';
select pg_temp.ok((private.safety_plan('SA')->'limits'->>'safety_cameras')::int = 3, 'an allowance counts even when the plan has no row for that limit');
delete from custom_school_entitlements where school_id = 'SB' and feature_key = 'campus_safety.monitoring';
select pg_temp.act(:B); set role authenticated;
select pg_temp.err($$select safety_pair_gateway('SB','X gateway')$$, '%not included%', 'monitor mode does not open the new module');

-- Pairing and connections -------------------------------------------------
reset role; insert into custom_school_entitlements(school_id,feature_key,feature_enabled,reason) values ('SB','campus_safety.monitoring',true,'test');
set role authenticated; select pg_temp.put('gb', safety_pair_gateway('SB','B gateway')::text);
select pg_temp.act(:A); select pg_temp.put('ga', safety_pair_gateway('SA','Main gateway')::text);
select pg_temp.err($$select safety_gw_pair('x','y','z','1')$$, '%permission denied%', 'browsers cannot call gateway functions');
select pg_temp.err($$select * from safety_connections$$, '%permission denied%', 'browsers cannot read connection records');
select pg_temp.err($$select * from safety_incidents$$, '%permission denied%', 'browsers cannot read incidents directly');
select pg_temp.err($$insert into safety_deliveries default values$$, '%permission denied%', 'browsers cannot write delivery results');
reset role; set role service_role;
select pg_temp.err($$select safety_gw_pair('wrong','token-a',repeat('k',300),'1.0')$$, 'pairing_code_invalid', 'wrong pairing code refused');
select safety_gw_pair(encode(extensions.digest(pg_temp.g('ga')::jsonb->>'code','sha256'),'hex'),'token-a',repeat('k',300),'1.0');
select safety_gw_pair(encode(extensions.digest(pg_temp.g('gb')::jsonb->>'code','sha256'),'hex'),'token-b',repeat('k',300),'1.0');
select pg_temp.err($$select safety_gw_pair(encode(extensions.digest(pg_temp.g('ga')::jsonb->>'code','sha256'),'hex'),'token-x',repeat('k',300),'1.0')$$, 'pairing_code_invalid', 'a pairing code works once');
select pg_temp.err($$select safety_gw_config('token-zzz')$$, 'gateway_unauthorised', 'unknown gateway key refused');
reset role; set role authenticated;
select pg_temp.put('sealed', jsonb_build_object('key',repeat('A',344),'iv',repeat('B',16),'data',repeat('C',64))::text);
select pg_temp.err($$select safety_save_connection('SA', jsonb_build_object('gateway_id',pg_temp.g('ga')::jsonb->>'id','kind','rtsp','label','Gate','sealed','{"url":"rtsp://admin:pass@10.0.0.4/1"}'::jsonb))$$, '%not protected%', 'unsealed connection details refused');
select pg_temp.put('conn', safety_save_connection('SA', jsonb_build_object('gateway_id',pg_temp.g('ga')::jsonb->>'id','kind','rtsp','label','Gate camera','sealed',pg_temp.g('sealed')::jsonb))->>'id');
select pg_temp.err($$select safety_save_connection('SA', jsonb_build_object('gateway_id',pg_temp.g('gb')::jsonb->>'id','kind','rtsp','label','Steal','sealed',pg_temp.g('sealed')::jsonb))$$, '%Pair a safety gateway%', 'cannot use the gateway of another school');
select pg_temp.ok(safety_cameras('SA')::text not like '%"sealed"%' and safety_cameras('SA')::text not like '%CCCCCC%', 'connection details are never sent back to the browser');

-- Cameras and limits ------------------------------------------------------
select pg_temp.put('c1', safety_save_camera('SA', jsonb_build_object('code','cam-001','name','Corridor one','connection_id',pg_temp.g('conn'),'ai_enabled',true,'recording','external'))->>'id');
select pg_temp.put('c2', safety_save_camera('SA', jsonb_build_object('code','CAM-002','name','Main gate','connection_id',pg_temp.g('conn'),'ai_enabled',true))->>'id');
select pg_temp.err($$select safety_save_camera('SA', jsonb_build_object('code','CAM-001','name','Again','connection_id',pg_temp.g('conn')))$$, '%already uses%', 'duplicate camera ID refused');
select pg_temp.err($$select safety_save_camera('SA', jsonb_build_object('code','CAM-009','name','Boys washroom','connection_id',pg_temp.g('conn')))$$, '%never allowed%', 'camera named for a washroom refused');
select safety_save_camera('SA', jsonb_build_object('code','CAM-003','name','Playground','connection_id',pg_temp.g('conn')));
select pg_temp.err($$select safety_save_camera('SA', jsonb_build_object('code','CAM-004','name','One too many','connection_id',pg_temp.g('conn')))$$, '%Limit reached%', 'camera over the plan limit refused');
select pg_temp.err($$select safety_save_camera('SA', '{"code":"SIM-1","name":"Sim","is_simulated":true}')$$, '%simulation mode%', 'no simulated camera while simulation is off');
select pg_temp.act(:B);
select pg_temp.put('planned', safety_save_camera('SB','{"code":"B-PLAN","name":"Planned gate"}')->>'id');
select pg_temp.ok((select x->>'status' = 'offline' and x->>'status_code' = 'not_connected' from jsonb_array_elements(safety_cameras('SB')->'cameras') x), 'a camera can be planned before it is connected');
select pg_temp.err($$select safety_test_connection('SB',(pg_temp.g('gb')::jsonb->>'id')::uuid,null,1,null,pg_temp.g('conn')::uuid)$$, 'Unknown connection type', 'school B cannot test with a connection of school A');
select pg_temp.err($$select safety_save_camera('SB', jsonb_build_object('code','B-1','name','Borrowed','connection_id',pg_temp.g('conn')))$$, '%does not belong%', 'school B cannot use a connection of school A');
select pg_temp.err($$select safety_cameras('SA')$$, '%do not have access%', 'school B cannot list cameras of school A');
select pg_temp.err($$select safety_delete_camera('SB', pg_temp.g('c1')::uuid)$$, 'Camera not found', 'school B cannot delete a camera of school A');
select pg_temp.ok(safety_active_alerts('SA') = '[]', 'school B receives no alerts of school A');

-- Placement ---------------------------------------------------------------
select pg_temp.act(:A);
select pg_temp.ok(safety_place_camera('SA',pg_temp.g('c1')::uuid,'{"building_id":"b1","floor_id":"f1","room_id":"r1","x":-10,"z":-5,"rotation":-90,"fov":80,"range_m":9}')->>'state' = 'ok', 'camera placed in a room');
select pg_temp.ok((safety_place_camera('SA',pg_temp.g('c1')::uuid,'{"building_id":"b1","floor_id":"f1","place":"corridor","place_label":"Second corridor","x":2,"z":1,"rotation":-90}')->>'rotation')::numeric = 270, 'direction is normalised');
select pg_temp.err($$select safety_place_camera('SA',pg_temp.g('c2')::uuid,'{"building_id":"b1","floor_id":"f1","room_id":"r2","x":10,"z":-5}')$$, '%never allowed%', 'camera in a toilet refused by the database');
select pg_temp.err($$select safety_place_camera('SA',pg_temp.g('c2')::uuid,'{"building_id":"b1","floor_id":"f1","place":"other","place_label":"Changing room","x":1,"z":1}')$$, '%never allowed%', 'camera labelled changing room refused');
select pg_temp.err($$select safety_place_camera('SA',pg_temp.g('c2')::uuid,'{"building_id":"nope","floor_id":"f1","x":1,"z":1}')$$, '%not in the saved School Design%', 'made-up building refused');
select pg_temp.ok(safety_layout('SA')::text not like '%Secret Student%', 'the map carries no seating data');

-- Privacy duties first ----------------------------------------------------
reset role; set role service_role;
create or replace function pg_temp.ev(p_tok text, p_cam text, p_cat text, p_uid text, p_conf numeric default 0.9, p_secs numeric default 300, p_at timestamptz default now()) returns jsonb language sql as
$$ select public.safety_gw_event(p_tok, jsonb_build_object('camera_id',pg_temp.g(p_cam),'category',p_cat,'uid',p_uid,'confidence',p_conf,'persisted_seconds',p_secs,'detected_at',p_at,'detector','yolox')) $$;
grant execute on function pg_temp.ev(text,text,text,text,numeric,numeric,timestamptz) to public;
select pg_temp.ok(jsonb_array_length(safety_gw_config('token-a')->'cameras') = 0, 'the gateway gets no cameras before the school confirms its privacy duties');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-00000')->>'outcome' = 'module_not_activated', 'no detection is used before that either');
reset role; set role authenticated;
select pg_temp.err($$select safety_accept_notice('SA','{signs,notice}')$$, 'Confirm every point%', 'every privacy point is needed');
select safety_accept_notice('SA','{signs,notice,private_spaces,human_review,legal_review}');
reset role; set role service_role;
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(safety_gw_config('token-a')->'cameras') c, jsonb_array_elements(c->'rules') r where r->>'category_key' in ('physical_altercation','group_confrontation')), 'the altercation trial is off until the school switches it on');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-off00')->>'incident_id' is null, 'and a report of it raises nothing');
reset role; set role authenticated;
select safety_save_rule('SA',null,k,'{"is_enabled":true}') from unnest(array['physical_altercation','group_confrontation']) k;
reset role; set role service_role;
select pg_temp.ok(jsonb_array_length(safety_gw_config('token-a')->'cameras') = 3 and jsonb_array_length(safety_gw_config('token-b')->'cameras') = 0, 'each gateway gets only its own cameras');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(safety_gw_config('token-a')->'cameras') c, jsonb_array_elements(c->'rules') r where r->>'category_key' in ('smoke_indicator','unattended_object')), 'detections outside the plan are not sent to the gateway');

-- Pipeline ----------------------------------------------------------------
select pg_temp.err($$select pg_temp.ev('token-b','c1','fall_detected','uid-b0000')$$, 'camera_not_on_gateway', 'gateway B cannot report for a camera of school A');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-low00',0.30)->>'outcome' = 'low_confidence', 'low confidence raises nothing');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-short',0.90,0.5)->>'outcome' = 'too_short', 'a single flash raises nothing');
select pg_temp.ok(pg_temp.ev('token-a','c1','after_hours_movement','uid-noon0',0.9,30,((now() at time zone 'Asia/Kolkata')::date - 1 + time '12:00') at time zone 'Asia/Kolkata')->>'outcome' = 'outside_hours', 'movement at noon is not after hours');
select pg_temp.ok(pg_temp.ev('token-a','c1','smoke_indicator','uid-smoke')->>'outcome' = 'not_in_plan', 'a detection outside the plan raises nothing');
select pg_temp.put('i1', pg_temp.ev('token-a','c1','physical_altercation','uid-00001')->>'incident_id');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-00001')->>'outcome' = 'duplicate', 'the same event sent twice is ignored');
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-00002')->>'incident_id' = pg_temp.g('i1'), 'a repeat within the cooldown joins the same incident');
reset role;
select pg_temp.ok((select title = 'Possible physical altercation' and status = 'awaiting_review' and building_name = 'Block A' and floor_name = 'First floor' and place_name = 'Second corridor' and location_state = 'ok' and event_count = 2 from safety_incidents where id = pg_temp.g('i1')::uuid), 'the incident carries the School Design location');
select pg_temp.ok((select count(*) = 7 from safety_notifications where incident_id = pg_temp.g('i1')::uuid), 'admin, four roles and two teachers are recipients');
select pg_temp.ok(not exists (select 1 from safety_notifications where recipient_name = 'Secret Student'), 'students are never recipients');
select pg_temp.ok((select bool_and(d.status = 'not_sent' and d.reason is not null) from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.role = 'Teacher'), 'teachers without a sign-in are marked not sent, with the reason');
select pg_temp.ok((select bool_and(d.status = 'not_sent') from safety_deliveries d where d.channel = 'push'), 'no push registered means not sent, not delivered');

-- Warning, delivery and acknowledgement -----------------------------------
select pg_temp.ok(not exists (select 1 from safety_deliveries where status = 'delivered'), 'nothing is called delivered before a browser received it');
select pg_temp.act(:STAFF); set role authenticated;
select pg_temp.ok(jsonb_array_length(safety_active_alerts('SA')) = 1 and safety_active_alerts('SA')->0->>'can_acknowledge' = 'false' and not (safety_active_alerts('SA')->0 ? 'confidence'), 'staff see the limited warning without acknowledge');
select pg_temp.err($$select safety_incident('SA',pg_temp.g('i1')::uuid)$$, '%does not have this%', 'staff cannot open the incident record');
select pg_temp.err($$select safety_incident_action('SA',pg_temp.g('i1')::uuid,'acknowledge')$$, '%does not have this%', 'staff cannot acknowledge');
select pg_temp.err($$select safety_view_start('SA',array[pg_temp.g('c1')::uuid])$$, '%does not have this%', 'staff cannot watch video');
select pg_temp.ok((select count(*) = 1 from safety_notifications), 'the live signal shows a person only their own rows');
reset role; select pg_temp.ok((select count(*) = 1 from safety_deliveries where status = 'delivered'), 'fetching the warning confirms in-app delivery for that person only');
select pg_temp.act(:PRI); set role authenticated;
select pg_temp.err($$select safety_view_start('SA',array[pg_temp.g('c1')::uuid])$$, '%does not have this%', 'the principal has no video access until the Admin gives it');
select pg_temp.ok(safety_incident_action('SA',pg_temp.g('i1')::uuid,'acknowledge')->>'status' = 'acknowledged', 'the principal acknowledges');
select pg_temp.ok(safety_incident_action('SA',pg_temp.g('i1')::uuid,'acknowledge')->>'status' = 'acknowledged', 'acknowledging twice is harmless');
select pg_temp.ok(safety_active_alerts('SA') = '[]', 'an acknowledged alert leaves the warning');
select pg_temp.err($$select safety_incident_action('SA',pg_temp.g('i1')::uuid,'false_alert')$$, 'Write a short reason%', 'a false alert needs a reason');
select safety_incident_action('SA',pg_temp.g('i1')::uuid,'confirm');
select pg_temp.err($$select safety_incident_action('SA',pg_temp.g('i1')::uuid,'resolve',' ')$$, 'Write what was done', 'resolving needs notes');
select safety_incident_action('SA',pg_temp.g('i1')::uuid,'resolve','Spoke to both students, parents informed');
select pg_temp.err($$select safety_incident_action('SA',pg_temp.g('i1')::uuid,'confirm')$$, '%closed%', 'a closed incident needs reopening first');
select pg_temp.ok((select array_agg(x->>'action' order by o) from jsonb_array_elements(safety_incident('SA',pg_temp.g('i1')::uuid)->'timeline') with ordinality t(x,o)) = array['incident.created','incident.staff_alerted','incident.acknowledge','incident.confirm','incident.resolve'], 'every step is in the timeline');
reset role;
select pg_temp.err($$update safety_log set note = 'x'$$, '%cannot be changed%', 'the history cannot be edited');
select pg_temp.err($$delete from safety_log$$, '%cannot be changed%', 'the history cannot be deleted');
set role service_role;
select pg_temp.ok(pg_temp.ev('token-a','c1','physical_altercation','uid-00003')->>'outcome' = 'cooldown', 'a just-closed incident is not raised again within the cooldown');

-- Restricted roles --------------------------------------------------------
select pg_temp.put('i2', pg_temp.ev('token-a','c2','restricted_entry','uid-00010')->>'incident_id'); reset role;
select pg_temp.ok((select location_state = 'missing' from safety_incidents where id = pg_temp.g('i2')::uuid), 'a camera without a location still alerts, marked as missing');
select pg_temp.act(:COR); set role authenticated;
select pg_temp.err($$select safety_incidents('SA')$$, '%does not have this%', 'the correspondent sees summaries, not incidents');
select pg_temp.ok((safety_overview('SA')->'incidents'->>'open')::int = 1 and safety_overview('SA')->'recent' = 'null', 'the correspondent gets the overview without incident rows');
select pg_temp.act(:TEA); select pg_temp.err($$select safety_overview('SA')$$, '%does not have this%', 'teachers have no safety screens');
select pg_temp.act(null); select pg_temp.err($$select safety_overview('SA')$$, '%do not have access%', 'signed-out visitors get nothing');
select pg_temp.act(:PRI); select pg_temp.err($$select safety_save_access('SA','{"role":"Principal","permissions":["view_feeds"]}')$$, 'Only the school Admin%', 'nobody but the Admin changes access');
select pg_temp.act(:A);
select safety_save_access('SA', jsonb_build_object('role','Principal','permissions','["view_feeds","view_incidents"]'::jsonb,'camera_scope','selected','camera_ids',jsonb_build_array(pg_temp.g('c1'))));
select pg_temp.act(:PRI);
select pg_temp.ok(safety_view_start('SA',array[pg_temp.g('c1')::uuid]) = 1, 'the principal can watch the camera they were given');
select pg_temp.err($$select safety_view_start('SA',array[pg_temp.g('c2')::uuid])$$, '%not allowed to watch%', 'and no other camera');
select pg_temp.ok(jsonb_array_length(safety_cameras('SA')->'cameras') = 1, 'and sees only that camera in the list');

-- Live view ---------------------------------------------------------------
reset role; set role service_role;
select pg_temp.ok(safety_gw_heartbeat('token-a','{}')->'watching' = jsonb_build_array(pg_temp.g('c1')), 'the gateway is asked for pictures only while someone watches');
select pg_temp.ok(safety_gw_frame('token-a',pg_temp.g('c1')::uuid,encode('\xffd8ffe000104a46'::bytea,'base64')), 'watched camera accepts a picture');
select pg_temp.ok(not safety_gw_frame('token-a',pg_temp.g('c2')::uuid,encode('\xffd8ffe0'::bytea,'base64')), 'unwatched camera stores nothing');
select pg_temp.err($$select safety_gw_frame('token-b',pg_temp.g('c1')::uuid,encode('\xffd8ffe0'::bytea,'base64'))$$, 'camera_not_on_gateway', 'another school cannot push pictures');
reset role; set role authenticated;
select pg_temp.ok(safety_view_frames('SA',array[pg_temp.g('c1')::uuid]) ? pg_temp.g('c1'), 'the viewer receives the picture');
select pg_temp.act(:STAFF); select pg_temp.ok(safety_view_frames('SA',array[pg_temp.g('c1')::uuid]) = '{}', 'someone without a view session receives nothing');
select pg_temp.act(:B); select pg_temp.ok(safety_view_frames('SA',array[pg_temp.g('c1')::uuid]) = '{}' and safety_view_frames('SB',array[pg_temp.g('c1')::uuid]) = '{}', 'another school receives nothing');
reset role; select pg_temp.ok(exists (select 1 from safety_log where action = 'camera.watched' and actor_role = 'Principal'), 'watching a camera is recorded');

-- Evidence ----------------------------------------------------------------
set role service_role;
select pg_temp.err($$select safety_gw_evidence('token-b',pg_temp.g('i2')::uuid,'image/jpeg',5000,null)$$, 'incident_not_found', 'another gateway cannot attach evidence');
select pg_temp.put('ev', safety_gw_evidence('token-a',pg_temp.g('i2')::uuid,'image/jpeg',5000,repeat('a',64))::text);
select pg_temp.ok(pg_temp.g('ev')::jsonb->>'path' like 'SA/%', 'evidence is stored under its own school');
select pg_temp.err($$select safety_gw_evidence_done('token-a',(pg_temp.g('ev')::jsonb->>'id')::uuid)$$, 'evidence_missing', 'evidence is not called stored before the file exists');
reset role; insert into storage.objects(bucket_id,name,metadata) values ('safety-evidence',pg_temp.g('ev')::jsonb->>'path','{"size":4321}'); set role service_role;
select safety_gw_evidence_done('token-a',(pg_temp.g('ev')::jsonb->>'id')::uuid);
select pg_temp.ok(safety_gw_evidence('token-a',pg_temp.g('i2')::uuid,'video/mp4',2000000,null)->>'refused' = 'storage_limit', 'evidence over the plan storage is refused');
reset role; set role authenticated;
select pg_temp.act(:A); select pg_temp.ok(safety_open_evidence('SA',(pg_temp.g('ev')::jsonb->>'id')::uuid) = pg_temp.g('ev')::jsonb->>'path', 'an authorised viewer can open evidence');
select pg_temp.act(:STAFF); select pg_temp.err($$select safety_open_evidence('SA',(pg_temp.g('ev')::jsonb->>'id')::uuid)$$, '%does not have this%', 'staff cannot open evidence');
select pg_temp.act(:B); select pg_temp.err($$select safety_open_evidence('SB',(pg_temp.g('ev')::jsonb->>'id')::uuid)$$, '%not available%', 'school B cannot open evidence of school A');
reset role; select pg_temp.ok((select count(*) = 1 from safety_log where action = 'evidence.viewed'), 'opening evidence is recorded');
update safety_evidence set expires_at = now() - interval '1 minute';
select pg_temp.ok(jsonb_array_length(safety_worker_expired_evidence()) = 1, 'expired evidence is handed to the cleaner');
select safety_worker_evidence_deleted(array[(pg_temp.g('ev')::jsonb->>'id')::uuid]);

-- Escalation --------------------------------------------------------------
set role service_role; select pg_temp.put('i3', pg_temp.ev('token-a','c1','fall_detected','uid-00020')->>'incident_id'); reset role;
select private.safety_tick(); select pg_temp.ok((select status = 'awaiting_review' from safety_incidents where id = pg_temp.g('i3')::uuid), 'no escalation before the time is up');
insert into test_sms_on values ('SA'); insert into custom_school_entitlements(school_id,feature_key,feature_enabled,reason) select 'SA',feature_key,true,'test' from subscription_feature_catalog where feature_key ~ 'sms';
insert into custom_school_entitlements(school_id,limit_key,limit_mode,limit_value,reason) select 'SA',limit_key,'set',1000,'test' from subscription_limit_catalog where limit_key ~ 'sms'; update school_people set details = '{"phone":"9111111111"}' where person_id = 'P1';
update safety_incidents set next_escalation_at = now() - interval '1 second' where id = pg_temp.g('i3')::uuid;
select private.safety_tick();
select pg_temp.ok((select status = 'escalated' and escalation_level = 1 from safety_incidents where id = pg_temp.g('i3')::uuid), 'an unanswered critical alert escalates');
select pg_temp.ok((select count(*) = 3 from safety_notifications where incident_id = pg_temp.g('i3')::uuid and stage = 1), 'to the safety leaders');
select pg_temp.ok((select d.status = 'queued' and d.provider_ref like 'sms:%' from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.incident_id = pg_temp.g('i3')::uuid and n.stage = 1 and n.role = 'Principal' and channel = 'sms'), 'SMS goes through the school''s own SMS module');
update sms_message_logs set status = 'submitted'; select pg_temp.ok((select status = 'sent' from safety_deliveries where channel = 'sms' and provider_ref is not null), 'accepted by the SMS provider is shown as sent');
update sms_message_logs set status = 'delivered'; select pg_temp.ok((select status = 'delivered' from safety_deliveries where channel = 'sms' and provider_ref is not null), 'delivered only after the provider report');
update safety_incidents set escalation_level = 3, next_escalation_at = now() where id = pg_temp.g('i3')::uuid; select private.safety_tick();
select pg_temp.ok((select escalation_level = 3 and next_escalation_at is null from safety_incidents where id = pg_temp.g('i3')::uuid), 'escalation stops at the limit');

-- Push and email worker ---------------------------------------------------
set role authenticated; select pg_temp.act(:A);
select pg_temp.err($$select safety_push_save('SA','{"endpoint":"https://169.254.169.254/x","keys":{"p256dh":"a","auth":"b"}}',true)$$, '%not supported%', 'the server never calls an address outside the push services');
select safety_push_save('SA','{"endpoint":"https://fcm.googleapis.com/fcm/send/abc","keys":{"p256dh":"a","auth":"b"}}',true);
reset role; set role service_role; select pg_temp.put('i4', pg_temp.ev('token-a','c2','crowd_movement','uid-00030')->>'outcome');
select pg_temp.ok(pg_temp.g('i4') = 'rule_off', 'a detection the school has not turned on raises nothing');
select pg_temp.put('i4', pg_temp.ev('token-a','c2','group_confrontation','uid-00031')->>'incident_id'); reset role;
update safety_deliveries set status='failed' where channel = 'email';
set role service_role; select pg_temp.put('jobs', safety_worker_claim(50)::text);
select pg_temp.ok(jsonb_array_length(pg_temp.g('jobs')::jsonb) = 1 and safety_worker_claim(50) = '[]', 'a delivery is claimed once');
select safety_worker_finish((pg_temp.g('jobs')::jsonb->0->>'id')::uuid,'retry','timeout'); reset role;
select pg_temp.ok((select status = 'queued' and next_attempt_at > now() + interval '10 seconds' from safety_deliveries where id = (pg_temp.g('jobs')::jsonb->0->>'id')::uuid), 'a temporary error is tried again later');
update safety_deliveries set next_attempt_at = now(), attempts = 4 where status = 'queued' and channel = 'push'; select safety_worker_claim(50);
select safety_worker_finish((pg_temp.g('jobs')::jsonb->0->>'id')::uuid,'retry','timeout'); select pg_temp.ok((select status = 'failed' from safety_deliveries where id = (pg_temp.g('jobs')::jsonb->0->>'id')::uuid), 'and is shown as failed after five attempts');
select pg_temp.ok(not safety_worker_secret_ok('nope') and safety_worker_secret_ok((select secret from vault.secrets where name = 'safety_worker_secret')), 'worker secret check');

-- Health ------------------------------------------------------------------
set role service_role;
select safety_gw_heartbeat('token-a', jsonb_build_object('version','1.0','capabilities','["restricted_entry","made_up"]'::jsonb,'cameras',jsonb_build_array(jsonb_build_object('id',pg_temp.g('c1'),'status','online','ai','running','recording','recording','processed_seconds',60))));
select safety_gw_heartbeat('token-b', jsonb_build_object('cameras',jsonb_build_array(jsonb_build_object('id',pg_temp.g('c1'),'status','offline')))); reset role;
select pg_temp.ok((select status = 'online' and ai_status = 'running' and recording_status = 'recording' from safety_cameras where id = pg_temp.g('c1')::uuid), 'another gateway cannot change a camera');
select pg_temp.ok((select capabilities = '["restricted_entry"]' from safety_gateways where token_hash = 'token-a'), 'only known capabilities are stored');
set role service_role; select safety_gw_heartbeat('token-a', jsonb_build_object('cameras',jsonb_build_array(jsonb_build_object('id',pg_temp.g('c1'),'status','offline','code','auth_failed','ai','stopped','recording','not_recording')))) from generate_series(1,3); reset role;
select pg_temp.ok((select count(*) = 1 from safety_incidents where kind = 'health' and category_key = 'camera_credentials' and closed_at is null) and (select count(*) = 1 from safety_incidents where category_key = 'recording_off' and closed_at is null), 'a camera problem raises one health alert, not one per report');
select pg_temp.ok((select array_agg(distinct n.role) = '{Admin}' from safety_notifications n join safety_incidents i on i.id = n.incident_id where i.kind = 'health'), 'health alerts go to the technical team only');
set role service_role; select safety_gw_heartbeat('token-a', jsonb_build_object('cameras',jsonb_build_array(jsonb_build_object('id',pg_temp.g('c1'),'status','online','ai','running','recording','recording')))); reset role;
select pg_temp.ok(not exists (select 1 from safety_incidents where kind = 'health' and closed_at is null), 'health alerts close when the camera is back');
update safety_gateways set last_heartbeat_at = now() - interval '10 minutes' where token_hash = 'token-a'; select private.safety_tick();
select pg_temp.ok((select count(*) = 1 from safety_incidents where kind = 'health' and closed_at is null and category_key = 'gateway_offline') and (select status = 'offline' from safety_cameras where id = pg_temp.g('c1')::uuid), 'a silent gateway raises one alert and its cameras show offline');
set role service_role; select safety_gw_heartbeat('token-a','{}'); reset role;

-- Changed design ----------------------------------------------------------
update school_design_projects set design = jsonb_set(design,'{buildings,0,x}','500') where school_id = 'SA';
select pg_temp.ok(private.safety_locate('SA',pg_temp.g('c1')::uuid)->>'state' = 'outdated', 'a location that no longer fits the design is marked outdated');
update school_design_projects set design = jsonb_set(design,'{buildings,0,x}','0') where school_id = 'SA';

-- Simulation --------------------------------------------------------------
set role authenticated; select pg_temp.act(:A);
select pg_temp.err($$select safety_simulate('SA',pg_temp.g('c2')::uuid,'fall_detected')$$, '%simulation mode%', 'no simulation while it is off');
select safety_save_settings('SA','{"simulation_enabled":true}');
select safety_save_rule('SA',null,'fall_detected','{"is_enabled":false}');
select pg_temp.put('sim', safety_simulate('SA',pg_temp.g('c2')::uuid,'fall_detected')->>'incident_id');
reset role; select pg_temp.ok((select is_simulated from safety_incidents where id = pg_temp.g('sim')::uuid) and not exists (select 1 from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.incident_id = pg_temp.g('sim')::uuid and d.channel <> 'in_app' and d.status <> 'not_sent'), 'a simulation is labelled and nothing leaves Acadamix');
set role authenticated;
select pg_temp.put('an', safety_analytics('SA',current_date - 1,current_date + 1)::text);
select pg_temp.ok((pg_temp.g('an')::jsonb->'totals'->>'ai_detected')::int = 4 and (pg_temp.g('an')::jsonb->'totals'->>'staff_confirmed')::int = 1, 'reports count AI alerts and staff confirmations apart, without simulations');
select pg_temp.ok(jsonb_array_length(safety_report('SA',current_date - 1,current_date + 1)) = 4 and jsonb_array_length(safety_history('SA')) > 10, 'report and history');
select pg_temp.act(:STAFF); select pg_temp.err($$select safety_report('SA',current_date,current_date)$$, '%does not have this%', 'staff cannot export');

-- Plan ends / limits / suspension -----------------------------------------
reset role; update safety_usage set processing_seconds = 36000 where school_id = 'SA'; set role service_role;
select pg_temp.ok(safety_gw_config('token-a')->>'reason' = 'processing_limit' and (safety_gw_config('token-a')->'cameras'->0->>'ai')::boolean = false, 'AI checks stop at the monthly processing limit, live view stays');
reset role; delete from custom_school_entitlements where school_id = 'SA' and feature_key = 'campus_safety.monitoring'; set role service_role;
select pg_temp.ok(pg_temp.ev('token-a','c2','fall_detected','uid-00050')->>'outcome' = 'not_in_plan' and (safety_gw_config('token-a')->>'active')::boolean = false, 'when the plan no longer has the module the gateway stops');
reset role; set role authenticated; select pg_temp.act(:A); select pg_temp.ok((safety_incidents('SA')->>'total')::int > 0, 'saved incidents stay readable');
reset role; insert into custom_school_entitlements(school_id,feature_key,feature_enabled,reason) values ('SA','campus_safety.monitoring',true,'test'),('SA','campus_safety.detect_security',true,'test');
update safety_usage set processing_seconds = 0;

-- Teachers in the Teacher Portal -------------------------------------------
reset role; select pg_temp.act(null);
set role authenticated; select pg_temp.err($$select safety_worker_teacher_open('SA','T1')$$, '%permission denied%', 'browsers cannot make a teacher key');
select pg_temp.err($$select * from safety_teacher_devices$$, '%permission denied%', 'browsers cannot read teacher keys');
reset role; set role service_role;
select pg_temp.put('t1', safety_worker_teacher_open('SA','T1')); select pg_temp.put('t2', safety_worker_teacher_open('SA','T2'));
select pg_temp.ok(length(pg_temp.g('t1')) = 64 and safety_worker_teacher_open('SA','S1') is null and safety_worker_teacher_open('SA','P1') is null, 'only a teacher of the school gets a key');
select pg_temp.ok(safety_worker_teacher_open('SB','T1') is null, 'a teacher gets no key for another school');
reset role; select pg_temp.ok(not exists (select 1 from safety_teacher_devices where token_hash = pg_temp.g('t1')), 'the key itself is not stored');
set role service_role;
select pg_temp.ok(safety_worker_teacher_push(pg_temp.g('t1'), '{"endpoint":"https://fcm.googleapis.com/x1","keys":{"p256dh":"k","auth":"a"}}'), 'a teacher turns on phone alerts');
select pg_temp.err($$select safety_worker_teacher_push(pg_temp.g('t1'), '{"endpoint":"https://evil.example/x","keys":{"p256dh":"k","auth":"a"}}')$$, '%not supported%', 'only real push services are accepted for teachers');
select pg_temp.put('it', pg_temp.ev('token-a','c2','after_hours_movement','uid-teach1',0.95,30,((now() at time zone 'Asia/Kolkata')::date - 1 + time '23:00') at time zone 'Asia/Kolkata')->>'incident_id');
reset role;
select pg_temp.ok((select string_agg(n.person_id||d.channel||d.status, ',' order by n.person_id, d.channel) from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.incident_id = pg_temp.g('it')::uuid and n.person_id in ('T1','T2') and d.channel in ('in_app','push')) = 'T1in_appsent,T1pushqueued,T2in_appsent,T2pushnot_sent', 'portal and phone alerts per teacher, sent but not yet delivered');
set role service_role;
select pg_temp.ok((select count(*) = 1 from jsonb_array_elements(safety_worker_claim(50)) j where j->>'incident_id' = pg_temp.g('it') and j->>'audience' = 'teacher' and j->'subscriptions'->0->'subscription'->>'endpoint' = 'https://fcm.googleapis.com/x1'), 'the worker gets the teacher phone and knows it is a teacher');
select pg_temp.put('ta', safety_worker_teacher_alerts(pg_temp.g('t1'))::text);
select pg_temp.ok((select x->>'title' = 'Movement outside school hours' and x->>'place' = 'Location not set in School Design' from jsonb_array_elements(pg_temp.g('ta')::jsonb->'alerts') x where x->>'id' = pg_temp.g('it')) and (pg_temp.g('ta')::jsonb->>'phone_alerts')::boolean, 'the teacher sees title, place and time');
select pg_temp.ok(pg_temp.g('ta') !~ 'confidence|camera|evidence|storage', 'the teacher warning holds no camera, picture or score');
reset role;
select pg_temp.ok((select bool_and(d.status = 'delivered') from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.incident_id = pg_temp.g('it')::uuid and n.person_id = 'T1' and d.channel = 'in_app')
 and (select bool_and(d.status = 'sent') from safety_deliveries d join safety_notifications n on n.id = d.notification_id where n.incident_id = pg_temp.g('it')::uuid and n.person_id = 'T2' and d.channel = 'in_app'), 'delivered only for the teacher whose phone read it');
set role authenticated; select pg_temp.act(:A); select safety_incident_action('SA',pg_temp.g('it')::uuid,'acknowledge'); reset role; select pg_temp.act(null); set role service_role;
select pg_temp.ok(safety_worker_teacher_alerts(pg_temp.g('t1'))::text not like '%'||pg_temp.g('it')||'%', 'an acknowledged alert leaves the teacher portal');
select pg_temp.ok(safety_worker_teacher_alerts('wrong') is null and safety_worker_teacher_alerts(null) is null, 'a wrong key opens nothing');
select safety_worker_teacher_close(pg_temp.g('t2')); select pg_temp.ok(safety_worker_teacher_alerts(pg_temp.g('t2')) is null, 'signing out ends the key');
reset role; update school_people set details = details || '{"status":"Inactive"}' where person_id = 'T1'; set role service_role;
select pg_temp.ok(safety_worker_teacher_alerts(pg_temp.g('t1')) is null and safety_worker_teacher_open('SA','T1') is null, 'a teacher who left loses the alerts at once');
reset role; update school_people set details = details - 'status' where person_id = 'T1';

-- RADX --------------------------------------------------------------------
select pg_temp.act(:OWNER,true); set role authenticated;
select pg_temp.ok(jsonb_array_length(cc_safety_overview()->'schools') = 2 and cc_safety_overview()::text not like '%altercation at%' and cc_safety_overview()::text not like '%Corridor one%', 'RADX sees usage counts, not cameras or incidents');
select pg_temp.err($$select cc_safety_update('settings','{"is_available":false}','')$$, '%', 'RADX changes need a reason');
select pg_temp.ok(cc_safety_overview()::text !~ 'alerts_30d|false_30d', 'RADX does not see how many alerts a school had');
select pg_temp.err($$select safety_incidents('SA')$$, '%do not have access%', 'a RADX owner cannot list incidents');
select pg_temp.err($$select safety_incident('SA',pg_temp.g('i1')::uuid)$$, '%do not have access%', 'a RADX owner cannot open an incident');
select pg_temp.err($$select safety_cameras('SA')$$, '%do not have access%', 'a RADX owner cannot list cameras');
select pg_temp.err($$select safety_view_start('SA',array[pg_temp.g('c1')::uuid])$$, '%do not have access%', 'a RADX owner cannot start a live view');
select pg_temp.err($$select safety_overview('SA')$$, '%do not have access%', 'a RADX owner cannot open the overview');
select pg_temp.err($$select safety_report('SA',current_date,current_date)$$, '%do not have access%', 'a RADX owner cannot export a report');
select pg_temp.ok(safety_active_alerts('SA') = '[]', 'a RADX owner gets no warnings');
select pg_temp.err($$select * from safety_live_frames$$, '%permission denied%', 'a RADX owner cannot read live pictures');
select pg_temp.err($$select * from safety_evidence$$, '%permission denied%', 'a RADX owner cannot read evidence records');
reset role;
insert into safety_rules(school_id,camera_id,category_key,is_enabled,priority,min_confidence,persist_seconds,cooldown_seconds) values ('SA',null,'unattended_object',true,'high',0.5,1,600);
select pg_temp.put('race', jsonb_build_object('camera_id',pg_temp.g('c1'),'category','unattended_object','uid','RACE','confidence',0.9,'persisted_seconds',300)::text);
