# Hostel

Two pages, in the menu under **Hostel**.

- **Students**: add students from the student records. Name, class, photo and parent are read from the record every time, so a change there shows here. Only the room is typed in. **Mark leave** makes the student absent from the first day until **Mark back** is pressed; past the last day the row says "late". The filter button shows a past day, filters, and prints or exports.
- **Visitors**: **New entry** saves who came, for which student, and the time. **Mark exit** saves when they left. Everyone still inside stays in the list.

Absent here means absent from the hostel. The class attendance of teachers is not changed.

The Admin opens both pages. Other logins need the page "Hostel Students" or "Hostel Visitors". Every change is in the audit log under Hostel.

## Technical

- `supabase/migrations/20270105090000_hostel_simple.sql`: tables `hostel_students`, `hostel_leaves` and `hostel_visitors`, closed to the browser, and the `hostel_*` functions that check school, page and subscription. It also lets a Staff login be linked to its Staff record.
- `src/features/hostel/Hostel.tsx`: both pages.
- Release order: migration, then the `invite-school-user` function (it knows the two new pages), then the portal.
- Tests: `supabase/tests/hostel/run.sh` (database) and `supabase/tests/hostel/e2e` (browser), on a local Postgres only.
