# Academic Year Management

One Admin-only page, **Academic Year**, with eight tabs. It takes a school from one academic year to the next. Nothing closes, promotes or deletes by itself.

## The yearly steps

1. **Academic Year Setup**: enter the current year once, with the same name the fees and exams use (like `2026-27`), then create the next year. Check the promotion rules: section rule, order of the standards, and the exam that decides group eligibility.
2. **Overview**: the dashboard shows a notice when the closing period begins. **Start closing** asks for the password and the name of the year. The checklist names every missing record. Correct it, or accept it with a reason. Then confirm the records.
3. **Data Backup & Download**: **Make a verified backup**. The browser builds and encrypts the package, stores it, reads it back and compares every file and count. The password is shown once and is kept nowhere. Download the package to a school drive and write the password down, away from the drive.
4. **Higher Secondary Selection**: add the groups with seats, subjects and requirements, then open the selection. Families choose in the Parent Portal, or the office chooses for them. Each group is given only by approval, never above its seats.
5. **Student Promotion**: promote the school, standards, sections or single students. Retain, transfer, mark inactive or change a section. 10th Standard students who go to Higher Secondary are left out here.
6. **New Year Setup**: review the six parts and activate. Only now do students move. The old year becomes read-only. Students without an approved group stay unassigned until one is approved.
7. **Archived Years** and **Audit History**: records of finished years and every step taken.

Balances of a finished year can still be paid; they stay under that year. **Restore from a backup** adds records that are missing and never changes one that exists.

## What a backup does not hold

Camera recordings and evidence of Campus Safety, passwords and sign-in accounts. Records that belong to no year, such as people and buses, are saved as they are on that day.

## Going live

1. Run `supabase/migrations/20270107090000`, `…090100`, `…090200` and `…090300` in this order, in one go.
2. Deploy the functions `academic-archive` (new), `transport-api`, `qr-attendance` and `acadamix-ai`.
3. Deploy the portal, then the Parent Portal.

`academic-archive` checks the sign-in itself with `auth.getUser` and asks the database for the Admin right on every call.

## The second copy in Cloudflare R2

Without these settings the module works, with the school drive as the only copy outside Supabase.

1. In the Cloudflare dashboard open **R2 object storage** and create a private bucket, for example `radx-school-archives`.
2. On the R2 Overview, under Account Details, choose **Manage** next to API Tokens, then create an account API token with the permission **Object Read & Write** for that one bucket. The secret is shown once.
3. In Supabase, under Edge Functions, Secrets, add:

| Name | Value |
| --- | --- |
| `ARCHIVE_S3_ENDPOINT` | `https://<account id>.r2.cloudflarestorage.com` (a bucket with a jurisdiction has its own, such as `.eu.`) |
| `ARCHIVE_S3_BUCKET` | the bucket name |
| `ARCHIVE_S3_ACCESS_KEY_ID` | the Access Key ID |
| `ARCHIVE_S3_SECRET_ACCESS_KEY` | the Secret Access Key |

The next backup is then copied and read back. Older ones have **Copy now**. For protection against deletion, add a bucket lock rule in R2. With a lock, a copy that was interrupted cannot be repeated for the same version, so make a new backup instead.

## After the loss of the whole database

Take the package from the school drive, or join the parts from R2 in order into one `.zip` (`package.json` beside them says how). Set up the new project with all migrations and create the school with the same School ID. Open the package with 7-Zip and the password, and call `academic_archive_register(school_id, manifest)` with the service role and the content of `manifest.json`. The Admin can then use **Restore from a backup**. Links to sign-in accounts are not in the package and have to be made again.

## Technical

- Promotion is decided in `academic_year_promotions`; the class of a student changes only in `academic_year_activate`. The class of each finished year is kept in `academic_year_students`, and triggers refuse changes to a finished year.
- Start closing, backup, export, restore and activation need the password from the last 30 minutes (`amr` of the token), checked in the database.
- `src/features/academic-year`, `src/parent/Groups.tsx`, `supabase/functions/academic-archive`.
- Tests: `supabase/tests/academic-year/run.sh` (database) and `supabase/tests/academic-year/e2e` (browser, with a stand-in for R2), on a local Postgres only.
