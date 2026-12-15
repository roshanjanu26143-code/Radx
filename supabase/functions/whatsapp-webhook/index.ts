// whatsapp-webhook: Meta → Acadamix callback for every school's WhatsApp Business Account.
// * GET: Meta verification handshake (hub.verify_token = WHATSAPP_WEBHOOK_VERIFY_TOKEN).
// * POST: X-Hub-Signature-256 is verified with META_APP_SECRET before anything is read.
// * The school is NEVER taken from the payload: it is resolved from the active phone_number_id / waba_id mapping.
// * Each event gets a deterministic key; Meta retries of the same event are ignored (unique key).
// Deploy with verify_jwt = false (Meta does not send a Supabase JWT).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/whatsapp/http.ts";
import { validSignature } from "../_shared/whatsapp/signature.ts";

const STOP_WORDS = new Set(["STOP", "UNSUBSCRIBE", "STOP ALL", "OPT OUT", "OPTOUT"]);
const START_WORDS = new Set(["START", "SUBSCRIBE", "OPT IN", "OPTIN"]);

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const verifyToken = Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
    if (verifyToken && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === verifyToken) {
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const secret = Deno.env.get("META_APP_SECRET");
  if (!secret) return new Response("Not configured", { status: 503 });
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > 1_000_000) return new Response("Payload too large", { status: 413 });
  if (!(await validSignature(raw, req.headers.get("X-Hub-Signature-256"), secret))) return new Response("Invalid signature", { status: 401 });

  let payload: any;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response("Bad JSON", { status: 400 }); }
  if (payload?.object !== "whatsapp_business_account") return new Response("ignored", { status: 200 });

  const db = serviceClient();
  const schoolCache = new Map<string, string | null>();
  const resolveSchool = async (phoneNumberId: string | null, wabaId: string | null) => {
    const k = `${phoneNumberId}|${wabaId}`;
    if (!schoolCache.has(k)) {
      const { data } = await db.rpc("whatsapp_resolve_school", { p_phone_number_id: phoneNumberId, p_waba_id: phoneNumberId ? null : wabaId });
      schoolCache.set(k, (data as string | null) || null);
    }
    return schoolCache.get(k)!;
  };
  /** Returns true when the event is new (first delivery). */
  const recordEvent = async (eventKey: string, schoolId: string | null, field: string, wabaId: string | null, phoneNumberId: string | null, item: unknown) => {
    const { data, error } = await db.from("whatsapp_webhook_events").upsert(
      { event_key: eventKey.slice(0, 200), school_id: schoolId, field, waba_id: wabaId, phone_number_id: phoneNumberId, payload: item, processing_error: schoolId ? null : "No active school mapping" },
      { onConflict: "event_key", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    if ((data || []).length > 0) return true;
    // Seen before: process again only if the earlier attempt never finished (handlers are idempotent).
    const { data: prev } = await db.from("whatsapp_webhook_events").select("processed_at").eq("event_key", eventKey.slice(0, 200)).maybeSingle();
    return !!prev && !prev.processed_at && !!schoolId;
  };
  const markProcessed = (eventKey: string, err?: string) =>
    db.from("whatsapp_webhook_events").update({ processed_at: new Date().toISOString(), processing_error: err || null }).eq("event_key", eventKey.slice(0, 200));

  let handled = 0;
  for (const entry of payload.entry || []) {
    const wabaId = entry?.id ? String(entry.id) : null;
    for (const change of entry.changes || []) {
      const field = String(change?.field || "");
      const value = change?.value || {};
      try {
        if (field === "messages") {
          const phoneNumberId = value?.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : null;
          const schoolId = await resolveSchool(phoneNumberId, wabaId);
          for (const st of value.statuses || []) {
            const key = `status:${st.id}:${st.status}:${st.timestamp}`;
            if (!(await recordEvent(key, schoolId, field, wabaId, phoneNumberId, st)) || !schoolId) continue;
            const err = (st.errors || [])[0];
            const { error } = await db.rpc("whatsapp_apply_status", {
              p_school_id: schoolId, p_wamid: String(st.id), p_status: String(st.status),
              p_at: st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString(),
              p_error_code: err?.code != null ? String(err.code) : null,
              p_error_message: err ? String(err.error_data?.details || err.message || err.title || "").slice(0, 900) : null,
              p_pricing_category: st.pricing?.category ? String(st.pricing.category) : null,
              p_billable: typeof st.pricing?.billable === "boolean" ? st.pricing.billable : null,
            });
            await markProcessed(key, error?.message);
            handled++;
          }
          for (const m of value.messages || []) {
            const key = `msg:${m.id}`;
            if (!(await recordEvent(key, schoolId, field, wabaId, phoneNumberId, { id: m.id, from: m.from, type: m.type, timestamp: m.timestamp })) || !schoolId) continue;
            const text = String(m.text?.body || m.button?.text || m.interactive?.button_reply?.title || "").trim().toUpperCase();
            if (STOP_WORDS.has(text)) await db.rpc("whatsapp_record_reply_consent", { p_school_id: schoolId, p_phone: String(m.from), p_status: "opted_out" });
            else if (START_WORDS.has(text)) await db.rpc("whatsapp_record_reply_consent", { p_school_id: schoolId, p_phone: String(m.from), p_status: "opted_in" });
            await markProcessed(key);
            handled++;
          }
        } else if (field === "message_template_status_update" || field === "message_template_quality_update" || field === "template_category_update") {
          const schoolId = await resolveSchool(null, wabaId);
          const tid = String(value.message_template_id || "");
          const key = `tpl:${field}:${tid}:${value.event || value.new_quality_score || value.new_category || ""}:${entry.time || ""}`;
          if (!(await recordEvent(key, schoolId, field, wabaId, null, value)) || !schoolId || !tid) continue;
          const patch: Record<string, unknown> = {};
          if (field === "message_template_status_update" && value.event) patch.status = String(value.event).toUpperCase().replace(/[^A-Z_]/g, "").slice(0, 40);
          if (value.reason && value.reason !== "NONE") patch.rejected_reason = String(value.reason).slice(0, 300);
          if (value.new_quality_score) patch.quality_score = String(value.new_quality_score).slice(0, 40);
          if (value.new_category) patch.category = String(value.new_category).toUpperCase();
          if (Object.keys(patch).length) await db.from("whatsapp_templates").update(patch).eq("school_id", schoolId).eq("meta_template_id", tid);
          await markProcessed(key);
          handled++;
        } else if (field === "phone_number_quality_update" || field === "phone_number_name_update") {
          const schoolId = await resolveSchool(null, wabaId);
          const key = `phone:${field}:${wabaId}:${value.display_phone_number || ""}:${value.event || value.decision || ""}:${entry.time || ""}`;
          if (!(await recordEvent(key, schoolId, field, wabaId, null, value)) || !schoolId) continue;
          if (field === "phone_number_quality_update" && value.display_phone_number) {
            await db.from("whatsapp_phone_numbers").update({ quality_rating: String(value.event || value.current_limit || "").slice(0, 40) })
              .eq("school_id", schoolId).eq("status", "active").eq("display_phone_number", String(value.display_phone_number));
          }
          await markProcessed(key);
          handled++;
        } else if (field === "account_update") {
          const schoolId = await resolveSchool(null, wabaId);
          const key = `account:${wabaId}:${value.event || ""}:${entry.time || ""}`;
          if (!(await recordEvent(key, schoolId, field, wabaId, null, value)) || !schoolId) continue;
          if (["PARTNER_REMOVED", "ACCOUNT_DELETED", "DISABLED_UPDATE"].includes(String(value.event))) {
            await db.from("whatsapp_connections").update({ status: "error", automation_active: false,
              last_error_message: `Meta reported ${value.event} for this WhatsApp Business Account. Reconnect WhatsApp Business.` }).eq("school_id", schoolId);
          }
          await markProcessed(key);
          handled++;
        } else {
          const key = `other:${field}:${wabaId}:${entry.time || ""}:${crypto.randomUUID()}`;
          await recordEvent(key, await resolveSchool(null, wabaId), field, wabaId, null, value);
        }
      } catch (e) {
        console.error("whatsapp-webhook", field, e instanceof Error ? e.message : e);
        // Return 500 so Meta retries this batch; already-recorded events are de-duplicated by event_key.
        return new Response("retry", { status: 500 });
      }
    }
  }
  return new Response(JSON.stringify({ handled }), { status: 200, headers: { "Content-Type": "application/json" } });
});
