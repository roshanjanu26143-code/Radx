// Run: d=$(mktemp -d); supabase/functions/_shared/releases/tests/make-fixtures.sh $d
//      RADX_FIXTURES=$d DENO_NO_PACKAGE_JSON=1 deno test --no-config --allow-env --allow-read supabase/functions/_shared/releases/tests/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { imageType, readInstaller, sha256, verifyUpdateSignature } from "../verify.ts";
import { handler } from "../site.ts";

const dir = Deno.env.get("RADX_FIXTURES") ?? "";
const file = (n: string) => Deno.readFileSync(`${dir}/${n}`);
const text = (n: string) => Deno.readTextFileSync(`${dir}/${n}`);

Deno.test("an unsigned installer: version and product are read from the file", async () => {
  assertEquals(await readInstaller(file("unsigned.exe")), { version: "1.2.3-beta.4", product: "RADX Acadamix", signature_status: "unsigned", signature_subject: null });
});
Deno.test("a signed installer: signature covers the file and the publisher is known", async () => {
  const i = await readInstaller(file("signed.exe"));
  assertEquals([i?.signature_status, i?.signature_subject], ["signed", "RADX Test Publisher"]);
});
Deno.test("an installer changed after signing is found", async () => {
  assertEquals((await readInstaller(file("changed.exe")))?.signature_status, "invalid");
  assertEquals((await readInstaller(file("appended.exe")))?.signature_status, "invalid");
});
Deno.test("other files are not installers", async () => {
  assertEquals(await readInstaller(new TextEncoder().encode("MZ" + "x".repeat(5000))), null);
  assertEquals(await readInstaller(file("a.nsi")), null);
  assertEquals(await readInstaller(new Uint8Array(0)), null);
  assertEquals(imageType(file("signed.exe")), null);
  assertEquals(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), "image/png");
});
Deno.test("the checksum is SHA-256", async () => {
  assertEquals(await sha256(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
Deno.test("the update signature only fits this file and this key", async () => {
  const good = file("signed.exe"), sig = text("signed.exe.sig"), pub = text("u.key.pub");
  assert(await verifyUpdateSignature(good, sig, pub));
  assert(!(await verifyUpdateSignature(file("changed.exe"), sig, pub)));
  const inner = atob(sig.trim()).replace(/file:signed\.exe/, "file:other.exe");
  assert(!(await verifyUpdateSignature(good, btoa(inner), pub)), "changed comment");
  const key = atob(pub.trim()).split("\n"); const raw = Uint8Array.from(atob(key[1]), (c) => c.charCodeAt(0)); raw[20] ^= 1;
  assert(!(await verifyUpdateSignature(good, sig, btoa(`${key[0]}\n${btoa(String.fromCharCode(...raw))}\n`))), "another key");
  assert(!(await verifyUpdateSignature(good, "", pub)) && !(await verifyUpdateSignature(good, sig, "nonsense")));
});

function site(over: Record<string, unknown> = {}, link: string | null = "https://store.test/x?token=1") {
  const calls: [string, Record<string, unknown>][] = [];
  const h = handler({ baseUrl: "https://api.test/functions/v1/radx-site", salt: () => Promise.resolve("s"), signedUrl: () => Promise.resolve(link),
    rpc: (fn, args = {}) => { calls.push([fn, args]); const v = fn in over ? over[fn] : fn === "platform_rate_hit" ? true : fn === "website_public" ? { settings: { site_url: "https://radx.test" } } : null;
      return Promise.resolve(v instanceof Error ? { data: null, error: { message: v.message } } : { data: v, error: null }); } });
  const go = (path: string, init: RequestInit = {}) => h(new Request("https://api.test/functions/v1/radx-site" + path, init));
  return { calls, go, names: () => calls.map((c) => c[0]) };
}
const FOUND = { ok: true, path: "p/r/1.exe", file_name: "RADX-Acadamix-1.0.0-Setup.exe", version: "1.0.0", channel: "stable", product_id: "p1" };
const HTML = { headers: { accept: "text/html" } };

Deno.test("a download redirects to a private link and is counted once", async () => {
  const s = site({ release_resolve_download: FOUND }); const r = await s.go("/download/acadamix/latest", HTML);
  assertEquals([r.status, r.headers.get("location"), r.headers.get("cache-control")], [302, "https://store.test/x?token=1", "no-store"]);
  assertEquals(s.calls.filter((c) => c[0] === "release_record_download").map((c) => c[1].p_ok), [true]);
  assert(!JSON.stringify(s.calls.filter((c) => c[0] !== "platform_rate_hit")).match(/accept|agent|forwarded/i));
});
Deno.test("a missing file is reported and counted as failed", async () => {
  const s = site({ release_resolve_download: FOUND }, null); const r = await s.go("/download/acadamix/latest", HTML);
  assertEquals(r.headers.get("location"), "https://radx.test/download?problem=storage_error");
  assertEquals(s.calls.find((c) => c[0] === "release_record_download")?.[1].p_ok, false);
});
Deno.test("withdrawn, unknown and invalid requests give no file", async () => {
  for (const [code, status] of [["withdrawn", 410], ["not_found", 404], ["invalid_request", 400], ["no_stable_release", 404]] as const) {
    const s = site({ release_resolve_download: { ok: false, code } }); const r = await s.go("/download/acadamix/x");
    assertEquals([r.status, (await r.json()).error], [status, code]); assert(!s.names().includes("release_record_download"));
  }
  assertEquals((await site().go("/download/acadamix/x/../../etc")).status, 404);
  assertEquals((await site().go("/download/acadamix/a/b")).status, 404);
  assertEquals((await site().go("/download/acadamix/latest", { method: "DELETE" })).status, 405);
});
Deno.test("too many downloads are slowed down", async () => {
  const s = site({ platform_rate_hit: false, release_resolve_download: FOUND }); assertEquals((await s.go("/download/acadamix/latest")).status, 429); assert(!s.names().includes("release_resolve_download"));
});
Deno.test("the visitor address is never stored as it is", async () => {
  const s = site({ release_resolve_download: FOUND }); await s.go("/download/acadamix/latest", { headers: { "x-forwarded-for": "203.0.113.9" } });
  assert(!JSON.stringify(s.calls).includes("203.0.113.9"));
});
const UPDATE = { ok: true, channel_granted: true, installed_withdrawn: false, go_back_to: null, update: { id: "r2", version: "1.1.0", signature: "SIG", summary: "n", sha256: "ab", signed: true, publisher: "RADX", published_at: "2026-01-01" } };
Deno.test("the app gets update details, and the updater its manifest", async () => {
  const s = site({ release_update_check: structuredClone(UPDATE) });
  const info = await (await s.go("/update/acadamix/1.0.0?first=1")).json(); assertEquals([info.update.version, info.update.signature], ["1.1.0", undefined]);
  assertEquals(s.calls.at(-1)?.[1].p_first_today, true);
  const m = await (await site({ release_update_check: structuredClone(UPDATE) }).go("/manifest/acadamix/1.0.0?first=1")).json();
  assertEquals([m.version, m.signature, m.url], ["1.1.0", "SIG", "https://api.test/functions/v1/radx-site/download/acadamix/r2?source=app"]);
  assertEquals((await site({ release_update_check: { ...UPDATE, update: null } }).go("/manifest/acadamix/1.1.0")).status, 204);
  assertEquals((await site({ release_update_check: { ok: false, code: "invalid_request" } }).go("/update/acadamix/abc")).status, 400);
});
Deno.test("an installed web app is counted by the kind of device only", async () => {
  const s = site({ release_record_install: true }), r = await s.go("/installed/acadamix/android", { method: "POST" });
  assertEquals([r.status, r.headers.get("access-control-allow-origin")], [200, "*"]);
  assertEquals(s.calls.filter((c) => c[0] === "release_record_install").map((c) => c[1]), [{ p_product: "acadamix", p_platform: "android" }]);
  assertEquals((await site({ release_record_install: false }).go("/installed/acadamix/toaster", { method: "POST" })).status, 400);
  assertEquals((await site({ release_record_install: true, platform_rate_hit: false }).go("/installed/acadamix/ios", { method: "POST" })).status, 429);
  assertEquals((await site({}).go("/installed/acadamix/ios")).status, 404);
});
Deno.test("contact form: checked, limited, and errors stay general", async () => {
  const post = (b: unknown) => ({ method: "POST", body: typeof b === "string" ? b : JSON.stringify(b) });
  assertEquals(await (await site({ website_contact: "WEB-1" }).go("/contact", post({ name: "A" }))).json(), { ok: true, reference: "WEB-1" });
  assertEquals((await site({ website_contact: new Error("invalid_message") }).go("/contact", post({}))).status, 400);
  assertEquals((await site().go("/contact", post("{"))).status, 400);
  assertEquals((await site().go("/contact", post("x".repeat(13000)))).status, 413);
  assertEquals((await site({ platform_rate_hit: false }).go("/contact", post({}))).status, 429);
  const r = await site({ website_contact: new Error("relation secret_table does not exist") }).go("/contact", post({})); assertEquals(r.status, 500); assert(!(await r.text()).includes("secret_table"));
});
