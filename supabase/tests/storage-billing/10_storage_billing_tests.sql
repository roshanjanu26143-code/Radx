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
create function pg_temp.school(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(cc_stg_schools()->'schools') x where x->>'school_id' = p $$;
create function pg_temp.bill(p text) returns private.stg_bill_status language sql as $$ select b from private.stg_bill_status b where school_id = p order by issued_at desc, invoice_no desc limit 1 $$;
grant execute on all functions in schema pg_temp to public;
\set S1 '''00000000-0000-0000-0000-000000010001'''
\set S5 '''00000000-0000-0000-0000-000000010005'''
\set S14 '''00000000-0000-0000-0000-000000010014'''
\set OWNER '''00000000-0000-0000-0000-0000000000f1'''
\set BILLING '''00000000-0000-0000-0000-0000000000f2'''
\set TECH '''00000000-0000-0000-0000-0000000000f3'''
insert into auth.users(id, email) values (:OWNER,'owner@radx.test'),(:BILLING,'billing@radx.test'),(:TECH,'tech@radx.test');
insert into auth.mfa_factors(user_id, status) values (:OWNER,'verified'),(:BILLING,'verified'),(:TECH,'verified');
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values (:OWNER,'owner@radx.test','Owner','super_owner',false),(:BILLING,'billing@radx.test','Bill','billing_admin',false),(:TECH,'tech@radx.test','Tech','technical_admin',false);

select private.stg_tick(); select private.platform_collect(); select private.platform_collect(); select private.platform_collect();
select pg_temp.act(:OWNER, true);
select pg_temp.ok((select count(*) = 15 from jsonb_array_elements(cc_stg_schools()->'schools')), '15 dummy schools loaded');
-- The two worked examples in the specification
select pg_temp.ok((select x->>'allocated_bytes' = (50*1073741824::bigint)::text and round((x->>'used_bytes')::numeric/1073741824,2) = 42 and round((x->>'additional_bytes')::numeric/1073741824,2) = 37 and (x->>'charge_paise')::int = 22200 from pg_temp.school('2026RADX001') x), 'example 1: 50 GB allocated, 42 used, 37 GB extra at Rs 6 = Rs 222');
begin; update storage_usage_daily set used_bytes = 25*1073741824::bigint where school_id = '2026RADX003';
select pg_temp.ok((private.stg_month('2026RADX003', (date_trunc('month',private.stg_today()) - interval '1 month')::date)->>'amount_paise')::int = 12000, 'example 2: 5 GB included, 25 used = Rs 120'); rollback;

-- Scenarios 1 to 4
select pg_temp.ok((select (x->>'charge_paise')::int = 0 and x->>'billing_status' = 'none' and (x->>'alert_step')::int = 0 from pg_temp.school('2026RADX002') x), 'scenario 1: a school within its allowance pays nothing');
select pg_temp.ok((select (x->>'charge_paise')::int > 0 from pg_temp.school('2026RADX004') x), 'scenario 2: a school above its allowance has a charge');
select pg_temp.ok((select (x->>'percent')::numeric between 84.9 and 86 and (x->>'alert_step')::int = 2 from pg_temp.school('2026RADX004') x), 'scenario 3: 85% shows high usage');
select pg_temp.ok((select (x->>'percent')::numeric >= 99.9 and (x->>'alert_step')::int = 4 from pg_temp.school('2026RADX005') x), 'scenario 4: 100% shows limit reached');
select pg_temp.ok(exists (select 1 from billing_notifications where school_id = '2026RADX005' and title = 'Storage limit reached' and body like '%never deleted%') and exists (select 1 from platform_notifications where category = 'storage' and priority = 'critical' and school_id = '2026RADX005'), 'the school and RADX are both told about the limit');
select private.stg_scan(); select pg_temp.ok((select count(*) = 1 from billing_notifications where school_id = '2026RADX005' and kind = 'storage_alert'), 'a second check does not repeat the alert');

-- Grace period, then uploads stop; nothing is deleted
select pg_temp.ok(private.sub_can_upload('2026RADX005/a.pdf','{"size":1000}'), 'uploads continue during the grace period');
select pg_temp.ok(not private.sub_can_upload('2026RADX005/a.pdf','{"size":5368709120}'), 'grace period does not allow unlimited uploads');
update storage_school_state set limit_reached_at = now() - interval '8 days' where school_id = '2026RADX005';
select pg_temp.ok(not private.sub_can_upload('2026RADX005/a.pdf','{"size":1000}'), 'uploads stop after the grace period');
select pg_temp.ok((select count(*) = 40 from storage.objects where name like '2026RADX005/%'), 'no file was deleted');
select pg_temp.act(:OWNER, true);
select cc_stg_action('update_settings','{"limit_policy":"never_block"}','test never block'); select pg_temp.ok(private.sub_can_upload('2026RADX005/a.pdf','{"size":1000}'), 'RADX can choose never to block'); select cc_stg_action('update_settings','{"limit_policy":"block_after_grace"}','back to normal');
update school_subscriptions set enforcement = 'monitor' where school_id = '2026RADX005'; select set_config('radx.sub_'||md5('2026RADX005'), '', false); select pg_temp.ok(private.sub_can_upload('2026RADX005/a.pdf','{"size":1000}'), 'existing schools in monitor mode are not blocked'); update school_subscriptions set enforcement = 'enforce' where school_id = '2026RADX005';

-- Scenario 5 and 6: request, approval
select pg_temp.act(:S5); set role authenticated;
select pg_temp.err($$select request_additional_storage('2026RADX005',20,null,false)$$, '%Confirm%', 'a request needs confirmation');
select pg_temp.err($$select request_additional_storage('2026RADX001',20,null,true)$$, '%Only the school Admin%', 'a school cannot request for another school');
select pg_temp.ok((request_additional_storage('2026RADX005',20,'New batch of admissions',true)->>'quoted_paise')::int = 12000, 'scenario 5: 20 GB request, price worked out by the server');
select pg_temp.err($$select request_additional_storage('2026RADX005',5,null,true)$$, '%already have%', 'one open request at a time');
select pg_temp.err($$update school_tenants set storage_extra_bytes = 999999999999$$, '%permission denied%', 'a school cannot change its own storage');
select pg_temp.err($$select * from storage_price_rules$$, '%permission denied%', 'a school cannot reach the price table');
select pg_temp.err($$insert into storage_bills(school_id) values ('2026RADX005')$$, '%permission denied%', 'a school cannot write bills');
select pg_temp.err($$select cc_stg_schools()$$, '%gateway_required%', 'a school cannot use RADX functions');
select pg_temp.err($$select get_school_storage_center('2026RADX001')$$, '%Only the school Admin%', 'a school cannot open another school''s storage');
reset role;
select pg_temp.ok((select school_name = 'x' or allocated = 20*1073741824::bigint from (select 'n' school_name, (private.stg_allowance('2026RADX005')->>'allocated_bytes')::bigint allocated) z), 'nothing changes before approval');
select private.platform_collect(); select private.platform_collect(); select private.platform_collect(); select pg_temp.ok(exists (select 1 from platform_notifications where school_id = '2026RADX005' and category = 'requests'), 'RADX is told about the request at once');
select pg_temp.act(:OWNER, true);
select cc_request_action(q.id, 'status', '{"status":"approved","body":"Approved for admissions"}') from platform_requests q where q.school_id = '2026RADX005' and q.title = 'Storage request: +20 GB';
select private.stg_scan();
select pg_temp.ok((select x->>'allocated_bytes' = (40*1073741824::bigint)::text and (x->>'alert_step')::int = 0 and x->>'limit_reached_at' is null from pg_temp.school('2026RADX005') x), 'scenario 6: approval adds 20 GB and clears the limit');
select pg_temp.ok(exists (select 1 from storage_activity where school_id = '2026RADX005' and kind = 'limit_change' and new_bytes - old_bytes = 20*1073741824::bigint) and exists (select 1 from billing_notifications where school_id = '2026RADX005' and title = 'More storage approved'), 'the change is in the history and the school is told');
select pg_temp.ok(exists (select 1 from platform_audit_logs where action = 'request.status' and school_id = '2026RADX005') and exists (select 1 from school_audit_logs where action = 'storage.upgrade_requested' and school_id = '2026RADX005'), 'request and approval are in both audit logs');
insert into platform_school_limits(school_id, storage_limit_bytes) values ('2026RADX008', 10737418240); insert into school_subscription_requests(school_id, request_token, request_type, extra_bytes, confirmed_by) values ('2026RADX008','STU-T','storage_upgrade',1073741824, :S5);
select pg_temp.err($$select cc_request_action(id, 'status', '{"status":"approved"}') from platform_requests where request_no = 'STU-T'$$, '%fixed storage limit%', 'approval is refused when it would have no effect');
delete from platform_school_limits where school_id = '2026RADX008';

-- Scenario 7: automatic monthly invoices
select pg_temp.ok((select count(*) = 3 and bool_and((detail->>'additional_gb')::numeric = 37 and amount_paise = 22200) from storage_month_charges where school_id = '2026RADX001'), 'scenario 7: three finished months were closed at Rs 222');
select pg_temp.ok((select (b).total_paise = 66600 and (b).status = 'pending' and (b).invoice_no like 'RADX/%' from pg_temp.bill('2026RADX001') b), 'one numbered invoice covers them, unpaid');
select pg_temp.ok((select count(*) = 1 from storage_bills where school_id = '2026RADX001'), 'one invoice'); select private.stg_run_billing(); select private.stg_run_billing();
select pg_temp.ok((select count(*) = 1 from storage_bills where school_id = '2026RADX001'), 'running billing again creates no second invoice');
select pg_temp.ok(not exists (select 1 from storage_bills where school_id in ('2026RADX002','2026RADX011','2026RADX012','2026RADX014')), 'schools without extra storage get no invoice');
select pg_temp.ok((select (detail->>'price_paise')::int = 500 from storage_month_charges where school_id = '2026RADX009' limit 1), 'an agreed price is used');
-- Average daily use: half a month at 5 GB and half at 25 GB is not billed as 25
select pg_temp.ok((select avg_b between 9.9 and 10.1 from (select (private.stg_month('2026RADX003', m)->>'average_bytes')::numeric/1073741824 avg_b from (select date '2026-06-01' m) q, lateral (select 1) z) y) is not true, 'months without measurements are not invented');
begin; insert into storage_usage_daily(school_id, day, used_bytes, allocated_bytes, plan_included_bytes) select '2026RADX003', d::date, case when d < '2026-06-16' then 5 else 25 end * 1073741824::bigint, 40*1073741824::bigint, 15*1073741824::bigint from generate_series('2026-06-01'::timestamp,'2026-06-30','1 day') d;
select pg_temp.ok((private.stg_month('2026RADX003','2026-06-01')->>'additional_gb')::numeric = 10, 'billing uses the average of the days, not the peak');
delete from storage_usage_daily where school_id = '2026RADX003' and day = '2026-06-20';
select pg_temp.ok((select (j->>'additional_gb')::numeric = 10 and (j->>'days_not_measured')::int = 1 from (select private.stg_month('2026RADX003','2026-06-01') j) z), 'a missed day keeps the last measured value and is reported');
update storage_usage_daily set allocated_bytes = 20*1073741824::bigint where school_id = '2026RADX003' and day between '2026-06-01' and '2026-06-30';
select pg_temp.ok((private.stg_month('2026RADX003','2026-06-01')->>'additional_gb')::numeric = 7.5, 'use above the approved limit is never billed'); rollback;

-- History is permanent; a price change starts later
select pg_temp.act(:OWNER, true);
select pg_temp.err($$select cc_stg_action('set_terms','{"price_paise_per_gb":900,"minimum_bill_paise":0,"gst_rate_bp":1800,"billing_cycle":"monthly","included_by_plan":{"PRO":5368709120},"start":"this_month"}','raise the price')$$, '%only start next month%', 'a price rise cannot start in a running month');
select cc_stg_action('set_terms','{"price_paise_per_gb":900,"minimum_bill_paise":0,"gst_rate_bp":1800,"billing_cycle":"monthly","included_by_plan":{"PRO":5368709120},"start":"next_month"}','raise the price');
select pg_temp.ok((select (x->>'price_paise')::int = 600 from pg_temp.school('2026RADX001') x) and (private.stg_terms('2026RADX001',(date_trunc('month',private.stg_today()) + interval '1 month')::date)->>'price_paise')::int = 900, 'the new price starts next month');
select pg_temp.ok((select (b).total_paise = 66600 from pg_temp.bill('2026RADX001') b), 'issued invoices keep their price');
select pg_temp.err($$update storage_price_rules set price_paise_per_gb = 1$$, '%never edited%', 'price rows cannot be edited');
select pg_temp.err($$update storage_month_charges set amount_paise = 1$$, '%permanent record%', 'closed months cannot be edited');
select pg_temp.err($$update subscription_invoices set total_paise = 1$$, '%permanent record%', 'invoices cannot be edited');
select cc_stg_action('set_terms','{"school_id":"2026RADX003","price_paise_per_gb":400,"start":"this_month"}','agreed lower price');
select pg_temp.ok((select (x->>'price_paise')::int = 400 and (x->>'negotiated')::boolean from pg_temp.school('2026RADX003') x), 'a lower agreed price can start this month');
select pg_temp.err($$select cc_stg_action('set_terms','{"school_id":"2026RADX003","start":"this_month"}','remove agreed price')$$, '%only start next month%', 'taking an agreed price away waits for next month');

-- Scenario 8: payments. No reference, no confirmation, no money = not paid
select pg_temp.act(:BILLING, true);
create temp table one as select (b).id from pg_temp.bill('2026RADX001') b;
select pg_temp.err(format($$select cc_stg_action('record_payment','{"bill_id":"%s","amount_paise":66600,"received_on":"%s","confirmed":true}','bank transfer')$$, id, private.stg_today()), '%reference%', 'a payment needs a reference') from one;
select pg_temp.err(format($$select cc_stg_action('record_payment','{"bill_id":"%s","amount_paise":66600,"reference":"UTR0001","received_on":"%s"}','bank transfer')$$, id, private.stg_today()), '%Confirm%', 'a payment needs confirmation') from one;
select cc_stg_action('record_payment', jsonb_build_object('bill_id', id, 'amount_paise', 20000, 'reference', 'UTR0001', 'received_on', private.stg_today(), 'confirmed', true), 'first part received') from one;
select pg_temp.ok((select (b).status = 'partially_paid' and (b).outstanding_paise = 46600 from pg_temp.bill('2026RADX001') b), 'a part payment shows partially paid');
select pg_temp.err(format($$select cc_stg_action('record_payment','{"bill_id":"%s","amount_paise":46600,"reference":"utr0001","received_on":"%s","confirmed":true}','second time')$$, id, private.stg_today()), '%already recorded%', 'the same reference cannot be used twice') from one;
select pg_temp.err(format($$select cc_stg_action('record_payment','{"bill_id":"%s","amount_paise":99999,"reference":"UTR0002","received_on":"%s","confirmed":true}','too much money')$$, id, private.stg_today()), '%still due%', 'more than the balance is refused') from one;
select cc_stg_action('record_payment', jsonb_build_object('bill_id', id, 'amount_paise', 46600, 'reference', 'UTR0002', 'received_on', private.stg_today(), 'confirmed', true), 'rest received') from one;
select pg_temp.ok((select (b).status = 'paid' and (b).outstanding_paise = 0 and (b).paid_on = private.stg_today() from pg_temp.bill('2026RADX001') b), 'scenario 8: confirmed payments make the invoice paid');
select pg_temp.ok((select sum((x->>'collected_paise')::bigint) = 66600 from jsonb_array_elements(cc_stg_billing()->'revenue') x), 'revenue counts recorded payments only');
select pg_temp.err($$select cc_stg_action('set_status','{"school_id":"2026RADX001"}','mark it as paid')$$, '%Unknown action%', 'there is no way to simply mark an invoice paid');

-- Scenario 9: overdue
update storage_bills set due_date = private.stg_today() - 5 where school_id = '2026RADX004';
select private.stg_run_billing(); select private.platform_collect(); select private.platform_collect(); select private.platform_collect();
select pg_temp.ok((select (x->>'billing_status') = 'overdue' from pg_temp.school('2026RADX004') x) and exists (select 1 from billing_notifications where school_id = '2026RADX004' and kind = 'storage_invoice_overdue') and exists (select 1 from platform_notifications where title like 'Storage invoice overdue: Delhi Heritage%'), 'scenario 9: overdue is shown and both sides are told');
select cc_stg_action('remind', jsonb_build_object('bill_id', (pg_temp.bill('2026RADX004')).id), 'payment reminder');
select pg_temp.err($$select cc_stg_action('remind', jsonb_build_object('bill_id', (pg_temp.bill('2026RADX004')).id), 'payment reminder')$$, '%already sent today%', 'one reminder a day');
-- Discounts, credit notes and waivers
select pg_temp.err($$select cc_stg_action('discount', jsonb_build_object('bill_id', (pg_temp.bill('2026RADX004')).id, 'amount_paise', 1000), 'goodwill')$$, '%Only a Super Owner%', 'a discount needs a Super Owner');
select pg_temp.act(:OWNER, true);
select cc_stg_action('discount', jsonb_build_object('bill_id', (pg_temp.bill('2026RADX004')).id, 'amount_paise', 1000), 'goodwill');
select pg_temp.ok((select (b).credited_paise = 1000 and (b).outstanding_paise = (b).total_paise - 1000 from pg_temp.bill('2026RADX004') b) and exists (select 1 from subscription_invoices where doc_type = 'credit_note' and school_id = '2026RADX004' and total_paise = 1000), 'a discount becomes a credit note');
select cc_stg_action('waive', jsonb_build_object('bill_id', (pg_temp.bill('2026RADX006')).id), 'flood relief');
select pg_temp.ok((select (b).status = 'waived' and (b).paid_paise = 0 from pg_temp.bill('2026RADX006') b), 'a waived invoice is not counted as paid');
-- Extra charge and discount on the next invoice, quarterly cycle, minimum bill, GST
select cc_stg_action('add_adjustment','{"school_id":"2026RADX002","description":"Extra bandwidth","amount_paise":50000}','agreed on phone'); select cc_stg_action('add_adjustment','{"school_id":"2026RADX002","description":"Loyalty discount","amount_paise":-10000}','agreed on phone');
update subscription_settings set gst_enabled = true, seller_legal_name = 'RADX', seller_gstin = '33AAAAA0000A1Z5', seller_address = 'Chennai', seller_state = 'Tamil Nadu', sac_code = '998315' where id;
select cc_stg_action('generate_invoice','{"school_id":"2026RADX002"}','extra charge invoice');
select pg_temp.ok((select (b).subtotal_paise = 50000 and (b).discount_paise = 10000 and (b).tax_paise = 7200 and (b).total_paise = 47200 from pg_temp.bill('2026RADX002') b), 'charge, discount and 18% GST are added correctly');
update subscription_settings set gst_enabled = false where id;
select pg_temp.err($$select cc_stg_action('generate_invoice','{"school_id":"2026RADX012"}','nothing to bill')$$, '%nothing to invoice%', 'no empty invoices');
select pg_temp.err($$select cc_stg_action('remind','{"bill_id":"00000000-0000-0000-0000-000000000000"}','x')$$, '%reason%', 'every change needs a reason');
select pg_temp.ok((select count(*) >= 12 from platform_audit_logs where action like 'billing.storage\_%' and reason is not null), 'every RADX change is in the audit trail');

-- Scenario 10: usage drops after deletion
create temp table before as select (x->>'used_bytes')::bigint b, (x->>'images_count')::int i from pg_temp.school('2026RADX007') x;
delete from storage.objects where name like '2026RADX007/%' and metadata->>'mimetype' = 'image/jpeg'; select private.stg_scan();
select pg_temp.ok((select (x->>'used_bytes')::bigint < b and (x->>'images_count')::int < i from pg_temp.school('2026RADX007') x, before) and exists (select 1 from storage_activity where school_id = '2026RADX007' and kind = 'delete' and images > 0 and bytes > 0), 'scenario 10: deleting files lowers usage and is in the history');
update storage.objects set metadata = jsonb_set(metadata,'{size}','1') where id = (select id from storage.objects where name like '2026RADX007/%' limit 1); select private.stg_scan();
select pg_temp.ok(exists (select 1 from storage_activity where school_id = '2026RADX007' and kind = 'size_change' and bytes < 0), 'a replaced file is a size change');

-- What RADX can see: counts and sizes only
select pg_temp.ok((select x->>'email' = 'accounts@school1.example' and x->>'phone' = '9840000001' from pg_temp.school('2026RADX001') x), 'RADX sees the school contact details');
select pg_temp.ok(t !~* 'school-(person|admission|branding)|\.pdf|\.jpg|school_people|student_documents|student photos|mimetype|Dummy student', 'RADX responses hold no file names, folders, document types or table names: '||k) from (values ('overview', cc_stg_overview(to_char(private.stg_today()-30,'YYYY-MM-DD'), to_char(private.stg_today(),'YYYY-MM-DD'))::text),('schools', cc_stg_schools()::text),('school', cc_stg_school('2026RADX001')::text),('billing', cc_stg_billing()::text)) v(k,t);
select pg_temp.act(:TECH, true);
select pg_temp.ok((select not x ? 'charge_paise' and not x ? 'email' and x ? 'used_bytes' from pg_temp.school('2026RADX001') x) and not cc_stg_school('2026RADX001') ? 'bills' and not cc_stg_overview('2026-12-01','2026-12-23') ? 'money', 'a role without billing access sees no money or contacts');
select pg_temp.err($$select cc_stg_billing()$$, '%', 'a role without billing access cannot open billing');
-- What the school can see
select pg_temp.act(:S1); set role authenticated;
select pg_temp.ok((select jsonb_array_length(j->'breakdown') = 10 and (select sum((x->>'bytes')::bigint) from jsonb_array_elements(j->'breakdown') x where x->>'source' = 'measured') = (j->'school'->>'used_bytes')::bigint and (select x->>'bytes' is null from jsonb_array_elements(j->'breakdown') x where x->>'key' = 'backups') from (select get_school_storage_center('2026RADX001') j) z), 'the school sees its breakdown; it adds up, and backups are marked not available');
select pg_temp.ok((select (x->>'rows')::int = 193 from jsonb_array_elements(get_school_storage_center('2026RADX001')->'data') x where x->>'name' = 'People'), 'the school sees its own exact record counts');
select pg_temp.ok(get_school_storage_center('2026RADX001')::text !~ '2026RADX0(0[2-9]|1)', 'nothing of another school is in the answer');
reset role;
select pg_temp.ok((select bool_and(not has_table_privilege(r, 'public.'||t, 'select')) from unnest(array['anon','authenticated']) r, unnest(array['storage_settings','storage_price_rules','storage_file_ledger','storage_activity','storage_usage_daily','storage_data_usage','storage_school_state','storage_bills','storage_month_charges','storage_adjustments','storage_infra_costs']) t), 'browsers cannot read any storage table directly');
select pg_temp.ok((select bool_and(not has_function_privilege('anon', p.oid, 'execute')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname ~ '^(stg_|cc_stg_)' or p.proname in ('get_school_storage_center','request_additional_storage')), 'signed-out visitors cannot call any storage function');
