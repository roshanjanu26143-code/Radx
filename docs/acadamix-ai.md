# Acadamix AI: multi-school AI assistant

Acadamix AI is a real LLM-powered assistant inside RADX Acadamix. One central AI service, run by RADX, serves every school. Each school's settings, conversations, documents, retrieval, usage and permissions are isolated.

## Architecture

```
Browser (React)                    Supabase Edge Function: acadamix-ai            Providers
───────────────                    ────────────────────────────────────           ─────────
AiChat / AiLauncher  ── JWT ──▶   resolveCaller(): verify JWT, re-derive        Anthropic Messages API
AiSettings (Admin)                school membership + role (never trusts the     (Claude Opus 5.5, fallback
PlatformAdmin (RADX)              school_id sent by the browser), quotas          Sonnet 5.5; routed by
                                  │                                               ai_platform_models)
                                  ├─ chat: SSE stream, tool loop (≤ 8 rounds)
                                  │    └─ 21 read-only tools → Supabase with the   Supabase.ai gte-small
                                  │       USER's JWT (existing RLS applies) +      (embeddings, in-runtime,
                                  │       explicit school_id filter                 no extra key)
                                  ├─ verify / status / platform_health
                                  ├─ confirm_action (announcement drafts only)
                                  └─ document_register / delete / reindex
Postgres: ai_* tables (RLS), RPCs for setup/usage/platform, pgvector + full-text hybrid search, pg_cron retention.
```

* **No credentials in the browser.** Model keys exist only as edge-function secrets (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`). Admins never enter keys, model names or endpoints.
* **No arbitrary SQL.** The model can only call the fixed tools in `supabase/functions/_shared/ai/tools.ts`. Each tool validates its input, re-checks the capability, reads through the caller's own JWT (so existing RLS and role permissions stay authoritative), filters by the verified school id and returns only minimal fields. Student phone numbers are never sent to the model.
* **Actions need explicit confirmation.** The only action is "draft an announcement". The model proposes it (an `ai_action_requests` row with a 30-minute expiry). The user presses Confirm in the UI, and the service re-checks permissions and saves a draft announcement through the user's own JWT. Nothing is sent to parents. Deleting students, changing fees, marks, permissions or settings is not possible from AI.
* **Untrusted content.** Tool results and document excerpts are wrapped and treated as data. The system prompt tells the model never to follow instructions inside them.
* **AI downtime never affects the app.** The launcher hides itself if the service is unreachable. Every AI page shows a clear error with Retry.

## Where things live

| Area | Path |
|---|---|
| Migration (tables, RLS, RPCs, storage bucket, cron) | `supabase/migrations/20261215130000_acadamix_ai_platform.sql` |
| Edge function router | `supabase/functions/acadamix-ai/index.ts` |
| Auth + tenant resolution | `supabase/functions/_shared/ai/context.ts` |
| Provider abstraction, routing, fallback | `supabase/functions/_shared/ai/provider.ts` |
| Chat loop, history compaction, usage logging | `supabase/functions/_shared/ai/chat.ts` |
| Data tools (modules A–J) | `supabase/functions/_shared/ai/tools.ts`, `data.ts` |
| Documents (validate, extract, chunk, embed) | `supabase/functions/_shared/ai/documents.ts` |
| Verify, confirm action, documents, platform health | `supabase/functions/_shared/ai/admin.ts` |
| Chat UI, floating launcher | `src/features/ai-assistant/AiChat.tsx`, `AiLauncher.tsx` |
| Settings → AI Assistant (wizard, dashboard, documents, RADX platform) | `src/features/ai-assistant/AiSettings.tsx`, `DocumentsManager.tsx`, `PlatformAdmin.tsx` |

## Tables

`ai_platform_settings` (singleton global limits), `ai_platform_models` (routing order and costs), `ai_service_health`, `ai_capability_catalog`, `ai_school_settings`, `ai_school_capabilities`, `ai_role_permissions`, `ai_knowledge_sources`, `ai_conversations`, `ai_messages`, `ai_conversation_summaries`, `ai_documents`, `ai_document_chunks` (vector(384) + tsvector), `ai_usage_logs`, `ai_action_requests`, `ai_action_audit_logs` (append-only).

Browser roles can only `select` what they own (school Admin: settings, usage, documents, audit; any user: their own conversations and messages). All writes go through `security definer` RPCs or the edge function. Composite foreign keys `(id, school_id)` make cross-school rows impossible.

## Access rules

A user can use AI when all of these hold, computed by `private.ai_access()`:

1. They are the school Admin (`school_tenants.admin_user_id`) or have an active `school_user_roles` row.
2. The central service is enabled and the school's AI is on. **Simple mode** (migration `20261216170000`): AI is on by default for every school with no setup. Only `paused` (the Admin switched it off in Settings → AI Assistant) or `suspended` (RADX; the school cannot lift it) block it.
3. Their role is an AI member role (Principal, Assistant Principal, Correspondent, Academic Director, Accountant-Staff, Cashier-Staff, Staff, Teacher). Teachers (migration `20261216200000`) get classroom capabilities only (school info, attendance, students, performance, exams, timetable, documents); RLS limits their rows to their assigned classes and own attendance sessions. A role setting saved earlier by a school still applies.
4. Capabilities = school capabilities (all, unless the school saved a list earlier) ∩ role grant (all by default) ∩ capabilities whose required pages overlap the role's `allowed_pages`. Existing Roles & Permissions stay authoritative, and data tools still read with the user's own JWT.

The Admin's on/off switch (`ai_set_school_status`) needs no terms step or connection check any more.

## Deployment

1. Apply the migration to the Supabase project (it installs the `vector` extension into `extensions`).
2. Deploy the function: `supabase functions deploy acadamix-ai --no-verify-jwt` (the function verifies the JWT itself, and the deploy must include `supabase/functions/_shared/ai/`).
3. Set secrets on the function:
   * One model key (at least one is required):
     * `GEMINI_API_KEY`: the **free option**, a Google AI Studio key on the Gemini API free tier (see "Model providers").
     * `ANTHROPIC_API_KEY`: paid, from RADX's Anthropic Console account.
   * `RADX_ALLOWED_ORIGINS` (optional, comma-separated; default `https://radx-os.vercel.app,http://localhost:5173`).
4. Add RADX operators to `private.company_admin_members` so they see the RADX Platform tab.
5. Deploy the frontend (Vercel).
6. Nothing to do per school: AI is on by default. Admins can switch it off in Settings → AI Assistant.

Until step 3 is done, chat honestly reports `provider_not_configured`.

## Model providers

Chat models live in `ai_platform_models` (RADX Platform tab). The service uses, in priority order, only the enabled models whose provider key is set:

| Priority | Provider | Model | Key |
|---|---|---|---|
| 10, 20 | anthropic | Claude Opus 5.5, Claude Sonnet 5.5 | `ANTHROPIC_API_KEY` |
| 30, 40 | google | Gemini 3.8 Flash, Gemini 3.5 Flash-Lite (free tier) | `GEMINI_API_KEY` |

So with only the Gemini key set, Gemini answers; if RADX later adds the Anthropic key, Claude takes over automatically with Gemini as the fallback.

Gemini is called through its native `generateContent` REST API (`_shared/ai/gemini.ts`). The class translates the stored Anthropic-shaped history (text, tool_use, tool_result) to Gemini `contents` and back, and keeps Gemini's `thoughtSignature` on the stored tool_use block (`_gemini_sig`, stripped before anything is sent to Anthropic). Answers arrive in one piece instead of streaming word by word.

**Free-tier caveats (Google AI Studio, Dec 2026).** Google no longer publishes fixed free-tier numbers; the project's limits are shown in AI Studio, and they are low (per-minute and per-day caps; a 429 shows the user "the free AI model's usage limit was reached"). Prompts sent on the free tier **may be used by Google to improve its products**, which includes the school data the tools return. For real student data, move the key's Google Cloud project to a paid tier (billing on) or use the Anthropic key. Per-school AI limits in Settings still apply on top.

## Data protection

Names, record and identity numbers, phone numbers, emails, addresses, birth dates and the school's name are replaced by placeholders (`{{P1}}`, `{{I2}}`...) before every model call and put back on our server afterwards. The code is `_shared/ai/privacy.ts`; both `acadamix-ai` and `timetable-ai` use it.

* Known names come from the verified school only. If they cannot be read, nothing is sent.
* The placeholder list exists in memory for one request. It is never stored or logged.
* Still sent: figures such as marks, attendance and fees, class and subject names, and the text of the question.
* Limits: a new person's name typed without a label ("student", "father", "name is"), or an address written in free text, can be missed.
* `ai_platform_models.data_terms` is `may_train` unless RADX has checked the terms of the key in use. The free Gemini tier is always `may_train`. After billing is on for the Gemini key, set `google` rows to `no_training`.

Deploy order: the migration `20261227180000_acadamix_ai_privacy` first, then the functions, because they read `data_terms`.

## Scanned PDFs

When a PDF has no text layer (a scan), the service sends it to an enabled chat model whose `data_terms` is `no_training` (a scan cannot be cleaned of personal data first; with only free Gemini, scans are refused) (same routing and fallback as chat) and asks for a faithful page-by-page transcription, which is then chunked and embedded like any other document. Limits: up to 100 pages and the 10 MB upload limit. The cost is logged as a `document` usage row for the school. The transcription prompt treats the document as data and never follows instructions inside it. Gemini reads scanned PDFs too (inline PDF input). Without any model key, scanned PDFs fail with a clear message, while text PDFs, DOCX and TXT still work.

## Real actions (registrations)

Capability `registrations` (migration `20261216190000`; offered to the Admin and to roles with a Create Student / Teacher / Staff / Driver & Cleaner page).

* `propose_person_registration`: new student admission, teacher, staff, driver or cleaner. Inputs are validated like the Admission forms (`_shared/ai/actions.ts`); missing or invalid fields go back to the model so it asks the user. A review card is shown; nothing is written yet.
* `propose_student_update`: Admin only; names, gender, DOB, parent/guardian names and mobiles, primary contact, address. Shows before/after. Standard and section are not changed through AI.
* On **Confirm**, the AI service writes with the user's own JWT: `allocate_school_person_id` (same ID sequence and permission check as the Admission pages), then `school_people` insert/update under the existing RLS. The row is read back before success is reported; the real ID is returned and shown on the card. Events go to `ai_action_audit_logs` and `school_audit_logs` (`ai.person_created`, `ai.student_updated`).
* Passwords are never collected through AI: set a teacher's QR attendance password in Attendance → Teacher passwords, and a staff login in Settings → Role Users.
* The next message tells the model which review cards were confirmed, cancelled or failed, so follow-up answers match what was really saved.

## What is still missing

* **Model provider key.** No model key (`GEMINI_API_KEY` or `ANTHROPIC_API_KEY`) is set in the project yet, so no live LLM end-to-end test has been run.
* **Live deployment.** The platform migration and the `acadamix-ai` function are live (15 Dec 2026). The Gemini migration and function update ship with the free-model change.
* **Other providers.** Anthropic and Google Gemini are implemented; more can be added with `LlmProvider`.
* **Billing.** Usage and estimated model cost are tracked per school. Nothing is charged and no paid plan is activated.

## Tests

* SQL suite (27 isolation checks, 10 simple-mode checks and 2 registration checks, 3 teacher checks: two schools, cross-tenant reads/writes, storage paths, activation guard, quotas, suspension, retention, append-only audit):
  `cd supabase/tests/ai && PGHOST=/tmp/pg PGPORT=5499 PGUSER=postgres ./run.sh` (needs Postgres 16 + pgvector).
* Deno unit tests (14: scanned-PDF detection, transcript parsing and page limit, file validation, DOCX extraction, tool permission refusal, school filter on every read, no phone leak, attendance/exam/fee maths, missing ≠ zero):
  `DENO_NO_PACKAGE_JSON=1 deno test --no-config -A supabase/functions/_shared/ai/tests/`
* Type check: `DENO_NO_PACKAGE_JSON=1 deno check --no-config supabase/functions/acadamix-ai/index.ts`
* Frontend: `npm run build`. UI was checked with Playwright against a mocked backend (light/dark, desktop/mobile).
