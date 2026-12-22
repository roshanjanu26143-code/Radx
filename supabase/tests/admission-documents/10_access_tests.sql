-- u1 = Admin of S1, u2 = Admin of S2, u3 = S1 clerk with Documentation, u4 = S1 user with only Teachers page, u5 = S1 Teacher login
\set QUIET on
insert into auth.users select ('00000000-0000-0000-0000-00000000000'||g)::uuid from generate_series(1,5) g;
insert into public.school_tenants values ('S1','00000000-0000-0000-0000-000000000001'),('S2','00000000-0000-0000-0000-000000000002');
insert into public.school_people(school_id,person_id,record_type,full_name,details) values
 ('S1','ST1','Student','Asha','{"joining_standard":"Std 5","section":"A"}'),('S1','T_1','Teacher','Ravi','{"salary":"1"}'),
 ('S1','D1','Driver & Cleaner','Mani','{"role":"Driver"}'),('S2','ST1','Student','Other','{}');
insert into public.school_user_roles values
 ('S1','00000000-0000-0000-0000-000000000003','Staff','active','{Documentation}'),
 ('S1','00000000-0000-0000-0000-000000000004','Staff','active','{Teachers}'),
 ('S1','00000000-0000-0000-0000-000000000005','Teacher','active','{Documentation}');

create function pg_temp.act(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||n,false) $$;
create function pg_temp.add(s text, p text, d text, f text default null) returns void language sql as
$$ insert into public.school_person_documents(school_id,person_id,doc_type,file_name,storage_path,mime_type,size_bytes)
   values (s,p,d,'a.pdf',coalesce(f,s||'/'||p||'/'||d||'/'||gen_random_uuid()||'.pdf'),'application/pdf',100) $$;
create function pg_temp.fails(q text, label text) returns void language plpgsql as $$
begin
 begin execute q; exception when others then raise info 'ok  %', label; return; end;
 raise exception 'FAIL %', label;
end $$;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$
begin if c then raise info 'ok  %', label; else raise exception 'FAIL %', label; end if; end $$;
\o /dev/null
set role authenticated;

select pg_temp.act(1);
select pg_temp.add('S1','ST1','transfer_certificate');
select pg_temp.add('S1','T_1','bank_details');
select pg_temp.add('S1','D1','driving_license');
select pg_temp.ok((select count(*)=3 from public.school_person_documents),'admin adds documents for student, teacher and driver');
select pg_temp.fails($$select pg_temp.add('S1','ST1','pan_card')$$,'student cannot get a PAN card slot');
select pg_temp.fails($$select pg_temp.add('S1','T_1','driving_license')$$,'teacher cannot get a driving licence slot');
select pg_temp.fails($$select pg_temp.add('S1','NOPE','aadhaar')$$,'unknown person rejected');
select pg_temp.fails($$select pg_temp.add('S1','ST1','aadhaar','S1/T_1/aadhaar/x.pdf')$$,'path of another person rejected');
select pg_temp.fails($$select pg_temp.add('S1','T_1','aadhaar','S1/TX1/aadhaar/x.pdf')$$,'underscore in an ID is not a wildcard');
select pg_temp.fails($$select pg_temp.add('S2','ST1','aadhaar')$$,'admin cannot add to another school');
select pg_temp.add('S1','ST1','transfer_certificate') from generate_series(1,4);
select pg_temp.fails($$select pg_temp.add('S1','ST1','transfer_certificate')$$,'sixth file rejected');
insert into storage.objects(bucket_id,name,owner_id,metadata) values('school-admission-documents','S1/T_1/bank_details/a.pdf',auth.uid()::text,'{"size":100}');
select pg_temp.ok((select used_bytes=100 from public.get_school_storage_usage('S1') where category='staff_documents'),'storage usage counts the new bucket');

select pg_temp.act(2);
select pg_temp.ok((select count(*)=0 from public.school_person_documents),'other school sees no rows');
select pg_temp.ok((select count(*)=0 from storage.objects),'other school sees no files');
select pg_temp.fails($$insert into storage.objects(bucket_id,name) values('school-admission-documents','S1/ST1/aadhaar/x.pdf')$$,'other school cannot upload');
select pg_temp.fails($$select public.get_person_documents_overview('S1')$$,'other school cannot read the overview');

select pg_temp.act(3);
select pg_temp.ok((select count(*)=1 from storage.objects),'Documentation user reads files');
select pg_temp.add('S1','ST1','aadhaar');
insert into storage.objects(bucket_id,name,owner_id) values('school-admission-documents','S1/ST1/aadhaar/b.pdf',auth.uid()::text);
delete from storage.objects; delete from public.school_person_documents;
reset role;
select pg_temp.ok((select count(*)=7 from public.school_person_documents) and (select count(*)=1 from storage.objects),'Documentation user removes only their own uploads');
set role authenticated;
select pg_temp.ok((select jsonb_array_length(o->'people')=3 and jsonb_array_length(o->'documents')=7 and not (o::text like '%salary%') from public.get_person_documents_overview('S1') o),'overview lists people without profile details');

select pg_temp.act(4);
select pg_temp.ok((select count(*)=0 from public.school_person_documents) and (select count(*)=0 from storage.objects),'Teachers-page user cannot see documents or files');
select pg_temp.fails($$select public.get_person_documents_overview('S1')$$,'Teachers-page user cannot read the overview');
select pg_temp.act(5);
select pg_temp.fails($$select public.get_person_documents_overview('S1')$$,'Teacher login is always refused');

reset role;
update public.school_tenants set account_status='suspended' where school_id='S1';
set role authenticated;
select pg_temp.act(3);
select pg_temp.fails($$select public.get_person_documents_overview('S1')$$,'suspended school is blocked');
reset role;
select pg_temp.ok((select count(*)=9 from public.school_audit_logs) and (select bool_and(actor_user_id is not null) from public.school_audit_logs),'uploads and removals are audited');
delete from public.school_tenants where school_id='S1';
select pg_temp.ok((select count(*)=0 from public.school_person_documents),'removing a school removes its rows');
do $$ begin raise info 'ALL PASSED'; end $$;
