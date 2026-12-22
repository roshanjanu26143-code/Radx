// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config supabase/functions/_shared/billing/tests/
// Razorpay is mocked: no network call and no real charge is ever made here.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { handleCheckout } from "../checkout.ts";
import { handleWebhook } from "../webhook.ts";
import { hmacHex, razorpayConfig } from "../razorpay.ts";

const SECRET = "key-secret-for-tests", HOOK = "hook-secret-for-tests";
const vars: Record<string, string> = { RAZORPAY_KEY_ID: "rzp_live_unit", RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: HOOK };
const env = (v: Record<string, string> = vars) => ({ get: (n: string) => v[n] });
const ORDER = "order_AAAAAAAAAA", PAY = "pay_BBBBBBBBBB";
type Call = [string, Record<string, unknown>];

function world(opts: { payment?: Record<string, unknown>; settle?: string; foreign?: boolean; orderAmount?: number; user?: string | null; env?: Record<string, string>; fail?: boolean } = {}) {
  const calls: Call[] = [], http: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const deps = {
    env: env(opts.env), userId: () => Promise.resolve(opts.user === undefined ? "admin-1" : opts.user),
    service: { rpc: (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]);
      const data = fn === "sub_internal_create_attempt" ? { attempt_id: "att-1", amount_paise: 99900, currency: "INR", quote: { total_paise: 99900 } }
        : fn === "sub_internal_attempt_for" ? (opts.foreign ? null : { attempt_id: "att-1", amount_paise: 99900, currency: "INR" })
        : fn === "sub_internal_settle" ? { result: opts.settle ?? "activated" } : {};
      return Promise.resolve({ data, error: null }); } },
    fetcher: ((url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : {}; http.push({ url, method: init.method ?? "GET", body });
      if (opts.fail) return Promise.resolve(new Response(JSON.stringify({ error: { description: "Bad gateway" } }), { status: 502 }));
      if (url.endsWith("/orders")) return Promise.resolve(Response.json({ id: ORDER, amount: opts.orderAmount ?? body.amount, currency: "INR" }));
      if (url.endsWith("/capture")) return Promise.resolve(Response.json({ id: PAY, order_id: ORDER, amount: 99900, currency: "INR", status: "captured" }));
      return Promise.resolve(Response.json({ id: PAY, order_id: ORDER, amount: 99900, currency: "INR", status: "captured", method: "upi", ...opts.payment }));
    }) as typeof fetch,
  };
  const send = async (body: unknown) => { const r = await handleCheckout(new Request("https://x/", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify(body) }), deps); const text = await r.text(); return { status: r.status, body: JSON.parse(text), text }; };
  return { calls, http, send, settled: () => calls.filter(([f]) => f === "sub_internal_settle") };
}
const create = { action: "create", school_id: "SCH-1", plan_code: "PRO", interval: "monthly" };
const verify = async (secret = SECRET) => ({ action: "verify", order_id: ORDER, payment_id: PAY, signature: await hmacHex(secret, `${ORDER}|${PAY}`) });

Deno.test("checkout: the amount comes from the database and secrets are not returned", async () => {
  const w = world(); const r = await w.send(create);
  assertEquals(r.status, 200); assertEquals(w.http[0].body.amount, 99900); assertEquals(r.body.order_id, ORDER);
  assert(!r.text.includes(SECRET) && !r.text.includes(HOOK));
});
Deno.test("checkout: a price sent by the browser is refused", async () => {
  const w = world();
  for (const extra of [{ amount: 1 }, { amount_paise: 100 }, { discount: 99 }]) assertEquals((await w.send({ ...create, ...extra })).status, 400);
  assertEquals(w.http.length + w.calls.length, 0);
});
Deno.test("checkout: signed-out callers are refused", async () => assertEquals((await world({ user: null }).send(create)).status, 401));
Deno.test("checkout: without Razorpay keys nothing starts", async () => {
  const w = world({ env: {} }); assertEquals((await w.send({ action: "config" })).body.ready, false);
  assertEquals((await w.send(create)).status, 503); assertEquals(w.calls.length, 0);
});
Deno.test("checkout: sandbox keys are refused unless switched on", () => {
  const test = { ...vars, RAZORPAY_KEY_ID: "rzp_test_unit" };
  assertEquals(razorpayConfig(env(test)).ready, false); assertEquals(razorpayConfig(env({ ...test, RAZORPAY_ALLOW_TEST_MODE: "true" })).ready, true);
});
Deno.test("checkout: a provider failure or changed order amount marks the attempt failed", async () => {
  for (const o of [{ fail: true }, { orderAmount: 100 }]) { const w = world(o); assertEquals((await w.send(create)).status, 502);
    assertEquals(w.calls.at(-1)![0], "sub_internal_attach_order"); assertEquals(w.calls.at(-1)![1].p_order_id, null); }
});
Deno.test("verify: a genuine captured payment activates with Razorpay's amount", async () => {
  const w = world(); assertEquals((await w.send(await verify())).body.status, "activated"); assertEquals(w.settled()[0][1].p_amount_paise, 99900);
});
Deno.test("verify: a forged signature never reaches settlement", async () => {
  const w = world(); assertEquals((await w.send(await verify("wrong"))).status, 400); assertEquals(w.settled().length, 0); assertEquals(w.http.length, 0);
});
Deno.test("verify: another school's order is refused", async () => { const w = world({ foreign: true }); assertEquals((await w.send(await verify())).status, 403); assertEquals(w.settled().length, 0); });
Deno.test("verify: failed or unconfirmed payments do not activate", async () => {
  for (const status of ["failed", "created"]) { const w = world({ payment: { status } }); assertEquals((await w.send(await verify())).body.status, "pending"); assertEquals(w.settled().length, 0); }
});
Deno.test("verify: a payment for a different order is refused", async () => { const w = world({ payment: { order_id: "order_OTHEROTHER" } }); assertEquals((await w.send(await verify())).status, 400); assertEquals(w.settled().length, 0); });
Deno.test("verify: authorised payments are captured only for the right amount", async () => {
  const ok = world({ payment: { status: "authorized" } }); assertEquals((await ok.send(await verify())).body.status, "activated");
  const bad = world({ payment: { status: "authorized", amount: 100 } }); assertEquals((await bad.send(await verify())).body.status, "pending"); assertEquals(bad.http.length, 1);
});
Deno.test("verify: an amount mismatch is held for RADX", async () => assertEquals((await world({ settle: "amount_mismatch" }).send(await verify())).body.status, "review"));

// ---------- webhook ----------
function hookWorld(result = "activated", rpcError = false) {
  const events = new Map<string, Record<string, unknown>>(), calls: Call[] = [], upserts: string[] = [];
  const service = {
    rpc: (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return Promise.resolve(rpcError ? { data: null, error: { message: "db down" } } : { data: { result }, error: null }); },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        const key = String(row.event_id); let out: unknown = { data: null, error: null };
        if (table === "platform_payment_webhook_events") { if (events.has(key)) out = { data: null, error: { code: "23505" } }; else { events.set(key, { id: `rec-${key}`, ...row }); out = { data: { id: `rec-${key}` }, error: null }; } }
        return Object.assign(Promise.resolve(out), { select: () => ({ single: () => Promise.resolve(out) }) });
      },
      update: (patch: Record<string, unknown>) => ({ eq: (_: string, id: string) => { for (const e of events.values()) if (e.id === id) Object.assign(e, patch); return Promise.resolve({ error: null }); } }),
      upsert: () => { upserts.push(table); return Promise.resolve({ error: null }); },
      select: () => { let id = ""; const q = { eq: (c: string, v: string) => { if (c === "event_id") id = v; return q; }, single: () => Promise.resolve({ data: events.get(id) }), maybeSingle: () => Promise.resolve({ data: null }) }; return q; },
    }),
  };
  const send = async (event: string, entity: Record<string, unknown>, id = "evt_1", secret = HOOK) => {
    const raw = JSON.stringify({ event, payload: entity });
    return await handleWebhook(new Request("https://x/", { method: "POST", headers: { "x-razorpay-event-id": id, "x-razorpay-signature": await hmacHex(secret, raw) }, body: raw }), service, env());
  };
  return { events, calls, upserts, send };
}
const captured = { payment: { entity: { id: PAY, order_id: ORDER, amount: 99900, currency: "INR", method: "card", card: { number: "4111", last4: "1111" } } } };

Deno.test("webhook: a signed capture settles once and card details are not stored", async () => {
  const w = hookWorld(); assertEquals((await w.send("payment.captured", captured)).status, 200);
  assertEquals((await (await w.send("payment.captured", captured)).json()).duplicate, true);
  assertEquals(w.calls.length, 1); assertEquals(w.events.get("evt_1")!.status, "processed"); assert(!JSON.stringify([...w.events.values()]).includes("4111"));
});
Deno.test("webhook: an invalid signature is rejected", async () => { const w = hookWorld(); assertEquals((await w.send("payment.captured", captured, "evt_2", "wrong")).status, 401); assertEquals(w.calls.length, 0); });
Deno.test("webhook: a failed database call is retried on redelivery", async () => {
  const w = hookWorld("activated", true); assertEquals((await w.send("payment.captured", captured)).status, 500);
  assertEquals(w.events.get("evt_1")!.status, "failed"); await w.send("payment.captured", captured); assertEquals(w.calls.length, 2);
});
Deno.test("webhook: failures and refunds go to their own handlers", async () => {
  const w = hookWorld(); await w.send("payment.failed", captured, "e1"); await w.send("refund.processed", { refund: { entity: { id: "rfnd_1", payment_id: PAY, amount: 5000 } } }, "e2");
  assertEquals(w.calls.map(([f]) => f), ["sub_internal_payment_failed", "sub_internal_refund_update"]); assertEquals(w.calls[1][1].p_status, "processed");
});
Deno.test("webhook: a payment outside checkout is recorded, not activated", async () => { const w = hookWorld("unknown_order"); assertEquals((await w.send("payment.captured", captured)).status, 200); assert(w.upserts.includes("platform_payments")); });
