// Caller resolution. The school id in a request is only a selector: membership, role and
// AI capabilities are re-derived on the server from the verified JWT (private.ai_access).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AiError } from "./http.ts";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../sign-in-code.ts";

export type Capability =
  | "school_info" | "student_analytics" | "attendance" | "academic_performance" | "examination" | "timetable"
  | "people" | "fee_analysis" | "transport" | "seating" | "reports" | "documents" | "workflows" | "registrations";

export type Access = {
  member: boolean;
  is_admin: boolean;
  role: string;
  pages: string[];
  school_status: "inactive" | "active" | "paused" | "suspended";
  service_enabled: boolean;
  role_enabled: boolean;
  capabilities: Capability[];
  retention_days: number;
  allowed: boolean;
  reason: string | null;
};

export type Caller = {
  userId: string;
  email: string | null;
  schoolId: string;
  schoolName: string;
  access: Access;
  /** Client bound to the caller's JWT: every school-data read goes through existing RLS. */
  userDb: SupabaseClient;
  /** Service client: AI tables only, always filtered by the verified schoolId. */
  serviceDb: SupabaseClient;
};

const SCHOOL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,40}$/;

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new AiError("service_unavailable", "The AI service is not configured on the server.", 503);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function resolveCaller(req: Request, requestedSchoolId: unknown, options: { requireAllowed?: boolean; requireAdmin?: boolean } = {}): Promise<Caller> {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new AiError("not_signed_in", "Sign in to Acadamix first.", 401);
  const schoolId = typeof requestedSchoolId === "string" ? requestedSchoolId.trim() : "";
  if (!SCHOOL_ID.test(schoolId)) throw new AiError("invalid_request", "A valid school is required.", 400);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) throw new AiError("service_unavailable", "The AI service is not configured on the server.", 503);
  const userDb = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error } = await userDb.auth.getUser();
  if (error || !user) throw new AiError("not_signed_in", "Your session has expired. Sign in again.", 401);
  if (await owesSignInCode(userDb)) throw new AiError("not_signed_in", SIGN_IN_CODE_NEEDED, 403);

  const serviceDb = serviceClient();
  const [{ data: access, error: accessError }, { data: tenant }] = await Promise.all([
    serviceDb.rpc("ai_internal_access", { p_school_id: schoolId, p_user_id: user.id }),
    serviceDb.from("school_tenants").select("school_name").eq("school_id", schoolId).maybeSingle(),
  ]);
  if (accessError) {
    if (/does not exist|Could not find the function/i.test(accessError.message)) {
      throw new AiError("service_unavailable", "The AI database update has not been applied yet.", 503);
    }
    throw new AiError("service_unavailable", "Could not verify your AI access. Try again.", 503, true);
  }
  const a = access as Access;
  if (!a?.member) throw new AiError("not_a_member", "You are not a member of this school.", 403);
  if (options.requireAdmin && !a.is_admin) throw new AiError("permission_denied", "Only the school Admin can do this.", 403);
  if (options.requireAllowed && !a.allowed) throw accessError_(a);
  return {
    userId: user.id,
    email: user.email ?? null,
    schoolId,
    schoolName: (tenant?.school_name as string) || schoolId,
    access: a,
    userDb,
    serviceDb,
  };
}

function accessError_(a: Access): AiError {
  switch (a.reason) {
    case "service_disabled": return new AiError("service_disabled", "The Acadamix AI service is temporarily turned off by RADX.", 503, true);
    case "school_suspended": return new AiError("school_suspended", "AI access for this school is suspended. Contact RADX support.", 403);
    case "school_not_activated": return new AiError("school_not_activated", "The AI Assistant has not been activated for this school yet. The school Admin can activate it in Settings → AI Assistant.", 403);
    case "role_not_permitted": return new AiError("role_not_permitted", `The school Admin has not enabled the AI Assistant for the ${a.role} role.`, 403);
    case "no_capabilities": return new AiError("no_capabilities", "No AI capabilities are enabled for your role.", 403);
    default: return new AiError("permission_denied", "You do not have AI access for this school.", 403);
  }
}

export function hasCapability(access: Access, cap: Capability): boolean {
  return access.capabilities.includes(cap);
}
