insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, m from (values ('a1','admin@a.test'),('a2','admin@b.test'),('b1','warden@a.test'),('b2','chief@a.test'),('b3','cash@a.test'),('b4','principal@a.test')) v(x,m);
insert into public.school_tenants(school_id, school_name, city_town, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('SA','Green Valley Public School','Ambur','00000000-0000-0000-0000-0000000000a1','admin@a.test','PREMIUM','trial',now()+interval '9 days'),
 ('SB','Hill View School','Vellore','00000000-0000-0000-0000-0000000000a2','admin@b.test','PREMIUM','trial',now()+interval '9 days');
select school_id as sa from public.school_tenants where admin_email='admin@a.test' \gset
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details)
select :'sa', 'ST'||lpad(g::text,3,'0'), 'Student', case when g%2=1 then (array['Arjun','Karthik','Rahul','Vikram','Imran','Joel','Surya','Naveen','Pranav','Dinesh'])[1+(g/2)%10] else (array['Asha','Divya','Meera','Fathima','Kavya','Nisha','Priya','Riya','Sneha','Anitha'])[1+(g/2)%10] end||' '||(array['Kumar','Raj','Selvam','Mohan','Iyer','Paul','Basha'])[1+g%7], '00000000-0000-0000-0000-0000000000a1',
 jsonb_build_object('admission_number','GV-2026-'||lpad(g::text,3,'0'),'joining_standard','Standard '||(6+g%5),'section',(array['A','B'])[1+g%2],'gender',case when g%2=1 then 'Male' else 'Female' end,'academic_year','2026-27','father_name',(array['Ravi','Suresh','Mohan','Basha','Paul'])[1+g%5],'father_phone','98765'||lpad(g::text,5,'0'),'primary_contact','Father') from generate_series(1,70) g;
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'sa','SF01','Staff','Selvi Raman','00000000-0000-0000-0000-0000000000a1','{"phone":"9000000001"}');
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by,person_id) values (:'sa','00000000-0000-0000-0000-0000000000b1','warden@a.test','Staff',array['Hostel Visitors'],'active','00000000-0000-0000-0000-0000000000a1','SF01');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal2"}',false);
do $$ declare s text := (select school_id from public.school_tenants where admin_email='admin@a.test'); t date := (now() at time zone 'Asia/Kolkata')::date; g int; begin
 for g in 1..18 loop perform public.hostel_add_students(s, array['ST'||lpad(g::text,3,'0')], (100+(g+1)/2)::text); end loop;
 update public.hostel_students set joined_on = t-30;
 perform public.hostel_mark_leave(s,'ST004',t-1,t+2,'Home visit'); perform public.hostel_mark_leave(s,'ST009',t-3,t-1,'Fever'); perform public.hostel_mark_leave(s,'ST012',t+3,t+5,'Family function');
 perform public.hostel_visitor_entry(s,'ST003','Suresh Mohan','9876511111','Father','Brings winter clothes'); update public.hostel_visitors set exit_at = now();
 perform public.hostel_visitor_entry(s,'ST006','Latha Paul','9876522222','Mother','Meets the student');
end $$;
