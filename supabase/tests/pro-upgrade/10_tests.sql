-- Run after setup.sh, the 20261228* migrations and 20261231090000_fee_receipt_format.sql. Each line says what was checked; any failure stops the run.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
create schema tt; grant usage on schema tt to public;
create function tt.ok(l text, b boolean) returns text language plpgsql as $$ begin if b is not true then raise exception 'FAILED: %', l; end if; return 'ok - '||l; end $$;
create function tt.no(l text, q text, pat text) returns text language plpgsql as $$ begin begin execute q; exception when others then
 if sqlerrm !~* pat then raise exception 'FAILED: % (other error: %)', l, sqlerrm; end if; return 'ok - '||l; end; raise exception 'FAILED: % (it was allowed)', l; end $$;
create function tt.me(p text) returns text language sql as $$ select set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', ('00000000-0000-0000-0000-0000000000'||p), 'role','authenticated','aal','aal2')::text end, false) $$;
create function tt.sig(n int) returns text language sql as $$ select 'data:image/png;base64,iVBORw0KGgo'||repeat(chr(64+n), 600) $$;

insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@t.test' from unnest(array['a1','a2','b1','b2','b3','b4','c1']) x;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','School One','00000000-0000-0000-0000-0000000000a1','a1@t.test','PREMIUM','trial',now()+interval '9 days'),
 ('S2','School Two','00000000-0000-0000-0000-0000000000a2','a2@t.test','PREMIUM','trial',now()+interval '9 days');
do $$ begin perform 1; if (select school_id from public.school_tenants where admin_email='a1@t.test') <> 'S1' then
 update public.school_tenants set school_id = school_id where false; end if; end $$;
select school_id as s1 from public.school_tenants where admin_email='a1@t.test' \gset
select school_id as s2 from public.school_tenants where admin_email='a2@t.test' \gset
create function tt.s1() returns text language sql stable security definer as $$ select school_id from public.school_tenants where admin_email='a1@t.test' $$;
create function tt.s2() returns text language sql stable security definer as $$ select school_id from public.school_tenants where admin_email='a2@t.test' $$;
-- enough room for the test data
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details)
 select :'s1','ST'||g,'Student','Student '||g,'00000000-0000-0000-0000-0000000000a1', jsonb_build_object('joining_standard','Standard 5','section',case when g<4 then 'A' else 'B' end,'father_name','Ravi','father_phone','+9198765432'||lpad((g/3)::text,2,'0'),'primary_contact','Father') from generate_series(1,5) g;
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values
 (:'s1','T1','Teacher','Teacher One','00000000-0000-0000-0000-0000000000a1','{}'),(:'s1','T2','Teacher','Teacher Two','00000000-0000-0000-0000-0000000000a1','{}'),
 (:'s1','SF1','Staff','Office One','00000000-0000-0000-0000-0000000000a1','{}'),
 (:'s2','ST1','Student','Other School','00000000-0000-0000-0000-0000000000a2','{"joining_standard":"Standard 5","section":"A","father_phone":"+919876500000"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values
 (:'s1','00000000-0000-0000-0000-0000000000b1','b1@t.test','Cashier-Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b2','b2@t.test','Principal',array['Marks Entry'],'active','00000000-0000-0000-0000-0000000000a1'),
 (:'s1','00000000-0000-0000-0000-0000000000b3','b3@t.test','Principal',array['Exam Schedules'],'active','00000000-0000-0000-0000-0000000000a1');
insert into public.school_fee_structures(id,school_id,academic_year,standard_name,fee_name,amount) values
 ('10000000-0000-0000-0000-000000000001',:'s1','2026-27','Standard 5','Term 1',10000),
 ('10000000-0000-0000-0000-000000000002',:'s1','2026-27','Standard 5','Books',2000),
 ('10000000-0000-0000-0000-000000000003',:'s1','2026-27','Standard 9','Term 1',9000),
 ('10000000-0000-0000-0000-000000000004',:'s2','2026-27','Standard 5','Term 1',500);
set role authenticated;

-- ---------- exams ----------
select 'EXAMS' where tt.me('a1') is not null;
create temp table x as select * from public.school_exams where false;
select public.save_school_exam(:'s1','{"academic_year":"2026-27","exam_name":"Half Yearly","exam_type":"Half Yearly","start_date":"2027-01-04","end_date":"2027-01-08"}',
 '[{"standard":"Standard 5","section":"A","subject":"Tamil","exam_date":"2027-01-04","start_time":"10:00","end_time":"12:00","max_marks":100,"pass_marks":35},
   {"standard":"Standard 5","section":"A","subject":"English","exam_date":"2027-01-04","start_time":"11:00","end_time":"13:00","max_marks":100,"pass_marks":35}]') is not null as t \gset ig_
select id as exam from public.school_exams \gset
select tt.ok('two papers at the same time are not published', not (public.publish_school_exam(:'s1', :'exam')->>'published')::boolean);
select public.save_school_exam(:'s1', jsonb_build_object('id',:'exam','academic_year','2026-27','exam_name','Half Yearly','exam_type','Half Yearly','start_date','2027-01-04','end_date','2027-01-08'),
 '[{"standard":"Standard 5","section":"A","subject":"Tamil","exam_date":"2027-01-04","start_time":"10:00","end_time":"12:00","max_marks":100,"pass_marks":35},
   {"standard":"Standard 5","section":"A","subject":"English","exam_date":"2027-01-05","start_time":"10:00","end_time":"12:00","max_marks":100,"pass_marks":35}]') is not null as t \gset ig_
select id as paper from public.school_exam_schedules where exam_id = :'exam' and subject_name = 'Tamil' \gset
select tt.no('marks need a published schedule', format('select public.save_exam_marks(%L,%L,%L,false)', :'s1', :'paper', '[{"student_person_id":"ST1","marks_obtained":10}]'), 'Publish');
select tt.ok('a clean schedule is published', (public.publish_school_exam(:'s1', :'exam')->>'published')::boolean);
select tt.no('a published schedule is locked', format('select public.save_school_exam(%L,%L,%L)', :'s1', jsonb_build_object('id',:'exam','academic_year','2026-27','exam_name','Half Yearly','start_date','2027-01-04','end_date','2027-01-08'), '[]'), 'Reopen');
select tt.no('schedules cannot be written around the rules', $$update public.school_exam_schedules set is_published = true$$, 'permission denied');
select tt.me('a2') is not null as t \gset ig_
select tt.no('another school cannot publish it', format('select public.publish_school_exam(%L,%L)', :'s1', :'exam'), 'access');
select tt.ok('another school does not see it', not exists(select 1 from public.school_exams));
select tt.me('b2') is not null as t \gset ig_
select tt.no('mark entry cannot change schedules', format('select public.reopen_school_exam(%L,%L,%L)', :'s1', :'exam','wrong date'), 'access');
select tt.no('marks above the maximum are refused', format('select public.save_exam_marks(%L,%L,%L,false)', :'s1', :'paper', '[{"student_person_id":"ST1","marks_obtained":101}]'), 'between 0 and 100');
select tt.no('a student of another section is refused', format('select public.save_exam_marks(%L,%L,%L,false)', :'s1', :'paper', '[{"student_person_id":"ST5","marks_obtained":10}]'), 'do not belong');
select public.save_exam_marks(:'s1', :'paper', '[{"student_person_id":"ST1","marks_obtained":78.5},{"student_person_id":"ST2","is_absent":true}]', false) is not null as t \gset ig_
select tt.ok('absent is stored without a mark', (select is_absent and marks_obtained is null from public.school_exam_marks where student_person_id='ST2'));
select tt.no('submitting with a student missing is refused', format('select public.save_exam_marks(%L,%L,%L,true)', :'s1', :'paper', '[]'), 'missing');
select public.save_exam_marks(:'s1', :'paper', '[{"student_person_id":"ST3","marks_obtained":40}]', true) is not null as t \gset ig_
select tt.no('submitted marks are locked', format('select public.save_exam_marks(%L,%L,%L,false)', :'s1', :'paper', '[{"student_person_id":"ST1","marks_obtained":99}]'), 'submitted');
select tt.no('a mark enterer cannot open a correction', format('select public.reopen_exam_marks(%L,%L,%L)', :'s1', :'paper', 'typing error'), 'Only the school Admin');
select tt.me('a1') is not null as t \gset ig_
select public.reopen_exam_marks(:'s1', :'paper', 'typing error in ST1') is null as t \gset ig_
select tt.ok('the Admin can open a correction', (select not is_published from public.school_exam_schedules where id = :'paper'));

-- ---------- standard QR ----------
select 'QR';
select count(*) as t from public.ensure_standard_qr(:'s1', array['Standard 5']) \gset ig_
select count(*) as t from public.ensure_standard_qr(:'s1', array['Standard 5']) \gset ig_
reset role;
select c.relname as qrt from pg_class c join pg_trigger g on g.tgrelid=c.oid join pg_proc f on f.oid=g.tgfoid where f.proname='guard_standard_qr' limit 1 \gset
select tt.ok('asking twice keeps one QR for the standard', (select count(*) from public.:"qrt" where school_id = :'s1') = 1);
select tt.no('a standard QR cannot be deleted', format('delete from public.%I where school_id = %L', :'qrt', :'s1'), 'permanent');
set role authenticated;

-- ---------- photos and parents ----------
select 'PEOPLE';
insert into storage.objects(bucket_id,name) values ('school-person-photos', :'s1'||'/ST1/a.jpg');
select tt.ok('the Admin sets a photo', public.set_person_photo(:'s1','ST1',:'s1'||'/ST1/a.jpg') is null);
select tt.no('a photo of another person is refused', format('select public.set_person_photo(%L,%L,%L)', :'s1','ST2',:'s1'||'/ST1/a.jpg'), 'could not be verified');
select tt.me('a2') is not null as t \gset ig_
select tt.ok('another school cannot see the photo', not exists(select 1 from storage.objects where bucket_id='school-person-photos'));
select tt.no('another school cannot upload into the folder', format('insert into storage.objects(bucket_id,name) values (%L,%L)', 'school-person-photos', :'s1'||'/ST1/b.jpg'), 'row-level security');
select tt.no('another school cannot change the parent', format('select public.update_school_parent(%L,%L,%L)', :'s1','{ST1}','{"father_name":"X"}'), 'cannot change');
select tt.me('a1') is not null as t \gset ig_
select tt.ok('one edit updates both children', public.update_school_parent(:'s1', array['ST1','ST2'], '{"father_name":"Ravi K","father_phone":"98765 11111"}') = 2);
select tt.ok('the number is stored in the usual form', (select count(*) from public.school_people where details->>'father_phone' = '+919876511111') = 2);
select tt.no('the last contact number cannot be removed', format('select public.update_school_parent(%L,%L,%L)', :'s1','{ST1}','{"father_phone":""}'), 'at least one');
select tt.no('other fields are refused', format('select public.update_school_parent(%L,%L,%L)', :'s1','{ST1}','{"admission_number":"1"}'), 'cannot be changed');

-- ---------- fees ----------
select 'FEES';
select tt.me('b1') is not null as t \gset ig_
\set F1 '10000000-0000-0000-0000-000000000001'
\set F2 '10000000-0000-0000-0000-000000000002'
create function pg_temp.pay(k text, extra jsonb) returns jsonb language sql as $$ select jsonb_build_object('request_key', k, 'student_person_id','ST1','payment_method','Cash','cashier_name','Mala','cashier_signature',tt.sig(1),
 'lines', jsonb_build_array(jsonb_build_object('fee_structure_id','10000000-0000-0000-0000-000000000001','amount',4000))) || extra $$;
select tt.no('a payment cannot be inserted directly', format('insert into public.school_fee_payments(school_id) values (%L)', :'s1'), 'permission denied');
select tt.no('a typed name is not a signature', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000001','{"cashier_signature":"Mala"}')), 'typed name is not');
select tt.no('more than the balance is refused', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000001','{"lines":[{"fee_structure_id":"10000000-0000-0000-0000-000000000001","amount":10001}]}')), 'Only Rs.10000.00');
select tt.no('a fee of another standard is refused', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000001','{"lines":[{"fee_structure_id":"10000000-0000-0000-0000-000000000003","amount":10}]}')), 'standard');
select tt.no('a fee of another school is refused', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000001','{"lines":[{"fee_structure_id":"10000000-0000-0000-0000-000000000004","amount":10}]}')), 'no longer available');
select tt.no('a discount needs the recommender to sign', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000001','{"lines":[{"fee_structure_id":"10000000-0000-0000-0000-000000000001","amount":10,"discount":100}],"discount":{"reason":"Sibling","recommended_by":"T1","signature":"Teacher One"}}')), 'signature of Teacher One');
select public.collect_school_fee(:'s1', pg_temp.pay('20000000-0000-0000-0000-000000000002', jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('fee_structure_id',:'F1','amount',4000,'discount',1000), jsonb_build_object('fee_structure_id',:'F2','amount',2000)),
  'discount', jsonb_build_object('reason','Sibling concession','recommended_by','T1','signature',tt.sig(2))))) as r1 \gset
select tt.ok('receipt number and totals are made by the server', :'r1'::jsonb->>'receipt_number' = 'RCT-2627-000001' and (:'r1'::jsonb->>'paid_total')::numeric = 6000 and (:'r1'::jsonb->>'balance_after')::numeric = 5000);
select tt.ok('both signatures are kept', (select count(*) from public.school_fee_signatures) = 2);
select tt.ok('pressing save twice makes one receipt', (public.collect_school_fee(:'s1', pg_temp.pay('20000000-0000-0000-0000-000000000002','{}'))->>'repeated')::boolean and (select count(*) from public.school_fee_receipts) = 1);
select tt.no('the discount lowers what can be paid', format('select public.collect_school_fee(%L,%L)', :'s1', pg_temp.pay('20000000-0000-0000-0000-000000000003','{"lines":[{"fee_structure_id":"10000000-0000-0000-0000-000000000001","amount":5001}]}')), 'Only Rs.5000.00');
select tt.ok('the fee counter gets names and parent contacts only', (select jsonb_array_length(x->'students') > 0 and jsonb_array_length(x->'staff') > 0 and not x::text ~ 'salary|address|password' from public.get_fee_people(:'s1') x));
select tt.no('receipts cannot be edited', $$update public.school_fee_receipts set paid_total = 1$$, 'permission denied');
select id as disc from public.school_fee_discounts \gset
select tt.no('a cashier cannot cancel a discount', format('select public.revoke_fee_discount(%L,%L,%L)', :'s1', :'disc', 'mistake'), 'Only the school Admin');
select tt.me('b2') is not null as t \gset ig_
select tt.ok('a user without Finance sees no receipts or signatures', not exists(select 1 from public.school_fee_receipts) and not exists(select 1 from public.school_fee_signatures));
select tt.no('nor the people of the fee counter', format('select public.get_fee_people(%L)', :'s1'), 'cannot open');
select tt.no('and cannot collect', format('select public.collect_school_fee(%L,%L)', :'s1', '{}'), 'cannot collect');
select tt.me('a2') is not null as t \gset ig_
select tt.ok('another school sees no receipts', not exists(select 1 from public.school_fee_receipts) and not exists(select 1 from public.school_fee_discounts));
select tt.me('a1') is not null as t \gset ig_
select public.revoke_fee_discount(:'s1', :'disc', 'entered by mistake') is null as t \gset ig_
select tt.ok('the Admin can cancel a discount', (select status from public.school_fee_discounts) = 'revoked');
-- receipt format and the audit line of every print (20261231090000_fee_receipt_format.sql)
select id as rec from public.school_fee_receipts limit 1 \gset
select public.save_receipt_settings(:'s1', '{"paper":{"id":"t80"},"show":{"logo":false}}') is null as t \gset ig_
select tt.no('an unknown paper is refused', format('select public.save_receipt_settings(%L,%L)', :'s1', '{"paper":{"id":"a9"}}'), 'not valid');
select tt.no('settings are not written directly', $$update public.school_receipt_settings set settings = '{}'$$, 'permission denied');
select tt.me('b1') is not null as t \gset ig_
select tt.ok('the cashier reads the receipt format', (select settings#>>'{paper,id}' from public.school_receipt_settings) = 't80');
select tt.no('but cannot change it', format('select public.save_receipt_settings(%L,%L)', :'s1', '{"paper":{"id":"a4"}}'), 'Only the school Admin');
select public.log_fee_receipt_output(:'s1', :'rec', 'print', 'Thermal 80 mm') is null as t \gset ig_
select tt.no('a print of an unknown receipt is refused', format('select public.log_fee_receipt_output(%L,%L,%L,%L)', :'s1', gen_random_uuid(), 'print', 'A4'), 'Receipt not found');
select tt.me('b2') is not null as t \gset ig_
select tt.ok('a user without Finance does not read the format', not exists(select 1 from public.school_receipt_settings));
select tt.no('and cannot log a print', format('select public.log_fee_receipt_output(%L,%L,%L,%L)', :'s1', :'rec', 'print', 'A4'), 'cannot open');
select tt.me('a2') is not null as t \gset ig_
select tt.ok('another school does not read the format', not exists(select 1 from public.school_receipt_settings));
select tt.no('nor log a print of this receipt', format('select public.log_fee_receipt_output(%L,%L,%L,%L)', :'s2', :'rec', 'print', 'A4'), 'Receipt not found');
select tt.me('a1') is not null as t \gset ig_
select tt.ok('the print is linked to its receipt in the audit log', exists(select 1 from public.school_audit_logs l join public.school_fee_receipts r on r.id::text = l.entity_id where l.action = 'fee.receipt_output' and l.details->>'receipt' = r.receipt_number and l.details->>'paper' = 'Thermal 80 mm'));

-- ---------- school information ----------
select 'SCHOOL INFORMATION';
select (public.update_school_profile(:'s1','School One','1 Old Road',null,'600001','Chennai','Tamil Nadu',1990,null)).school_id is not null as t \gset ig_
select tt.no('the address is locked after registration', format('select public.update_school_profile(%L,%L,%L,null,%L,%L,%L,1990,null)', :'s1','School One','2 New Road','600002','Chennai','Tamil Nadu'), 'approved address change');
select tt.no('the name is locked after registration', format('select public.update_school_profile(%L,%L,%L,null,%L,%L,%L,1990,null)', :'s1','Another Name','1 Old Road','600001','Chennai','Tamil Nadu'), 'locked');
select public.update_school_contact_phone(:'s1','044-22334455') is null as t \gset ig_
insert into storage.objects(bucket_id,name) values ('school-admin-requests', :'s1'||'/p.pdf'),('school-admin-requests', :'s1'||'/loc.jpg');
\set ADDR '{"address_line_1":"2 New Road","city_town":"Chennai","state":"Tamil Nadu","pincode":"600002"}'
select tt.no('proof is required', format('select public.submit_address_change_request(%L,%L,%L,%L,%L)', :'s1', :'ADDR', 'We moved to a new building', '[]', jsonb_build_object('path',:'s1'||'/loc.jpg')), 'proof');
select tt.no('a location photo is required', format('select public.submit_address_change_request(%L,%L,%L,%L,%L)', :'s1', :'ADDR', 'We moved to a new building', jsonb_build_array(jsonb_build_object('path',:'s1'||'/p.pdf')), '{}'), 'photo');
select (public.submit_address_change_request(:'s1', :'ADDR', 'We moved to a new building', jsonb_build_array(jsonb_build_object('path',:'s1'||'/p.pdf','name','deed.pdf')),
  jsonb_build_object('path',:'s1'||'/loc.jpg','source','camera','gps','{"lat":13.08,"lng":80.27,"accuracy_m":12}'::jsonb,'verified',true))).id as adr \gset
select tt.ok('coordinates are never marked verified by the school', (select (location_photo->>'verified')::boolean = false from public.school_address_change_requests));
select tt.no('the school cannot approve its own request', format('select public.review_address_change_request(%L,%L,null)', :'adr','approved'), 'Only authorised RADX');
reset role;
insert into public.platform_admins(user_id,email,full_name,role_code,must_change_password) values ('00000000-0000-0000-0000-0000000000c1','c1@t.test','Radx','super_owner',false) on conflict do nothing;
select set_config('request.headers', json_build_object('x-radx-gateway', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret'))::text, false) is not null as t \gset ig_
select id as req from public.platform_requests where source_id = :'adr' \gset
select tt.me('c1') is not null as t \gset ig_
select tt.ok('RADX sees the request with both addresses', (public.cc_request_detail(:'req')#>>'{source,requested,address_line_1}') = '2 New Road');
select public.cc_request_action(:'req','status','{"status":"approved","body":"Checked"}') is not null as t \gset ig_
select tt.ok('approval applies the address', (select address_line_1 from public.school_tenants where school_id = :'s1') = '2 New Road');
select tt.ok('and leaves the lock on', coalesce(current_setting('acadamix.address_change_approved', true),'') <> 'on');

-- ---------- support ----------
select 'SUPPORT';
set role authenticated;
select tt.me('b1') is not null as t \gset ig_
select (public.submit_support_ticket(:'s1','technical_support','Printer issue','The receipt does not print from my computer')).id as tk \gset
select tt.ok('a cashier sees the own ticket', jsonb_array_length(public.list_support_tickets(:'s1')) = 1);
select tt.no('someone else''s attachment is refused', format('select public.submit_support_ticket(%L,%L,%L,%L,%L)', :'s1','other','Test file','Long enough text', jsonb_build_array(jsonb_build_object('path',:'s1'||'/00000000-0000-0000-0000-0000000000b2/x.pdf'))), 'could not be verified');
select tt.me('b2') is not null as t \gset ig_
select tt.ok('a colleague does not see it', jsonb_array_length(public.list_support_tickets(:'s1')) = 0);
select tt.no('and cannot reply', format('select public.reply_support_ticket(%L,%L,%L)', :'s1', :'tk', 'hi'), 'not found');
select tt.me('a2') is not null as t \gset ig_
select tt.no('another school cannot list tickets', format('select public.list_support_tickets(%L)', :'s1'), 'Sign in to your school');
select tt.me('a1') is not null as t \gset ig_
select tt.ok('the Admin sees every ticket of the school', jsonb_array_length(public.list_support_tickets(:'s1')) >= 2);
reset role;
select tt.me('c1') is not null as t \gset ig_
select public.cc_request_action(:'tk','assign', jsonb_build_object('admin_id', (select user_id from public.platform_admins limit 1))) is not null as t \gset ig_
select public.cc_request_action(:'tk','status','{"status":"waiting_user"}') is not null as t \gset ig_
select public.cc_request_file((select id from public.platform_requests where source_table = 'school_address_change_requests' limit 1), (select location_photo->>'path' from public.school_address_change_requests limit 1)) as fl \gset
select tt.ok('RADX can open a proof of the request', :'fl'::jsonb->>'bucket' = 'school-admin-requests');
select tt.ok('and the opening is audited', exists (select 1 from public.platform_audit_logs where action = 'request.file_opened'));
select tt.no('a file of another place is refused', format('select public.cc_request_file(%L,%L)', :'tk', 'S2/x/secret.pdf'), 'does not belong');
select public.cc_ai_update('model', jsonb_build_object('id',(select id from public.ai_platform_models where provider='google' limit 1),'data_terms','no_training'), 'billing is on') is not null as t \gset ig_
select tt.ok('RADX can record checked AI data terms', (select count(*) from public.ai_platform_models where provider='google' and data_terms='no_training') = 1);
set role authenticated;
select tt.me('b1') is not null as t \gset ig_
select public.reply_support_ticket(:'s1', :'tk', 'It is a thermal printer') is null as t \gset ig_
select tt.ok('the school does not see who RADX assigned', position('Assigned to' in public.list_support_tickets(:'s1')::text) = 0);
select tt.no('a school user cannot open RADX file access', format('select public.cc_request_file(%L,%L)', :'tk', 'x'), 'platform_admin|gateway|permission|forbidden');
select tt.ok('a reply moves the ticket on', (public.list_support_tickets(:'s1')->0->>'status') = 'in_progress');
select public.close_support_ticket(:'s1', :'tk') is null as t \gset ig_
select tt.ok('the school can close it', (public.list_support_tickets(:'s1')->0->>'status') = 'closed');
reset role;
-- ---------- bus tracking ----------
select 'BUS TRACKING';
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'s1','DR1','Driver & Cleaner','Driver One','00000000-0000-0000-0000-0000000000a1','{"mobile":"+919800000001"}');
insert into public.school_transport_routes(school_id, route_name, start_point, end_point) values (:'s1','North','Bus stand','School') returning id as rt \gset
insert into public.school_transport_stops(school_id, route_id, stop_name, stop_order) values (:'s1',:'rt','Market',1) returning id as st \gset
insert into public.school_transport_buses(school_id, route_id, registration_number, capacity, driver_person_id) values (:'s1',:'rt','TN 01 A 1',40,'DR1') returning id as bus \gset
insert into public.school_transport_buses(school_id, route_id, registration_number, capacity) values (:'s1',:'rt','TN 01 A 2',40);
insert into public.school_bus_gps_devices(school_id, bus_id, provider_name, device_imei, status, ingest_token_hash, created_by) values (:'s1',:'bus','Teltonika','123456789012345','active','x','00000000-0000-0000-0000-0000000000a1') returning id as dev \gset
insert into public.school_bus_gps_positions(school_id, bus_id, device_id, latitude, longitude, speed_kph, recorded_at) select :'s1',:'bus',:'dev', 11 + g/100000.0, 78, 30, now() - interval '3 hours' + g * interval '1 second' from generate_series(1,7000) g;
select tt.no('half a stop position is refused', format('update public.school_transport_stops set latitude = 11 where id = %L', :'st'), 'position_check');
select tt.no('an impossible stop position is refused', format('update public.school_transport_stops set latitude = 95, longitude = 10 where id = %L', :'st'), 'position_check');
set role authenticated;
select tt.me('a1') is not null as t \gset ig_
select public.get_fleet_status(:'s1') as f \gset
select tt.ok('the last position is the newest one', (:'f'::jsonb->'buses'->0->'position'->>'lat')::numeric = 11.07);
select tt.ok('a bus without a tracker has no position', :'f'::jsonb->'buses'->1->'position' = 'null'::jsonb or :'f'::jsonb->'buses'->1->>'position' is null);
select tt.ok('the driver comes with an old phone field', :'f'::jsonb->'buses'->0->'driver'->>'phone' = '+919800000001');
select tt.ok('the token hash never leaves the database', position('hash' in :'f') = 0);
select public.get_bus_track(:'s1',:'bus', now() - interval '1 day', now()) as tr \gset
select tt.ok('a long track is thinned and keeps both ends', jsonb_array_length(:'tr'::jsonb) <= 5001 and (:'tr'::jsonb->0->>0)::numeric = 11.00001 and (:'tr'::jsonb->-1->>0)::numeric = 11.07);
select tt.no('a period over 31 days is refused', format('select public.get_bus_track(%L,%L,now()-interval ''40 days'',now())', :'s1', :'bus'), '31 days');
select tt.me('b1') is not null as t \gset ig_
select tt.no('a cashier cannot see the buses', format('select public.get_fleet_status(%L)', :'s1'), 'cannot open bus tracking');
select tt.ok('nor read positions directly', (select count(*) from public.school_bus_gps_positions) = 0);
select tt.me('a2') is not null as t \gset ig_
select tt.no('another school cannot see the buses', format('select public.get_fleet_status(%L)', :'s1'), 'cannot open bus tracking');
select tt.no('nor a bus track', format('select public.get_bus_track(%L,%L,now()-interval ''1 day'',now())', :'s1', :'bus'), 'cannot open bus tracking');
reset role;
-- School records are for the school's own users only: a RADX company user with every role reads none of them.
insert into private.company_admin_members(user_id, role) values ('00000000-0000-0000-0000-0000000000c1','owner') on conflict do nothing;
insert into storage.objects(bucket_id, name) values ('school-person-photos', :'s1'||'/STU-1/x.jpg'), ('school-support', :'s1'||'/00000000-0000-0000-0000-0000000000a1/x.pdf');
create temp table company_sees(name text, n bigint); grant all on company_sees to authenticated;
select count(*) > 0 as has_people from public.school_people \gset
select tt.ok('there are school records to hide', :'has_people'::boolean);
set role authenticated;
select tt.me('c1') is not null as t \gset ig_
do $$ declare r record; n bigint; begin
 for r in select c.relname as table_name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'school_id' and not a.attisdropped
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and has_table_privilege(c.oid, 'select') loop
  execute format('select count(*) from public.%I', r.table_name) into n;
  if n > 0 then insert into company_sees values (r.table_name, n); end if;
 end loop; end $$;
select tt.ok('a company user reads no school table except requests sent to RADX', not exists (select 1 from company_sees where name not in ('school_registration_change_requests','school_subscription_requests')));
table company_sees;
select tt.ok('a company user reads no photos or support files', (select count(*) from storage.objects where bucket_id in ('school-person-photos','school-support')) = 0);
select tt.no('nor the buses', format('select public.get_fleet_status(%L)', :'s1'), 'cannot open bus tracking');
reset role;
set role anon;
select tt.no('signed out: nothing', format('select public.get_fleet_status(%L)', :'s1'), 'permission denied');
reset role;
select 'ALL PASSED';
