import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { randomToken, serviceClient, sha256Hex } from "../_shared/sms/http.ts";
import { vapidKeys } from "../_shared/safety/push.ts";

// The only door for bus devices (/bus-device) and parents (/parent-transport). Neither has a portal login or a database role:
// each holds a random 256-bit token, of which only the hash is stored. verify_jwt is off because every action checks its own
// token, code or password here. All rules live in the transport_api_* database functions, which only this service may call.

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-transport-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
class Refused extends Error { constructor(public status: number, message: string) { super(message); } }
type Db = ReturnType<typeof serviceClient>;
// deno-lint-ignore no-explicit-any
type Any = any;

/** Database errors with a code TPnnn are meant for the person; anything else stays in the log. */
async function call(db: Db, fn: string, args: Record<string, unknown>): Promise<Any> {
  const { data, error } = await db.rpc(fn, args);
  if (!error) return data;
  const status = /^TP(\d{3})$/.exec(error.code ?? "")?.[1];
  if (status) throw new Refused(Number(status), error.message);
  console.error(fn, error.code, error.message);
  throw new Refused(500, "Something went wrong. Please try again.");
}
async function limit(db: Db, key: string, max: number, seconds: number) {
  if (await call(db, "transport_api_rate", { p_key: key, p_max: max, p_seconds: seconds }) === false) throw new Refused(429, "Too many requests. Please wait a few minutes and try again.");
}
const text = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** A failed try is a normal answer of the database, so that it can be counted there. */
const checked = (r: Any) => { if (!r?.ok) throw new Refused(r?.status ?? 400, r?.error ?? "Not accepted."); };

function withLogo(db: Db, school: Any) {
  if (!school) return school;
  const { logo_path, logo_url, ...rest } = school;
  return { ...rest, logo: logo_path ? db.storage.from("school-branding").getPublicUrl(logo_path).data.publicUrl : logo_url || null };
}

async function sendPush(db: Db) {
  const jobs = await call(db, "transport_api_push_claim", { p_limit: 100 });
  if (!jobs?.length) return 0;
  const vapid = await vapidKeys(db);
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? "mailto:notifications@radx-os.vercel.app", vapid.publicKey, vapid.privateKey);
  let sent = 0;
  await Promise.all(jobs.map(async (job: Any) => {
    const dead: string[] = [];
    let ok = false;
    const payload = JSON.stringify({ title: job.title, body: job.body, tag: `bus-${job.trip}-${job.kind}`, url: "/parent-transport" });
    await Promise.all((job.to ?? []).map(async (to: Any) => {
      try { await webpush.sendNotification(to.push, payload, { TTL: 900, urgency: "high", timeout: 10_000 }); ok = true; }
      catch (e: Any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(to.id); }
    }));
    if (ok) sent++;
    await call(db, "transport_api_push_done", { p_id: job.id, p_sent: ok, p_dead: dead });
  }));
  return sent;
}
const later = (work: Promise<unknown>) => { const quiet = work.catch((e) => console.error("push", e?.message)); (globalThis as Any).EdgeRuntime?.waitUntil?.(quiet); };

/** A push address must belong to a browser's push service, so that this server cannot be made to call other addresses. */
function pushAddress(v: Any) {
  let host = "";
  try { const u = new URL(v?.endpoint); if (u.protocol === "https:" && !u.port) host = u.hostname; } catch { /* refused below */ }
  const known = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(host) || /\.(push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com)$/.test(host);
  if (!known || typeof v?.keys?.p256dh !== "string" || typeof v?.keys?.auth !== "string" || JSON.stringify(v).length > 2000) throw new Refused(400, "This browser cannot receive notifications.");
  return { endpoint: v.endpoint, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    if (Number(req.headers.get("content-length") ?? 0) > 100_000) throw new Refused(413, "This request is too large.");
    const db = serviceClient();
    const body: Any = await req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new Refused(400, "This request cannot be read.");
    const action = text(body.action, 40);
    const ip = text(req.headers.get("cf-connecting-ip") ?? (req.headers.get("x-forwarded-for") ?? "").split(",")[0], 60) || "unknown";
    const agent = text(req.headers.get("user-agent") ?? "", 300);

    if (action === "send_push") {
      if (await call(db, "transport_api_worker_ok", { p_secret: req.headers.get("x-transport-worker") ?? "" }) !== true) throw new Refused(403, "Forbidden");
      return json({ sent: await sendPush(db) });
    }

    // ---- before sign-in ----
    if (["device_peek", "device_activate", "school"].includes(action)) {
      await limit(db, `open:${ip}`, 120, 600);
      if (action === "school") {
        // mobile networks put many parents behind one address, so guessing is held back by the 144-bit code itself
        return json({ school: withLogo(db, await call(db, "transport_api_school", { p_qr: text(body.qr, 80) })) });
      }
      const code = await sha256Hex(text(body.code, 100));
      if (action === "device_peek") { const r = await call(db, "transport_api_device_peek", { p_code_hash: code }); return json({ ...r, school: withLogo(db, r.school) }); }
      const token = randomToken(32), info = body.info && typeof body.info === "object" ? body.info : {};
      await call(db, "transport_api_device_activate", { p_code_hash: code, p_token_hash: await sha256Hex(token), p_info: { platform: text(info.platform, 40), model: text(info.model, 80), version: text(info.version, 40) } });
      return json({ token });
    }
    if (["parent_check", "parent_activate", "parent_login"].includes(action)) {
      const school = text(body.school_id, 40), phone = text(body.phone, 30);
      await limit(db, `sign:${ip}`, 100, 600);
      await limit(db, `phone:${await sha256Hex(school + phone.replace(/\D/g, "").slice(-10))}`, 20, 3600);
      if (action === "parent_check") { checked(await call(db, "transport_api_parent_code", { p_school_id: school, p_phone: phone, p_code: text(body.code, 30) })); return json({ ok: true }); }
      const token = randomToken(32), password = typeof body.password === "string" ? body.password.slice(0, 200) : "", hash = await sha256Hex(token);
      checked(action === "parent_activate"
        ? await call(db, "transport_api_parent_code", { p_school_id: school, p_phone: phone, p_code: text(body.code, 30), p_password: password, p_session_hash: hash, p_agent: agent })
        : await call(db, "transport_api_parent_login", { p_school_id: school, p_phone: phone, p_password: password, p_session_hash: hash, p_agent: agent }));
      return json({ token });
    }

    // ---- with a token ----
    const token = req.headers.get("x-transport-token") ?? "";
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Refused(401, "Please sign in again.");
    const hash = await sha256Hex(token);
    await limit(db, `use:${hash.slice(0, 32)}`, 90, 60);

    switch (action) {
      case "device_state": { const r = await call(db, "transport_api_device_state", { p_token_hash: hash }); return json({ ...r, school: withLogo(db, r.school) }); }
      case "device_sync": {
        const r = await call(db, "transport_api_device_sync", { p_token_hash: hash, p_points: Array.isArray(body.points) ? body.points : [], p_status: body.status && typeof body.status === "object" ? body.status : {} });
        if (r.accepted) later(sendPush(db));
        return json(r);
      }
      case "device_trip":
        await call(db, "transport_api_device_trip", { p_token_hash: hash, p_action: text(body.do, 10), p_direction: text(body.direction, 10) || null });
        later(sendPush(db));
        return json({ ok: true });

      case "parent_home": {
        const r = await call(db, "transport_api_parent_home", { p_session_hash: hash });
        const paths = r.children.map((c: Any) => c.photo_path).filter(Boolean);
        const { data: links } = paths.length ? await db.storage.from("school-person-photos").createSignedUrls(paths, 3600) : { data: [] };
        return json({ ...r, school: withLogo(db, r.school), children: r.children.map(({ photo_path, ...c }: Any) => ({ ...c, photo: links?.find((l: Any) => l.path === photo_path)?.signedUrl ?? null })) });
      }
      case "parent_live": return json(await call(db, "transport_api_parent_live", { p_session_hash: hash, p_student: text(body.student, 80), p_path: body.path === true }));
      case "parent_history": return json(await call(db, "transport_api_parent_history", { p_session_hash: hash, p_student: text(body.student, 80) }));
      case "parent_inbox": return json({ items: await call(db, "transport_api_parent_inbox", { p_session_hash: hash, p_read: body.read === true }) });
      case "parent_push":
        await call(db, "transport_api_parent_push", { p_session_hash: hash, p_subscription: body.subscription === null ? null : pushAddress(body.subscription) });
        return json({ ok: true });
      case "push_key": return json({ key: (await vapidKeys(db)).publicKey });
      case "parent_password":
        checked(await call(db, "transport_api_parent_password", { p_session_hash: hash, p_old: String(body.old ?? "").slice(0, 200), p_new: String(body.new ?? "").slice(0, 200) }));
        return json({ ok: true });
      case "parent_logout": await call(db, "transport_api_parent_logout", { p_session_hash: hash }); return json({ ok: true });
    }
    throw new Refused(400, "Unknown action.");
  } catch (e) {
    if (e instanceof Refused) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
