// One-time codes for sign-in and for confirming a new Admin email. Kept free of Deno and Supabase imports so it can be tested in Node.
type User = { id: string; email?: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> };
type Begin = { ok: boolean; sent?: boolean; challenge_id?: string; resend_in?: number; expires_in?: number; reason?: string; retry_in?: number };
type Check = { ok: boolean; reason?: string; attempts_left?: number; user_id?: string };

export type OtpDeps = {
  hashKey: string;
  mail: { key: string; from: string };
  fetcher: typeof fetch;
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  userFromToken: (token: string) => Promise<User | null>;
  userById: (id: string) => Promise<User | null>;
  passwordProvesUnconfirmed: (email: string, password: string) => Promise<boolean>;
  confirmEmail: (id: string) => Promise<void>;
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown, max = 200) => (typeof v === "string" && v.length <= max ? v.trim() : "");

/** Six digits, every value equally likely. */
export function newCode(): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= limit);
  return String(n[0] % 1_000_000).padStart(6, "0");
}

/** Keyed, and tied to one request: a copy of the table is not enough to work the codes out. */
export async function hashCode(key: string, challengeId: string, code: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(`radx-otp|${challengeId}|${code}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const maskEmail = (email: string) => {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(2, at))}${"•".repeat(4)}${email.slice(at)}`;
};

function sessionOf(token: string): string {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))).session_id;
    return typeof id === "string" && UUID.test(id) ? id : "";
  } catch { return ""; }
}

async function sendMail(deps: OtpDeps, to: string, code: string, purpose: string, minutes: number, id: string): Promise<boolean> {
  const why = purpose === "sign_in" ? "finish signing in to Acadamix" : "confirm your email for Acadamix";
  const html = `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:28px;color:#181B1F">
<p style="font-weight:800;font-size:18px;margin:0 0 20px">AI <span style="color:#CC5803">ACADAMIX</span></p>
<p style="font-size:15px;line-height:1.6;margin:0 0 18px">Enter this code to ${why}:</p>
<p style="font-size:34px;font-weight:800;letter-spacing:10px;background:#FFF4E0;border-radius:12px;padding:18px;text-align:center;margin:0 0 18px">${code}</p>
<p style="font-size:13px;line-height:1.6;color:#5A626A;margin:0">It works for ${minutes} minutes. RADX will never ask you for this code. If you did not request it, change your Acadamix password.</p></div>`;
  try {
    const res = await deps.fetcher("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${deps.mail.key}`, "Content-Type": "application/json", "Idempotency-Key": `radx-otp-${id}` },
      body: JSON.stringify({
        from: deps.mail.from, to: [to], subject: "Your Acadamix verification code", html,
        text: `Your code to ${why} is ${code}. It works for ${minutes} minutes. RADX will never ask you for this code.`,
      }),
    });
    await res.body?.cancel();
    if (!res.ok) console.error("verification email refused: HTTP", res.status);
    return res.ok;
  } catch (e) { console.error("verification email failed:", (e as Error).name); return false; }
}

async function begin(deps: OtpDeps, req: Request, user: { id: string; email: string }, purpose: "sign_in" | "confirm_email", session: string | null, resend: boolean) {
  const id = crypto.randomUUID(), code = newCode();
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 64) || null;
  const r = await deps.rpc("auth_otp_begin", {
    p_id: id, p_user: user.id, p_purpose: purpose, p_session: session, p_code_hash: await hashCode(deps.hashKey, id, code), p_ip: ip, p_resend: resend,
  }) as Begin;
  if (!r.ok) return json({ ok: false, reason: r.reason, retry_in: r.retry_in }, 429);
  if (r.sent && !(await sendMail(deps, user.email, code, purpose, Math.round((r.expires_in ?? 300) / 60), id))) {
    await deps.rpc("auth_otp_not_sent", { p_id: id });
    return json({ ok: false, reason: "not_sent" }, 502);
  }
  return json({ ok: true, challenge_id: r.challenge_id, destination: maskEmail(user.email), resend_in: r.resend_in, expires_in: r.expires_in });
}

export async function handleOtp(req: Request, deps: OtpDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, reason: "error" }, 405);
  try {
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || !deps.hashKey) return json({ ok: false, reason: "error" }, 400);
    const ready = !!(deps.mail.key && deps.mail.from);
    if (body.action === "ready") return json({ ok: true, ready });

    const purpose = body.purpose === "sign_in" ? "sign_in" : body.purpose === "confirm_email" ? "confirm_email" : "";
    if (!purpose) return json({ ok: false, reason: "error" }, 400);

    // Signing in: the password has been checked by Supabase, so there is a session to tie the code to.
    let user: User | null = null, session = "";
    if (purpose === "sign_in") {
      const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      user = token ? await deps.userFromToken(token) : null;
      session = user ? sessionOf(token) : "";
      if (!user?.email || !session) return json({ ok: false, reason: "signed_out" }, 401);
    }

    if (body.action === "start" || body.action === "resend") {
      if (user) {
        const proof = text(body.proof);
        if (UUID.test(proof) && await deps.rpc("auth_otp_use_proof", { p_id: proof, p_user: user.id, p_session: session })) return json({ ok: true, already_verified: true });
        if (!ready) return json({ ok: false, reason: "not_configured" }, 503);
        return await begin(deps, req, { id: user.id, email: user.email! }, "sign_in", session, body.action === "resend");
      }
      if (!ready) return json({ ok: false, reason: "not_configured" }, 503);
      // Confirming an email: the caller proves the account is theirs with its password, or with the token made at registration.
      const email = text(body.email, 320).toLowerCase(), password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
      const userId = text(body.user_id), registration = text(body.registration_token);
      let id = "";
      if (UUID.test(userId) && registration.length >= 20) {
        const found = await deps.userById(userId);
        if (found && !found.email_confirmed_at && found.email?.toLowerCase() === email && found.user_metadata?.registration_token === registration) id = found.id;
      } else if (email && password && await deps.passwordProvesUnconfirmed(email, password)) {
        id = String(await deps.rpc("auth_otp_unconfirmed_user", { p_email: email }) ?? "");
      }
      // One answer for a wrong password, an unknown email and an already confirmed account.
      if (!id) return json({ ok: false, reason: "refused" }, 403);
      return await begin(deps, req, { id, email }, "confirm_email", null, body.action === "resend");
    }

    if (body.action === "verify") {
      const code = text(body.code), challenge = text(body.challenge_id);
      if (!/^\d{6}$/.test(code) || !UUID.test(challenge)) return json({ ok: false, reason: "invalid" }, 400);
      const r = await deps.rpc("auth_otp_check", {
        p_id: challenge, p_purpose: purpose, p_user: user?.id ?? null, p_session: session || null, p_code_hash: await hashCode(deps.hashKey, challenge.toLowerCase(), code),
      }) as Check;
      if (!r.ok) return json({ ok: false, reason: r.reason, attempts_left: r.attempts_left }, r.reason === "locked" ? 429 : 400);
      if (purpose === "confirm_email") await deps.confirmEmail(r.user_id!);
      return json({ ok: true });
    }
    return json({ ok: false, reason: "error" }, 400);
  } catch (e) {
    console.error("auth-otp:", (e as Error).message);
    return json({ ok: false, reason: "error" }, 500);
  }
}
