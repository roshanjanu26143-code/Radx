-- Two schools of made-up people. School A has a route with four stops placed on the map; the app itself makes every code, device and trip.
insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, m from (values ('a1','admin@a.test'),('a2','admin@b.test'),('b2','cash@a.test')) v(x,m);
insert into public.school_tenants(school_id, school_name, city_town, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('SA','Green Valley Public School','Ambur','00000000-0000-0000-0000-0000000000a1','admin@a.test','PREMIUM','trial',now()+interval '9 days'),
 ('SB','Hill View School','Vellore','00000000-0000-0000-0000-0000000000a2','admin@b.test','PREMIUM','trial',now()+interval '9 days');
select school_id as sa from public.school_tenants where admin_email='admin@a.test' \gset
select school_id as sb from public.school_tenants where admin_email='admin@b.test' \gset
insert into public.school_user_roles(school_id,user_id,email,role,allowed_pages,status,created_by) values (:'sa','00000000-0000-0000-0000-0000000000b2','cash@a.test','Cashier-Staff',array['Fees'],'active','00000000-0000-0000-0000-0000000000a1');
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details)
select case when s='A' then :'sa' else :'sb' end, id, t, n, case when s='A' then '00000000-0000-0000-0000-0000000000a1' else '00000000-0000-0000-0000-0000000000a2' end::uuid, d::jsonb from (values
 ('A','ST1','Student','Asha Ravi','{"joining_standard":"Standard 5","section":"A","father_name":"Ravi Kumar","father_phone":"9876500001"}'),
 ('A','ST2','Student','Bala Ravi','{"joining_standard":"Standard 2","section":"B","father_name":"Ravi Kumar","father_phone":"9876500001"}'),
 ('A','ST3','Student','Chitra Mohan','{"joining_standard":"Standard 5","section":"A","mother_name":"Latha Mohan","mother_mobile":"9876500003"}'),
 ('A','ST4','Student','Dinesh S','{"joining_standard":"Standard 7","section":"A","father_name":"Suresh","father_phone":"9876500004"}'),
 ('A','ST5','Student','Esther P','{"joining_standard":"Standard 7","section":"A","father_name":"Paul","father_phone":""}'),
 ('A','D1','Driver & Cleaner','Murugan K','{"phone":"9000000009"}'),('A','D2','Driver & Cleaner','Selvi R','{"phone":"9000000010"}'),
 ('B','ST1','Student','Other Child','{"joining_standard":"Standard 5","section":"A","father_name":"Someone","father_phone":"9876500001"}')) v(s,id,t,n,d);
insert into public.school_transport_routes(id,school_id,route_name,start_point,end_point) values ('20000000-0000-0000-0000-000000000001',:'sa','Ambur East','Bethlehem Colony','School'),('20000000-0000-0000-0000-000000000002',:'sa','Ambur North','Periyankuppam','School'),('20000000-0000-0000-0000-000000000003',:'sb','Other','Town','School');
insert into public.school_transport_stops(id,school_id,route_id,stop_name,stop_order,latitude,longitude,pickup_time,drop_time) select ('30000000-0000-0000-0000-00000000000'||g)::uuid, :'sa','20000000-0000-0000-0000-000000000001',n,g,la,lo,p::time,d::time from (values
 (1,'Bethlehem Colony',12.7800,78.7000,'07:30','16:40'),(2,'Railway Station Road',12.7815,78.7092,'07:38','16:32'),(3,'Gandhi Nagar',12.7850,78.7184,'07:46','16:24'),(4,'Old Bus Stand',12.7900,78.7276,'07:54','16:16')) v(g,n,la,lo,p,d);
insert into public.school_transport_buses(id,school_id,route_id,registration_number,bus_number,capacity,driver_person_id,cleaner_person_id) values
 ('40000000-0000-0000-0000-000000000001',:'sa','20000000-0000-0000-0000-000000000001','TN 23 BB 1988','12',40,'D1','D2'),('40000000-0000-0000-0000-000000000002',:'sa','20000000-0000-0000-0000-000000000002','TN 23 CD 4410',null,32,null,null),('40000000-0000-0000-0000-000000000003',:'sb','20000000-0000-0000-0000-000000000003','TN 23 ZZ 9999',null,32,null,null);
insert into public.school_transport_allotments(school_id,student_person_id,route_id,bus_id,pickup_stop_id,start_date) values
 (:'sa','ST1','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003',current_date-30),
 (:'sa','ST2','20000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000002',null,current_date-30),
 (:'sa','ST3','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',current_date-30),
 (:'sa','ST5','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',current_date-30);
