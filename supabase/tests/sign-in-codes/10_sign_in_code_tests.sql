create function pg_temp.ok(p boolean, m text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', m; end if; raise notice 'ok %', m; end $$;
create function pg_temp.act(u uuid, s uuid, path text default '/school_tenants') returns void language sql as $$
 select set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated','session_id',s)::text, false), set_config('request.path', path, false) $$;
create function pg_temp.blocked() returns boolean language plpgsql as $$ begin perform public.radx_check_sign_in(); return false; exception when sqlstate 'PT403' then return true; end $$;

insert into auth.users(id,email,email_confirmed_at) values ('00000000-0000-0000-0000-00000000000a','admin@a.test',now()),('00000000-0000-0000-0000-00000000000b','staff@a.test',now()),
 ('00000000-0000-0000-0000-00000000000c','radx@radx.test',now()),('00000000-0000-0000-0000-00000000000d','New@d.test',null);
insert into auth.sessions(id,user_id) select ('10000000-0000-0000-0000-00000000000'||right(id::text,1))::uuid, id from auth.users;
insert into auth.sessions(id,user_id) values ('20000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a');
insert into public.school_tenants(admin_user_id,school_id,school_name) values ('00000000-0000-0000-0000-00000000000a','S1','One'),('00000000-0000-0000-0000-00000000000d','S2','Two');
insert into public.school_user_roles(school_id,user_id,role) values ('S1','00000000-0000-0000-0000-00000000000b','Staff');
\set A '''00000000-0000-0000-0000-00000000000a''::uuid'
\set SA '''10000000-0000-0000-0000-00000000000a''::uuid'
\set SA2 '''20000000-0000-0000-0000-00000000000a''::uuid'
\set D '''00000000-0000-0000-0000-00000000000d''::uuid'
\set SD '''10000000-0000-0000-0000-00000000000d''::uuid'

select pg_temp.act(:A,:SA); select pg_temp.ok(not pg_temp.blocked(), 'switched off: nothing changes');
select private.set_sign_in_codes(true);
select pg_temp.ok((select 'pgrst.db_pre_request=public.radx_check_sign_in' = any(rolconfig) from pg_roles where rolname='authenticator'), 'switch installs the check before every request');
select pg_temp.ok(pg_temp.blocked(), 'school Admin without a code is blocked');
select pg_temp.act(:A,:SA,'/rpc/sign_in_code_status'); select pg_temp.ok(not pg_temp.blocked(), 'the status call stays open');
select pg_temp.ok((public.sign_in_code_status()->>'code_needed')::boolean, 'status says a code is needed');
select pg_temp.act('00000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b'); select pg_temp.ok(pg_temp.blocked(), 'staff without a code is blocked');
select pg_temp.act('00000000-0000-0000-0000-00000000000c','10000000-0000-0000-0000-00000000000c'); select pg_temp.ok(not pg_temp.blocked(), 'RADX Control Center admin is not affected');
select set_config('request.jwt.claims','{"role":"anon"}',false); set role anon; select public.radx_check_sign_in(); reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',false); set role service_role; select public.radx_check_sign_in(); reset role;
select pg_temp.ok(true, 'public pages and server functions are not affected');

create temp table r(k text primary key, v jsonb);
insert into r values ('b1', public.auth_otp_begin('30000000-0000-0000-0000-000000000001',:A,'sign_in',:SA,'h1','1.1.1.1',false));
select pg_temp.ok((select (v->>'sent')::boolean and (v->>'resend_in')::int=45 and (v->>'expires_in')::int=300 from r where k='b1'), 'first code is sent');
insert into r values ('b2', public.auth_otp_begin('30000000-0000-0000-0000-000000000002',:A,'sign_in',:SA,'h2','1.1.1.1',false));
select pg_temp.ok((select not (v->>'sent')::boolean and v->>'challenge_id'='30000000-0000-0000-0000-000000000001' from r where k='b2'), 'reloading the page keeps the code already sent');
insert into r values ('b3', public.auth_otp_begin('30000000-0000-0000-0000-000000000003',:A,'sign_in',:SA,'h3','1.1.1.1',true));
select pg_temp.ok((select v->>'reason'='wait' and (v->>'retry_in')::int between 40 and 45 from r where k='b3'), 'resend refused during the countdown');
select pg_temp.ok(public.auth_otp_check('30000000-0000-0000-0000-000000000001','sign_in',:A,:SA2,'h1')->>'reason'='expired', 'a code does not work for another session');
select pg_temp.ok(public.auth_otp_check('30000000-0000-0000-0000-000000000001','confirm_email',null,null,'h1')->>'reason'='expired', 'a sign-in code cannot be used to confirm an email');
insert into r values ('w', public.auth_otp_check('30000000-0000-0000-0000-000000000001','sign_in',:A,:SA,'no'));
select pg_temp.ok((select v->>'reason'='invalid' and (v->>'attempts_left')::int=4 from r where k='w'), 'wrong code: 4 attempts left');
select pg_temp.act(:A,:SA); select pg_temp.ok(pg_temp.blocked(), 'still blocked after a wrong code');
select pg_temp.ok((public.auth_otp_check('30000000-0000-0000-0000-000000000001','sign_in',:A,:SA,'h1')->>'ok')::boolean, 'right code is accepted');
select pg_temp.ok(not pg_temp.blocked(), 'session is open after the code');
select pg_temp.ok(public.auth_otp_check('30000000-0000-0000-0000-000000000001','sign_in',:A,:SA,'h1')->>'reason'='expired', 'a code works once');
select pg_temp.act(:A,:SA2); select pg_temp.ok(pg_temp.blocked(), 'another session of the same person still needs its own code');

select public.auth_otp_begin('30000000-0000-0000-0000-000000000004',:A,'sign_in',:SA2,'h4','1.1.1.1',false);
do $$ begin for i in 1..5 loop perform public.auth_otp_check('30000000-0000-0000-0000-000000000004','sign_in','00000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000a','no'); end loop; end $$;
select pg_temp.ok(public.auth_otp_check('30000000-0000-0000-0000-000000000004','sign_in',:A,:SA2,'h4')->>'reason'='locked', 'five wrong codes lock it, even for the right code');
select public.auth_otp_begin('30000000-0000-0000-0000-000000000005',:A,'sign_in',:SA2,'h5','1.1.1.1',true);
update public.auth_otp_challenges set expires_at=now()-interval '1 second' where id='30000000-0000-0000-0000-000000000005';
select pg_temp.ok(public.auth_otp_check('30000000-0000-0000-0000-000000000005','sign_in',:A,:SA2,'h5')->>'reason'='expired', 'an expired code is refused');
select public.auth_otp_begin(gen_random_uuid(),:A,'sign_in',:SA2,'h','1.1.1.1',true);
update public.auth_otp_challenges set created_at=created_at-interval '1 minute' where user_id=:A;
insert into r values ('b8', public.auth_otp_begin('30000000-0000-0000-0000-000000000008',:A,'sign_in',:SA2,'h8','1.1.1.1',true));
select pg_temp.ok((select (v->>'ok')::boolean from r where k='b8'), 'a new code can be sent after the countdown');
update public.auth_otp_challenges set created_at=created_at-interval '1 minute' where user_id=:A;
insert into r values ('b9', public.auth_otp_begin('30000000-0000-0000-0000-000000000009',:A,'sign_in',:SA2,'h9','1.1.1.1',true));
select pg_temp.ok((select v->>'reason'='limited' and (v->>'retry_in')::int between 1 and 900 from r where k='b9'), 'the sixth code in 15 minutes is refused');
select public.auth_otp_not_sent('30000000-0000-0000-0000-000000000008');
select pg_temp.ok((public.auth_otp_begin('30000000-0000-0000-0000-00000000000e',:A,'sign_in',:SA2,'h9','1.1.1.1',true)->>'ok')::boolean, 'a message the provider refused is not counted');

select pg_temp.ok(public.auth_otp_unconfirmed_user('NEW@d.test')=:D and public.auth_otp_unconfirmed_user('admin@a.test') is null, 'only unconfirmed accounts are found');
select public.auth_otp_begin('30000000-0000-0000-0000-00000000000a',:D,'confirm_email',null,'hd','2.2.2.2',false);
select pg_temp.ok(not public.auth_otp_use_proof('30000000-0000-0000-0000-00000000000a',:D,:SD), 'an unverified request is no proof');
select pg_temp.ok((public.auth_otp_check('30000000-0000-0000-0000-00000000000a','confirm_email',null,null,'hd')->>'user_id')::uuid=:D, 'email confirmed with a code');
select pg_temp.ok(not public.auth_otp_use_proof('30000000-0000-0000-0000-00000000000a',:A,:SA2), 'proof does not work for another person');
select pg_temp.ok(public.auth_otp_use_proof('30000000-0000-0000-0000-00000000000a',:D,:SD), 'no second code right after confirming');
select pg_temp.ok(not public.auth_otp_use_proof('30000000-0000-0000-0000-00000000000a',:D,:SD), 'proof works once');

select pg_temp.ok(not has_table_privilege('authenticated','public.auth_otp_challenges','select') and not has_table_privilege('anon','public.auth_otp_sessions','insert')
 and not has_table_privilege('authenticated','public.auth_otp_sessions','insert') and not has_table_privilege('authenticated','public.auth_otp_settings','update'), 'browsers cannot touch the code tables');
select pg_temp.ok(not exists(select 1 from pg_proc p where p.proname like 'auth_otp_%' and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute')))
 and not has_function_privilege('authenticated','private.set_sign_in_codes(boolean)','execute'), 'browsers cannot call the code functions');
delete from auth.sessions where id=:SA; select pg_temp.ok(not exists(select 1 from public.auth_otp_sessions where session_id=:SA), 'signing out forgets the session');
select private.set_sign_in_codes(false); select pg_temp.act(:A,:SA2); select pg_temp.ok(not pg_temp.blocked(), 'switching off opens sign-in again');
select pg_temp.ok(coalesce((select not exists(select 1 from unnest(rolconfig) c where c like 'pgrst.db_pre_request%') from pg_roles where rolname='authenticator'),true), 'switching off removes the check');
