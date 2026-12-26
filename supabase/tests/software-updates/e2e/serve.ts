// Local stand-in for Supabase, GitHub and Vercel, to click through Software Updates against a real database.
// Real: every database function, the deployment service (_shared/software), the release service (site.ts), the page function
// (api/app.ts), both phone apps and the Control Center. Made up: sign-in, storage in memory, and the web servers.
//   run.sh in this folder starts everything.   http://127.0.0.1:4900 Control Center, http://127.0.0.1:4800 live website
import postgres from "npm:postgres@3";
import { handler } from "../../../functions/_shared/releases/site.ts";
import { builds } from "../../../functions/_shared/software/builds.ts";
import { sha256, worker } from "../../../functions/_shared/software/worker.ts";
import { GET } from "../../../../api/app.ts";

const root = new URL("../../../../", import.meta.url), API = "http://127.0.0.1:54400", SITE = "http://127.0.0.1:4800";
const sql = postgres({ host: Deno.env.get("PGHOST") ?? "/var/run/postgresql", username: Deno.env.get("PGUSER") ?? "root", database: Deno.args[0], onnotice: () => {} });
const ADMIN = { owner: "00000000-0000-0000-0000-0000000000f1", padmin: "00000000-0000-0000-0000-0000000000f2" };
// deno-lint-ignore no-explicit-any
type Any = any;
async function rpc(fn: string, args: Record<string, unknown> = {}, as?: string): Promise<{ data: Any; error: { message: string } | null }> {
  const keys = Object.keys(args), list = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const rows = await sql.begin(async (t) => {
      if (as && as !== "anon") await t`select set_config('request.jwt.claims', ${JSON.stringify({ sub: as, aal: "aal2", role: "authenticated" })}, true), set_config('request.headers', json_build_object('x-radx-gateway', (select decrypted_secret from vault.decrypted_secrets where name = 'radx_platform_gateway_secret'))::text, true)`;
      await t.unsafe(`set local role ${as === "anon" ? "anon" : as ? "authenticated" : "service_role"}`);
      return await t.unsafe(`select public.${fn}(${list}) as r`, keys.map((k) => args[k]) as never[]);
    });
    return { data: rows[0].r, error: null };
  } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
}
const files = new Map<string, Uint8Array>(), TYPES: Record<string, string> = { js: "text/javascript", css: "text/css", html: "text/html", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2", webmanifest: "application/manifest+json" };
const typeOf = (p: string) => TYPES[p.split(".").pop()!] ?? "application/octet-stream";
const reply = (b: Uint8Array | undefined, path: string, extra = {}) => b ? new Response(b as BodyInit, { headers: { "content-type": typeOf(path), "access-control-allow-origin": "*", ...extra } }) : new Response("not found", { status: 404 });
let broken = "";      // name of a file the live website serves damaged

const site = handler({ rpc, baseUrl: `${API}/functions/v1/radx-site`, salt: () => Promise.resolve("test"), signedUrl: (path) => Promise.resolve(files.has(`radx-releases/${path}`) ? `${API}/files/radx-releases/${path}` : null) });
const build = (path: string) => Promise.resolve(files.get(`radx-app-builds/${path}`) ?? null);
// the test names the run it wants to be; the real service takes this from what GitHub signed
const receive = builds({ rpc, build, claims: (t) => Promise.resolve({ repository: "roshanjanu26143-code/Radx", repository_id: "1466565419", ref: "refs/heads/main", workflow_ref: "roshanjanu26143-code/Radx/.github/workflows/portal-builds.yml@refs/heads/main", event_name: "push", ...JSON.parse(atob(t)) }),
  save: (path, b) => { files.set(`radx-app-builds/${path}`, b); return Promise.resolve("saved"); } });
const run = worker({ rpc, build, fetch, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 1000))), site: SITE, releases: `${API}/functions/v1/radx-site`, installer: (path) => Promise.resolve(files.has(`radx-releases/${path}`) ? `${API}/files/radx-releases/${path}` : null) });
setInterval(() => void run().catch((e) => console.error(e)), 1000);

Deno.serve({ port: 54400, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url), cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (u.pathname === "/rest/v1/rpc/software_page") { const { data, error } = await rpc("software_page", { p_code: u.searchParams.get("p_code"), p_version: u.searchParams.get("p_version") }, "anon"); return Response.json(error ?? data, { status: error ? 400 : 200 }); }
  if (u.pathname === "/rest/v1/rpc/software_live") { const { data } = await rpc("software_live", { p_code: u.searchParams.get("p_code") }, "anon"); return Response.json(data); }
  if (u.pathname.startsWith("/functions/v1/radx-site")) return site(req);
  if (u.pathname.startsWith("/functions/v1/software-updates/builds/")) return receive(req, u.pathname.split("/").slice(5));
  if (u.pathname === "/test/file") { files.set(u.searchParams.get("path")!, new Uint8Array(await req.arrayBuffer())); return new Response("ok"); }
  if (u.pathname === "/test/break") { broken = u.searchParams.get("file") ?? ""; return new Response("ok"); }
  if (u.pathname.startsWith("/files/")) return reply(files.get(u.pathname.slice(7)), u.pathname);
  if (u.pathname === "/functions/v1/transport-api") {
    const b = await req.json(), p_token_hash = sha256(new TextEncoder().encode(req.headers.get("x-transport-token") ?? "")), app = b.action.startsWith("device_") ? "bus_portal" : "parent_portal";
    const send = (r: { data: Any; error: { message: string } | null }, more = {}) => r.error ? Response.json({ error: r.error.message }, { status: 400, headers: cors }) : Response.json({ ...(r.data ?? { ok: true }), ...more }, { headers: cors });
    if (b.action.endsWith("_update")) return send(await rpc("software_phone_event", { p_app: app, p_token_hash, p_event: b.event, p_from: b.app_version, p_to: b.version, p_error: b.error ?? null }));
    if (b.action === "device_sync") return send(await rpc("transport_api_device_sync", { p_token_hash, p_points: b.points, p_status: b.status }));
    if (b.action === "device_trip") return send(await rpc("transport_api_device_trip", { p_token_hash, p_action: b.do, p_direction: b.direction ?? null }));
    if (b.action === "portal_gate") return send(await rpc("transport_api_parent_gate", { p_session_hash: p_token_hash }));
    const state = { portal_home: "transport_api_portal_home", device_state: "transport_api_device_state" }[b.action as string];
    if (!state) return Response.json({ error: "Not part of this test." }, { status: 400, headers: cors });
    return send(await rpc(state, app === "bus_portal" ? { p_token_hash } : { p_session_hash: p_token_hash }), { update: (await rpc("software_check", { p_app: app, p_token_hash, p_version: b.app_version, p_platform: "Android" })).data });
  }
  return new Response("not found", { status: 404 });
});

// the live website: vercel.json, api/app.ts and the files of the normal build
Deno.serve({ port: 4800, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url), app = /^\/(parent|parent-transport)(\/|$)/.test(u.pathname) ? "parent_portal" : u.pathname === "/bus-device" ? "bus_portal" : "";
  if (app) return GET(new Request(`${SITE}/api/app?app=${app}`, { headers: req.headers }));
  if (u.pathname.startsWith("/assets/apps/")) { const f = files.get(`radx-app-builds/${u.pathname.slice(13)}`); return reply(broken && u.pathname.endsWith(broken) ? new TextEncoder().encode("damaged") : f, u.pathname); }
  return reply(await Deno.readFile(new URL(`dist${u.pathname}`, root)).catch(() => undefined), u.pathname, { "cache-control": "no-store" });
});

const source = await Deno.readTextFile(new URL("supabase/functions/platform-admin/index.ts", root)), dist = new URL("apps/control-center/dist/", root);
const RPC = Object.fromEntries([...source.matchAll(/^ {2}"([a-z._]+)": \{ fn: "(cc_\w+)", params: \[(.*?)\] \}/gm)].map((m) => [m[1], { fn: m[2], params: [...m[3].matchAll(/"(\w+)"/g)].map((x) => x[1]) }]));
const nested = Object.fromEntries(["software.action", "software.version"].map((a) => [a, JSON.parse(new RegExp(`"${a.replace(".", "\\.")}": (\\[".*?\\])`).exec(source)![1]) as string[]]));
Deno.serve({ port: 4900, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname !== "/api/rpc") { const f = /\.(js|css|svg|woff2|png)$/.test(u.pathname) ? u.pathname.slice(1) : "index.html"; return reply(await Deno.readFile(new URL(f, dist)).catch(() => undefined), f); }
  const { action, params: p } = await req.json(), who = (req.headers.get("cookie") ?? "").includes("role=padmin") ? ADMIN.padmin : ADMIN.owner;
  if (action === "session.info") return Response.json({ data: { ok: true, mfa_enrolled: true, aal: "aal2", must_change_password: false, session_idle_minutes: 60, session_max_hours: 12 } });
  const r = RPC[action], strange = nested[action] && Object.keys(p.p_params).find((k) => !nested[action].includes(k));
  if (!r || strange) return Response.json({ error: "error", message: strange ? `Unknown field ${strange}` : `unknown_action ${action}` }, { status: 400 });
  const { data, error } = await rpc(r.fn, Object.fromEntries(r.params.filter((k: string) => p[k] !== undefined).map((k: string) => [k, p[k]])), who);
  return error ? Response.json({ error: "error", message: error.message }, { status: /forbidden/.test(error.message) ? 403 : 400 }) : Response.json({ data });
});
console.log("ready");
