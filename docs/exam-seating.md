# Exam seating from School Design

The school designs the classroom; the seating engine reads that design. Nothing assumes a grid, a bench count or a seat count.

## Data flow
1. **School Design → `school_exam_rooms`** (`src/features/school-design/examSync.ts`, on Save). For each exam room:
   - `bench_layout`: one entry per real bench: stable `benchNumber`, `label` (Bench ID, editable in the inspector), `capacity`, `available`, centre `xm/zm` (metres from room centre), `rotation`, `width/depth`, and `seats[]` with their own positions and `available` flag.
   - `design_meta`: building name/code, floor, room number/name, room size in metres, `front` (wall nearest the board), door side/offset, seat totals.
   - `capacity` = sum of available seats. Rooms whose benches are all unavailable are deactivated.
   - Bench numbers are stable: moving a bench keeps its number, new benches take the next free number, **Renumber benches** in the room inspector resequences on request.
2. **Seat Allotment** (`src/features/exam-seating/`):
   - `model.ts` parses rooms into benches/seats, fill order (front to back), seat codes (`<room>-B<bench ID>-S<seat>`), and layout diffs.
   - `engine.ts` allocates per exam session over the real seats only: same-bench seats and seats within the neighbour distance are neighbours; each seat goes to the cohort with the fewest clashes by the mixing rule (standard / subject / class / none); spare real seats are left EMPTY instead of seating clashing neighbours. `validatePlan` and `reassign` guard duplicates and unavailable seats.
   - `RoomChart.tsx` draws the real layout (front at the top, one uniform scale); used on screen (click to move/swap), on the invigilator print and on slips.
   - `printLayout.ts` picks orientation and scale from the room geometry; rooms that would print too small are cropped to the seating area and then split into page tiles.
3. **Publishing** (migration `20261217120000_exam_seating_from_school_design.sql`):
   - `publish_school_exam_seat_plan` stores an immutable snapshot (seats + room layouts) in `school_exam_seat_publications`.
   - While published, `save_school_exam_seat_plan` and direct writes (trigger) are refused. `open_school_exam_seat_revision` (exam managers, reason required, audited) unlocks changes; the published snapshot stays until the next publish.
   - Published exams are displayed and printed from the snapshot, and School Design changes since then are listed.

## 3D Exam Seating page (School Plan → 3D Exam Seating)
The same School Design in 3D, set up for one exam session at a time (`src/features/school-design/seating.ts`, `ui/SeatingPanel.tsx`, `scene/SeatingLayer.tsx`). It replaced the old first-person Simulation Mode game.
1. **Dataset**: pick an exam and its date/time. The papers of that slot come from `school_exam_schedules`; their students are the enrolled students whose standard (`joining_standard`, else `standard`) and section match.
2. **Rooms**: tick the classrooms / halls used for the session.
3. **Benches**: *Auto* replaces the benches of the ticked rooms with an even grid facing the board (a blackboard is added on the north wall when the room has none), either just enough seats for the session or every ticked room full. With shared benches, "just enough" lays out at least one bench per student of the largest group so the mixing rule can hold. *Manual* adds benches by clicking in the room, drags / resizes / rotates them, Del deletes, R turns 90°.
4. **Students**: *Auto* runs the Seat Allotment engine on the ticked rooms. *Manual*: pick a student (list or 3D) and click a free (green) seat; clicking another student swaps. Students are coloured by paper.
5. **Save** stores the design, syncs rooms to `school_exam_rooms` and writes the session's seats with `save_school_exam_seat_plan` as a draft. Invigilators, slips and publishing stay in Academic → Seat Allotment.

## Tests
- `npm run test:seating`: engine, model, print planning and the School Design round trip (30 tests, including the 3D Exam Seating logic).
- `supabase/tests/exam-seating/run.sh`: SQL suite on scratch Postgres 16 (22 checks).
- `tests/harness/seating.html` (via `npx vite`): the page against an in-memory database built from three School Design rooms.
- `tests/harness/school-plan.html` (via `npx vite`, `?editor` for the School Design editor): the 3D Exam Seating page against an in-memory database with empty classrooms.

## School Design workspace

School Plan is one workspace over one saved design (`school_design_projects.design`). Its tabs are Floor plan, Rooms,
Classroom allotment and Exam seating, and each can be seen as the 2D blueprint (`scene/Blueprint.tsx`) or in 3D
(`scene/Viewport.tsx`). No database change is needed: walls, openings, bench sizes, reserved seats and class seats are
part of the design JSON.

- **Openings** (`openings.ts`): rooms start with built-in doors and windows. "Make doors and windows editable" turns them
  into objects; any door or window object cuts the wall it stands in, in 2D and 3D.
- **Class allotment** (`classAllotment.ts`): `room.standard` and `room.section` link a room to a section, and
  `design.classSeats` keeps who sits where. Students are always read from `school_people`.
- **Exam rules** (`seating.ts`, `exam-seating/engine.ts`): standard and section mixing, who may share a room, students per
  bench and the least distance between students. Reserved, unavailable and overlapping benches are never filled, and
  rooms used by another exam at an overlapping time are blocked.
- **Publishing** uses `publish_school_exam_seat_plan` and `open_school_exam_seat_revision`, as on the Seat Allotment page.
- **Reports** (`seatReports.ts`, `ui/Reports.tsx`): student list, invigilator report and room plan, printed or as Excel
  (`src/utils/xlsx.ts`).

Try it without a server: `npx vite` with any `VITE_SUPABASE_*` values, then `/tests/harness/school-plan.html?editor`
(add `&dark` for the dark theme).
