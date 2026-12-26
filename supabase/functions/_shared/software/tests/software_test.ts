// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config supabase/functions/_shared/software/tests/
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { builds, checkPage, readList, runOf, type Claims } from "../builds.ts";
import { sha256, worker, type Job } from "../worker.ts";

const bytes = (s: string) => new TextEncoder().encode(s), listed = (path: string, s: string) => ({ path, size: bytes(s).length, sha256: sha256(bytes(s)) });
const NEW = { build: "bbbbbbb-2", files: [listed("a.js", "new program"), listed("a.css", "new look")] }, OLD = { build: "aaaaaaa-1", files: [listed("a.js", "old program")] };
const page = (p: string, version: string, build: string | null) => `<meta name="radx-version" content="${version}" />${build ? `<script src="/assets/apps/${p}/${build}/a.js">` : `<script src="/assets/x.js">`}`;

/** A small stand-in for the database, the storage and the live website. */
function world(over: Partial<Job> = {}, o: { stored?: (path: string, s: string) => string | null; served?: (path: string, s: string) => string | null; slow?: number; stuck?: boolean; noHeader?: boolean; release?: Record<string, unknown> } = {}) {
  let clock = 0, live = over.switched ? "2.1.0" : over.from ?? "2.0.0", claims = 0, switchedAt = 0;
  const job = { id: "u1", lease: "l1", product: "parent_portal", name: "RADX Parent Portal", kind: "web", path: "/parent/", update_kind: "update", status: "deploying", attempts: 1, switched: false, from: "2.0.0", to: "2.1.0", error: null, to_files: NEW, from_files: OLD, from_release: null, release: null, ...over } as Job;
  const all: Record<string, string> = { "bbbbbbb-2/a.js": "new program", "bbbbbbb-2/a.css": "new look", "aaaaaaa-1/a.js": "old program" };
  const calls: string[] = [], done: Record<string, unknown>[] = [];
  const shown = () => o.stuck || clock - switchedAt < (o.slow ?? 0) ? (live === job.to ? job.from : live) : live;
  const run = worker({
    site: "https://site", releases: "https://api/radx-site", now: () => clock, sleep: (ms) => { clock += ms; return Promise.resolve(); },
    installer: () => Promise.resolve("https://files/installer"),
    build: (path) => { const k = path.replace("parent_portal/", ""), s = o.stored ? o.stored(k, all[k]) : all[k]; return Promise.resolve(s === null ? null : bytes(s)); },
    rpc: (fn, args) => {
      calls.push(fn);
      if (fn === "software_worker_claim") return Promise.resolve({ data: claims++ ? null : job, error: null });
      if (fn === "software_worker_switch") { live = job.to; switchedAt = clock; }
      if (fn === "software_worker_restore") live = job.from;
      if (fn === "software_worker_finish") done.push(args!);
      return Promise.resolve({ data: null, error: null });
    },
    fetch: ((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u === "https://site/parent/") { const own = new Headers(init?.headers).get("cookie") === `radx_app_parent_portal=${job.to}`, v = job.partial && !(own && live === job.to) ? job.from : shown(), b = v === job.to ? job.to_files : job.from_files; return Promise.resolve(new Response(page(job.product, v, b?.build ?? null), { headers: o.noHeader ? {} : { "x-radx-version": v } })); }
      if (u.startsWith("https://site/assets/apps/parent_portal/")) { const k = u.slice(39), s = o.served ? o.served(k, all[k]) : all[k]; return Promise.resolve(s === null ? new Response("", { status: 404 }) : new Response(s)); }
      if (u.endsWith("/content")) { const v = shown(); return Promise.resolve(Response.json({ products: [{ slug: "acadamix", releases: v === "none" ? [] : [{ version: v, status: "published", channel: "stable" }] }] })); }
      if (u.endsWith("/manifest/acadamix/0.0.1")) return Promise.resolve(Response.json({ version: shown() }));
      if (init?.method === "HEAD") return Promise.resolve(new Response(null, { status: 302, headers: { location: "https://files/installer" } }));
      if (u === "https://files/installer") return Promise.resolve(new Response(o.served ? o.served("installer", "MZ installer") : "MZ installer"));
      throw new Error("unexpected " + u);
    }) as typeof fetch,
  });
  return { run, calls, done, live: () => live, clock: () => clock };
}
const ok = { p_id: "u1", p_lease: "l1", p_ok: true };

Deno.test("an update is a success only after the live address and every live file were checked", async () => {
  const seen: string[] = [], w = world({}, { slow: 12_000, served: (k, s) => { seen.push(k); return s; } });
  await w.run();
  assertEquals(w.done, [ok]); assertEquals(w.live(), "2.1.0"); assert(w.clock() >= 12_000);
  assertEquals(seen.sort(), ["bbbbbbb-2/a.css", "bbbbbbb-2/a.js"]);
  assert(w.calls.indexOf("software_worker_switch") < w.calls.indexOf("software_worker_finish"));
});
Deno.test("a damaged or missing stored file stops the update before anything is changed", async () => {
  for (const stored of [() => "something else", () => null]) {
    const w = world({}, { stored }); await w.run();
    assertEquals([w.done[0].p_ok, w.live(), w.calls.includes("software_worker_switch"), "p_restored" in w.done[0]], [false, "2.0.0", false, false]);
  }
});
Deno.test("a website that cannot switch yet stops the update before anything is changed", async () => {
  const w = world({}, { noHeader: true }); await w.run();
  assert(String(w.done[0].p_error).includes("Deploy the Acadamix website first")); assert(!w.calls.includes("software_worker_switch"));
});
Deno.test("a live address that keeps the old version: failed, put back and checked", async () => {
  const w = world({}, { stuck: true }); await w.run();
  assertEquals([w.done[0].p_ok, w.done[0].p_restored, w.live()], [false, true, "2.0.0"]);
  assert(String(w.done[0].p_error).includes("still shows 2.0.0")); assert(w.clock() <= 70_000);
});
Deno.test("a wrong live file: failed and put back", async () => {
  const w = world({}, { served: (k, s) => k === "bbbbbbb-2/a.css" ? "x" : s }); await w.run();
  assertEquals([w.done[0].p_ok, w.done[0].p_restored, w.live()], [false, true, "2.0.0"]);
});
Deno.test("a version for some phones is asked for like such a phone, because everybody else keeps the live one", async () => {
  const w = world({ partial: true }); await w.run();
  assertEquals(w.done, [ok]);
  const bad = world({ partial: true }, { served: (k, s) => k === "bbbbbbb-2/a.css" ? "x" : s }); await bad.run();
  assertEquals([bad.done[0].p_ok, bad.done[0].p_restored], [false, true]);
});
Deno.test("back to the original page", async () => {
  const w = world({ from: "2.0.0", to: "original", to_files: null, update_kind: "rollback" }); await w.run();
  assertEquals(w.done, [ok]);
});
Deno.test("a worker that takes over does not switch twice, and gives up after several tries", async () => {
  const w = world({ switched: true, status: "verifying", attempts: 2 }); await w.run();
  assertEquals([w.done, w.calls.includes("software_worker_switch")], [[ok], false]);
  const g = world({ switched: true, status: "verifying", attempts: 5 }); await g.run();
  assertEquals([g.done[0].p_ok, g.done[0].p_restored], [false, true]);
  const r = world({ switched: true, status: "restoring", error: "Bad" }); await r.run();
  assertEquals([r.done[0].p_ok, r.done[0].p_error, r.done[0].p_restored], [false, "Bad", true]);
});
Deno.test("the Windows app: offered, downloadable and the same file", async () => {
  const job = { product: "acadamix_desktop", kind: "desktop" as const, path: "/acadamix/download", to_files: null, from_files: null, from: "none", to: "1.0.0", release: { id: "r", channel: "stable", sha256: sha256(bytes("MZ installer")), size: 12, path: "p" } };
  const w = world(job); await w.run(); assertEquals(w.done, [ok]);
  const bad = world(job, { served: () => "MZ other file" }); await bad.run();
  assertEquals([bad.done[0].p_ok, bad.done[0].p_restored, bad.live()], [false, true, "none"]);
});

const CLAIMS: Claims = { repository: "roshanjanu26143-code/Radx", repository_id: "1466565419", ref: "refs/heads/main", workflow_ref: "roshanjanu26143-code/Radx/.github/workflows/portal-builds.yml@refs/heads/main", event_name: "push", sha: "b".repeat(40), run_number: "2", run_id: "77" };
Deno.test("only the portal workflow on main may send builds", () => {
  assertEquals(runOf(CLAIMS), { commit: "b".repeat(40), build: "bbbbbbb-2", run_url: "https://github.com/roshanjanu26143-code/Radx/actions/runs/77" });
  for (const c of [{ repository_id: "1" }, { ref: "refs/heads/x" }, { event_name: "pull_request" }, { workflow_ref: "roshanjanu26143-code/Radx/.github/workflows/build.yml@refs/heads/main" }]) assertThrows(() => runOf({ ...CLAIMS, ...c }), Error, "main branch");
});
Deno.test("strange files and foreign programs are refused", () => {
  const f = { sha256: "a".repeat(64), size: 5 };
  for (const path of ["../a.js", "/a.js", "a/../b.js", "a.html", ".env.js", "a.js?x"]) assertThrows(() => readList([{ ...f, path }]), Error, "not allowed");
  assertThrows(() => readList([{ ...f, path: "a.js", size: 9_000_000 }]), Error, "size");
  const files = readList([{ ...f, path: "a.js" }]);
  checkPage(page("parent_portal", "original", "bbbbbbb-2"), "parent_portal", "bbbbbbb-2", files);
  assertThrows(() => checkPage(page("parent_portal", "original", "bbbbbbb-2") + '<script src="https://evil.test/x.js">', "parent_portal", "bbbbbbb-2", files), Error, "not part");
  assertThrows(() => checkPage(page("bus_portal", "original", "bbbbbbb-2"), "parent_portal", "bbbbbbb-2", files), Error, "not part");
});
Deno.test("a build is announced, sent file by file and finished; damaged files are refused", async () => {
  const store = new Map<string, Uint8Array>(); let row: Record<string, unknown> | null = null;
  const h = builds({
    claims: (t) => t === "good" ? Promise.resolve(CLAIMS) : Promise.reject(new Error("no")), build: (p) => Promise.resolve(store.get(p) ?? null),
    save: (p, b) => { if (store.has(p)) return Promise.resolve("exists"); store.set(p, b); return Promise.resolve("saved"); },
    rpc: (fn, a) => { if (fn === "software_build_get") return Promise.resolve({ data: row, error: null }); if (fn === "software_build_start") row = { id: "b1", status: "receiving", files: (a!.p as { files: unknown }).files }; if (fn === "software_build_finish") row!.status = "ready"; return Promise.resolve({ data: null, error: null }); },
  });
  const call = (method: string, parts: string[], body?: BodyInit, token = "good") => h(new Request("https://x/", { method, body, headers: { authorization: `Bearer ${token}` } }), parts);
  assertEquals((await call("POST", ["parent_portal"], "{}", "bad")).status, 401);
  assertEquals((await call("PUT", ["parent_portal", "files", "a.js"], "x")).status, 404);
  assertEquals((await call("POST", ["acadamix_desktop"], "{}")).status, 404);
  assertEquals((await call("POST", ["parent_portal"], JSON.stringify({ html: page("parent_portal", "original", "bbbbbbb-2"), files: NEW.files }))).status, 200);
  assertEquals((await call("POST", ["parent_portal", "finish"])).status, 422);
  assertEquals((await call("PUT", ["parent_portal", "files", "a.js"], "damaged")).status, 422);
  assertEquals((await call("PUT", ["parent_portal", "files", "other.js"], "new program")).status, 404);
  assertEquals((await call("PUT", ["parent_portal", "files", "a.js"], "new program")).status, 200);
  assertEquals((await call("PUT", ["parent_portal", "files", "a.css"], "new look")).status, 200);
  assertEquals(await (await call("POST", ["parent_portal", "finish"])).json(), { build: "bbbbbbb-2", ready: true });
  assertEquals(await (await call("POST", ["parent_portal"], "{}")).json(), { build: "bbbbbbb-2", ready: true });
});
