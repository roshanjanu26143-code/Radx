\set ON_ERROR_STOP 1
-- Simple mode (migration 20261216170000): AI is on by default, no setup.
insert into school_tenants(school_id,school_name,admin_user_id) values
 ('SCHC','School C','cccccccc-0000-0000-0000-000000000001'),('SCHD','School D','dddddddd-0000-0000-0000-000000000002');
insert into school_user_roles(school_id,user_id,email,role,allowed_pages) values
 ('SCHC','cccccccc-0000-0000-0000-0000000000c1','principal@c','Principal','{Students,"Attendance Reports"}'),
 ('SCHC','cccccccc-0000-0000-0000-0000000000c2','teacher@c','Teacher','{Students,"Attendance Reports"}'),
 ('SCHD','dddddddd-0000-0000-0000-0000000000d1','principal@d','Principal','{Students}');

do $$ declare v jsonb; n int; begin
  select count(*) into n from public.ai_capability_catalog;
  v := private.ai_access('SCHC','cccccccc-0000-0000-0000-000000000001');
  if not (v->>'allowed')::boolean or jsonb_array_length(v->'capabilities')<>n then raise exception 'FAIL admin C not on by default: %', v; end if;
  raise notice 'PASS: a school with no setup is on by default for its Admin (all % capabilities)', n;
  v := private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c1');
  if not (v->>'allowed')::boolean then raise exception 'FAIL principal C: %', v; end if;
  if v->'capabilities' ? 'fee_analysis' then raise exception 'FAIL: principal without fee pages got fee_analysis'; end if;
  if not (v->'capabilities' ? 'attendance') then raise exception 'FAIL: attendance missing'; end if;
  raise notice 'PASS: staff get it by default, still limited to their own app pages (%)', v->'capabilities';
  v := private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c2');
  if (v->>'allowed')::boolean or v->>'reason'<>'role_not_permitted' then raise exception 'FAIL teacher: %', v; end if;
  raise notice 'PASS: Teacher is still excluded';
  v := private.ai_access('SCHC','dddddddd-0000-0000-0000-0000000000d1');
  if (v->>'member')::boolean then raise exception 'FAIL: D principal member of C'; end if;
  v := private.ai_access('SCHC','dddddddd-0000-0000-0000-000000000002');
  if (v->>'allowed')::boolean then raise exception 'FAIL: D admin allowed in C'; end if;
  raise notice 'PASS: other schools'' users still have no access';
end $$;

-- Admin switch: off and back on, no terms or connection check.
set role authenticated; select set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-000000000001',false);
select (public.ai_set_school_status('SCHC','paused')->'settings'->>'status')='paused' as c_off;
do $$ begin
  begin perform public.ai_set_school_status('SCHD','paused'); raise exception 'FAIL: C turned D off';
  exception when insufficient_privilege then raise notice 'PASS: Admin C cannot switch School D'; end;
end $$;
reset role;
do $$ begin
  if (private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c1')->>'allowed')::boolean then raise exception 'FAIL: switched-off school allowed'; end if;
  if private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c1')->>'reason'<>'school_not_activated' then raise exception 'FAIL reason'; end if;
  if not (private.ai_access('SCHD','dddddddd-0000-0000-0000-0000000000d1')->>'allowed')::boolean then raise exception 'FAIL: D affected by C'; end if;
  raise notice 'PASS: Admin can turn AI off, other schools unaffected';
end $$;
set role authenticated; select set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-000000000001',false);
select (public.ai_set_school_status('SCHC','active')->'settings'->>'status')='active' as c_on;
reset role;
do $$ begin
  if not (private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c1')->>'allowed')::boolean then raise exception 'FAIL: turning back on did not work'; end if;
  raise notice 'PASS: Admin can turn it back on without setup or a connection check';
end $$;

-- RADX controls still win.
set role authenticated; select set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-00000000000c',false);
select public.ai_platform_set_school_limits('SCHD', null, null, true, 'test') is not null as d_suspended;
reset role;
do $$ begin
  if (private.ai_access('SCHD','dddddddd-0000-0000-0000-0000000000d1')->>'reason')<>'school_suspended' then raise exception 'FAIL: suspension ignored'; end if;
  raise notice 'PASS: RADX suspension still blocks';
end $$;
set role authenticated; select set_config('request.jwt.claim.sub','dddddddd-0000-0000-0000-000000000002',false);
do $$ begin
  begin perform public.ai_set_school_status('SCHD','active'); raise exception 'FAIL: D lifted suspension';
  exception when insufficient_privilege then raise notice 'PASS: a school still cannot lift a RADX suspension'; end;
end $$;
reset role;
update public.ai_platform_settings set service_enabled=false;
do $$ begin
  if (private.ai_access('SCHC','cccccccc-0000-0000-0000-000000000001')->>'reason')<>'service_disabled' then raise exception 'FAIL: service switch ignored'; end if;
  raise notice 'PASS: RADX service switch still turns AI off everywhere';
end $$;
update public.ai_platform_settings set service_enabled=true;
select 'ALL SIMPLE-MODE TESTS PASSED' as result;
