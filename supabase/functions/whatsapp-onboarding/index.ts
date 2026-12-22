// whatsapp-onboarding: Admin-only API behind Settings → Common Setup → Connectors → WhatsApp Business.
// Meta Embedded Signup → code exchange → asset validation → number registration → webhook subscription →
// template sync → test message → activation. Also: verify, template requests, disconnect.
// Deploy with verify_jwt = false: the function authenticates the caller itself (requireSchoolAdmin).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { audit, jsonResponse, corsFor, rateLimited, requireSchoolAdmin, serviceClient, type AdminCaller } from "../_shared/whatsapp/http.ts";
import { explainMetaError, GRAPH_VERSION, MetaApiError } from "../_shared/whatsapp/graph.ts";
import { exchangeCode, inspectToken, loadToken, metaAppConfig, revokeCredentials, storeCredential } from "../_shared/whatsapp/token-service.ts";
import { newPin, phoneHealth, registerPhone, subscribeWebhooks, unsubscribeWebhooks, verifyPhoneBelongsToWaba, wabaDetails } from "../_shared/whatsapp/registration.ts";
import { submitTemplate, syncTemplates, templateRow, validateTemplateRequest, type TemplateRequest } from "../_shared/whatsapp/template-sync.ts";
import { buildTemplatePayload, sendTemplate } from "../_shared/whatsapp/message-service.ts";

const ID_RE = /^[0-9]{5,25}$/;

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsFor(req) });
  if (req.method !== "POST") return jsonResponse(req, { error: "Method not allowed" }, 405);

  let db;
  try { db = serviceClient(); } catch { return jsonResponse(req, { error: "Server configuration missing" }, 500); }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonResponse(req, { error: "Invalid request" }, 400);
  const caller = await requireSchoolAdmin(req, db, body.school_id);
  if (caller instanceof Response) return caller;
  const action = String(body.action || "");
  const cfg = metaAppConfig();

  if (action !== "config" && await rateLimited(db, caller)) return jsonResponse(req, { error: "Too many WhatsApp setup actions. Wait a minute and try again." }, 429);

  const getConnection = async () => {
    const { data } = await db.from("whatsapp_connections").select("*").eq("school_id", caller.schoolId).maybeSingle();
    return data;
  };
  const ensureConnection = async () => {
    const existing = await getConnection();
    if (existing) return existing;
    const { data, error } = await db.from("whatsapp_connections").insert({ school_id: caller.schoolId }).select("*").single();
    if (error) throw new Error("Could not create connection record");
    return data;
  };
  const setStatus = (patch: Record<string, unknown>) => db.from("whatsapp_connections").update(patch).eq("school_id", caller.schoolId);
  const activeAssets = async () => {
    const conn = await getConnection();
    if (!conn?.business_account_id || !conn?.phone_number_id) return null;
    const [{ data: waba }, { data: phone }] = await Promise.all([
      db.from("whatsapp_business_accounts").select("id,waba_id").eq("id", conn.business_account_id).eq("school_id", caller.schoolId).eq("status", "active").maybeSingle(),
      db.from("whatsapp_phone_numbers").select("id,phone_number_id").eq("id", conn.phone_number_id).eq("school_id", caller.schoolId).eq("status", "active").maybeSingle(),
    ]);
    if (!waba || !phone) return null;
    return { conn, waba, phone };
  };
  const failAuth = async (e: unknown, step: string) => {
    const expired = e instanceof MetaApiError && e.kind === "auth";
    await setStatus({ status: expired ? "expired" : "error", automation_active: false, last_error_code: e instanceof MetaApiError ? e.code : null, last_error_message: `${step}: ${explainMetaError(e)}`.slice(0, 500) });
  };

  try {
    // ---- Public app identifiers for the Meta JS SDK (no secrets) ----
    if (action === "config") {
      return jsonResponse(req, { ready: cfg.ready, app_id: cfg.ready ? cfg.appId : null, config_id: cfg.ready ? cfg.configId : null, graph_version: GRAPH_VERSION });
    }
    if (!cfg.ready) return jsonResponse(req, { error: "WhatsApp Business is not yet enabled for Acadamix. RADX must finish the Meta app setup (Tech Provider) first." }, 503);

    // The school's plan must include the connector before anything is connected or sent. Disconnecting always works.
    if (!["cancel", "deactivate", "disconnect"].includes(action)) {
      const { data: access, error: accessError } = await db.rpc("check_connector_access", { p_school_id: caller.schoolId, p_connector: "whatsapp" });
      if (accessError) return jsonResponse(req, { error: "Could not check your subscription. Try again." }, 503);
      if (!access?.allowed) return jsonResponse(req, { error: "WhatsApp Business is not included in your current plan. Change the plan in Settings, Subscription & Billing." }, 403);
    }

    // ---- Step 1: start ----
    if (action === "start") {
      await ensureConnection();
      const nonce = crypto.randomUUID() + crypto.randomUUID();
      const current = await getConnection();
      await setStatus({ onboarding_nonce_hash: await sha256(nonce), onboarding_started_at: new Date().toISOString(), onboarding_started_by: caller.userId,
        status: current?.status === "connected" ? "connected" : "connecting", last_error_code: null, last_error_message: null });
      await audit(db, caller, "whatsapp_connect_started");
      return jsonResponse(req, { nonce });
    }

    // ---- Meta window closed / cancelled: leave "Connecting" without touching an existing connection ----
    if (action === "cancel") {
      const conn = await getConnection();
      if (conn?.status === "connecting") {
        await setStatus({ status: conn.phone_number_id ? "verification_required" : (conn.disconnected_at ? "disconnected" : "not_connected"), onboarding_nonce_hash: null,
          last_error_message: typeof body.reason === "string" ? body.reason.slice(0, 300) : null });
      }
      await audit(db, caller, "whatsapp_connect_cancelled", { step: typeof body.step === "string" ? body.step.slice(0, 60) : null });
      return jsonResponse(req, { ok: true });
    }

    // ---- Steps 2-9 complete: code exchange + validation + registration + webhooks + templates ----
    if (action === "complete") {
      const { code, waba_id, phone_number_id, business_id, nonce } = body;
      if (typeof code !== "string" || code.length < 10 || code.length > 2048) return jsonResponse(req, { error: "Meta did not return an authorization code. Start again." }, 400);
      if (!ID_RE.test(String(waba_id)) || !ID_RE.test(String(phone_number_id))) return jsonResponse(req, { error: "Meta did not return a WhatsApp Business Account and phone number. Finish every step in the Meta window." }, 400);
      if (business_id != null && !ID_RE.test(String(business_id))) return jsonResponse(req, { error: "Invalid business portfolio id" }, 400);
      const conn = await getConnection();
      if (!conn?.onboarding_nonce_hash || typeof nonce !== "string" || await sha256(nonce) !== conn.onboarding_nonce_hash) return jsonResponse(req, { error: "This setup session is not valid. Click Connect again." }, 400);
      if (!conn.onboarding_started_at || Date.now() - new Date(conn.onboarding_started_at).getTime() > 30 * 60_000) return jsonResponse(req, { error: "This setup session expired. Click Connect again." }, 400);
      await setStatus({ onboarding_nonce_hash: null });

      // Another school already owns this WABA / number?
      const [{ data: wabaOwner }, { data: phoneOwner }] = await Promise.all([
        db.from("whatsapp_business_accounts").select("school_id").eq("waba_id", String(waba_id)).eq("status", "active").maybeSingle(),
        db.from("whatsapp_phone_numbers").select("school_id").eq("phone_number_id", String(phone_number_id)).eq("status", "active").maybeSingle(),
      ]);
      if ((wabaOwner && wabaOwner.school_id !== caller.schoolId) || (phoneOwner && phoneOwner.school_id !== caller.schoolId)) {
        await audit(db, caller, "whatsapp_connect_rejected", { reason: "asset_owned_by_another_school" }, "failure");
        await setStatus({ status: "error", last_error_message: "This WhatsApp number is already connected to another Acadamix school." });
        return jsonResponse(req, { error: "This WhatsApp number is already connected to another Acadamix school. Each school must use its own WhatsApp Business number." }, 409);
      }

      let token: string;
      let scopes: string[] = []; let expiresAt: string | null = null;
      try {
        const exchanged = await exchangeCode(code);
        token = exchanged.access_token;
        const info = await inspectToken(token);
        scopes = info.scopes; expiresAt = info.expiresAt;
        if (!info.wabaIds.includes(String(waba_id))) throw new Error("Meta authorization does not include the selected WhatsApp Business Account");
      } catch (e) {
        await failAuth(e, "Meta authorization");
        await audit(db, caller, "whatsapp_connect_failed", { step: "code_exchange", error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { error: explainMetaError(e), step: "authorize" }, 400);
      }

      let phone, waba;
      try {
        waba = await wabaDetails(String(waba_id), token);
        phone = await verifyPhoneBelongsToWaba(String(waba_id), String(phone_number_id), token);
      } catch (e) {
        await failAuth(e, "Asset validation");
        await audit(db, caller, "whatsapp_connect_failed", { step: "validate_assets", error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { error: explainMetaError(e), step: "validate" }, 400);
      }

      // Persist mapping: retire previous assets of THIS school first (reconnect with a different number).
      const nowIso = new Date().toISOString();
      await db.from("whatsapp_phone_numbers").update({ status: "removed", removed_at: nowIso }).eq("school_id", caller.schoolId).eq("status", "active").neq("phone_number_id", String(phone_number_id));
      await db.from("whatsapp_business_accounts").update({ status: "removed", removed_at: nowIso }).eq("school_id", caller.schoolId).eq("status", "active").neq("waba_id", String(waba_id));
      let { data: wabaRow } = await db.from("whatsapp_business_accounts").select("id").eq("school_id", caller.schoolId).eq("waba_id", String(waba_id)).eq("status", "active").maybeSingle();
      const wabaFields = { business_id: business_id ? String(business_id) : null, name: waba.name || null, currency: waba.currency || null, timezone_id: waba.timezone_id || null, message_template_namespace: waba.message_template_namespace || null };
      if (wabaRow) await db.from("whatsapp_business_accounts").update(wabaFields).eq("id", wabaRow.id);
      else {
        const ins = await db.from("whatsapp_business_accounts").insert({ school_id: caller.schoolId, waba_id: String(waba_id), ...wabaFields }).select("id").single();
        if (ins.error) return jsonResponse(req, { error: ins.error.code === "23505" ? "This WhatsApp Business Account is already connected to another Acadamix school." : "Could not save the WhatsApp Business Account." }, ins.error.code === "23505" ? 409 : 500);
        wabaRow = ins.data;
      }
      let { data: phoneRow } = await db.from("whatsapp_phone_numbers").select("id").eq("school_id", caller.schoolId).eq("phone_number_id", String(phone_number_id)).eq("status", "active").maybeSingle();
      const phoneFields = { business_account_id: wabaRow!.id, display_phone_number: phone.display_phone_number || null, verified_name: phone.verified_name || null,
        code_verification_status: phone.code_verification_status || null, quality_rating: phone.quality_rating || null, name_status: phone.name_status || null, platform_type: phone.platform_type || null };
      if (phoneRow) await db.from("whatsapp_phone_numbers").update(phoneFields).eq("id", phoneRow.id);
      else {
        const ins = await db.from("whatsapp_phone_numbers").insert({ school_id: caller.schoolId, phone_number_id: String(phone_number_id), ...phoneFields }).select("id").single();
        if (ins.error) return jsonResponse(req, { error: ins.error.code === "23505" ? "This WhatsApp number is already connected to another Acadamix school." : "Could not save the phone number." }, ins.error.code === "23505" ? 409 : 500);
        phoneRow = ins.data;
      }
      await setStatus({ business_account_id: wabaRow!.id, phone_number_id: phoneRow!.id, status: "verification_required", automation_active: false });
      const connRow = await getConnection();
      await storeCredential(db, { schoolId: caller.schoolId, connectionId: connRow!.id, businessAccountId: wabaRow!.id, type: "business_token", secret: token, scopes, expiresAt });

      const steps: Record<string, string> = { authorize: "done", validate: "done" };
      try {
        await subscribeWebhooks(String(waba_id), token);
        await db.from("whatsapp_business_accounts").update({ subscribed_at: new Date().toISOString() }).eq("id", wabaRow!.id);
        steps.webhooks = "done";
      } catch (e) {
        await failAuth(e, "Webhook subscription");
        return jsonResponse(req, { error: explainMetaError(e), step: "webhooks", steps }, 400);
      }
      try {
        const pin = newPin();
        await registerPhone(String(phone_number_id), token, pin);
        await storeCredential(db, { schoolId: caller.schoolId, connectionId: connRow!.id, businessAccountId: wabaRow!.id, type: "registration_pin", secret: pin });
        await db.from("whatsapp_phone_numbers").update({ registered_at: new Date().toISOString() }).eq("id", phoneRow!.id);
        steps.register = "done";
      } catch (e) {
        await setStatus({ status: "verification_required", last_error_code: e instanceof MetaApiError ? e.code : null, last_error_message: `Phone registration: ${explainMetaError(e)}`.slice(0, 500) });
        await audit(db, caller, "whatsapp_connect_failed", { step: "register", error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { error: explainMetaError(e), step: "register", steps }, 400);
      }
      try {
        const n = await syncTemplates(db, caller.schoolId, wabaRow!.id, String(waba_id), token);
        steps.templates = `${n} synced`;
      } catch (e) { steps.templates = "failed: " + explainMetaError(e); }

      // Final server-side verification decides the status shown to the school.
      const health = await phoneHealth(String(phone_number_id), token);
      await db.from("whatsapp_phone_numbers").update({ code_verification_status: health.code_verification_status || null, quality_rating: health.quality_rating || null, name_status: health.name_status || null, display_phone_number: health.display_phone_number || phone.display_phone_number || null }).eq("id", phoneRow!.id);
      const verified = health.code_verification_status !== "NOT_VERIFIED";
      await setStatus({ status: verified ? "connected" : "verification_required", last_verified_at: new Date().toISOString(), last_verification_result: verified ? "ok" : "phone_not_verified",
        connected_at: verified ? new Date().toISOString() : null, connected_by: caller.userId, disconnected_at: null, last_error_code: null,
        last_error_message: verified ? null : "Meta has not verified this phone number yet. Finish verification in WhatsApp Manager, then click Verify again.",
        test_message_sent_at: null, test_message_status: null, test_message_wamid: null });
      await audit(db, caller, "whatsapp_connected", { waba_id: String(waba_id), phone: health.display_phone_number || null, status: verified ? "connected" : "verification_required" });
      return jsonResponse(req, { status: verified ? "connected" : "verification_required", steps });
    }

    // ---- Verify / refresh (also detects expired authorization) ----
    if (action === "verify") {
      const assets = await activeAssets();
      if (!assets) return jsonResponse(req, { error: "WhatsApp Business is not connected." }, 400);
      const token = await loadToken(db, caller.schoolId);
      if (!token) { await setStatus({ status: "expired", automation_active: false, last_error_message: "Meta authorization is missing or expired. Reconnect." }); return jsonResponse(req, { status: "expired" }); }
      try {
        const h = await phoneHealth(assets.phone.phone_number_id, token);
        await db.from("whatsapp_phone_numbers").update({ code_verification_status: h.code_verification_status || null, quality_rating: h.quality_rating || null, name_status: h.name_status || null, verified_name: h.verified_name || null, display_phone_number: h.display_phone_number || null }).eq("id", assets.phone.id);
        const verified = h.code_verification_status !== "NOT_VERIFIED";
        const status = verified ? "connected" : "verification_required";
        await setStatus({ status, last_verified_at: new Date().toISOString(), last_verification_result: verified ? "ok" : "phone_not_verified", last_error_code: null, last_error_message: null,
          ...(verified ? {} : { automation_active: false }), ...(verified && !assets.conn.connected_at ? { connected_at: new Date().toISOString() } : {}) });
        await audit(db, caller, "whatsapp_verified", { status });
        return jsonResponse(req, { status });
      } catch (e) {
        await failAuth(e, "Verification");
        await audit(db, caller, "whatsapp_verify_failed", { error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { status: e instanceof MetaApiError && e.kind === "auth" ? "expired" : "error", error: explainMetaError(e) });
      }
    }

    if (action === "sync_templates") {
      const assets = await activeAssets();
      const token = assets && await loadToken(db, caller.schoolId);
      if (!assets || !token) return jsonResponse(req, { error: "Connect WhatsApp Business first." }, 400);
      try {
        const n = await syncTemplates(db, caller.schoolId, assets.waba.id, assets.waba.waba_id, token);
        await audit(db, caller, "whatsapp_templates_synced", { count: n });
        return jsonResponse(req, { synced: n });
      } catch (e) { await failAuth(e, "Template sync"); return jsonResponse(req, { error: explainMetaError(e) }, 400); }
    }

    if (action === "create_template") {
      const assets = await activeAssets();
      const token = assets && await loadToken(db, caller.schoolId);
      if (!assets || !token) return jsonResponse(req, { error: "Connect WhatsApp Business first." }, 400);
      const r = body.template as TemplateRequest;
      const problem = validateTemplateRequest(r);
      if (problem) return jsonResponse(req, { error: problem }, 400);
      try {
        const { res, components } = await submitTemplate(assets.waba.waba_id, token, r);
        const row = templateRow(caller.schoolId, assets.waba.id, { id: res.id, name: r.name, language: r.language, status: res.status || "PENDING", category: res.category || r.category, parameter_format: "NAMED", components });
        await db.from("whatsapp_templates").upsert({ ...row, source: "acadamix_request", created_by: caller.userId }, { onConflict: "school_id,business_account_id,name,language" });
        await audit(db, caller, "whatsapp_template_requested", { name: r.name, language: r.language, category: r.category });
        return jsonResponse(req, { status: res.status || "PENDING", id: res.id });
      } catch (e) {
        await audit(db, caller, "whatsapp_template_request_failed", { name: r.name, error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { error: explainMetaError(e) }, 400);
      }
    }

    // ---- Step 10: test message to a number the Admin types (authorized recipient) ----
    if (action === "send_test") {
      const assets = await activeAssets();
      if (!assets || assets.conn.status !== "connected") return jsonResponse(req, { error: "Finish connection and verification before sending a test." }, 400);
      const token = await loadToken(db, caller.schoolId);
      if (!token) return jsonResponse(req, { error: "Meta authorization expired. Reconnect." }, 400);
      const digits = String(body.to || "").replace(/[^0-9]/g, "");
      const to = digits.length === 10 ? "+91" + digits : "+" + digits;
      if (!/^\+[1-9][0-9]{9,14}$/.test(to)) return jsonResponse(req, { error: "Enter the test recipient's WhatsApp number with country code." }, 400);
      const { data: tpl } = await db.from("whatsapp_templates").select("*").eq("school_id", caller.schoolId).eq("id", String(body.template_id || "")).maybeSingle();
      if (!tpl || tpl.status !== "APPROVED") return jsonResponse(req, { error: "Choose an approved template for the test message." }, 400);
      const samples = (body.variables && typeof body.variables === "object") ? body.variables as Record<string, unknown> : {};
      const params = (vars: string[], max: number) => vars.map((v: string) => ({ name: v, text: String(samples[v] ?? "Test").slice(0, max) }));
      const bodyParams = params(tpl.variables || [], 1000), headerParams = params(tpl.header_variables || [], 60);
      const idem = `connection_test:${Date.now()}:${to}`;
      const { data: q, error: qErr } = await db.from("whatsapp_message_queue").insert({ school_id: caller.schoolId, event_key: "connection_test", idempotency_key: idem, recipient_phone: to,
        recipient_name: "Test recipient", template_id: tpl.id, template_name: tpl.name, template_language: tpl.language, template_category: tpl.category, parameter_format: tpl.parameter_format,
        body_parameters: bodyParams, header_parameters: headerParams, status: "processing", attempts: 1, max_attempts: 1, is_test: true, locked_at: new Date().toISOString() }).select("id").single();
      if (qErr) return jsonResponse(req, { error: "Could not record the test message." }, 500);
      await db.from("whatsapp_message_logs").insert({ school_id: caller.schoolId, queue_id: q.id, event_key: "connection_test", module: "Test", recipient_phone: to, recipient_name: "Test recipient",
        template_name: tpl.name, template_language: tpl.language, template_category: tpl.category, status: "processing", is_test: true, attempts: 1 });
      try {
        const wamid = await sendTemplate(assets.phone.phone_number_id, token, buildTemplatePayload({ to, templateName: tpl.name, language: tpl.language, parameterFormat: tpl.parameter_format, body: bodyParams, header: headerParams }));
        await db.rpc("whatsapp_finish_message", { p_id: q.id, p_outcome: "sent", p_wamid: wamid });
        await audit(db, caller, "whatsapp_test_sent", { to_last4: to.slice(-4), template: tpl.name });
        return jsonResponse(req, { status: "sent", wamid });
      } catch (e) {
        await db.rpc("whatsapp_finish_message", { p_id: q.id, p_outcome: "failed", p_error_code: e instanceof MetaApiError ? e.code : null, p_error_message: explainMetaError(e) });
        if (e instanceof MetaApiError && e.kind === "auth") await failAuth(e, "Test message");
        await audit(db, caller, "whatsapp_test_failed", { error: explainMetaError(e) }, "failure");
        return jsonResponse(req, { error: explainMetaError(e) }, 400);
      }
    }

    // ---- Step 11: activate / pause automations ----
    if (action === "activate") {
      const conn = await getConnection();
      if (!conn || conn.status !== "connected") return jsonResponse(req, { error: "WhatsApp Business must be connected and verified first." }, 400);
      if (!["sent", "delivered", "read"].includes(conn.test_message_status || "")) return jsonResponse(req, { error: "Send a successful test message before activating automations." }, 400);
      await setStatus({ automation_active: true, activated_at: new Date().toISOString() });
      await audit(db, caller, "whatsapp_activated");
      return jsonResponse(req, { automation_active: true });
    }
    if (action === "deactivate") {
      await setStatus({ automation_active: false });
      await audit(db, caller, "whatsapp_paused");
      return jsonResponse(req, { automation_active: false });
    }

    // ---- Secure disconnect: unsubscribe webhooks, shred credentials, retire mappings, cancel queued messages ----
    if (action === "disconnect") {
      const assets = await activeAssets();
      const token = await loadToken(db, caller.schoolId).catch(() => null);
      let unsubscribed = false;
      if (assets && token) { try { await unsubscribeWebhooks(assets.waba.waba_id, token); unsubscribed = true; } catch { /* best effort */ } }
      await revokeCredentials(db, caller.schoolId);
      const nowIso = new Date().toISOString();
      await db.from("whatsapp_phone_numbers").update({ status: "removed", removed_at: nowIso }).eq("school_id", caller.schoolId).eq("status", "active");
      await db.from("whatsapp_business_accounts").update({ status: "removed", removed_at: nowIso }).eq("school_id", caller.schoolId).eq("status", "active");
      await db.from("whatsapp_message_queue").update({ status: "cancelled", last_error_message: "WhatsApp Business disconnected" }).eq("school_id", caller.schoolId).eq("status", "queued");
      await db.from("whatsapp_message_logs").update({ status: "cancelled", failure_reason: "WhatsApp Business disconnected" }).eq("school_id", caller.schoolId).eq("status", "queued");
      await setStatus({ status: "disconnected", automation_active: false, business_account_id: null, phone_number_id: null, disconnected_at: nowIso, onboarding_nonce_hash: null,
        last_error_code: null, last_error_message: null, test_message_status: null });
      await audit(db, caller, "whatsapp_disconnected", { webhooks_unsubscribed: unsubscribed });
      return jsonResponse(req, { status: "disconnected" });
    }

    return jsonResponse(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error("whatsapp-onboarding", action, e instanceof Error ? e.message : e);
    await audit(db, caller as AdminCaller, "whatsapp_error", { action, error: explainMetaError(e).slice(0, 300) }, "failure").catch(() => {});
    return jsonResponse(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
