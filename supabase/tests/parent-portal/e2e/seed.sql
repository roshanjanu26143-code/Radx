-- Added to the made-up schools of transport-2/e2e/seed.sql: two examinations, attendance, a login for Announcements.
select school_id as sa from public.school_tenants where admin_email='admin@a.test' \gset
select school_id as sb from public.school_tenants where admin_email='admin@b.test' \gset
\set by 00000000-0000-0000-0000-0000000000a1
insert into public.school_people(school_id, person_id, record_type, full_name, created_by, details) values (:'sa','T1','Teacher','Meena R',:'by','{"phone":"9000000011"}');
update public.school_people set details = details||'{"academic_year":"2026-27","roll_number":"12","date_of_birth":"2016-05-14","gender":"Female"}' where school_id = :'sa' and person_id = 'ST1';
insert into public.school_exams(id, school_id, exam_name, exam_type, academic_year, start_date, end_date, status, classes, created_by) values
 ('60000000-0000-0000-0000-000000000001',:'sa','Quarterly Examination','Quarterly','2026-27',current_date-95,current_date-88,'published','[{"standard":"Standard 5","section":"A"}]',:'by'),
 ('60000000-0000-0000-0000-000000000002',:'sa','Half Yearly Examination','Half Yearly','2026-27',current_date-16,current_date-9,'published','[{"standard":"Standard 5","section":"A"}]',:'by');
insert into public.school_exam_schedules(id, school_id, academic_year, exam_name, exam_id, standard_name, section_name, subject_name, exam_date, start_time, end_time, max_marks, pass_marks, is_published, marks_submitted_at, created_by)
select ('6100000'||x||'-0000-0000-0000-00000000000'||g)::uuid, :'sa','2026-27', e.exam_name, e.id, 'Standard 5','A', n, e.start_date+g, '10:00','12:00',100,35,true,now(),:'by'
from (values (1),(2)) q(x) join public.school_exams e on e.id = ('60000000-0000-0000-0000-00000000000'||x)::uuid cross join (values (1,'English'),(2,'Mathematics'),(3,'Science'),(4,'Social Science'),(5,'Tamil')) v(g,n);
insert into public.school_exam_marks(school_id, exam_schedule_id, student_person_id, marks_obtained, is_absent, remarks, entered_by)
select :'sa', ('6100000'||x||'-0000-0000-0000-00000000000'||g)::uuid, s, m, false, r, :'by' from (values
 (1,1,'ST1',72,null),(1,2,'ST1',64,null),(1,3,'ST1',70,null),(1,4,'ST1',66,null),(1,5,'ST1',81,null),
 (2,1,'ST1',78,'Reads fluently'),(2,2,'ST1',91,'Excellent progress'),(2,3,'ST1',74,null),(2,4,'ST1',69,null),(2,5,'ST1',86,null),
 (2,1,'ST3',41,null),(2,2,'ST3',33,null),(2,3,'ST3',47,null),(2,4,'ST3',52,null),(2,5,'ST3',60,null)) v(x,g,s,m,r);
insert into public.school_attendance_sessions(id, school_id, attendance_date, session_code, standard_name, section_name, teacher_person_id)
select ('7000000'||(g % 2)||'-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid, :'sa', current_date - g/2 - 1, case when g % 2 = 0 then 'MORNING' else 'AFTERNOON' end, 'Standard 5','A','T1' from generate_series(0,59) g;
insert into public.school_attendance_marks(school_id, session_id, student_person_id, attendance_status) select school_id, id, 'ST1', case when attendance_date in (current_date-4, current_date-19) then 'ABSENT' else 'PRESENT' end from public.school_attendance_sessions where school_id = :'sa';
