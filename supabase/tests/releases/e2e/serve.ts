// Local stand-in for Supabase and Vercel, to click through the website and RADX Control Center against a real database.
// The database functions, the release service (site.ts) and the installer checks (verify.ts) are the real ones.
// Sign-in is skipped: every request is made as a Super Admin, or as a Platform Administrator with the cookie role=padmin.
//   createdb radx_e2e; ../setup.sh radx_e2e; (cd apps/control-center && npm run build)
//   deno run -A --no-config serve.ts radx_e2e     then http://127.0.0.1:4900 (Control Center) and
//   RADX_SITE_API=http://127.0.0.1:54400/functions/v1/radx-site npm run build && npm start   in apps/website
import postgres from "npm:postgres@3";
import { handler } from "../../../functions/_shared/releases/site.ts";
import { imageType, readInstaller, sha256, verifyUpdateSignature } from "../../../functions/_shared/releases/verify.ts";

const root = new URL("../../../../", import.meta.url), dist = new URL("apps/control-center/dist/", root), API = "http://127.0.0.1:54400";
const sql = postgres({ host: Deno.env.get("PGHOST") ?? "/tmp", username: Deno.env.get("PGUSER") ?? "postgres", database: Deno.args[0], onnotice: () => {} });
const ADMIN = { owner: "00000000-0000-0000-0000-0000000000f1", padmin: "00000000-0000-0000-0000-0000000000f2" };
await sql`insert into auth.users(id, email) values (${ADMIN.owner},'super.admin@radx.test'),(${ADMIN.padmin},'platform.admin@radx.test') on conflict do nothing`;
await sql`insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values (${ADMIN.owner},'super.admin@radx.test','Super Admin','super_owner',false),(${ADMIN.padmin},'platform.admin@radx.test','Platform Admin','platform_admin',false) on conflict do nothing`;
// A made-up second product, to see that RADX can have more than one. It is only in this test database.
await sql`insert into public.release_products(slug, name, tagline, summary, features, is_public, sort_order) values ('sample-two','RADX Sample Two','','A made-up product that only exists in this test.',${sql.json([{ key: "one", title: "First area", description: "Text of the first area.", status: "coming_soon", points: [], image: null }])},true,2) on conflict do nothing`;

// deno-lint-ignore no-explicit-any
async function rpc(fn: string, args: Record<string, unknown> = {}, as?: string): Promise<{ data: any; error: { message: string } | null }> {
  const keys = Object.keys(args), list = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  try {
    const rows = await sql.begin(async (t) => {
      if (as) await t`select set_config('request.jwt.claims', ${JSON.stringify({ sub: as, aal: "aal2", role: "authenticated" })}, true), set_config('request.headers', json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text, true)`;
      await t.unsafe(`set local role ${as ? "authenticated" : "service_role"}`);
      return await t.unsafe(`select public.${fn}(${list}) as r`, keys.map((k) => args[k]) as never[]);
    });
    return { data: rows[0].r, error: null };
  } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
}
const files = new Map<string, { bytes: Uint8Array; type: string }>();
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const site = handler({ rpc, baseUrl: `${API}/functions/v1/radx-site`, salt: () => Promise.resolve("test"), signedUrl: (path, name) => Promise.resolve(files.has(`radx-releases/${path}`) ? `${API}/storage/v1/object/sign/radx-releases/${path}?download=${encodeURIComponent(name)}` : null) });

Deno.serve({ port: 54400, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url), storage = "/storage/v1/object/";
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (u.pathname.startsWith("/functions/v1/radx-site")) return site(req);
  if (u.pathname.startsWith(`${storage}upload/sign/`) && req.method === "PUT") { files.set(u.pathname.slice(`${storage}upload/sign/`.length), { bytes: new Uint8Array(await req.arrayBuffer()), type: req.headers.get("content-type") ?? "" }); return new Response("{}", { headers: cors }); }
  const key = u.pathname.startsWith(`${storage}public/radx-website/`) ? u.pathname.slice(`${storage}public/`.length) : u.pathname.startsWith(`${storage}sign/`) ? u.pathname.slice(`${storage}sign/`.length) : "", f = files.get(key);
  return f ? new Response(f.bytes as BodyInit, { headers: { "content-type": f.type, ...(u.searchParams.get("download") ? { "content-disposition": `attachment; filename="${u.searchParams.get("download")}"` } : {}) } }) : new Response("not found", { status: 404 });
});

const source = await Deno.readTextFile(new URL("supabase/functions/platform-admin/index.ts", root));
const RPC = Object.fromEntries([...source.matchAll(/^ {2}"([a-z._]+)": \{ fn: "(cc_\w+)", params: \[(.*?)\] \}/gm)].map((m) => [m[1], { fn: m[2], params: [...m[3].matchAll(/"(\w+)"/g)].map((x) => x[1]) }]));
const csp = JSON.parse(await Deno.readTextFile(new URL("apps/control-center/vercel.json", root))).headers[0].headers[0].value.replaceAll("https://rofbsjdsxqwbccnoyvyp.supabase.co", API).replaceAll("https://*.supabase.co", API).replace("; upgrade-insecure-requests", "");
Deno.serve({ port: 4900, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname !== "/api/rpc") {
    const type = ({ js: "text/javascript", css: "text/css", svg: "image/svg+xml" } as Record<string, string>)[u.pathname.split(".").pop()!];
    return new Response(await Deno.readFile(new URL(type ? u.pathname.slice(1) : "index.html", dist)), { headers: { "content-type": type ?? "text/html", "content-security-policy": csp } });
  }
  const { action, params: p } = await req.json(), who = (req.headers.get("cookie") ?? "").includes("role=padmin") ? ADMIN.padmin : ADMIN.owner;
  const fail = (message: string, status = 400) => Response.json({ error: "error", message }, { status }), done = (data: unknown) => Response.json({ data });
  if (action === "session.info") return done({ ok: true, mfa_enrolled: true, aal: "aal2", must_change_password: false, session_idle_minutes: 60, session_max_hours: 12 });
  const call = async (fn: string, args: Record<string, unknown> = {}) => { const { data, error } = await rpc(fn, args, who); if (error) throw new Error(error.message); return data; };
  try {
    if (action === "releases.upload_url") { const t = await call("cc_release_upload_target", { p_release_id: p.release_id }), path = `${t.prefix}${crypto.randomUUID()}.exe`; return done({ path, url: `${API}/storage/v1/object/upload/sign/radx-releases/${path}?token=x` }); }
    if (action === "releases.verify") {
      const file = files.get(`radx-releases/${p.path}`)?.bytes; if (!file) return fail("The installer has not arrived in storage.");
      const info = await readInstaller(file); if (!info) return fail("This is not a Windows .exe installer.");
      const key = (await rpc("cc_website", {}, ADMIN.owner)).data.settings.update_public_key;
      const { error } = await rpc("release_internal_set_file", { p_release_id: p.release_id, p_admin: who, p_ip: "127.0.0.1", p_ua: "e2e", p_file: { path: p.path, size: file.length, sha256: await sha256(file), version: info.version, signature_status: info.signature_status, signature_subject: info.signature_subject, update_signature: p.update_signature || null, update_signature_ok: !!p.update_signature && !!key && await verifyUpdateSignature(file, p.update_signature, key) } });
      return error ? fail(error.message) : done({ ok: true });
    }
    if (action === "website.media_url") { const path = `media/${crypto.randomUUID()}.${{ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[p.mime_type as string]}`; return done({ path, url: `${API}/storage/v1/object/upload/sign/radx-website/${path}?token=x` }); }
    if (action === "website.media_save") { const f = files.get(`radx-website/${p.path}`); const type = f && imageType(f.bytes); if (!type) return fail("This file is not an image."); const { error } = await rpc("website_internal_media", { p_admin: who, p_path: p.path, p_label: p.label, p_size: f.bytes.length, p_mime: type, p_ip: "127.0.0.1", p_ua: "e2e" }); return error ? fail(error.message) : done({ path: p.path, url: `${API}/storage/v1/object/public/radx-website/${p.path}` }); }
    if (action === "audit.export") return done({ ok: true });
    const r = RPC[action]; if (!r) return fail(`unknown_action ${action}`);
    const data = await call(r.fn, Object.fromEntries(r.params.map((k: string) => [k, p[k] ?? null])));
    return done(action === "website.get" ? { ...data, media_base: `${API}/storage/v1/object/public/radx-website/` } : data);
  } catch (e) { return fail((e as Error).message, /forbidden/.test((e as Error).message) ? 403 : 400); }
});
