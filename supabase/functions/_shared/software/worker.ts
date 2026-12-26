// Runs the updates that a RADX Super Owner started in the Control Center: check the files, switch, look at the live address,
// and only then report success. When the look fails, the earlier version is put back and checked in the same way.
// The database decides what may happen next (see software_worker_* in the migration); this file does the looking.
import { createHash } from "node:crypto";

// deno-lint-ignore no-explicit-any
type Any = any;
export type Listed = { path: string; sha256: string; size: number; type?: string };
type Files = { build: string; files: Listed[] } | null;
export type Job = {
  id: string; lease: string; product: string; name: string; kind: "web" | "desktop"; path: string; update_kind: "update" | "rollback"; status: string; attempts: number; switched: boolean;
  from: string; to: string; error: string | null; to_files: Files; from_files: Files; from_release: string | null; partial?: boolean; release: { id: string; channel: string; sha256: string; size: number; path: string } | null;
};
export type Deps = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: Any; error: { message: string } | null }>;
  build: (path: string) => Promise<Uint8Array | null>;                  // a file of radx-app-builds
  installer: (path: string) => Promise<string | null>;                  // a short link to an installer in the private bucket
  fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => number;
  site: string;                                                         // address of the live website
  releases: string;                                                     // address of the public release service
};
/** The switch reaches the website within 15 seconds, so a minute is plenty. */
export const WAIT_MS = 60_000;
const TRIES = 4;

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
class Problem extends Error {}

/** Compares every file of a build with its checksum, six at a time. */
export async function checkFiles(files: Listed[], get: (f: Listed) => Promise<Uint8Array | null>, where: string) {
  const todo = [...files];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f = todo.shift(); f; f = todo.shift()) {
      const b = await get(f).catch(() => null) ?? await get(f).catch(() => null);
      if (!b) throw new Problem(`The file ${f.path} could not be read from ${where}.`);
      if (b.length !== f.size || sha256(b) !== f.sha256) throw new Problem(`The file ${f.path} from ${where} is not the one that was built.`);
    }
  }));
}

export function worker(d: Deps) {
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await d.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const get = (url: string, init: RequestInit = {}) => d.fetch(url, { ...init, headers: { "User-Agent": "RADX-Software-Updates", ...init.headers }, signal: AbortSignal.timeout(20_000) });

  /** What a visitor of the web app gets at this moment. Empty: this is the wanted version.
      A version for some phones is asked for like such a phone does, because everybody else keeps the live one. */
  async function lookWeb(job: Job, version: string, files: Files) {
    const r = await get(d.site + job.path, job.partial && version === job.to ? { headers: { Cookie: `radx_app_${job.product}=${version}` } } : {});
    const html = await r.text();
    if (!r.ok) return `The live address answered with error ${r.status}.`;
    const seen = r.headers.get("x-radx-version") ?? "an unknown version";
    if (seen !== version || r.headers.get("x-radx-fallback")) return `The live address still shows ${seen}.`;
    if (!html.includes(`<meta name="radx-version" content="${version}"`)) return "The live page does not name its version.";
    if (files ? !html.includes(`/assets/apps/${job.product}/${files.build}/`) : html.includes("/assets/apps/")) return "The live page belongs to another build.";
    return "";
  }
  /** The same for the Windows app: what the website and installed copies are offered. */
  async function lookDesktop(job: Job, version: string) {
    const r = await get(`${d.releases}/content`);
    if (!r.ok) return `The release service answered with error ${r.status}.`;
    const own = (await r.json())?.products?.find((p: Any) => p.slug === "acadamix"), newest = own?.releases?.find((x: Any) => x.status === "published");
    if ((newest?.version ?? "none") !== version) return `The website still offers ${newest?.version ?? "no version"}.`;
    if (newest?.channel === "stable") {
      const m = await get(`${d.releases}/manifest/acadamix/0.0.1`);
      if (m.status !== 200 || (await m.json()).version !== version) return "Installed copies are not offered this version.";
    }
    return "";
  }
  const look = (job: Job, version: string, files: Files) => job.kind === "web" ? lookWeb(job, version, files) : lookDesktop(job, version);

  /** Looks again and again until the wanted version is there, or the time is up. */
  async function waitFor(job: Job, version: string, files: Files, progress: number, step: string) {
    const until = d.now() + WAIT_MS;
    for (;;) {
      const wrong = await look(job, version, files).catch((e) => `The live address could not be reached (${e instanceof Error ? e.name : "error"}).`);
      if (!wrong) return;
      if (d.now() >= until) throw new Problem(wrong);
      await rpc("software_worker_step", { p_id: job.id, p_lease: job.lease, p_progress: progress, p_step: step });
      await d.sleep(5000);
    }
  }
  /** Downloads the installer as a computer does and compares it, without keeping it in memory. */
  async function checkInstaller(job: Job) {
    const r = job.release!, first = await get(`${d.releases}/download/acadamix/${r.id}?source=app`, { method: "HEAD", redirect: "manual" }), link = first.headers.get("location");
    if (first.status !== 302 || !link) throw new Problem("The installer cannot be downloaded.");
    const file = await d.fetch(link, { signal: AbortSignal.timeout(60_000) });
    if (!file.ok || !file.body) throw new Problem(`The installer download answered with error ${file.status}.`);
    const hash = createHash("sha256"); let size = 0;
    for await (const part of file.body as Any) { hash.update(part); size += part.length; }
    if (size !== Number(r.size) || hash.digest("hex") !== r.sha256) throw new Problem("The downloaded installer is not the file that was published.");
  }

  async function restore(job: Job, error: string) {
    await rpc("software_worker_restore", { p_id: job.id, p_lease: job.lease, p_error: error });
    await rpc("software_worker_step", { p_id: job.id, p_lease: job.lease, p_progress: 90, p_step: `Putting ${job.from} back`, ...(job.status === "restoring" ? {} : { p_level: "bad", p_log: `${error} The earlier version is being put back.` }) });
    const back = await waitFor(job, job.from, job.from_files, 95, `Checking that ${job.from} is back`).then(() => true, (e) => { if (e instanceof Problem) return false; throw e; });
    await rpc("software_worker_finish", { p_id: job.id, p_lease: job.lease, p_ok: false, p_error: error, p_restored: back });
  }

  async function runOne(job: Job) {
    const step = (p_progress: number, p_step: string, p_log?: string) => rpc("software_worker_step", { p_id: job.id, p_lease: job.lease, p_progress, p_step, ...(p_log ? { p_level: "good", p_log } : {}) });
    if (job.status === "restoring") return await restore(job, job.error ?? "The update failed.");
    let switched = job.switched;
    try {
      if (job.attempts > TRIES) throw new Problem("The update stopped several times before it was finished.");
      if (!switched) {
        await step(10, "Checking the files");
        if (job.kind === "web") {
          const r = await get(d.site + job.path).catch(() => null); await r?.body?.cancel();
          if (!r?.headers.has("x-radx-version")) throw new Problem(r?.ok ? "The live website cannot switch versions yet. Deploy the Acadamix website first." : `The live website does not answer properly${r ? ` (error ${r.status})` : ""}, so nothing is changed now.`);
        }
        if (job.kind === "desktop") {
          const link = await d.installer(job.release!.path), r = link ? await get(link, { headers: { Range: "bytes=0-0" } }) : null;
          await r?.body?.cancel();
          if (!r?.ok) throw new Problem("The installer is missing in the RADX storage.");
          await step(40, "Installer found", "The installer is in place.");
        } else if (job.to_files) {
          await checkFiles(job.to_files.files, (f) => d.build(`${job.product}/${job.to_files!.build}/${f.path}`), "the RADX storage");
          await step(40, "All files are correct", `All ${job.to_files.files.length} files of build ${job.to_files.build} are complete and unchanged.`);
        } else await step(40, "The original version comes with the website");
        await rpc("software_worker_switch", { p_id: job.id, p_lease: job.lease });
        switched = true;
        await step(55, "Switched", job.partial ? `${job.to} is offered to the chosen phones, everyone else keeps ${job.from}. The live address is checked now.` : `Switched from ${job.from} to ${job.to}. The live address is checked now.`);
      }
      await waitFor(job, job.to, job.to_files, 60, "Waiting for the live address");
      await step(75, "The live address answers", job.partial ? `The live address gives ${job.to} to a phone that updates.` : `The live address shows ${job.to}.`);
      if (job.kind === "desktop") {
        await checkInstaller(job);
        await step(95, "Installer checked", "The installer was downloaded and its checksum is correct.");
      } else if (job.to_files) {
        await checkFiles(job.to_files.files, async (f) => { const r = await get(`${d.site}/assets/apps/${job.product}/${job.to_files!.build}/${f.path}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : (await r.body?.cancel(), null); }, "the live address");
        await step(95, "All live files checked", `All ${job.to_files.files.length} files were loaded from the live address and are correct.`);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message === "lease_lost") return;               // another worker has taken over
      const error = e instanceof Problem ? message : `A step could not be completed: ${message.slice(0, 200)}`;
      if (switched) return await restore(job, error);
      return void await rpc("software_worker_finish", { p_id: job.id, p_lease: job.lease, p_ok: false, p_error: error });
    }
    await rpc("software_worker_finish", { p_id: job.id, p_lease: job.lease, p_ok: true });
  }

  /** Everything that is waiting now. The three apps do not wait for each other. */
  return async function run() {
    const jobs: Job[] = [];
    for (let j = await rpc("software_worker_claim", {}); j && jobs.length < 3; j = jobs.length < 3 ? await rpc("software_worker_claim", {}) : null) jobs.push(j);
    await Promise.all(jobs.map((j) => runOne(j).catch((e) => console.error("software update", j.id, e instanceof Error ? e.message : e))));
    return jobs.length;
  };
}
