# Hostel Management

The main menu item **Hostel** has 13 pages. It uses the students, parents, staff, logins, Finance and audit log that already exist.

| Page | Page name in `allowed_pages` |
|---|---|
| Overview, Buildings, Rooms & beds | `Hostel Overview`, `Hostel Buildings`, `Rooms & Beds` |
| Student allocation, Attendance, Visitors | `Hostel Allocation`, `Hostel Attendance`, `Hostel Visitors` |
| Food & mess, Complaints, Fees | `Food & Mess`, `Hostel Complaints`, `Hostel Fees` |
| Leave, Staff, Reports, Settings | `Hostel Leave`, `Hostel Staff`, `Hostel Reports`, `Hostel Settings` |

## Who may do what
Every call checks four things in the database: the school, the plan (`hostel.management`), the page of the login, and the hostel right with its buildings.

- The school Admin may do everything.
- **Hostel > Staff management** links an employee to a login, a role, buildings and rights. Rights: buildings, allocate, attendance, visitor_register, visitor_approve, mess, complaints, leave_review, leave_approve, movement, fees, settings.
- A login with a hostel page but no hostel role sees all buildings and changes nothing. A warden sees only their own buildings.
- The person who reviewed a leave request cannot also approve it, unless they are the Admin or review is switched off in the settings.
- The hostel tables cannot be read or written from the browser. All access goes through the `public.hostel_*` functions, and pictures are in the private bucket `hostel-files`.

There are no student logins. Staff record leave, complaints and feedback for students and parents.

## Fees
A hostel charge is a row in `school_fee_structures` with `student_person_id` set, so it belongs to one student. Collection, receipts, discounts, pending fees and SMS or WhatsApp reminders work as before in Finance. The hostel keeps only the fee plans, the concessions and which charge came from which plan. There is no second payment table.

## Alerts and suggestions
Suggested beds, late returns, repeated absence, sessions that were not marked, overdue complaints, overdue fees and occupancy notes are plain rules in the database (`private.hostel_alerts`) and the page. No student data is sent to an AI service for them.

## Setting it live
1. Run the three migrations `20270104090000_hostel_core`, `20270104090100_hostel_daily`, `20270104090200_hostel_fees_reports`, in this order and **before** the new frontend: Finance reads the new column `student_person_id`. Running them again is safe.
2. Deploy the functions `invite-school-user` (new page names) and `acadamix-ai` (hostel charges in fee answers).
3. Release the frontend.

The first migration also corrects two rules outside the hostel: a Staff login may now be linked to its Staff record, and a login may have up to 100 pages.

## Tests
- Database: `PGHOST=… PGUSER=… PGPASSWORD=… supabase/tests/hostel/run.sh`
- Browser: `TOOLS=<folder with deno and postgrest> supabase/tests/hostel/e2e/up.sh`, a build with the local URL and key, then `node supabase/tests/hostel/e2e/ui.mjs`. The people in `e2e/seed.sql` are made up and exist only in that local database.
