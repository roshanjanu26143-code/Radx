import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { randomToken, serviceClient, sha256Hex } from "../_shared/sms/http.ts";

// The only door between a school's safety gateway and Acadamix. Deploy with verify_jwt = false: a gateway is not a user.
// It signs in with its own key (Authorization: Bearer), created once when it is paired. Only the hash is stored.
// The database decides everything from that hash: which school, which cameras, which plan. Nothing sent by the gateway
// about its school is trusted. No CORS headers: browsers have no business here.

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const MAX_BODY = 700_000;   // one live picture (400 KB) in base64 plus a little
const DENIED = ["gateway_unauthorised", "school_suspended", "pairing_code_invalid", "camera_not_on_gateway", "incident_not_found"];

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const text = await req.text();
  if (text.length > MAX_BODY) return reply({ error: "too_large" }, 413);
  let body: Record<string, any>;
  try { body = JSON.parse(text); } catch { return reply({ error: "bad_request" }, 400); }
  if (!body || typeof body !== "object") return reply({ error: "bad_request" }, 400);

  const db = serviceClient();
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  };
  try {
    if (body.action === "pair") {
      const code = String(body.code ?? "").trim().toUpperCase();
      const key = String(body.public_key ?? "");
      if (!/^[0-9A-F]{5}(-[0-9A-F]{5}){3}$/.test(code)) return reply({ error: "pairing_code_invalid" }, 401);
      try {
        const der = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
        const k = await crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, true, ["encrypt"]);
        if ((k.algorithm as RsaHashedKeyAlgorithm).modulusLength < 2048) throw new Error("short");
      } catch { return reply({ error: "bad_public_key" }, 400); }
      const token = randomToken(32);
      const paired = await call("safety_gw_pair", { p_code_hash: await sha256Hex(code), p_token_hash: await sha256Hex(token), p_public_key: key, p_version: String(body.version ?? "") });
      return reply({ ...paired, token });
    }

    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!/^[0-9a-f]{64}$/.test(token)) return reply({ error: "gateway_unauthorised" }, 401);
    const p_token_hash = await sha256Hex(token);
    switch (body.action) {
      case "config": return reply(await call("safety_gw_config", { p_token_hash }));
      case "heartbeat": return reply(await call("safety_gw_heartbeat", { p_token_hash, p_report: body.report ?? {} }));
      case "event": return reply(await call("safety_gw_event", { p_token_hash, p_event: body.event ?? {} }));
      case "frame": return reply({ watched: await call("safety_gw_frame", { p_token_hash, p_camera_id: body.camera_id, p_jpeg: body.jpeg }) });
      case "command_done": await call("safety_gw_command_done", { p_token_hash, p_command_id: body.id, p_result: body.result ?? {} }); return reply({ ok: true });
      case "evidence": {
        const slot = await call("safety_gw_evidence", { p_token_hash, p_incident_id: body.incident_id, p_mime: body.mime, p_bytes: body.bytes, p_sha256: body.sha256 ?? null });
        if (slot.refused) return reply(slot);
        const { data, error } = await db.storage.from("safety-evidence").createSignedUploadUrl(slot.path);
        if (error || !data) throw new Error("storage_unavailable");
        return reply({ id: slot.id, upload_url: data.signedUrl });
      }
      case "evidence_done": await call("safety_gw_evidence_done", { p_token_hash, p_evidence_id: body.id }); return reply({ ok: true });
      default: return reply({ error: "unknown_action" }, 400);
    }
  } catch (e) {
    const code = String((e as Error).message ?? "");
    if (DENIED.includes(code)) return reply({ error: code }, 401);
    console.error("safety-gateway", String(body.action).slice(0, 20), code.slice(0, 200));
    // 4xx tells the gateway to drop the item, 5xx to keep it and try again
    return /too old|Unknown detection|Confidence is missing|not_a_jpeg|violates|invalid input/.test(code) ? reply({ error: "rejected" }, 422) : reply({ error: "server_error" }, 500);
  }
});
