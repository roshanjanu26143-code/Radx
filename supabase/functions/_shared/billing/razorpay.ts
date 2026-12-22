// Razorpay helpers shared by the checkout and webhook functions. No secret ever leaves the server.
export type Env = { get(name: string): string | undefined };
export type RazorpayConfig = { ready: boolean; keyId: string; keySecret: string; testMode: boolean; missing: string[] };

export function razorpayConfig(env: Env): RazorpayConfig {
  const keyId = env.get("RAZORPAY_KEY_ID") ?? "", keySecret = env.get("RAZORPAY_KEY_SECRET") ?? "";
  const missing = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"].filter((n) => !env.get(n));
  const testMode = keyId.startsWith("rzp_test_");
  // Sandbox keys would activate real schools without real money, so they are refused unless switched on for a test project.
  if (testMode && env.get("RAZORPAY_ALLOW_TEST_MODE") !== "true") missing.push("live RAZORPAY_KEY_ID (sandbox keys are switched off here)");
  return { ready: missing.length === 0, keyId, keySecret, testMode, missing };
}

export async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
/** Checkout signature: HMAC-SHA256 of "order_id|payment_id" with the key secret. */
export async function checkoutSignatureValid(orderId: string, paymentId: string, signature: string, secret: string): Promise<boolean> {
  return signature.length > 0 && safeEqual(await hmacHex(secret, `${orderId}|${paymentId}`), signature);
}

export type RazorpayPayment = { id: string; order_id: string | null; amount: number; currency: string; status: string; method?: string; error_description?: string };
export async function razorpayApi<T>(cfg: RazorpayConfig, fetcher: typeof fetch, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetcher(`https://api.razorpay.com/v1${path}`, {
      method, signal: ctrl.signal,
      headers: { Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(String(data?.error?.description ?? `Razorpay HTTP ${res.status}`).slice(0, 200));
    return data as T;
  } finally { clearTimeout(timer); }
}
