// Public release API of the RADX website and the RADX Acadamix desktop app. Deploy with verify_jwt = false: it has no
// sign-in and returns published information only. The routes are described in _shared/releases/site.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handler } from "../_shared/releases/site.ts";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false, autoRefreshToken: false } });
let salt = "";

Deno.serve(handler({
  rpc: async (fn, args = {}) => await db.rpc(fn, args),
  signedUrl: async (path, fileName) => (await db.storage.from("radx-releases").createSignedUrl(path, 120, { download: fileName })).data?.signedUrl ?? null,
  baseUrl: `${Deno.env.get("RADX_PUBLIC_FUNCTIONS_URL") ?? `${URL_}/functions/v1`}/radx-site`,
  salt: async () => (salt ||= (await db.rpc("platform_internal_secrets")).data?.cron ?? ""),
}));
