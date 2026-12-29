import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "npm:@simplewebauthn/server@14.2.1";
import { randomToken, serviceClient, sha256Hex } from "../_shared/sms/http.ts";
import { vapidKeys } from "../_shared/safety/push.ts";
import { IMPORTANT, say, SPOKEN, spoken, type Language } from "../_shared/parent/messages.ts";
import { ahead, roads } from "../_shared/transport/road.ts";

// The only door for bus devices (/bus-device) and parents (/parent/). Neither has a portal login or a database role:
// each holds a random 256-bit token, of which only the hash is stored. verify_jwt is off because every action checks its own
// token or code here. All rules live in the transport_api_* database functions, which only this service may call.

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
    const lang = (job.language ?? "en") as Language, d = job.data ?? {}, notice = job.kind === "announcement";
    const words = notice ? { title: d.priority === "important" ? `${IMPORTANT[lang]}: ${job.title}` : job.title, body: job.body } : say(lang, job.kind, d) ?? { title: job.title, body: job.body };
    // the school's own wording, and for whom: a parent may have children on two buses
    const own = job.text ? spoken(lang, job.kind, d, Date.now(), { [job.kind]: job.text }) : null, bus = !!job.trip;
    if (own) words.body = own;
    if (bus && d.names && !words.body.includes(d.names)) words.body = `${d.names}: ${words.body}`;
    // the steps before one stop replace each other in the list of the phone
    const step = (SPOKEN as readonly string[]).includes(job.kind) && job.kind !== "delayed" ? "stop" : job.kind;
    const soon = ["near", "very_near", "one_minute", "held_up"].includes(job.kind);   // an old "5 minutes" must not arrive late
    const payload = JSON.stringify({ ...words, tag: notice ? `notice-${d.announcement}` : job.kind === "results" ? `results-${d.exam_id}` : `bus-${job.trip}-${step}`, url: notice ? `/parent/#notice/${d.announcement}` : job.kind === "results" ? "/parent/#report" : "/parent/#bus" });
    await Promise.all((job.to ?? []).map(async (to: Any) => {
      try { await webpush.sendNotification(to.push, payload, { TTL: soon ? 180 : 900, urgency: "high", timeout: 10_000 }); ok = true; }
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

/** The web address the phone's own lock is bound to. Only addresses of this app are accepted; more can be named in PARENT_PORTAL_ORIGINS. */
const ORIGINS = (Deno.env.get("PARENT_PORTAL_ORIGINS") ?? "https://radx-parents.vercel.app,https://radx-os.vercel.app").split(",").map((o) => o.trim()).filter(Boolean);
function site(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  if (!ORIGINS.includes(origin)) throw new Refused(400, "Fingerprint or face unlock does not work at this web address.");
  return { origin, id: new URL(origin).hostname };
}
const b64 = { to: (b: Uint8Array) => btoa(String.fromCharCode(...b)), from: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) };
const noMatch = () => { throw new Refused(400, "The phone did not confirm it. Please try again or use your PIN."); };

/** What the phone is, in words for the Control Center. */
const platform = (agent: string, app: string) => /Android/.test(agent) ? (app === "bus_portal" && /; wv\)/.test(agent) ? "Android app" : "Android") : /iPhone|iPad|iPod/.test(agent) ? "iPhone or iPad" : "Computer";
/** Notes which version this phone runs and answers with the update it is offered, or null. Never a reason to refuse an answer. */
async function version(db: Db, app: string, hash: string, body: Any, agent: string) {
  if (typeof body.app_version !== "string") return {};
  const who = { p_app: app, p_token_hash: hash, p_version: text(body.app_version, 40) };
  // pages opened before phones could choose only reload when the live version changes
  const { data, error } = body.app_updates === 1 ? await db.rpc("software_check", { ...who, p_platform: platform(agent, app) }) : await db.rpc("software_seen", who);
  if (error) { console.error("software", error.code, error.message); return {}; }
  return body.app_updates === 1 ? { update: data ?? null } : typeof data === "string" ? { live_version: data } : {};
}
/** Later, started or failed, as the phone tells it. The answer to "started" names the files to load, with their checksums. */
async function updateStep(db: Db, app: string, hash: string, body: Any) {
  const r = await call(db, "software_phone_event", { p_app: app, p_token_hash: hash, p_event: text(body.event, 10), p_from: text(body.app_version, 40), p_to: text(body.version, 40), p_error: text(body.error, 60) || null });
  return r ?? { ok: false };
}

/** Photos of the children. A path outside the school's own folder is never signed. */
async function withPhotos(db: Db, school: string, list: Any[]) {
  const paths = list.map((c) => c.photo_path).filter((p) => typeof p === "string" && p.startsWith(school + "/"));
  const { data } = paths.length ? await db.storage.from("school-person-photos").createSignedUrls(paths, 3600) : { data: [] };
  return list.map(({ photo_path, ...c }) => ({ ...c, photo: data?.find((l: Any) => l.path === photo_path)?.signedUrl ?? null }));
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
    if (["parent_check", "parent_activate", "parent_login", "parent_ask"].includes(action)) {
      const school = text(body.school_id, 40), phone = text(body.phone, 30);
      await limit(db, `sign:${ip}`, 100, 600);
      await limit(db, `phone:${await sha256Hex(school + phone.replace(/\D/g, "").slice(-10))}`, 20, 3600);
      if (action === "parent_login") throw new Refused(400, "Passwords are not used any more. Ask the school office for a new code.");
      if (action === "parent_ask") { await call(db, "transport_api_parent_ask", { p_school_id: school, p_phone: phone }); return json({ ok: true }); }
      const who = { p_school_id: school, p_phone: phone, p_code: text(body.code, 30) };
      if (action === "parent_check") { checked(await call(db, "transport_api_parent_activate", who)); return json({ ok: true }); }
      const token = randomToken(32);
      checked(await call(db, "transport_api_parent_activate", { ...who, p_session_hash: await sha256Hex(token), p_agent: agent, p_device: text(body.device, 60), p_language: text(body.language, 5) }));
      return json({ token });
    }

    // ---- with a token ----
    const token = req.headers.get("x-transport-token") ?? "";
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Refused(401, "This phone is not activated any more. Ask the school office for a new code.");
    const hash = await sha256Hex(token);
    await limit(db, `use:${hash.slice(0, 32)}`, 90, 60);

    switch (action) {
      case "device_state": { const r = await call(db, "transport_api_device_state", { p_token_hash: hash }); return json({ ...r, school: withLogo(db, r.school), ...await version(db, "bus_portal", hash, body, agent) }); }
      case "device_update": return json(await updateStep(db, "bus_portal", hash, body));
      case "portal_update": return json(await updateStep(db, "parent_portal", hash, body));
      case "device_sync": {
        const r = await call(db, "transport_api_device_sync", { p_token_hash: hash, p_points: Array.isArray(body.points) ? body.points : [], p_status: body.status && typeof body.status === "object" ? body.status : {} });
        if (r.accepted) later(sendPush(db));
        return json(r);
      }
      case "device_trip":
        await call(db, "transport_api_device_trip", { p_token_hash: hash, p_action: text(body.do, 10), p_direction: text(body.direction, 10) || null });
        later(sendPush(db));
        return json({ ok: true });

      // The road for the driver. The stops come from the database, only the own place comes from the phone. Without a key the app shows no road.
      case "device_road": {
        const key = Deno.env.get("GEOAPIFY_KEY");
        const state = await call(db, "transport_api_device_state", { p_token_hash: hash });
        if (!key) return json({ on: false, roads: [] });
        const at = body.at, here = Number.isFinite(at?.lat) && Number.isFinite(at?.lng) && Math.abs(at.lat) <= 85 && Math.abs(at.lng) <= 180 ? [{ lat: at.lat, lng: at.lng }] : [];
        const places = [...here, ...ahead(state, text(body.direction, 10))].slice(0, 40);
        if (places.length < 2) return json({ on: true, roads: [] });
        // one bus cannot use up what the service gives to all of them
        await limit(db, `road:${hash.slice(0, 32)}`, 30, 3600);
        await limit(db, "road:all", 400, 86_400);
        try { return json({ on: true, roads: await roads(key, places, body.all === true, Deno.env.get("GEOAPIFY_URL") || undefined) }); }
        catch (e) { console.error("device_road", e instanceof Error ? e.message : "failed"); throw new Refused(503, "The road could not be worked out just now."); }
      }

      case "parent_home": {
        const r = await call(db, "transport_api_parent_home", { p_session_hash: hash });
        return json({ ...r, school: withLogo(db, r.school), children: await withPhotos(db, r.school.id, r.children) });
      }
      case "parent_live": return json(await call(db, "transport_api_parent_live", { p_session_hash: hash, p_student: text(body.student, 80), p_path: body.path === true }));
      case "parent_history": return json(await call(db, "transport_api_parent_history", { p_session_hash: hash, p_student: text(body.student, 80) }));
      case "parent_inbox": return json({ items: await call(db, "transport_api_parent_inbox", { p_session_hash: hash, p_read: body.read === true }) });
      case "parent_push":
        await call(db, "transport_api_parent_push", { p_session_hash: hash, p_subscription: body.subscription === null ? null : pushAddress(body.subscription) });
        return json({ ok: true });
      case "push_key": return json({ key: (await vapidKeys(db)).publicKey });
      case "parent_logout": await call(db, "transport_api_parent_logout", { p_session_hash: hash }); return json({ ok: true });

      // ---- the parent portal ----
      case "portal_gate": { const r = await call(db, "transport_api_parent_gate", { p_session_hash: hash }); return json({ ...r, school: withLogo(db, r.school) }); }
      case "portal_home": { const r = await call(db, "transport_api_portal_home", { p_session_hash: hash }); return json({ ...r, school: withLogo(db, r.school), children: await withPhotos(db, r.school.id, r.children), ...await version(db, "parent_portal", hash, body, agent) }); }
      case "portal_bus": return json(await call(db, "transport_api_portal_bus", { p_session_hash: hash, p_student: text(body.student, 80), p_path: body.path === true }));
      case "portal_student": { const r = await call(db, "transport_api_portal_student", { p_session_hash: hash, p_student: text(body.student, 80) }); const { photo_path: _, ...student } = r.student; return json({ ...r, student }); }
      case "portal_groups": return json({ ...await call(db, "transport_api_portal_groups", { p_session_hash: hash, p_student: text(body.student, 80) }), now: new Date().toISOString() });
      case "portal_group_select": {
        const group = text(body.group, 40);
        if (!/^[0-9a-f-]{36}$/.test(group)) throw new Refused(404, "This group cannot be chosen");
        return json(await call(db, "transport_api_portal_group_select", { p_session_hash: hash, p_student: text(body.student, 80), p_group: group, p_note: text(body.note, 300) || null }));
      }
      case "portal_feed": return json(await call(db, "transport_api_portal_feed", { p_session_hash: hash }));
      case "portal_said": return json(await call(db, "transport_api_portal_said", { p_session_hash: hash, p_student: text(body.student, 80) || null }));
      case "portal_notice": {
        const id = text(body.id, 40);
        if (!/^[0-9a-f-]{36}$/.test(id)) throw new Refused(404, "This announcement is not available.");
        const { school, attachments, ...r } = await call(db, "transport_api_portal_notice", { p_session_hash: hash, p_id: id });
        const files = await Promise.all((Array.isArray(attachments) ? attachments : []).filter((f: Any) => typeof f?.path === "string" && f.path.startsWith(school + "/")).map(async (f: Any) => {
          const { data } = await db.storage.from("school-announcements").createSignedUrl(f.path, 3600);
          return { name: text(f.name, 200) || "Document", url: data?.signedUrl ?? null };
        }));
        return json({ ...r, files });
      }
      case "portal_prefs": await call(db, "transport_api_parent_prefs", { p_session_hash: hash, p: { notify: body.notify, language: text(body.language, 5) } }); return json({ ok: true });

      // ---- the lock of this phone ----
      case "portal_pin": checked(await call(db, "transport_api_parent_pin", { p_session_hash: hash, p_pin: text(body.pin, 10), p_old: text(body.old, 10) || null })); return json({ ok: true });
      case "portal_lock_off": checked(await call(db, "transport_api_parent_lock_off", { p_session_hash: hash, p_pin: text(body.pin, 10) })); return json({ ok: true });
      case "portal_lock_minutes": await call(db, "transport_api_parent_lock_minutes", { p_session_hash: hash, p_minutes: Math.trunc(Number(body.minutes)) || 0 }); return json({ ok: true });
      case "portal_lock": await call(db, "transport_api_parent_lock", { p_session_hash: hash, p_sign_out: body.sign_out === true }); return json({ ok: true });
      case "portal_unlock": checked(await call(db, "transport_api_parent_unlock", { p_session_hash: hash, p_pin: text(body.pin, 10) })); return json({ ok: true });
      // Fingerprint and face: the phone checks the person and signs a question. Only its public key is ever stored here.
      case "passkey_add_options": {
        const at = site(req), r0 = await generateRegistrationOptions({ rpName: "RADX Acadamix", rpID: at.id, userName: "Parent portal", attestationType: "none", authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" } });
        const r = await call(db, "transport_api_parent_challenge", { p_session_hash: hash, p_kind: "add", p_challenge: r0.challenge });
        return json({ ...r0, user: { ...r0.user, name: `Parent portal ••••${r.phone_end}`, displayName: "Parent portal" } });
      }
      case "passkey_add": {
        const at = site(req), q = await call(db, "transport_api_parent_challenge_take", { p_session_hash: hash, p_kind: "add" });
        const v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: q.challenge, expectedOrigin: at.origin, expectedRPID: at.id, requireUserVerification: true }).catch(noMatch);
        if (!v?.verified || !v.registrationInfo) return noMatch();
        const c = v.registrationInfo.credential;
        await call(db, "transport_api_parent_passkey", { p_session_hash: hash, p_passkey: { id: c.id, key: b64.to(c.publicKey), counter: c.counter, transports: c.transports ?? [], host: at.id } });
        return json({ ok: true });
      }
      case "passkey_off": await call(db, "transport_api_parent_passkey", { p_session_hash: hash, p_passkey: null }); return json({ ok: true });
      case "passkey_unlock_options": {
        const at = site(req), gate = await generateAuthenticationOptions({ rpID: at.id, userVerification: "required" });
        const { passkey: k } = await call(db, "transport_api_parent_challenge", { p_session_hash: hash, p_kind: "unlock", p_challenge: gate.challenge });
        return json({ ...gate, allowCredentials: [{ id: k.id, type: "public-key", transports: k.transports }] });
      }
      case "passkey_unlock": {
        const at = site(req), { challenge, passkey: k } = await call(db, "transport_api_parent_challenge_take", { p_session_hash: hash, p_kind: "unlock" });
        if (!k || body.response?.id !== k.id) return noMatch();
        const v = await verifyAuthenticationResponse({ response: body.response, expectedChallenge: challenge, expectedOrigin: at.origin, expectedRPID: at.id, requireUserVerification: true, credential: { id: k.id, publicKey: b64.from(k.key), counter: k.counter, transports: k.transports } }).catch(noMatch);
        if (!v?.verified) return noMatch();
        await call(db, "transport_api_parent_passkey", { p_session_hash: hash, p_passkey: { ...k, counter: v.authenticationInfo.newCounter }, p_unlock: true });
        return json({ ok: true });
      }
    }
    throw new Refused(400, "Unknown action.");
  } catch (e) {
    if (e instanceof Refused) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
