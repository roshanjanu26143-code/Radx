// Takes finished builds of the Parent Portal and the Bus Portal from GitHub (.github/workflows/portal-builds.yml).
// No password is stored anywhere: GitHub signs a short identity for every run, and only that one workflow on main is accepted.
// Receiving a build changes nothing for schools. It becomes a version only when a Super Owner publishes it.
import { checkFiles, sha256, type Deps as Worker, type Listed } from "./worker.ts";

export const AUDIENCE = "radx-software-updates", ISSUER = "https://token.actions.githubusercontent.com";
const REPOSITORY_ID = "1466565419", WORKFLOW = "roshanjanu26143-code/Radx/.github/workflows/portal-builds.yml@refs/heads/main";
const TYPES: Record<string, string> = { js: "text/javascript", css: "text/css", woff2: "font/woff2", woff: "font/woff", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml", webp: "image/webp", json: "application/json", wasm: "application/wasm" };
const PRODUCTS = ["parent_portal", "bus_portal"], MAX_FILE = 5_242_880, MAX_BUILD = 40_000_000;

export type Claims = Record<string, unknown>;
export type Deps = Pick<Worker, "rpc" | "build"> & {
  claims: (token: string) => Promise<Claims>;                                             // throws when GitHub did not sign it
  save: (path: string, body: Uint8Array, type: string) => Promise<"saved" | "exists">;    // never replaces a file
};
class Refused extends Error { constructor(public status: number, message: string) { super(message); } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** The run that sends this, taken from what GitHub signed and never from the request. */
export function runOf(c: Claims) {
  const ok = String(c.repository_id) === REPOSITORY_ID && c.ref === "refs/heads/main" && c.workflow_ref === WORKFLOW && ["push", "workflow_dispatch"].includes(String(c.event_name));
  if (!ok || !/^[0-9a-f]{40}$/.test(String(c.sha)) || !/^\d{1,12}$/.test(String(c.run_number)) || !/^\d{1,20}$/.test(String(c.run_id))) throw new Refused(403, "Only the portal build of the main branch may send builds.");
  return { commit: String(c.sha), build: `${String(c.sha).slice(0, 7)}-${c.run_number}`, run_url: `https://github.com/${c.repository}/actions/runs/${c.run_id}` };
}

export function readList(v: unknown): Listed[] {
  if (!Array.isArray(v) || !v.length || v.length > 400) throw new Refused(400, "The list of files is missing or too long.");
  const files = v.map((f) => {
    const type = TYPES[/\.([a-z0-9]+)$/.exec(f?.path ?? "")?.[1] ?? ""];
    if (typeof f?.path !== "string" || !/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(f.path) || f.path.length > 200 || !type) throw new Refused(400, `The file ${String(f?.path).slice(0, 100)} is not allowed.`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256) || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_FILE) throw new Refused(400, `The size or checksum of ${f.path} is wrong.`);
    return { path: f.path, sha256: f.sha256, size: f.size, type };
  });
  if (new Set(files.map((f) => f.path)).size !== files.length || files.reduce((n, f) => n + f.size, 0) > MAX_BUILD) throw new Refused(400, "The build is too large or names a file twice.");
  return files;
}

/** The page may load its own build only, and must have the place where the version number is written. */
export function checkPage(html: unknown, product: string, build: string, files: Listed[]) {
  if (typeof html !== "string" || html.length > 60_000 || html.split('<meta name="radx-version" content="original"').length !== 2) throw new Refused(400, "The page of this build is not complete.");
  const base = `/assets/apps/${product}/${build}/`, known = new Set(files.map((f) => base + f.path));
  const used = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^\/transport\/[\w.-]+$/.test(u));
  const strange = used.find((u) => !known.has(u));
  if (strange) throw new Refused(400, `The page loads ${strange.slice(0, 120)}, which is not part of this build.`);
  if (!used.some((u) => u.endsWith(".js"))) throw new Refused(400, "The page of this build loads no program.");
}

export function builds(d: Deps) {
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await d.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  return async (req: Request, parts: string[]): Promise<Response> => {
    try {
      const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
      if (!token) throw new Refused(401, "A GitHub identity is needed.");
      const run = runOf(await d.claims(token).catch(() => { throw new Refused(401, "GitHub did not confirm this identity."); }));
      const [product, ...rest] = parts;
      if (!PRODUCTS.includes(product)) throw new Refused(404, "This app is not known.");

      if (req.method === "POST" && !rest.length) {
        const text = await req.text();
        if (text.length > 300_000) throw new Refused(413, "This is too large.");
        const body = (() => { try { return JSON.parse(text); } catch { throw new Refused(400, "This cannot be read."); } })();
        const old = await rpc("software_build_get", { p_product: product, p_build: run.build });
        if (old?.status === "ready") return json({ build: run.build, ready: true });
        const files = readList(body?.files);
        checkPage(body?.html, product, run.build, files);
        await rpc("software_build_start", { p: { product, ...run, message: String(body?.message ?? "").split("\n")[0].slice(0, 300), html: body.html, files } });
        return json({ build: run.build, ready: false });
      }
      const mine = await rpc("software_build_get", { p_product: product, p_build: run.build });
      if (!mine) throw new Refused(404, "Announce the build first.");
      if (mine.status === "ready") return json({ build: run.build, ready: true });

      if (req.method === "PUT" && rest[0] === "files" && rest.length > 1) {
        const path = rest.slice(1).join("/"), f = (mine.files as Listed[]).find((x) => x.path === path);
        if (!f) throw new Refused(404, "This file was not announced.");
        const b = new Uint8Array(await req.arrayBuffer());
        if (b.length !== f.size || sha256(b) !== f.sha256) throw new Refused(422, `${path} arrived damaged.`);
        await d.save(`${product}/${run.build}/${path}`, b, f.type!);
        return json({ ok: true });
      }
      if (req.method === "POST" && rest[0] === "finish" && rest.length === 1) {
        await checkFiles(mine.files, (f) => d.build(`${product}/${run.build}/${f.path}`), "the RADX storage").catch((e) => { throw new Refused(422, e.message); });
        await rpc("software_build_finish", { p_id: mine.id });
        return json({ build: run.build, ready: true });
      }
      throw new Refused(405, "Not allowed.");
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error("software builds", e instanceof Error ? e.message : e);
      return json({ error: "The RADX server could not answer." }, 500);
    }
  };
}
