\set ON_ERROR_STOP 1
-- ===== Fixture: two schools, admins, one staff user =====
insert into school_tenants(school_id,school_name,admin_user_id) values
 ('SCHA','School A','aaaaaaaa-0000-0000-0000-000000000001'),('SCHB','School B','bbbbbbbb-0000-0000-0000-000000000002');
insert into school_people(school_id,person_id,record_type,full_name,details) values
 ('SCHA','A-001','Student','Asha',  '{"joining_standard":"5","section":"A","primary_contact":"Father","father_phone":"9876543210","father_name":"Ravi","mother_phone":"9876500000"}'),
 ('SCHA','A-002','Student','Bala',  '{"joining_standard":"5","section":"A","primary_contact":"Mother","mother_phone":"+91 98765 11111","mother_name":"Meena"}'),
 ('SCHB','B-001','Student','Chitra','{"joining_standard":"5","section":"A","primary_contact":"Father","father_phone":"9000000001"}');
-- Service role = what whatsapp-onboarding does after verifying Meta (TEST 1 / TEST 2)
insert into whatsapp_connections(school_id,status) values ('SCHA','connecting'),('SCHB','connecting');
insert into whatsapp_business_accounts(school_id,waba_id,name) values ('SCHA','1000000001','A WABA'),('SCHB','2000000002','B WABA');
insert into whatsapp_phone_numbers(school_id,business_account_id,phone_number_id,display_phone_number,code_verification_status)
 select school_id,id,case school_id when 'SCHA' then '1110000001' else '2220000002' end,'+91 90000 0000','VERIFIED' from whatsapp_business_accounts;
-- "Connected" without verification must be rejected
do $$ begin
  begin update whatsapp_connections set status='connected' where school_id='SCHA'; raise exception 'FAIL: connected without verification';
  exception when check_violation then raise notice 'PASS: connected requires backend verification'; end;
end $$;
update whatsapp_connections c set status='connected', last_verified_at=now(), business_account_id=w.id, phone_number_id=p.id, automation_active=true
 from whatsapp_business_accounts w join whatsapp_phone_numbers p on p.business_account_id=w.id where w.school_id=c.school_id;
-- Unique phone mapping: School B cannot claim School A's active number / WABA
do $$ begin
  begin insert into whatsapp_business_accounts(school_id,waba_id) values('SCHB','1000000001'); raise exception 'FAIL dup waba';
  exception when unique_violation then raise notice 'PASS: WABA can belong to one school only'; end;
  begin insert into whatsapp_phone_numbers(school_id,business_account_id,phone_number_id) select 'SCHB',id,'1110000001' from whatsapp_business_accounts where school_id='SCHB'; raise exception 'FAIL dup phone';
  exception when unique_violation then raise notice 'PASS: phone number id can belong to one school only'; end;
  -- composite FK: B phone row cannot point at A's WABA
  begin insert into whatsapp_phone_numbers(school_id,business_account_id,phone_number_id) select 'SCHB',id,'3330000003' from whatsapp_business_accounts where school_id='SCHA'; raise exception 'FAIL cross-school fk';
  exception when foreign_key_violation then raise notice 'PASS: child rows cannot reference another school'; end;
end $$;
insert into whatsapp_credentials(school_id,connection_id,credential_type,ciphertext,iv) select school_id,id,'business_token','CIPHERTEXT-'||school_id||'-xxxxxxxx','ivivivivivivivivivi' from whatsapp_connections;
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,parameter_format,variables)
 select school_id,id,'student_absent','en','UTILITY','APPROVED','NAMED',array['parent_name','student_name','attendance_date'] from whatsapp_business_accounts;
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,parameter_format,variables)
 select school_id,id,'fee_receipt','en','UTILITY','APPROVED','POSITIONAL',array['1','2','3'] from whatsapp_business_accounts;
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,variables)
 select school_id,id,'pending_tpl','en','UTILITY','PENDING','{}' from whatsapp_business_accounts where school_id='SCHA';

-- ===== Admin RPCs as School A admin =====
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select whatsapp_save_automation('SCHA','student_absent',true,(select id from whatsapp_templates where school_id='SCHA' and name='student_absent'),'{}','primary');
select whatsapp_save_automation('SCHA','payment_receipt',true,(select id from whatsapp_templates where school_id='SCHA' and name='fee_receipt'),'{"1":"student_name","2":"amount","3":"receipt_number"}','primary');
select whatsapp_save_automation('SCHA','payment_confirmation',true,(select id from whatsapp_templates where school_id='SCHA' and name='fee_receipt'),'{"1":"student_name","2":"amount","3":"due_date"}','primary');
do $$ begin
  -- TEST 3: A cannot touch B
  begin perform whatsapp_save_automation('SCHB','student_absent',false,null,'{}','primary'); raise exception 'FAIL cross-school rpc';
  exception when insufficient_privilege then raise notice 'PASS: Admin A cannot change School B automations'; end;
  begin perform whatsapp_save_automation('SCHA','admission_confirmed',true,(select id from whatsapp_templates where name='pending_tpl'),'{}','primary'); raise exception 'FAIL pending template';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: unapproved template rejected (%)', sqlerrm; end;
  begin perform whatsapp_save_automation('SCHA','student_absent',true,(select id from whatsapp_templates where school_id='SCHA' and name='student_absent'),'{"x; drop table":"a"}','primary'); raise exception 'FAIL bad map';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: invalid variable map rejected'; end;
  if (select count(*) from whatsapp_templates where school_id='SCHB')<>0 then raise exception 'FAIL: A sees B templates'; end if;
  if (select count(*) from whatsapp_connections)<>1 then raise exception 'FAIL: A sees other connections'; end if;
  if (select count(*) from whatsapp_phone_numbers where school_id='SCHB')<>0 then raise exception 'FAIL'; end if;
  raise notice 'PASS: RLS hides School B rows from Admin A';
  begin perform * from whatsapp_credentials; raise exception 'FAIL credentials readable';
  exception when insufficient_privilege then raise notice 'PASS: credentials table not readable by Admin'; end;
  begin update whatsapp_connections set status='connected' where school_id='SCHA'; raise exception 'FAIL direct write';
  exception when insufficient_privilege then raise notice 'PASS: browser cannot write connection state'; end;
end $$;
-- TEST 9: ordinary staff
select set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-000000000003',false);
do $$ begin
  if (select count(*) from whatsapp_connections)+(select count(*) from whatsapp_message_logs)+(select count(*) from whatsapp_automations)<>0 then raise exception 'FAIL staff sees data'; end if;
  begin perform whatsapp_set_consent('SCHA','9876543210','opted_out'); raise exception 'FAIL staff consent';
  exception when insufficient_privilege then raise notice 'PASS: staff cannot change WhatsApp settings or read data'; end;
end $$;
set role anon;
do $$ begin begin perform * from whatsapp_connections; raise exception 'FAIL anon'; exception when insufficient_privilege then raise notice 'PASS: anon has no access'; end; end $$;
reset role;

-- School B enables absent automation too
update whatsapp_automations set enabled=enabled; -- noop
insert into whatsapp_automations(school_id,event_key,enabled,template_id) select 'SCHB','student_absent',true,id from whatsapp_templates where school_id='SCHB' and name='student_absent';

-- ===== Event → queue =====
insert into school_attendance_sessions(id,school_id,attendance_date,session_code) values ('11111111-1111-1111-1111-111111111111','SCHA','2026-12-15','FN'),('22222222-2222-2222-2222-222222222222','SCHB','2026-12-15','FN');
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values
 ('SCHA','11111111-1111-1111-1111-111111111111','A-001','ABSENT'),('SCHA','11111111-1111-1111-1111-111111111111','A-002','PRESENT'),
 ('SCHB','22222222-2222-2222-2222-222222222222','B-001','ABSENT');
-- TEST 6: same business event again (re-submitted attendance) → no duplicate message
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values ('SCHA','11111111-1111-1111-1111-111111111111','A-001','ABSENT');
update school_attendance_marks set attendance_status='ABSENT' where student_person_id='A-002';
do $$ declare n int; v jsonb; begin
  select count(*) into n from whatsapp_message_queue where school_id='SCHA' and event_key='student_absent';
  if n<>2 then raise exception 'FAIL expected 2 absent msgs for A got %',n; end if;
  select body_parameters into v from whatsapp_message_queue where school_id='SCHA' and student_person_id='A-001';
  if v->0->>'text'<>'Ravi' or v->1->>'text'<>'Asha' or v->2->>'text'<>'15 Dec 2026' then raise exception 'FAIL params %',v; end if;
  if (select recipient_phone from whatsapp_message_queue where student_person_id='A-002')<>'+919876511111' then raise exception 'FAIL primary contact'; end if;
  if (select count(*) from whatsapp_message_logs where school_id='SCHA')<>2 then raise exception 'FAIL logs'; end if;
  raise notice 'PASS: absent → 1 message per student via primary contact, duplicates suppressed, variables mapped (%)', v;
end $$;
-- Fee payment → receipt (+ confirmation with missing due_date → cancelled, not silently dropped)
insert into school_fee_payments(school_id,student_person_id,receipt_number,paid_amount,paid_on) values ('SCHA','A-001','RCPT-9',12500,'2026-12-15');
do $$ begin
  if (select status from whatsapp_message_queue where event_key='payment_receipt')<>'queued' then raise exception 'FAIL receipt'; end if;
  if (select body_parameters->1->>'text' from whatsapp_message_queue where event_key='payment_receipt')<>'12,500.00' then raise exception 'FAIL amount'; end if;
  if (select status||'|'||last_error_message from whatsapp_message_queue where event_key='payment_confirmation') not like 'cancelled|Missing Acadamix data for {{3}}%' then raise exception 'FAIL missing var'; end if;
  raise notice 'PASS: payment → receipt queued; missing data recorded as cancelled with reason';
end $$;
-- TEST 8: opted-out parent
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select whatsapp_set_consent('SCHA','98765 43210','opted_out','Parent asked');
reset role;
do $$ begin
  if exists(select 1 from whatsapp_message_queue where recipient_phone='+919876543210' and status='queued') then raise exception 'FAIL queued msg not cancelled on opt-out'; end if;
end $$;
insert into school_attendance_sessions(id,school_id,attendance_date,session_code) values ('33333333-3333-3333-3333-333333333333','SCHA','2026-12-16','FN');
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values ('SCHA','33333333-3333-3333-3333-333333333333','A-001','ABSENT');
do $$ begin
  if (select status from whatsapp_message_queue where idempotency_key like 'student_absent:absent:2026-12-16%')<>'cancelled' then raise exception 'FAIL opted out still queued'; end if;
  raise notice 'PASS: opted-out contact gets no automated message (queued ones cancelled too)';
end $$;
-- explicit opt-in mode
update whatsapp_connections set consent_mode='explicit_opt_in' where school_id='SCHB';
insert into school_attendance_sessions(id,school_id,attendance_date,session_code) values ('44444444-4444-4444-4444-444444444444','SCHB','2026-12-16','FN');
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values ('SCHB','44444444-4444-4444-4444-444444444444','B-001','ABSENT');
do $$ begin
  if (select status from whatsapp_message_queue where school_id='SCHB' and idempotency_key like '%2026-12-16%')<>'cancelled' then raise exception 'FAIL explicit opt-in'; end if;
  raise notice 'PASS: explicit opt-in mode blocks numbers without an opt-in record';
end $$;
update whatsapp_connections set consent_mode='admission_consent' where school_id='SCHB';
-- Exam published with 3 subject rows → 1 message per student
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,parameter_format,variables) select school_id,id,'exam_schedule','en','UTILITY','APPROVED','NAMED',array['exam_name','exam_date'] from whatsapp_business_accounts where school_id='SCHA';
insert into whatsapp_automations(school_id,event_key,enabled,template_id,recipient_rule) select 'SCHA','exam_schedule',true,id,'all_parents' from whatsapp_templates where school_id='SCHA' and name='exam_schedule';
insert into school_exam_schedules(school_id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,is_published) values
 ('SCHA','2026-27','Term 1','5','A','Maths','2026-12-20',true),('SCHA','2026-27','Term 1','5','A','English','2026-12-21',true),('SCHA','2026-27','Term 1','5','A','Science','2026-12-22',true);
do $$ declare n int; begin
  select count(*) into n from whatsapp_message_queue where event_key='exam_schedule';
  -- A-001 father (opted out → cancelled) + mother, A-002 mother = 3 rows, 1 per parent per exam
  if n<>3 then raise exception 'FAIL exam msgs %',n; end if;
  if (select count(*) from whatsapp_message_queue where event_key='exam_schedule' and status='queued')<>2 then raise exception 'FAIL exam queued'; end if;
  raise notice 'PASS: exam schedule → one message per parent per exam (not per subject row)';
end $$;
-- Announcement routing: whatsapp delivery rows go to the school queue, never to the shared sender
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,parameter_format,variables) select school_id,id,'circular','en','UTILITY','APPROVED','NAMED',array['title','body'] from whatsapp_business_accounts where school_id='SCHA';
insert into whatsapp_automations(school_id,event_key,enabled,template_id) select 'SCHA','school_circular',true,id from whatsapp_templates where school_id='SCHA' and name='circular';
insert into school_announcements(id,school_id,title,body,content_type) values ('55555555-5555-5555-5555-555555555555','SCHA','Annual day','Details inside','circular'),('66666666-6666-6666-6666-666666666666','SCHB','B notice','x','circular');
insert into school_announcement_deliveries(school_id,announcement_id,student_person_id,recipient_phone,channel) values
 ('SCHA','55555555-5555-5555-5555-555555555555','A-002','+919876511111','whatsapp'),('SCHA','55555555-5555-5555-5555-555555555555','A-002','+919876511111','sms'),
 ('SCHB','66666666-6666-6666-6666-666666666666','B-001','+919000000001','whatsapp');
do $$ begin
  if (select status from school_announcement_deliveries where channel='whatsapp' and school_id='SCHA')<>'skipped' then raise exception 'FAIL routing'; end if;
  if (select status from school_announcement_deliveries where channel='sms')<>'pending' then raise exception 'FAIL sms touched'; end if;
  if (select count(*) from whatsapp_message_queue where event_key='school_circular' and school_id='SCHA' and status='queued')<>1 then raise exception 'FAIL circular queue'; end if;
  if exists(select 1 from whatsapp_message_queue where event_key='school_circular' and school_id='SCHB') then raise exception 'FAIL B queued without automation'; end if;
  if (select status from school_announcement_deliveries where school_id='SCHB')<>'skipped' then raise exception 'FAIL B shared sender'; end if;
  raise notice 'PASS: announcement WhatsApp rows use the school''s own account; SMS rows untouched';
end $$;
-- Transport allotment change → transport_update; announcement keyword routing → academic_notice
insert into whatsapp_templates(school_id,business_account_id,name,language,category,status,parameter_format,variables) select school_id,id,'bus_update','en','UTILITY','APPROVED','NAMED',array['student_name','bus_number','pickup_stop'] from whatsapp_business_accounts where school_id='SCHA';
insert into whatsapp_automations(school_id,event_key,enabled,template_id) select 'SCHA',e,true,id from whatsapp_templates, unnest(array['transport_update','academic_notice']) e where school_id='SCHA' and name='bus_update';
insert into school_transport_buses(id,school_id,registration_number) values ('99999999-9999-9999-9999-999999999999','SCHA','TN 01 AB 1234');
insert into school_transport_stops(id,school_id,stop_name) values ('aaaaaaaa-9999-9999-9999-999999999999','SCHA','Main Gate');
insert into school_transport_allotments(id,school_id,student_person_id,bus_id,pickup_stop_id) values ('bbbbbbbb-9999-9999-9999-999999999999','SCHA','A-002','99999999-9999-9999-9999-999999999999','aaaaaaaa-9999-9999-9999-999999999999');
update school_transport_allotments set status='active' where id='bbbbbbbb-9999-9999-9999-999999999999'; -- no real change → no message
insert into school_announcements(id,school_id,title,body) values ('12121212-1212-1212-1212-121212121212','SCHA','Exam results published','See portal');
insert into school_announcement_deliveries(school_id,announcement_id,student_person_id,recipient_phone,channel) values ('SCHA','12121212-1212-1212-1212-121212121212','A-002','+919876511111','whatsapp');
do $$ begin
  if (select count(*) from whatsapp_message_queue where event_key='transport_update')<>1 then raise exception 'FAIL transport_update count'; end if;
  if (select body_parameters->1->>'text' from whatsapp_message_queue where event_key='transport_update')<>'TN 01 AB 1234' then raise exception 'FAIL bus number'; end if;
  if (select count(*) from whatsapp_message_queue where event_key='academic_notice')<>1 then raise exception 'FAIL academic notice routing'; end if;
  raise notice 'PASS: transport allotment change and exam/result announcements trigger their automations once';
end $$;
-- TEST 7: WhatsApp failure must not break attendance / fees
create function public.boom() returns trigger language plpgsql as $$ begin raise exception 'simulated WhatsApp outage'; end $$;
create trigger boom before insert on whatsapp_message_queue for each row execute function public.boom();
insert into school_fee_payments(school_id,student_person_id,receipt_number,paid_amount) values ('SCHA','A-002','RCPT-10',100);
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values ('SCHA','33333333-3333-3333-3333-333333333333','A-002','ABSENT');
drop trigger boom on whatsapp_message_queue;
do $$ begin
  if not exists(select 1 from school_fee_payments where receipt_number='RCPT-10') then raise exception 'FAIL fee blocked'; end if;
  if (select last_status from whatsapp_automations where school_id='SCHA' and event_key='payment_receipt')<>'error' then raise exception 'FAIL error not recorded'; end if;
  raise notice 'PASS: WhatsApp errors never block fee collection or attendance (error recorded on automation)';
end $$;

-- ===== Worker =====
select set_config('request.jwt.claim.sub','',false);
set role service_role;
do $$ declare r record; n int := 0; begin
  for r in select * from whatsapp_claim_messages(50, 2) loop n := n + 1;
    if r.school_id='SCHA' and r.phone_number_id<>'1110000001' then raise exception 'FAIL wrong sender for A'; end if;
    if r.school_id='SCHB' and r.phone_number_id<>'2220000002' then raise exception 'FAIL wrong sender for B'; end if;
  end loop;
  if (select count(*) from whatsapp_message_queue where status='processing' and school_id='SCHA')<>2 then raise exception 'FAIL per-school cap'; end if;
  raise notice 'PASS: worker claims per tenant with its own phone number id, capped per school (% claimed)', n;
end $$;
-- send outcomes
select whatsapp_finish_message((select id from whatsapp_message_queue where status='processing' and school_id='SCHB' limit 1),'sent','wamid.B1');
do $$ declare q uuid; begin
  select id into q from whatsapp_message_queue where status='processing' and school_id='SCHA' order by created_at limit 1;
  perform whatsapp_finish_message(q,'sent','wamid.A1');
  select id into q from whatsapp_message_queue where status='processing' and school_id='SCHA' limit 1;
  perform whatsapp_finish_message(q,'retry',null,'131016','Service unavailable');
  if (select status from whatsapp_message_queue where id=q)<>'queued' or (select next_attempt_at from whatsapp_message_queue where id=q)<now()+interval '50 seconds' then raise exception 'FAIL backoff'; end if;
  update whatsapp_message_queue set status='processing', attempts=5 where id=q;
  perform whatsapp_finish_message(q,'retry',null,'131016','Service unavailable');
  if (select status from whatsapp_message_queue where id=q)<>'failed' then raise exception 'FAIL max attempts'; end if;
  raise notice 'PASS: temporary failures back off exponentially and stop after max attempts';
end $$;
-- TEST 10: webhook status updates (monotonic, idempotent)
do $$ declare r text; begin
  if whatsapp_resolve_school('1110000001',null)<>'SCHA' or whatsapp_resolve_school('2220000002',null)<>'SCHB' or whatsapp_resolve_school('999',null) is not null then raise exception 'FAIL resolve'; end if;
  -- B's webhook cannot update A's message
  if whatsapp_apply_status('SCHB','wamid.A1','delivered',now(),null,null,'utility',true)<>'unknown_message' then raise exception 'FAIL cross-school status'; end if;
  perform whatsapp_apply_status('SCHA','wamid.A1','read',now(),null,null,'utility',true);
  perform whatsapp_apply_status('SCHA','wamid.A1','delivered',now()-interval '1 minute',null,null,'utility',true); -- out of order
  perform whatsapp_apply_status('SCHA','wamid.A1','delivered',now(),null,null,'utility',true); -- duplicate
  if (select status from whatsapp_message_logs where wamid='wamid.A1')<>'read' then raise exception 'FAIL monotonic'; end if;
  if (select delivered_count||'/'||read_count||'/'||billable_count||'/'||sent_count from whatsapp_usage where school_id='SCHA' and pricing_category='utility')<>'1/1/1/1' then raise exception 'FAIL usage %',(select row_to_json(u) from whatsapp_usage u where school_id='SCHA' and pricing_category='utility'); end if;
  if (select estimated_cost from whatsapp_usage where school_id='SCHA' and pricing_category='utility')<>0.115 then raise exception 'FAIL cost'; end if;
  raise notice 'PASS: delivery status updates correctly, out-of-order/duplicate webhooks ignored, usage+cost counted once';
end $$;
-- webhook event dedupe
insert into whatsapp_webhook_events(event_key,school_id,payload) values ('status:wamid.A1:read:1','SCHA','{}');
do $$ begin begin insert into whatsapp_webhook_events(event_key,school_id,payload) values ('status:wamid.A1:read:1','SCHA','{}'); raise exception 'FAIL dedupe';
 exception when unique_violation then raise notice 'PASS: duplicate webhook events rejected by unique event key'; end; end $$;
-- inbound STOP
select whatsapp_record_reply_consent('SCHA','919876511111','opted_out');
do $$ begin
  if exists(select 1 from whatsapp_message_queue where recipient_phone='+919876511111' and status='queued') then raise exception 'FAIL stop'; end if;
  raise notice 'PASS: STOP reply opts the parent out and cancels queued messages';
end $$;
-- TEST 4: disconnect A (what whatsapp-onboarding disconnect does) does not affect B
update whatsapp_connections set status='disconnected', automation_active=false, disconnected_at=now() where school_id='SCHA';
update whatsapp_credentials set revoked_at=now() where school_id='SCHA';
update whatsapp_phone_numbers set status='removed' where school_id='SCHA';
update whatsapp_business_accounts set status='removed' where school_id='SCHA';
reset role;
insert into school_attendance_sessions(id,school_id,attendance_date,session_code) values ('77777777-7777-7777-7777-777777777777','SCHA','2026-12-17','FN'),('88888888-8888-8888-8888-888888888888','SCHB','2026-12-17','FN');
insert into school_attendance_marks(school_id,session_id,student_person_id,attendance_status) values ('SCHA','77777777-7777-7777-7777-777777777777','A-002','ABSENT'),('SCHB','88888888-8888-8888-8888-888888888888','B-001','ABSENT');
set role service_role;
do $$ begin
  if exists(select 1 from whatsapp_message_queue where school_id='SCHA' and idempotency_key like '%2026-12-17%') then raise exception 'FAIL A still enqueues'; end if;
  if not exists(select 1 from whatsapp_message_queue where school_id='SCHB' and idempotency_key like '%2026-12-17%' and status='queued') then raise exception 'FAIL B affected'; end if;
  if exists(select 1 from whatsapp_claim_messages(50,20) where school_id='SCHA') then raise exception 'FAIL A claimed'; end if;
  if whatsapp_resolve_school('1110000001',null) is not null then raise exception 'FAIL A mapping still active'; end if;
  if whatsapp_resolve_school('2220000002',null)<>'SCHB' then raise exception 'FAIL B mapping'; end if;
  raise notice 'PASS: disconnecting School A does not affect School B';
end $$;
-- reconnect: same WABA can be re-used after removal
insert into whatsapp_business_accounts(school_id,waba_id) values('SCHA','1000000001');
do $$ begin raise notice 'PASS: removed mapping can be reconnected'; end $$;
-- TEST 5: expired credentials hold messages instead of failing them
update whatsapp_message_queue set status='processing' where school_id='SCHB' and status='queued';
select whatsapp_finish_message(id,'hold',null,'190','Token expired') from whatsapp_message_queue where school_id='SCHB' and status='processing';
do $$ begin
  if exists(select 1 from whatsapp_message_queue where school_id='SCHB' and status='failed' and last_error_code='190') then raise exception 'FAIL hold'; end if;
  if not exists(select 1 from whatsapp_message_queue where school_id='SCHB' and status='queued' and last_error_code='190' and next_attempt_at>now()+interval '20 minutes') then raise exception 'FAIL hold2'; end if;
  raise notice 'PASS: expired token keeps messages queued for after reconnection';
end $$;
-- scheduled automations run cleanly
select whatsapp_run_scheduled_automations();
reset role;
select 'ALL TESTS PASSED' as result;
