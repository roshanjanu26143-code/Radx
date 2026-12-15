import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { json, serviceClient } from "../_shared/sms/http.ts";
import { getProvider, providerVars } from "../_shared/sms/providers.ts";

// Drains sms_message_queue. Called every minute by pg_cron with the Vault-held x-sms-worker-secret.
// Each message is sent with ITS school's own provider credential. Temporary errors back off,
// permanent errors stop, and an unusable connection holds messages (up to 48h) instead of dropping them.

const TIME_BUDGET_MS = 20_000;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const db = serviceClient();
  const secret = req.headers.get("x-sms-worker-secret") ?? "";
  const { data: allowed } = await db.rpc("sms_internal_check_worker_secret", { p_secret: secret });
  if (allowed !== true) return json({ error: "Forbidden" }, 403);

  const started = Date.now();
  const worker = "w-" + crypto.randomUUID();
  const creds = new Map<string, { secret: string; providerId: string } | null>();
  const stats = { claimed: 0, submitted: 0, retried: 0, failed: 0, held: 0, balances: 0 };

  const credFor = async (schoolId: string) => {
    if (!creds.has(schoolId)) {
      const { data } = await db.rpc("sms_internal_get_credential", { p_school_id: schoolId });
      const row = Array.isArray(data) ? data[0] : null;
      creds.set(schoolId, row?.secret ? { secret: row.secret, providerId: row.provider } : null);
    }
    return creds.get(schoolId)!;
  };

  while (Date.now() - started < TIME_BUDGET_MS) {
    const { data: jobs, error } = await db.rpc("sms_internal_claim", { p_batch: 50, p_worker: worker });
    if (error) { console.error("claim", error.message); break; }
    if (!jobs?.length) break;
    stats.claimed += jobs.length;
    for (const job of jobs) {
      const finish = (outcome: string, extra: { id?: string; error?: string; code?: string; raw?: unknown } = {}) =>
        db.rpc("sms_internal_finish", { p_queue_id: job.queue_id, p_outcome: outcome, p_provider_message_id: extra.id ?? null,
          p_error: extra.error ?? null, p_code: extra.code ?? null, p_response: extra.raw ?? null });
      if (job.connection_status !== "connected") { await finish("hold", { error: `SMS connection is ${job.connection_status ?? "missing"}` }); stats.held++; continue; }
      const cred = await credFor(job.school_id);
      const provider = cred ? getProvider(cred.providerId) : null;
      if (!cred || !provider || provider.id !== job.provider) { await finish("hold", { error: "Provider credential unavailable" }); stats.held++; continue; }

      const result = await provider.send({ secret: cred.secret, to: job.recipient_phone, providerTemplateId: job.provider_template_id,
        dltTemplateId: job.dlt_template_id, sender: job.sender_header, vars: providerVars(job.variables, job.variable_values), text: job.rendered_text });
      if (result.ok) {
        await finish("submitted", { id: result.providerMessageId, raw: result.raw });
        stats.submitted++;
        if (provider.simulated) {
          await db.rpc("sms_internal_apply_report", { p_school_id: job.school_id, p_provider: provider.id, p_event_hash: "sim-" + result.providerMessageId,
            p_payload: { simulated: true }, p_provider_message_id: result.providerMessageId, p_phone: job.recipient_phone, p_status_code: "1",
            p_mapped: "delivered", p_reason: null, p_credits: null, p_reported_at: new Date().toISOString() });
        }
      } else if (result.kind === "auth") {
        // Key revoked/expired: stop this school's sending, keep its messages, warn the Admin to reconnect.
        await db.rpc("sms_internal_set_connection", { p_school_id: job.school_id, p_status: "connection_expired", p_detail: "Provider rejected the saved key. Reconnect SMS." });
        creds.set(job.school_id, null);
        await finish("hold", { error: result.error, code: result.code, raw: result.raw }); stats.held++;
      } else if (result.kind === "temporary") {
        await finish("retry", { error: result.error, code: result.code, raw: result.raw }); stats.retried++;
      } else {
        await finish("failed", { error: result.error, code: result.code, raw: result.raw }); stats.failed++;
      }
    }
  }

  // Balance refresh for low-balance alerts (every ~6h per school), within the remaining budget.
  if (Date.now() - started < TIME_BUDGET_MS) {
    const { data: due } = await db.rpc("sms_internal_low_balance_schools");
    for (const row of (due || []).slice(0, 10)) {
      const cred = await credFor(row.school_id);
      const provider = cred ? getProvider(cred.providerId) : null;
      if (!cred || !provider) continue;
      const v = await provider.verify(cred.secret);
      if (v.ok) await db.rpc("sms_internal_set_connection", { p_school_id: row.school_id, p_status: null, p_detail: null, p_balance: v.balance, p_verified: true });
      else if (v.authFailure) await db.rpc("sms_internal_set_connection", { p_school_id: row.school_id, p_status: "connection_expired", p_detail: v.error });
      stats.balances++;
    }
  }
  return json({ ok: true, ...stats });
});
