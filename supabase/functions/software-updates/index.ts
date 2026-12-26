// The deployment service behind Software Updates in the RADX Control Center. Deploy with verify_jwt = false: both doors check
// their caller themselves.
//   POST /run              the database, with the internal secret: work on the updates that are waiting
//   *    /builds/<app>/…   GitHub, with its signed identity: hand over a finished build (see _shared/software/builds.ts)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.10.0";
import { AUDIENCE, builds, ISSUER } from "../_shared/software/builds.ts";
import { sha256, worker } from "../_shared/software/worker.ts";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "", FUNCTIONS = Deno.env.get("RADX_PUBLIC_FUNCTIONS_URL") ?? `${URL_}/functions/v1`;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false, autoRefreshToken: false } });
const bucket = db.storage.from("radx-app-builds"), keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

const rpc = async (fn: string, args: Record<string, unknown> = {}) => await db.rpc(fn, args);
const build = async (path: string) => { const { data } = await bucket.download(path); return data ? new Uint8Array(await data.arrayBuffer()) : null; };
const take = builds({
  rpc, build,
  claims: async (token) => (await jwtVerify(token, keys, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["RS256"] })).payload,
  save: async (path, body, type) => {
    const { error } = await bucket.upload(path, body, { contentType: type, cacheControl: "31536000", upsert: false });
    if (!error) return "saved";
    if (/exists|duplicate/i.test(error.message)) return "exists";     // sent twice; the finish step compares what is stored
    throw new Error(error.message);
  },
});
const run = worker({
  rpc, build, fetch, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  installer: async (path) => (await db.storage.from("radx-releases").createSignedUrl(path, 120)).data?.signedUrl ?? null,
  site: Deno.env.get("RADX_APP_URL") ?? "https://radx-os.vercel.app", releases: `${FUNCTIONS}/radx-site`,
});
let secret = "";
const hashed = (s: string) => sha256(new TextEncoder().encode(s));   // compared as hashes, so the time taken says nothing

Deno.serve(async (req) => {
  const [route, ...parts] = new URL(req.url).pathname.replace(/^.*?\/software-updates(?=\/|$)/, "").split("/").filter(Boolean);
  if (route === "builds") return await take(req, parts);
  if (route === "run" && req.method === "POST") {
    secret ||= (await db.rpc("platform_internal_secrets")).data?.cron ?? "";
    if (!secret || hashed(req.headers.get("x-radx-cron-secret") ?? "") !== hashed(secret)) return new Response("Forbidden", { status: 403 });
    // the caller does not wait; if this server is stopped, the next minute continues from the last step
    (globalThis as unknown as { EdgeRuntime: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime.waitUntil(run().catch((e) => console.error("software updates", e instanceof Error ? e.message : e)));
    return new Response("Started", { status: 202 });
  }
  return new Response(req.method === "OPTIONS" ? "ok" : "Not found", { status: req.method === "OPTIONS" ? 200 : 404 });
});
