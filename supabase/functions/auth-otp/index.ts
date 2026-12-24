import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { handleOtp, type OtpDeps } from "./handler.ts";

// Deploy with verify_jwt OFF: confirming a new email happens before there is a session. The handler checks callers itself.
// Secrets: RESEND_API_KEY and RADX_EMAIL_FROM (the same ones the Control Center uses).
const url = Deno.env.get("SUPABASE_URL") ?? "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve((req) => {
  const service = createClient(url, serviceKey, options);
  const deps: OtpDeps = {
    hashKey: serviceKey,
    mail: { key: Deno.env.get("RESEND_API_KEY") ?? "", from: Deno.env.get("RADX_EMAIL_FROM") ?? "" },
    fetcher: fetch,
    rpc: async (name, args) => {
      const { data, error } = await service.rpc(name, args);
      if (error) throw new Error(`${name}: ${error.message}`);
      return data;
    },
    userFromToken: async (token) => (await service.auth.getUser(token)).data?.user ?? null,
    userById: async (id) => (await service.auth.admin.getUserById(id)).data?.user ?? null,
    // Supabase only answers "email_not_confirmed" when the password is right.
    passwordProvesUnconfirmed: async (email, password) =>
      (await createClient(url, anon, options).auth.signInWithPassword({ email, password })).error?.code === "email_not_confirmed",
    confirmEmail: async (id) => {
      const { error } = await service.auth.admin.updateUserById(id, { email_confirm: true });
      if (error) throw new Error(`confirm email: ${error.message}`);
    },
  };
  return handleOtp(req, deps);
});
