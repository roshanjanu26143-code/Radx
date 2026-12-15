// whatsapp-delivery-worker: drains public.whatsapp_message_queue every minute (pg_cron + pg_net).
// Each message is sent with ITS school's own token and phone number id (tenant-specific worker).
// * transient errors → retry with exponential backoff (whatsapp_finish_message 'retry', capped attempts)
// * permanent errors → failed with the reason (never retried forever, never silently dropped)
// * token/permission errors → connection marked "expired", messages held until the school reconnects
// Deploy with verify_jwt = false; the caller must present the Vault-held x-radx-worker-key.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/whatsapp/http.ts";
import { explainMetaError, MetaApiError } from "../_shared/whatsapp/graph.ts";
import { loadToken } from "../_shared/whatsapp/token-service.ts";
import { buildTemplatePayload, sendTemplate } from "../_shared/whatsapp/message-service.ts";

type Claimed = {
  id: string; school_id: string; recipient_phone: string; template_name: string; template_language: string; parameter_format: string;
  body_parameters: { name: string; text: string }[]; header_parameters: { name: string; text: string }[]; attempts: number; is_test: boolean; phone_number_id: string;
};

const TIME_BUDGET_MS = 20_000;
const SEND_GAP_MS = 60; // ~15 msg/s per worker run, well below Cloud API throughput

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const db = serviceClient();
  const key = req.headers.get("x-radx-worker-key");
  const { data: ok } = await db.rpc("whatsapp_worker_key_valid", { p_key: key });
  if (ok !== true) return new Response("Forbidden", { status: 403 });

  const started = Date.now();
  const { data, error } = await db.rpc("whatsapp_claim_messages", { p_batch: 100, p_per_school: 25 });
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  const jobs = (data || []) as Claimed[];
  const bySchool = new Map<string, Claimed[]>();
  for (const j of jobs) bySchool.set(j.school_id, [...(bySchool.get(j.school_id) || []), j]);

  const result = { claimed: jobs.length, sent: 0, retry: 0, failed: 0, held: 0 };
  for (const [schoolId, list] of bySchool) {
    let token: string | null = null;
    try { token = await loadToken(db, schoolId); } catch { token = null; }
    if (!token) {
      await db.from("whatsapp_connections").update({ status: "expired", automation_active: false, last_error_message: "Meta authorization is missing or expired. Reconnect WhatsApp Business." }).eq("school_id", schoolId).eq("status", "connected");
      for (const j of list) { await db.rpc("whatsapp_finish_message", { p_id: j.id, p_outcome: "hold", p_error_code: "190", p_error_message: "Authorization expired" }); result.held++; }
      continue;
    }
    let authBroken = false;
    for (const j of list) {
      if (authBroken || Date.now() - started > TIME_BUDGET_MS) {
        // Out of time or school needs reconnection: put back without spending an attempt.
        await db.rpc("whatsapp_finish_message", { p_id: j.id, p_outcome: "hold", p_error_code: authBroken ? "190" : "deferred", p_error_message: authBroken ? "Authorization expired" : "Deferred to next run" });
        if (!authBroken) await db.from("whatsapp_message_queue").update({ next_attempt_at: new Date().toISOString() }).eq("id", j.id);
        result.held++; continue;
      }
      try {
        const payload = buildTemplatePayload({ to: j.recipient_phone, templateName: j.template_name, language: j.template_language, parameterFormat: j.parameter_format, body: j.body_parameters || [], header: j.header_parameters || [] });
        const wamid = await sendTemplate(j.phone_number_id, token, payload);
        await db.rpc("whatsapp_finish_message", { p_id: j.id, p_outcome: "sent", p_wamid: wamid });
        result.sent++;
      } catch (e) {
        const kind = e instanceof MetaApiError ? e.kind : "transient";
        const code = e instanceof MetaApiError ? e.code : "error";
        if (kind === "auth") {
          authBroken = true;
          await db.from("whatsapp_connections").update({ status: "expired", automation_active: false, last_error_code: code, last_error_message: explainMetaError(e).slice(0, 500) }).eq("school_id", schoolId);
          await db.rpc("whatsapp_finish_message", { p_id: j.id, p_outcome: "hold", p_error_code: code, p_error_message: explainMetaError(e) });
          result.held++;
        } else {
          await db.rpc("whatsapp_finish_message", { p_id: j.id, p_outcome: kind === "transient" ? "retry" : "failed", p_error_code: code, p_error_message: explainMetaError(e) });
          kind === "transient" ? result.retry++ : result.failed++;
        }
      }
      await new Promise(r => setTimeout(r, SEND_GAP_MS));
    }
  }
  return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
});
