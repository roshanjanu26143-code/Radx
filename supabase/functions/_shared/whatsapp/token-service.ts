// whatsapp-token-service: Meta authorization-code exchange, token validation and encrypted storage.
// Tokens are encrypted with AES-256-GCM using WHATSAPP_TOKEN_ENCRYPTION_KEY (32 random bytes, base64) before they
// are written to public.whatsapp_credentials. The key lives only in Edge Function secrets, never in the database.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { graph, MetaApiError } from "./graph.ts";

const KEY_VERSION = Number(Deno.env.get("WHATSAPP_TOKEN_KEY_VERSION") || "1");

function b64(bytes: Uint8Array): string { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
function unb64(s: string): Uint8Array<ArrayBuffer> { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }

let cachedKey: CryptoKey | null = null;
async function encryptionKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const raw = Deno.env.get("WHATSAPP_TOKEN_ENCRYPTION_KEY");
  if (!raw) throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY is not configured");
  const bytes = unb64(raw);
  if (bytes.length !== 32) throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY must be 32 bytes (base64)");
  cachedKey = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  return cachedKey;
}

/** Associated data binds a ciphertext to its school + type, so a row copied to another school will not decrypt. */
const aad = (schoolId: string, type: string) => new TextEncoder().encode(`radx-whatsapp:${schoolId}:${type}`);

export async function encryptSecret(plain: string, schoolId: string, type: string): Promise<{ ciphertext: string; iv: string; key_version: number }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(schoolId, type) }, await encryptionKey(), new TextEncoder().encode(plain));
  return { ciphertext: b64(new Uint8Array(ct)), iv: b64(iv), key_version: KEY_VERSION };
}

export async function decryptSecret(ciphertext: string, iv: string, schoolId: string, type: string): Promise<string> {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: aad(schoolId, type) }, await encryptionKey(), unb64(ciphertext));
  return new TextDecoder().decode(pt);
}

export function metaAppConfig() {
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  const configId = Deno.env.get("META_EMBEDDED_SIGNUP_CONFIG_ID");
  return { appId, appSecret, configId, ready: !!(appId && appSecret && configId && Deno.env.get("WHATSAPP_TOKEN_ENCRYPTION_KEY")) };
}

/** Step 7a: exchange the Embedded Signup code for a business integration system user token (server to server). */
export async function exchangeCode(code: string): Promise<{ access_token: string; expires_in?: number }> {
  const { appId, appSecret } = metaAppConfig();
  if (!appId || !appSecret) throw new Error("Meta app credentials are not configured on the server");
  return await graph("oauth/access_token", { query: { client_id: appId, client_secret: appSecret, code } });
}

/** Validates that the token belongs to OUR app and grants WhatsApp access to the claimed WABA. */
export async function inspectToken(token: string): Promise<{ scopes: string[]; wabaIds: string[]; expiresAt: string | null }> {
  const { appId, appSecret } = metaAppConfig();
  const res: any = await graph("debug_token", { query: { input_token: token, access_token: `${appId}|${appSecret}` } });
  const d = res?.data || {};
  if (!d.is_valid) throw new MetaApiError("Meta reports this authorization as invalid", "190", null, 400);
  if (String(d.app_id) !== String(appId)) throw new Error("Authorization was issued to a different Meta app");
  const granular: any[] = d.granular_scopes || [];
  const wabaIds = new Set<string>();
  for (const g of granular) {
    if (g.scope === "whatsapp_business_management" || g.scope === "whatsapp_business_messaging") for (const id of g.target_ids || []) wabaIds.add(String(id));
  }
  const expires = Number(d.expires_at || 0);
  return { scopes: d.scopes || [], wabaIds: [...wabaIds], expiresAt: expires > 0 ? new Date(expires * 1000).toISOString() : null };
}

export async function storeCredential(db: SupabaseClient, p: { schoolId: string; connectionId: string; businessAccountId: string | null; type: "business_token" | "registration_pin"; secret: string; scopes?: string[]; expiresAt?: string | null }) {
  const enc = await encryptSecret(p.secret, p.schoolId, p.type);
  // Old credential of the same type is deleted (crypto-shredded), then the new one inserted.
  const del = await db.from("whatsapp_credentials").delete().eq("school_id", p.schoolId).eq("credential_type", p.type);
  if (del.error) throw new Error("Could not rotate credential: " + del.error.message);
  const ins = await db.from("whatsapp_credentials").insert({
    school_id: p.schoolId, connection_id: p.connectionId, business_account_id: p.businessAccountId, credential_type: p.type,
    ciphertext: enc.ciphertext, iv: enc.iv, key_version: enc.key_version, scopes: p.scopes || [], expires_at: p.expiresAt || null,
  });
  if (ins.error) throw new Error("Could not store credential: " + ins.error.message);
}

export async function loadToken(db: SupabaseClient, schoolId: string): Promise<string | null> {
  const { data, error } = await db.from("whatsapp_credentials").select("ciphertext,iv,expires_at")
    .eq("school_id", schoolId).eq("credential_type", "business_token").is("revoked_at", null).maybeSingle();
  if (error) throw new Error("Could not load credential");
  if (!data) return null;
  if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) return null;
  return await decryptSecret(data.ciphertext, data.iv, schoolId, "business_token");
}

export async function revokeCredentials(db: SupabaseClient, schoolId: string) {
  await db.from("whatsapp_credentials").delete().eq("school_id", schoolId);
}
