# Usage, storage and billing

Control Center: **Acadamix > Usage, Storage & Billing**. School Admin: **Settings > Data & Storage**.

## Who sees what
- RADX sees each school's name, email and phone, the number and size of images and files, a record count, and charges. It never gets file names, kinds of data or previews.
- The breakdown by kind (student photos, documents and so on) is returned only to that school's Admin by `get_school_storage_center`.

## How it works
- `private.stg_tick()` runs every 5 minutes (cron `radx-storage-metering`). It compares `storage.objects` with a ledger, records uploads and deletions, updates today's usage and sends alerts.
- Included storage is the package allowance unless Pricing and alerts sets another number. Approved extra storage is `school_tenants.storage_extra_bytes`.
- Monthly charge = (average daily use, at most the approved limit, minus included storage) in GB with 2 decimals x price. Default price: Rs 6 per GB.
- A closed month and an issued invoice cannot be changed. Corrections are credit notes. A price rise starts next month at the earliest.
- An invoice is paid only when recorded payments cover it. Nothing is charged automatically.
- Alerts at 70, 85, 95 and 100 percent. At 100 percent uploads continue for 7 days with 10 percent extra room, then pause for schools in enforce mode. Schools in monitor mode are never blocked. Files are never deleted.
- Billing starts the month after the migration is applied.
- Database space is an estimate and is not billed. Backup size and data transfer per school are not available from the host.
- Not built: paying a storage invoice online (Razorpay is not configured).

## Tests and demo (local database only)
```
PGHOST=localhost PGUSER=postgres supabase/tests/storage-billing/run.sh

createdb radx_demo && supabase/tests/storage-billing/setup.sh radx_demo && psql -d radx_demo -f supabase/tests/storage-billing/demo_data.sql
node supabase/tests/storage-billing/demo-server.mjs          # answers /api/rpc and /rest/v1 on port 4100
```
Start Acadamix with `VITE_SUPABASE_URL=http://127.0.0.1:4100` and open `/tests/harness/billing.html`. For the Control Center, forward `/api/rpc` to port 4100 (the browser test does this with a Playwright route).
The 15 dummy schools refuse to load into any database not named `radx_demo` or `stg_test_*`.

## Release order
1. Merge.
2. Apply `20261229090000_storage_billing_core`, then `20261229090100_storage_billing_rpcs`. The first edits three live functions and stops without changing anything if they differ from what it expects.
3. Deploy `platform-admin`, then the Acadamix app. The Control Center deploys from main by itself; until steps 2 and 3 are done, its new pages show an error.

## Undo
Unschedule `radx-storage-metering`, then restore `private.sub_can_upload`, `platform_collect`, `platform_notify_from_event` and `sub_run_lifecycle` from the earlier migrations. Keep the bill tables.
