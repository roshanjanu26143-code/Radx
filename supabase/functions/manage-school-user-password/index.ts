import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../_shared/sign-in-code.ts";

// Admin-only password management for school role accounts.
// Passwords are never read back, stored in tables, or written to audit logs.
// A generated temporary password is returned exactly once in the response.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const SYMBOLS = "@#%+=?";
function temporaryPassword(length = 14): string {
  const pick = (set: string) => { const b = new Uint32Array(1); crypto.getRandomValues(b); return set[b[0] % set.length]; };
  const chars = [pick("ABCDEFGHJKLMNPQRSTUVWXYZ"), pick("abcdefghijkmnopqrstuvwxyz"), pick("23456789"), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(ALPHABET));
  for (let i = chars.length - 1; i > 0; i--) { const b = new Uint32Array(1); crypto.getRandomValues(b); const j = b[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in as the school Admin first." }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server authentication is not configured." }, 500);

  const callerClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller) return json({ error: "Your Admin session is invalid or expired." }, 401);
  if (await owesSignInCode(callerClient)) return json({ error: SIGN_IN_CODE_NEEDED }, 403);

  const body = await req.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";
  const schoolId = typeof body?.school_id === "string" ? body.school_id.trim().toUpperCase() : "";
  if (!schoolId) return json({ error: "School ID is required." }, 400);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: school, error: schoolError } = await admin.from("school_tenants").select("school_id,admin_user_id").eq("school_id", schoolId).maybeSingle();
  if (schoolError) return json({ error: "Could not verify the school." }, 500);
  if (!school || school.admin_user_id !== caller.id) return json({ error: "Only this school's Admin can manage passwords." }, 403);

  const audit = (act: string, entityId: string, details: Record<string, unknown>, result = "success") =>
    admin.from("school_audit_logs").insert({
      school_id: schoolId, actor_user_id: caller.id, actor_email: caller.email ?? null, action: act,
      module: "Users & Passwords", entity_type: "user_password", entity_id: entityId, details, result,
    });

  // ---------- Create a login for an existing Teacher / Staff profile ----------
  if (action === "create_login") {
    const personId = typeof body?.person_id === "string" ? body.person_id.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body?.role === "Teacher" ? "Teacher" : body?.role === "Staff" ? "Staff" : "";
    // Teacher logins have no app access (Teacher Attendance Portal only); the password
    // the Admin types here is the teacher's portal password.
    const pages = role === "Teacher" ? []
      : Array.isArray(body?.allowed_pages) ? body.allowed_pages.filter((p: unknown) => typeof p === "string") : [];
    const chosen = typeof body?.password === "string" ? body.password : "";
    if (chosen && (chosen.length < 8 || chosen.length > 72 || !/[A-Za-z]/.test(chosen) || !/\d/.test(chosen))) {
      return json({ error: "Password must be 8-72 characters and include letters and numbers." }, 400);
    }
    if (!role || !personId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid login email for the selected profile." }, 400);
    const { data: person } = await admin.from("school_people").select("person_id,full_name").eq("school_id", schoolId).eq("person_id", personId).eq("record_type", role).maybeSingle();
    if (!person) return json({ error: `The ${role.toLowerCase()} profile was not found in this school.` }, 404);
    const [{ data: byPerson }, { data: byEmail }] = await Promise.all([
      admin.from("school_user_roles").select("id").eq("school_id", schoolId).eq("person_id", personId).limit(1),
      admin.from("school_user_roles").select("id").eq("school_id", schoolId).eq("email", email).limit(1),
    ]);
    if (byPerson?.length || byEmail?.length) return json({ error: "This profile or email already has a login account." }, 409);
    const password = chosen || temporaryPassword();
    const mustChange = !chosen;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { invited_school_id: schoolId, invited_role: role },
      app_metadata: { must_change_password: mustChange },
    });
    if (createError || !created.user) return json({ error: createError?.message || "Login account could not be created." }, 400);
    const now = new Date().toISOString();
    const { data: row, error: roleError } = await admin.from("school_user_roles").insert({
      school_id: schoolId, user_id: created.user.id, email, role, allowed_pages: pages, status: "active", person_id: personId,
      created_by: caller.id, created_by_email: caller.email ?? null,
      must_change_password: mustChange, password_reset_status: chosen ? "admin_set" : "temporary_issued", password_reset_at: now,
    }).select("id").single();
    if (roleError) { await admin.auth.admin.deleteUser(created.user.id); return json({ error: roleError.message }, 400); }
    await audit(chosen ? "password.set_by_admin" : "password.temporary_generated", personId, { email, role, reason: "new_account" });
    return chosen
      ? json({ success: true, role_user_id: row.id, email, must_change_password: false })
      : json({ success: true, role_user_id: row.id, email, temporary_password: password, must_change_password: true });
  }

  // ---------- Actions on an existing role account ----------
  const roleUserId = typeof body?.role_user_id === "string" ? body.role_user_id : "";
  const { data: target, error: targetError } = await admin.from("school_user_roles")
    .select("id,user_id,email,role,person_id").eq("school_id", schoolId).eq("id", roleUserId).maybeSingle();
  if (targetError) return json({ error: "Could not load the account." }, 500);
  if (!target) return json({ error: "Account not found for this school." }, 404);
  const entityId = target.person_id || target.email;
  const now = new Date().toISOString();

  if (action === "generate_temporary" || action === "set_password") {
    const custom = typeof body?.password === "string" ? body.password : "";
    if (action === "set_password" && (custom.length < 8 || custom.length > 72 || !/[A-Za-z]/.test(custom) || !/\d/.test(custom))) {
      return json({ error: "Password must be 8-72 characters and include letters and numbers." }, 400);
    }
    const forceChange = action === "generate_temporary" ? true : body?.force_change !== false;
    const password = action === "generate_temporary" ? temporaryPassword() : custom;
    const { error: updateError } = await admin.auth.admin.updateUserById(target.user_id, { password, app_metadata: { must_change_password: forceChange } });
    if (updateError) { await audit("password.reset_failed", entityId, { email: target.email }, "failure"); return json({ error: updateError.message }, 400); }
    await admin.from("school_user_roles").update({
      must_change_password: forceChange, password_reset_status: action === "generate_temporary" ? "temporary_issued" : "admin_set",
      password_reset_at: now, password_changed_at: now, updated_at: now,
    }).eq("id", target.id);
    await audit(action === "generate_temporary" ? "password.temporary_generated" : "password.set_by_admin", entityId, { email: target.email, role: target.role, force_change: forceChange });
    return json(action === "generate_temporary"
      ? { success: true, temporary_password: password, must_change_password: true }
      : { success: true, must_change_password: forceChange });
  }

  if (action === "send_reset_email") {
    const redirectTo = typeof body?.redirect_to === "string" && /^https:\/\//.test(body.redirect_to) ? body.redirect_to : undefined;
    const { error: resetError } = await admin.auth.resetPasswordForEmail(target.email, redirectTo ? { redirectTo } : undefined);
    if (resetError) { await audit("password.reset_failed", entityId, { email: target.email }, "failure"); return json({ error: resetError.message }, 400); }
    await admin.from("school_user_roles").update({ password_reset_status: "reset_email_sent", password_reset_at: now, updated_at: now }).eq("id", target.id);
    await audit("password.reset_initiated", entityId, { email: target.email, role: target.role, method: "email_link" }, "pending");
    return json({ success: true });
  }

  if (action === "force_change") {
    const required = body?.required !== false;
    const { error: metaError } = await admin.auth.admin.updateUserById(target.user_id, { app_metadata: { must_change_password: required } });
    if (metaError) return json({ error: metaError.message }, 400);
    await admin.from("school_user_roles").update({ must_change_password: required, updated_at: now }).eq("id", target.id);
    await audit(required ? "password.force_change_enabled" : "password.force_change_cleared", entityId, { email: target.email });
    return json({ success: true, must_change_password: required });
  }

  return json({ error: "Unknown action." }, 400);
});
