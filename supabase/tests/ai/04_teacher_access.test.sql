\set ON_ERROR_STOP 1
-- Teacher access (migration 20261216200000).
insert into school_tenants(school_id,school_name,admin_user_id) values ('SCHF','School F','ffffffff-0000-0000-0000-000000000001');
insert into school_user_roles(school_id,user_id,email,role,allowed_pages) values
 ('SCHF','ffffffff-0000-0000-0000-0000000000f1','teacher@f','Teacher','{Attendance,Fees,"Student Performance","Create Student",Buses,Routes}');
do $$ declare v jsonb; begin
  v := private.ai_access('SCHF','ffffffff-0000-0000-0000-0000000000f1');
  if not (v->>'allowed')::boolean then raise exception 'FAIL teacher not allowed: %', v; end if;
  if not (v->'capabilities' ? 'attendance' and v->'capabilities' ? 'academic_performance') then raise exception 'FAIL classroom caps missing: %', v; end if;
  if v->'capabilities' ?| array['fee_analysis','registrations','transport','people','reports','workflows','seating'] then raise exception 'FAIL teacher got non-classroom caps: %', v->'capabilities'; end if;
  raise notice 'PASS: teachers get classroom capabilities only, even with finance/admission/transport pages (%)', v->'capabilities';
  v := private.ai_access('SCHC','ffffffff-0000-0000-0000-0000000000f1');
  if (v->>'member')::boolean then raise exception 'FAIL teacher F is member of C'; end if;
  raise notice 'PASS: a teacher has no AI access to another school';
end $$;
update public.ai_school_settings set status='paused' where school_id='SCHC';
do $$ begin
  if (private.ai_access('SCHC','cccccccc-0000-0000-0000-0000000000c2')->>'allowed')::boolean then raise exception 'FAIL: teacher allowed in switched-off school'; end if;
  raise notice 'PASS: the Admin switch also turns AI off for teachers';
end $$;
select 'ALL TEACHER TESTS PASSED' as result;
