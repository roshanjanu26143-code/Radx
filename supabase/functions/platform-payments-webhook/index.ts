// RADX Control Center - payment provider webhook (Razorpay).
// The ONLY writer of public.platform_payments. A payment is recorded only after the webhook signature is verified
// with RAZORPAY_WEBHOOK_SECRET; nothing from a browser can mark a payment successful.
// Deployed with verify_jwt = false (Razorpay does not send a Supabase JWT). Idempotent on the provider event id.
//
// Orders must carry notes.school_id (and optionally notes.plan_code, notes.kind = subscription|storage|custom)
// so the payment can be linked to a school.
import { createClient } from "npm:@supabase/supabase-js@2";

const service = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } });

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
// Keep only what billing needs; drop customer contact details.
function redact(entity: Record<string, unknown> | undefined) {
  if (!entity) return null;
  const { id, order_id, amount, currency, status, method, error_code, error_description, notes, created_at, payment_id, amount_refunded } = entity as Record<string, unknown>;
  return { id, order_id, amount, currency, status, method, error_code, error_description, notes, created_at, payment_id, amount_refunded };
}

Deno.serve(async (req) => {
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!secret) return json({ error: "payments_not_configured" }, 503);

  const raw = await req.text();
  if (raw.length > 500_000) return json({ error: "too_large" }, 413);
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const valid = signature.length > 0 && safeEqual(await hmacHex(secret, raw), signature);
  let body: Record<string, any> = {};
  try { body = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
  const eventId = (req.headers.get("x-razorpay-event-id") ?? body.id ?? "").toString().slice(0, 120) || `noid:${await hmacHex("radx", raw)}`;
  const eventType = String(body.event ?? "").slice(0, 80);
  const payment = redact(body.payload?.payment?.entity);
  const refund = redact(body.payload?.refund?.entity);

  let { data: rec, error: recErr } = await service.from("platform_payment_webhook_events").insert({
    provider: "razorpay", event_id: eventId, event_type: eventType, signature_valid: valid,
    payload: valid ? { event: eventType, payment, refund } : { event: eventType }, status: valid ? "received" : "rejected",
    error: valid ? null : "Invalid signature",
  }).select("id").single();
  if (recErr) {
    if (recErr.code !== "23505") return json({ error: "store_failed" }, 500);
    // Redelivery: finished events are acknowledged; failed or unfinished ones are processed again (retry).
    const { data: prev } = await service.from("platform_payment_webhook_events").select("id,status").eq("provider", "razorpay").eq("event_id", eventId).single();
    if (!prev || !valid || ["processed", "ignored", "rejected"].includes(prev.status)) return json({ ok: true, duplicate: true });
    rec = { id: prev.id };
  }
  if (!rec) return json({ error: "store_failed" }, 500);
  const recId = rec.id;
  if (!valid) {
    await service.from("platform_security_events").insert({ kind: "webhook_signature_invalid", severity: "high", title: "Payment webhook with an invalid signature",
      detail: { provider: "razorpay", event: eventType }, ip: (req.headers.get("x-forwarded-for") ?? "").split(",")[0].slice(0, 64),
      dedupe_key: `webhook_sig:${new Date().toISOString().slice(0, 13)}` }).then(() => {}, () => {});
    return json({ error: "invalid_signature" }, 401);
  }

  try {
    let schoolId: string | null = null;
    if (payment && ["payment.captured", "payment.failed", "payment.authorized"].includes(eventType)) {
      const notes = (payment.notes ?? {}) as Record<string, string>;
      schoolId = notes.school_id ?? null;
      if (schoolId) {
        const { data: t } = await service.from("school_tenants").select("school_id").eq("school_id", schoolId).maybeSingle();
        if (!t) schoolId = null;
      }
      const status = eventType === "payment.captured" ? "captured" : eventType === "payment.failed" ? "failed" : "authorized";
      const amount = Number(payment.amount ?? 0) / 100;
      const { data: existing } = await service.from("platform_payments").select("id,invoice_no").eq("provider", "razorpay").eq("provider_payment_id", payment.id).maybeSingle();
      const invoiceNo = existing?.invoice_no ?? (status === "captured" ? `RADX-INV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(payment.id).slice(-8).toUpperCase()}` : null);
      const { error } = await service.from("platform_payments").upsert({
        provider: "razorpay", provider_payment_id: payment.id, provider_order_id: payment.order_id ?? null, school_id: schoolId, amount,
        currency: payment.currency ?? "INR", status, kind: ["subscription", "storage", "custom"].includes(notes.kind) ? notes.kind : "subscription",
        plan_code: notes.plan_code ?? null, invoice_no: invoiceNo, failure_reason: status === "failed" ? String(payment.error_description ?? payment.error_code ?? "").slice(0, 300) : null,
        webhook_event_id: recId, verified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: "provider,provider_payment_id" });
      if (error) throw new Error(error.message);
      if (status !== "authorized") {
        await service.from("platform_events").upsert({ event_type: status === "captured" ? "payment.succeeded" : "payment.failed", idempotency_key: `payment:${payment.id}:${status}`,
          school_id: schoolId, source: "razorpay", payload: { amount: `${payment.currency ?? "INR"} ${amount.toFixed(2)}`, reason: status === "failed" ? payment.error_description ?? null : null } },
          { onConflict: "idempotency_key", ignoreDuplicates: true });
      }
    } else if (refund && eventType.startsWith("refund.")) {
      const { data: p } = await service.from("platform_payments").select("id,amount,refunded_amount").eq("provider", "razorpay").eq("provider_payment_id", refund.payment_id).maybeSingle();
      if (p && eventType === "refund.processed") {
        const refunded = Math.min(Number(p.amount), Number(p.refunded_amount) + Number(refund.amount ?? 0) / 100);
        await service.from("platform_payments").update({ refunded_amount: refunded, status: refunded >= Number(p.amount) ? "refunded" : "partially_refunded", updated_at: new Date().toISOString() }).eq("id", p.id);
      }
    } else {
      await service.from("platform_payment_webhook_events").update({ status: "ignored", processed_at: new Date().toISOString() }).eq("id", recId);
      return json({ ok: true, ignored: true });
    }
    await service.from("platform_payment_webhook_events").update({ status: "processed", processed_at: new Date().toISOString() }).eq("id", recId);
    return json({ ok: true });
  } catch (e) {
    await service.from("platform_payment_webhook_events").update({ status: "failed", error: (e instanceof Error ? e.message : "failed").slice(0, 300) }).eq("id", recId);
    return json({ error: "processing_failed" }, 500);
  }
});
