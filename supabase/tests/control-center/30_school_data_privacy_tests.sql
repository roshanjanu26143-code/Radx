-- RADX company users see contact details, plans, counts and sizes, never a school's records.
reset role;
insert into storage.objects(bucket_id, name, metadata) values ('school-person-documents', 'S1/Asha Secretname/aadhaar.pdf', '{"size":"77","mimetype":"application/pdf"}');
select pg_temp.act('00000000-0000-0000-0000-0000000000f1','aal2',true);
set role authenticated;
select pg_temp.expect_error($$select public.cc_school_people('S1','students','checking a ticket')$$, '%private to the school%', 'super owner cannot list students');
select pg_temp.expect_error($$select public.cc_school_people('S1','users','checking a ticket')$$, '%private to the school%', 'super owner cannot list school users');
select pg_temp.expect_error($$select public.cc_ai_conversation(gen_random_uuid(),'checking a ticket')$$, '%private to the school%', 'super owner cannot open AI conversations');
select pg_temp.expect_error($$select public.cc_database_preview('school_people',10,0,'checking data shape')$$, '%rows cannot be opened%', 'super owner cannot open database rows');
do $$ declare v jsonb; n text; begin
 v := public.cc_storage_overview();
 if v::text like '%Secretname%' then raise exception 'FAIL storage overview shows a file name'; end if;
 if (v->'total'->>'files')::int < 1 or jsonb_array_length(v->'by_mimetype') < 1 then raise exception 'FAIL storage counts are missing'; end if;
 if (v->'buckets')::text || (v->'by_mimetype')::text || (public.cc_school_detail('S1')->'storage'->'by_bucket')::text ~ 'school-|application/' then raise exception 'FAIL storage shows kinds of documents'; end if;
 if public.cc_database_overview()->>'tables' ~ '"school_|"ai_|"objects"' then raise exception 'FAIL database page names school tables'; end if;
 raise warning 'ok storage overview gives counts and sizes without file names';
 v := public.cc_users_list(null,null,0);
 if exists(select 1 from jsonb_array_elements(v->'rows') r where r->>'kind' <> 'platform_admin') then raise exception 'FAIL users list shows school accounts'; end if;
 if (public.cc_users_list(null,'school_role',0)->>'total')::int <> 0 then raise exception 'FAIL school staff can still be filtered'; end if;
 raise warning 'ok users list holds RADX administrators only';
 v := public.cc_school_detail('S1');
 if v->'school'->>'contact_email' is null or v->'counts'->>'students' is null then raise exception 'FAIL school page lost contact or counts'; end if;
 if jsonb_array_length(v->'activity') + jsonb_array_length(v->'students_by_standard') <> 0 then raise exception 'FAIL school page shows school records'; end if;
 if public.cc_logs('school',null,null,null,0)->'rows' <> '[]'::jsonb then raise exception 'FAIL logs show school activity'; end if;
 foreach n in array array['select public.cc_overview()','select public.cc_emails_overview(0)','select public.cc_database_overview()',$q$select public.cc_logs('all',null,null,null,0)$q$] loop execute n; end loop;
 raise warning 'ok school page, logs and overviews keep contact details and counts only';
end $$;
reset role;
do $$ declare n text; begin
 select string_agg(c.relname, ', ') into n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p')
  and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'));
 if n is not null then raise exception 'FAIL signed-out visitors can reach: %', n; end if;
 raise warning 'ok signed-out visitors cannot reach any table';
end $$;
