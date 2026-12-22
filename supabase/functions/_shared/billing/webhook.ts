// Payment provider webhook (Razorpay).
// A payment is recorded only after the webhook signature is verified with RAZORPAY_WEBHOOK_SECRET; nothing from a browser
// can mark a payment successful. Idempotent twice: on the provider event id here, and on the payment id in the database.
// Payments for an Acadamix checkout order activate the subscription and issue the invoice (sub_internal_settle).
// Other payments need notes.school_id to be linked to a school; they are recorded but activate nothing.
import { type Env, hmacHex, safeEqual } from "./razorpay.ts";

// Keep only what billing needs; drop customer contact details.
function redact(entity: Record<string, unknown> | undefined) {
  if (!entity) return null;
  const { id, order_id, amount, currency, status, method, error_code, error_description, notes, created_at, payment_id, amount_refunded } = entity as Record<string, unknown>;
  return { id, order_id, amount, currency, status, method, error_code, error_description, notes, created_at, payment_id, amount_refunded };
}

// deno-lint-ignore no-explicit-any
export async function handleWebhook(req: Request, service: any, env: Env): Promise<Response> {
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = env.get("RAZORPAY_WEBHOOK_SECRET");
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

  const done = async (result: string) => {
    await service.from("platform_payment_webhook_events").update({ status: "processed", processed_at: new Date().toISOString() }).eq("id", recId);
    return json({ ok: true, result });
  };
  try {
    // Checkout orders created by Acadamix: record, activate and invoice in one database transaction (amount and order are checked there).
    if (payment?.order_id && ["payment.captured", "order.paid", "payment.failed"].includes(eventType)) {
      const args = { p_order_id: payment.order_id, p_payment_id: payment.id, p_amount_paise: Number(payment.amount ?? 0), p_currency: payment.currency ?? "INR", p_webhook_event: recId };
      const { data, error } = eventType === "payment.failed"
        ? await service.rpc("sub_internal_payment_failed", { ...args, p_reason: String(payment.error_description ?? payment.error_code ?? "Payment failed") })
        : await service.rpc("sub_internal_settle", { ...args, p_method: payment.method ?? null });
      if (error) throw new Error(error.message);
      if (data?.result !== "unknown_order") return await done(String(data?.result ?? "processed"));
    }
    if (refund?.payment_id && eventType.startsWith("refund.")) {
      const status = eventType === "refund.processed" ? "processed" : eventType === "refund.failed" ? "failed" : "pending";
      const { data, error } = await service.rpc("sub_internal_refund_update", { p_payment_id: refund.payment_id, p_refund_id: refund.id, p_amount_paise: Number(refund.amount ?? 0), p_status: status });
      if (error) throw new Error(error.message);
      return await done(String(data?.result ?? "processed"));
    }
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
}
