-- Exam seating: save, duplicate checks, publish snapshot, lock (RPC + direct writes), authorised revision, cascades.
\set ON_ERROR_STOP 1
insert into public.school_tenants values ('S1', 'School One', '11111111-1111-1111-1111-111111111111'), ('S2', 'School Two', '22222222-2222-2222-2222-222222222222');
insert into public.school_people values ('S1', 'P1', 'Asha', 'Student', '{"roll_number":"1"}'), ('S1', 'P2', 'Bala', 'Student', '{}'), ('S1', 'P3', 'Chitra', 'Student', '{}');
insert into public.school_exam_schedules(id, school_id, academic_year, exam_name, standard_name, section_name, subject_name, exam_date, start_time, end_time)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'S1', '2026-2027', 'Term 1', 'Std 6', 'A', 'Maths', '2026-12-22', '09:30', '12:30'),
         ('aaaaaaaa-0000-0000-0000-000000000002', 'S1', '2026-2027', 'Term 1', 'Std 7', 'A', 'Science', '2026-12-22', '09:30', '12:30');
insert into public.school_exam_rooms(id, school_id, room_name, capacity, bench_layout, design_meta) values ('bbbbbbbb-0000-0000-0000-000000000001', 'S1', 'BLK-A-GF-101', 4,
  '[{"benchNumber":7,"label":"R1C1","capacity":2,"seats":[{"seat":1},{"seat":2}]},{"benchNumber":9,"label":"R1C2","capacity":2,"seats":[{"seat":1},{"seat":2}]}]', '{"buildingName":"Block A","front":"north"}');

create function pg_temp.check(ok boolean, name text) returns void language plpgsql as $$ begin if not ok then raise exception 'FAIL %', name; end if; raise notice 'PASS %', name; end $$;
create function pg_temp.fails(sql text, pattern text, name text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm ilike '%' || pattern || '%' then raise notice 'PASS % (%)', name, sqlerrm; return; end if;
    raise exception 'FAIL % (wrong error: %)', name, sqlerrm;
  end;
  raise exception 'FAIL % (no error)', name;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

-- save draft with bench identifiers
select pg_temp.check(public.save_school_exam_seat_plan('S1', '[
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":7,"seat_number":1,"bench_label":"R1C1","seat_label":"1","seat_ref":"BLK-A-GF-101-BR1C1-S1"},
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000002","student_person_id":"P2","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":7,"seat_number":2,"bench_label":"R1C1","seat_label":"2","seat_ref":"BLK-A-GF-101-BR1C1-S2"}]'::jsonb, '[]'::jsonb) = 2, 'save draft');
select pg_temp.check((select seat_ref from public.school_exam_seat_assignments where student_person_id = 'P1') = 'BLK-A-GF-101-BR1C1-S1', 'seat reference stored');
select pg_temp.fails($q$select public.save_school_exam_seat_plan('S1', '[
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":1},
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000002","student_person_id":"P3","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":1}]'::jsonb, '[]'::jsonb)$q$, 'same seat', 'duplicate seat rejected');
select pg_temp.fails($q$select public.save_school_exam_seat_plan('S1', '[
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":1},
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":2}]'::jsonb, '[]'::jsonb)$q$, 'more than once', 'duplicate student rejected');

-- publish
select pg_temp.check(public.publish_school_exam_seat_plan('S1', '2026-2027', 'Term 1') = 1, 'publish revision 1');
select pg_temp.check((select seat_count = 2 and jsonb_array_length(rooms) = 1 and rooms->0->'design_meta'->>'buildingName' = 'Block A' and seats->0->>'student_name' = 'Asha' from public.school_exam_seat_publications), 'snapshot holds seats, names and room layout');
select pg_temp.fails($q$select public.publish_school_exam_seat_plan('S1', '2026-2027', 'Term 1')$q$, 'already published', 'cannot publish twice');

-- locked: RPC and direct writes are refused
select pg_temp.fails($q$select public.save_school_exam_seat_plan('S1', '[{"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":1}]'::jsonb, '[]'::jsonb)$q$, 'is published', 'save refused while published');
select pg_temp.fails($q$update public.school_exam_seat_assignments set bench_number = 9 where student_person_id = 'P1'$q$, 'published', 'direct update refused while published');
select pg_temp.fails($q$delete from public.school_exam_seat_assignments where student_person_id = 'P1'$q$, 'published', 'direct delete refused while published');
select pg_temp.fails($q$insert into public.school_exam_seat_assignments(school_id, exam_schedule_id, student_person_id, room_id, exam_date, start_time, end_time, bench_number, seat_number) values ('S1', 'aaaaaaaa-0000-0000-0000-000000000001', 'P3', 'bbbbbbbb-0000-0000-0000-000000000001', '2026-12-22', '09:30', '12:30', 9, 2)$q$, 'published', 'direct insert refused while published');
select pg_temp.fails($q$insert into public.school_exam_seat_publications(school_id, academic_year, exam_name, revision) values ('S1','2026-2027','Term 1',9)$q$, 'permission denied', 'publications not writable directly');

-- other school cannot revise / publish
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select pg_temp.fails($q$select public.open_school_exam_seat_revision('S1', '2026-2027', 'Term 1', 'not my school')$q$, 'Not authorized', 'other school cannot open a revision');
select pg_temp.check((select count(*) from public.school_exam_seat_publications) = 0, 'other school cannot read publications');
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

-- authorised revision
select pg_temp.fails($q$select public.open_school_exam_seat_revision('S1', '2026-2027', 'Term 1', 'x')$q$, 'reason', 'revision needs a reason');
select pg_temp.check(public.open_school_exam_seat_revision('S1', '2026-2027', 'Term 1', 'Bench R1C1 broken') = 1, 'revision opened');
select pg_temp.check(public.save_school_exam_seat_plan('S1', '[
  {"exam_schedule_id":"aaaaaaaa-0000-0000-0000-000000000001","student_person_id":"P1","room_id":"bbbbbbbb-0000-0000-0000-000000000001","exam_date":"2026-12-22","start_time":"09:30","end_time":"12:30","bench_number":9,"seat_number":1,"bench_label":"R1C2","seat_label":"1","seat_ref":"BLK-A-GF-101-BR1C2-S1"}]'::jsonb, '[]'::jsonb) = 1, 'save allowed during revision');
select pg_temp.check((select seats->0->>'bench_number' from public.school_exam_seat_publications where revision = 1) = '7', 'published snapshot preserved during revision');
select pg_temp.check(public.publish_school_exam_seat_plan('S1', '2026-2027', 'Term 1') = 2, 'publish revision 2');
select pg_temp.check((select string_agg(status, ',' order by revision) from public.school_exam_seat_publications) = 'superseded,published', 'old revision superseded');

-- cascades still work while published (schedule deleted)
reset role;
delete from public.school_exam_schedules where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from public.school_exam_seat_assignments where student_person_id = 'P1') = 0, 'schedule delete cascades while published');
select pg_temp.check((select count(*) from public.school_audit_logs where action like 'exam_seating.%') = 3, 'publish / revision audited');
\echo ALL EXAM SEATING TESTS PASSED
