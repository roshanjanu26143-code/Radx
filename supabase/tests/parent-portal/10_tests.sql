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
 (:'s1','ST1','Student','Asha','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 5","section":"A","academic_year":"2026-27","father_name":"Ravi","father_phone":"98765 00001"}'),
 (:'s1','ST2','Student','Bala','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"B","mother_name":"Mala","mother_mobile":"+919876500001"}'),
 (:'s1','ST3','Student','Chitra','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"B","father_phone":"9876500003"}'),
 (:'s1','D1','Driver & Cleaner','Kumar','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000009"}'),
 (:'s1','T1','Teacher','Meena','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000011"}'),
 (:'s1','D2','Driver & Cleaner','Selvi','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000010"}'),
 (:'s2','ST1','Student','Other','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 5","section":"A","father_phone":"9876500001"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values
 (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Principal',array['Parent Access'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b2','b2@t.test','Cashier-Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1');
insert into public.school_transport_routes(id,school_id,route_name,start_point,end_point) values ('20000000-0000-0000-0000-000000000001',:'s1','North','Town','School');
insert into public.school_transport_stops(id,school_id,route_id,stop_name,stop_order,latitude,longitude) select ('30000000-0000-0000-0000-00000000000'||g)::uuid, :'s1','20000000-0000-0000-0000-000000000001','Stop '||g,g,12.78,78.70+(g-1)*0.0184 from generate_series(1,3) g;
insert into public.school_transport_buses(id,school_id,route_id,registration_number,bus_number,driver_person_id,cleaner_person_id) values ('40000000-0000-0000-0000-000000000001',:'s1','20000000-0000-0000-0000-000000000001','TN 23 A 1','7','D1','D2');
insert into public.school_transport_allotments(school_id,student_person_id,route_id,bus_id,pickup_stop_id,start_date) values (:'s1','ST1','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',current_date-30);
\set push '{"endpoint":"https://fcm.googleapis.com/x","keys":{"p256dh":"a","auth":"b"}}'

-- ---------- codes ----------
set role authenticated; select tt.me('b2') \g /dev/null
select tt.no('a user without the page cannot open Parent Access', format('select public.transport_parents_overview(%L)', :'s1'), 'cannot open');
select tt.no('nor change how long codes are valid', format('select public.transport_set_parent_code_days(%L, 3)', :'s1'), 'cannot open');
select tt.no('nor share results', format('select public.share_exam_results(%L, gen_random_uuid(), %L, true)', :'s1', 'Standard 5'), 'cannot share');
select tt.me('a2') \g /dev/null
select tt.no('another school cannot make codes here', format('select public.transport_create_parent_codes(%L, array[%L])', :'s1', '+919876500001'), 'cannot open');
select tt.me('b1') \g /dev/null
select tt.ok('the page lists every student, with or without a bus', jsonb_array_length(public.transport_parents_overview(:'s1')->'students') = 3);
select tt.no('0 days is refused', format('select public.transport_set_parent_code_days(%L, 0)', :'s1'), '1 to 90');
select public.transport_set_parent_code_days(:'s1', 3) \g /dev/null
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0 as r \gset
select :'r'::jsonb->>'code' as old \gset
select tt.ok('a code is valid as long as the school has chosen', (:'r'::jsonb->>'expires_at')::timestamptz between now()+interval '71 hours' and now()+interval '73 hours');
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as pc \gset
select public.transport_create_parent_codes(:'s1', array['+919876500003'])->0->>'code' as pc3 \gset
select public.transport_parents_overview(:'s1')->>'qr_token' as qr \gset
reset role; select tt.me('') \g /dev/null
select tt.ok('only a slow hash of the code is stored', not exists (select 1 from public.transport_parent_codes where code_hash like '%'||replace(:'pc','-','')||'%') and (select bool_and(code_hash like '$2a$%') from public.transport_parent_codes));

-- ---------- activation ----------
set role service_role;
select tt.ok('1. the school QR names the right school', (select x->>'id' = :'s1' and x->>'name' = 'School One' from public.transport_api_school(:'qr') x));
select tt.ok('2. an unknown number and a wrong code get the same answer', public.transport_api_parent_activate(:'s1','9111111111','AAAA-AAAA') = public.transport_api_parent_activate(:'s1','9876500001','AAAA-AAAA'));
select tt.ok('a replaced code does not work', not (public.transport_api_parent_activate(:'s1','9876500001',:'old')->>'ok')::boolean);
select tt.ok('the code of another parent does not work', not (public.transport_api_parent_activate(:'s1','9876500001',:'pc3')->>'ok')::boolean);
select tt.ok('checking does not use the code up', (public.transport_api_parent_activate(:'s1','9876500001',:'pc')->>'ok')::boolean and (public.transport_api_parent_activate(:'s1','9876500001',lower(:'pc'))->>'ok')::boolean);
select tt.ok('3. the code activates a phone', (public.transport_api_parent_activate(:'s1','98765 00001',:'pc',tt.sha('p1'),'ua','Android phone','ta')->>'ok')::boolean);
select tt.ok('and no second one', not (public.transport_api_parent_activate(:'s1','9876500001',:'pc',tt.sha('p2'),'ua')->>'ok')::boolean);
select tt.no('the second one stays outside', $$select public.transport_api_portal_home(tt.sha('p2'))$$, 'not activated');
select (public.transport_api_parent_activate(:'s1','9876500003',:'pc3',tt.sha('p3'))->>'ok') \g /dev/null
select tt.ok('4. every linked child is there, of this school only', (select jsonb_agg(c->>'name') = '["Asha","Bala"]' and x->>'name' = 'Ravi' and x->>'language' = 'ta' and x->'device'->>'name' = 'Android phone' from public.transport_api_portal_home(tt.sha('p1')) x, jsonb_array_elements(x->'children') c group by x));
select tt.ok('guessing is stopped after five tries', (select bool_and(not (public.transport_api_parent_activate(:'s1','9876500003','BAD'||g)->>'ok')::boolean) from generate_series(1,5) g) and public.transport_api_parent_activate(:'s1','9876500003','X')->>'status' = '429');
select tt.ok('phones in use are not disturbed by it', public.transport_api_portal_home(tt.sha('p3')) is not null);
select public.transport_api_parent_ask(:'s1','9111111111') \g /dev/null
select public.transport_api_parent_ask(:'s1','9876500001') \g /dev/null
reset role;
select tt.ok('asking for a code reaches the office only for a registered number', (select array_agg(phone) = array['+919876500001'] from public.transport_parents where asked_at is not null));

-- ---------- who sees what ----------
set role service_role;
select tt.no('12. the child of another parent is refused: profile', $$select public.transport_api_portal_student(tt.sha('p1'),'ST3')$$, 'not linked');
select tt.no('bus', $$select public.transport_api_portal_bus(tt.sha('p1'),'ST3')$$, 'not linked');
select tt.no('trips', $$select public.transport_api_parent_history(tt.sha('p1'),'ST3')$$, 'not linked');
select tt.no('a driver is no child either', $$select public.transport_api_portal_student(tt.sha('p1'),'D1')$$, 'not linked');
set role authenticated;
select tt.no('portal users cannot call the parent functions', $$select public.transport_api_portal_home('x')$$, 'permission denied');
select tt.no('nor the helpers', $$select private.pp_session('x')$$, 'permission denied');
set role anon;
select tt.no('visitors neither', $$select public.transport_api_portal_home('x')$$, 'permission denied');
select tt.no('visitors cannot read shared results', $$select * from public.school_exam_releases$$, 'permission denied');
reset role;

-- ---------- lock ----------
set role service_role;
select tt.no('signing out needs a PIN, or nobody could come back', $$select public.transport_api_parent_lock(tt.sha('p1'), true)$$, 'PIN first');
select tt.ok('an easy PIN is refused', public.transport_api_parent_pin(tt.sha('p1'),'1111')->>'error' like '%too easy%' and public.transport_api_parent_pin(tt.sha('p1'),'12a4')->>'error' like '%4 digits%');
select tt.ok('a PIN is set', (public.transport_api_parent_pin(tt.sha('p1'),'2580')->>'ok')::boolean);
select tt.ok('changing it needs the present one', not (public.transport_api_parent_pin(tt.sha('p1'),'1379','0000')->>'ok')::boolean and (public.transport_api_parent_pin(tt.sha('p1'),'1379','2580')->>'ok')::boolean);
select public.transport_api_parent_push(tt.sha('p1'), :'push') \g /dev/null
select public.transport_api_parent_lock(tt.sha('p1')) \g /dev/null
select tt.no('a locked phone gets no data', $$select public.transport_api_portal_home(tt.sha('p1'))$$, 'locked');
select tt.no('not even through the older functions', $$select public.transport_api_parent_home(tt.sha('p1'))$$, 'locked');
select tt.ok('the lock screen knows the school and no child', (select (x->>'locked')::boolean and x->>'phone_end' = '0001' and x::text not like '%Asha%' and x::text not like '%9876500001%' from public.transport_api_parent_gate(tt.sha('p1')) x));
select tt.no('the lock cannot be taken off from outside', $$select public.transport_api_parent_lock_off(tt.sha('p1'),'1379')$$, 'locked');
select tt.no('no fingerprint can be added while locked', $$select public.transport_api_parent_challenge(tt.sha('p1'),'add','c')$$, 'locked');
select tt.no('and none used before one is set up', $$select public.transport_api_parent_challenge(tt.sha('p1'),'unlock','c')$$, 'not set up');
select tt.ok('a wrong PIN does not open', not (public.transport_api_parent_unlock(tt.sha('p1'),'0000')->>'ok')::boolean);
select tt.ok('the right one does', (public.transport_api_parent_unlock(tt.sha('p1'),'1379')->>'ok')::boolean and public.transport_api_portal_home(tt.sha('p1')) is not null);
select public.transport_api_parent_challenge(tt.sha('p1'),'add','abc') \g /dev/null
select tt.no('a question for adding cannot be used for opening', $$select public.transport_api_parent_challenge_take(tt.sha('p1'),'unlock')$$, 'too long');
select public.transport_api_parent_challenge(tt.sha('p1'),'add','abc') \g /dev/null
select tt.ok('a question comes back once', public.transport_api_parent_challenge_take(tt.sha('p1'),'add')->>'challenge' = 'abc');
select tt.no('not twice', $$select public.transport_api_parent_challenge_take(tt.sha('p1'),'add')$$, 'too long');
select public.transport_api_parent_passkey(tt.sha('p1'),'{"id":"k","key":"pub","counter":0}') \g /dev/null
select public.transport_api_parent_lock(tt.sha('p1'), true) \g /dev/null
reset role;
select tt.ok('signing out stops notifications on this phone', (select push is null and signed_out_at is not null from public.transport_parent_sessions where token_hash = tt.sha('p1')));
set role service_role;
select public.transport_api_parent_challenge(tt.sha('p1'),'unlock','q') \g /dev/null
select tt.ok('the phone''s own lock can open it', public.transport_api_parent_challenge_take(tt.sha('p1'),'unlock')->'passkey'->>'id' = 'k');
select public.transport_api_parent_passkey(tt.sha('p1'),'{"id":"k","key":"pub","counter":1}', true) \g /dev/null
select tt.ok('and does', public.transport_api_portal_home(tt.sha('p1')) is not null);
select public.transport_api_parent_lock_minutes(tt.sha('p1'), 5) \g /dev/null
reset role; update public.transport_parent_sessions set last_used_at = now()-interval '6 minutes' where token_hash = tt.sha('p1'); set role service_role;
select tt.no('idle time locks it on the server too', $$select public.transport_api_portal_home(tt.sha('p1'))$$, 'locked');
select tt.ok('five wrong PINs mean a pause', (select bool_and(not (public.transport_api_parent_unlock(tt.sha('p1'),'0000')->>'ok')::boolean) from generate_series(1,5) g) and public.transport_api_parent_unlock(tt.sha('p1'),'1379')->>'status' = '429');
reset role; update public.transport_parent_sessions set pin_wait_until = null, pin_failed = 0 where token_hash = tt.sha('p1'); set role service_role;
select public.transport_api_parent_unlock(tt.sha('p1'),'1379') \g /dev/null
select public.transport_api_parent_push(tt.sha('p1'), :'push') \g /dev/null

-- ---------- announcements ----------
reset role;
create function tt.notice(p_school text, p_title text, p_type text, p_std text, p_sec text, p_targets jsonb, p_priority text, p_channels text[] default array['in_app']) returns uuid language sql as $$
 insert into public.school_announcements(school_id, title, body, content_type, audience_type, standard_name, section_name, targets, priority, delivery_channels, status, published_at, created_by)
 values (p_school, p_title, 'Text of '||p_title, 'message', p_type, p_std, p_sec, coalesce(p_targets,'[]'), p_priority, p_channels, 'published', now(), (select admin_user_id from public.school_tenants where school_id = p_school)) returning id $$;
create function tt.titles(p text) returns text language sql as $$ select coalesce(string_agg(n->>'title', ',' order by n->>'title'),'') from jsonb_array_elements(public.transport_api_portal_feed(tt.sha(p))->'notices') n $$;
select tt.notice(:'s1','all','all',null,null,null,'general') as n_all, tt.notice(:'s1','std5','standard','Standard 5',null,null,'general') as n5, tt.notice(:'s1','sec3b','section','Standard 3','B',null,'general') as n3b,
 tt.notice(:'s1','sec3a','section','Standard 3','A',null,'general') as n3a, tt.notice(:'s1','classes','classes',null,null,'[{"standard":"Standard 3"}]','general') as nc,
 tt.notice(:'s1','chitra','students',null,null,'[{"student":"ST3"}]','important') as n_c, tt.notice(:'s1','asha','students',null,null,'[{"student":"ST1"}]','important',array['in_app','push']) as n_a,
 tt.notice(:'s1','teachers','teachers',null,null,null,'general',array['sms']) as n_t, tt.notice(:'s2','other school','all',null,null,null,'general') as n_o \gset
select tt.ok('9. each parent sees exactly the notices for their children', tt.titles('p1') = 'all,asha,classes,sec3b,std5' and tt.titles('p3') = 'all,chitra,classes,sec3b');
select tt.ok('each notice names the children it is about', (select n->'students' = '["ST1"]' from jsonb_array_elements(public.transport_api_portal_feed(tt.sha('p1'))->'notices') n where n->>'title' = 'std5') and (select n->'students' = '["ST1", "ST2"]' from jsonb_array_elements(public.transport_api_portal_feed(tt.sha('p1'))->'notices') n where n->>'title' = 'all'));
select tt.ok('the unread important one comes first', (select x->'notices'->0->>'title' = 'asha' and (x->>'unread')::int = 5 from public.transport_api_portal_home(tt.sha('p1')) x));
select tt.no('a notice for others cannot be opened by its number', format('select public.transport_api_portal_notice(tt.sha(%L), %L)', 'p1', :'n_c'), 'not available');
select tt.no('nor one of another school', format('select public.transport_api_portal_notice(tt.sha(%L), %L)', 'p1', :'n_o'), 'not available');
select public.transport_api_portal_notice(tt.sha('p1'), :'n_a') \g /dev/null
select tt.ok('opening marks it as read, for this parent', (public.transport_api_portal_home(tt.sha('p1'))->>'unread')::int = 4 and (public.transport_api_portal_home(tt.sha('p3'))->>'unread')::int = 4);
select tt.ok('the phone notification goes to the parent of Asha only', (select count(*) = 1 and min(p.phone) = '+919876500001' from public.transport_notifications n join public.transport_parents p on p.id = n.parent_id where n.kind = 'announcement'));
select tt.ok('the older push sender leaves this phone alone', (select status = 'processing' from public.school_announcement_deliveries where announcement_id = :'n_a' and channel = 'push'));
select public.transport_api_push_claim(10) as job \gset
select tt.ok('the job says what and in which language', (select x->>'title' = 'asha' and x->>'language' = 'ta' and x->'data'->>'priority' = 'important' and jsonb_array_length(x->'to') = 1 from (select :'job'::jsonb->0 x) q));
select public.transport_api_push_done((:'job'::jsonb->0->>'id')::bigint, true, '{}') \g /dev/null
select tt.ok('the school sees it as sent only now', (select status = 'sent' and sent_at is not null from public.school_announcement_deliveries where announcement_id = :'n_a' and channel = 'push'));
select public.transport_api_parent_prefs(tt.sha('p1'), '{"notify":{"announcements":false,"bogus":true},"language":"te"}') \g /dev/null
select tt.ok('8. preferences are kept, unknown ones ignored', (select x->'notify'->>'announcements' = 'false' and x->'notify'->>'bus' = 'true' and not x->'notify' ? 'bogus' and x->>'language' = 'te' from public.transport_api_portal_home(tt.sha('p1')) x));
select tt.notice(:'s1','quiet','standard','Standard 5',null,null,'general',array['push']) as n_q, tt.notice(:'s1','loud','standard','Standard 5',null,null,'important',array['push']) as n_l \gset
select tt.ok('a switched-off kind is not sent, an important one is', (select jsonb_agg(j->>'title') = '["loud"]' from jsonb_array_elements(public.transport_api_push_claim(10)) j));
select tt.ok('and the school sees that it was skipped', (select status = 'skipped' from public.school_announcement_deliveries where announcement_id = :'n_q' and channel = 'push'));
select tt.ok('but it is still in the list', tt.titles('p1') like '%quiet%');
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'s1','ST9','Student','Deepa','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 3","section":"A","father_phone":"9876500001"}');
select tt.ok('a child admitted later brings the running notices along', tt.titles('p1') like '%sec3a%');
delete from public.school_people where school_id = :'s1' and person_id = 'ST9';
select tt.ok('and takes them away again', tt.titles('p1') not like '%sec3a%');
update public.school_announcements set status = 'archived' where id = :'n_all';
select tt.ok('an archived notice disappears', tt.titles('p1') not like '%all%');

-- ---------- results ----------
insert into public.school_exams(id, school_id, exam_name, exam_type, academic_year, start_date, end_date, status, created_by) values ('60000000-0000-0000-0000-000000000001',:'s1','Half Yearly','Half Yearly','2026-27',current_date-20,current_date-10,'published','00000000-0000-0000-0000-0000000000a1');
insert into public.school_exam_schedules(id, school_id, academic_year, exam_name, exam_id, standard_name, section_name, subject_name, exam_date, start_time, end_time, max_marks, pass_marks, is_published, created_by) select ('61000000-0000-0000-0000-00000000000'||g)::uuid, :'s1','2026-27','Half Yearly','60000000-0000-0000-0000-000000000001','Standard 5','A',n,current_date-20+g,'10:00','12:00',100,35,g < 3,'00000000-0000-0000-0000-0000000000a1' from (values (1,'English'),(2,'Maths'),(3,'Science')) v(g,n);
insert into public.school_exam_marks(school_id, exam_schedule_id, student_person_id, marks_obtained, is_absent, remarks, entered_by) values (:'s1','61000000-0000-0000-0000-000000000001','ST1',81,false,'Good','00000000-0000-0000-0000-0000000000a1'),(:'s1','61000000-0000-0000-0000-000000000003','ST1',55,false,'Draft','00000000-0000-0000-0000-0000000000a1');
select tt.ok('7. results are not visible before the school shares them', public.transport_api_portal_student(tt.sha('p1'),'ST1')->'exams' = '[]');
set role authenticated; select tt.me('a1') \g /dev/null
select tt.no('nothing to share for a standard without submitted marks', format('select public.share_exam_results(%L, %L, %L, true)', :'s1', '60000000-0000-0000-0000-000000000001', 'Standard 3'), 'submitted');
select public.share_exam_results(:'s1','60000000-0000-0000-0000-000000000001','Standard 5',true,false,true) \g /dev/null
select tt.no('sharing cannot be faked around the function', format('insert into public.school_exam_releases(school_id, exam_id, standard_name) values (%L, %L, %L)', :'s1', '60000000-0000-0000-0000-000000000001', 'Standard 3'), 'permission denied');
reset role; select tt.me('') \g /dev/null
select public.transport_api_portal_student(tt.sha('p1'),'ST1')->'exams'->0 as ex \gset
select tt.ok('5. shared marks appear', (select x->>'name' = 'Half Yearly' and (x->'papers'->0->>'mark')::numeric = 81 from (select :'ex'::jsonb x) q));
select tt.ok('a submitted paper without a mark is missing, not zero', (select (x->'papers'->1->>'missing')::boolean and x->'papers'->1->'mark' = 'null' from (select :'ex'::jsonb x) q));
select tt.ok('marks not yet submitted stay hidden', (select not (x->'papers'->2->>'ready')::boolean and x->'papers'->2->'mark' = 'null' and x::text not like '%Draft%' from (select :'ex'::jsonb x) q));
select tt.ok('remarks are shown only when shared', :'ex' not like '%Good%');
select tt.ok('the parent is told once', (select count(*) = 1 from public.transport_notifications where kind = 'results'));
set role authenticated; select tt.me('a1') \g /dev/null
select public.share_exam_results(:'s1','60000000-0000-0000-0000-000000000001','Standard 5',true,true,true) \g /dev/null
reset role; select tt.me('') \g /dev/null
select tt.ok('now with remarks, and no second message', public.transport_api_portal_student(tt.sha('p1'),'ST1')->'exams' @> '[{"papers":[{"remark":"Good"}]}]' and (select count(*) = 1 from public.transport_notifications where kind = 'results'));
set role authenticated; select tt.me('a1') \g /dev/null
select public.share_exam_results(:'s1','60000000-0000-0000-0000-000000000001','Standard 5',false) \g /dev/null
reset role; select tt.me('') \g /dev/null
select tt.ok('taking them back works', public.transport_api_portal_student(tt.sha('p1'),'ST1')->'exams' = '[]');
insert into public.school_attendance_sessions(id, school_id, attendance_date, session_code, standard_name, section_name, teacher_person_id) select ('70000000-0000-0000-0000-00000000000'||g)::uuid, :'s1', current_date - (g-1)/2, case when g % 2 = 1 then 'MORNING' else 'AFTERNOON' end, 'Standard 5','A','T1' from generate_series(1,4) g;
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) select :'s1', ('70000000-0000-0000-0000-00000000000'||g)::uuid, 'ST1', case when g = 4 then 'ABSENT' else 'PRESENT' end from generate_series(1,4) g;
select tt.ok('attendance counts sessions', (select (x->'attendance'->0->>'sessions')::int = 4 and (x->'attendance'->0->>'present')::int = 3 and jsonb_array_length(x->'absent') = 1 from public.transport_api_portal_student(tt.sha('p1'),'ST1') x));

-- ---------- bus ----------
insert into public.transport_trip_schedules(school_id,bus_id,direction,start_time,end_time,weekdays) values (:'s1','40000000-0000-0000-0000-000000000001','morning','00:00','23:59','{1,2,3,4,5,6,7}');
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_device_code(:'s1','40000000-0000-0000-0000-000000000001')->>'code' as dc \gset
select public.transport_save_settings(:'s1','{"school_lat":12.78,"school_lng":78.7552,"stop_radius_m":120}') \g /dev/null
reset role; select tt.me('') \g /dev/null
select public.transport_api_device_activate(tt.sha(:'dc'), tt.sha('d'), '{}') \g /dev/null
select tt.ok('6. before the trip: planned, no place, no distance', (select x->>'stage' = 'scheduled' and x->'position' = 'null' and x->'distance' = 'null' and x->'trip' = 'null' and (x->>'radius')::int = 120 from public.transport_api_portal_bus(tt.sha('p1'),'ST1') x));
select tt.ok('bus, driver and cleaner are the assigned ones, with numbers', (select x->'bus'->>'registration' = 'TN 23 A 1' and x->'driver'->>'name' = 'Kumar' and x->'driver'->>'phone' = '9000000009' and x->'cleaner'->>'phone' = '9000000010' and jsonb_array_length(x->'stops') = 3 from public.transport_api_portal_bus(tt.sha('p1'),'ST1') x));
select tt.ok('a child without a bus has none', public.transport_api_portal_bus(tt.sha('p1'),'ST2')->'bus' = 'null');
create function tt.at(p_x float8, p_ago int, p_speed int default 30) returns jsonb language sql as $$ select public.transport_api_device_sync(tt.sha('d'), jsonb_build_array(jsonb_build_object('lat',12.78,'lng',78.70+p_x/108440.0,'speed',p_speed,'heading',90,'accuracy',10,'t',round(extract(epoch from now())*1000-p_ago*1000))), '{}') $$;
create function tt.stage() returns text language sql as $$ select public.transport_api_portal_bus(tt.sha('p1'),'ST1')->>'stage' $$;
select public.transport_api_device_trip(tt.sha('d'),'start','morning') \g /dev/null
select tt.ok('started', tt.stage() = 'started');
update public.transport_trips set started_at = now()-interval '6 minutes'; 
select tt.at(-10, 170) \g /dev/null
select tt.at(300, 120) \g /dev/null
select tt.ok('on route, with the straight distance to the stop', (select x->>'stage' = 'on_route' and (x->'distance'->>'metres')::int between 1600 and 1750 and x->'distance'->>'basis' = 'straight' from public.transport_api_portal_bus(tt.sha('p1'),'ST1') x));
select tt.at(1400, 60) \g /dev/null
select tt.ok('approaching', tt.stage() = 'approaching');
select tt.at(1980, 20) \g /dev/null
select tt.ok('reached', tt.stage() = 'reached' and exists (select 1 from public.transport_notifications where kind = 'stop_reached' and data->>'stop' = 'Stop 2' and data->>'direction' = 'morning'));
update public.transport_trips set last_at = now()-interval '7 minutes' where status = 'running';
select tt.ok('a silent bus has no distance', public.transport_api_portal_bus(tt.sha('p1'),'ST1')->'distance' = 'null');
select public.transport_api_device_trip(tt.sha('d'),'end',null) \g /dev/null
select tt.ok('completed, and the place is gone', (select x->>'stage' = 'completed' and x->'position' = 'null' and x->'channel' = 'null' from public.transport_api_portal_bus(tt.sha('p1'),'ST1') x));
update public.transport_settings set share_driver_phone = false where school_id = :'s1';
select tt.ok('a school can keep the numbers private', public.transport_api_portal_bus(tt.sha('p1'),'ST1')::text !~ '90000000(09|10)');

-- ---------- new phone, revoked ----------
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as pn \gset
reset role; select tt.me('') \g /dev/null
select tt.ok('the present phone works until the new code is used', public.transport_api_portal_home(tt.sha('p1')) is not null);
select public.transport_api_parent_activate(:'s1','9876500001',:'pn',tt.sha('p9')) \g /dev/null
select tt.no('then it is switched off', $$select public.transport_api_portal_home(tt.sha('p1'))$$, 'not activated');
select public.transport_api_parent_logout(tt.sha('p9')) \g /dev/null
select tt.no('a phone switched off by its owner is out', $$select public.transport_api_portal_home(tt.sha('p9'))$$, 'not activated');
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as px \gset
select public.transport_cancel_parent_code(:'s1','+919876500001') \g /dev/null
select tt.no('cancelling twice is refused', format('select public.transport_cancel_parent_code(%L, %L)', :'s1', '+919876500001'), 'no open code');
reset role; select tt.me('') \g /dev/null
select tt.ok('a cancelled code is dead', not (public.transport_api_parent_activate(:'s1','9876500001',:'px')->>'ok')::boolean);
set role authenticated; select tt.me('a1') \g /dev/null
select public.transport_create_parent_codes(:'s1', array['+919876500001'])->0->>'code' as py \gset
reset role; select tt.me('') \g /dev/null
update public.transport_parent_codes set expires_at = now()-interval '1 second' where used_at is null and cancelled_at is null;
select tt.ok('an expired code is dead', not (public.transport_api_parent_activate(:'s1','9876500001',:'py')->>'ok')::boolean);
select tt.ok('the audit log has it all, without codes', (select count(distinct action) >= 9 from public.school_audit_logs where module = 'Parent Portal') and not exists (select 1 from public.school_audit_logs where details::text like '%'||:'pc'||'%'));
update public.school_tenants set account_status = 'suspended' where school_id = :'s1';
select tt.no('a suspended school is closed to parents', $$select public.transport_api_portal_home(tt.sha('p3'))$$, 'paused');
