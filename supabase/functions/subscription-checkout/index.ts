import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { handleCheckout } from "../_shared/billing/checkout.ts";
import { owesSignInCode } from "../_shared/sign-in-code.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "", anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "", serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(url, serviceKey, options);

Deno.serve((req) => handleCheckout(req, {
  env: Deno.env, fetcher: fetch, service,
  userId: async (authorization) => {
    const caller = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
    const { data } = await caller.auth.getUser();
    return data?.user && !(await owesSignInCode(caller)) ? data.user.id : null;
  },
}));
