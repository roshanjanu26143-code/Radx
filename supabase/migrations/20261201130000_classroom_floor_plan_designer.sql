alter table public.school_exam_rooms
  add column if not exists layout_x integer not null default 0,
  add column if not exists layout_y integer not null default 0,
  add column if not exists layout_width integer not null default 1 check (layout_width > 0),
  add column if not exists layout_height integer not null default 1 check (layout_height > 0),
  add column if not exists bench_layout jsonb not null default '[]'::jsonb;

update public.school_exam_rooms
set bench_layout = (
  select coalesce(jsonb_agg(jsonb_build_object('benchNumber', n, 'capacity', 2) order by n), '[]'::jsonb)
  from generate_series(1, greatest(1, least(100, ceil(capacity::numeric / 2)::integer))) n
)
where jsonb_array_length(bench_layout) = 0;

comment on column public.school_exam_rooms.layout_x is 'Floor-plan horizontal grid coordinate';
comment on column public.school_exam_rooms.layout_y is 'Floor-plan vertical grid coordinate';
comment on column public.school_exam_rooms.bench_layout is 'Bench definitions with benchNumber and capacity per bench';
