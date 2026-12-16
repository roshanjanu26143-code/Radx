\set ON_ERROR_STOP 1
-- Registrations capability (migration 20261216190000).
insert into school_tenants(school_id,school_name,admin_user_id) values ('SCHE','School E','eeeeeeee-0000-0000-0000-000000000001');
insert into school_user_roles(school_id,user_id,email,role,allowed_pages) values
 ('SCHE','eeeeeeee-0000-0000-0000-0000000000e1','office@e','Staff','{"Create Student"}'),
 ('SCHE','eeeeeeee-0000-0000-0000-0000000000e2','acc@e','Accountant-Staff','{Fees}');
do $$ declare v jsonb; begin
  v := private.ai_access('SCHE','eeeeeeee-0000-0000-0000-000000000001');
  if not (v->'capabilities' ? 'registrations') then raise exception 'FAIL admin lacks registrations: %', v; end if;
  v := private.ai_access('SCHE','eeeeeeee-0000-0000-0000-0000000000e1');
  if not (v->'capabilities' ? 'registrations') then raise exception 'FAIL office staff with Create Student lacks registrations: %', v; end if;
  v := private.ai_access('SCHE','eeeeeeee-0000-0000-0000-0000000000e2');
  if v->'capabilities' ? 'registrations' then raise exception 'FAIL accountant without Create pages got registrations'; end if;
  raise notice 'PASS: registrations only for the Admin and roles with a Create page';
end $$;
set role service_role;
insert into public.ai_action_requests(school_id,user_id,action_type,title,params,preview,idempotency_key)
  values ('SCHE','eeeeeeee-0000-0000-0000-000000000001','create_person','New admission','{}','{}','k1');
do $$ begin
  begin insert into public.ai_action_requests(school_id,user_id,action_type,title,params,preview,idempotency_key)
    values ('SCHE','eeeeeeee-0000-0000-0000-000000000001','delete_everything','x','{}','{}','k2'); raise exception 'FAIL: unknown action type accepted';
  exception when check_violation then raise notice 'PASS: only known action types can be stored'; end;
end $$;
reset role;
select 'ALL REGISTRATION TESTS PASSED' as result;
