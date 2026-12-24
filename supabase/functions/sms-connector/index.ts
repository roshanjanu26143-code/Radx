import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { callerClient, corsHeaders, json, randomToken, serviceClient, sha256Hex } from "../_shared/sms/http.ts";
import { getProvider, mockEnabled, providerVars } from "../_shared/sms/providers.ts";
import type { ProviderTemplate } from "../_shared/sms/types.ts";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../_shared/sign-in-code.ts";

// Admin-only SMS connector API (connection, credential, DLT template sync, test SMS, disconnect).
// The school is accepted only after the database proves auth.uid() is that school's Admin (sms_assert_admin).
// Credentials go straight to Supabase Vault and are never returned to the browser.

const CATEGORIES = ["admission", "attendance", "finance", "academic", "transport", "general"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in as the school Admin first." }, 401);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const schoolId = typeof body?.school_id === "string" ? body.school_id.trim().toUpperCase() : "";
  if (!schoolId || !/^[A-Z0-9-]{3,40}$/.test(schoolId)) return json({ error: "School ID is required." }, 400);

  const caller = callerClient(authorization);
  const { data: who } = await caller.auth.getUser();
  if (!who?.user) return json({ error: "Your Admin session is invalid or expired." }, 401);
  if (await owesSignInCode(caller)) return json({ error: SIGN_IN_CODE_NEEDED }, 403);
  const { error: notAdmin } = await caller.rpc("sms_assert_admin", { p_school_id: schoolId });
  if (notAdmin) return json({ error: "Only this school's Admin can manage SMS settings." }, 403);

  const db = serviceClient();
  const actor = who.user.id;
  const audit = (act: string, details: Record<string, unknown>, result = "success") =>
    db.from("school_audit_logs").insert({ school_id: schoolId, actor_user_id: actor, action: act, module: "SMS", entity_type: "sms_connection", entity_id: schoolId, details, result });

  const credential = async () => {
    const { data, error } = await db.rpc("sms_internal_get_credential", { p_school_id: schoolId });
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row?.secret) return null;
    const provider = getProvider(row.provider);
    return provider ? { ...row, provider } : null;
  };

  try {
    // The school's plan must include the connector before credentials are accepted or a message is sent.
    if (["connect", "test_send", "import_template", "sync_templates"].includes(action)) {
      const { data: access, error: accessError } = await db.rpc("check_connector_access", { p_school_id: schoolId, p_connector: "sms" });
      if (accessError) return json({ error: "Could not check your subscription. Try again." }, 503);
      if (!access?.allowed) return json({ error: "SMS is not included in your current plan. Change the plan in Settings, Subscription & Billing." }, 403);
    }

    // ---------- 1. Connect / reconnect a provider account ----------
    if (action === "connect") {
      const providerId = typeof body?.provider === "string" ? body.provider : "";
      const secret = typeof body?.secret === "string" ? body.secret.trim() : "";
      const provider = getProvider(providerId);
      if (!provider) return json({ error: providerId === "mock" ? "Simulated provider is disabled on this server." : "Choose a supported SMS provider." }, 400);
      const shapeError = provider.validateSecret(secret);
      if (shapeError) return json({ error: shapeError }, 400);

      const since = new Date(Date.now() - 10 * 60_000).toISOString();
      const { count } = await db.from("school_audit_logs").select("id", { count: "exact", head: true })
        .eq("school_id", schoolId).eq("action", "sms.credentials_rejected").gte("created_at", since);
      if ((count ?? 0) >= 5) return json({ error: "Too many failed attempts. Wait 10 minutes and try again." }, 429);

      await db.from("sms_connections").upsert({ school_id: schoolId }, { onConflict: "school_id", ignoreDuplicates: true });
      const verified = await provider.verify(secret);
      if (!verified.ok) {
        await audit("sms.credentials_rejected", { provider: providerId, reason: verified.error }, "failure");
        await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: "connection_error", p_detail: verified.error });
        return json({ error: verified.error }, 400);
      }
      const { error: storeError } = await db.rpc("sms_internal_store_credential", {
        p_school_id: schoolId, p_provider: providerId, p_secret: secret, p_hint: verified.hint, p_simulated: provider.simulated,
      });
      if (storeError) return json({ error: "Could not store the credential securely." }, 500);
      if (verified.balance !== null) await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: null, p_detail: null, p_balance: verified.balance, p_verified: true });

      // A fresh webhook token is issued on every (re)connect; only its hash is stored.
      const token = randomToken();
      await db.rpc("sms_internal_set_webhook_token", { p_school_id: schoolId, p_token_hash: await sha256Hex(token), p_hint: token.slice(-4) });
      const webhookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/sms-delivery-webhook?token=${token}`;
      return json({ ok: true, balance: verified.balance, credential_hint: verified.hint, simulated: provider.simulated, webhook_url: webhookUrl });
    }

    if (action === "rotate_webhook") {
      const token = randomToken();
      await db.rpc("sms_internal_set_webhook_token", { p_school_id: schoolId, p_token_hash: await sha256Hex(token), p_hint: token.slice(-4) });
      await audit("sms.webhook_rotated", {});
      return json({ ok: true, webhook_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/sms-delivery-webhook?token=${token}` });
    }

    // ---------- 2. Re-verify credentials / refresh balance ----------
    if (action === "verify") {
      const cred = await credential();
      if (!cred) return json({ error: "No SMS provider is connected." }, 400);
      const verified = await cred.provider.verify(cred.secret);
      const { data: conn } = await db.from("sms_connections").select("status").eq("school_id", schoolId).maybeSingle();
      if (!verified.ok) {
        const status = verified.authFailure ? "connection_expired" : "connection_error";
        await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: status, p_detail: verified.error });
        return json({ ok: false, status, error: verified.error });
      }
      const recover = conn && ["connection_error", "connection_expired"].includes(conn.status);
      await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: recover ? "setup_required" : null, p_detail: null, p_balance: verified.balance, p_verified: true });
      return json({ ok: true, balance: verified.balance, reactivate: !!recover });
    }

    // ---------- 3. DLT templates from the provider ----------
    if (action === "import_template" || action === "sync_templates") {
      const cred = await credential();
      if (!cred) return json({ error: "Connect the SMS provider first." }, 400);
      let targets: { id: string | null; provider_template_id: string; category: string }[] = [];
      if (action === "import_template") {
        const tid = typeof body?.provider_template_id === "string" ? body.provider_template_id.trim() : "";
        const category = typeof body?.category === "string" && CATEGORIES.includes(body.category) ? body.category : "general";
        if (!/^[A-Za-z0-9_-]{4,64}$/.test(tid)) return json({ error: "Enter the MSG91 Template ID shown in MSG91 → SMS → Templates." }, 400);
        targets = [{ id: null, provider_template_id: tid, category }];
      } else {
        const { data } = await db.from("sms_templates").select("id,provider_template_id,category").eq("school_id", schoolId).eq("provider", cred.provider.id).limit(200);
        targets = (data || []) as typeof targets;
      }
      const results: { provider_template_id: string; ok: boolean; approved?: boolean; error?: string }[] = [];
      for (const t of targets) {
        const r = await cred.provider.getTemplate(cred.secret, t.provider_template_id);
        if ("error" in r) {
          if (r.authFailure) await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: "connection_expired", p_detail: r.error });
          if (t.id) await db.rpc("sms_internal_mark_template_error", { p_school_id: schoolId, p_template_id: t.id, p_error: r.error });
          results.push({ provider_template_id: t.provider_template_id, ok: false, error: r.error });
          continue;
        }
        const tpl = r as ProviderTemplate;
        const { error } = await db.rpc("sms_internal_upsert_template", {
          p_school_id: schoolId, p_provider: cred.provider.id, p_provider_template_id: tpl.providerTemplateId, p_simulated: cred.provider.simulated,
          p_data: { name: tpl.name, category: t.category, body: tpl.body, provider_vars: tpl.providerVars, dlt_template_id: tpl.dltTemplateId,
            sender: tpl.sender, approved: tpl.approved, status: tpl.status },
        });
        results.push({ provider_template_id: tpl.providerTemplateId, ok: !error, approved: tpl.approved, error: error?.message });
      }
      await audit(action === "import_template" ? "sms.template_imported" : "sms.templates_synced", { count: results.length, failed: results.filter((r) => !r.ok).length });
      return json({ ok: true, results });
    }

    // ---------- 4. Test SMS (admin confirmed the preview in the UI) ----------
    if (action === "test_send") {
      const templateId = typeof body?.template_id === "string" ? body.template_id : "";
      const phone = typeof body?.phone === "string" ? body.phone : "";
      const values = body?.values && typeof body.values === "object" ? body.values as Record<string, unknown> : {};
      const ctx = Object.fromEntries(Object.entries(values).filter(([k, v]) => /^[a-z_]{2,30}$/.test(k) && typeof v === "string").map(([k, v]) => [k, (v as string).slice(0, 30)]));
      const cred = await credential();
      if (!cred) return json({ error: "Connect the SMS provider first." }, 400);
      const { data: prep, error: prepError } = await db.rpc("sms_internal_prepare_test", { p_school_id: schoolId, p_template_id: templateId, p_phone: phone, p_ctx: ctx, p_actor: actor });
      if (prepError) return json({ error: prepError.message }, 400);
      const result = await cred.provider.send({
        secret: cred.secret, to: prep.phone, providerTemplateId: prep.provider_template_id, dltTemplateId: prep.dlt_template_id,
        sender: prep.sender, vars: providerVars(prep.variables, prep.values), text: prep.text,
      });
      await db.rpc("sms_internal_finish_test", {
        p_message_id: prep.message_id, p_ok: result.ok, p_provider_message_id: result.ok ? result.providerMessageId : null,
        p_error: result.ok ? null : result.error, p_code: result.ok ? null : result.code, p_response: result.raw ?? null,
      });
      if (!result.ok && result.kind === "auth") await db.rpc("sms_internal_set_connection", { p_school_id: schoolId, p_status: "connection_expired", p_detail: result.error });
      await db.rpc("sms_internal_record_test", { p_school_id: schoolId, p_ok: result.ok, p_detail: {
        actor, phone_last4: String(prep.phone).slice(-4), template_id: templateId, provider_message_id: result.ok ? result.providerMessageId : null,
        error: result.ok ? null : result.error, simulated: cred.provider.simulated } });
      if (result.ok && cred.provider.simulated) {
        await db.rpc("sms_internal_apply_report", { p_school_id: schoolId, p_provider: cred.provider.id, p_event_hash: "sim-" + result.providerMessageId, p_payload: { simulated: true },
          p_provider_message_id: result.providerMessageId, p_phone: prep.phone, p_status_code: "1", p_mapped: "delivered", p_reason: null, p_credits: null, p_reported_at: new Date().toISOString() });
      }
      return json({ ok: result.ok, simulated: cred.provider.simulated, text: prep.text, message_id: prep.message_id,
        provider_message_id: result.ok ? result.providerMessageId : null, error: result.ok ? null : result.error, provider_response: result.raw ?? null });
    }

    // ---------- 5. Secure disconnect ----------
    if (action === "disconnect") {
      const { error } = await db.rpc("sms_internal_disconnect", { p_school_id: schoolId, p_actor: actor });
      if (error) return json({ error: "Could not disconnect. Try again." }, 500);
      return json({ ok: true });
    }

    if (action === "capabilities") return json({ ok: true, providers: ["msg91", ...(mockEnabled() ? ["mock"] : [])] });
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("sms-connector", action, (e as Error).message);
    return json({ error: "SMS service error. Nothing was changed." }, 500);
  }
});
