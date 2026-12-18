// RADX Control Center - protected platform administration API.
//
// The ONLY way the Control Center reads or changes platform data. Deployed with verify_jwt = false because it does its
// own authentication:
//   * sign-in goes through here (rate limits, lockout, login monitoring, platform-admin check before any session is issued);
//   * every other call needs a valid Supabase session of an ACTIVE platform admin, passes an IP-allowlist / session-age
//     gate, and is forwarded to a cc_* RPC with the caller's own JWT plus a gateway secret header. The database then
//     re-checks admin status, MFA (aal2) and the role permission (private.platform_require), so the browser can never
//     reach the RPCs directly.
//   * the service-role key never leaves this function.
//
// Secrets (Supabase > Edge Functions > Secrets): SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY (built in).
// Optional: RADX_CONTROL_ORIGINS, RADX_CONTROL_URL, RADX_APP_URL, RESEND_API_KEY + RADX_EMAIL_FROM, VERCEL_API_TOKEN (+ VERCEL_TEAM_ID),
// SUPABASE_MANAGEMENT_TOKEN, RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET, GEMINI_API_KEY, ANTHROPIC_API_KEY.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PROJECT_REF = (URL_.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/) ?? [])[1] ?? "";
const CONTROL_URL = Deno.env.get("RADX_CONTROL_URL") ?? "https://radx-control.vercel.app";
const APP_URL = Deno.env.get("RADX_APP_URL") ?? "https://radx-os.vercel.app";
const ORIGINS = (Deno.env.get("RADX_CONTROL_ORIGINS") ?? `${CONTROL_URL},http://localhost:5174,http://127.0.0.1:5174`)
  .split(",").map((s) => s.trim()).filter(Boolean);
const KNOWN_FUNCTIONS = ["acadamix-ai", "complete-school-setup", "dispatch-announcement-deliveries", "gps-ingest", "invite-school-user",
  "manage-school-user-password", "parent-push-registration", "qr-attendance", "register-school", "sms-connector", "sms-delivery-webhook",
  "sms-queue-worker", "timetable-ai", "verify-school", "whatsapp-delivery-worker", "whatsapp-onboarding", "whatsapp-webhook",
  "platform-admin", "platform-payments-webhook"];

const service = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

let secretsCache: { gateway: string; cron: string } | null = null;
async function internalSecrets() {
  if (secretsCache) return secretsCache;
  const { data, error } = await service.rpc("platform_internal_secrets");
  if (error || !data?.gateway) throw new Error("gateway_secret_unavailable");
  secretsCache = data;
  return secretsCache!;
}

// ---------------------------------------------------------------- helpers
function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message ?? code); }
}

function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for") ?? "";
  return (xf.split(",")[0] || req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown").trim().slice(0, 64);
}

function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1];
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return JSON.parse(json);
  } catch { return {}; }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function strongPassword(p: unknown): string {
  if (typeof p !== "string" || p.length < 12 || p.length > 72 || !/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p) || !/[^A-Za-z0-9]/.test(p)) {
    throw new HttpError(400, "weak_password", "Password must be 12-72 characters with upper and lower case letters, a number and a symbol.");
  }
  return p;
}
function tempPassword(): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "@#%+=?!"];
  const all = sets.join("");
  const pick = (s: string) => { const b = new Uint32Array(1); crypto.getRandomValues(b); return s[b[0] % s.length]; };
  const chars = sets.map(pick);
  while (chars.length < 18) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { const b = new Uint32Array(1); crypto.getRandomValues(b); const j = b[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}
function str(v: unknown, max = 500): string { return typeof v === "string" ? v.trim().slice(0, max) : ""; }

async function rateLimit(bucket: string, limit: number, windowSeconds: number) {
  const { data, error } = await service.rpc("platform_rate_hit", { p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds });
  if (error) throw new HttpError(503, "rate_limiter_unavailable");
  if (data === false) throw new HttpError(429, "rate_limited", "Too many requests. Please wait a moment and try again.");
}

async function recordLogin(email: string, userId: string | null, ip: string, ua: string, stage: string, success: boolean, reason: string | null) {
  await service.rpc("platform_record_login", { p_email: email, p_user: userId, p_ip: ip, p_ua: ua, p_stage: stage, p_success: success, p_reason: reason });
}

function userClient(token: string, gateway: string, ip: string): SupabaseClient {
  return createClient(URL_, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}`, "x-radx-gateway": gateway, "x-radx-client-ip": ip } },
  });
}

function pgError(err: { message?: string; code?: string }): HttpError {
  const m = err.message ?? "error";
  if (m === "gateway_required" || m === "not_platform_admin") return new HttpError(403, m, "You are not a RADX platform administrator.");
  if (m === "mfa_required") return new HttpError(403, m, "Verify with your authenticator app to continue.");
  if (m === "password_change_required") return new HttpError(403, m, "Change your temporary password to continue.");
  if (m.startsWith("forbidden:")) return new HttpError(403, m, "Your administrator role does not allow this action.");
  if (err.code === "P0001" || err.code === "22023" || err.code === "23514" || err.code === "23505" || err.code === "22P02" || err.code === "22007") {
    return new HttpError(400, "invalid_request", m.slice(0, 300));
  }
  console.error("rpc error", err.code, m);
  return new HttpError(500, "server_error", "The server could not complete this request.");
}

async function timed<T>(fn: () => Promise<T>): Promise<[T | null, number, string | null]> {
  const t = performance.now();
  try { const r = await fn(); return [r, Math.round(performance.now() - t), null]; }
  catch (e) { return [null, Math.round(performance.now() - t), e instanceof Error ? e.message : String(e)]; }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { clearTimeout(id); }
}

// ---------------------------------------------------------------- RPC routing (permission checks happen in SQL)
const RPC: Record<string, { fn: string; params: string[] }> = {
  "me": { fn: "cc_me", params: [] },
  "overview": { fn: "cc_overview", params: ["p_from", "p_to"] },
  "schools.list": { fn: "cc_schools_list", params: [] },
  "schools.detail": { fn: "cc_school_detail", params: ["p_school_id"] },
  "schools.people": { fn: "cc_school_people", params: ["p_school_id", "p_kind", "p_reason"] },
  "schools.action": { fn: "cc_school_action", params: ["p_school_id", "p_action", "p_params", "p_reason"] },
  "users.list": { fn: "cc_users_list", params: ["p_search", "p_kind", "p_page"] },
  "analytics": { fn: "cc_analytics", params: ["p_from", "p_to"] },
  "database.overview": { fn: "cc_database_overview", params: [] },
  "database.preview": { fn: "cc_database_preview", params: ["p_table", "p_limit", "p_offset", "p_reason"] },
  "storage.overview": { fn: "cc_storage_overview", params: [] },
  "storage.action": { fn: "cc_storage_action", params: ["p_action", "p_params", "p_reason"] },
  "ai.overview": { fn: "cc_ai_overview", params: ["p_from", "p_to"] },
  "ai.logs": { fn: "cc_ai_logs", params: ["p_school_id", "p_status", "p_model", "p_page"] },
  "ai.conversation": { fn: "cc_ai_conversation", params: ["p_conversation_id", "p_reason"] },
  "ai.update": { fn: "cc_ai_update", params: ["p_kind", "p_params", "p_reason"] },
  "billing.overview": { fn: "cc_billing_overview", params: [] },
  "billing.action": { fn: "cc_billing_action", params: ["p_action", "p_params", "p_reason"] },
  "emails.overview": { fn: "cc_emails_overview", params: ["p_page"] },
  "emails.template_update": { fn: "cc_email_template_update", params: ["p_code", "p_subject", "p_body", "p_active", "p_reason"] },
  "connectors.overview": { fn: "cc_connectors_overview", params: [] },
  "connectors.action": { fn: "cc_connector_action", params: ["p_provider", "p_enabled", "p_reason"] },
  "requests.list": { fn: "cc_requests_list", params: ["p_status", "p_category", "p_search"] },
  "requests.detail": { fn: "cc_request_detail", params: ["p_id"] },
  "requests.action": { fn: "cc_request_action", params: ["p_id", "p_action", "p_params"] },
  "notifications.list": { fn: "cc_notifications", params: ["p_category", "p_unread_only", "p_page"] },
  "notifications.mark": { fn: "cc_notifications_mark", params: ["p_ids", "p_all"] },
  "security.overview": { fn: "cc_security_overview", params: [] },
  "security.scan": { fn: "cc_security_scan", params: [] },
  "security.update": { fn: "cc_security_event_update", params: ["p_id", "p_status", "p_note"] },
  "health.overview": { fn: "cc_health_overview", params: [] },
  "maps.list": { fn: "cc_maps", params: [] },
  "maps.set": { fn: "cc_map_set_location", params: ["p_school_id", "p_lat", "p_lng", "p_source", "p_label"] },
  "usage": { fn: "cc_usage", params: ["p_from", "p_to"] },
  "logs": { fn: "cc_logs", params: ["p_source", "p_search", "p_from", "p_to", "p_page"] },
  "audit.verify": { fn: "cc_audit_verify", params: [] },
  "settings.get": { fn: "cc_settings_get", params: [] },
  "settings.update": { fn: "cc_settings_update", params: ["p_params", "p_reason"] },
  "roles.set": { fn: "cc_role_permissions_set", params: ["p_role", "p_permissions", "p_reason"] },
};

async function callRpc(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw pgError(error);
  return data;
}

function pickParams(spec: string[], params: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of spec) out[k] = params[k] === undefined ? null : params[k];
  return out;
}

// ---------------------------------------------------------------- health checks
type Health = { component: string; category: string; status: "ok" | "degraded" | "down" | "not_configured" | "unknown"; latency_ms: number | null; detail: Record<string, unknown> };

async function runHealth(): Promise<Health[]> {
  const out: Health[] = [];
  const push = (h: Health) => out.push(h);

  const [db, dbMs, dbErr] = await timed(async () => { const { error } = await service.from("platform_settings").select("id").limit(1); if (error) throw new Error(error.message); return true; });
  push({ component: "Database", category: "supabase", status: db ? (dbMs > 1500 ? "degraded" : "ok") : "down", latency_ms: dbMs, detail: dbErr ? { error: dbErr.slice(0, 200) } : {} });

  const [authRes, authMs, authErr] = await timed(() => fetchWithTimeout(`${URL_}/auth/v1/health`, { headers: { apikey: ANON } }));
  push({ component: "Auth", category: "supabase", status: authRes?.ok ? "ok" : "down", latency_ms: authMs, detail: authErr ? { error: authErr.slice(0, 200) } : { http: authRes?.status } });

  const [st, stMs, stErr] = await timed(async () => { const { data, error } = await service.storage.listBuckets(); if (error) throw new Error(error.message); return data.length; });
  push({ component: "Storage", category: "supabase", status: st !== null ? "ok" : "down", latency_ms: stMs, detail: stErr ? { error: stErr.slice(0, 200) } : { buckets: st } });

  const [rt, rtMs, rtErr] = await timed(() => new Promise<boolean>((resolve, reject) => {
    const ws = new WebSocket(`${URL_.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${ANON}&vsn=1.0.0`);
    const t = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error("timeout")); }, 6000);
    ws.onopen = () => { clearTimeout(t); ws.close(); resolve(true); };
    ws.onerror = () => { clearTimeout(t); reject(new Error("connection failed")); };
  }));
  push({ component: "Realtime", category: "supabase", status: rt ? "ok" : "down", latency_ms: rtMs, detail: rtErr ? { error: rtErr } : {} });

  await Promise.all(KNOWN_FUNCTIONS.map(async (name) => {
    const [res, ms, err] = await timed(() => fetchWithTimeout(`${URL_}/functions/v1/${name}`, { method: "OPTIONS", headers: { Origin: CONTROL_URL } }, 8000));
    const code = res?.status ?? 0;
    const status: Health["status"] = err ? "down" : code === 404 ? "not_configured" : code >= 500 ? "down" : "ok";
    push({ component: `Edge function: ${name}`, category: "edge_function", status, latency_ms: ms,
      detail: err ? { error: err.slice(0, 200) } : { http: code, note: code === 404 ? "Not deployed" : undefined } });
  }));

  for (const [name, url] of [["Acadamix app", APP_URL], ["Control Center app", CONTROL_URL]] as const) {
    const [res, ms, err] = await timed(() => fetchWithTimeout(url, { method: "GET" }, 10000));
    push({ component: name, category: "deployment", status: res?.ok ? (ms > 3000 ? "degraded" : "ok") : "down", latency_ms: ms, detail: err ? { url, error: err.slice(0, 200) } : { url, http: res?.status } });
  }

  const vercelToken = Deno.env.get("VERCEL_API_TOKEN");
  if (vercelToken) {
    for (const project of ["radx-os", "radx-control"]) {
      const team = Deno.env.get("VERCEL_TEAM_ID");
      const [res, ms, err] = await timed(() => fetchWithTimeout(`https://api.vercel.com/v6/deployments?app=${project}&limit=1${team ? `&teamId=${team}` : ""}`,
        { headers: { Authorization: `Bearer ${vercelToken}` } }));
      let detail: Record<string, unknown> = {};
      let status: Health["status"] = "unknown";
      if (res?.ok) {
        const j = await res.json();
        const d = j.deployments?.[0];
        detail = d ? { state: d.state ?? d.readyState, url: d.url, created: d.created, target: d.target, commit: d.meta?.githubCommitSha?.slice(0, 7) } : { note: "No deployments" };
        status = !d ? "unknown" : (d.state ?? d.readyState) === "READY" ? "ok" : (d.state ?? d.readyState) === "ERROR" ? "down" : "degraded";
      } else { status = "down"; detail = { error: err ?? `HTTP ${res?.status}` }; }
      push({ component: `Vercel deployment: ${project}`, category: "deployment", status, latency_ms: ms, detail });
    }
  } else {
    push({ component: "Vercel deployments API", category: "deployment", status: "not_configured", latency_ms: null, detail: { missing: "VERCEL_API_TOKEN" } });
  }

  // Platform integrations: verify keys with a free, read-only call where the provider offers one. Values are never stored or returned.
  const { data: integrations } = await service.from("platform_integrations").select("provider,required_secrets,status,scope");
  for (const i of integrations ?? []) {
    if (i.status === "disabled") continue;
    const missing = (i.required_secrets as string[]).filter((s) => !Deno.env.get(s));
    let status = "unknown"; let detail = ""; let ok = false;
    if (i.scope === "per_school") { status = "connected"; detail = "Configured per school; see the school connector list"; ok = true; }
    else if (missing.length) { status = "not_configured"; detail = `Missing secret(s): ${missing.join(", ")}`; }
    else {
      try {
        let res: Response | null = null;
        if (i.provider === "resend") res = await fetchWithTimeout("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}` } });
        else if (i.provider === "razorpay") res = await fetchWithTimeout("https://api.razorpay.com/v1/payments?count=1", { headers: { Authorization: `Basic ${btoa(`${Deno.env.get("RAZORPAY_KEY_ID")}:${Deno.env.get("RAZORPAY_KEY_SECRET")}`)}` } });
        else if (i.provider === "gemini") res = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${Deno.env.get("GEMINI_API_KEY")}`);
        else if (i.provider === "anthropic") res = await fetchWithTimeout("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" } });
        else if (i.provider === "openstreetmap") res = await fetchWithTimeout("https://tile.openstreetmap.org/0/0/0.png", { headers: { "User-Agent": "RADX-Control-Center/1.0" } });
        else if (i.provider === "vercel") res = await fetchWithTimeout("https://api.vercel.com/v2/user", { headers: { Authorization: `Bearer ${Deno.env.get("VERCEL_API_TOKEN")}` } });
        else if (i.provider === "supabase_management") res = await fetchWithTimeout(`https://api.supabase.com/v1/projects/${PROJECT_REF}`, { headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_MANAGEMENT_TOKEN")}` } });
        if (res) { ok = res.ok; status = res.ok ? "connected" : "error"; detail = res.ok ? "Verified with a read-only API call" : `Provider answered HTTP ${res.status}`; await res.body?.cancel(); }
        else { status = "connected"; detail = "Secrets present (no read-only check available)"; ok = true; }
      } catch (e) { status = "error"; detail = e instanceof Error ? e.message.slice(0, 200) : "check failed"; }
    }
    await service.from("platform_integrations").update({
      status, detail, last_checked_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      ...(ok ? { last_success_at: new Date().toISOString(), last_error: null } : status === "error" ? { last_error: detail } : {}),
    }).eq("provider", i.provider);
  }

  await service.from("platform_service_health").insert(out.map((h) => ({ ...h, checked_at: new Date().toISOString() })));
  const hour = new Date().toISOString().slice(0, 13);
  const down = out.filter((h) => h.status === "down");
  if (down.length) {
    await service.from("platform_events").upsert(down.map((h) => ({
      event_type: h.component === "Database" ? "database.error" : "service.down",
      idempotency_key: `health:${h.component}:${hour}`, source: "health_check",
      payload: { component: h.component, detail: JSON.stringify(h.detail).slice(0, 300) },
    })), { onConflict: "idempotency_key", ignoreDuplicates: true });
  }
  return out;
}

// ---------------------------------------------------------------- email dispatch (Resend)
async function dispatchEmails() {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("RADX_EMAIL_FROM");
  const { data: integ } = await service.from("platform_integrations").select("status").eq("provider", "resend").maybeSingle();
  const { data: batch, error } = await service.rpc("platform_claim_emails", { p_limit: 20 });
  if (error) throw new Error(error.message);
  let sent = 0, deferred = 0, failed = 0;
  for (const e of (batch ?? []) as Array<{ id: number; recipient: string; subject: string; body_text: string; attempts: number }>) {
    const now = new Date();
    if (!key || !from || integ?.status === "disabled") {
      const final = e.attempts >= 5;
      await service.from("platform_email_logs").update({
        status: final ? "failed" : "queued", provider: "resend", updated_at: now.toISOString(),
        error: integ?.status === "disabled" ? "Email provider disabled by administrator" : "Email provider not configured (RESEND_API_KEY / RADX_EMAIL_FROM)",
        next_attempt_at: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      }).eq("id", e.id);
      final ? failed++ : deferred++;
      continue;
    }
    try {
      const res = await fetchWithTimeout("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `radx-email-${e.id}` },
        body: JSON.stringify({ from, to: [e.recipient], subject: e.subject, text: e.body_text }),
      }, 10000);
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        await service.from("platform_email_logs").update({ status: "sent", provider: "resend", provider_message_id: j.id ?? null, sent_at: now.toISOString(), error: null, updated_at: now.toISOString() }).eq("id", e.id);
        sent++;
      } else {
        const permanent = res.status === 422 || res.status === 403 || e.attempts >= 5;
        await service.from("platform_email_logs").update({ status: permanent ? "failed" : "queued", provider: "resend", error: `HTTP ${res.status}: ${String(j.message ?? "").slice(0, 200)}`,
          next_attempt_at: new Date(now.getTime() + 2 ** e.attempts * 60000).toISOString(), updated_at: now.toISOString() }).eq("id", e.id);
        permanent ? failed++ : deferred++;
      }
    } catch (err) {
      await service.from("platform_email_logs").update({ status: e.attempts >= 5 ? "failed" : "queued", error: (err instanceof Error ? err.message : "send failed").slice(0, 200),
        next_attempt_at: new Date(now.getTime() + 2 ** e.attempts * 60000).toISOString(), updated_at: now.toISOString() }).eq("id", e.id);
      e.attempts >= 5 ? failed++ : deferred++;
    }
  }
  return { claimed: batch?.length ?? 0, sent, deferred, failed };
}

// ---------------------------------------------------------------- dependency scan (OSV.dev)
async function scanDependencies(apps: Array<{ app: string; packages: Array<{ name: string; version: string }> }>, adminId: string) {
  const results = [];
  for (const a of apps.slice(0, 4)) {
    const pkgs = (a.packages ?? []).filter((p) => /^[@a-z0-9][\w.\-/@]*$/i.test(p.name) && /^[\w.\-+]+$/.test(p.version)).slice(0, 400);
    const res = await fetchWithTimeout("https://api.osv.dev/v1/querybatch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries: pkgs.map((p) => ({ package: { name: p.name, ecosystem: "npm" }, version: p.version })) }),
    }, 20000);
    if (!res.ok) throw new HttpError(502, "osv_unavailable", `OSV.dev answered HTTP ${res.status}`);
    const j = await res.json();
    const vulns: Array<{ package: string; version: string; ids: string[] }> = [];
    (j.results ?? []).forEach((r: { vulns?: Array<{ id: string }> }, idx: number) => {
      if (r.vulns?.length) vulns.push({ package: pkgs[idx].name, version: pkgs[idx].version, ids: r.vulns.map((v) => v.id).slice(0, 20) });
    });
    const row = { app: a.app.slice(0, 60), source: "osv.dev", started_by: adminId, packages: pkgs, vulnerabilities: vulns,
      summary: { packages: pkgs.length, vulnerable_packages: vulns.length, advisories: vulns.reduce((n, v) => n + v.ids.length, 0) } };
    await service.from("platform_dependency_scans").insert(row);
    results.push(row);
  }
  return results;
}

// ---------------------------------------------------------------- main handler
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json", "Cache-Control": "no-store" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!URL_ || !ANON || !SERVICE) return json({ error: "server_not_configured" }, 500);

  const started = performance.now();
  const ip = clientIp(req);
  const ua = (req.headers.get("user-agent") ?? "").slice(0, 300);
  let action = "unknown";
  let adminId: string | null = null;
  const finish = async (status: number, code: string | null) => {
    try { await service.rpc("platform_record_api_request", { p_admin: adminId, p_action: action, p_status: status, p_duration: Math.round(performance.now() - started), p_ip: ip, p_error: code }); }
    catch { /* logging must never break the response */ }
  };

  try {
    const raw = await req.text();
    if (raw.length > 200_000) throw new HttpError(413, "payload_too_large");
    const body = raw ? JSON.parse(raw) : {};
    action = str(body.action, 60);
    const params: Record<string, unknown> = body.params && typeof body.params === "object" ? body.params : {};

    // ---- scheduled jobs (pg_cron with a Vault secret)
    if (action.startsWith("cron.")) {
      const secret = req.headers.get("x-radx-cron-secret") ?? "";
      if (!secret || secret !== (await internalSecrets()).cron) throw new HttpError(401, "invalid_cron_secret");
      if (action === "cron.health") { const r = await runHealth(); return json({ ok: true, checks: r.length }); }
      if (action === "cron.emails") return json(await dispatchEmails());
      throw new HttpError(400, "unknown_action");
    }

    // ---- browser calls must come from an allowed origin (defence in depth; the session check below is the real control)
    if (!origin || !ORIGINS.includes(origin)) throw new HttpError(403, "origin_not_allowed");

    // ---- sign-in (no session yet)
    if (action === "auth.login") {
      const email = str(params.email, 320).toLowerCase();
      const password = typeof params.password === "string" ? params.password : "";
      await rateLimit(`login-ip:${ip}`, 20, 300);
      await rateLimit(`login-email:${email}`, 10, 900);
      if (!EMAIL_RE.test(email) || !password) throw new HttpError(400, "invalid_request", "Enter your administrator email and password.");
      const { data: look, error: lookErr } = await service.rpc("platform_login_lookup", { p_email: email, p_ip: ip });
      if (lookErr) throw new HttpError(503, "login_unavailable");
      if (look.locked) { await recordLogin(email, look.user_id, ip, ua, "password", false, "locked"); throw new HttpError(429, "locked", `Too many failed attempts. Try again in ${look.lockout_minutes} minutes.`); }
      if (!look.ip_allowed) { await recordLogin(email, look.user_id, ip, ua, "password", false, "ip_not_allowed"); throw new HttpError(403, "ip_not_allowed", "Sign-in is not allowed from this network."); }
      if (!look.is_admin || look.status !== "active") {
        await recordLogin(email, look.user_id, ip, ua, "password", false, look.is_admin ? "admin_suspended" : "not_platform_admin");
        throw new HttpError(401, "invalid_credentials", "Email or password is incorrect.");
      }
      const anon = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await anon.auth.signInWithPassword({ email, password });
      if (error || !data.session) { await recordLogin(email, look.user_id, ip, ua, "password", false, "bad_password"); throw new HttpError(401, "invalid_credentials", "Email or password is incorrect."); }
      await recordLogin(email, data.user.id, ip, ua, "password", true, null);
      await finish(200, null);
      return json({ session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token, expires_in: data.session.expires_in, expires_at: data.session.expires_at, token_type: "bearer", user: data.user },
        mfa_enrolled: look.mfa_enrolled, must_change_password: look.must_change_password });
    }

    if (action === "auth.bootstrap") {
      await rateLimit(`bootstrap-ip:${ip}`, 5, 3600);
      const code = str(params.code, 100);
      const email = str(params.email, 320).toLowerCase();
      const fullName = str(params.full_name, 120);
      const password = strongPassword(params.password);
      if (!EMAIL_RE.test(email) || fullName.length < 2) throw new HttpError(400, "invalid_request", "Enter your name and a valid email.");
      const { data: allowed } = await service.rpc("platform_bootstrap_check", { p_code: code });
      if (!allowed) { await recordLogin(email, null, ip, ua, "bootstrap", false, "invalid_code"); throw new HttpError(403, "bootstrap_not_allowed", "This setup code is invalid, used or expired."); }
      const { data: created, error: cErr } = await service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { radx_platform_admin: true }, user_metadata: { full_name: fullName } });
      if (cErr || !created.user) throw new HttpError(409, "account_exists", "Use a new email address that is not already an Acadamix account.");
      const { error: fErr } = await service.rpc("platform_bootstrap_finish", { p_code: code, p_user: created.user.id, p_email: email, p_full_name: fullName, p_ip: ip });
      if (fErr) { await service.auth.admin.deleteUser(created.user.id); throw new HttpError(400, "bootstrap_failed", "Setup failed. Nothing was created."); }
      await recordLogin(email, created.user.id, ip, ua, "bootstrap", true, null);
      await finish(200, null);
      return json({ ok: true });
    }

    if (action === "auth.reset_request") {
      const email = str(params.email, 320).toLowerCase();
      await rateLimit(`reset-ip:${ip}`, 5, 3600);
      await rateLimit(`reset-email:${email}`, 3, 3600);
      const { data: look } = await service.rpc("platform_login_lookup", { p_email: email, p_ip: ip });
      if (look?.is_admin && look.status === "active" && look.ip_allowed) {
        const anon = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
        await anon.auth.resetPasswordForEmail(email, { redirectTo: `${CONTROL_URL}/reset-password` });
      }
      await recordLogin(email, look?.user_id ?? null, ip, ua, "password_change", true, "reset_requested");
      await finish(200, null);
      return json({ ok: true, message: "If this is an active administrator account, a reset link has been sent." });
    }

    // ---- everything else needs a session of an active platform admin
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) throw new HttpError(401, "not_signed_in");
    const token = auth.slice(7);
    const { data: u, error: uErr } = await service.auth.getUser(token);
    if (uErr || !u.user) throw new HttpError(401, "invalid_session", "Your session has ended. Sign in again.");
    adminId = u.user.id;
    const claims = decodeJwt(token);
    const { data: gate, error: gErr } = await service.rpc("platform_gate", { p_user: adminId, p_ip: ip, p_session_id: (claims.session_id as string) ?? null });
    if (gErr) throw new HttpError(503, "gate_unavailable");
    if (!gate.ok) throw new HttpError(gate.code === "not_platform_admin" ? 403 : 401, gate.code, gate.code === "ip_not_allowed" ? "Access from this network is not allowed." : "Your session is not valid for the Control Center.");
    await rateLimit(`admin:${adminId}`, 300, 60);
    const aal = claims.aal as string;
    const perms: string[] = gate.permissions ?? [];
    const need = (p: string) => { if (!perms.includes(p)) throw new HttpError(403, `forbidden:${p}`, "Your administrator role does not allow this action."); };
    const needAal2 = () => { if (aal !== "aal2") throw new HttpError(403, "mfa_required", "Verify with your authenticator app to continue."); };
    const needReady = () => { needAal2(); if (gate.must_change_password) throw new HttpError(403, "password_change_required", "Change your temporary password to continue."); };

    if (action === "session.info") {
      await finish(200, null);
      return json({ ...gate, aal, user_id: adminId });
    }
    if (action === "auth.logout" || action === "auth.logout_all") {
      await service.auth.admin.signOut(token, action === "auth.logout" ? "local" : "global");
      await finish(200, null);
      return json({ ok: true });
    }
    if (action === "auth.change_password") {
      needAal2();
      await rateLimit(`pwchange:${adminId}`, 5, 900);
      const newPassword = strongPassword(params.new_password);
      const current = typeof params.current_password === "string" ? params.current_password : "";
      if (current === newPassword) throw new HttpError(400, "invalid_request", "Choose a password different from the current one.");
      const anon = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: check, error: cErr } = await anon.auth.signInWithPassword({ email: u.user.email!, password: current });
      if (cErr || !check.session) { await recordLogin(u.user.email ?? "", adminId, ip, ua, "password_change", false, "bad_current_password"); throw new HttpError(400, "invalid_request", "Current password is incorrect."); }
      await service.auth.admin.signOut(check.session.access_token, "local");
      const { error: upErr } = await service.auth.admin.updateUserById(adminId, { password: newPassword });
      if (upErr) throw new HttpError(400, "invalid_request", upErr.message.slice(0, 200));
      const gw = (await internalSecrets()).gateway;
      await callRpc(userClient(token, gw, ip), "cc_password_changed", {});
      await recordLogin(u.user.email ?? "", adminId, ip, ua, "password_change", true, null);
      await finish(200, null);
      return json({ ok: true });
    }

    needReady();
    const gw = (await internalSecrets()).gateway;
    const client = userClient(token, gw, ip);
    const audit = (a: string, type: string, target: string, newValue: unknown, reason: string | null, outcome = "success") =>
      callRpc(client, "cc_audit_external", { p_action: a, p_target_type: type, p_target_id: target, p_new: newValue, p_reason: reason, p_outcome: outcome });

    let result: unknown;
    if (RPC[action]) {
      result = await callRpc(client, RPC[action].fn, pickParams(RPC[action].params, params));
    } else if (action === "admins.create") {
      need("admins.manage");
      const email = str(params.email, 320).toLowerCase();
      const reason = str(params.reason, 500);
      if (!EMAIL_RE.test(email)) throw new HttpError(400, "invalid_request", "Enter a valid email.");
      if (reason.length < 5) throw new HttpError(400, "invalid_request", "A reason of at least 5 characters is required for this action.");
      const password = tempPassword();
      const { data: created, error: cErr } = await service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { radx_platform_admin: true }, user_metadata: { full_name: str(params.full_name, 120) } });
      if (cErr || !created.user) throw new HttpError(409, "account_exists", "This email already has an account. Platform administrators need a separate, new email.");
      try { await callRpc(client, "cc_admin_register", { p_user_id: created.user.id, p_email: email, p_full_name: str(params.full_name, 120), p_role: str(params.role, 40), p_reason: reason }); }
      catch (e) { await service.auth.admin.deleteUser(created.user.id); throw e; }
      result = { user_id: created.user.id, email, temporary_password: password, note: "Shown once. The administrator must change it and enroll MFA at first sign-in." };
    } else if (action === "admins.update") {
      need("admins.manage");
      const target = str(params.user_id, 40);
      result = await callRpc(client, "cc_admin_update", { p_user_id: target, p_params: params.changes ?? {}, p_reason: str(params.reason, 500) });
      if ((params.changes as Record<string, unknown>)?.status === "suspended") await service.rpc("platform_revoke_sessions", { p_user: target });
    } else if (action === "admins.reset_password" || action === "admins.reset_mfa" || action === "admins.revoke_sessions") {
      need("admins.manage");
      const target = str(params.user_id, 40);
      const reason = str(params.reason, 500);
      if (reason.length < 5) throw new HttpError(400, "invalid_request", "A reason of at least 5 characters is required for this action.");
      if (target === adminId) throw new HttpError(400, "invalid_request", "Use your own account settings for your account.");
      const { data: exists } = await service.from("platform_admins").select("user_id").eq("user_id", target).maybeSingle();
      if (!exists) throw new HttpError(404, "not_found", "Administrator not found.");
      if (action === "admins.reset_password") {
        const password = tempPassword();
        const { error } = await service.auth.admin.updateUserById(target, { password });
        if (error) throw new HttpError(400, "invalid_request", error.message.slice(0, 200));
        await callRpc(client, "cc_admin_update", { p_user_id: target, p_params: { must_change_password: true }, p_reason: reason });
        await service.rpc("platform_revoke_sessions", { p_user: target });
        result = { temporary_password: password, note: "Shown once. Existing sessions were ended." };
      } else if (action === "admins.reset_mfa") {
        const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: target });
        for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: target, id: f.id });
        await service.rpc("platform_revoke_sessions", { p_user: target });
        await audit("admin.mfa_reset", "platform_admin", target, { factors_removed: factors?.factors?.length ?? 0 }, reason);
        result = { ok: true, factors_removed: factors?.factors?.length ?? 0 };
      } else {
        const { data: n } = await service.rpc("platform_revoke_sessions", { p_user: target });
        await audit("admin.sessions_revoked", "platform_admin", target, { sessions: n }, reason);
        result = { ok: true, sessions_ended: n };
      }
    } else if (action === "health.run") {
      need("health.manage");
      const checks = await runHealth();
      await audit("health.check_run", "system", "health", { checks: checks.length, down: checks.filter((c) => c.status === "down").length }, null);
      result = { checks };
    } else if (action === "deps.scan") {
      need("health.manage");
      const scans = await scanDependencies(Array.isArray(params.apps) ? params.apps as never : [], adminId);
      await audit("deps.scan_run", "dependencies", "osv", scans.map((s) => ({ app: s.app, ...s.summary })), null);
      result = { scans };
    } else if (action === "maps.geocode") {
      need("maps.manage");
      await rateLimit("nominatim", 1, 1);
      const schoolId = str(params.school_id, 40);
      const { data: t } = await service.from("school_tenants").select("school_id,address_line_1,address_line_2,city_town,state,pincode").eq("school_id", schoolId).maybeSingle();
      if (!t) throw new HttpError(404, "not_found", "School not found.");
      const q = [t.city_town, t.state, t.pincode, "India"].filter(Boolean).join(", ");
      const res = await fetchWithTimeout(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`,
        { headers: { "User-Agent": "RADX-Control-Center/1.0 (platform administration)" } });
      if (!res.ok) throw new HttpError(502, "geocoder_unavailable", "The geocoding service did not answer.");
      const hits = await res.json();
      if (!hits.length) throw new HttpError(404, "not_found", `No map location found for "${q}". Set it manually.`);
      result = await callRpc(client, "cc_map_set_location", { p_school_id: schoolId, p_lat: Number(hits[0].lat), p_lng: Number(hits[0].lon), p_source: "geocoded", p_label: `${q} (approximate, city level)` });
    } else if (action === "database.backups") {
      need("database.read");
      const tokenM = Deno.env.get("SUPABASE_MANAGEMENT_TOKEN");
      if (!tokenM) result = { available: false, missing: "SUPABASE_MANAGEMENT_TOKEN" };
      else {
        const res = await fetchWithTimeout(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/backups`, { headers: { Authorization: `Bearer ${tokenM}` } });
        result = res.ok ? { available: true, ...(await res.json()) } : { available: false, error: `HTTP ${res.status}` };
      }
    } else if (action === "emails.send_test") {
      need("settings.manage");
      await rateLimit(`testmail:${adminId}`, 3, 3600);
      const { error } = await service.from("platform_email_logs").insert({ category: "test", template_code: "admin_notification", recipient: u.user.email,
        subject: "[RADX] Test email from Control Center", body_text: "This is a test email. If you received it, platform email delivery works.", dedupe_key: `test:${adminId}:${Date.now()}` });
      if (error) throw new HttpError(500, "server_error");
      await audit("email.test_queued", "email", "test", { to: "self" }, null);
      result = { ok: true, note: "Queued to your own address. It is sent within two minutes if an email provider is configured." };
    } else {
      throw new HttpError(400, "unknown_action");
    }
    await finish(200, null);
    return json({ data: result });
  } catch (e) {
    const err = e instanceof HttpError ? e : e instanceof SyntaxError ? new HttpError(400, "invalid_json") : new HttpError(500, "server_error");
    if (!(e instanceof HttpError) && !(e instanceof SyntaxError)) console.error("platform-admin", action, e);
    await finish(err.status, err.code);
    return json({ error: err.code, message: err.message }, err.status);
  }
});
