// A small local stand-in for Supabase (sign-in, REST through real PostgREST, storage, the three real edge functions),
// used only for end-to-end tests. Run through e2e/up.sh. NOT for production.
const env = (k: string) => Deno.env.get(k)!;
const SECRET = env("JWT_SECRET"), REST = env("REST_URL"), FN = JSON.parse(env("FUNCTIONS")) as Record<string, string>, FILES = env("FILES"), SELF = env("SELF");
const users = JSON.parse(env("USERS")) as Record<string, string>;   // email -> id
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const enc = new TextEncoder();
const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const sign = async (claims: unknown) => { const m = `${b64(enc.encode('{"alg":"HS256","typ":"JWT"}'))}.${b64(enc.encode(JSON.stringify(claims)))}`; return `${m}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(m))))}`; };
const read = async (t: string) => {
  try {
    const [h, p, s] = t.split("."); const raw = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    if (!await crypto.subtle.verify("HMAC", key, raw, enc.encode(`${h}.${p}`))) return null;
    const c = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))); return c.exp > Date.now() / 1000 ? c : null;
  } catch { return null; }
};
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "*" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const bearer = (r: Request) => (r.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
const psql = async (sql: string) => { const o = await new Deno.Command("psql", { args: ["-d", env("DB"), "-qAtc", sql] }).output(); if (!o.success) console.error(new TextDecoder().decode(o.stderr)); };
const lit = (v: string) => `'${v.replaceAll("'", "''")}'`;
const asUser = async (sub: string, sql: string) => { const o = await new Deno.Command("psql", { args: ["-d", env("DB"), "-v", "ON_ERROR_STOP=1", "-qAt", "-c", "set role authenticated", "-c", `select set_config('request.jwt.claims', ${lit(JSON.stringify({ sub, role: "authenticated", aal: "aal2" }))}, false)`, "-c", sql] }).output(); return { ok: o.success, text: new TextDecoder().decode(o.stdout).trim().split("\n").pop() ?? "" }; };
const seen = async (sub: string | undefined, bucket: string, name: string) => !!sub && (await asUser(sub, `select count(*) from storage.objects where bucket_id=${lit(bucket)} and name=${lit(name)}`)).text === "1";
const userObj = (id: string, email: string) => ({ id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, identities: [], created_at: "2026-01-01T00:00:00Z", email_confirmed_at: "2026-01-01T00:00:00Z" });

Deno.serve({ port: Number(new URL(SELF).port), hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url), p = u.pathname;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (p === "/auth/v1/token") {
    const b = await req.json(); const email = b.email ?? (await read(b.refresh_token))?.email; const id = users[email];
    if (!id || (b.email && b.password !== "test-password")) return json({ error: "invalid_grant", error_description: "Invalid login credentials" }, 400);
    const exp = Math.floor(Date.now() / 1000) + 3600, access_token = await sign({ sub: id, email, role: "authenticated", aal: "aal2", exp });
    return json({ access_token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: access_token, user: userObj(id, email) });
  }
  if (p === "/auth/v1/user") { const c = await read(bearer(req)); return c?.sub ? json(userObj(c.sub, c.email)) : json({ msg: "invalid" }, 401); }
  if (p.startsWith("/auth/v1/")) return json({});
  if (p.startsWith("/rest/v1/")) {
    const h = new Headers(req.headers); h.delete("host"); if (!h.get("authorization")) h.set("authorization", `Bearer ${h.get("apikey")}`);
    const r = await fetch(REST + p.slice(8) + u.search, { method: req.method, headers: h, body: req.body });
    const out = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) out.set(k, v);
    return new Response(r.body, { status: r.status, headers: out });
  }
  if (p.startsWith("/functions/v1/")) {
    const to = FN[p.split("/")[3]]; if (!to) return json({ error: "not found" }, 404);
    const r = await fetch(to, { method: req.method, headers: req.headers, body: req.body });
    return new Response(r.body, { status: r.status, headers: r.headers });
  }
  if (p.startsWith("/storage/v1/object/")) {
    const rest = p.slice("/storage/v1/object/".length), svc = (await read(bearer(req)))?.role === "service_role";
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^upload\/sign\/(.+)$/))) {
      if (req.method === "POST") return svc ? json({ url: `/object/upload/sign/${m[1]}?token=${await sign({ up: m[1], exp: Date.now() / 1000 + 7200 })}` }) : json({ error: "denied" }, 403);
      if ((await read(u.searchParams.get("token") ?? ""))?.up !== m[1]) return json({ error: "denied" }, 403);
      const body = new Uint8Array(await req.arrayBuffer()), file = `${FILES}/${m[1].replaceAll("/", "_")}`; await Deno.writeFile(file, body);
      const [bucket, ...name] = m[1].split("/");
      await psql(`insert into storage.objects(bucket_id,name,metadata) values ('${bucket}','${name.join("/")}','{"size":${body.length}}')`);
      return json({ Key: m[1] });
    }
    if ((m = rest.match(/^sign\/([^/]+\/.+)$/))) {
      if (req.method === "POST") {
        const { expiresIn } = await req.json(), [bucket, ...name] = m[1].split("/");
        return svc || await seen((await read(bearer(req)))?.sub, bucket, name.join("/")) ? json({ signedURL: `/object/sign/${m[1]}?token=${await sign({ get: m[1], exp: Date.now() / 1000 + expiresIn })}` }) : json({ error: "denied" }, 403);
      }
      if ((await read(u.searchParams.get("token") ?? ""))?.get !== m[1]) return json({ error: "denied" }, 403);
      return new Response(await Deno.readFile(`${FILES}/${m[1].replaceAll("/", "_")}`), { headers: { ...cors, "Content-Type": m[1].endsWith("mp4") ? "video/mp4" : "image/jpeg" } });
    }
    // A signed-in user: the real storage policies of the database decide.
    const user = await read(bearer(req));
    if (user?.sub && req.method === "POST") {
      if ((m = rest.match(/^sign\/([^/]+)$/))) {
        const b = await req.json(); const out = [];
        for (const path of b.paths as string[]) out.push(await seen(user.sub, m[1], path) ? { path, signedURL: `/object/sign/${m[1]}/${path}?token=${await sign({ get: `${m[1]}/${path}`, exp: Date.now() / 1000 + b.expiresIn })}`, error: null } : { path, signedURL: null, error: "not found" });
        return json(out);
      }
      if (!rest.startsWith("sign/")) {
        const [bucket, ...parts] = rest.split("/"), name = parts.join("/"), type = req.headers.get("content-type") ?? "";
        let body = new Uint8Array(await req.arrayBuffer());
        if (type.includes("form-data")) {   // the file is the last part, and its name is empty, which formData() drops
          const text = new TextDecoder("latin1").decode(body), edge = "\r\n--" + type.split("boundary=")[1], end = text.lastIndexOf(edge), part = text.lastIndexOf(edge, end - 1);
          body = body.slice(text.indexOf("\r\n\r\n", part) + 4, end);
        }
        if (!(await asUser(user.sub, `insert into storage.objects(bucket_id,name,metadata) values (${lit(bucket)},${lit(name)},'{"size":${body.length}}')`)).ok) return json({ statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" }, 403);
        await Deno.writeFile(`${FILES}/${rest.replaceAll("/", "_")}`, body); return json({ Key: rest, Id: name });
      }
    }
    if (req.method === "DELETE" && svc) {
      for (const x of (await req.json()).prefixes) { await Deno.remove(`${FILES}/${rest}_${x.replaceAll("/", "_")}`).catch(() => {}); await psql(`delete from storage.objects where bucket_id='${rest}' and name='${x}'`); }
      return json([]);
    }
    return json({ error: "not found" }, 404);
  }
  return json({ error: "not found" }, 404);
});
