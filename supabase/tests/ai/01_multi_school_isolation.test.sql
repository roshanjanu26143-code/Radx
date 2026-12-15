\set ON_ERROR_STOP 1
-- ===== Fixture: two schools, admins, role users, a RADX operator =====
insert into school_tenants(school_id,school_name,admin_user_id) values
 ('SCHA','School A','aaaaaaaa-0000-0000-0000-000000000001'),('SCHB','School B','bbbbbbbb-0000-0000-0000-000000000002');
insert into school_user_roles(school_id,user_id,email,role,allowed_pages) values
 ('SCHA','aaaaaaaa-0000-0000-0000-0000000000a1','principal@a','Principal','{Students,"Attendance Reports"}'),
 ('SCHA','aaaaaaaa-0000-0000-0000-0000000000a2','cashier@a','Cashier-Staff','{Fees,"Pending Fees"}'),
 ('SCHB','bbbbbbbb-0000-0000-0000-0000000000b1','principal@b','Principal','{Students}');
insert into private.company_admin_members values ('cccccccc-0000-0000-0000-00000000000c','active','operator');

-- ===== School A admin configures AI =====
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select public.ai_save_school_setup('SCHA', array['school_info','student_analytics','attendance','fee_analysis','documents'],
  '[{"role":"Principal","enabled":true,"capabilities":["school_info","student_analytics","attendance","fee_analysis"]},{"role":"Cashier-Staff","enabled":false,"capabilities":["fee_analysis"]}]', 90, true, 3) is not null as saved;
do $$ begin
  begin perform public.ai_set_school_status('SCHA','active'); raise exception 'FAIL: activated without verification';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: activation refused without a verified backend check (%)', sqlerrm; end;
  begin perform public.ai_get_school_setup('SCHB'); raise exception 'FAIL: A read B setup';
  exception when insufficient_privilege then raise notice 'PASS: Admin A cannot read School B AI setup'; end;
  begin perform public.ai_save_school_setup('SCHB', array['school_info'], '[]', 30, true); raise exception 'FAIL: A changed B setup';
  exception when insufficient_privilege then raise notice 'PASS: Admin A cannot change School B AI setup (frontend school id is not trusted)'; end;
  begin update public.ai_school_settings set status='active' where school_id='SCHA'; raise exception 'FAIL: direct write';
  exception when insufficient_privilege then raise notice 'PASS: browser cannot write AI settings directly'; end;
  begin insert into storage.objects(bucket_id,name) values ('ai-knowledge','SCHB/x/evil.pdf'); raise exception 'FAIL: cross-school upload';
  exception when insufficient_privilege then raise notice 'PASS: Admin A cannot upload into School B knowledge folder'; end;
  insert into storage.objects(bucket_id,name) values ('ai-knowledge','SCHA/11111111-1111-1111-1111-111111111111/policy.pdf');
  raise notice 'PASS: Admin A can upload into own knowledge folder';
  begin perform public.ai_platform_overview(30); raise exception 'FAIL: school admin opened RADX console';
  exception when insufficient_privilege then raise notice 'PASS: school admin cannot open RADX platform administration'; end;
end $$;
reset role;

-- Direct DB write of "active" without a verification is rejected by a constraint too.
do $$ begin
  begin update public.ai_school_settings set status='active' where school_id='SCHA'; raise exception 'FAIL: active without verification';
  exception when check_violation then raise notice 'PASS: "active" requires a stored successful verification'; end;
end $$;

-- ===== AI service (service role) records a real verification for A; B is set up separately =====
set role service_role;
update public.ai_school_settings set last_verified_at=now(), last_verification='{"ok":true}' where school_id='SCHA';
insert into public.ai_school_settings(school_id,status,terms_accepted_at,last_verified_at,last_verification) values ('SCHB','active',now(),now(),'{"ok":true}');
insert into public.ai_school_capabilities(school_id,capability,enabled) values ('SCHB','school_info',true),('SCHB','documents',true);
insert into public.ai_role_permissions(school_id,role,enabled,capabilities) values ('SCHB','Principal',true,'{school_info,documents}');
reset role;

set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select (public.ai_set_school_status('SCHA','active')->'settings'->>'status') = 'active' as a_activated;
reset role;

-- ===== Effective access =====
do $$ declare v jsonb; begin
  v := private.ai_access('SCHA','aaaaaaaa-0000-0000-0000-0000000000a1');
  if not (v->>'allowed')::boolean then raise exception 'FAIL principal A not allowed: %', v; end if;
  if v->'capabilities' ? 'fee_analysis' then raise exception 'FAIL: Principal without finance pages got fee_analysis'; end if;
  if not (v->'capabilities' ? 'attendance') then raise exception 'FAIL: attendance missing'; end if;
  raise notice 'PASS: role capabilities = school capabilities ∩ role grant ∩ existing app pages (%)', v->'capabilities';
  v := private.ai_access('SCHA','aaaaaaaa-0000-0000-0000-0000000000a2');
  if (v->>'allowed')::boolean or v->>'reason'<>'role_not_permitted' then raise exception 'FAIL cashier: %', v; end if;
  raise notice 'PASS: roles the Admin did not enable are refused';
  v := private.ai_access('SCHA','bbbbbbbb-0000-0000-0000-0000000000b1');
  if (v->>'member')::boolean then raise exception 'FAIL: School B principal treated as School A member'; end if;
  raise notice 'PASS: a user of School B is not a member of School A';
  v := private.ai_access('SCHA','bbbbbbbb-0000-0000-0000-000000000002');
  if (v->>'allowed')::boolean then raise exception 'FAIL: B admin allowed in A'; end if;
  raise notice 'PASS: School B admin has no access to School A AI';
end $$;

-- ===== Conversations, messages, documents, usage (written by the AI service) =====
set role service_role;
insert into ai_conversations(id,school_id,user_id,title) values
 ('a0000000-0000-0000-0000-000000000001','SCHA','aaaaaaaa-0000-0000-0000-0000000000a1','A principal chat'),
 ('a0000000-0000-0000-0000-000000000002','SCHA','aaaaaaaa-0000-0000-0000-000000000001','A admin chat'),
 ('b0000000-0000-0000-0000-000000000001','SCHB','bbbbbbbb-0000-0000-0000-0000000000b1','B principal chat');
insert into ai_messages(school_id,conversation_id,user_id,role,content) values
 ('SCHA','a0000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-0000000000a1','user','attendance of standard 5'),
 ('SCHB','b0000000-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-0000000000b1','user','fee pending secret B');
do $$ begin
  begin insert into ai_messages(school_id,conversation_id,user_id,role,content) values ('SCHB','a0000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-0000000000a1','user','x');
    raise exception 'FAIL: message linked across schools';
  exception when foreign_key_violation then raise notice 'PASS: a message cannot attach to another school''s conversation'; end;
end $$;
insert into ai_documents(id,school_id,title,file_name,mime_type,size_bytes,storage_path,status) values
 ('da000000-0000-0000-0000-000000000001','SCHA','A Fee Policy','a.txt','text/plain',10,'SCHA/da/a.txt','indexed'),
 ('db000000-0000-0000-0000-000000000001','SCHB','B Fee Policy','b.txt','text/plain',10,'SCHB/db/b.txt','indexed');
do $$ begin
  begin insert into ai_documents(school_id,title,file_name,mime_type,size_bytes,storage_path) values ('SCHA','x','x','text/plain',1,'SCHB/zz/x.txt');
    raise exception 'FAIL: path outside school';
  exception when check_violation then raise notice 'PASS: document storage path must sit in its own school folder'; end;
  begin insert into ai_document_chunks(school_id,document_id,chunk_index,content,embedding) values ('SCHA','db000000-0000-0000-0000-000000000001',0,'x',array_fill(0.1::real, array[384])::extensions.vector);
    raise exception 'FAIL: chunk linked across schools';
  exception when foreign_key_violation then raise notice 'PASS: a chunk cannot attach to another school''s document'; end;
end $$;
insert into ai_document_chunks(school_id,document_id,chunk_index,content,embedding) values
 ('SCHA','da000000-0000-0000-0000-000000000001',0,'School A late fee is 100 rupees after the due date',array_fill(0.1::real, array[384])::extensions.vector),
 ('SCHB','db000000-0000-0000-0000-000000000001',0,'School B late fee is 500 rupees after the due date',array_fill(0.1::real, array[384])::extensions.vector);
insert into ai_usage_logs(school_id,user_id,request_kind,status,input_tokens,output_tokens) values
 ('SCHA','aaaaaaaa-0000-0000-0000-0000000000a1','chat','success',100,50),
 ('SCHB','bbbbbbbb-0000-0000-0000-0000000000b1','chat','success',999,999);
do $$ declare n int; begin
  select count(*) into n from public.ai_internal_match_chunks('SCHA', array_fill(0.1::real, array[384])::extensions.vector, 'late fee', 10) where content like '%School B%';
  if n<>0 then raise exception 'FAIL: School B chunk retrieved for School A'; end if;
  select count(*) into n from public.ai_internal_match_chunks('SCHA', array_fill(0.1::real, array[384])::extensions.vector, 'late fee', 10);
  if n<>1 then raise exception 'FAIL: expected 1 School A chunk, got %', n; end if;
  raise notice 'PASS: retrieval returns only the requesting school''s chunks';
end $$;
update ai_documents set status='processing' where id='da000000-0000-0000-0000-000000000001';
do $$ begin
  if exists(select 1 from public.ai_internal_match_chunks('SCHA', array_fill(0.1::real, array[384])::extensions.vector, 'late fee', 10)) then raise exception 'FAIL: non-indexed doc retrieved'; end if;
  raise notice 'PASS: documents being re-indexed are not retrievable';
end $$;
delete from ai_documents where id='da000000-0000-0000-0000-000000000001';
do $$ begin
  if exists(select 1 from ai_document_chunks where document_id='da000000-0000-0000-0000-000000000001') then raise exception 'FAIL: chunks survived delete'; end if;
  raise notice 'PASS: deleting a document removes its chunks from retrieval';
end $$;
reset role;

-- School A principal: sees own conversation only
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-0000000000a1',false);
do $$ declare n int; begin
  select count(*) into n from ai_conversations; if n<>1 then raise exception 'FAIL: principal sees % conversations', n; end if;
  select count(*) into n from ai_messages where content like '%secret B%'; if n<>0 then raise exception 'FAIL: B message visible'; end if;
  select count(*) into n from ai_usage_logs; if n<>0 then raise exception 'FAIL: non-admin sees usage'; end if;
  select count(*) into n from ai_documents; if n<>0 then raise exception 'FAIL: non-admin sees documents table'; end if;
  begin perform count(*) from ai_document_chunks; raise exception 'FAIL: chunks readable';
  exception when insufficient_privilege then null; end;
  begin insert into ai_messages(school_id,conversation_id,user_id,role,content) values ('SCHA','a0000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-0000000000a1','assistant','forged');
    raise exception 'FAIL: browser wrote a message';
  exception when insufficient_privilege then null; end;
  update ai_conversations set title='Renamed' where id='a0000000-0000-0000-0000-000000000001';
  begin update ai_conversations set user_id='aaaaaaaa-0000-0000-0000-000000000001' where id='a0000000-0000-0000-0000-000000000001'; raise exception 'FAIL: owner change';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS: users see and rename only their own conversations; messages/chunks/usage are not writable or readable';
  select count(*) into n from public.ai_search_conversations('SCHB',''); if n<>0 then raise exception 'FAIL: search into B'; end if;
  select count(*) into n from public.ai_search_conversations('SCHA','attendance'); if n<>1 then raise exception 'FAIL: search own (%).', n; end if;
  raise notice 'PASS: conversation search is limited to the user''s own school conversations';
end $$;
-- School A admin: cannot see the principal's private conversation; sees only A usage
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
do $$ declare n int; v jsonb; begin
  select count(*) into n from ai_conversations; if n<>1 then raise exception 'FAIL: admin sees % conversations', n; end if;
  select count(*) into n from ai_usage_logs where school_id='SCHB'; if n<>0 then raise exception 'FAIL: A admin sees B usage'; end if;
  v := public.ai_get_school_usage('SCHA', 30);
  if (v->'totals'->>'input_tokens')::int <> 100 then raise exception 'FAIL usage mix: %', v->'totals'; end if;
  begin perform public.ai_get_school_usage('SCHB', 30); raise exception 'FAIL: usage B';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS: usage records are separated per school';
end $$;
-- Admin pauses School A: School B keeps working
select (public.ai_set_school_status('SCHA','paused')->'settings'->>'status')='paused' as a_paused;
reset role;
do $$ begin
  if (private.ai_access('SCHA','aaaaaaaa-0000-0000-0000-0000000000a1')->>'allowed')::boolean then raise exception 'FAIL: paused school still allowed'; end if;
  if not (private.ai_access('SCHB','bbbbbbbb-0000-0000-0000-0000000000b1')->>'allowed')::boolean then raise exception 'FAIL: B affected by A pause'; end if;
  raise notice 'PASS: disabling School A does not affect School B';
end $$;

-- ===== Quotas =====
set role service_role;
update ai_school_settings set daily_request_limit=1 where school_id='SCHB';
do $$ declare v jsonb; begin
  v := public.ai_internal_check_quota('SCHB','bbbbbbbb-0000-0000-0000-0000000000b1');
  if (v->>'allowed')::boolean or v->>'reason'<>'daily_limit' then raise exception 'FAIL quota: %', v; end if;
  v := public.ai_internal_check_quota('SCHA','aaaaaaaa-0000-0000-0000-0000000000a1');
  if not (v->>'allowed')::boolean then raise exception 'FAIL: A limited by B quota: %', v; end if;
  raise notice 'PASS: per-school daily request limits are enforced independently';
end $$;
-- Action audit is append-only
insert into ai_action_audit_logs(school_id,event) values ('SCHA','proposed');
do $$ begin
  begin update ai_action_audit_logs set event='executed'; raise exception 'FAIL audit mutable';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: AI action audit log is append-only'; end;
end $$;
reset role;

-- ===== RADX operator =====
set role authenticated; select set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-00000000000c',false);
do $$ declare v jsonb; begin
  v := public.ai_platform_overview(30);
  if jsonb_array_length(v->'schools')<>2 then raise exception 'FAIL overview'; end if;
  v := public.ai_platform_set_school_limits('SCHB', 50, 100000, true, 'Billing review');
  raise notice 'PASS: RADX operator sees all schools and can suspend one';
end $$;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000002',false);
do $$ begin
  begin perform public.ai_set_school_status('SCHB','active'); raise exception 'FAIL: school reactivated a suspension';
  exception when insufficient_privilege then raise notice 'PASS: a school cannot lift a RADX suspension'; end;
end $$;
reset role;
-- Retention
update ai_conversations set last_message_at=now()-interval '400 days' where id='a0000000-0000-0000-0000-000000000002';
select private.ai_apply_retention();
do $$ begin
  if exists(select 1 from ai_conversations where id='a0000000-0000-0000-0000-000000000002') then raise exception 'FAIL retention'; end if;
  if not exists(select 1 from ai_conversations where id='a0000000-0000-0000-0000-000000000001') then raise exception 'FAIL retention removed recent'; end if;
  raise notice 'PASS: conversations older than the school retention period are deleted';
end $$;
select 'ALL TESTS PASSED' as result;
