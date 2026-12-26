\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
create function pg_temp.ok(p boolean, l text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', l; end if; raise warning 'ok %', l; end; $$;
create function pg_temp.err(p_sql text, p_like text, l text) returns void language plpgsql as $$ begin
 begin execute p_sql; exception when others then if sqlerrm like p_like then raise warning 'ok %', l; return; end if; raise exception 'FAIL % (got: %)', l, sqlerrm; end;
 raise exception 'FAIL % (no error)', l; end; $$;
create function pg_temp.act(p_uid text, p_admin boolean default false) returns void language plpgsql as $$ begin
 perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'aal', 'aal2', 'role', 'authenticated')::text end, false);
 perform set_config('request.headers', case when p_admin then json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text else '{}' end, false); end; $$;
grant execute on all functions in schema pg_temp to public;
\set A '''00000000-0000-0000-0000-0000000000a1'''
\set B '''00000000-0000-0000-0000-0000000000b1'''
\set OWNER '''00000000-0000-0000-0000-0000000000f1'''
\set BILLING '''00000000-0000-0000-0000-0000000000f2'''
insert into auth.users(id, email) values (:A,'a@school.test'),(:B,'b@school.test'),(:OWNER,'owner@radx.test'),(:BILLING,'billing@radx.test'),('00000000-0000-0000-0000-0000000000c1','c@school.test');
insert into auth.mfa_factors(user_id, status) values (:OWNER,'verified'),(:BILLING,'verified');
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values (:OWNER,'owner@radx.test','Owner','super_owner',false),(:BILLING,'billing@radx.test','Bill','billing_admin',false);

-- Existing schools ---------------------------------------------------------
select pg_temp.ok(not exists (select 1 from old_snapshot o join school_tenants t using (school_id) where (t.plan_code,t.plan_status,t.trial_started_at,t.trial_ends_at,t.subscription_ends_at) is distinct from (o.plan_code,o.plan_status,o.trial_started_at,o.trial_ends_at,o.subscription_ends_at)), 'existing schools keep plan, status and dates');
select pg_temp.ok((select bool_and(enforcement = 'monitor') and count(*) = 3 from school_subscriptions where school_id like 'OLD%'), 'existing schools start in monitor mode');
select pg_temp.act('00000000-0000-0000-0000-0000000000e3'); set role authenticated;
insert into school_people(school_id, person_id, record_type, full_name) values ('OLD3','X1','Student','x');
reset role;
select pg_temp.ok(exists (select 1 from subscription_events where school_id = 'OLD3' and event_type = 'monitor.would_block'), 'monitor mode records but does not block');

-- Trial creation -----------------------------------------------------------
select pg_temp.act(null);
insert into school_tenants(school_id, school_name, admin_user_id, admin_email, state) values ('SA','School A',:A,'a@school.test','Tamil Nadu'),('SB','School B',:B,'b@school.test','Kerala'),('SC','Race School','00000000-0000-0000-0000-0000000000c1','c@school.test','Kerala');
select pg_temp.ok((select status = 'trial' and enforcement = 'enforce' and trial_ends_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour' from school_subscriptions where school_id = 'SA'), 'registration starts a 14 day trial');
select pg_temp.ok((select plan_code = 'BASIC' and plan_status = 'trial' and trial_ends_at is not null from school_tenants where school_id = 'SA'), 'existing school record shows the same trial');
select pg_temp.ok(exists (select 1 from billing_notifications where school_id = 'SA' and kind = 'trial_started'), 'trial started notification');

-- Isolation and manipulation ----------------------------------------------
select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$select get_school_subscription('SB')$$, '%Only the school Admin%', 'school A cannot open school B subscription');
select pg_temp.err($$select get_school_entitlements('SB')$$, '%do not have access%', 'school A cannot read school B entitlements');
select pg_temp.err($$select calculate_subscription_price('SB','PRO','monthly')$$, '%Only the school Admin%', 'school A cannot price school B');
select pg_temp.err($$update school_subscriptions set status = 'active'$$, '%permission denied%', 'school cannot write its subscription');
select pg_temp.err($$insert into custom_school_entitlements(school_id, limit_key, limit_mode, limit_value, reason) values ('SA','students','set',99999,'x')$$, '%permission denied%', 'school cannot raise its own limit');
select pg_temp.err($$select * from subscription_plan_prices$$, '%permission denied%', 'school cannot reach price tables');
select pg_temp.err($$update school_tenants set plan_code = 'PREMIUM', plan_status = 'active'$$, '%permission denied%', 'school cannot change the plan on its record');
select pg_temp.err($$select sub_internal_settle('x','y',1,'INR','upi')$$, '%permission denied%', 'school cannot call the payment settlement');
select pg_temp.err($$select sub_internal_create_attempt('SA', auth.uid(), 'PRO','monthly',null,null)$$, '%permission denied%', 'school cannot create payment records directly');
select pg_temp.err($$select private.sub_start_trial('SA')$$, '%permission denied%', 'school cannot restart a trial');
select pg_temp.err($$select cc_sub_plan_action('publish','{"code":"PRO"}','try to publish')$$, 'gateway_required', 'school cannot use Super Admin functions');
select pg_temp.ok(jsonb_array_length(get_published_plans('SA')->'plans') = 4, 'published plans come from the database, trial plan is not for sale');
-- Feature and limit enforcement in trial
select pg_temp.err($$insert into school_design_projects(school_id) values ('SA')$$, '%School Design workspace is not included%', 'locked School Design refused by the database');
select pg_temp.err($$insert into school_exam_seat_assignments(school_id) values ('SA')$$, '%not included%', 'locked exam seating refused by the database');
select pg_temp.err($$insert into sms_connections(school_id,status) values ('SA','x')$$, '%SMS connector is not included%', 'locked SMS connector refused');
insert into school_people(school_id, person_id, record_type, full_name) select 'SA','S'||g,'Student','s' from generate_series(1,199) g;
select pg_temp.err($$insert into school_people(school_id, person_id, record_type) values ('SA','S200','Student'),('SA','S201','Student')$$, '%Limit reached: active students%allows 200 and 200%', 'student 201 refused inside one bulk insert');
insert into school_people(school_id, person_id, record_type) values ('SA','S200','Student');
select pg_temp.err($$insert into school_people(school_id, person_id, record_type) values ('SA','S201','Student')$$, '%Limit reached%', 'student 201 refused');
update school_people set details = '{"status":"Transferred"}' where school_id = 'SA' and person_id = 'S1';
insert into school_people(school_id, person_id, record_type) values ('SA','S201','Student');
select pg_temp.err($$update school_people set details = '{}' where school_id = 'SA' and person_id = 'S1'$$, '%Limit reached%', 'a transferred student cannot be reactivated over the limit');
update school_people set full_name = 'renamed' where school_id = 'SA' and person_id = 'S2';
select pg_temp.ok((select count(*) = 201 from school_people where school_id = 'SA'), 'records stay and can be edited at the limit');
select pg_temp.ok((check_student_limit('SA')->>'allowed')::boolean = false, 'check_student_limit reports the limit');
insert into storage.objects(bucket_id, name, metadata) values ('school-person-documents','SA/f1','{"size":1073741000}');
select pg_temp.err($$insert into storage.objects(bucket_id, name, metadata) values ('school-person-documents','SA/f2','{"size":5000}')$$, '%row-level security%', 'upload over the storage allowance refused');
select pg_temp.err($$insert into storage.objects(bucket_id, name, metadata) values ('school-person-documents','SB/f2','{"size":5}')$$, '%row-level security%', 'upload into another school refused');
reset role;
delete from storage.objects;
-- AI
select pg_temp.ok((ai_internal_check_quota('SA', :A)->>'allowed')::boolean, 'trial AI allowance works');
insert into ai_usage_logs(school_id, request_kind, status, input_tokens, output_tokens) select 'SA','chat','success',10,10 from generate_series(1,50);
select pg_temp.ok(ai_internal_check_quota('SA', :A)->>'reason' = 'plan_allowance_used', 'AI stops when the allowance is used');
-- Staff logins
do $$ begin
 for i in 1..10 loop insert into school_user_roles(school_id, email, role) values ('SA','u'||i||'@x.test','Staff'); end loop; end $$;
select pg_temp.act(:A);
select pg_temp.err($$insert into school_user_roles(school_id, email, role) values ('SA','u11@x.test','Staff')$$, '%Limit reached: staff logins%', 'staff login limit');

-- Super Admin permissions --------------------------------------------------
select pg_temp.act(:A, true); set role authenticated;
select pg_temp.err($$select cc_sub_overview()$$, 'not_platform_admin', 'school Admin is not a platform administrator'); reset role;
select pg_temp.act(:BILLING, true); set role authenticated;
select pg_temp.err($$select cc_sub_plan_action('publish','{"code":"PRO"}','try to publish')$$, 'forbidden:subscriptions.manage', 'billing administrator cannot change packages');
select pg_temp.err($$select cc_sub_settings_update('{"grace_days":60}','try settings')$$, 'forbidden:subscriptions.manage', 'billing administrator cannot change global rules');
select pg_temp.ok((cc_sub_overview()->'recurring'->>'mrr_paise')::bigint = 0 and (cc_sub_overview()->'collected'->>'gross_paise')::bigint = 0, 'no revenue is shown before any payment'); reset role;

-- Purchase -----------------------------------------------------------------
select pg_temp.act(:A); set role authenticated;
select pg_temp.ok((calculate_subscription_price('SA','PRO','monthly')->>'total_paise')::bigint = 349900, 'price comes from the published version, no GST while GST is off');
select pg_temp.err($$select calculate_subscription_price('SA','PRO','quarterly')$$, '%not available%', 'disabled billing period refused');
select pg_temp.err($$select calculate_subscription_price('SA','BASIC','monthly')$$, '%not available%', 'trial plan cannot be bought');
select pg_temp.err($$select calculate_subscription_price('SA','PRO','monthly','[{"code":"AI_EXTRA","quantity":1}]')$$, '%not available with the Pro plan%', 'add-on eligibility');
select pg_temp.err($$select calculate_subscription_price('SA','PRO','monthly','[{"code":"STORAGE_25GB","quantity":-5}]')$$, '%Quantity%', 'negative quantity refused');
select save_billing_profile('SA','{"legal_name":"School A Trust","address":"12 Main Road, Ambur","state":"Tamil Nadu","pincode":"635802"}'); reset role;
select pg_temp.act(:OWNER, true); set role authenticated;
select pg_temp.err($$select cc_sub_settings_update('{"gst_enabled":true}','turn on gst')$$, '%check constraint%', 'GST cannot be charged without a GSTIN');
select cc_sub_settings_update('{"gst_enabled":true,"seller_gstin":"33ABCDE1234F1Z5","seller_state":"Tamil Nadu","seller_address":"1 RADX Street, Chennai"}','turn on gst') \gset
reset role;
set role service_role;
select sub_internal_create_attempt('SA', :A, 'PRO', 'monthly', '[{"code":"STORAGE_25GB","quantity":2}]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_1');
reset role;
select pg_temp.ok((:'att'::jsonb->>'amount_paise')::bigint = round((349900+99800)*1.18), 'plan + 2 storage packs + 18% GST');
select pg_temp.ok(:'att'::jsonb->'quote'->'tax'->>'cgst_paise' = '40473' and :'att'::jsonb->'quote'->'tax'->>'igst_paise' = '0', 'same state: CGST and SGST');
select pg_temp.err(format($$select sub_internal_create_attempt('SA', %L, 'PRO','monthly',null,null)$$, :B), '%Only the school Admin%', 'another user cannot start a checkout for school A');
set role service_role;
select pg_temp.ok(sub_internal_payment_failed('order_1','pay_0',530646,'INR','Bank declined')->>'result' = 'recorded', 'failed payment recorded');
select pg_temp.ok((select status from school_subscriptions where school_id = 'SA') = 'trial', 'failed payment activates nothing');
select pg_temp.ok(sub_internal_settle('order_1','pay_1',100,'INR','upi')->>'result' = 'amount_mismatch', 'wrong amount is not accepted');
select pg_temp.ok((select status from school_subscriptions where school_id = 'SA') = 'trial', 'wrong amount activates nothing');
select sub_internal_create_attempt('SA', :A, 'PRO', 'monthly', '[{"code":"STORAGE_25GB","quantity":2}]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_2');
select pg_temp.ok(sub_internal_settle('order_2','pay_2',530646,'INR','upi')->>'result' = 'activated', 'verified payment activates the plan');
select pg_temp.ok(sub_internal_settle('order_2','pay_2',530646,'INR','upi')->>'result' = 'already_processed', 'same payment twice changes nothing');
select pg_temp.ok(sub_internal_settle('order_2','pay_2b',530646,'INR','upi')->>'result' = 'duplicate_payment', 'second payment for one order is flagged for review');
select pg_temp.ok(sub_internal_payment_failed('order_2','pay_2','530646','INR','late failure')->>'result' = 'already_processed' and (select status from platform_payments where provider_payment_id = 'pay_2') = 'captured', 'late failed event cannot undo a captured payment');
select pg_temp.ok(sub_internal_settle('order_x','pay_9',1,'INR','upi')->>'result' = 'unknown_order', 'unknown order');
reset role;
select pg_temp.ok((select count(*) from subscription_invoices where school_id = 'SA') = 1, 'one invoice for one payment');
select pg_temp.ok((select invoice_no ~ '^RADX/[0-9]{2}-[0-9]{2}/00001$' and total_paise = 530646 and taxable_paise = 449700 from subscription_invoices where school_id = 'SA'), 'invoice number and tax breakdown');
select pg_temp.ok((select status = 'active' and price_paise = 349900 and billing_basis = 'paid' and current_period_end > now() + interval '40 days' from school_subscriptions where school_id = 'SA'), 'paid month starts after the trial days that were left');
select pg_temp.ok((select plan_code = 'PRO' and plan_status = 'active' from school_tenants where school_id = 'SA'), 'school record follows the subscription');
select pg_temp.ok((private.sub_entitlements('SA')->'limits'->'storage_bytes'->>'value')::bigint = 16106127360 + 2 * 26843545600, 'storage add-on raises the allowance');
select pg_temp.err($$update subscription_invoices set total_paise = 1$$, '%permanent record%', 'invoices cannot be changed');
select pg_temp.err($$delete from subscription_events$$, '%permanent record%', 'history cannot be deleted');
select pg_temp.act(:A); set role authenticated;
insert into sms_connections(school_id,status) values ('SA','connected');
select pg_temp.err($$insert into school_design_projects(school_id) values ('SA')$$, '%not included%', 'Pro does not open School Design');
insert into school_people(school_id, person_id, record_type) values ('SA','S300','Student');
reset role;
select pg_temp.ok(ai_internal_check_quota('SA', :A)->>'reason' = 'plan_not_included', 'Pro has no AI');

-- Versions -----------------------------------------------------------------
select pg_temp.act(:OWNER, true); set role authenticated;
select cc_sub_plan_action('save_draft', '{"code":"PRO","doc":{"change_note":"new price","prices":[{"billing_interval":"monthly","is_enabled":true,"amount_paise":399900},{"billing_interval":"yearly","is_enabled":true,"amount_paise":3999000,"discount_bp":1000}],"features":{"connectors.sms":false},"limits":{"students":900,"sms_month":null}}}','raise the price') \gset
reset role;
select pg_temp.ok((select (private.sub_plan_card(p, null)->'prices'->0->>'net_paise')::bigint = 349900 from subscription_plans p where code = 'PRO'), 'a draft changes nothing for customers');
set role authenticated;
select cc_sub_plan_action('publish','{"code":"PRO"}','raise the price') \gset
reset role;
select pg_temp.ok((select (private.sub_plan_card(p, null)->'prices'->0->>'net_paise')::bigint = 399900 from subscription_plans p where code = 'PRO'), 'new customers see the new version');
select pg_temp.ok((private.sub_plan_price('SB',(select current_version_id from subscription_plans where code='PRO'),'yearly')->>'net_paise')::bigint = 3599100, 'package discount percent');
select pg_temp.ok((select v.version_no = 1 and s.price_paise = 349900 from school_subscriptions s join subscription_plan_versions v on v.id = s.plan_version_id where school_id = 'SA') and private.sub_entitlements('SA')->'features'->>'connectors.sms' = 'true', 'existing customer keeps price and features');
select pg_temp.ok((private.sub_quote('SA','PRO','monthly','[]',null,true)->>'subtotal_paise')::bigint = 349900, 'renewal uses the agreed version');
select pg_temp.err($$update subscription_plan_prices set amount_paise = 1 where version_id = (select current_version_id from subscription_plans where code = 'PRO')$$, '%cannot be changed%', 'published prices cannot be edited in place');
select pg_temp.err($$update subscription_plan_versions set name = 'x y' where status = 'published'$$, '%cannot be changed%', 'published versions cannot be edited in place');
select pg_temp.ok((select count(*) from subscription_price_history where item_code = 'PRO' and version_no = 2) = 2, 'price history written');
set role authenticated;
select cc_sub_plan_action('migrate','{"code":"PRO","mode":"at_renewal"}','announce the change') \gset
reset role;
select pg_temp.ok((select pending_source = 'radx' and price_paise = 349900 from school_subscriptions where school_id = 'SA') and exists (select 1 from billing_notifications where school_id = 'SA' and kind = 'price_change'), 'a change for existing schools is announced and waits for renewal');
select pg_temp.ok((select private.sub_quote('SA','PRO','monthly','[]',null,true)->>'version_no') = '2', 'renewal after the notice period uses the new version');
update subscription_settings set price_change_notice_days = 90;
update school_subscriptions set pending_not_before = now() + interval '90 days' where school_id = 'SA';
select pg_temp.ok((select private.sub_quote('SA','PRO','monthly','[]',null,true)->>'version_no') = '1', 'renewal inside the notice period keeps the old price');
-- Create, publish, archive
select pg_temp.act(:OWNER, true); set role authenticated;
select cc_sub_plan_action('create','{"new_code":"GOLD","name":"Gold"}','new package') \gset
select pg_temp.err($$select cc_sub_plan_action('publish','{"code":"GOLD"}','publish too early')$$, '%billing period%', 'a package without a price cannot be published');
select cc_sub_plan_action('save_draft','{"code":"GOLD","doc":{"prices":[{"billing_interval":"quarterly","is_enabled":true,"amount_paise":900000,"promo_amount_paise":700000,"promo_starts_at":"2020-01-01","promo_ends_at":"2099-01-01"}],"features":{"admission.students":true},"limits":{"students":50}}}','price it') \gset
select cc_sub_plan_action('publish','{"code":"GOLD"}','publish it') \gset
select cc_sub_plan_action('duplicate','{"code":"GOLD","new_code":"GOLD2"}','copy it') \gset
select pg_temp.err($$select cc_sub_plan_action('save_draft','{"code":"GOLD","doc":{"price":5}}','bad field')$$, '%Unknown package field%', 'unknown fields refused');
select pg_temp.err($$select cc_sub_plan_action('publish','{"code":"GOLD"}','')$$, '%reason%', 'a reason is required');
reset role;
select pg_temp.act(:B); set role authenticated;
select pg_temp.ok((calculate_subscription_price('SB','GOLD','quarterly')->'lines'->0->>'amount_paise')::bigint = 900000 and (calculate_subscription_price('SB','GOLD','quarterly')->>'taxable_paise')::bigint = 700000, 'new package sells without a deployment, promotional price applied');
select pg_temp.ok((calculate_subscription_price('SB','GOLD','quarterly')->'tax'->>'igst_paise')::bigint = 126000, 'other state: IGST');
reset role; select pg_temp.act(:OWNER, true); set role authenticated;
select cc_sub_plan_action('archive','{"code":"GOLD"}','stop selling') \gset
select pg_temp.err($$select cc_sub_plan_action('archive','{"code":"BASIC"}','stop trial')$$, '%used for free trials%', 'the trial package in use cannot be archived');
reset role; select pg_temp.act(:B); set role authenticated;
select pg_temp.err($$select calculate_subscription_price('SB','GOLD','quarterly')$$, '%not available%', 'archived package cannot be bought');
reset role;

-- Upgrade, proration, downgrade, renewal ------------------------------------
update school_subscriptions set current_period_start = now() - interval '15 days', current_period_end = now() + interval '15 days', pending_plan_id = null, pending_version_id = null, pending_source = null, pending_not_before = null where school_id = 'SA';
select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$select calculate_subscription_price('SA','STARTER','monthly')$$, '%smaller plan%', 'downgrade is not immediate');
select calculate_subscription_price('SA','PREMIUM','monthly','[]') as q \gset
select pg_temp.ok(:'q'::jsonb->>'kind' = 'upgrade' and (:'q'::jsonb->>'credit_paise')::bigint between 224840 and 224850, 'upgrade credits the unused half of the paid period');
reset role; set role service_role;
select sub_internal_create_attempt('SA', :A, 'PREMIUM', 'monthly', '[]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_3');
select sub_internal_create_attempt('SA', :A, 'PREMIUM', 'yearly', '[]', null) as att2 \gset
select sub_internal_attach_order((:'att2'::jsonb->>'attempt_id')::uuid, 'order_4');
select pg_temp.ok(sub_internal_settle('order_3','pay_3',(:'att'::jsonb->>'amount_paise')::bigint,'INR','card')->>'result' = 'activated', 'upgrade paid');
select pg_temp.ok(sub_internal_settle('order_4','pay_4',(:'att2'::jsonb->>'amount_paise')::bigint,'INR','card')->>'result' = 'outdated_order', 'an old open checkout paid later is flagged, not applied');
reset role; select pg_temp.act(:A); set role authenticated;
insert into school_design_projects(school_id) values ('SA'); insert into school_exam_seat_assignments(school_id) values ('SA');
select pg_temp.ok(true, 'Premium opens School Design and exam seating');
select schedule_plan_change('SA','STARTER','yearly') \gset
reset role;
select pg_temp.ok((select p.code = 'PREMIUM' from school_subscriptions s join subscription_plans p on p.id = s.plan_id where school_id = 'SA'), 'scheduled downgrade changes nothing today');
update school_subscriptions set current_period_start = now() - interval '27 days', current_period_end = now() + interval '3 days' where school_id = 'SA';
select private.sub_run_lifecycle() \gset
select pg_temp.ok(exists (select 1 from billing_notifications where school_id = 'SA' and kind = 'renewal_approaching'), 'renewal reminder');
set role service_role;
select sub_internal_create_attempt('SA', :A, 'STARTER', 'yearly', '[]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_5');
select pg_temp.ok(:'att'::jsonb->'quote'->>'kind' = 'renewal' and jsonb_array_length(:'att'::jsonb->'quote'->'warnings') = 0, 'paying for the smaller plan early is a renewal');
select sub_internal_settle('order_5','pay_5',(:'att'::jsonb->>'amount_paise')::bigint,'INR','upi') \gset
reset role;
select pg_temp.ok((select p.code = 'PREMIUM' and next_attempt_id is not null from school_subscriptions s join subscription_plans p on p.id = s.plan_id where school_id = 'SA'), 'the current plan runs to its end');
update school_subscriptions set current_period_end = now() - interval '1 minute' where school_id = 'SA';
select private.sub_run_lifecycle() \gset
select pg_temp.ok((select p.code = 'STARTER' and s.status = 'active' and s.next_attempt_id is null from school_subscriptions s join subscription_plans p on p.id = s.plan_id where school_id = 'SA') and exists (select 1 from plan_change_history where school_id = 'SA' and change_type = 'downgrade'), 'downgrade applied at renewal');
select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$update school_design_projects set design = '{"a":1}' where school_id = 'SA'$$, '%not included%', 'design is locked after the downgrade');
select pg_temp.ok((select count(*) = 1 from school_design_projects where school_id = 'SA'), 'the saved design is kept and readable');
-- Cancellation, grace, expiry, reactivation
select set_subscription_cancellation('SA', true, 'testing') \gset
select pg_temp.ok(get_school_entitlements('SA')->>'status' = 'cancellation_scheduled' and (get_school_entitlements('SA')->>'can_write')::boolean, 'cancellation keeps access until the end');
select set_subscription_cancellation('SA', false) \gset
reset role;
update school_subscriptions set current_period_start = now() - interval '40 days', current_period_end = now() - interval '2 days' where school_id = 'SA';
select pg_temp.ok(private.sub_entitlements('SA')->>'status' = 'grace_period' and (private.sub_entitlements('SA')->>'can_write')::boolean, 'grace period keeps working, even before the job runs');
update school_subscriptions set current_period_end = now() - interval '20 days' where school_id = 'SA';
select private.sub_run_lifecycle() \gset
select pg_temp.ok((select status from school_subscriptions where school_id = 'SA') = 'expired', 'subscription expires after the grace period');
select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$insert into school_fee_payments(school_id, amount) values ('SA', 5)$$, '%subscription has ended%', 'expired school is read only');
select pg_temp.ok((select count(*) > 200 from school_people where school_id = 'SA'), 'expired school keeps and reads its data');
reset role; select pg_temp.act(null);
insert into school_fee_payments(school_id, amount) values ('SA', 1);
select pg_temp.ok(true, 'scheduled database jobs are not stopped by one expired school');
set role service_role;
select sub_internal_create_attempt('SA', :A, 'STARTER', 'monthly', '[]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_6');
select pg_temp.ok(sub_internal_settle('order_6','pay_6',(:'att'::jsonb->>'amount_paise')::bigint,'INR','upi')->>'result' = 'activated', 'payment after expiry');
select pg_temp.ok((select status from school_subscriptions where school_id = 'SA') = 'active', 'reactivation after expiry');
-- Refund
select pg_temp.ok(sub_internal_refund_update('pay_6','rfnd_1',50000,'processed')->>'result' = 'processed' and sub_internal_refund_update('pay_6','rfnd_1',50000,'processed')->>'result' = 'already_processed', 'refund counted once');
select pg_temp.ok((select status = 'partially_refunded' and refunded_paise = 50000 from platform_payments where provider_payment_id = 'pay_6') and (select total_paise = 50000 and cgst_paise + sgst_paise = 7627 from subscription_invoices where doc_type = 'credit_note'), 'credit note with its tax share');
reset role;
-- Trial expiry
update school_subscriptions set trial_ends_at = now() - interval '1 hour' where school_id = 'SB';
select private.sub_run_lifecycle() \gset
select pg_temp.ok((select plan_status from school_tenants where school_id = 'SB') = 'expired' and exists (select 1 from billing_notifications where school_id = 'SB' and kind = 'trial_expired'), 'trial expiry');
-- Super Admin and one school
select pg_temp.act(:BILLING, true); set role authenticated;
select cc_sub_school_action('SB','extend','{"days":5}','needs more time') \gset
select cc_sub_school_action('SB','set_limit','{"limit_key":"students","mode":"set","value":3}','small school') \gset
select cc_sub_school_action('SB','set_feature','{"feature_key":"school_design.workspace","enabled":true}','demo for the principal') \gset
select cc_sub_school_action('SB','negotiated_price','{"plan_code":"CUSTOM","interval":"custom","months":18,"amount_paise":5000000}','agreed by phone') \gset
reset role; select pg_temp.act(:B); set role authenticated;
insert into school_design_projects(school_id) values ('SB'); insert into school_people(school_id, person_id, record_type) values ('SB','1','Student'),('SB','2','Student'),('SB','3','Student');
select pg_temp.err($$insert into school_people(school_id, person_id, record_type) values ('SB','4','Student')$$, '%allows 3 and 3%', 'school-specific limit and feature');
select pg_temp.ok((calculate_subscription_price('SB','CUSTOM','custom')->>'taxable_paise')::bigint = 5000000, 'enterprise price agreed for one school');
reset role; select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$select calculate_subscription_price('SA','CUSTOM','custom')$$, '%not available%', 'another school does not get that price');
reset role; select pg_temp.act(:BILLING, true); set role authenticated;
select pg_temp.err($$select cc_sub_school_action('SB','record_payment','{"plan_code":"CUSTOM","interval":"custom","amount_paise":1,"reference":"UTR12345","confirmed":true}','bank transfer')$$, '%must be 59000.00%', 'offline payment must match the calculated amount');
select cc_sub_school_action('SB','record_payment','{"plan_code":"CUSTOM","interval":"custom","amount_paise":5900000,"reference":"UTR12345","confirmed":true}','bank transfer') \gset
select pg_temp.err($$select cc_sub_school_action('SB','record_payment','{"plan_code":"CUSTOM","interval":"custom","amount_paise":5900000,"reference":"utr12345","confirmed":true}','bank transfer')$$, '%already recorded%', 'the same bank reference cannot be used twice');
select pg_temp.ok((cc_sub_overview()->'recurring'->>'mrr_paise')::bigint = 149900 + round(5000000/18.0), 'MRR from paid subscriptions only');
select pg_temp.ok((cc_sub_overview()->'collected'->>'offline_paise')::bigint = 5900000, 'collected money is separate from recurring value');
select pg_temp.ok(jsonb_array_length(cc_sub_schools()) = 6 and cc_sub_school('SB')->'subscription'->>'real_status' = 'active' and jsonb_array_length(cc_sub_catalog()->'plans') = 7 and cc_sub_billing() is not null and cc_sub_history(null,0) is not null, 'Control Center reads');
select pg_temp.err($$select cc_sub_refund_request((select id::text from jsonb_to_recordset(cc_sub_billing()->'payments') x(id uuid, provider_payment_id text) where provider_payment_id = 'pay_6'), 99999999, 'too much money')$$, '%more than the amount left%', 'refund over the paid amount refused');
select pg_temp.err($$select cc_billing_action('update_plan','{"code":"PRO","price_inr":1}','old screen')$$, '%Subscription Management%', 'the old plan editor cannot bypass versions');
reset role;
select pg_temp.ok((select count(*) >= 8 from platform_audit_logs where action like 'subscription.%'), 'every change is in the audit log');
-- the older school action still works and is carried over
select set_config('request.headers', json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text, false) \gset
select pg_temp.act(:OWNER, true); set role authenticated;
select cc_school_action('OLD1','extend_trial','{"days":10}','old screen used') \gset
select cc_sub_school_action('OLD3','set_enforcement','{"enforcement":"enforce"}','agreed with school') \gset
reset role;
select pg_temp.ok((select s.trial_ends_at = t.trial_ends_at and s.trial_ends_at > now() + interval '17 days' from school_subscriptions s join school_tenants t using (school_id) where school_id = 'OLD1'), 'the existing extend-trial action stays in step');
select pg_temp.act('00000000-0000-0000-0000-0000000000e3'); set role authenticated;
select pg_temp.err($$insert into school_people(school_id, person_id, record_type) values ('OLD3','X2','Student')$$, '%waiting for payment%', 'enforcement can be switched on per school');
reset role; select pg_temp.act(null);
select pg_temp.ok((select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'subscription%' or relname in ('school_subscriptions','school_subscription_addons') or relname in ('custom_school_entitlements','billing_notifications','school_usage','plan_change_history'))), 'RLS is on for every new table');
-- Payment gateway and manual payment switches ------------------------------
select pg_temp.act(null);
select pg_temp.ok((select payment_gateway_enabled and manual_payment_enabled from subscription_settings), 'both ways to pay start on');
insert into platform_role_permissions(role_code, permission_code) values ('billing_admin','subscriptions.manage') on conflict do nothing;
select pg_temp.act(:BILLING, true); set role authenticated;
select pg_temp.err($$select cc_sub_settings_update('{"manual_payment_enabled":false}','try to switch off')$$, '%Only the Super Owner%', 'another admin cannot change how schools pay, even with the settings permission');
select pg_temp.err($$select cc_sub_settings_update('{"manual_payment_details":"Pay to my own account"}','try new bank')$$, '%Only the Super Owner%', 'another admin cannot change the bank details');
reset role; select pg_temp.act(null);
delete from platform_role_permissions where role_code = 'billing_admin' and permission_code = 'subscriptions.manage';
select pg_temp.act(:A); set role authenticated;
select pg_temp.err($$select cc_sub_settings_update('{"payment_gateway_enabled":false}','school tries it')$$, 'gateway_required', 'a school cannot change how schools pay');
reset role; select pg_temp.act(null);
select sub_internal_create_attempt('SA', :A, 'PREMIUM', 'yearly', '[]', null) as att \gset
select sub_internal_attach_order((:'att'::jsonb->>'attempt_id')::uuid, 'order_BEFOREOFF', null) \gset
select pg_temp.act(:OWNER, true); set role authenticated;
select cc_sub_settings_update('{"payment_gateway_enabled":false,"manual_payment_details":" Account 123, IFSC TEST0001 "}','gateway off') \gset
reset role; select pg_temp.act(null);
select pg_temp.err(format($$select sub_internal_create_attempt('SA', %L, 'PREMIUM','yearly','[]',null)$$, :A), '%Online payment is switched off%', 'no new online payment while the gateway is off');
select pg_temp.ok((sub_internal_settle('order_BEFOREOFF','pay_BEFOREOFF',(:'att'::jsonb->>'amount_paise')::bigint,'INR','upi')->>'result') = 'activated', 'a payment made before the switch is still applied');
select pg_temp.act(:A); set role authenticated;
select pg_temp.ok(get_published_plans('SA')->'payment_methods' = '{"gateway":false,"manual":true,"details":"Account 123, IFSC TEST0001"}', 'the school Admin sees what is on and where to pay');
select pg_temp.ok(get_published_plans()->>'payment_methods' is null, 'the public price list does not show payment details');
reset role; select pg_temp.act(:OWNER, true); set role authenticated;
select cc_sub_settings_update('{"payment_gateway_enabled":true,"manual_payment_enabled":false}','manual off') \gset
select pg_temp.err($$select cc_sub_school_action('SB','record_payment','{"plan_code":"CUSTOM","interval":"custom","amount_paise":5900000,"reference":"UTR99999","confirmed":true}','bank transfer')$$, '%Manual payment is switched off%', 'no payment can be recorded while manual payment is off');
select cc_sub_school_action('SB','set_notes','{"notes":"x"}','other actions') \gset
reset role; select pg_temp.act(:A); set role authenticated;
select pg_temp.ok(get_published_plans('SA')->'payment_methods' = '{"gateway":true,"manual":false,"details":""}', 'payment details are hidden while manual payment is off');
reset role; select pg_temp.act(null);
select pg_temp.err(format($$select sub_internal_create_attempt('SA', %L, 'PREMIUM','yearly','[]',null)$$, :A), '%Renewal opens%', 'with the gateway on again, checkout goes on to the normal checks');
select pg_temp.ok((select count(*) = 2 from platform_audit_logs where action = 'subscription.settings_updated' and new_value ?| array['payment_gateway_enabled','manual_payment_enabled']), 'each switch is in the audit log');
-- fixture for the simultaneous admission test in run.sh
insert into custom_school_entitlements(school_id, limit_key, limit_mode, limit_value, reason) values ('SC','students','set',2,'race test');
insert into school_people(school_id, person_id, record_type) values ('SC','R0','Student');
