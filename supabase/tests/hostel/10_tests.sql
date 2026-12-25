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
create function tt.d(n integer) returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date + n $$;

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','a3','b1','b2','b3','b4','b5','b6']) x;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'),
 ('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days'),
 ('S3','School Three','00000000-0000-0000-0000-0000000000a3','a3@t.test','STARTER','trial',now()+interval '9 days');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
select school_id as s3 from public.school_tenants where admin_email='a3@t.test' \gset
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values
 (:'s1','B1','Student','Arun','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"A","gender":"Male","father_name":"Ravi","father_phone":"98765 00001"}'),
 (:'s1','B2','Student','Balu','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"B","gender":"Male","father_phone":"9876500002"}'),
 (:'s1','B3','Student','Charan','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 9","section":"A","gender":"Male","father_phone":"9876500003"}'),
 (:'s1','G1','Student','Gita','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"A","gender":"Female","father_phone":"9876500004"}'),
 (:'s1','X1','Student','Nogender','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"A"}'),
 (:'s1','W1','Staff','Warden Wasim','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000001"}'),
 (:'s1','W2','Staff','Chief Chitra','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000002"}'),
 (:'s1','W3','Staff','Guard Gopal','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000003"}'),
 (:'s1','W4','Staff','Electric Elan','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000004"}'),
 (:'s2','B1','Student','Other','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 8","section":"A","gender":"Male"}'),
 (:'s2','W1','Staff','Other staff','00000000-0000-0000-0000-0000000000a2','{}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values
 (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Principal',private.hostel_pages(),'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b2','b2@t.test','Staff',array['Hostel Overview','Rooms & Beds','Hostel Allocation','Hostel Attendance','Hostel Visitors','Hostel Complaints','Hostel Leave','Hostel Reports'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b3','b3@t.test','Staff',private.hostel_pages(),'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b4','b4@t.test','Cashier-Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b5','b5@t.test','Staff',array['Hostel Visitors'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b6','b6@t.test','Staff',array['Hostel Complaints'],'active','00000000-0000-0000-0000-0000000000a1');

-- ---------- buildings, rooms, beds ----------
set role authenticated; select tt.me('a1') \g /dev/null
select public.hostel_save_building(:'s1','{"name":"Nilgiri House","code":"nil","type":"boys","floors":3,"address":"East block","warden_id":"W1"}') as nb \gset
select public.hostel_save_building(:'s1','{"name":"Kaveri House","code":"KAV","type":"girls","floors":2}') as kb \gset
select public.hostel_save_building(:'s1','{"name":"Annex","code":"ANX","type":"boys","floors":1}') as ab \gset
select tt.no('two buildings cannot share a code', format('select public.hostel_save_building(%L,%L)', :'s1', '{"name":"Other","code":"NIL","type":"boys","floors":1}'), 'name or code');
select tt.ok('several rooms are added at once', public.hostel_save_room(:'s1', jsonb_build_object('building_id',:'nb','number','101','floor','1','type','Double','beds','2','facilities','["Fan"]'::jsonb,'count','3')) = 3);
select public.hostel_save_room(:'s1', jsonb_build_object('building_id',:'kb','number','G1','floor','0','type','Triple','beds','3')) \g /dev/null
select public.hostel_save_room(:'s1', jsonb_build_object('building_id',:'ab','number','A1','floor','0','type','Single','beds','1')) \g /dev/null
select tt.no('beds stay inside the category', format('select public.hostel_save_room(%L,%L)', :'s1', jsonb_build_object('building_id',:'nb','number','110','floor','1','type','Double','beds','3')), 'can have 1 to 2 beds');
select tt.no('rooms stay inside the building', format('select public.hostel_save_room(%L,%L)', :'s1', jsonb_build_object('building_id',:'nb','number','401','floor','4','type','Double','beds','2')), 'floors');
select tt.no('a room number is used once', format('select public.hostel_save_room(%L,%L)', :'s1', jsonb_build_object('building_id',:'nb','number','102','floor','1','type','Double','beds','2')), 'exists in the building');
select public.hostel_context(:'s1') as c \gset
select (select r->>'id' from jsonb_array_elements(:'c'::jsonb->'rooms') r where r->>'number'='101') r1, (select r->>'id' from jsonb_array_elements(:'c'::jsonb->'rooms') r where r->>'number'='102') r2, (select r->>'id' from jsonb_array_elements(:'c'::jsonb->'rooms') r where r->>'number'='103') r3,
 (select r->>'id' from jsonb_array_elements(:'c'::jsonb->'rooms') r where r->>'number'='G1') rg, (select r->>'id' from jsonb_array_elements(:'c'::jsonb->'rooms') r where r->>'number'='A1') ra \gset
select tt.ok('the context holds buildings, rooms and rights', jsonb_array_length(:'c'::jsonb->'buildings')=3 and jsonb_array_length(:'c'::jsonb->'rooms')=5 and (:'c'::jsonb->'me'->>'admin')::boolean);

-- ---------- hostel roles ----------
select public.hostel_save_staff(:'s1', jsonb_build_object('person_id','W1','user_id','00000000-0000-0000-0000-0000000000b2','role','Warden','building_ids',jsonb_build_array(:'nb'),'permissions','["allocate","attendance","visitor_register","visitor_approve","complaints","leave_review","movement"]'::jsonb)) \g /dev/null
select public.hostel_save_staff(:'s1', '{"person_id":"W2","user_id":"00000000-0000-0000-0000-0000000000b3","role":"Chief Warden","all_buildings":true,"permissions":["buildings","allocate","attendance","visitor_approve","mess","complaints","leave_review","leave_approve","movement"]}') \g /dev/null
select public.hostel_save_staff(:'s1', '{"person_id":"W3","user_id":"00000000-0000-0000-0000-0000000000b5","role":"Security Staff","all_buildings":true,"permissions":["visitor_register"]}') \g /dev/null
select public.hostel_save_staff(:'s1', '{"person_id":"W4","user_id":"00000000-0000-0000-0000-0000000000b6","role":"Maintenance Staff","all_buildings":true,"permissions":[]}') \g /dev/null
select tt.me('b3') \g /dev/null
select tt.no('only the Admin gives hostel rights', format('select public.hostel_save_staff(%L,%L)', :'s1', '{"person_id":"W1","role":"Warden","permissions":["fees"]}'), 'Only the school Admin');
select tt.no('nor may others change what a role holds', format('select public.hostel_save_settings(%L,%L)', :'s1', '{"role_permissions":{"Warden":["fees"]}}'), 'does not allow|Only the school Admin');

-- ---------- allocation ----------
select tt.me('b2') \g /dev/null
select tt.ok('a warden sees only the own building', (select jsonb_array_length(x->'buildings')=1 and jsonb_array_length(x->'rooms')=3 from public.hostel_context(:'s1') x));
select tt.ok('candidates are the existing students', jsonb_array_length(public.hostel_candidates(:'s1')) = 5);
select public.hostel_allocate(:'s1','B1',:'r1',1,tt.d(-20),'2026-27') as al1 \gset
select tt.no('a bed holds one student', format('select public.hostel_allocate(%L,%L,%L,1,tt.d(0))', :'s1','B2',:'r1'), 'already taken');
select tt.no('a student holds one bed', format('select public.hostel_allocate(%L,%L,%L,1,tt.d(0))', :'s1','B1',:'r2'), 'already has a bed');
select tt.no('a bed must exist', format('select public.hostel_allocate(%L,%L,%L,3,tt.d(0))', :'s1','B2',:'r1'), 'has 2 beds');
select tt.no('girls do not go into a boys hostel', format('select public.hostel_allocate(%L,%L,%L,2,tt.d(0))', :'s1','G1',:'r1'), 'boys hostel');
select tt.no('a missing gender stops the allocation', format('select public.hostel_allocate(%L,%L,%L,2,tt.d(0))', :'s1','X1',:'r1'), 'no gender');
select tt.no('a warden cannot use another building', format('select public.hostel_allocate(%L,%L,%L,1,tt.d(0))', :'s1','G1',:'rg'), 'not assigned to you');
select public.hostel_allocate(:'s1','B2',:'r1',2,tt.d(-10),'2026-27') \g /dev/null
select tt.no('a full room takes nobody', format('select public.hostel_allocate(%L,%L,%L,2,tt.d(0))', :'s1','B3',:'r1'), 'full');
select tt.me('a1') \g /dev/null
select public.hostel_allocate(:'s1','G1',:'rg',1,tt.d(-20),'2026-27') \g /dev/null
select tt.no('occupied rooms cannot be closed', format('select public.hostel_save_room(%L,%L)', :'s1', jsonb_build_object('id',:'r1','number','101','floor','1','type','Double','beds','2','status','maintenance')), 'Move the students');
select tt.no('beds in use cannot be removed', format('select public.hostel_save_room(%L,%L)', :'s1', jsonb_build_object('id',:'r1','number','101','floor','1','type','Double','beds','1')), 'sleeps in a bed');
select public.hostel_save_room(:'s1', jsonb_build_object('id',:'r3','number','103','floor','1','type','Double','beds','2','status','maintenance')) \g /dev/null
select tt.no('a closed room takes nobody', format('select public.hostel_transfer(%L,%L,%L,1,tt.d(0),%L)', :'s1',:'al1',:'r3','Closer to the stairs'), 'maintenance');
select public.hostel_transfer(:'s1',:'al1',:'r2',2,tt.d(-2),'Asked by the parent') as al2 \gset
select tt.ok('a transfer keeps the history', (select count(*)=2 and bool_or(x->>'status'='transferred' and x->>'end_reason'='Asked by the parent') from jsonb_array_elements(public.hostel_history(:'s1',tt.d(-30),tt.d(0))) x where x->>'student_id'='B1'));
select tt.ok('the old bed is free again', public.hostel_allocate(:'s1','B3',:'r1',1,tt.d(-1),'2026-27') is not null);
select public.hostel_vacate(:'s1',(select (x->>'allocation_id')::uuid from jsonb_array_elements(public.hostel_context(:'s1')->'residents') x where x->>'id'='B3'),tt.d(0),'Moved home') \g /dev/null
select tt.ok('a student who left holds no bed', not exists (select 1 from jsonb_array_elements(public.hostel_context(:'s1')->'residents') x where x->>'id'='B3'));
reset role;
select tt.no('the table itself refuses a second student in a bed', format($$insert into public.hostel_allocations(school_id,student_person_id,building_id,room_id,bed_number,academic_year,joined_on) values (%L,'B3',%L,%L,2,'',current_date)$$, :'s1',:'nb',:'r2'), 'duplicate key');

-- ---------- school isolation ----------
set role authenticated; select tt.me('a2') \g /dev/null
select tt.ok('another school starts empty', (select jsonb_array_length(x->'buildings')=0 and jsonb_array_length(x->'residents')=0 from public.hostel_context(:'s2') x));
select tt.no('another school cannot open this one', format('select public.hostel_context(%L)', :'s1'), 'cannot open');
select tt.no('nor use its rooms', format('select public.hostel_allocate(%L,%L,%L,1,tt.d(0))', :'s2','B1',:'r2'), 'Choose a room');
select tt.no('nor see its students', format('select public.hostel_student(%L,%L)', :'s1','B1'), 'cannot open');
select tt.no('nor run its reports', format('select public.hostel_report(%L,%L)', :'s1','allocation'), 'cannot open');
select tt.no('tables cannot be read around the functions', 'select * from public.hostel_allocations', 'permission denied');
select tt.no('charges cannot be read either', 'select * from public.hostel_fee_charges', 'permission denied');
select tt.no('helpers cannot be called', format('select private.hostel_ledger(%L)', :'s1'), 'permission denied');
select tt.me('b4') \g /dev/null
select tt.no('a cashier has no hostel pages', format('select public.hostel_overview(%L)', :'s1'), 'cannot open');
set role anon;
select tt.no('visitors of the site can call nothing', format('select public.hostel_context(%L)', :'s1'), 'permission denied');
reset role;
update public.school_subscriptions s set plan_id = p.id, plan_version_id = v.id, status = 'active' from public.subscription_plans p join public.subscription_plan_versions v on v.plan_id = p.id where p.code = 'STARTER' and s.school_id = :'s3';
set role authenticated; select tt.me('a3') \g /dev/null
select tt.no('Starter does not include the hostel', format('select public.hostel_context(%L)', :'s3'), 'plan|upgrade|include');
select tt.me('b1') \g /dev/null
select tt.ok('a Principal without a hostel role sees every building', jsonb_array_length(public.hostel_context(:'s1')->'buildings') = 3 and public.hostel_context(:'s1')->'me'->'rights' = '[]');
select tt.no('and changes nothing', format('select public.hostel_allocate(%L,%L,%L,1,tt.d(0))', :'s1','B3',:'r1'), 'does not allow');

-- ---------- leave and attendance ----------
select tt.me('b2') \g /dev/null
select tt.ok('a warden marks attendance', public.hostel_mark_attendance(:'s1',tt.d(0),'morning','[{"student":"B1","status":"absent"},{"student":"B2","status":"present"}]') = 2);
select tt.no('but not in another building', format('select public.hostel_mark_attendance(%L,tt.d(0),%L,%L)', :'s1','morning','[{"student":"G1","status":"present"}]'), 'not assigned');
select tt.no('not for tomorrow', format('select public.hostel_mark_attendance(%L,tt.d(1),%L,%L)', :'s1','morning','[{"student":"B1","status":"present"}]'), 'future');
select tt.no('and not for long ago', format('select public.hostel_mark_attendance(%L,tt.d(-8),%L,%L)', :'s1','morning','[{"student":"B1","status":"present"}]'), 'only the school Admin');
select tt.ok('absent students are on the dashboard at once', (select x->'absent'->0->>'student'='Arun' and jsonb_array_length(x->'absent')=1 from public.hostel_overview(:'s1') x));
select public.hostel_request_leave(:'s1', jsonb_build_object('student_id','B1','leave_type','Home visit','from_date',tt.d(0),'to_date',tt.d(1),'reason','Family visit','contact_name','Ravi','contact_phone','9876500001','destination','Vellore','expected_return',tt.d(1)||'T18:00','requested_by','Parent')) as lv \gset
select tt.no('days cannot overlap', format('select public.hostel_request_leave(%L,%L)', :'s1', jsonb_build_object('student_id','B1','leave_type','Home visit','from_date',tt.d(1),'to_date',tt.d(2),'reason','Family visit','contact_phone','9876500001','destination','Vellore','expected_return',tt.d(2)||'T18:00','requested_by','Parent')), 'already has a leave');
select tt.no('a warden cannot approve', format('select public.hostel_leave_step(%L,%L,%L)', :'s1',:'lv','approve'), 'does not allow');
select tt.me('b3') \g /dev/null
select tt.no('approval waits for the review', format('select public.hostel_leave_step(%L,%L,%L)', :'s1',:'lv','approve'), 'review');
select tt.me('b2') \g /dev/null
select public.hostel_leave_step(:'s1',:'lv','review') \g /dev/null
select tt.me('b3') \g /dev/null
select public.hostel_leave_step(:'s1',:'lv','approve','Fine') \g /dev/null
select tt.ok('approval changes the attendance', (select x->>'status'='leave' from jsonb_array_elements(public.hostel_attendance_sheet(:'s1',tt.d(0),'morning')) x where x->>'id'='B1'));
select tt.me('b2') \g /dev/null
select tt.no('coming back needs going out', format('select public.hostel_leave_step(%L,%L,%L)', :'s1',:'lv','return'), 'not out');
select public.hostel_leave_step(:'s1',:'lv','depart') \g /dev/null
select tt.ok('the student is outside', (public.hostel_overview(:'s1')->>'on_leave')::int = 1);
reset role; update public.hostel_leaves set departed_at = now()-interval '2 days', from_date=tt.d(-2), to_date=tt.d(-1), expected_return = now()-interval '3 hours' where id = :'lv'; set role authenticated;
select tt.ok('someone who is out cannot be present', public.hostel_mark_attendance(:'s1',tt.d(0),'evening','[{"student":"B1","status":"present"}]') = 1 and (select x->>'status'='leave' from jsonb_array_elements(public.hostel_attendance_sheet(:'s1',tt.d(0),'evening')) x where x->>'id'='B1'));
select tt.ok('a late return raises an alert', exists (select 1 from jsonb_array_elements(public.hostel_overview(:'s1')->'alerts') x where x->>'kind'='leave' and x->>'title' like 'Arun is late%'));
select public.hostel_leave_step(:'s1',:'lv','return') \g /dev/null
select tt.ok('the return is recorded', (select x->>'returned_at' is not null and x->>'reviewed'='Warden Wasim' and x->>'decided'='Chief Chitra' from jsonb_array_elements(public.hostel_leaves_list(:'s1',tt.d(-5),tt.d(0))) x));

-- ---------- visitors ----------
select tt.me('b5') \g /dev/null
select public.hostel_register_visitor(:'s1','{"student_id":"B2","name":"Uncle Mani","mobile":"9876511111","relationship":"Uncle","purpose":"Brings books"}') as vi \gset
select tt.no('security cannot approve', format('select public.hostel_visitor_step(%L,%L,%L)', :'s1',:'vi','approve'), 'does not allow');
select tt.no('nobody enters unapproved', format('select public.hostel_visitor_step(%L,%L,%L)', :'s1',:'vi','entry'), 'not approved');
select tt.me('b2') \g /dev/null
select public.hostel_visitor_step(:'s1',:'vi','approve') \g /dev/null
select tt.no('the ID is checked before entry', format('select public.hostel_visitor_step(%L,%L,%L)', :'s1',:'vi','entry'), 'ID');
select public.hostel_visitor_step(:'s1',:'vi','entry','',true) \g /dev/null
select tt.me('b5') \g /dev/null
select public.hostel_visitor_step(:'s1',:'vi','exit') \g /dev/null
select tt.ok('entry and exit are in the history', (select x->>'status'='left' and x->>'entry_at' is not null and x->>'exit_at' is not null and (x->>'id_verified')::boolean from jsonb_array_elements(public.hostel_visitors_list(:'s1',tt.d(0),tt.d(0))) x));
select tt.no('a made-up photo is refused', format('select public.hostel_register_visitor(%L,%L)', :'s1', jsonb_build_object('student_id','B2','name','Uncle','mobile','9876511111','relationship','Uncle','purpose','Books','photo_path',:'s1'||'/visitors/x.jpg')), 'picture');

-- ---------- complaints ----------
select tt.me('b2') \g /dev/null
select tt.ok('a complaint gets a number', public.hostel_raise_complaint(:'s1','{"student_id":"B2","category":"Electrical","priority":"urgent","description":"The fan sparks","raised_by":"Student"}') = 'HC-00001');
select x->>'id' as co from jsonb_array_elements(public.hostel_complaints_list(:'s1',tt.d(0),tt.d(0))) x \gset
select public.hostel_complaint_step(:'s1',:'co','assign','W4') \g /dev/null
reset role; update public.hostel_complaints set due_at = now()-interval '1 hour' where id=:'co'; set role authenticated;
select tt.ok('an overdue complaint is on the dashboard', (select (x->'complaints'->>'overdue')::int=1 and exists (select 1 from jsonb_array_elements(x->'alerts') a where a->>'title' like 'HC-00001%overdue') from public.hostel_overview(:'s1') x));
select tt.me('b6') \g /dev/null
select tt.no('maintenance staff cannot reject', format('select public.hostel_complaint_step(%L,%L,%L,%L,%L)', :'s1',:'co','reject','','No need'), 'does not allow');
select public.hostel_complaint_step(:'s1',:'co','start') \g /dev/null
select public.hostel_complaint_step(:'s1',:'co','resolve','','New regulator') \g /dev/null
select tt.ok('the assigned person resolves it', (select x->>'status'='resolved' and x->>'resolved_at' is not null and jsonb_array_length(x->'log')=4 from jsonb_array_elements(public.hostel_complaints_list(:'s1',tt.d(0),tt.d(0))) x));

-- ---------- mess ----------
select tt.me('b3') \g /dev/null
select public.hostel_save_menu(:'s1', jsonb_build_array(jsonb_build_object('date',tt.d(0),'meal','lunch','items','Rice, sambar','special','Payasam'))) \g /dev/null
select tt.me('b1') \g /dev/null
select tt.ok('a draft menu is hidden from others', jsonb_array_length(public.hostel_mess(:'s1',tt.d(0),tt.d(6))->'menus')=0);
select tt.me('b3') \g /dev/null
select public.hostel_publish_menu(:'s1',tt.d(0),tt.d(6),true) \g /dev/null
select tt.me('b1') \g /dev/null
select tt.ok('a published menu is seen', public.hostel_mess(:'s1',tt.d(0),tt.d(6))->'menus'->0->>'special'='Payasam');
select tt.me('b3') \g /dev/null
select public.hostel_save_preference(:'s1','{"student_id":"B2","diet":"Vegetarian","allergies":"Peanut"}') \g /dev/null
select tt.ok('meal attendance is saved', public.hostel_save_meals(:'s1',tt.d(0),'lunch','[{"student":"B2","taken":true},{"student":"G1","taken":false}]')=2);
select public.hostel_add_expense(:'s1', jsonb_build_object('date',tt.d(0),'category','Groceries','description','Market','amount','1250.50')) \g /dev/null
select public.hostel_add_feedback(:'s1', jsonb_build_object('date',tt.d(0),'meal','lunch','rating','4','comment','Good','student_id','B2')) \g /dev/null
select tt.ok('expenses and feedback are listed', (select jsonb_array_length(x->'expenses')=1 and jsonb_array_length(x->'feedback')=1 and jsonb_array_length(x->'preferences')=1 from public.hostel_mess(:'s1',tt.d(-1),tt.d(0)) x));

-- ---------- fees: inside the existing Finance ----------
select tt.no('a chief warden without the fees right cannot charge', format('select public.hostel_save_plan(%L,%L)', :'s1','{"name":"Hostel","kind":"monthly","amount":"3000","academic_year":"2026-27","due_day":"10"}'), 'does not allow');
select tt.me('a1') \g /dev/null
select case when to_char(tt.d(0),'MM')::int >= 4 then to_char(tt.d(0),'YYYY')||'-'||right((to_char(tt.d(0),'YYYY')::int+1)::text,2) else (to_char(tt.d(0),'YYYY')::int-1)||'-'||to_char(tt.d(0),'YY') end as yr, to_char(tt.d(0),'YYYY-MM') as mon \gset
select public.hostel_save_plan(:'s1', jsonb_build_object('name','Hostel rent','kind','monthly','amount','3000','academic_year',:'yr','due_day','1')) \g /dev/null
select public.hostel_save_plan(:'s1', jsonb_build_object('name','Hostel admission','kind','admission','amount','5000','academic_year',:'yr','due_day','5')) \g /dev/null
select (select x->>'id' from jsonb_array_elements(y->'plans') x where x->>'kind'='monthly') pm, (select x->>'id' from jsonb_array_elements(y->'plans') x where x->>'kind'='admission') pa from public.hostel_fees(:'s1',:'yr') y \gset
select public.hostel_save_concession(:'s1','{"student_id":"B2","kind":"monthly","percent":"50","reason":"Sports quota"}') \g /dev/null
select tt.ok('a fee goes to every hostel student', public.hostel_raise_fees(:'s1',:'pm',:'mon')=3);
select tt.ok('and never twice', public.hostel_raise_fees(:'s1',:'pm',:'mon')=0);
select tt.ok('the admission fee works the same way', public.hostel_raise_fees(:'s1',:'pa')=3 and public.hostel_raise_fees(:'s1',:'pa')=0);
select tt.ok('a concession lowers the charge', (select (x->>'gross')::numeric=3000 and (x->>'due')::numeric=1500 from jsonb_array_elements(public.hostel_fees(:'s1',:'yr')->'charges') x where x->>'student_id'='B2' and x->>'kind'='monthly'));
select public.hostel_add_charge(:'s1', jsonb_build_object('student_id','B2','name','Laundry','amount','200','due_date',tt.d(5),'academic_year',:'yr')) \g /dev/null
select x->>'id' cl from jsonb_array_elements(public.hostel_fees(:'s1',:'yr')->'charges') x where x->>'fee_name'='Laundry' \gset
select x->>'id' cb, x->>'fee_structure_id' fb from jsonb_array_elements(public.hostel_fees(:'s1',:'yr')->'charges') x where x->>'student_id'='B2' and x->>'kind'='monthly' \gset
reset role;
create function tt.pay(p_student text, p_fee text, p_amount numeric, p_disc numeric default 0) returns jsonb language sql as $$ select jsonb_build_object('request_key', gen_random_uuid(), 'student_person_id', p_student, 'payment_method','Cash','cashier_name','Mala',
 'cashier_signature','data:image/png;base64,iVBORw0KGgo'||repeat('A',400),'lines', jsonb_build_array(jsonb_build_object('fee_structure_id', p_fee, 'amount', p_amount, 'discount', p_disc))) $$;
set role authenticated; select tt.me('b4') \g /dev/null
select tt.no('Finance refuses a hostel fee of another student', format('select public.collect_school_fee(%L,tt.pay(%L,%L,100))', :'s1','B1',:'fb'), 'not a fee of this student');
select tt.ok('the cashier collects it in Finance with a receipt', public.collect_school_fee(:'s1',tt.pay('B2',:'fb',1000)) ? 'receipt_number');
select tt.no('Finance refuses more than is due', format('select public.collect_school_fee(%L,tt.pay(%L,%L,900))', :'s1','B2',:'fb'), 'pending');
select tt.no('a cashier cannot open the hostel fees', format('select public.hostel_fees(%L,%L)', :'s1',:'yr'), 'cannot open');
select tt.me('a1') \g /dev/null
select tt.ok('the hostel page shows the payment and what is left', (select (select (x->>'paid')::numeric=1000 and (x->>'due')::numeric=500 from jsonb_array_elements(y->'charges') x where x->>'id'=:'cb') and jsonb_array_length(y->'payments')=1 and y->'payments'->0->>'receipt' <> '' from public.hostel_fees(:'s1',:'yr') y));
select tt.no('a paid charge cannot be cancelled', format('select public.hostel_cancel_charge(%L,%L,%L)', :'s1',:'cb','Wrong'), 'stays');
select public.hostel_cancel_charge(:'s1',:'cl','Entered twice') \g /dev/null
select tt.ok('an unpaid one can', not exists (select 1 from jsonb_array_elements(public.hostel_fees(:'s1',:'yr')->'charges') x where x->>'fee_name'='Laundry'));
reset role;
select tt.ok('no payment is stored in a hostel table', not exists (select 1 from information_schema.columns where table_schema='public' and table_name like 'hostel%' and column_name in ('paid_amount','receipt_number')) and (select count(*) from public.school_fee_payments where school_id=:'s1')=1);

-- ---------- dashboard, profile, reports, audit ----------
set role authenticated; select tt.me('a1') \g /dev/null
select tt.ok('the dashboard adds it up', (select (x->'fees'->>'due')::numeric = 3000*2+500+15000 and jsonb_array_length(x->'collection')=6 and (x->'collection'->5->>'amount')::numeric=1000 and jsonb_array_length(x->'activity')>10 from public.hostel_overview(:'s1') x));
select tt.me('b2') \g /dev/null
select tt.ok('money is hidden without the fees page', (select x->'fees'='null' and x->'collection'='null' and not exists (select 1 from jsonb_array_elements(x->'activity') a where a->>'text' ~ 'Rs\.') from public.hostel_overview(:'s1') x));
select tt.ok('and in the student profile', (select x->'fees'='null' and jsonb_array_length(x->'stays')=2 from public.hostel_student(:'s1','B1') x));
select tt.no('a warden cannot open a student of another building', format('select public.hostel_student(%L,%L)', :'s1','G1'), 'not in one of your buildings');
select tt.no('nor a fee report', format('select public.hostel_report(%L,%L)', :'s1','pending_fees'), 'Hostel Fees');
select tt.no('nor a report on another building', format('select public.hostel_report(%L,%L,%L)', :'s1','allocation', jsonb_build_object('building_id',:'kb')), 'not assigned');
select tt.ok('a warden report holds only the own building', (select bool_and(r->>3='Nilgiri House') from jsonb_array_elements(public.hostel_report(:'s1','allocation')->'rows') r));
select tt.me('a1') \g /dev/null
select tt.ok('report '||k||' has rows of the right width', (select jsonb_array_length(x->'rows')>0 and not exists (select 1 from jsonb_array_elements(x->'rows') r where jsonb_array_length(r)<>jsonb_array_length(x->'head')) from public.hostel_report(:'s1',k,jsonb_build_object('from',tt.d(-30),'to',tt.d(10))) x))
 from unnest(array['occupancy','availability','allocation','attendance','leaves','visitors','fee_collection','pending_fees','mess_expenses','complaints','movement']) k;
select tt.ok('reports filter by room', (select jsonb_array_length(x->'rows') from public.hostel_report(:'s1','availability',jsonb_build_object('room_id',:'r1')) x)=1);
reset role;
select tt.ok('every important action is in the audit log', (select count(distinct action) from public.school_audit_logs where school_id=:'s1' and module='Hostel' and action = any(array['hostel.allocated','hostel.transferred','hostel.vacated','hostel.attendance_saved','hostel.leave_approved','hostel.leave_returned','hostel.visitor_approved','hostel.visitor_entry','hostel.visitor_exit','hostel.fees_raised','hostel.charge_cancelled','hostel.concession_given']))=12);
select tt.ok('no browser role can touch a hostel table', not exists (select 1 from pg_tables t cross join unnest(array['anon','authenticated']) r where t.tablename like 'hostel%' and has_table_privilege(r, format('%I.%I',t.schemaname,t.tablename), 'select,insert,update,delete')));
select 'All hostel checks passed';
