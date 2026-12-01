-- Persist the standard/section assigned to each designed classroom.
alter table public.school_exam_rooms
  add column if not exists allotted_standard text,
  add column if not exists allotted_section text,
  add column if not exists seats_per_bench integer not null default 2,
  add column if not exists bench_mode text not null default 'manual';

alter table public.school_exam_rooms
  drop constraint if exists school_exam_rooms_seats_per_bench_check;
alter table public.school_exam_rooms
  add constraint school_exam_rooms_seats_per_bench_check
  check (seats_per_bench in (2,3));

alter table public.school_exam_rooms
  drop constraint if exists school_exam_rooms_bench_mode_check;
alter table public.school_exam_rooms
  add constraint school_exam_rooms_bench_mode_check
  check (bench_mode in ('auto','manual'));
