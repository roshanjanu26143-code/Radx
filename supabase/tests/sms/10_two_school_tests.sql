-- Two-school isolation and workflow tests for the SMS migration. Every check raises on failure.
\set QUIET on
\pset tuples_only on

insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'), ('00000000-0000-0000-0000-00000000000c');
insert into public.school_tenants values ('SCH-A','Alpha School','ALPHA','00000000-0000-0000-0000-00000000000a'),
                                       ('SCH-B','Beta School','BETA','00000000-0000-0000-0000-00000000000b');

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text,''), false); end $$;
create function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
create function pg_temp.fails(sql text, label text) returns void language plpgsql as $$
begin
 begin execute sql; exception when others then raise notice 'ok  % (%)', label, sqlerrm; return; end;
 raise exception 'FAIL: expected error: %', label;
end $$;
\set QUIET off
set client_min_messages = notice;

-- ---------- Setup: each school connects its OWN account (service role = Edge Function) ----------
set role service_role;
select public.sms_internal_store_credential('SCH-A','msg91','authkey-A-secret','••••cretA', false);
select public.sms_internal_store_credential('SCH-B','msg91','authkey-B-secret','••••cretB', false);
reset role;
select pg_temp.ok((select count(*) = 2 from vault.secrets where name like 'sms_cred_%'), 'credentials stored in Vault, one per school');
select pg_temp.ok((select status = 'setup_required' from public.sms_connections where school_id = 'SCH-A'), 'A status = setup_required after credentials');

-- School admins configure DLT + header
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.sms_save_dlt_entity('SCH-A', '{"principal_entity_name":"Alpha School Trust","principal_entity_id":"1201160000000000001"}');
select public.sms_save_sender_header('SCH-A', 'ALPHAS', 'service_implicit', '1205160000000000001', true);
select pg_temp.fails($$select public.sms_save_dlt_entity('SCH-B','{"principal_entity_name":"Hijack","principal_entity_id":"1201160000000000009"}')$$, 'A admin cannot write B DLT entity');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select public.sms_save_dlt_entity('SCH-B', '{"principal_entity_name":"Beta School Trust","principal_entity_id":"1201160000000000002"}');
select public.sms_save_sender_header('SCH-B', 'BETASC', 'service_implicit', '1205160000000000002', true);
reset role;
select pg_temp.ok((select status = 'dlt_verification_required' from public.sms_connections where school_id = 'SCH-A'), 'A waits for DLT template verification');

-- Provider sync (service role): approved templates; DLT body uses {#var#}
set role service_role;
select public.sms_internal_upsert_template('SCH-A','msg91','tplAbsentA', '{"name":"Absent alert","category":"attendance","body":"Dear Parent, {#var#} was absent on {#var#}. - Alpha","provider_vars":["var1","var2"],"dlt_template_id":"1207160000000000001","sender":"ALPHAS","approved":true,"status":"approved"}', false);
select public.sms_internal_upsert_template('SCH-A','msg91','tplAdmitA', '{"name":"Admission","category":"admission","body":"Welcome {#var#}. Admission no {#var#}. - Alpha","provider_vars":["var1","var2"],"dlt_template_id":"1207160000000000002","sender":"ALPHAS","approved":true,"status":"approved"}', false);
select public.sms_internal_upsert_template('SCH-A','msg91','tplPendingA', '{"name":"Pending","category":"finance","body":"Fee {#var#} due","provider_vars":["var1"],"sender":"ALPHAS","approved":false,"status":"pending"}', false);
select public.sms_internal_upsert_template('SCH-B','msg91','tplAbsentB', '{"name":"Absent B","category":"attendance","body":"{#var#} absent {#var#} - Beta","provider_vars":["var1","var2"],"dlt_template_id":"1207160000000000003","sender":"BETASC","approved":true,"status":"approved"}', false);
reset role;
select pg_temp.ok((select status = 'active' from public.sms_sender_headers where school_id = 'SCH-A' and header = 'ALPHAS'), 'header activated by an approved provider template');

-- Same live header cannot be used by another school
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select pg_temp.fails($$select public.sms_save_sender_header('SCH-B','ALPHAS','service_implicit',null,false)$$, 'B cannot register A''s active header');
reset role;

-- Map variables, test, activate (school A)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.sms_save_template_mapping('SCH-A', (select id from public.sms_templates where provider_template_id = 'tplAbsentA'), 'attendance', 'service_implicit', 'en',
 '[{"provider_var":"var1","source":"student_name"},{"provider_var":"var2","source":"attendance_date"}]');
select public.sms_save_template_mapping('SCH-A', (select id from public.sms_templates where provider_template_id = 'tplAdmitA'), 'admission', 'service_implicit', 'en',
 '[{"provider_var":"var1","source":"student_name"},{"provider_var":"var2","source":"admission_number"}]');
select pg_temp.fails($$select public.sms_save_template_mapping('SCH-A', (select id from public.sms_templates where provider_template_id = 'tplAbsentA'), 'attendance', 'service_implicit', 'en', '[{"provider_var":"var1","source":"student_name"}]')$$, 'mapping must cover every {#var#}');
select pg_temp.ok((select (public.sms_preview('SCH-A', (select id from public.sms_templates where provider_template_id = 'tplAbsentA'), '{"student_name":"Ravi Kumar","attendance_date":"15-Dec-2026"}')->>'text') = 'Dear Parent, Ravi Kumar was absent on 15-Dec-2026. - Alpha'), 'preview renders the exact DLT text');
select pg_temp.fails($$select public.sms_activate('SCH-A')$$, 'cannot activate before a successful test SMS');
select pg_temp.fails($$select public.sms_save_automation('SCH-A','attendance.absent',true,(select id from public.sms_templates where provider_template_id='tplAbsentA'),'primary_contact','{}')$$, 'cannot enable automation before activation');
reset role;
set role service_role;
select public.sms_internal_record_test('SCH-A', true, '{"provider_message_id":"t1"}');
select public.sms_internal_record_test('SCH-B', true, '{"provider_message_id":"t2"}');
reset role;
set role authenticated;
select pg_temp.ok(public.sms_activate('SCH-A') = 'connected', 'A activates after all checks');
select pg_temp.fails($$select public.sms_save_automation('SCH-A','finance.fee_due',true,(select id from public.sms_templates where provider_template_id='tplPendingA'),'primary_contact','{}')$$, 'unapproved template cannot be used');
select pg_temp.fails($$select public.sms_save_automation('SCH-A','finance.fee_due',true,(select id from public.sms_templates where provider_template_id='tplAbsentA'),'primary_contact','{}')$$, 'template category must match automation');
select public.sms_save_automation('SCH-A','attendance.absent',true,(select id from public.sms_templates where provider_template_id='tplAbsentA'),'primary_contact','{}');
select public.sms_save_automation('SCH-A','admission.confirmed',true,(select id from public.sms_templates where provider_template_id='tplAdmitA'),'all_parents','{}');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select public.sms_activate('SCH-B');
select public.sms_save_template_mapping('SCH-B', (select id from public.sms_templates where provider_template_id = 'tplAbsentB'), 'attendance', 'service_implicit', 'en',
 '[{"provider_var":"var1","source":"student_name"},{"provider_var":"var2","source":"attendance_date"}]');
select public.sms_save_automation('SCH-B','attendance.absent',true,(select id from public.sms_templates where provider_template_id='tplAbsentB'),'primary_contact','{}');
reset role;

-- ---------- Unauthorized staff (signed in, not the school Admin) ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
set role authenticated;
select pg_temp.fails($$select public.sms_save_automation('SCH-A','attendance.absent',false,null,'primary_contact','{}')$$, 'non-admin cannot change automations');
select pg_temp.fails($$select public.sms_get_overview('SCH-A')$$, 'non-admin cannot read overview');
select pg_temp.ok((select count(*) = 0 from public.sms_connections), 'non-admin sees no connection rows');
select pg_temp.fails($$select credential_secret_id from public.sms_provider_accounts$$, 'Vault id column not readable by API users');
select pg_temp.fails($$select public.sms_internal_get_credential('SCH-A')$$, 'internal credential RPC not callable by API users');
select pg_temp.fails($$insert into public.sms_message_logs(school_id,idempotency_key,provider,event_key,category,recipient_phone) values ('SCH-A','x','msg91','general.holiday','general','+919999999999')$$, 'no direct inserts into message logs');
reset role;
set role anon;
select pg_temp.fails($$select public.sms_get_overview('SCH-A')$$, 'anon cannot call admin RPCs');
reset role;

-- ---------- Acadamix events ----------
insert into public.school_people(school_id, person_id, record_type, full_name, details) values
 ('SCH-A','ADM-1','Student','Ravi Kumar','{"primary_contact":"Mother","father_mobile":"9876500001","mother_phone":"+91 98765 00002","joining_standard":"5","section":"A"}'),
 ('SCH-A','ADM-2','Student','Opted Out','{"primary_contact":"Father","father_phone":"9876500003"}'),
 ('SCH-B','BDM-1','Student','Beta Kid','{"primary_contact":"Father","father_phone":"9876500009"}');
select pg_temp.ok((select count(*) = 3 from public.sms_message_logs where school_id = 'SCH-A' and event_key = 'admission.confirmed'), 'admission (all_parents rule) queued 3 SMS for A');
select pg_temp.ok((select count(*) = 0 from public.sms_message_logs where school_id = 'SCH-B' and event_key like 'admission.%'), 'B had no admission automation, nothing queued');

-- Opt-out is enforced
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.sms_set_consent('SCH-A', '98765 00003', 'all', 'opted_out', 'Parent request');
reset role;

insert into public.school_attendance_sessions(id, school_id, attendance_date, session_code) values
 ('10000000-0000-0000-0000-000000000001','SCH-A','2026-12-15','FN'), ('10000000-0000-0000-0000-000000000002','SCH-B','2026-12-15','FN');
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) values
 ('SCH-A','10000000-0000-0000-0000-000000000001','ADM-1','ABSENT'),
 ('SCH-A','10000000-0000-0000-0000-000000000001','ADM-1','ABSENT'),   -- duplicate business event
 ('SCH-A','10000000-0000-0000-0000-000000000001','ADM-2','ABSENT'),
 ('SCH-B','10000000-0000-0000-0000-000000000002','BDM-1','ABSENT');
select pg_temp.ok((select count(*) = 1 from public.sms_message_logs where school_id = 'SCH-A' and event_key = 'attendance.absent' and student_person_id = 'ADM-1'), 'duplicate absent mark → one SMS');
select pg_temp.ok((select recipient_phone = '+919876500002' from public.sms_message_logs where school_id = 'SCH-A' and event_key = 'attendance.absent' and student_person_id = 'ADM-1'), 'primary_contact rule picks the Mother number only');
select pg_temp.ok((select rendered_text = 'Dear Parent, Ravi Kumar was absent on 15-Dec-2026. - Alpha' from public.sms_message_logs where school_id = 'SCH-A' and event_key = 'attendance.absent' and student_person_id = 'ADM-1'), 'rendered text matches DLT template');
select pg_temp.ok((select status = 'cancelled' and failure_reason like '%opted out%' from public.sms_message_logs where school_id = 'SCH-A' and student_person_id = 'ADM-2' and event_key = 'attendance.absent'), 'opted-out parent is not messaged');
select pg_temp.ok((select count(*) = 1 from public.sms_message_logs where school_id = 'SCH-B' and event_key = 'attendance.absent'), 'B absent alert queued in B only');

-- SMS failure never blocks attendance
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'simulated SMS outage'; end $$;
create trigger boom before insert on public.sms_message_logs for each row execute function pg_temp.boom();
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) values ('SCH-B','10000000-0000-0000-0000-000000000002','BDM-1','ABSENT');
select pg_temp.ok((select count(*) = 2 from public.school_attendance_marks where school_id = 'SCH-B'), 'attendance saved even though SMS insert failed');
drop trigger boom on public.sms_message_logs;

-- ---------- Admin read isolation ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.ok((select count(*) = 0 from public.sms_message_logs where school_id = 'SCH-B'), 'A cannot read B message history');
select pg_temp.ok((select count(*) = 0 from public.sms_templates where school_id = 'SCH-B'), 'A cannot read B templates');
select pg_temp.ok((select count(*) = 0 from public.sms_usage where school_id = 'SCH-B'), 'A cannot read B usage');
select pg_temp.ok((select count(*) > 0 from public.sms_message_logs), 'A can read own history');
select pg_temp.fails($$select public.sms_get_overview('SCH-B')$$, 'A cannot read B overview');
reset role;

-- ---------- Worker: claim, submit, delivery report, duplicate webhook, retries ----------
set role service_role;
select pg_temp.ok((select count(*) = 4 from public.sms_internal_claim(50, 'w1')), 'worker claims 4 due messages across both schools (opt-out cancelled one queued SMS)');
reset role;
select pg_temp.ok((select count(*) = 0 from public.sms_message_queue where locked_at is null), 'all claimed');

select pg_temp.ok((select count(*) = 4 from public.sms_message_logs where status = 'processing'), 'claimed messages are processing');
select public.sms_internal_finish(q.id, 'submitted', 'REQ-'||l.student_person_id||'-'||right(l.recipient_phone,4), null, null, '{"type":"success"}')
 from public.sms_message_queue q join public.sms_message_logs l on l.id = q.message_id where l.event_key = 'attendance.absent';
select pg_temp.ok((select count(*) = 2 from public.sms_message_logs where status = 'submitted'), 'two absent alerts submitted');
select pg_temp.ok((select submitted = 1 and credits = 1 from public.sms_usage where school_id = 'SCH-A'), 'A usage counts its own submission');

set role service_role;
select pg_temp.ok(public.sms_internal_apply_report('SCH-A','msg91','h1','{}','REQ-ADM-1-0002','919876500002','1','delivered',null,1,now()) = 'delivered', 'delivery report applied');
select pg_temp.ok(public.sms_internal_apply_report('SCH-A','msg91','h1','{}','REQ-ADM-1-0002','919876500002','1','delivered',null,1,now()) = 'duplicate', 'duplicate webhook event ignored');
select pg_temp.ok(public.sms_internal_apply_report('SCH-A','msg91','h2','{}','REQ-ADM-1-0002','919876500002','0','sent',null,null,now()) = 'delivered', 'late "sent" report does not move status backwards');
select pg_temp.ok(public.sms_internal_apply_report('SCH-A','msg91','h3','{}','REQ-BDM-1-0009','919876500009','1','delivered',null,1,now()) = 'unmatched', 'A webhook cannot update B message');
reset role;
select pg_temp.ok((select status = 'submitted' from public.sms_message_logs where provider_message_id = 'REQ-BDM-1-0009'), 'B message untouched');
select pg_temp.ok((select delivered = 1 from public.sms_usage where school_id = 'SCH-A'), 'A delivered counter = 1');

-- temporary failure → backoff; permanent → failed, no further retries
select public.sms_internal_finish(q.id, 'retry', null, 'HTTP 503', '503', null) from public.sms_message_queue q join public.sms_message_logs l on l.id = q.message_id
 where l.event_key = 'admission.confirmed' and l.recipient_phone = '+919876500001';
select pg_temp.ok((select next_attempt_at > now() + interval '1 minute' and locked_at is null from public.sms_message_queue q join public.sms_message_logs l on l.id = q.message_id
 where l.recipient_phone = '+919876500001' and l.event_key = 'admission.confirmed'), 'temporary failure scheduled with backoff');
select public.sms_internal_finish(q.id, 'failed', null, 'Invalid template', 'TEMPLATE', null) from public.sms_message_queue q join public.sms_message_logs l on l.id = q.message_id
 where l.event_key = 'admission.confirmed' and l.recipient_phone = '+919876500002';
select pg_temp.ok((select status = 'failed' and is_permanent_failure from public.sms_message_logs where event_key = 'admission.confirmed' and recipient_phone = '+919876500002'), 'permanent failure stops retries');
update public.sms_message_queue set attempts = max_attempts where message_id in (select id from public.sms_message_logs where recipient_phone = '+919876500001' and event_key = 'admission.confirmed');
select public.sms_internal_finish(q.id, 'retry', null, 'HTTP 503', '503', null) from public.sms_message_queue q join public.sms_message_logs l on l.id = q.message_id
 where l.event_key = 'admission.confirmed' and l.recipient_phone = '+919876500001';
select pg_temp.ok((select status = 'failed' from public.sms_message_logs where event_key = 'admission.confirmed' and recipient_phone = '+919876500001'), 'retries stop at max attempts');

-- connection outage → message held (not lost)
insert into public.school_attendance_sessions(id, school_id, attendance_date, session_code) values ('10000000-0000-0000-0000-000000000003','SCH-B','2026-12-16','FN');
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) values ('SCH-B','10000000-0000-0000-0000-000000000003','BDM-1','ABSENT');
set role service_role;
select count(*) from public.sms_internal_claim(50, 'w2');
reset role;
select public.sms_internal_finish(q.id, 'hold', null, 'Connection expired', null, null) from public.sms_message_queue q;
select pg_temp.ok((select count(*) = 1 and bool_and(held_since is not null) from public.sms_message_queue), 'held message stays queued during outage');

-- ---------- Disconnect A does not affect B ----------
set role service_role;
select public.sms_internal_disconnect('SCH-A', '00000000-0000-0000-0000-00000000000a');
reset role;
select pg_temp.ok((select status = 'disconnected' from public.sms_connections where school_id = 'SCH-A'), 'A disconnected');
select pg_temp.ok((select count(*) = 0 from vault.secrets where name = 'sms_cred_SCH-A_msg91'), 'A credential deleted from Vault');
select pg_temp.ok((select count(*) = 1 from vault.secrets where name = 'sms_cred_SCH-B_msg91'), 'B credential kept');
select pg_temp.ok((select status = 'connected' from public.sms_connections where school_id = 'SCH-B'), 'B still connected');
select pg_temp.ok((select count(*) = 0 from public.sms_automations where school_id = 'SCH-A' and enabled), 'A automations disabled');
select pg_temp.ok((select bool_and(enabled) from public.sms_automations where school_id = 'SCH-B'), 'B automations unchanged');
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) values ('SCH-A','10000000-0000-0000-0000-000000000001','ADM-1','PRESENT');
update public.school_attendance_marks set attendance_status = 'ABSENT' where school_id = 'SCH-A' and attendance_status = 'PRESENT';
select pg_temp.ok((select count(*) = 0 from public.sms_message_queue where school_id = 'SCH-A'), 'disconnected school queues nothing');

-- ---------- Announcement SMS routed to the school connector, not the shared sender ----------
insert into public.school_announcements(id, school_id, title) values ('20000000-0000-0000-0000-000000000001','SCH-B','Holiday on Friday');
insert into public.school_announcement_deliveries(school_id, announcement_id, student_person_id, recipient_name, recipient_phone, channel)
 values ('SCH-B','20000000-0000-0000-0000-000000000001','BDM-1','Father','+919876500009','sms');
select pg_temp.ok((select status = 'skipped' and last_error like '%automation is off%' from public.school_announcement_deliveries), 'circular SMS not sent when Circulars automation is off (and never via shared sender)');

-- ---------- Expected cron/secret objects ----------
select pg_temp.ok((select count(*) = 2 from cron.job where jobname like 'radx-sms-%'), 'cron jobs registered');
select pg_temp.ok((select count(*) = 1 from vault.secrets where name = 'sms_worker_secret'), 'worker secret in Vault');
set role service_role;
select pg_temp.ok(not public.sms_internal_check_worker_secret('wrong'), 'wrong worker secret rejected');
reset role;

-- ---------- Finance, exam, scheduled fee reminder and manual broadcast (school B) ----------
set role service_role;
select public.sms_internal_upsert_template('SCH-B','msg91','tplPaidB', '{"name":"Paid","category":"finance","body":"Received {#var#} receipt {#var#} - Beta","provider_vars":["var1","var2"],"sender":"BETASC","approved":true}', false);
select public.sms_internal_upsert_template('SCH-B','msg91','tplDueB', '{"name":"Due","category":"finance","body":"{#var#} of {#var#} due {#var#} - Beta","provider_vars":["var1","var2","var3"],"sender":"BETASC","approved":true}', false);
select public.sms_internal_upsert_template('SCH-B','msg91','tplExamB', '{"name":"Exam","category":"academic","body":"{#var#} starts {#var#} - Beta","provider_vars":["var1","var2"],"sender":"BETASC","approved":true}', false);
select public.sms_internal_upsert_template('SCH-B','msg91','tplHolB', '{"name":"Holiday","category":"general","body":"School closed on {#var#} - Beta","provider_vars":["var1"],"sender":"BETASC","approved":true}', false);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select public.sms_save_template_mapping('SCH-B',(select id from public.sms_templates where provider_template_id='tplPaidB'),'finance','service_implicit','en','[{"provider_var":"var1","source":"paid_amount"},{"provider_var":"var2","source":"receipt_number"}]');
select public.sms_save_template_mapping('SCH-B',(select id from public.sms_templates where provider_template_id='tplDueB'),'finance','service_implicit','en','[{"provider_var":"var1","source":"fee_amount"},{"provider_var":"var2","source":"fee_name"},{"provider_var":"var3","source":"due_date"}]');
select public.sms_save_template_mapping('SCH-B',(select id from public.sms_templates where provider_template_id='tplExamB'),'academic','service_implicit','en','[{"provider_var":"var1","source":"exam_name"},{"provider_var":"var2","source":"exam_date"}]');
select public.sms_save_template_mapping('SCH-B',(select id from public.sms_templates where provider_template_id='tplHolB'),'general','service_implicit','en','[{"provider_var":"var1","source":"holiday_date"}]');
select public.sms_save_automation('SCH-B','finance.payment_confirmation',true,(select id from public.sms_templates where provider_template_id='tplPaidB'),'primary_contact','{}');
select public.sms_save_automation('SCH-B','finance.fee_due',true,(select id from public.sms_templates where provider_template_id='tplDueB'),'primary_contact',
 jsonb_build_object('days_before',3,'send_hour', greatest(9, least(20, extract(hour from now() at time zone 'Asia/Kolkata')::int))));
select public.sms_save_automation('SCH-B','academic.exam_timetable',true,(select id from public.sms_templates where provider_template_id='tplExamB'),'primary_contact','{}');
select public.sms_save_automation('SCH-B','general.holiday',true,(select id from public.sms_templates where provider_template_id='tplHolB'),'primary_contact','{}');
select pg_temp.fails($$select public.sms_save_automation('SCH-B','finance.fee_due',true,(select id from public.sms_templates where provider_template_id='tplDueB'),'primary_contact','{"send_hour":23}')$$, 'night sending hours rejected');
select pg_temp.ok(public.sms_send_broadcast('SCH-B','general.holiday',null,null,'{"holiday_date":"25-Dec-2026"}') = 1, 'manual holiday broadcast queued for B students');
select pg_temp.fails($$select public.sms_send_broadcast('SCH-B','general.holiday',null,null,'{"holiday_date":"26-Dec-2026"}')$$, 'broadcast rate limit');
select pg_temp.fails($$select public.sms_send_broadcast('SCH-B','attendance.absent',null,null,'{}')$$, 'trigger automations cannot be broadcast manually');
reset role;
select pg_temp.ok((select rendered_text = 'School closed on 25-Dec-2026 - Beta' from public.sms_message_logs where event_key = 'general.holiday'), 'broadcast text rendered');

insert into public.school_fee_structures(id, school_id, standard_name, fee_name, amount, due_date) values ('30000000-0000-0000-0000-000000000001','SCH-B','5','Term 2',4500,(now() at time zone 'Asia/Kolkata')::date + 3);
update public.school_people set details = details || '{"joining_standard":"5","section":"A"}' where person_id = 'BDM-1';
insert into public.school_fee_payments(school_id, fee_structure_id, student_person_id, receipt_number, paid_amount, paid_on) values ('SCH-B',null,'BDM-1','RC-77',1200,'2026-12-15');
select pg_temp.ok((select rendered_text = 'Received Rs.1200.00 receipt RC-77 - Beta' from public.sms_message_logs where event_key = 'finance.payment_confirmation'), 'payment confirmation queued with receipt');
select pg_temp.ok(public.sms_run_scheduled_automations() = 1, 'fee due reminder queued by the scheduler');
select pg_temp.ok(public.sms_run_scheduled_automations() = 0, 'scheduler is idempotent within the day');
select pg_temp.ok((select rendered_text like 'Rs.4500.00 of Term 2 due %' from public.sms_message_logs where event_key = 'finance.fee_due'), 'fee due text rendered');
insert into public.school_exam_schedules(school_id, academic_year, exam_name, standard_name, subject_name, exam_date, is_published) values
 ('SCH-B','2026-27','Half Yearly','5','Maths','2027-01-05',true), ('SCH-B','2026-27','Half Yearly','5','Science','2027-01-06',true);
select pg_temp.ok((select count(*) = 1 from public.sms_message_logs where event_key = 'academic.exam_timetable'), 'one exam timetable SMS per student, not per subject');
select pg_temp.ok((select (u.queued >= 5) from public.sms_usage u where u.school_id = 'SCH-B'), 'B usage tracked separately');
\echo ALL SMS TESTS PASSED
