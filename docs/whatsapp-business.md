# WhatsApp Business (Meta Cloud API) — per-school connector

**On hold (2026-12-23):** schools are not offered WhatsApp. `src/features/whatsapp/available.ts` hides the connector card and the announcement channel; set it to `true` to bring them back.

Settings → Connectors → WhatsApp Business.
Every school connects **its own** WhatsApp Business Account and phone number through Meta Embedded Signup.
RADX never sends from a shared number. Meta bills each school directly for its messages.

## Architecture

| Spec service | Where it lives |
|---|---|
| whatsapp-onboarding | Edge Function `whatsapp-onboarding` (Admin-only API: config, start, cancel, complete, verify, sync_templates, create_template, send_test, activate, deactivate, disconnect) |
| whatsapp-token-service | `_shared/whatsapp/token-service.ts` (code exchange, `debug_token` validation, AES-256-GCM encryption bound to school id) |
| whatsapp-registration | `_shared/whatsapp/registration.ts` (asset validation, `/register` with random PIN, `subscribed_apps`) |
| whatsapp-webhook | Edge Function `whatsapp-webhook` (signature check, school from verified phone/WABA mapping, dedupe by event key) |
| whatsapp-template-sync | `_shared/whatsapp/template-sync.ts` (sync + template requests with named variables) |
| whatsapp-message-service | `_shared/whatsapp/message-service.ts` |
| whatsapp-automation-engine | SQL: `private.whatsapp_enqueue` + triggers on admission, attendance, fee payments, exam schedules, transport routes/allotments, announcements; daily `whatsapp_run_scheduled_automations` (fee due, fee pending, exam reminder) |
| whatsapp-delivery-worker | Edge Function `whatsapp-delivery-worker`, called every minute by pg_cron with a Vault-held key |
| whatsapp-usage-service | SQL: `whatsapp_usage` updated by `whatsapp_finish_message` / `whatsapp_apply_status` |

Flow: Acadamix event → automation enabled? → template approved? → consent → recipient → `whatsapp_message_queue`
(unique `school_id + idempotency_key`) → tenant worker (school's own token + phone number id) → Cloud API → webhook →
`whatsapp_message_logs` status (sent → delivered → read, monotonic) → usage.

Tables (migration `20261215100000_whatsapp_business_platform.sql`): whatsapp_connections, whatsapp_business_accounts,
whatsapp_phone_numbers, whatsapp_credentials, whatsapp_templates, whatsapp_automations, whatsapp_message_queue,
whatsapp_message_logs, whatsapp_webhook_events, whatsapp_consent_records, whatsapp_usage.

Security: RLS on all tables, read only by `private.is_school_admin(school_id)`; no browser writes (admin RPCs re-check the
Admin); `whatsapp_credentials` has no policy and no grant; composite FKs keep child rows in the same school; partial unique
indexes give each active WABA / phone number id exactly one school; `connected` is impossible without server verification
(check constraint); triggers swallow their own errors so attendance and fee writes never fail because of WhatsApp.

Announcements: rows with `channel='whatsapp'` in `school_announcement_deliveries` are routed to the school's own queue and
marked `skipped`, so the old shared Twilio WhatsApp sender is no longer used.

## RADX provider setup (one-time, done by RADX in Meta)

1. Meta Business Portfolio for RADX, business verification completed.
2. Meta Developer app (type Business) with the WhatsApp product and Facebook Login for Business.
3. Become a Tech Provider (Independent Tech Provider onboarding) and pass App Review for
   `whatsapp_business_management` and `whatsapp_business_messaging` (Advanced access).
4. Facebook Login for Business → Configurations → create a WhatsApp Embedded Signup configuration (latest version). Copy its Configuration ID.
5. App domains / allowed JS SDK domains: `radx-os.vercel.app` (and any custom domain). HTTPS only.
6. Webhooks: callback `https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/whatsapp-webhook`, verify token = `WHATSAPP_WEBHOOK_VERIFY_TOKEN`,
   subscribe the WhatsApp Business Account fields `messages`, `message_template_status_update`, `message_template_quality_update`,
   `template_category_update`, `phone_number_quality_update`, `phone_number_name_update`, `account_update`.

## Supabase secrets (Edge Functions)

| Secret | Value |
|---|---|
| `META_APP_ID` | Meta app id |
| `META_APP_SECRET` | Meta app secret (also verifies webhook signatures) |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Embedded Signup configuration id |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | any long random string, same as in the Meta webhook settings |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. Back this up in a password manager: without it stored tokens cannot be decrypted (schools would need to reconnect). |
| `META_GRAPH_API_VERSION` | optional, default `v25.0` |
| `RADX_ALLOWED_ORIGINS` | optional CORS list, default `https://radx-os.vercel.app,http://localhost:5173` |

Until the first four are set the page shows "not enabled yet" and no connection can be made.

## Deploy

1. Apply the migration (creates tables, triggers, the Vault worker key and two cron jobs).
2. Deploy `whatsapp-onboarding`, `whatsapp-webhook`, `whatsapp-delivery-worker` with `verify_jwt = false`
   (each authenticates itself: Admin session, Meta signature, Vault worker key) and the `_shared/whatsapp` files.
3. Set the secrets above, then deploy the frontend.

## Backup and recovery

All WhatsApp data is in Postgres and covered by Supabase backups / PITR. Credentials are encrypted with a key that is
not in the database: restore the key from its backup together with the database. If the key is lost, schools reconnect
(Connect → Meta window), and nothing else is lost. Queued messages survive outages; expired tokens hold messages instead of failing them.

## Tests

* `supabase/tests/whatsapp/` — SQL security and behaviour suite for two schools (RLS isolation, staff/anon denial,
  duplicate prevention, opt-out, failure isolation, retry/backoff, webhook status ordering, disconnect isolation, expiry hold).
  Run against a scratch Postgres: stubs file, then the migration, then the test file.
* `supabase/functions/_shared/whatsapp/tests/` — `deno test --allow-env` (signature, encryption, payloads, template validation, error classes).
