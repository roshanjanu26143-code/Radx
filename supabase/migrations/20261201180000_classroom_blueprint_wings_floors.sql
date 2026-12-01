-- Classroom blueprint wings and floors
alter table public.school_exam_rooms
  add column if not exists wing_side text not null default 'North Side',
  add column if not exists floor_number integer not null default 1,
  add column if not exists side_order integer not null default 1;

alter table public.school_exam_rooms
  drop constraint if exists school_exam_rooms_wing_side_check;
alter table public.school_exam_rooms
  add constraint school_exam_rooms_wing_side_check
  check (wing_side in ('North Side','South Side','East Side','West Side'));

alter table public.school_exam_rooms
  drop constraint if exists school_exam_rooms_floor_number_check;
alter table public.school_exam_rooms
  add constraint school_exam_rooms_floor_number_check
  check (floor_number between 0 and 30);

create index if not exists school_exam_rooms_school_floor_wing_idx
  on public.school_exam_rooms (school_id, floor_number, wing_side, side_order);
