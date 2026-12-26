import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { callerClient, corsHeaders, json, serviceClient } from "../_shared/sms/http.ts";

// Moves the encrypted backup parts of the Academic Year module. It never sees the password or a readable record.
// Every request is first checked in the database with the caller's own sign-in (academic_year_backup_open), which also writes the
// download log. Links live for minutes. When the ARCHIVE_S3_* secrets are set, each verified backup is also copied to a store
// outside Supabase, for example Cloudflare R2, and read back there.
const BUCKET = "academic-archives", LINK_SECONDS = 900;
// deno-lint-ignore no-explicit-any
type Any = any;
const env = (k: string) => Deno.env.get(k)?.trim() || "";
const hex = async (b: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
const part = (folder: string, n: number) => `${folder}/part-${String(n).padStart(4, "0")}.bin`;

function outside() {
  const endpoint = env("ARCHIVE_S3_ENDPOINT").replace(/\/+$/, ""), bucket = env("ARCHIVE_S3_BUCKET"), accessKeyId = env("ARCHIVE_S3_ACCESS_KEY_ID"), secretAccessKey = env("ARCHIVE_S3_SECRET_ACCESS_KEY");
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: env("ARCHIVE_S3_REGION") || "auto", retries: 2 });
  return { name: env("ARCHIVE_S3_NAME") || "Cloudflare R2", url: (key: string) => `${endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`, aws };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const auth = req.headers.get("authorization") ?? "", user = callerClient(auth);
  const { data: who } = await user.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!who?.user) return json({ error: "Please sign in again." }, 401);
  let body: Any;
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const action = String(body?.action ?? ""), store = outside(), db = serviceClient();
  if (action === "status") return json({ store: store?.name ?? null });
  const purpose = ({ upload: "upload", stored: "upload", check: "check", download: "download", copy: "copy", discard: "discard" } as Record<string, string>)[action];
  if (!purpose) return json({ error: "Unknown action." }, 400);
  try {
    const { data: open, error } = await user.rpc("academic_year_backup_open", { p_school_id: body.school_id, p_id: body.id, p_for: purpose });
    if (error || !open) return json({ error: error?.message ?? "This backup is not available.", hint: error?.hint }, 403);
    const folder = open.folder as string, total = Number(open.parts), n = Number(body.n), files = db.storage.from(BUCKET);
    if (["upload", "stored", "copy"].includes(action) && !(Number.isInteger(n) && n >= 1 && n <= total)) return json({ error: "This part does not exist." }, 400);

    if (action === "upload") {
      const { data, error: e } = await files.createSignedUploadUrl(part(folder, n), { upsert: true });
      return e || !data ? json({ error: "The store did not accept the backup. Try again." }, 502) : json({ path: data.path, token: data.token });
    }
    if (action === "stored") {   // the hash is calculated here, from what is really in the store
      const { data, error: e } = await files.download(part(folder, n));
      if (e || !data) return json({ error: "The part is not in the store." }, 409);
      const bytes = await data.arrayBuffer(), sha256 = await hex(bytes);
      const { error: failed } = await db.rpc("academic_archive_part_stored", { p_id: body.id, p_n: n, p_size: bytes.byteLength, p_sha256: sha256 });
      if (failed) throw failed;
      return json({ size: bytes.byteLength, sha256 });
    }
    if (action === "check" || action === "download") {
      const { data, error: e } = await files.createSignedUrls(Array.from({ length: total }, (_, i) => part(folder, i + 1)), LINK_SECONDS);
      if (e || !data || data.some((d: Any) => d.error || !d.signedUrl)) return json({ error: "The stored backup could not be opened." }, 502);
      return json({ urls: data.map((d: Any) => d.signedUrl), size: open.size });
    }
    if (action === "copy") {
      if (!store) return json({ error: "No second store is connected." }, 409);
      const known = (open.stored as { n: number; size: number; sha256: string }[]).find((p) => p.n === n);
      const { data, error: e } = await files.download(part(folder, n));
      if (e || !data || !known) return json({ error: "The part is not in the store." }, 409);
      const key = part(folder, n), put = await store.aws.fetch(store.url(key), { method: "PUT", body: await data.arrayBuffer(), headers: { "content-type": "application/octet-stream" } });
      await put.body?.cancel();
      if (!put.ok) { console.error("copy put", put.status); return json({ error: `${store.name} refused the copy (${put.status}). Check its bucket and key.` }, 502); }
      const back = await store.aws.fetch(store.url(key));
      if (!back.ok || await hex(await back.arrayBuffer()) !== known.sha256) return json({ error: `The copy in ${store.name} does not match.` }, 502);
      if (n === total) {   // what is needed to put the parts together again without this app; no names and no password
        const note = await store.aws.fetch(store.url(`${folder}/package.json`), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ school_id: body.school_id, academic_year: open.year, version: open.version, size: open.size, parts: open.stored, how_to_open: "Join the parts in order into one .zip file and open it with 7-Zip and the backup password." }) });
        await note.body?.cancel();
        if (!note.ok) return json({ error: `${store.name} refused the copy (${note.status}).` }, 502);
      }
      const { data: copy, error: failed } = await db.rpc("academic_archive_copied", { p_id: body.id, p_n: n, p_store: store.name });
      if (failed) throw failed;
      return json({ copy });
    }
    // discard: only a failed backup reaches this point
    const { data: left } = await files.list(folder, { limit: 1000 });
    if (left?.length) { const { error: e } = await files.remove(left.map((f: Any) => `${folder}/${f.name}`)); if (e) return json({ error: "The parts could not be removed. Try again." }, 502); }
    const { error: failed } = await db.rpc("academic_archive_discarded", { p_id: body.id });
    if (failed) throw failed;
    return json({ ok: true });
  } catch (e) {
    console.error("academic-archive", (e as Error).message);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
});
