# Import from Excel

Pages where records are added have a box with two buttons: **Download template** and **Upload filled Excel**. A correct file creates the records at once.

| Page | One row is |
|---|---|
| Admission: Student, Teacher, Staff, Driver & Cleaner | one person |
| Academic: Subjects | one subject, for one or more standards (`1, 2, 3`, `6-8`, `All`) |
| Transport: Routes, Buses, Students | one route with its stops, one bus, one student on a bus |
| Finance: Fees Structure | one fee, for one or more standards |

- The file is read in the browser. The records go through the same tables, permissions and plan limits as the forms. There is no new table or server function.
- Every row is checked first. If a row is wrong, nothing is saved and the page lists the row number and what to correct. The correct rows can then be created alone.
- Rows that are already saved are skipped, so the same file can be uploaded again after a correction or a lost connection. A person is recognised by the admission number, or by name with date of birth (students) or mobile number (others).
- Teachers and staff are created without a password. Their logins are made under Settings, Users & Passwords. Passwords do not belong in an Excel file.
- When admission SMS is switched on, the page says that parents will get a message and waits for a click.
- Only the school Admin gets the Section column, because roll numbers of the whole class are written again in A–Z order.
- At most 3,000 rows and 5 MB per file.

Code: `src/features/excel-import`. Tests: `npm run test:import`, and `supabase/tests/excel-import/e2e/ui.mjs` in a browser.
