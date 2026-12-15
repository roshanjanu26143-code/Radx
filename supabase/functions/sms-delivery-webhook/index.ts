import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { json, serviceClient, sha256Hex } from "../_shared/sms/http.ts";
import { msg91 } from "../_shared/sms/msg91.ts";

// Receives provider delivery reports. MSG91 does not sign webhooks, so each school gets its own
// random webhook token (only its SHA-256 hash is stored). The school is resolved from that token,
// never from the payload, and reports only update messages that belong to that school.

const MAX_BYTES = 1_000_000;
const MAX_REPORTS = 1000;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("x-radx-sms-token") ?? "";
  if (!/^[a-f0-9]{48}$/.test(token)) return json({ error: "Unauthorized" }, 401);

  const db = serviceClient();
  const { data: schoolId } = await db.rpc("sms_internal_school_for_webhook", { p_token_hash: await sha256Hex(token) });
  if (!schoolId) return json({ error: "Unauthorized" }, 401);

  const raw = await req.text();
  if (raw.length > MAX_BYTES) return json({ error: "Payload too large" }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ error: "Expected JSON" }, 400); }

  const reports = msg91.parseReports(body).slice(0, MAX_REPORTS);
  const counts: Record<string, number> = {};
  for (const r of reports) {
    const eventHash = await sha256Hex([r.providerMessageId, r.phone ?? "", r.statusCode, JSON.stringify(r.raw)].join("|"));
    const { data, error } = await db.rpc("sms_internal_apply_report", {
      p_school_id: schoolId, p_provider: "msg91", p_event_hash: eventHash, p_payload: r.raw as object,
      p_provider_message_id: r.providerMessageId, p_phone: r.phone, p_status_code: r.statusCode, p_mapped: r.mapped,
      p_reason: r.reason, p_credits: r.credits, p_reported_at: r.reportedAt,
    });
    const key = error ? "error" : String(data ?? "unknown");
    counts[key] = (counts[key] ?? 0) + 1;
    if (error) console.error("apply_report", error.message);
  }
  // Always 200 for authenticated calls so the provider does not hammer retries; failures are logged.
  return json({ ok: true, received: reports.length, results: counts });
});
