# RADX Control Center: security architecture and pre-launch checklist

This applies to the RADX Control Center (`apps/control-center`, Vercel project `radx-control`). Its stack is React + Vite with a
Vercel serverless session proxy, a Supabase Edge Function (`platform-admin`), and Supabase Postgres + Auth. The design does
**not** treat the separate URL as a security boundary. Every control below is enforced on the server.

## 1. Request path

```
Browser (no tokens, no Supabase client)
   │  POST /api/rpc  same-origin, JSON, X-RADX-Request: 1, cookies __Host-radx_at / __Host-radx_rt (HttpOnly)
   ▼
Vercel function api/rpc.ts  (session proxy)
   │  CSRF checks · refreshes the 15-min access token (refresh-token rotation) · strips tokens from responses
   │  + x-vercel-oidc-token (proves: project radx-control, production) + real client IP / user agent
   ▼
Supabase Edge Function platform-admin
   │  refuses anything not from the proxy · deny-by-default action list · strict payload schema
   │  JWT valid + ≤ 15 min old · active platform admin · IP allowlist · max session age · rate limits · lockout
   ▼
Postgres cc_* RPCs (called with the admin's own JWT + gateway secret)
      private.platform_require(): gateway secret · active admin · MFA (aal2) · temp password changed · role permission
      every change → hash-chained, append-only platform_audit_logs
```

## 2. Requirement mapping

| Requirement | Implementation | Where Supabase differs |
|---|---|---|
| Strong password hashing | Supabase Auth stores bcrypt hashes. The app never sees or stores passwords. | Hosted Supabase uses bcrypt, not Argon2id, and this can't be changed. bcrypt is one of the two options you listed. |
| Breached-password check | Have I Been Pwned range API (k-anonymity: only 5 SHA-1 hex characters leave the server). Runs on first setup, password change and password reset. Fails closed if the service is down. | Supabase's own "Leaked password protection" toggle also exists (paid plans). Turn it on if your plan allows it. |
| Password policy | 12–72 characters with upper and lower case, a digit and a symbol (server-side). Temporary passwords are random, 18 characters. | – |
| MFA / TOTP | Mandatory for every platform admin. Enrollment happens at first sign-in. Every data call checks `aal2` in the Edge Function **and** in SQL. A password-only session can't add a second authenticator. | – |
| 15-minute access tokens | The Edge Function rejects tokens whose `iat` is older than 15 minutes. The proxy refreshes at 13 minutes. | The Supabase JWT expiry is one project-wide setting (default 1 h) shared with the Acadamix school apps, so the 15-minute limit is enforced for the Control Center instead. Lowering it in Supabase › Authentication also works and is safe, because the school apps refresh automatically. |
| Rotating refresh tokens | Supabase Auth rotates the refresh token on every refresh and revokes the session if an old token is reused. | Refresh tokens live in `auth.refresh_tokens` (managed by Supabase), so there's no separate table. |
| HttpOnly cookies, no localStorage | `__Host-radx_at` (15 min) and `__Host-radx_rt` (12 h; the DB gate enforces the configured max session age). Both are `HttpOnly; Secure; SameSite=Strict; Path=/`. The browser bundle contains no Supabase URL, key or client. | – |
| Rate limits + lockout | Login: 20 per 5 min per IP and 10 per 15 min per email. Lockout after `login_max_attempts` failures for `lockout_minutes` (Settings › Security). MFA: 10 per 15 min per admin, and MFA failures count toward the same lockout. Reset: 5/h per IP, 3/h per email. Setup: 5/h per IP. Each admin: 300 calls per minute. | – |
| Deny by default | Unknown actions are refused before authentication. Every route in the UI needs a permission. Every RPC calls `platform_require(<permission>)`. | – |
| Server-side RBAC | 7 roles and 35 permissions, checked in SQL on every call. The UI hides items only for convenience. | – |
| IDOR / cross-tenant | Platform admins operate across tenants by design. Membership means an active row in `platform_admins`, taken from the verified JWT, never from the request. A `school_id` in a request only selects the target **after** the permission check. Viewing school personal data needs a permission and a written reason, and is audited. Schools' own isolation stays with Acadamix RLS. | There is no `workspace_id` to trust: the Control Center has a single platform "workspace". |
| RLS | Every `platform_*` table has RLS enabled with no browser grants. Access is only through RPCs that re-check the gateway secret. School tables keep their RLS, plus a restrictive policy that blocks suspended schools. | – |
| Mass assignment | Unknown top-level fields, `params` keys and nested object keys (`p_params`, `changes`) are rejected with 400. Field types are checked. SQL maps fields to columns explicitly. | – |
| SQL injection | All database access goes through parameterised RPC calls. The database explorer accepts only existing tables in the public schema, checked against the catalog before any dynamic query, and needs a written reason. | – |
| CORS | The Edge Function sends no CORS headers and refuses any caller without proxy proof, so browsers can't use it directly. `/api/rpc` is same-origin only, checked with `Origin`, `Sec-Fetch-Site` and a custom header. | – |
| Security headers | CSP with `connect-src 'self'` and `frame-ancestors 'none'`, HSTS (2 years, preload), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, and a Permissions-Policy. | – |
| Audit log | `platform_audit_logs` is append-only (triggers block UPDATE and DELETE) and SHA-256 hash-chained (Logs › Verify chain). Each row records admin, email, action, target, school, before/after, reason, outcome, IP, user agent and time. Logged events: sign-in success and failure, MFA success and failure, lockouts, password changes and resets, every 403, role and permission changes, admin changes, data views with a reason, and CSV exports. Only admins with `audit.read` can read it. | Failed sign-ins for unknown emails go to `platform_login_attempts` and security events rather than the append-only log, so an attacker can't flood it permanently. |

### Deliverable tables (existing schema, no duplicates)

| Asked for | Table |
|---|---|
| users | `auth.users` (Supabase Auth) |
| workspaces | the platform itself; the schools are `school_tenants` |
| workspace_memberships | `platform_admins` + `platform_roles` + `platform_permissions` + `platform_role_permissions` |
| refresh_tokens | `auth.refresh_tokens` and `auth.sessions` (Supabase-managed, rotated) |
| audit_logs | `platform_audit_logs`, plus `platform_login_attempts`, `platform_api_requests` and `platform_security_events` |

## 3. Configuration

* **Vercel › radx-control.** No variables are needed when Vercel OIDC Federation is on (Settings › Security › Secure backend access
  with OIDC federation, "Team" issuer mode, which is the default for new projects). If it is off, set `RADX_BFF_SECRET` as a
  **Sensitive** variable, and set the same value as an Edge Function secret in Supabase.
* **Supabase › Edge Function secrets** (optional): `RADX_BFF_SECRET`, `RADX_VERCEL_PROJECT_ID`, `RADX_VERCEL_TEAM_ID`,
  `RADX_VERCEL_OIDC_ISSUERS` (the defaults match the current project).
* Only production deployments can reach the API. Preview deployments are refused by design.

## 4. Residual risks

* Password-reset emails use Supabase's link format, so the one-time recovery tokens appear once in the URL fragment. The page
  immediately hands them to the server and wipes them from the address bar. Without the authenticator code they can't change the password.
* CSV export logging is started by the browser. The data behind sensitive exports (school people, database preview, AI
  conversations) is already audited on the server when it is read.
* Any Supabase project member with dashboard access can still read the data. Limit project membership and use SSO/MFA on
  Supabase and Vercel accounts.

## 5. Pre-launch verification checklist

Run these against production. `F=https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/platform-admin`,
`C=https://radx-control.vercel.app`.

| # | Test | Expected |
|---|---|---|
| 1 | `curl -s -X POST $F -d '{"action":"me"}'` (direct call, no proxy) | 401 `direct_access_denied` |
| 2 | Same with a forged `-H 'x-vercel-oidc-token: x.y.z'` | 401 `direct_access_denied` |
| 3 | `curl -s -X POST $C/api/rpc -H 'Content-Type: application/json' -d '{"action":"me"}'` (no Origin) | 403 `forbidden_origin` |
| 4 | Same with `-H "Origin: https://evil.example" -H 'X-RADX-Request: 1'` | 403 `forbidden_origin` |
| 5 | Same with `-H "Origin: $C" -H 'X-RADX-Request: 1'` and no cookies | 401 `not_signed_in` |
| 6 | `{"action":"auth.login","params":{"email":"a@b.co","password":"x","isAdmin":true}}` via the proxy | 400 `unknown_field` |
| 7 | `{"action":"drop.everything"}` via the proxy | 400 `unknown_action` |
| 8 | 6 wrong passwords for an admin email | the 6th returns 429 `locked`, and Logs shows `auth.password_failed` rows |
| 9 | Sign in, then inspect DevTools › Application | no tokens in localStorage or sessionStorage; cookies are HttpOnly, Secure, SameSite=Strict |
| 10 | Sign in without completing MFA, then call any data page | blocked; the MFA screen is shown |
| 11 | As Read-only Analyst, open Settings › Admins or call `admins.create` | 403, and an `access.denied` row in the audit log |
| 12 | Set a password that is in a breach list (for example `Password123!`) | 400 `breached_password` |
| 13 | Idle for longer than the configured idle timeout | signed out |
| 14 | Revoke sessions for an admin (Settings › Admins) | their next request returns 401 and the cookies are cleared |
| 15 | Logs › Verify chain | "Chain intact" |
| 16 | securityheaders.com scan of `$C` | A or A+ |
| 17 | Open `$C` inside an `<iframe>` on another site | refused (frame-ancestors / X-Frame-Options) |
| 18 | Export a table to CSV | a `data.exported` audit row with the row count |
