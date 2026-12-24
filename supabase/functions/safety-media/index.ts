import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { callerClient, corsHeaders, json, serviceClient } from "../_shared/sms/http.ts";
import { vapidKeys } from "../_shared/safety/push.ts";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../_shared/sign-in-code.ts";

// For signed-in staff: opens one evidence file, or gives the public key a browser needs to turn on notifications.
// The permission check and the access record happen in the database, with the viewer's own sign-in, before any link is made.
const LINK_SECONDS = 60;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const auth = req.headers.get("authorization") ?? "";
  const user = callerClient(auth);
  const { data: who } = await user.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!who?.user) return json({ error: "Please sign in again." }, 401);
  if (await owesSignInCode(user)) return json({ error: SIGN_IN_CODE_NEEDED }, 403);
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  try {
    if (body.action === "evidence") {
      const { data: path, error } = await user.rpc("safety_open_evidence", { p_school_id: body.school_id, p_evidence_id: body.evidence_id });
      if (error || !path) return json({ error: error?.message ?? "This evidence is not available" }, 403);
      const { data, error: signError } = await serviceClient().storage.from("safety-evidence").createSignedUrl(path, LINK_SECONDS);
      if (signError || !data) return json({ error: "The file could not be opened." }, 502);
      return json({ url: data.signedUrl, seconds: LINK_SECONDS });
    }
    if (body.action === "push_key") return json({ public_key: (await vapidKeys(serviceClient())).publicKey });
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("safety-media", (e as Error).message);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
});
