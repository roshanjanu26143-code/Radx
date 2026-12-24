import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../sign-in-code.ts";

// The RADX Acadamix Windows app runs its own copy of the pages under this address.
const DESKTOP_ORIGIN = "https://tauri.localhost";
const ALLOWED_ORIGINS = (Deno.env.get("RADX_ALLOWED_ORIGINS") || "https://radx-os.vercel.app,http://localhost:5173")
  .split(",").map(s => s.trim()).filter(Boolean);

export function corsFor(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.includes(origin) || origin === DESKTOP_ORIGIN || /^https:\/\/radx-os(-[a-z0-9-]+)?\.vercel\.app$/.test(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

export function jsonResponse(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsFor(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server configuration missing");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type AdminCaller = { userId: string; email: string | null; schoolId: string };

/**
 * Resolves the caller from their Supabase session and confirms they are the Admin of the requested school.
 * The school id in the request body is only a selector: access comes from school_tenants.admin_user_id = caller.
 */
export async function requireSchoolAdmin(req: Request, db: SupabaseClient, requestedSchoolId: unknown): Promise<AdminCaller | Response> {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return jsonResponse(req, { error: "Sign in as the school Admin first." }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await caller.auth.getUser();
  if (error || !user) return jsonResponse(req, { error: "Your session is invalid or expired. Sign in again." }, 401);
  if (await owesSignInCode(caller)) return jsonResponse(req, { error: SIGN_IN_CODE_NEEDED }, 403);
  const schoolId = typeof requestedSchoolId === "string" ? requestedSchoolId.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_-]{2,40}$/.test(schoolId)) return jsonResponse(req, { error: "School ID is required." }, 400);
  const { data: school, error: schoolError } = await db.from("school_tenants").select("school_id,admin_user_id").eq("school_id", schoolId).maybeSingle();
  if (schoolError) return jsonResponse(req, { error: "Could not verify the school." }, 500);
  if (!school || school.admin_user_id !== user.id) return jsonResponse(req, { error: "Only this school's Admin can manage WhatsApp Business." }, 403);
  return { userId: user.id, email: user.email ?? null, schoolId };
}

export async function audit(db: SupabaseClient, c: AdminCaller | { schoolId: string; userId?: null; email?: null }, action: string, details: Record<string, unknown> = {}, result: "success" | "failure" | "pending" = "success") {
  await db.from("school_audit_logs").insert({
    school_id: c.schoolId, actor_user_id: c.userId ?? null, actor_email: c.email ?? null, action, module: "WhatsApp Business",
    entity_type: "whatsapp_connection", entity_id: c.schoolId, details, result,
  });
}

/** Simple per-admin rate limit using the append-only audit log (max N WhatsApp admin actions per minute). */
export async function rateLimited(db: SupabaseClient, c: AdminCaller, perMinute = 20): Promise<boolean> {
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await db.from("school_audit_logs").select("id", { count: "exact", head: true })
    .eq("school_id", c.schoolId).eq("actor_user_id", c.userId).eq("module", "WhatsApp Business").gte("created_at", since);
  return (count || 0) >= perMinute;
}
