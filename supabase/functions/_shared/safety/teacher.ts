import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { vapidKeys } from "./push.ts";

// Campus safety warning in the Teacher Portal. The key comes from a normal portal sign-in and only opens these actions.

/** A key for this phone, or null when the school does not use Campus Safety. It must never stop a teacher from taking attendance. */
export async function openTeacherSafety(db: SupabaseClient, schoolId: string, personId: string): Promise<string | null> {
  const { data, error } = await db.rpc("safety_worker_teacher_open", { p_school_id: schoolId, p_person_id: personId });
  if (error) console.error("teacher safety", error.message);
  return typeof data === "string" ? data : null;
}

export async function teacherSafety(db: SupabaseClient, action: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const p_token = typeof body.safety_key === "string" ? body.safety_key : "";
  const ended = { status: 401, body: { error: "Sign in again to see safety alerts.", code: "safety_key_ended" } };
  if (action === "safety_alerts") {
    const { data, error } = await db.rpc("safety_worker_teacher_alerts", { p_token });
    if (error) throw new Error("Safety alerts could not be loaded.");
    return data ? { status: 200, body: data } : ended;
  }
  if (action === "safety_push_key") {
    const { data } = await db.rpc("safety_worker_teacher_alerts", { p_token });
    return data ? { status: 200, body: { public_key: (await vapidKeys(db)).publicKey } } : ended;
  }
  if (action === "safety_push") {
    const { data, error } = await db.rpc("safety_worker_teacher_push", { p_token, p_subscription: body.subscription ?? null });
    if (error) return { status: 400, body: { error: /^This browser/.test(error.message) ? error.message : "Phone alerts could not be changed." } };
    return data === null ? ended : { status: 200, body: { phone_alerts: data } };
  }
  if (action === "safety_close") {
    await db.rpc("safety_worker_teacher_close", { p_token });
    return { status: 200, body: { closed: true } };
  }
  return { status: 400, body: { error: "Unsupported safety action." } };
}
