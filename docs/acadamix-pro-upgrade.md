# Acadamix Pro upgrade

One upgrade of the school app: standards, timetable, exams, seating, marks, performance, transport, peoples, fees, connectors, campus safety, settings and support.

## Shared parts

- **Documents** (`src/features/documents`): every print and download is built from one `SchoolDoc` (PDF, Word, Excel) with the school's logo, name, address, contact, academic year, title and page numbers. Print uses the same PDF. Never print a page of the app itself.
- **Filter panel** (`src/features/common/FilterPanel.tsx`): the one filter button of a page. It holds the filters, Print and Download, for the filtered list or for everything.
- **Record view** (`src/features/common/DetailView.tsx`): "View" opens inside the page, with the menu kept and a Back button.

## Database

| Migration | What it adds |
|---|---|
| `20261228090050_acadamix_pro_academic` | page checks (`private.has_page`), permanent standard QR, exams with publishing, marks with absences, attendance sessions |
| `20261228090100_acadamix_pro_people_fees` | person photos (private bucket `school-person-photos`), Parent Book, fee receipts, signed discounts |
| `20261228090200_acadamix_pro_settings_support` | address change requests with proof, support tickets (private bucket `school-support`), bus positions, route stops with a place |

All three can be run twice. Nothing saved is deleted.

## Who can read what

- School records are only for the school's own Admin and active accounts, by page permission. Teachers use the attendance portal only.
- RADX company users read no school rows, photos or files. The exceptions are what a school itself sends in a request or ticket: those files open through `cc_request_file`, for five minutes, and each opening is written to the audit log.
- `supabase/tests/pro-upgrade/10_tests.sql` signs in as a RADX owner and checks this against every table that has a `school_id`.

## Going live

1. Merge. The Control Center deploys itself from `main`.
2. Straight after, run the three migrations in order.
3. Deploy the edge functions `platform-admin`, `gps-ingest` and `acadamix-ai`. They need the migrations.
4. Deploy the school app (`radx-os`).

Between steps 2 and 4 the old app can still read everything, but cannot save exam schedules, marks or fee payments: the migrations move those writes into checked functions. Keep that gap short and outside school hours.

To go back, redeploy the previous school app, pin the functions to the previous commit, and give the old app its direct writes again:

```sql
grant insert, update, delete on public.school_exam_schedules, public.school_exam_marks, public.school_fee_payments to authenticated;
```

Leave the migrations in place. They delete no records.

## Tests

`supabase/tests/pro-upgrade/setup.sh` builds a local Postgres database; `10_tests.sql` runs the checks. AI tools: `deno test` in `supabase/functions/_shared/ai/tests`. Seating: `npm run test:seating`.

Not tested with real hardware or accounts: a GPS tracker, a printer, a CCTV camera, an SMS provider.
