// Public release API used by the RADX website and by installed copies of RADX Acadamix.
// It returns published content only. Installers stay in a private bucket: a download is a link that works for two minutes.
//   GET  /content                                 website content, plans and published releases
//   GET  /download/<product>/<release id|latest>  checks the release, then redirects to the installer (?source=app)
//   GET  /update/<product>/<installed version>    what an installed app should know (?channel=beta&first=1, x-radx-tester)
//   GET  /manifest/<product>/<installed version>  the same update in the format of the Tauri updater, or 204
//   POST /installed/<product>/<kind of device>   one more device has the web app (no name, no identifier)
//   POST /contact                                 message from the website form
export type Deps = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message: string } | null }>;
  signedUrl: (path: string, fileName: string) => Promise<string | null>;
  baseUrl: string; // public address of this function
  salt: () => Promise<string>;
};
const MESSAGES: Record<string, string> = {
  no_stable_release: "There is no Stable release yet.", not_found: "This version is not available.", withdrawn: "This version was withdrawn by RADX and can no longer be downloaded.",
  file_unavailable: "The installer is not available right now.", storage_error: "The installer is not available right now. Try again in a few minutes.",
  invalid_request: "This download link is not valid.", unknown_product: "This product does not exist.", rate_limited: "Too many requests. Wait a minute and try again.",
};
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-radx-tester", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });

export function handler(deps: Deps) {
  // The address is only used to count requests, as a scrambled code that changes every day.
  const allowed = async (req: Request, name: string, limit: number, seconds: number, who?: string) => {
    const ip = who ?? (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const raw = new TextEncoder().encode(`${await deps.salt()}|${new Date().toISOString().slice(0, 10)}|${ip}`);
    const code = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw))).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data, error } = await deps.rpc("platform_rate_hit", { p_bucket: `site-${name}:${code}`, p_limit: limit, p_window_seconds: seconds });
    return !error && data !== false;
  };

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const [route = "", product = "", id = "", rest] = url.pathname.replace(/^.*?\/radx-site(?=\/|$)/, "").split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return ""; } });
    try {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (req.method === "POST" && route === "contact" && !product) return await contact(req);
      if (req.method === "POST" && route === "installed" && product && id && rest === undefined) {
        // A whole school can share one address, so the limit for one address is wide. The second limit is for everybody together.
        if (!(await allowed(req, "installed", 100, 3600)) || !(await allowed(req, "installed-all", 3000, 3600, "all"))) return json({ error: "rate_limited", message: MESSAGES.rate_limited }, 429, cors);
        const { data, error } = await deps.rpc("release_record_install", { p_product: product, p_platform: id });
        if (error) throw new Error(error.message);
        return data ? json({ ok: true }, 200, cors) : json({ error: "invalid_request" }, 400, cors);
      }
      if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
      if (rest !== undefined) return json({ error: "not_found" }, 404);

      if (route === "content" && !product) {
        const { data, error } = await deps.rpc("website_public");
        if (error) throw new Error(error.message);
        return json(data, 200, { "Cache-Control": "public, max-age=30" });
      }

      if (route === "download" && product && id) {
        const source = url.searchParams.get("source") === "app" ? "app" : "website";
        const fail = async (code: string, status: number) => {
          // People arrive here from a link, so send them back to the website with the reason when its address is known.
          if (source === "website" && (req.headers.get("accept") ?? "").includes("text/html")) {
            const { data } = await deps.rpc("website_public");
            const site = data?.settings?.site_url;
            if (site) return new Response(null, { status: 302, headers: { Location: `${site}/download?problem=${code}`, "Cache-Control": "no-store" } });
          }
          return json({ error: code, message: MESSAGES[code] ?? MESSAGES.not_found }, status);
        };
        if (!(await allowed(req, "download", 20, 600))) return await fail("rate_limited", 429);
        const { data, error } = await deps.rpc("release_resolve_download", { p_product: product, p_release: id, p_source: source, p_tester: req.headers.get("x-radx-tester") });
        if (error) throw new Error(error.message);
        if (!data.ok) return await fail(data.code, data.code === "invalid_request" ? 400 : data.code === "withdrawn" ? 410 : 404);
        const link = await deps.signedUrl(data.path, data.file_name);
        if (req.method === "GET") await deps.rpc("release_record_download", { p_product_id: data.product_id, p_version: data.version, p_channel: data.channel, p_source: source, p_ok: Boolean(link) });
        if (!link) return await fail("storage_error", 503);
        return new Response(null, { status: 302, headers: { Location: link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
      }

      if ((route === "update" || route === "manifest") && product && id) {
        if (!(await allowed(req, "update", 60, 600))) return json({ error: "rate_limited", message: MESSAGES.rate_limited }, 429, cors);
        const { data, error } = await deps.rpc("release_update_check", { p_product: product, p_version: id, p_channel: url.searchParams.get("channel") ?? "stable", p_tester: req.headers.get("x-radx-tester"), p_first_today: route === "update" && url.searchParams.get("first") === "1" });
        if (error) throw new Error(error.message);
        if (!data.ok) return json({ error: data.code }, 400, cors);
        if (route === "update") { if (data.update) delete data.update.signature; return json(data, 200, cors); }
        const u = data.update;
        if (!u) return new Response(null, { status: 204, headers: cors });
        return json({ version: u.version, url: `${deps.baseUrl}/download/${product}/${u.id}?source=app`, signature: u.signature, pub_date: u.published_at, notes: u.summary, sha256: u.sha256, signed: u.signed, publisher: u.publisher }, 200, cors);
      }
      return json({ error: "not_found" }, 404);
    } catch (e) {
      console.error("radx-site", route, e instanceof Error ? e.message : e);
      return json({ error: "server_error", message: "The RADX server could not answer. Try again in a minute." }, 500, route === "update" || route === "manifest" || route === "installed" ? cors : {});
    }
  };

  async function contact(req: Request) {
    const raw = await req.text();
    if (raw.length > 12_000) return json({ error: "too_long" }, 413);
    let b: Record<string, unknown>;
    try { b = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
    const s = (k: string) => (typeof b?.[k] === "string" ? b[k] as string : "");
    // The website passes a code for the visitor. It can be left out or invented, so there is also a limit for everybody together.
    if (!(await allowed(req, "contact", 5, 3600, s("visitor") || undefined)) || !(await allowed(req, "contact-all", 60, 3600, "all"))) return json({ error: "rate_limited", message: MESSAGES.rate_limited }, 429);
    const { data, error } = await deps.rpc("website_contact", { p_name: s("name"), p_email: s("email"), p_topic: s("topic").slice(0, 60), p_message: s("message") });
    if (error?.message === "invalid_message") return json({ error: "invalid_message", message: "Enter your name, a valid email address and a message of at least 10 characters." }, 400);
    if (error?.message === "contact_closed") return json({ error: "contact_closed", message: "The contact form is closed at the moment." }, 403);
    if (error) throw new Error(error.message);
    return json({ ok: true, reference: data });
  }
}
