# Per-school SMS automation (MSG91, TRAI/DLT)

Location: **Connectors → SMS** (the shared Settings → Common Setup → Connectors hub links here).

Each school connects **its own** SMS provider account, DLT Principal Entity, sender header and approved templates.
RADX never uses a shared sender. Credentials are encrypted in Supabase Vault and never returned to the browser.

## Pieces

| Layer | What |
|---|---|
| Migration | `supabase/migrations/20261215110000_sms_automation.sql` |
| Tables | `sms_connections`, `sms_provider_accounts`, `sms_sender_headers`, `sms_dlt_entities`, `sms_templates`, `sms_automations`, `sms_message_queue`, `sms_message_logs`, `sms_delivery_reports`, `sms_consent_records`, `sms_usage`, `sms_webhook_events` |
| Admin RPCs (school Admin only, checked with `auth.uid()`) | `sms_get_overview`, `sms_save_dlt_entity`, `sms_save_sender_header`, `sms_save_template_mapping`, `sms_delete_template`, `sms_save_automation`, `sms_save_settings`, `sms_set_consent`, `sms_preview`, `sms_activate`, `sms_pause`, `sms_send_broadcast` |
| Service-role RPCs | `sms_internal_*` (credential store/read, template upsert, claim/finish queue, apply delivery report, disconnect) |
| Edge Functions | `sms-connector` (admin API: connect, verify, import/sync templates, test SMS, rotate webhook, disconnect), `sms-queue-worker` (cron), `sms-delivery-webhook` (MSG91 reports) |
| Shared code | `supabase/functions/_shared/sms/` — `types.ts` (adapter contract), `msg91.ts`, `mock.ts`, `providers.ts` |
| UI | `src/features/sms/` |

Suggested service names map to: provider-connection / credential-service / dlt-validation / template-service → `sms-connector` + RPCs;
message-service / automation-engine → `private.sms_enqueue*` + module triggers + `sms_run_scheduled_automations`;
queue-worker → `sms-queue-worker`; delivery-webhook → `sms-delivery-webhook`; usage-service → `sms_usage` trigger; consent-service → `sms_set_consent` + enqueue checks.

## Delivery workflow

Acadamix event (trigger) → school from the row → automation enabled? → recipient by the school's rule (primary contact by default) →
opt-out / consent → DLT template approved + header active + every variable present → `sms_message_logs` + `sms_message_queue`
(idempotency key per event + recipient) → `sms-queue-worker` sends with **that school's** key → MSG91 request id stored →
delivery webhook → status update (never backwards) → `sms_usage` → SMS History.

Enqueue never raises into the caller: attendance, fees and admission always save even if SMS fails.

Wired events: admission confirmed / number generated (new Student in `school_people`), absent (`school_attendance_marks`),
payment confirmation / receipt (`school_fee_payments`), exam timetable (`school_exam_schedules` published), bus route update
(`school_transport_routes`), circulars (SMS rows of `school_announcement_deliveries`). Scheduled: fee due, fee overdue, exam reminder
(every 15 min, sent at the school's chosen IST hour 09–20). Manual "Send now": application received, document reminder, attendance alert,
academic announcement, results available, transport schedule change / alert, holiday, emergency, event reminder.

Retries: temporary errors back off 2, 4, 8, 16 minutes … (max 5 attempts, cap 1 h). Permanent errors stop. A revoked key marks the
connection **Connection Expired** and holds messages for up to 48 h.

## Deploy (needs explicit approval each time)

1. Apply the migration to the Supabase project (creates tables, Vault worker secret and two pg_cron jobs).
2. Deploy Edge Functions:
   - `sms-connector` (verify JWT on)
   - `sms-queue-worker` (verify JWT **off**; authenticated by the Vault-held `x-sms-worker-secret` header)
   - `sms-delivery-webhook` (verify JWT **off**; authenticated by the per-school webhook token)
3. Optional, development only: Edge Function secret `SMS_ENABLE_MOCK_PROVIDER=true` shows a "Simulated provider". Never set it in production.
4. Deploy the frontend.

## What each school must do (DLT prerequisites — RADX cannot do these)

1. Register the school/trust as a **Principal Entity** on an operator DLT portal (Jio, Airtel, Vi, BSNL…).
2. Register a 6-letter **header** (transactional/service) and every **content template** with `{#var#}` variables.
3. Create an **MSG91 account in the school's name**, link the PE ID, and add the same DLT templates in MSG91.
4. In RADX: Connect (Auth Key) → DLT details → import templates by MSG91 Template ID → map variables → test SMS → Activate → switch on automations.
5. In MSG91 → Webhook (New): "On Report Received", JSON, paste the delivery-report URL shown once after connecting.

## Tests

- `supabase/tests/sms/run.sh` — runs the migration on a throwaway local Postgres with stubs and checks two-school isolation,
  duplicate prevention, opt-out, unapproved templates, retries, delivery reports, disconnect, scheduler, broadcast (70 checks).
- `deno test supabase/functions/_shared/sms/msg91_test.ts` — MSG91 template conversion and webhook parsing.

## Not verified yet

- Live MSG91 calls (needs a real school account). Endpoint shapes follow MSG91 docs; `balance.php` response format and
  `getTemplateVersions` field names should be confirmed with the first real account.
- MSG91 webhooks are unsigned; security relies on the secret per-school URL token (rotate from Setup → Connect account).
