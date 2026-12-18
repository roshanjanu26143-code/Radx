-- Control Center migration tests (local throwaway database only).
\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
\set VERBOSITY verbose

-- Fixture: two schools, a school admin, three platform admins (super owner, analyst, support)
insert into auth.users(id, email) values
 ('00000000-0000-0000-0000-00000000000a','admin1@school.test'),
 ('00000000-0000-0000-0000-00000000000b','admin2@school.test'),
 ('00000000-0000-0000-0000-0000000000f1','owner@radx.test'),
 ('00000000-0000-0000-0000-0000000000f2','analyst@radx.test'),
 ('00000000-0000-0000-0000-0000000000f3','support@radx.test');
insert into auth.mfa_factors(user_id, status) values ('00000000-0000-0000-0000-0000000000f1','verified');
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, city_town, state, trial_ends_at)
values ('S1','School One','00000000-0000-0000-0000-00000000000a','admin1@school.test','BASIC','trial','Ambur','Tamil Nadu', now() + interval '2 days'),
       ('S2','School Two','00000000-0000-0000-0000-00000000000b','admin2@school.test','PRO','active','Vellore','Tamil Nadu', null);
insert into public.school_people(school_id, person_id, record_type, full_name, details) values
 ('S1','ST1','Student','Asha', '{"standard":"Standard 1","phone":"9876543210"}'), ('S1','T1','Teacher','Ravi','{}'), ('S2','ST9','Student','Bala','{"standard":"LKG"}');
insert into storage.buckets(id, name, public) values ('school-person-documents','school-person-documents',false),('school-branding','school-branding',true);
insert into storage.objects(bucket_id, name, metadata) values ('school-person-documents','S1/ST1/a.pdf','{"size":1000,"mimetype":"application/pdf"}'),
 ('school-branding','S2/logo.png','{"size":500,"mimetype":"image/png"}');
insert into public.ai_usage_logs(school_id, request_kind, provider, model, input_tokens, output_tokens, latency_ms, status, estimated_cost_usd)
values ('S1','chat','google','gemini',100,50,900,'success',0.001),('S1','chat','google','gemini',10,0,100,'error',0);
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values
 ('00000000-0000-0000-0000-0000000000f1','owner@radx.test','Owner','super_owner',false),
 ('00000000-0000-0000-0000-0000000000f2','analyst@radx.test','Analyst','read_only_analyst',false),
 ('00000000-0000-0000-0000-0000000000f3','support@radx.test','Support','support_admin',true);

create function pg_temp.act(p_uid text, p_aal text, p_gateway boolean) returns void language plpgsql as $$
begin
 perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'aal', p_aal, 'role', 'authenticated')::text, false);
 perform set_config('request.headers', case when p_gateway then json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'), 'x-radx-client-ip', '10.0.0.1')::text else '{}' end, false);
end; $$;
create function pg_temp.expect_error(p_sql text, p_like text, p_label text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
  if sqlerrm like p_like then raise warning 'ok %', p_label; return; end if;
  raise exception 'FAIL % (got: %)', p_label, sqlerrm;
 end;
 raise exception 'FAIL % (no error)', p_label;
end; $$;
grant execute on all functions in schema pg_temp to public;

-- 1. Gate: gateway header, admin membership, MFA, permissions
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',false);
set role authenticated;
select pg_temp.expect_error('select public.cc_overview()', 'gateway_required', 'rpc without gateway header is refused');
reset role;
select pg_temp.act('00000000-0000-0000-0000-00000000000a','aal2',true);
set role authenticated;
select pg_temp.expect_error('select public.cc_overview()', 'not_platform_admin', 'school admin is refused');
reset role;
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal1',true);
set role authenticated;
select pg_temp.expect_error('select public.cc_overview()', 'mfa_required', 'aal1 session is refused');
reset role;
select pg_temp.act('00000000-0000-0000-0000-0000000000f3','aal2',true);
set role authenticated;
select pg_temp.expect_error('select public.cc_requests_list(null,null,null)', 'password_change_required', 'pending password change blocks data');
select (public.cc_me()->>'must_change_password')::boolean as must_change \gset
reset role;
select pg_temp.act('00000000-0000-0000-0000-0000000000f2','aal2',true);
set role authenticated;
select pg_temp.expect_error($$select public.cc_school_action('S1','suspend','{}','testing suspend')$$, 'forbidden:schools.manage', 'analyst cannot suspend');
select pg_temp.expect_error($$select public.cc_school_people('S1','students','looking around')$$, 'forbidden:schools.data', 'analyst cannot open student lists');
select pg_temp.expect_error($$select public.cc_logs('audit',null,null,null,0)$$, 'forbidden:audit.read', 'analyst cannot read audit');
do $$ begin if (public.cc_overview()->'schools'->>'total')::int <> 2 then raise exception 'FAIL overview school count'; end if; raise warning 'ok analyst reads overview from real rows'; end $$;
reset role;

-- 2. Anonymous and direct table access
set role anon;
select pg_temp.expect_error('select * from public.platform_admins', 'permission denied%', 'anon cannot read platform_admins');
reset role;
set role authenticated;
select pg_temp.expect_error('select * from public.platform_audit_logs', 'permission denied%', 'authenticated cannot read audit table directly');
reset role;

-- 3. Separation of platform and school accounts
select pg_temp.expect_error($$insert into public.platform_admins(user_id,email,role_code) values ('00000000-0000-0000-0000-00000000000a','admin1@school.test','support_admin')$$,
  '%school account cannot be a RADX platform administrator%', 'school admin cannot become platform admin');
select pg_temp.expect_error($$insert into public.school_user_roles(school_id,user_id,email,role) values ('S1','00000000-0000-0000-0000-0000000000f2','analyst@radx.test','Staff')$$,
  '%platform administrator and cannot be used as a school account%', 'platform admin cannot get a school role');

-- 4. Super owner: every read RPC works
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',true);
set role authenticated;
do $$ declare q text; begin
 foreach q in array array['select public.cc_me()','select public.cc_overview()','select public.cc_schools_list()',$q$select public.cc_school_detail('S1')$q$,
   'select public.cc_users_list(null,null,0)','select public.cc_analytics(null,null)','select public.cc_database_overview()','select public.cc_storage_overview()',
   'select public.cc_ai_overview(null,null)','select public.cc_ai_logs(null,null,null,0)','select public.cc_billing_overview()','select public.cc_emails_overview(0)',
   'select public.cc_connectors_overview()','select public.cc_requests_list(null,null,null)','select public.cc_notifications(null,false,0)','select public.cc_security_overview()',
   'select public.cc_health_overview()','select public.cc_maps()','select public.cc_usage(null,null)',$q$select public.cc_logs('all',null,null,null,0)$q$,'select public.cc_audit_verify()',
   'select public.cc_settings_get()'] loop
  execute q;
 end loop;
 raise warning 'ok super owner read RPCs all succeed';
end $$;
do $$ declare v jsonb; begin
 v := public.cc_schools_list();
 if (select (x->>'storage_bytes')::bigint from jsonb_array_elements(v) x where x->>'school_id' = 'S1') <> 1000 then raise exception 'FAIL storage per school'; end if;
 if (select (x->>'students')::int from jsonb_array_elements(v) x where x->>'school_id' = 'S1') <> 1 then raise exception 'FAIL students per school'; end if;
 raise warning 'ok schools list counts students and storage from real rows';
end $$;
do $$ declare v jsonb; begin
 v := public.cc_database_preview('school_people', 10, 0, 'checking data shape');
 if v::text like '%9876543210%' then raise exception 'FAIL explorer leaked a phone number'; end if;
 raise warning 'ok database explorer masks personal JSON';
end $$;
select pg_temp.expect_error($$select public.cc_database_preview('school_people', 10, 0, '')$$, '%reason%', 'explorer requires a reason');
select pg_temp.expect_error($$select public.cc_database_preview('users', 10, 0, 'look at auth')$$, '%public schema%', 'explorer refuses non-public tables');

-- 5. Suspension is enforced server-side and audited
select public.cc_school_action('S1','suspend','{}','Unpaid invoices for 90 days');
reset role;
select pg_temp.act('00000000-0000-0000-0000-00000000000a','aal1',false);
set role authenticated;
do $$ begin
 if exists(select 1 from public.school_people where school_id = 'S1') then raise exception 'FAIL suspended school data still readable'; end if;
 if not exists(select 1 from public.school_tenants where school_id = 'S1') then raise exception 'FAIL suspended school cannot read its tenant row'; end if;
 if not (public.get_platform_notice('S1')->>'school_suspended')::boolean then raise exception 'FAIL notice does not report suspension'; end if;
 if exists(select 1 from public.school_people where school_id = 'S2') then null; end if;
 raise warning 'ok suspended school is blocked by restrictive RLS but sees its notice';
end $$;
reset role;
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',true);
set role authenticated;
select public.cc_school_action('S1','reactivate','{}','Payment received offline');
select public.cc_school_action('S1','extend_trial','{"days":7}','Asked for more time');
select pg_temp.expect_error($$select public.cc_school_action('S1','extend_trial','{"days":400}','too long')$$, '%1-90 days%', 'trial extension is bounded');
do $$ begin
 if (public.cc_audit_verify()->>'ok')::boolean is not true then raise exception 'FAIL audit chain broken'; end if;
 if (public.cc_audit_verify()->>'rows')::int < 3 then raise exception 'FAIL audit rows missing'; end if;
 raise warning 'ok audit trail recorded and hash chain verifies';
end $$;
reset role;
select pg_temp.expect_error($$update public.platform_audit_logs set reason = 'x'$$, '%append-only%', 'audit log cannot be edited');
select pg_temp.expect_error($$delete from public.platform_audit_logs$$, '%append-only%', 'audit log cannot be deleted');

-- 6. Requests: linked school requests + school-submitted requests
insert into public.school_subscription_requests(school_id, request_token, request_type, extra_bytes) values ('S2','STU-1','storage_upgrade', 5000);
select pg_temp.act('00000000-0000-0000-0000-00000000000b','aal1',false);
set role authenticated;
select (public.submit_platform_request('S2','technical_support','Attendance export fails','Clicking export shows an error','high')).request_no as sub_no \gset
do $$ begin if jsonb_array_length(public.list_my_platform_requests('S2')) <> 2 then raise exception 'FAIL school sees its requests'; end if; raise warning 'ok school admin submits and lists requests'; end $$;
select pg_temp.expect_error($$select public.list_my_platform_requests('S1')$$, '%Only the school Admin%', 'school cannot list another school''s requests');
reset role;
select id as linked_id from public.platform_requests where source_table = 'school_subscription_requests' \gset
select id as support_id from public.platform_requests where category = 'technical_support' \gset
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',true);
set role authenticated;
select public.cc_request_action(:'linked_id', 'status', '{"status":"approved","body":"Approved after call"}');
select public.cc_request_detail(:'linked_id');
select public.cc_request_action(:'support_id', 'reply', '{"body":"We are looking into it"}');
select public.cc_request_action(:'support_id', 'assign', jsonb_build_object('admin_id','00000000-0000-0000-0000-0000000000f1'));
reset role;
do $$ begin
 if (select status from public.school_subscription_requests where request_token = 'STU-1') <> 'approved' then raise exception 'FAIL source request not approved'; end if;
 if (select storage_extra_bytes from public.school_tenants where school_id = 'S2') <> 5000 then raise exception 'FAIL storage not extended'; end if;
 if (select status from public.platform_requests where source_table = 'school_subscription_requests') <> 'approved' then raise exception 'FAIL platform request status'; end if;
 raise warning 'ok approving a linked request applies the real effect';
 if not exists(select 1 from public.platform_email_logs where category = 'request_reply' and recipient = 'admin2@school.test') then raise exception 'FAIL reply email not queued'; end if;
 raise warning 'ok reply queued email to the school admin';
end $$;

-- 7. Collector: events -> notifications, idempotent, realtime RLS
update public.school_tenants set trial_ends_at = now() + interval '1 day' where school_id = 'S1';
select private.platform_collect();
select private.platform_collect();
do $$ begin
 if (select count(*) from public.platform_notifications where category = 'requests') < 1 then raise exception 'FAIL no request notification'; end if;
 if (select count(*) from public.platform_notifications where title like 'New request%') <> (select count(*) from public.platform_requests) then raise exception 'FAIL duplicate or missing request notifications'; end if;
 if not exists(select 1 from public.platform_events where event_type = 'file.uploaded') then raise exception 'FAIL file uploads not collected'; end if;
 if not exists(select 1 from public.platform_events where event_type = 'ai.request.failed') then raise exception 'FAIL ai failures not collected'; end if;
 if not exists(select 1 from public.platform_events where event_type = 'subscription.expiring' and school_id = 'S1') then raise exception 'FAIL trial expiry not raised'; end if;
 if not exists(select 1 from public.platform_usage_daily where metric = 'ai_requests' and school_id = 'S1' and value = 2) then raise exception 'FAIL usage rollup'; end if;
 raise warning 'ok collector turns real activity into events, notifications and usage (idempotent)';
end $$;
insert into public.school_tenants(school_id, school_name, admin_user_id, plan_code) values ('S3','School Three', null, 'BASIC');
select private.platform_collect();
do $$ begin if not exists(select 1 from public.platform_notifications where title like 'New school registered: School Three') then raise exception 'FAIL new school notification'; end if;
 raise warning 'ok new school registration notifies'; end $$;
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',false);
set role authenticated;
do $$ begin if (select count(*) from public.platform_notifications) = 0 then raise exception 'FAIL admin cannot read notifications via RLS'; end if; raise warning 'ok realtime RLS lets MFA admin read notifications'; end $$;
reset role;
select pg_temp.act('00000000-0000-0000-0000-00000000000a','aal1',false);
set role authenticated;
do $$ begin if (select count(*) from public.platform_notifications) <> 0 then raise exception 'FAIL school user can read platform notifications'; end if; raise warning 'ok school users cannot read platform notifications'; end $$;
reset role;

-- 8. Settings: critical fields only for super owner; security scan; gate helpers
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000c1','pa@radx.test') on conflict do nothing;
insert into public.platform_admins(user_id, email, role_code, must_change_password) values ('00000000-0000-0000-0000-0000000000c1','pa@radx.test','platform_admin',false)
 on conflict do nothing;
select pg_temp.act('00000000-0000-0000-0000-0000000000f2','aal2',true);
set role authenticated;
select pg_temp.expect_error($$select public.cc_settings_update('{"platform_name":"X"}','rename it')$$, 'forbidden:settings.manage', 'analyst cannot change settings');
reset role;
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',true);
set role authenticated;
select pg_temp.expect_error($$select public.cc_settings_update('{"ip_allowlist_enabled":true,"ip_allowlist":[]}','lock down')$$, '%at least one IP%', 'allowlist cannot be enabled empty');
select public.cc_settings_update('{"thresholds":{"storage_warn_percent":75}}','tighter storage alerts');
do $$ declare v jsonb; begin v := public.cc_security_scan();
 if not exists(select 1 from jsonb_array_elements(v->'findings') f where f->>'check' = 'admin_without_mfa') then raise exception 'FAIL scan misses admins without MFA'; end if;
 if not exists(select 1 from jsonb_array_elements(v->'findings') f where f->>'check' = 'public_bucket') then raise exception 'FAIL scan misses public bucket'; end if;
 raise warning 'ok security scan reports real configuration findings'; end $$;
select pg_temp.expect_error($$select public.cc_admin_update('00000000-0000-0000-0000-0000000000f1','{"role":"support_admin"}','demote myself')$$, '%your own role%', 'cannot demote yourself');
select pg_temp.expect_error($$select public.cc_role_permissions_set('support_admin', array['admins.manage'], 'grant admin mgmt')$$, '%Super Owner%', 'admins.manage stays with super owner');
select public.cc_role_permissions_set('read_only_analyst', array['overview.read','schools.read'], 'narrow analyst');
reset role;
do $$ begin
 if (public.platform_gate('00000000-0000-0000-0000-0000000000f1','1.2.3.4',null)->>'ok')::boolean is not true then raise exception 'FAIL gate'; end if;
 update public.platform_settings set ip_allowlist_enabled = true, ip_allowlist = array['9.9.9.9'];
 if (public.platform_gate('00000000-0000-0000-0000-0000000000f1','1.2.3.4',null)->>'code') <> 'ip_not_allowed' then raise exception 'FAIL allowlist'; end if;
 update public.platform_settings set ip_allowlist_enabled = false;
 if not public.platform_rate_hit('t', 2, 60) or not public.platform_rate_hit('t', 2, 60) or public.platform_rate_hit('t', 2, 60) then raise exception 'FAIL rate limiter'; end if;
 perform public.platform_record_login('x@radx.test', null, '1.1.1.1', 'ua', 'password', false, 'bad'); perform public.platform_record_login('x@radx.test', null, '1.1.1.1', 'ua', 'password', false, 'bad');
 perform public.platform_record_login('x@radx.test', null, '1.1.1.1', 'ua', 'password', false, 'bad'); perform public.platform_record_login('x@radx.test', null, '1.1.1.1', 'ua', 'password', false, 'bad');
 perform public.platform_record_login('x@radx.test', null, '1.1.1.1', 'ua', 'password', false, 'bad');
 if not (public.platform_login_lookup('x@radx.test','1.1.1.1')->>'locked')::boolean then raise exception 'FAIL lockout'; end if;
 if not exists(select 1 from public.platform_security_events where kind = 'failed_logins') then raise exception 'FAIL failed login alert'; end if;
 raise warning 'ok gate, IP allowlist, rate limit, lockout and failed-login alerts';
end $$;
set role authenticated;
select pg_temp.expect_error($$select public.platform_gate('00000000-0000-0000-0000-0000000000f1','1.2.3.4',null)$$, 'permission denied%', 'browser cannot call service-role gate');
select pg_temp.expect_error($$select public.platform_internal_secrets()$$, 'permission denied%', 'browser cannot read gateway secret');
reset role;
-- bootstrap
insert into public.platform_bootstrap_codes(code_hash, expires_at) values (encode(extensions.digest('BOOT-123','sha256'),'hex'), now() + interval '1 day');
do $$ begin if public.platform_bootstrap_check('BOOT-123') then raise exception 'FAIL bootstrap allowed while a super owner exists'; end if; raise warning 'ok bootstrap closed once a Super Owner exists'; end $$;
select 'PASSED' as result;
