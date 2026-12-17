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

## Tests
- `npm run test:seating`: engine, model, print planning and the School Design round trip (22 tests).
- `supabase/tests/exam-seating/run.sh`: SQL suite on scratch Postgres 16 (22 checks).
- `tests/harness/seating.html` (via `npx vite`): the page against an in-memory database built from three School Design rooms.
