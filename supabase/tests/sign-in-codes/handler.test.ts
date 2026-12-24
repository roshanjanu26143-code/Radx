import { handleOtp, hashCode, maskEmail, newCode, type OtpDeps } from "../../functions/auth-otp/handler";

const ok = (v: unknown, m: string) => { if (!v) { console.error("FAIL", m); process.exit(1); } console.log("ok", m); };
const S = "10000000-0000-0000-0000-000000000001", U = "00000000-0000-0000-0000-000000000001", C = "30000000-0000-4000-8000-000000000001";
const jwt = `x.${Buffer.from(JSON.stringify({ session_id: S })).toString("base64url")}.y`;
type Row = { hash: string; user: string; session: unknown };
function setup(over: Partial<OtpDeps> = {}) {
  const rows = new Map<string, Row>(), mails: { to: string[]; text: string }[] = [], calls: string[] = [], confirmed: string[] = [];
  const deps: OtpDeps = {
    hashKey: "k", mail: { key: "re", from: "RADX <a@b.c>" },
    fetcher: (async (_: string, i: RequestInit) => { mails.push(JSON.parse(String(i.body))); return new Response("{}"); }) as typeof fetch,
    rpc: async (name, a) => {
      calls.push(name);
      if (name === "auth_otp_begin") { rows.set(String(a.p_id), { hash: String(a.p_code_hash), user: String(a.p_user), session: a.p_session }); return { ok: true, sent: true, challenge_id: a.p_id, resend_in: 45, expires_in: 300 }; }
      if (name === "auth_otp_check") { const r = rows.get(String(a.p_id)); return r && r.hash === a.p_code_hash && r.session === a.p_session ? { ok: true, user_id: r.user } : { ok: false, reason: "invalid", attempts_left: 4 }; }
      if (name === "auth_otp_unconfirmed_user") return U;
      return false;
    },
    userFromToken: async (t) => (t === jwt ? { id: U, email: "admin@school.in" } : null),
    userById: async () => ({ id: U, email: "admin@school.in", email_confirmed_at: null, user_metadata: { registration_token: "r".repeat(36) } }),
    passwordProvesUnconfirmed: async (_, p) => p === "right",
    confirmEmail: async (id) => { confirmed.push(id); },
    ...over,
  };
  const call = async (body: unknown, token = "") => {
    const res = await handleOtp(new Request("http://x", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }), deps);
    const raw = await res.text(); return { status: res.status, raw, b: JSON.parse(raw) };
  };
  return { call, mails, rows, calls, confirmed };
}
const codeIn = (t: string) => t.match(/\b\d{6}\b/)![0];

ok(Array.from({ length: 2000 }, newCode).every((c) => /^\d{6}$/.test(c)), "codes are six digits");
ok(await hashCode("k", C, "123456") !== await hashCode("k", S, "123456") && await hashCode("k", C, "123456") !== await hashCode("z", C, "123456"), "stored value depends on the request and a server key");
ok(maskEmail("roshan@school.in") === "ro••••@school.in", "email is masked");
{
  const t = setup(), s = await t.call({ action: "start", purpose: "sign_in" }, jwt), code = codeIn(t.mails[0].text);
  ok(s.b.ok && s.b.destination === "ad••••@school.in" && !s.raw.includes(code), "code goes to the inbox and never to the browser");
  const wrong = code === "000000" ? "000001" : "000000";
  ok((await t.call({ action: "verify", purpose: "sign_in", challenge_id: s.b.challenge_id, code: wrong }, jwt)).b.reason === "invalid", "wrong code refused");
  ok((await t.call({ action: "verify", purpose: "sign_in", challenge_id: s.b.challenge_id, code })).status === 401, "no session, no check");
  ok((await t.call({ action: "verify", purpose: "sign_in", challenge_id: s.b.challenge_id, code }, jwt)).b.ok, "right code accepted");
  ok(t.confirmed.length === 0, "signing in does not touch email confirmation");
}
{
  const t = setup();
  const bad = await t.call({ action: "start", purpose: "confirm_email", email: "admin@school.in", password: "wrong" });
  const none = await t.call({ action: "start", purpose: "confirm_email", email: "nobody@school.in", password: "x" });
  ok(bad.raw === none.raw && bad.status === none.status && t.mails.length === 0, "unknown email and wrong password get the same answer, no message is sent");
  const s = await t.call({ action: "start", purpose: "confirm_email", email: "admin@school.in", user_id: U, registration_token: "r".repeat(36) });
  ok((await t.call({ action: "verify", purpose: "confirm_email", challenge_id: s.b.challenge_id, code: codeIn(t.mails[0].text) })).b.ok && t.confirmed[0] === U, "registration email confirmed with a code");
  ok(!(await t.call({ action: "start", purpose: "confirm_email", email: "admin@school.in", user_id: U, registration_token: "q".repeat(36) })).b.ok, "wrong registration token refused");
}
{
  const t = setup({ mail: { key: "", from: "" } });
  ok((await t.call({ action: "ready" })).b.ready === false && (await t.call({ action: "start", purpose: "sign_in" }, jwt)).b.reason === "not_configured" && t.calls.length === 0, "no email provider: says so, never pretends");
  const f = setup({ fetcher: (async () => new Response("{}", { status: 403 })) as typeof fetch });
  ok((await f.call({ action: "start", purpose: "sign_in" }, jwt)).b.reason === "not_sent" && f.calls.includes("auth_otp_not_sent"), "refused email is reported and not counted");
  const e = setup({ rpc: async () => { throw new Error("secret detail"); } });
  ok(!(await e.call({ action: "start", purpose: "sign_in" }, jwt)).raw.includes("secret"), "server errors are not shown");
}
