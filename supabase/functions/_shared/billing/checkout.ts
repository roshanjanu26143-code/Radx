// School Admin checkout. The browser sends only what was chosen (plan code, billing period, add-ons); the price is
// calculated in the database. A plan is activated only after the payment is confirmed with Razorpay itself.
import { checkoutSignatureValid, type Env, razorpayApi, razorpayConfig, type RazorpayPayment } from "./razorpay.ts";

// deno-lint-ignore no-explicit-any
type Db = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: { message: string; code?: string } | null }> };
export type CheckoutDeps = { env: Env; fetcher: typeof fetch; service: Db; userId(authorization: string): Promise<string | null> };

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const FIELDS: Record<string, string[]> = {
  config: [], create: ["school_id", "plan_code", "interval", "addons", "kind"], verify: ["order_id", "payment_id", "signature"],
};
const text = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);

export async function handleCheckout(req: Request, deps: CheckoutDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const authorization = req.headers.get("Authorization") ?? "";
  const userId = authorization.startsWith("Bearer ") ? await deps.userId(authorization) : null;
  if (!userId) return json({ error: "Sign in as the school Admin first." }, 401);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const allowed = FIELDS[action];
  if (!body || !allowed) return json({ error: "Unknown request." }, 400);
  // A price, amount or School ID that does not belong in the request is refused, never ignored.
  for (const k of Object.keys(body)) if (k !== "action" && !allowed.includes(k)) return json({ error: `Unexpected field "${k.slice(0, 40)}".` }, 400);
  const cfg = razorpayConfig(deps.env);
  if (action === "config") return json({ ready: cfg.ready, test_mode: cfg.ready && cfg.testMode });
  if (!cfg.ready) return json({ error: "Online payment is not available yet. Contact RADX to pay by bank transfer.", code: "payments_not_configured" }, 503);

  if (action === "create") {
    const schoolId = text(body.school_id, /^[A-Za-z0-9-]{2,40}$/), interval = text(body.interval, /^[a-z_]{3,20}$/);
    const kind = body.kind === "addon" ? "addon" : null, plan = text(body.plan_code, /^[A-Z][A-Z0-9_]{1,29}$/);
    if (!schoolId || (!kind && (!plan || !interval)) || (body.addons != null && !Array.isArray(body.addons))) return json({ error: "Choose a plan and a billing period." }, 400);
    const { data, error } = await deps.service.rpc("sub_internal_create_attempt", { p_school_id: schoolId, p_user_id: userId, p_plan_code: plan, p_interval: interval, p_addons: body.addons ?? null, p_kind: kind });
    if (error) return error.code === "P0001" ? json({ error: error.message }, 400) : (console.error("create attempt", error.code, error.message), json({ error: "Checkout could not be started. Try again." }, 500));
    try {
      const order = await razorpayApi<{ id: string; amount: number; currency: string }>(cfg, deps.fetcher, "POST", "/orders", {
        amount: data.amount_paise, currency: data.currency, receipt: String(data.attempt_id).slice(0, 40), notes: { attempt_id: data.attempt_id, school_id: schoolId },
      });
      if (order.amount !== data.amount_paise || order.currency !== data.currency) throw new Error("Order amount does not match");
      const { error: attachError } = await deps.service.rpc("sub_internal_attach_order", { p_attempt_id: data.attempt_id, p_order_id: order.id, p_error: null });
      if (attachError) throw new Error("Order could not be saved");
      return json({ order_id: order.id, key_id: cfg.keyId, amount_paise: data.amount_paise, currency: data.currency, test_mode: cfg.testMode, quote: data.quote });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Order failed";
      console.error("razorpay order", message);
      await deps.service.rpc("sub_internal_attach_order", { p_attempt_id: data.attempt_id, p_order_id: null, p_error: message });
      return json({ error: "The payment provider did not respond. Nothing was charged. Try again." }, 502);
    }
  }

  // verify: called by the browser after Razorpay closes. Its word is not trusted: signature first, then Razorpay's own record.
  const orderId = text(body.order_id, /^order_[A-Za-z0-9]{6,40}$/), paymentId = text(body.payment_id, /^pay_[A-Za-z0-9]{6,40}$/), signature = text(body.signature, /^[a-f0-9]{64}$/);
  if (!orderId || !paymentId || !signature) return json({ error: "Payment details are incomplete." }, 400);
  if (!(await checkoutSignatureValid(orderId, paymentId, signature, cfg.keySecret))) return json({ error: "This payment could not be verified.", status: "invalid_signature" }, 400);
  const { data: attempt } = await deps.service.rpc("sub_internal_attempt_for", { p_order_id: orderId, p_user_id: userId });
  if (!attempt) return json({ error: "This payment does not belong to your school." }, 403);
  try {
    let payment = await razorpayApi<RazorpayPayment>(cfg, deps.fetcher, "GET", `/payments/${paymentId}`);
    if (payment.order_id !== orderId) return json({ error: "This payment could not be verified." }, 400);
    if (payment.status === "authorized" && payment.amount === attempt.amount_paise && payment.currency === attempt.currency) {
      payment = await razorpayApi<RazorpayPayment>(cfg, deps.fetcher, "POST", `/payments/${paymentId}/capture`, { amount: payment.amount, currency: payment.currency });
    }
    if (payment.status !== "captured") return json({ status: "pending", message: "The bank has not confirmed the payment yet. The plan starts as soon as it does." });
    const { data, error } = await deps.service.rpc("sub_internal_settle", { p_order_id: orderId, p_payment_id: paymentId, p_amount_paise: payment.amount, p_currency: payment.currency, p_method: payment.method ?? null });
    if (error) throw new Error(error.message);
    if (data.result === "activated" || (data.result === "already_processed" && !data.needs_review)) return json({ status: "activated" });
    return json({ status: "review", message: "We received the payment and RADX is checking it. You do not need to pay again." });
  } catch (e) {
    console.error("verify", e instanceof Error ? e.message : e);
    return json({ status: "pending", message: "We are confirming the payment. The plan starts as soon as it is confirmed. Do not pay again." });
  }
}
