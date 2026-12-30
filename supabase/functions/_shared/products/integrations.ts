// Live checks for the projects linked to a RADX product. Read-only: totals and states, never rows, file names or keys.
export type Link = { id: string; kind: "database" | "storage" | "hosting"; provider: "supabase" | "vercel" | "other"; project_ref: string | null; team: string | null };
export type Check = { id: string; status: "ok" | "down" | "paused" | "unknown"; latency_ms: number | null; usage?: Record<string, unknown>; deployment?: Record<string, unknown>; missing?: string; error?: string };
type Deps = {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  ownRef: string; ownUsage: () => Promise<Record<string, unknown>>;
  supabaseToken?: string; vercelToken?: string;
};

// The same totals as product_internal_usage() in the database, for a project that is not our own.
export const USAGE_SQL = `select pg_database_size(current_database()) as database_bytes, current_setting('server_version') as version,
 (select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog','information_schema','auth','storage','realtime','vault','extensions','graphql','cron','net','supabase_migrations','supabase_functions')) as tables,
 (select count(*) from storage.buckets) as buckets, (select count(*) from storage.objects) as files,
 (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects) as file_bytes`;

const why = (e: unknown) => (e instanceof Error ? e.name === "AbortError" ? "No answer in time" : e.message : "Check failed").slice(0, 160);

async function supabaseProject(ref: string, d: Deps): Promise<Omit<Check, "id">> {
  const started = performance.now();
  let out: Omit<Check, "id">;
  try {
    // Without a key the project answers 401. That is enough to know that it is running; a paused project answers 540.
    const res = await d.fetch(`https://${ref}.supabase.co/auth/v1/health`);
    await res.body?.cancel();
    out = { status: res.status === 540 ? "paused" : res.status < 500 ? "ok" : "down", latency_ms: Math.round(performance.now() - started) };
    if (out.status === "down") out.error = `HTTP ${res.status}`;
  } catch (e) { out = { status: "down", latency_ms: null, error: why(e) }; }
  if (out.status !== "ok") return out;
  try {
    if (ref === d.ownRef) return { ...out, usage: await d.ownUsage() };
    if (!d.supabaseToken) return { ...out, missing: "SUPABASE_MANAGEMENT_TOKEN" };
    const res = await d.fetch(`https://api.supabase.com/v1/projects/${ref}/database/query/read-only`, {
      method: "POST", headers: { Authorization: `Bearer ${d.supabaseToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ query: USAGE_SQL }),
    });
    if (!res.ok) { await res.body?.cancel(); return { ...out, error: `Sizes could not be read: Supabase answered HTTP ${res.status}` }; }
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? { ...out, usage: rows[0] } : { ...out, error: "Sizes could not be read" };
  } catch (e) { return { ...out, error: `Sizes could not be read: ${why(e)}` }; }
}

async function site(link: Link, appUrl: string | null, d: Deps): Promise<Omit<Check, "id">> {
  let out: Omit<Check, "id"> = { status: "unknown", latency_ms: null };
  if (appUrl) {
    const started = performance.now();
    try {
      const res = await d.fetch(appUrl);
      await res.body?.cancel();
      out = { status: res.ok ? "ok" : "down", latency_ms: Math.round(performance.now() - started), ...(res.ok ? {} : { error: `HTTP ${res.status}` }) };
    } catch (e) { out = { status: "down", latency_ms: null, error: why(e) }; }
  }
  if (link.provider !== "vercel" || !link.project_ref || !link.team) return out;
  if (!d.vercelToken) return { ...out, missing: "VERCEL_API_TOKEN" };
  try {
    const res = await d.fetch(`https://api.vercel.com/v6/deployments?app=${encodeURIComponent(link.project_ref)}&slug=${encodeURIComponent(link.team)}&target=production&limit=1`, { headers: { Authorization: `Bearer ${d.vercelToken}` } });
    if (!res.ok) { await res.body?.cancel(); return { ...out, error: out.error ?? `Vercel answered HTTP ${res.status}` }; }
    const x = (await res.json()).deployments?.[0];
    return { ...out, deployment: x ? { state: x.state ?? x.readyState, created: x.created, commit: x.meta?.githubCommitSha?.slice(0, 7) ?? null } : { state: null } };
  } catch (e) { return { ...out, error: out.error ?? why(e) }; }
}

export async function checkLinks(links: Link[], appUrl: string | null, d: Deps): Promise<Check[]> {
  // The database and the storage of a product are usually one project: ask it once.
  const projects = new Map<string, Promise<Omit<Check, "id">>>();
  return await Promise.all(links.map(async (l): Promise<Check> => {
    if (l.kind === "hosting") return { id: l.id, ...await site(l, appUrl, d) };
    if (l.provider !== "supabase" || !l.project_ref || !/^[a-z0-9]{20}$/.test(l.project_ref)) return { id: l.id, status: "unknown", latency_ms: null };
    if (!projects.has(l.project_ref)) projects.set(l.project_ref, supabaseProject(l.project_ref, d));
    return { id: l.id, ...await projects.get(l.project_ref)! };
  }));
}
