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

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','b1','b2','b3']) x;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'),
 ('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values
 (:'s1','B1','Student','Arun','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"A","father_name":"Ravi","father_phone":"98765 00001"}'),
 (:'s1','B2','Student','Balu','00000000-0000-0000-0000-0000000000a1','{"joining_standard":"Standard 8","section":"B"}'),
 (:'s1','W1','Staff','Wasim','00000000-0000-0000-0000-0000000000a1','{}'),
 (:'s2','C1','Student','Other','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 8","section":"A"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by,person_id) values
 (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Staff',array['Hostel Students','Hostel Visitors'],'active','00000000-0000-0000-0000-0000000000a1','W1'),
 (:'s1','00000000-0000-0000-0000-0000000000b2','b2@t.test','Staff',array['Hostel Visitors'],'active','00000000-0000-0000-0000-0000000000a1',null),
 (:'s1','00000000-0000-0000-0000-0000000000b3','b3@t.test','Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1',null);
create function tt.st(s text, p text, k text, d date default null) returns text language sql as $$ select x->>k from jsonb_array_elements(public.hostel_students_list(s, d)) x where x->>'id' = p $$;

-- ---------- students, in step with their records ----------
set role authenticated; select tt.me('b1') \g /dev/null
select tt.ok('a warden sees the students who can be added', jsonb_array_length(public.hostel_candidates(:'s1')) = 2);
select tt.ok('two students are added', public.hostel_add_students(:'s1', array['B1','B2','C1','W1'], '101') = 2);
select tt.no('a student is not added twice', format('select public.hostel_add_students(%L,%L)', :'s1', '{B1}'), 'not in the hostel yet');
select tt.no('a student of another school is not added', format('select public.hostel_add_students(%L,%L)', :'s1', '{C1}'), 'not in the hostel yet');
select tt.ok('name, class, room and parent are listed', tt.st(:'s1','B1','name')||tt.st(:'s1','B1','section')||tt.st(:'s1','B1','room')||(tt.st(:'s1','B1','parent')::jsonb->>'name') = 'ArunA101Ravi');
reset role; update public.school_people set full_name = 'Arun Kumar', details = details || '{"section":"C","father_name":"Ravi K"}' where school_id = :'s1' and person_id = 'B1';
set role authenticated;
select tt.ok('a change in the student record shows at once', tt.st(:'s1','B1','name')||tt.st(:'s1','B1','section')||(tt.st(:'s1','B1','parent')::jsonb->>'name') = 'Arun KumarCRavi K');
select public.hostel_set_room(:'s1','B1',' 204 ') \g /dev/null
select tt.ok('the room is changed', tt.st(:'s1','B1','room') = '204');

-- ---------- leave marks absent ----------
select tt.ok('a new student is present', tt.st(:'s1','B1','absent') = 'false');
select tt.no('leave cannot end before it begins', format('select public.hostel_mark_leave(%L,%L,%L,%L)', :'s1','B1',tt.d(1),tt.d(0)), 'last day');
select public.hostel_mark_leave(:'s1','B1',tt.d(0),tt.d(2),'Home') \g /dev/null
select tt.ok('leave marks the student absent today', tt.st(:'s1','B1','absent') = 'true' and tt.st(:'s1','B2','absent') = 'false');
select tt.no('a second leave on the same days is refused', format('select public.hostel_mark_leave(%L,%L,%L,%L)', :'s1','B1',tt.d(1),tt.d(1)), 'already has leave');
reset role; update public.hostel_students set joined_on = tt.d(-10) where school_id = :'s1'; update public.hostel_leaves set from_date = tt.d(-4), to_date = tt.d(-2) where student_person_id = 'B1'; set role authenticated;
select tt.ok('a student who is late stays absent', tt.st(:'s1','B1','absent') = 'true');
select tt.ok('a past day shows who was absent', tt.st(:'s1','B1','absent',tt.d(-3)) = 'true' and tt.st(:'s1','B1','absent',tt.d(-5)) = 'false');
select public.hostel_mark_back(:'s1','B1') \g /dev/null
select tt.ok('marked back, the student is present today and was absent yesterday', tt.st(:'s1','B1','absent') = 'false' and tt.st(:'s1','B1','absent',tt.d(-1)) = 'true');
select tt.no('only a student on leave can be marked back', format('select public.hostel_mark_back(%L,%L)', :'s1','B1'), 'not on leave');
select public.hostel_mark_leave(:'s1','B2',tt.d(3),tt.d(4)) \g /dev/null
select tt.ok('leave in the future keeps the student present until then', tt.st(:'s1','B2','absent') = 'false' and tt.st(:'s1','B2','leave') is not null);
select public.hostel_mark_back(:'s1','B2') \g /dev/null
select public.hostel_mark_leave(:'s1','B2',tt.d(2),tt.d(5)) \g /dev/null
select tt.ok('cancelled leave does not block new leave', tt.st(:'s1','B2','leave') is not null);

-- ---------- visitors ----------
select tt.me('b2') \g /dev/null
select tt.no('a phone number is checked', format('select public.hostel_visitor_entry(%L,%L,%L,%L)', :'s1','B1','Ravi','123'), 'valid 10-digit');
select public.hostel_visitor_entry(:'s1','B1','Ravi K','98765 00001','Father','Brings books') as v \gset
select tt.ok('the visitor is inside', (select x->>'exit_at' is null and x->'student'->>'name' = 'Arun Kumar' from jsonb_array_elements(public.hostel_visitors_list(:'s1',tt.d(0),tt.d(0))) x));
select public.hostel_visitor_exit(:'s1',:'v') \g /dev/null
select tt.ok('the exit time is saved', (select x->>'exit_at' is not null from jsonb_array_elements(public.hostel_visitors_list(:'s1',tt.d(0),tt.d(0))) x));
select tt.no('a visitor leaves once', format('select public.hostel_visitor_exit(%L,%L)', :'s1',:'v'), 'already left');
select tt.ok('another day does not list the visit', public.hostel_visitors_list(:'s1',tt.d(-2),tt.d(-1)) = '[]');

-- ---------- who may do what ----------
select tt.no('the visitors page does not allow leave', format('select public.hostel_mark_leave(%L,%L,%L,%L)', :'s1','B1',tt.d(0),tt.d(0)), 'cannot open');
select tt.me('b3') \g /dev/null
select tt.no('a login without the pages sees no students', format('select public.hostel_students_list(%L)', :'s1'), 'cannot open');
select tt.me('a2') \g /dev/null
select tt.no('another school sees no students', format('select public.hostel_students_list(%L)', :'s1'), 'cannot open');
select tt.no('another school sees no visitors', format('select public.hostel_visitors_list(%L,%L,%L)', :'s1',tt.d(0),tt.d(0)), 'cannot open');
select tt.no('another school cannot close a visit', format('select public.hostel_visitor_exit(%L,%L)', :'s2',:'v'), 'already left');
select tt.no('the tables are closed to the browser', 'select * from public.hostel_visitors', 'permission denied');
select tt.no('the inner functions are closed too', format('select private.hostel_log(%L,%L,%L)', :'s1','x','B1'), 'permission denied');

select tt.me('b3') \g /dev/null
select tt.ok('nor their photos', not private.hostel_photo_seen(:'s1','B1'));
select tt.me('b2') \g /dev/null
select tt.ok('hostel staff see photos of hostel students only', private.hostel_photo_seen(:'s1','B1') and not private.hostel_photo_seen(:'s2','C1'));

set role anon; select tt.me('') \g /dev/null
select tt.no('nobody gets in without signing in', format('select public.hostel_students_list(%L)', :'s1'), 'permission denied');

-- ---------- removing, records, subscription ----------
reset role; set role authenticated; select tt.me('a1') \g /dev/null
select public.hostel_remove_student(:'s1','B1') \g /dev/null
select tt.ok('the Admin removes a student, and past days still show them', tt.st(:'s1','B1','name') is null and tt.st(:'s1','B1','name',tt.d(-1)) is not null);
select tt.ok('the student can be added again', public.hostel_add_students(:'s1', array['B1']) = 1);
reset role;
select tt.ok('changes are in the audit log', (select count(distinct action) = 7 from public.school_audit_logs where school_id = :'s1' and action like 'hostel.%'));
select tt.no('a login cannot be linked to a person of another kind', format('update public.school_user_roles set person_id=%L where email=%L', 'B1', 'b2@t.test'), 'profile of the same kind');
update public.school_tenants set plan_status = 'expired', trial_ends_at = now() - interval '60 days' where school_id = :'s1';
set role authenticated;
select tt.no('an ended subscription stops changes', format('select public.hostel_set_room(%L,%L,%L)', :'s1','B1','1'), 'plan|subscription|trial|ended|expired');
reset role; select 'ALL HOSTEL TESTS PASSED';
