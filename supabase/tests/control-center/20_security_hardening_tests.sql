-- Security hardening tests (run after 10_control_center_tests.sql in the same throwaway database).
\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
reset role;
do $$
declare v_before integer; v_bad integer; r public.platform_audit_logs;
begin
 -- failed sign-in of a known administrator is audited with IP and user agent
 perform public.platform_record_login('owner@radx.test', '00000000-0000-0000-0000-0000000000f1', '5.5.5.5', 'Mozilla/Test', 'password', false, 'bad_password');
 if not exists(select 1 from public.platform_audit_logs where action = 'auth.password_failed' and outcome = 'failure' and ip = '5.5.5.5' and user_agent = 'Mozilla/Test') then
  raise exception 'FAIL failed admin login not audited'; end if;
 perform public.platform_record_login('owner@radx.test', '00000000-0000-0000-0000-0000000000f1', '5.5.5.5', 'Mozilla/Test', 'mfa', false, 'bad_code');
 if not exists(select 1 from public.platform_audit_logs where action = 'auth.mfa_failed') then raise exception 'FAIL failed MFA not audited'; end if;
 perform public.platform_record_login('owner@radx.test', '00000000-0000-0000-0000-0000000000f1', '5.5.5.5', 'Mozilla/Test', 'password', true, null);
 if not exists(select 1 from public.platform_audit_logs where action = 'auth.password' and outcome = 'success') then raise exception 'FAIL successful login not audited'; end if;
 -- unknown emails stay out of the append-only log (flood protection) but are still counted for lockout
 select count(*) into v_before from public.platform_audit_logs;
 perform public.platform_record_login('nobody@evil.test', null, '6.6.6.6', 'bot', 'password', false, 'not_platform_admin');
 if (select count(*) from public.platform_audit_logs) <> v_before then raise exception 'FAIL unknown email written to audit log'; end if;
 if not exists(select 1 from public.platform_login_attempts where email = 'nobody@evil.test') then raise exception 'FAIL unknown email attempt not recorded'; end if;
 -- 403s of authenticated callers are audited as denied; normal MFA / password-change steps are not
 perform public.platform_log_api_request('00000000-0000-0000-0000-0000000000f2', 'billing.action', 403, 12, '7.7.7.7', 'forbidden:billing.manage', 'Mozilla/Analyst');
 if not exists(select 1 from public.platform_audit_logs where action = 'access.denied' and outcome = 'denied' and target_id = 'billing.action'
   and admin_email = 'analyst@radx.test' and user_agent = 'Mozilla/Analyst') then raise exception 'FAIL 403 not audited'; end if;
 select count(*) into v_before from public.platform_audit_logs;
 perform public.platform_log_api_request('00000000-0000-0000-0000-0000000000f2', 'me', 403, 3, '7.7.7.7', 'mfa_required', 'Mozilla/Analyst');
 if (select count(*) from public.platform_audit_logs) <> v_before then raise exception 'FAIL mfa_required step audited as denial'; end if;
 if not exists(select 1 from public.platform_api_requests where action = 'billing.action' and status = 403) then raise exception 'FAIL api request not logged'; end if;
 -- audit rows written inside RPCs pick up the forwarded user agent
 perform set_config('request.headers', '{"x-radx-client-ip":"8.8.8.8","x-radx-client-ua":"Mozilla/Gateway"}', true);
 perform private.platform_audit((select a from public.platform_admins a where a.email = 'owner@radx.test'), 'test.ua', 'test', 't1', null, null, null, 'ua test');
 if not exists(select 1 from public.platform_audit_logs where action = 'test.ua' and user_agent = 'Mozilla/Gateway' and ip = '8.8.8.8') then raise exception 'FAIL UA not stored'; end if;
 -- the whole hash chain (rows from before and after this migration) still verifies
 select count(*) into v_bad from (select l.hash, private.platform_audit_digest(l) d, l.prev_hash, lag(l.hash) over (order by l.id) prev from public.platform_audit_logs l) x
  where x.hash <> x.d or x.prev_hash is distinct from x.prev;
 if v_bad > 0 then raise exception 'FAIL audit chain broken (% rows)', v_bad; end if;
 -- a changed user agent breaks the chain (tamper evidence covers the new column)
 select l.* into r from public.platform_audit_logs l where l.action = 'test.ua';
 r.user_agent := 'tampered';
 if private.platform_audit_digest(r) = r.hash then raise exception 'FAIL user agent not covered by hash'; end if;
 raise warning 'ok login/MFA/403 audit, flood protection, user agent, hash chain intact';
end $$;
do $$ begin
 begin update public.platform_audit_logs set user_agent = 'tampered' where action = 'test.ua'; raise exception 'FAIL audit row editable';
 exception when insufficient_privilege then null; end;
 begin delete from public.platform_audit_logs where action = 'test.ua'; raise exception 'FAIL audit row deletable';
 exception when insufficient_privilege then null; end;
 raise warning 'ok audit log append-only';
end $$;
set role authenticated;
do $$ begin
 begin perform public.platform_log_api_request(null, 'x', 403, 1, 'ip', 'e', 'ua'); raise exception 'FAIL browser can write api log';
 exception when insufficient_privilege then null; end;
 begin perform public.platform_record_login('a@b.c', null, 'ip', 'ua', 'password', true, null); raise exception 'FAIL browser can write login log';
 exception when insufficient_privilege then null; end;
 raise warning 'ok browser cannot call the service-only loggers';
end $$;
reset role;
select 'PASSED (hardening)' as result;
