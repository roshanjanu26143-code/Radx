-- Run through run.sh on a local database only. Each line says what was checked; any failure stops the run.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
create schema tt; grant usage, create on schema tt to public;
create function tt.ok(l text, b boolean) returns text language plpgsql as $$ begin if b is not true then raise exception 'FAILED: %', l; end if; return 'ok - '||l; end $$;
create function tt.no(l text, q text, pat text) returns text language plpgsql as $$ begin begin execute q; exception when others then
 if sqlerrm !~* pat then raise exception 'FAILED: % (other error: %)', l, sqlerrm; end if; return 'ok - '||l; end; raise exception 'FAILED: % (it was allowed)', l; end $$;
/** Signed in as this user; the password was entered p_min minutes ago. */
create function tt.me(p text, p_min integer default 1) returns void language sql as $$ select set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', ('00000000-0000-0000-0000-0000000000'||p), 'role','authenticated','aal','aal1','amr',json_build_array(json_build_object('method','password','timestamp',extract(epoch from now())::bigint - p_min*60)))::text end, false) $$;
create function tt.d(n integer) returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date + n $$;

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','b1']) x;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'), ('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days');
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
create function tt.s1() returns text language sql security definer as $$ select school_id from public.school_tenants where admin_email='a1@t.test' $$;
insert into public.school_workspace_state(school_id, standards) select x, (select jsonb_agg(case when g > 12 then jsonb_build_object('name','Standard '||(g-2),'sections','[]'::jsonb,'groups','["BIO-MAT","COMMERCE"]'::jsonb,'groupSections','{"BIO-MAT":[],"COMMERCE":[]}'::jsonb) when g = 14 then null else jsonb_build_object('name', case g when 1 then 'LKG' when 2 then 'UKG' else 'Standard '||(g-2) end,'sections','["A","B"]'::jsonb) end order by g) from generate_series(1,14) g) from unnest(array[:'s1', :'s2']) x
 on conflict (school_id) do update set standards = excluded.standards;
update public.school_workspace_state set standards = jsonb_set(jsonb_set(standards, '{13,groupSections,BIO-MAT}', '["BIO-MAT-A"]'), '{13,sections}', '["BIO-MAT-A"]') where school_id = :'s1';
-- the running year ends in 20 days; its name is taken from its start
select to_char(tt.d(-280),'YYYY')||'-'||right((to_char(tt.d(-280),'YYYY')::int+1)::text,2) y1, (to_char(tt.d(-280),'YYYY')::int+1)||'-'||right((to_char(tt.d(-280),'YYYY')::int+2)::text,2) y2 \gset
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details)
select :'s1', 'P'||lpad(g::text,3,'0'), 'Student', 'Student '||lpad(g::text,3,'0'), '00000000-0000-0000-0000-0000000000a1', jsonb_build_object('admission_number','ADM'||g,'joining_standard', case when g <= 2 then 'LKG' when g <= 4 then 'Standard 5' when g <= 6 then 'Standard 9' when g <= 14 then 'Standard 10' when g <= 15 then 'Standard 11' else 'Standard 12' end,
 'section', case when g = 15 then 'BIO-MAT-A' when g = 16 then 'BIO-MAT-A' when g%2=0 then 'A' else 'B' end, 'academic_group', case when g >= 15 then 'BIO-MAT' else '' end,'academic_year',:'y1','roll_number','OLD'||g,'father_name','Father '||g,'father_phone','98765'||lpad(g::text,5,'0'),'dob','2015-01-01') from generate_series(1,16) g;
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'s1','T1','Teacher','Teacher One','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000001"}'), (:'s1','T2','Teacher','Teacher Two','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000002"}'),
 (:'s2','C1','Student','Other School','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 9","section":"A"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Principal',array['Dashboard','Students Data','Fees','Finance','Attendance Reports'],'active','00000000-0000-0000-0000-0000000000a1');
insert into public.school_teacher_class_assignments(school_id, teacher_person_id, standard_name, section_name, subject_name, created_by) values (:'s1','T1','Standard 9','A',null,'00000000-0000-0000-0000-0000000000a1'), (:'s1','T2','Standard 9','A','Maths','00000000-0000-0000-0000-0000000000a1');
insert into public.school_academic_subjects(school_id, academic_year, standard_name, subject_name, created_by) select :'s1', :'y1', 'Standard 9', x, '00000000-0000-0000-0000-0000000000a1' from unnest(array['Maths','Science']) x;
insert into public.school_attendance_sessions(id, school_id, attendance_date, session_code, standard_name, section_name, teacher_person_id, submitted_by) select ('10000000-0000-0000-0000-00000000000'||g)::uuid, :'s1', tt.d(-g), 'MORNING', 'Standard 9', 'A', 'T1', '00000000-0000-0000-0000-0000000000a1' from generate_series(1,3) g;
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) select :'s1', id, 'P006', case when attendance_date = tt.d(-1) then 'ABSENT' else 'PRESENT' end from public.school_attendance_sessions where school_id = :'s1';
insert into public.school_exams(id, school_id, academic_year, exam_name, exam_type, start_date, end_date, status) values ('20000000-0000-0000-0000-000000000001', :'s1', :'y1', 'Annual', 'Annual', tt.d(-9), tt.d(-8), 'published');
insert into public.school_exam_schedules(id, school_id, academic_year, exam_name, standard_name, section_name, subject_name, exam_date, max_marks, pass_marks, is_published, exam_id, marks_submitted_at)
select ('30000000-0000-0000-0000-00000000000'||row_number() over ())::uuid, :'s1', :'y1', 'Annual', 'Standard 10', s, x, tt.d(-9), 100, 35, true, '20000000-0000-0000-0000-000000000001', now() from unnest(array['A','B']) s, unnest(array['Maths','Science']) x;
insert into public.school_exam_marks(school_id, exam_schedule_id, student_person_id, marks_obtained) select :'s1', q.id, p.person_id, case when p.person_id in ('P007','P008') then 40 else 80 end from public.school_exam_schedules q join public.school_people p on p.school_id = q.school_id and p.details->>'joining_standard' = 'Standard 10' and p.details->>'section' = q.section_name where p.person_id <> 'P014';
insert into public.school_fee_structures(id, school_id, academic_year, standard_name, fee_name, amount, due_date) values ('40000000-0000-0000-0000-000000000001', :'s1', :'y1', 'Standard 9', 'Tuition', 1000, tt.d(-30)), ('40000000-0000-0000-0000-000000000002', :'s1', :'y2', 'Standard 10', 'Tuition', 2000, null), ('40000000-0000-0000-0000-000000000003', :'s1', :'y1', 'Standard 10', 'Tuition', 1500, null);

-- ---------- who may use it ----------
set role authenticated; select tt.me('b1') \g /dev/null
select tt.no('a principal cannot open the module', format('select public.academic_year_overview(%L)', :'s1'), 'only the school admin');
select tt.no('nor download records', format('select public.academic_year_export_start(%L,%L,array[%L],%L)', :'s1', :'y1', 'students','csv'), 'only the school admin');
select tt.no('tables cannot be read directly', 'select * from public.academic_year_students', 'permission denied');
select tt.no('nor the backups', 'select * from public.academic_year_backups', 'permission denied');
select tt.no('nor the inner functions', format('select private.ay_restore_backup(%L, null)', :'s1'), 'permission denied');
select tt.no('nor the service functions', 'select public.academic_archive_copied(null, null, null)', 'permission denied');
select tt.me('a2') \g /dev/null
select tt.no('the Admin of another school is refused', format('select public.academic_year_overview(%L)', :'s1'), 'only the school admin');
select tt.no('another school cannot read which year is active', format('select public.academic_year_current(%L)', :'s1'), 'do not belong');

-- ---------- years ----------
select tt.me('a1') \g /dev/null
select tt.ok('a school without a set up year keeps working as before', public.academic_year_current(:'s1')->>'name' is null and public.academic_year_overview(:'s1')->>'year' is null);
select tt.no('the name must be a school year', format('select public.academic_year_save(%L,%L,%L,%L)', :'s1','2026-28',tt.d(-280),tt.d(20)), 'like 2026-27');
select tt.no('the end is after the start', format('select public.academic_year_save(%L,%L,%L,%L)', :'s1',:'y1',tt.d(20),tt.d(-280)), 'after the start');
select tt.ok('the first year is active', public.academic_year_save(:'s1',:'y1',tt.d(-280),tt.d(20),45)->>'status' = 'active');
select tt.no('years cannot overlap', format('select public.academic_year_save(%L,%L,%L,%L)', :'s1',:'y2',tt.d(10),tt.d(340)), 'overlap|must start after');
select tt.ok('the next year waits', public.academic_year_save(:'s1',:'y2',tt.d(60),tt.d(360),45)->>'status' = 'upcoming');
select tt.no('only one year waits', format('select public.academic_year_save(%L,%L,%L,%L)', :'s1','2040-41','2040-06-01'::date,'2041-03-31'::date), 'already created');
select tt.ok('the closing period is announced to the Admin', (public.academic_year_current(:'s1')->>'closing_due')::boolean);
select tt.me('b1') \g /dev/null
select tt.ok('and to nobody else, who still sees the year', not (public.academic_year_current(:'s1')->>'closing_due')::boolean and public.academic_year_current(:'s1')->>'name' = :'y1');
select tt.me('a1') \g /dev/null
select tt.ok('no year closes by itself', public.academic_year_overview(:'s1')#>>'{year,status}' = 'active');
select tt.ok('the school order gives the next standard', (select x->>'next' from jsonb_array_elements(public.academic_year_list(:'s1')->'standards') x where x->>'name' = 'UKG') = 'Standard 1');
select tt.no('a circle in the order is refused', format('select public.academic_year_save_rules(%L,%L,%L)', :'s1','same','{"Standard 5":"Standard 4"}'), 'circle');

-- ---------- closing ----------
select tt.no('nobody can be promoted before the closing', format('select public.academic_year_decide(%L,%L,%L)', :'s1','{"all":true}','promote'), 'start the closing');
select tt.me('a1', 45) \g /dev/null
select tt.no('an old sign-in is not enough to start the closing', format('select public.academic_year_start_closing(%L,%L)', :'s1',:'y1'), 'password again');
select tt.me('a1') \g /dev/null
select tt.no('the year must be typed', format('select public.academic_year_start_closing(%L,%L)', :'s1','yes'), 'to confirm');
select public.academic_year_start_closing(:'s1',:'y1') \g /dev/null
create temp table chk as select x->>'item' item, (x->>'count')::int n, x->'issues' issues from jsonb_array_elements(public.academic_year_checklist(:'s1')) x;
select tt.ok('the checklist has the twelve required items', count(*) = 12) from chk;
select tt.ok('a missing mark is found', (select n from chk where item = 'marks') = 2);
select tt.ok('fee balances are counted with their sum', (select issues->0->>'text' from chk where item = 'balances') like '%Rs.14,000.00%');
select tt.ok('classes without attendance are found', (select n from chk where item = 'attendance') > 0);
select tt.ok('a subject without a teacher is found', (select issues::text from chk where item = 'subjects') like '%Science%');
select tt.no('incomplete records cannot be confirmed', format('select public.academic_year_confirm_records(%L)', :'s1'), 'incomplete.*Marks');
select tt.no('accepting needs a reason', format('select public.academic_year_accept(%L,%L,%L)', :'s1','marks','ok'), 'write why');
select public.academic_year_accept(:'s1', item, 'Checked with the office') from chk where n > 0 \g /dev/null
select public.academic_year_confirm_records(:'s1') \g /dev/null
select tt.ok('accepted items are confirmed', public.academic_year_overview(:'s1')#>>'{year,records_confirmed_at}' is not null);

-- ---------- promotion ----------
create function tt.pr(p text, k text) returns text language sql as $$ select x->>k from jsonb_array_elements(public.academic_year_promotions(tt.s1(), '{}', 1000)->'rows') x where x->>'person_id' = p $$;
select tt.ok('LKG goes to UKG in the same section', tt.pr('P001','to')||tt.pr('P001','to_section') = 'UKGB');
select tt.ok('Standard 10 is kept out of the normal promotion', tt.pr('P007','status') = 'group_pending' and tt.pr('P007','to_section') = '');
select tt.ok('Standard 11 goes to 12 in its own group', tt.pr('P015','to')||tt.pr('P015','to_group')||tt.pr('P015','to_section') = 'Standard 12BIO-MATBIO-MAT-A');
select tt.ok('Standard 12 completes school', tt.pr('P016','track') = 'final');
select tt.ok('one standard is promoted', public.academic_year_decide(:'s1','{"standards":["LKG"]}','promote')->>'done' = '2');
select tt.no('retaining needs a reason', format('select public.academic_year_decide(%L,%L,%L)', :'s1',jsonb_build_object('ids',jsonb_build_array(tt.pr('P003','id'))),'retain'), 'reason');
select public.academic_year_decide(:'s1',jsonb_build_object('ids',jsonb_build_array(tt.pr('P003','id'))),'retain','{"reason":"Long illness"}') \g /dev/null
select public.academic_year_decide(:'s1',jsonb_build_object('ids',jsonb_build_array(tt.pr('P005','id'))),'transfer','{"reason":"Family moves"}') \g /dev/null
select tt.no('a section that does not exist is refused', format('select public.academic_year_decide(%L,%L,%L,%L)', :'s1',jsonb_build_object('ids',jsonb_build_array(tt.pr('P004','id'))),'section','{"section":"Z"}'), 'does not exist');
select public.academic_year_decide(:'s1',jsonb_build_object('ids',jsonb_build_array(tt.pr('P004','id'))),'section','{"section":"B"}') \g /dev/null
create temp table res as select public.academic_year_decide(:'s1','{"all":true}','promote') r;
select tt.ok('the whole school: only undecided students, never the group students', (r->>'done')::int = 4 and (r->>'groups')::int = 8) from res;
select tt.ok('single decisions stay', tt.pr('P003','status')||tt.pr('P005','status')||tt.pr('P004','to_section') = 'retainedtransferredB');
select tt.ok('no group was given', not exists (select 1 from jsonb_array_elements(public.academic_year_promotions(:'s1','{"standard":"Standard 10"}')->'rows') x where x->>'status' <> 'group_pending' or x->>'to_group' <> ''));
select tt.ok('filters work', public.academic_year_promotions(:'s1','{"search":"adm3","status":"retained"}')->>'total' = '1');
select tt.ok('student records are not touched yet', (select details->>'joining_standard' from public.school_people where person_id = 'P001') = 'LKG');

-- ---------- groups ----------
select tt.ok('the school says which standards choose groups', (public.academic_year_hs(:'s1')->>'from')||(public.academic_year_hs(:'s1')->>'to') = 'Standard 10Standard 11');
select public.academic_year_save_rules(:'s1','same',null,'20000000-0000-0000-0000-000000000001') \g /dev/null
create temp table g as select (public.academic_year_group_save(:'s1','{"name":"Bio-Mat","code":"bm","subjects":["Biology","Maths"],"capacity":2,"sections":["A","B"],"min_overall":50}'::jsonb)->>'id')::uuid bio, (public.academic_year_group_save(:'s1','{"name":"Computer Science","code":"CS","subjects":["Computer Science","Maths"],"capacity":5,"sections":["A"],"min_subjects":[{"subject":"Maths","min":60}]}'::jsonb)->>'id')::uuid cs;
select bio, cs from g \gset
select tt.ok('a new group reaches the Standards page with its section', (select standards->12->'groupSections'->>'COMPUTER SCIENCE' from public.school_workspace_state where school_id = :'s1') = '["COMPUTER SCIENCE-A"]' and (select standards->13->'groups' ? 'COMPUTER SCIENCE' from public.school_workspace_state where school_id = :'s1'));
select tt.no('two groups cannot share a code', format('select public.academic_year_group_save(%L,%L)', :'s1','{"name":"Other","code":"cs","subjects":["x"],"capacity":1,"sections":["A"]}'), 'already has');
create function tt.hs(p text, k text) returns jsonb language sql as $$ select x->k from jsonb_array_elements(public.academic_year_hs_list(tt.s1(), '{}', 1000)->'rows') x where x->>'person_id' = p $$;
create function tt.act(p text, a text, d jsonb default '{}') returns jsonb language sql as $$ select public.academic_year_hs_decide(tt.s1(), (tt.hs(p,'id')#>>'{}')::uuid, a, d) $$;
select tt.no('nothing can be approved without a selection', $$ select tt.act('P009','approve') $$, 'no selection');
select public.academic_year_hs_select(:'s1',(tt.hs(p,'id')#>>'{}')::uuid,:'bio') from unnest(array['P007','P009','P010','P011','P014']) p \g /dev/null
select tt.ok('marks decide the eligibility', tt.hs('P009','eligible')->>'status' = 'eligible' and tt.hs('P007','eligible')->>'status' = 'not_eligible' and tt.hs('P014','eligible')->>'status' = 'unknown');
select tt.no('approval needs a section when there are two', $$ select tt.act('P009','approve') $$, 'choose a section');
select tt.no('not eligible needs a reason', $$ select tt.act('P007','approve','{"section":"BIO-MAT-A"}') $$, 'requirements');
select tt.act('P009','approve','{"section":"BIO-MAT-A"}') \g /dev/null
select tt.act('P010','approve','{"section":"BIO-MAT-B"}') \g /dev/null
select tt.no('a full group takes nobody else', $$ select tt.act('P011','approve','{"section":"BIO-MAT-A"}') $$, 'seats.*taken');
select tt.no('seats cannot go below the approved students', format('select public.academic_year_group_save(%L,%L)', :'s1', jsonb_build_object('id',:'bio','name','BIO-MAT','code','BM','subjects','["Biology"]'::jsonb,'capacity',1,'sections','["A","B"]'::jsonb)), 'cannot be fewer');
select tt.act('P011','waitlist') \g /dev/null
select tt.act('P014','waitlist') \g /dev/null
select tt.ok('the waiting list keeps its order', tt.hs('P011','waiting')::text||tt.hs('P014','waiting')::text = '12');
select tt.no('the approved group must be kept while seats are full', format('select public.academic_year_hs_select(%L,%L,%L)', :'s1', tt.hs('P009','id')#>>'{}', :'cs'), 'approved already');
select tt.act('P010','undo','{"note":"Wrong student"}') \g /dev/null
select tt.act('P011','approve','{"section":"BIO-MAT-B"}') \g /dev/null
select tt.ok('a freed seat goes to the waiting student', tt.hs('P011','status')::text = '"group_approved"');
select tt.act('P010','return','{"note":"Please choose another group"}') \g /dev/null
select tt.ok('another selection can be asked for', tt.hs('P010','status')::text = '"group_pending"' and tt.hs('P010','message')::text like '%another group%');
select tt.act('P007','reject','{"note":"Marks are too low"}') \g /dev/null

-- ---------- families ----------
select tt.no('reminders wait until families can choose', format('select public.academic_year_hs_remind(%L,null)', :'s1'), 'open the selection');
select public.academic_year_hs_open(:'s1', true, tt.d(5)) \g /dev/null
reset role;
insert into public.transport_parents(id, school_id, phone, status) select '50000000-0000-0000-0000-000000000001', school_id, '+919876500012', 'active' from public.school_tenants where admin_email = 'a1@t.test';
insert into public.transport_parent_sessions(parent_id, token_hash, expires_at) values ('50000000-0000-0000-0000-000000000001', 'hash', now() + interval '1 day');
select tt.ok('a family sees groups, seats and that the marks are not shared yet', v->>'open' = 'true' and jsonb_array_length(v->'groups') = 2 and v->'groups'->0->>'free' = '0' and v->'groups'->0#>>'{eligible,status}' = 'unknown' and not v->'groups'->0 ? 'teachers') from (select public.transport_api_portal_groups('hash','P012') v) q;
select tt.no('not another child', $$ select public.transport_api_portal_groups('hash','P013') $$, 'not linked');
select tt.ok('and nothing for a child who does not choose', (select public.transport_api_portal_groups('hash','P012')->>'to') = 'Standard 11');
select tt.ok('a family submits', public.transport_api_portal_group_select('hash','P012',:'bio')->>'result' = 'selected');
select tt.ok('and may change it while nobody has looked', public.transport_api_portal_group_select('hash','P012',:'cs')->>'result' = 'selected');
set role authenticated;
select tt.ok('Submitted is shown to the Admin', tt.hs('P012','status')::text = '"group_submitted"');
select tt.act('P012','review') \g /dev/null
reset role;
select tt.ok('later a change is only a request', public.transport_api_portal_group_select('hash','P012',:'bio','Prefers biology')->>'result' = 'change_requested');
set role authenticated;
select tt.ok('the Admin sees the request and the selection stays', tt.hs('P012','change')->>'group' = 'BIO-MAT' and tt.hs('P012','group')::text = '"COMPUTER SCIENCE"');
select tt.act('P012','decline_change','{"note":"No seats"}') \g /dev/null
select tt.act('P012','approve') \g /dev/null
reset role;
select tt.ok('the family sees the approved section', public.transport_api_portal_groups('hash','P012')->>'section' = 'COMPUTER SCIENCE-A' and public.transport_api_portal_groups('hash','P012')->>'open' = 'false');
select tt.no('and cannot change it any more', format('select public.transport_api_portal_group_select(%L,%L,%L)', 'hash','P012',:'bio'), 'approved already');
set role authenticated;
select tt.ok('a reminder goes to those who have not chosen', (public.academic_year_hs_remind(:'s1',null,array['in_app'])->>'sent')::int = 4);
select tt.no('but not twice a day', format('select public.academic_year_hs_remind(%L,null)', :'s1'), 'reminded in the last day');
reset role;
select tt.ok('it reaches the inbox of the family', exists (select 1 from public.school_parent_inbox where recipient_phone like '%9876500013'));

-- ---------- setup of the next year ----------
set role authenticated;
select tt.no('the year cannot start with open points', format('select public.academic_year_activate(%L,%L)', :'s1',:'y2'), 'no verified backup.*not reviewed');
select tt.ok('nothing is planned by itself', public.academic_year_setup(:'s1')->'plan' = '[]');
select public.academic_year_plan_save(:'s1','Standard 9','B','[{"teacher":"T1"},{"subject":"Maths","teacher":"T2"}]') \g /dev/null
select tt.no('a subject has one teacher', format('select public.academic_year_plan_save(%L,%L,%L,%L)', :'s1','Standard 9','A','[{"subject":"Maths","teacher":"T1"},{"subject":"maths","teacher":"T2"}]'), 'one teacher');
select tt.ok('subjects are copied only when asked', public.academic_year_copy_subjects(:'s1',array['Standard 9']) = 2 and public.academic_year_copy_subjects(:'s1',array['Standard 9']) = 0);
select public.academic_year_setup_review(:'s1',x,true) from unnest(array['sections','teachers','subjects','timetable','exams','attendance']) x \g /dev/null

-- ---------- backup ----------
select tt.me('a1',45) \g /dev/null
select tt.no('a backup needs the password again', format('select public.academic_year_backup_start(%L,%L)', :'s1',:'y1'), 'password again');
select tt.me('a1') \g /dev/null
select (public.academic_year_backup_start(:'s1',:'y1',false)->>'id') bid \gset
create function tt.read(p_id uuid) returns jsonb language plpgsql as $$ declare d text; a text; r jsonb; o jsonb := '[]'; begin
 for d in select x->>'name' from jsonb_array_elements(public.academic_year_backups(tt.s1())->'categories') c, jsonb_array_elements(c->'sets') x loop a := '';
  loop r := public.academic_year_export_page(tt.s1(), p_id, d, a); o := o || jsonb_build_object('dataset', d, 'after', a, 'sha256', r->>'sha256', 'rows', (r->>'rows')::int, 'text', r->>'text'); exit when r->>'next' is null; a := r->>'next'; end loop; end loop; return o; end $$;
select tt.no('an incomplete package is not accepted', format('select public.academic_year_backup_begin_upload(%L,%L,%L,100,1)', :'s1',:'bid','{}'), 'not read completely');
create temp table pg as select tt.read(:'bid') p;
select tt.ok('no page holds a record of another school', p::text not like '%Other School%') from pg;
select public.academic_year_backup_begin_upload(:'s1',:'bid','{"files":3}',100,1) \g /dev/null
reset role; select public.academic_archive_part_stored(:'bid',1,100,'aaa') \g /dev/null
set role authenticated;
create function tt.found(p jsonb, h text) returns jsonb language sql as $$ select jsonb_build_object('school_id', tt.s1(), 'year', (public.academic_year_current(tt.s1())->>'name'), 'pages', p, 'files', '{"expected":3,"found":3,"missing":0,"damaged":0}'::jsonb, 'parts', jsonb_build_array(jsonb_build_object('n',1,'size',100,'sha256',h))) $$;
create temp table bad as select jsonb_set(p, '{4,sha256}', '"00"') p from pg;
select tt.ok('a changed page makes the backup fail', public.academic_year_backup_verify(:'s1',:'bid', tt.found((select p from bad),'aaa'))->>'status' = 'failed');
select tt.ok('a failed backup does not count', public.academic_year_overview(:'s1')#>>'{backup,state}' = 'none');
select (public.academic_year_backup_start(:'s1',:'y1',false)->>'id') bid \gset
update pg set p = tt.read(:'bid');
select public.academic_year_backup_begin_upload(:'s1',:'bid','{"files":3}',100,1) \g /dev/null
reset role; select public.academic_archive_part_stored(:'bid',1,100,'bbb') \g /dev/null
set role authenticated;
select tt.no('an unchecked backup cannot be downloaded', format('select public.academic_year_backup_open(%L,%L,%L)', :'s1',:'bid','download'), 'only a verified');
select tt.ok('all checks pass and the backup is verified', public.academic_year_backup_verify(:'s1',:'bid', tt.found((select p from pg),'bbb'))->>'status' = 'verified');
select tt.ok('it still waits for the password to be stored', public.academic_year_overview(:'s1')#>>'{backup,state}' = 'key');
select public.academic_year_backup_key_saved(:'s1',:'bid') \g /dev/null
reset role;
select tt.ok('the second copy counts when every part is there', public.academic_archive_copied(:'bid',1,'R2')->>'ok' = 'true');
set role authenticated;
select tt.ok('then it is ready', public.academic_year_overview(:'s1')#>>'{backup,state}' = 'ready' and public.academic_year_overview(:'s1')->'blockers' = '[]');
select tt.me('a2') \g /dev/null
select tt.no('another school cannot open it', format('select public.academic_year_backup_open(%L,%L,%L)', :'s2',:'bid','download'), 'does not exist');
select tt.no('nor restore it', format('select public.academic_year_restore_page(%L,%L,%L,%L,%L)', :'s2',:'bid','students','','[]'), 'another school');
select tt.me('a1') \g /dev/null

-- ---------- a record deleted by mistake ----------
create temp table st as select x->>'text' t from pg, jsonb_array_elements(p) x where x->>'dataset' = 'students';
create temp table mk as select x->>'text' t from pg, jsonb_array_elements(p) x where x->>'dataset' = 'marks';
reset role; delete from public.school_exam_marks where student_person_id = 'P013';
update public.school_exam_marks set marks_obtained = 81 where student_person_id = 'P009';
set role authenticated;
select tt.no('a changed file is refused', format('select public.academic_year_restore_page(%L,%L,%L,%L,%L,false)', :'s1',:'bid','marks','',(select replace(t,'80','99') from mk)), 'changed or is damaged');
select tt.ok('the check tells what would be added and saves nothing', public.academic_year_restore_page(:'s1',:'bid','marks','',(select t from mk),true)->>'added' = '2' and (select count(*) from public.school_exam_marks where student_person_id = 'P013') = 0);
select tt.ok('restoring adds only what is missing', public.academic_year_restore_page(:'s1',:'bid','marks','',(select t from mk),false)->>'added' = '2' and (select marks_obtained from public.school_exam_marks where student_person_id = 'P009' limit 1) = 81);
select tt.ok('the backup is now older than the records', public.academic_year_overview(:'s1')#>>'{backup,state}' = 'stale');

-- ---------- activation ----------
select tt.no('an older backup must be accepted on purpose', format('select public.academic_year_activate(%L,%L)', :'s1',:'y2'), 'records changed');
select tt.no('the new year must be typed', format('select public.academic_year_activate(%L,%L,true)', :'s1',:'y1'), 'to confirm');
create temp table before as select person_id, id from public.school_people where school_id = :'s1';
select tt.ok('the next year starts', public.academic_year_activate(:'s1',:'y2',true)->>'active' = :'y2');
create function tt.p(p text, k text) returns text language sql as $$ select coalesce(details->>k,'') from public.school_people where person_id = p $$;
select tt.ok('the same students, no copy and none missing', not exists (select 1 from (select person_id, id from before) a full join (select person_id, id from public.school_people where school_id = :'s1') b using (person_id, id) where a.id is null or b.id is null));
select tt.ok('promoted with the same admission number and a new roll number', tt.p('P001','joining_standard')||tt.p('P001','section')||tt.p('P001','admission_number') = 'UKGBADM1' and tt.p('P006','roll_number') = substr(:'y2',3,2)||'1001');
select tt.ok('the standard of admission is kept', tt.p('P006','admission_standard') = 'Standard 9');
select tt.ok('retained stays in the standard, in the new year', tt.p('P003','joining_standard')||tt.p('P003','academic_year') = 'Standard 5'||:'y2');
select tt.ok('a transferred student has left', tt.p('P005','status')||tt.p('P005','joining_standard')||tt.p('P005','last_standard') = 'TransferredStandard 9');
select tt.ok('Standard 12 has completed', tt.p('P016','status') = 'Graduated');
select tt.ok('approved students have group and section', tt.p('P009','joining_standard')||tt.p('P009','academic_group')||tt.p('P009','section') = 'Standard 11BIO-MATBIO-MAT-A');
select tt.ok('students without an approval stay unassigned', tt.p('P013','joining_standard')||tt.p('P013','academic_group') = '' and tt.p('P013','group_status') like 'Waiting%' and tt.p('P014','joining_standard') = '');
select tt.ok('old teacher allotments ended and only the plan started', (select string_agg(standard_name||section_name||coalesce(subject_name,'-'), ',' order by subject_name nulls first) from public.school_teacher_class_assignments where school_id = :'s1' and is_active) = 'Standard 9B-,Standard 9BMaths');
select tt.ok('subjects of approved groups are there', (select count(*) from public.school_academic_subjects where school_id = :'s1' and academic_year = :'y2' and standard_name = 'Standard 11' and group_name = 'BIO-MAT') = 2);
select tt.ok('the app now works in the new year', public.academic_year_current(:'s1')->>'name' = :'y2');

-- ---------- history ----------
select tt.ok('the old year still shows the old class', (select x->>'standard'||(x->>'roll') from jsonb_array_elements(public.academic_year_history(:'s1',:'y1')->'rows') x where x->>'person_id' = 'P006') = 'Standard 9OLD6');
select tt.ok('one identity with a record for each year', (select string_agg(y->>'standard', '>' order by y->>'year') from jsonb_array_elements(public.academic_year_history_student(:'s1','P006')->'years') y) = 'Standard 9>Standard 10');
select tt.ok('attendance and marks stay with their year', public.academic_year_history_student(:'s1','P006')#>>'{years,1,attendance,0,sessions}' is not null and jsonb_array_length(public.academic_year_history_student(:'s1','P009')#>'{years,1,exams}') = 1);
reset role;
select tt.no('old marks are read-only', format('update public.school_exam_marks set marks_obtained = 1 where student_person_id = %L', 'P009'), 'archived');
select tt.no('old attendance is read-only', 'delete from public.school_attendance_marks', 'archived');
select tt.no('nothing is added to the old year', format('insert into public.school_exams(school_id, academic_year, exam_name, start_date, end_date) values (%L,%L,%L,%L,%L)', :'s1',:'y1','Late',tt.d(-3),tt.d(-3)), 'archived');
select tt.no('the old class record is read-only', 'update public.academic_year_students set standard = $$X$$', 'archived');
select tt.no('an archived year cannot be reopened', format('update public.academic_years set status = %L where name = %L and school_id = %L', 'active', :'y1', :'s1'), 'read-only');
select tt.no('a student of an archived year cannot be deleted', format('delete from public.school_people where person_id = %L', 'P001'), 'archived');
select tt.ok('dues of the old year follow the old class', private.ay_fee_applies(:'s1','P006',:'y1',(select details from public.school_people where person_id='P006'),'Standard 9') and not private.ay_fee_applies(:'s1','P006',:'y1',(select details from public.school_people where person_id='P006'),'Standard 10') and private.ay_fee_applies(:'s1','P006',:'y2',(select details from public.school_people where person_id='P006'),'Standard 10'));
create function tt.sig() returns text language sql as $$ select 'data:image/png;base64,'||encode(('\x89504e470d0a1a0a'::bytea || decode(repeat('00',400),'hex')), 'base64') $$;
select tt.ok('a fee of the old year keeps its record', (select count(*) from public.school_fee_structures where academic_year = :'y1' and school_id = :'s1') = 2);

-- ---------- a group approved after the start ----------
set role authenticated;
select tt.ok('the selection of the old year goes on', public.academic_year_hs(:'s1')->>'year' = :'y1' and public.academic_year_overview(:'s1')->>'waiting_groups' = '5');
select public.academic_year_hs_select(:'s1',(tt.hs('P013','id')#>>'{}')::uuid,:'cs') \g /dev/null
select tt.act('P013','approve') \g /dev/null
select tt.ok('approval places the student at once, with a roll number', tt.p('P013','joining_standard')||tt.p('P013','section') = 'Standard 11COMPUTER SCIENCE-A' and tt.p('P013','roll_number') like '__11%' and tt.p('P013','group_status') = '');
select tt.ok('the history of Standard 10 is unchanged', (select x->>'standard' from jsonb_array_elements(public.academic_year_history(:'s1',:'y1')->'rows') x where x->>'person_id' = 'P013') = 'Standard 10');
select tt.ok('every step is in the audit history', (select count(distinct x->>'action') from jsonb_array_elements(public.academic_year_audit(:'s1','{}',1000)->'rows') x) >= 20);
select tt.ok('the other school is untouched', (select details->>'joining_standard' from public.school_people where person_id = 'C1') is null);
reset role;
select tt.ok('really untouched', (select details->>'joining_standard' from public.school_people where person_id = 'C1') = 'Standard 9' and not exists (select 1 from public.academic_years where school_id = :'s2'));
select 'All database checks passed';
