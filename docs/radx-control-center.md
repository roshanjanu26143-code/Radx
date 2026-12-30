# RADX Control Center

RADX Control Center is the platform-owner admin app for Acadamix. It is a separate Vite + React app in `apps/control-center`, deployed as its own Vercel project (for example `radx-control.vercel.app`), and it uses the **same** Supabase project as Acadamix. It does not copy school data: every screen reads the live Acadamix tables through protected server functions.

The separate URL is **not** the security boundary. Every request is authorised on the server.

## How access works

Full security design, requirement mapping and pre-launch checklist: [radx-control-center-security.md](radx-control-center-security.md).

```
Browser (no tokens, no Supabase client; session in HttpOnly cookies)
  └─ POST /api/rpc  (Vercel function apps/control-center/api/rpc.ts: CSRF checks, 15-min token refresh with rotation)
       └─ POST /functions/v1/platform-admin  { action, params }  + Vercel OIDC proof + Bearer <admin JWT>
            ├─ refuses direct callers, unknown actions and unknown fields; JWT ≤ 15 min old
            ├─ platform_gate(): active admin, IP allowlist, max session age; MFA (aal2); role permission
            ├─ per-admin rate limit, request log (platform_api_requests), 403s written to the audit log
            └─ calls cc_* SQL functions WITH THE ADMIN'S JWT + x-radx-gateway secret
                 └─ private.platform_require(permission) re-checks everything in SQL (gateway header, admin, aal2, password, permission)
```

* Admin accounts live in `platform_admins`. Triggers make it impossible for one auth user to be both a school account and a platform admin.
* No public sign-up. The first Super Owner is created with a one-time bootstrap code at `/setup` (only works while no active Super Owner exists). After that, only the Super Owner adds admins (Platform Settings › Administrators); a temporary password is shown once.
* MFA (TOTP authenticator) is mandatory. Password change is forced at first sign-in. Login lockout after repeated failures, idle timeout, maximum session length, sign-out everywhere, optional IP allowlist.
* The service-role key is used only inside Edge Functions. The browser bundle contains no Supabase URL, key or token.
* Every write records a reason in the hash-chained, append-only `platform_audit_logs` (update/delete blocked by triggers). "Verify audit integrity" re-computes the chain.
* School records are private to the school. Company users see the school's name and contact details, plan and billing, and the number and size of images, files and data. People lists and accounts, AI conversations, database rows, file names, kinds of documents, school table names and school activity rows are not available to any role, enforced in the database, Super Owner included (`20261228090000_school_data_privacy.sql`).

### Roles

Super Owner, Platform Administrator, Technical Administrator, Billing Administrator, Support Administrator, Security Administrator, Read-only Analyst. Default permissions are in `platform_role_permissions` and can be edited by the Super Owner (Platform Settings › Roles & permissions). `admins.manage` is reserved for the Super Owner.

## Database objects

Migrations (apply in order):

1. `20261218090000_radx_control_center_core.sql` – roles, permissions, admins, settings, bootstrap codes, audit chain, login attempts, API request log, rate limits, security events/scans, account-separation triggers, gateway secrets in Vault, gate/login helpers.
2. `20261218090100_radx_control_center_events.sql` – school `account_status` + suspension (restrictive RLS on school tables, `get_platform_notice()`), `platform_events` (idempotency keys), notifications (+ realtime), requests (links existing registration/subscription requests, no copies), usage rollups, limits, payments + webhook events, email templates/logs, integrations registry, service health, dependency scans, school locations, collectors and pg_cron jobs.
3. `20261218090200_radx_control_center_rpcs.sql` – the `cc_*` functions used by the app (only executable by `authenticated`, and only useful through the gateway).

pg_cron jobs: `radx-platform-collector` (every minute: events from AI usage, uploads, new users, SMS; scheduled alerts; event → notification with retries; daily usage rollup), `radx-platform-retention` (daily), `radx-platform-health` (every 10 minutes, calls the Edge Function), `radx-platform-email-dispatch` (every 2 minutes, only when emails are queued).

Tests: `supabase/tests/control-center/run.sh` against a throwaway local Postgres (applies the migrations twice to prove they are idempotent, then ~45 checks).

## Edge Functions

| Function | JWT verification | Purpose |
|---|---|---|
| `platform-admin` | off (own auth) | The only API of the Control Center. Login, MFA flows, every page, admin management, health checks, dependency scan, geocoding, email dispatch. |
| `platform-payments-webhook` | off (signature) | Razorpay webhook. Verifies the HMAC signature, stores the event once (idempotent), updates `platform_payments`, emits `payment.succeeded` / `payment.failed`. Payments are never marked paid from the browser. |

Software Updates (versions, updates and rollback of the desktop app, the Parent Portal and the Bus Portal) is described in [software-updates.md](software-updates.md).

## Missing external dependencies (integration-ready, nothing is faked)

| Feature | Needs (Supabase Edge Function secrets) | Without it |
|---|---|---|
| Email delivery | `RESEND_API_KEY`, `RADX_EMAIL_FROM` | Emails stay queued and show "not configured". |
| Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` + webhook URL `…/functions/v1/platform-payments-webhook` in Razorpay | No payments or revenue are shown (plan prices are also not set yet). |
| Deployment status | `VERCEL_API_TOKEN` (optional `VERCEL_TEAM_ID`) | Frontends are checked by HTTP only. |
| Backups list | `SUPABASE_MANAGEMENT_TOKEN` | Database page says backups need this token. |
| Allowed origins | `RADX_CONTROL_URL` / `RADX_CONTROL_ORIGINS` | Defaults to `https://radx-control.vercel.app` and localhost:5174. |

Dependency advisories use OSV.dev and maps use OpenStreetMap (no keys).

## Acadamix changes

* Settings › **RADX Support**: the school Admin can send requests to RADX and read replies (`submit_platform_request`, `list_my_platform_requests`, `add_platform_request_message`).
* A banner shows RADX maintenance notices and a suspended-school notice (`get_platform_notice`). Suspension blocks school data through RLS but deletes nothing.

## Go-live checklist

1. Apply the three migrations to the Supabase project.
2. Deploy `platform-admin` and `platform-payments-webhook` with JWT verification off.
3. Supabase Auth: make sure TOTP MFA is enabled.
4. Create a Vercel project with Root Directory `apps/control-center` (no environment variables needed while Vercel OIDC federation is on); set the `RADX_VERCEL_PROJECT_ID` / `RADX_VERCEL_TEAM_ID` Edge Function secrets if the project differs from the defaults.
5. Create a one-time bootstrap code (stored hashed):
   `insert into public.platform_bootstrap_codes(code_hash, expires_at) values (encode(extensions.digest('<code>','sha256'),'hex'), now() + interval '72 hours');`
   Open `/setup`, use a **new** email that is not a school account, then enroll MFA.
6. Add the external secrets above when the accounts are ready.

## Local development

```
cd apps/control-center
npm install && npm run build && npm test   # type check, production build, session-proxy tests
npx vercel dev                             # serves the UI and /api/rpc together
```

The platform-admin Edge Function only answers the production deployment of the `radx-control` Vercel project (OIDC) or a
proxy holding `RADX_BFF_SECRET`, so a local proxy needs that secret to reach it. UI work without a backend: mock `/api/rpc`.

## Interface

- **Navigation**: `src/lib/nav.ts` is the one list of areas and pages. The rail, page list, breadcrumbs, tab titles and search all read it, and pages an admin may not open are left out.
- **Search**: Ctrl K or `/` finds pages, schools, requests and actions.
- **Company overview**: the board shows the shared services, the products that use them and who uses those. "Needs you" lists only things with an action behind them.
- **Look**: all colours, sizes and type are variables at the top of `src/styles.css`, for light and dark. Orange is the only accent, a filled colour means trouble, and text keeps at least 4.5:1 contrast. The typeface is Archivo, served from the app itself, so the content security policy stays closed.
- **Personal settings**: theme (light, dark, auto) and row height are in the account menu and stay in that browser (`src/lib/prefs.ts`).
- **Keyboard**: dialogs keep the focus, close with Escape and give the focus back. Table rows that open something open with Enter.

## Products (RADX is the parent company)

RADX Control Center covers every RADX product, not only Acadamix.

- **One product list**: `public.release_products` is the registry. Releases, downloads, the update check and the public website use it too. Migration `20261226110000_radx_products.sql` adds `status` (live, in development, planned, retired), `app_url`, `customer_label`, `accent_color` and `launched_at`.
- **Who can change it**: only admins holding `products.manage` (the Super Owner by default) can add or edit a product, through `cc_product_action`, with a reason that is written to the audit log. A new product starts hidden from the public website. Products are never deleted, only retired, because releases point at them. Acadamix cannot be retired while it has schools.
- **Menu**: the rail on the left has one entry per area: Company, each product, and Operations. The list beside it holds that area's pages. A product's own screens are at `/p/<slug>/…`, Acadamix at `/p/acadamix/…`. Old addresses such as `/schools/X` redirect there, so links in older notifications still work.
- **Adding screens for a new product**: once its app exists, list its screens in `PRODUCT_CONSOLES` (`apps/control-center/src/lib/products.tsx`) and add the routes in `App.tsx`. Until then the product has a home page that says it has no console yet, rather than showing invented numbers.
- **Integrations**: every product has the pages Database, Storage and Hosting (`/p/<slug>/integrations/…`). They show the project that belongs to it, its state now, and links into Supabase or Vercel. The links are in `public.product_integrations` (`20270115090000_product_integrations.sql`): seeing them needs `connectors.read`, changing them `products.manage`. The table holds names and addresses only; passwords, keys and connection strings are refused. Sizes of a project other than the RADX one need `SUPABASE_MANAGEMENT_TOKEN`, the last deployment needs `VERCEL_API_TOKEN`.
- **Still Acadamix-only**: subscription plans, billing, schools, Campus Safety and AI. Release analytics and tester codes still add up all products.
- **Tests**: `supabase/tests/products/run.sh` (48 checks).
