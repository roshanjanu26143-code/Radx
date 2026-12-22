// Deployed with verify_jwt = false: Razorpay does not send a Supabase JWT, the handler checks Razorpay's signature instead.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handleWebhook } from "../_shared/billing/webhook.ts";

const service = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve((req) => handleWebhook(req, service, Deno.env));
