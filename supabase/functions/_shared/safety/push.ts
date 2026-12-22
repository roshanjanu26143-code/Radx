import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// Same key pair as parent notifications (school_push_vapid_keys, key_id 'radx-global'), created on first use.
const fromB64Url = (v: string) => Uint8Array.from(atob(v.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - v.length % 4) % 4)), (c) => c.charCodeAt(0));
const toB64Url = (v: Uint8Array) => btoa(String.fromCharCode(...v)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

export async function vapidKeys(db: SupabaseClient): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => (await db.from("school_push_vapid_keys").select("public_key,private_key").eq("key_id", "radx-global").maybeSingle()).data;
  let row = await read();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const point = new Uint8Array(65);
    point[0] = 4; point.set(fromB64Url(jwk.x!), 1); point.set(fromB64Url(jwk.y!), 33);
    await db.from("school_push_vapid_keys").insert({ key_id: "radx-global", public_key: toB64Url(point), private_key: jwk.d });
    row = await read();   // another request may have been first
  }
  if (!row) throw new Error("Browser notifications are not available");
  return { publicKey: row.public_key, privateKey: row.private_key };
}
