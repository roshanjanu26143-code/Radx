import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { openTeacherSafety, teacherSafety } from "../_shared/safety/teacher.ts";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../_shared/sign-in-code.ts";

// Teacher QR attendance portal backend. No app login: the teacher scans the
// classroom QR (one per standard) and signs in with Teacher ID + the attendance
// password the school office set. verify_jwt is false; every action re-checks
// the QR token and the teacher's credentials.

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const enc = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const ALL_SESSIONS = ["SPECIAL_MORNING", "MORNING", "AFTERNOON", "SPECIAL_EVENING"];
const isDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

async function derive(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 }, key, 256);
  return new Uint8Array(bits);
}

async function sessionsFor(db: any, schoolId: string, standard: string): Promise<string[]> {
  const { data, error } = await db.rpc("school_attendance_sessions_for", { p_school_id: schoolId, p_standard_name: standard });
  if (error || !Array.isArray(data)) return ["MORNING", "AFTERNOON"];
  return data.filter((code: string) => ALL_SESSIONS.includes(code));
}

async function submittedToday(db: any, schoolId: string, standard: string, date: unknown) {
  if (!isDate(date)) return [];
  const { data } = await db.from("school_attendance_sessions").select("session_code,section_name,submitted_at")
    .eq("school_id", schoolId).eq("standard_name", standard).eq("attendance_date", date);
  return data || [];
}

async function resolveQr(db: any, token: string) {
  const { data: qr, error } = await db.from("school_classroom_qr").select("school_id,standard_name")
    .eq("qr_token", token).eq("is_active", true).maybeSingle();
  if (error || !qr) throw new Error("This classroom QR is invalid or inactive.");
  return qr as { school_id: string; standard_name: string };
}

async function loadAssignments(db: any, qr: { school_id: string; standard_name: string }, teacherPersonId: string) {
  const { data: assignments, error: assignmentError } = await db.from("school_teacher_class_assignments")
    .select("standard_name,section_name,subject_name").eq("school_id", qr.school_id)
    .eq("teacher_person_id", teacherPersonId).eq("is_active", true).eq("standard_name", qr.standard_name);
  if (assignmentError) throw new Error("Could not load teacher class allotments.");
  if (!assignments?.length) throw new Error("This teacher is not assigned to the classroom shown by this QR.");
  return assignments;
}

// A teacher with a role-based login (Settings > Users & Passwords) signs in to the
// portal with that same login password. Teachers without a login fall back to the
// attendance password from Settings > QR Attendance Passwords.
async function verifyCredential(db: any, authUrl: string, anonKey: string, token: string, teacherId: string, password: string) {
  const qr = await resolveQr(db, token);
  const { data: teacher, error: teacherError } = await db.from("school_people")
    .select("person_id,full_name").eq("school_id", qr.school_id).eq("record_type", "Teacher")
    .eq("person_id", teacherId.trim()).maybeSingle();
  if (teacherError || !teacher) throw new Error("Teacher ID was not found in this school.");
  const { data: login } = await db.from("school_user_roles")
    .select("user_id,email,status").eq("school_id", qr.school_id)
    .eq("person_id", teacher.person_id).eq("role", "Teacher").maybeSingle();
  if (login?.user_id && login.email) {
    if (login.status !== "active") throw new Error("This teacher login is suspended. Ask the school office.");
    const authClient = createClient(authUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: signedIn, error: signInError } = await authClient.auth.signInWithPassword({ email: login.email, password });
    if (signInError || signedIn.user?.id !== login.user_id) throw new Error("Teacher ID or password is incorrect.");
    await authClient.auth.signOut().catch(() => undefined);
    return { qr, teacher, assignments: await loadAssignments(db, qr, teacher.person_id) };
  }
  const { data: credential, error: credentialError } = await db.from("school_teacher_attendance_credentials")
    .select("password_salt,password_hash,failed_attempts,locked_until")
    .eq("school_id", qr.school_id).eq("teacher_person_id", teacher.person_id).maybeSingle();
  if (credentialError) throw new Error("Could not verify teacher credentials.");
  if (!credential) throw new Error("No login or attendance password is set for this teacher. Ask the school office.");
  if (credential.locked_until && new Date(credential.locked_until).getTime() > Date.now())
    throw new Error("Too many incorrect attempts. Ask the school office to unlock attendance access.");
  const actual = await derive(password, fromB64(credential.password_salt));
  const expected = fromB64(credential.password_hash);
  const matches = actual.length === expected.length && actual.every((value, index) => value === expected[index]);
  if (!matches) {
    const failed = Number(credential.failed_attempts || 0) + 1;
    await db.from("school_teacher_attendance_credentials").update({
      failed_attempts: failed >= 5 ? 5 : failed,
      locked_until: failed >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq("school_id", qr.school_id).eq("teacher_person_id", teacher.person_id);
    throw new Error("Teacher ID or attendance password is incorrect.");
  }
  await db.from("school_teacher_attendance_credentials").update({
    failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString(),
  }).eq("school_id", qr.school_id).eq("teacher_person_id", teacher.person_id);
  return { qr, teacher, assignments: await loadAssignments(db, qr, teacher.person_id) };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Attendance service is not configured." }, 500);
  const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const body = await req.json();
    const action = String(body?.action || "");
    if (action === "set_password") {
      const authHeader = req.headers.get("Authorization") || "";
      if (!authHeader.startsWith("Bearer ")) return json({ error: "Admin sign-in is required to set an attendance password." }, 401);
      const callerClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
      const { data: { user }, error: authError } = await callerClient.auth.getUser();
      if (authError || !user) return json({ error: "Admin session is invalid or expired." }, 401);
      if (await owesSignInCode(callerClient)) return json({ error: SIGN_IN_CODE_NEEDED }, 403);
      const schoolId = String(body.school_id || "").trim();
      const teacherId = String(body.teacher_person_id || "").trim();
      const password = String(body.password || "");
      if (password.length < 8 || password.length > 72) return json({ error: "Set an attendance password between 8 and 72 characters." }, 400);
      const { data: school } = await db.from("school_tenants").select("admin_user_id").eq("school_id", schoolId).maybeSingle();
      if (!school || school.admin_user_id !== user.id) return json({ error: "Only this school's Admin can set teacher attendance passwords." }, 403);
      const { data: teacher } = await db.from("school_people").select("person_id").eq("school_id", schoolId).eq("person_id", teacherId).eq("record_type", "Teacher").maybeSingle();
      if (!teacher) return json({ error: "Teacher profile not found for this school." }, 404);
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const hash = await derive(password, salt);
      const { error } = await db.from("school_teacher_attendance_credentials").upsert({
        school_id: schoolId, teacher_person_id: teacherId, password_salt: b64(salt),
        password_hash: b64(hash), failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString(),
      }, { onConflict: "school_id,teacher_person_id" });
      if (error) throw new Error("Could not save teacher attendance password.");
      return json({ success: true });
    }

    if (action.startsWith("safety_")) {
      const r = await teacherSafety(db, action, body);
      return json(r.body, r.status);
    }

    const token = String(body?.qr_token || "").trim();
    if (!token) return json({ error: "Classroom QR token is required." }, 400);
    if (action === "resolve_qr") {
      let qr;
      try { qr = await resolveQr(db, token); } catch (e) { return json({ error: (e as Error).message }, 404); }
      const [{ data: school }, { data: workspace }, sessions] = await Promise.all([
        db.from("school_tenants").select("school_name").eq("school_id", qr.school_id).maybeSingle(),
        db.from("school_workspace_state").select("standards").eq("school_id", qr.school_id).maybeSingle(),
        sessionsFor(db, qr.school_id, qr.standard_name),
      ]);
      const standards = Array.isArray(workspace?.standards) ? workspace.standards : [];
      const standard = standards.find((row: any) => row?.name === qr.standard_name);
      const yearStart = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
      return json({ school_id: qr.school_id, school_name: school?.school_name || "School",
        standard_name: qr.standard_name, sections: Array.isArray(standard?.sections) ? standard.sections : [],
        sessions, academic_year: yearStart + "-" + String(yearStart + 1).slice(-2) });
    }
    const teacherId = String(body?.teacher_id || "").trim();
    const password = String(body?.password || "");
    if (!teacherId || !password) return json({ error: "Enter Teacher ID and attendance password." }, 400);
    const verified = await verifyCredential(db, url, anon, token, teacherId, password);
    const schoolId = verified.qr.school_id;
    const standardName = verified.qr.standard_name;
    if (action === "verify_teacher") {
      const [sessions, submitted, safetyKey] = await Promise.all([
        sessionsFor(db, schoolId, standardName),
        submittedToday(db, schoolId, standardName, body.attendance_date),
        openTeacherSafety(db, schoolId, verified.teacher.person_id),
      ]);
      return json({ teacher: { person_id: verified.teacher.person_id, full_name: verified.teacher.full_name },
        assigned_sections: [...new Set(verified.assignments.map((row: any) => row.section_name))],
        sessions, submitted, safety_key: safetyKey });
    }
    const section = String(body.section_name || "");
    if (!verified.assignments.some((row: any) => row.section_name === section)) return json({ error: "Teacher is not assigned to this section." }, 403);
    const date = body.attendance_date;
    const session = String(body.session_code || "");
    const allowed = await sessionsFor(db, schoolId, standardName);
    if (!isDate(date) || !allowed.includes(session)) return json({ error: "This session is not available for " + standardName + "." }, 400);
    if (action === "check_in") {
      const { data: existing } = await db.from("school_attendance_sessions").select("id")
        .eq("school_id", schoolId).eq("attendance_date", date).eq("session_code", session)
        .eq("standard_name", standardName).eq("section_name", section).maybeSingle();
      if (existing) return json({ error: "Attendance for this section and session is already submitted." }, 409);
      const { data: checkin, error } = await db.from("school_teacher_attendance").upsert({
        school_id: schoolId, attendance_date: date, session_code: session,
        teacher_person_id: verified.teacher.person_id, checked_in_for_standard: standardName,
        checked_in_for_section: section, attendance_status: "PRESENT", checked_in_by: null,
      }, { onConflict: "school_id,attendance_date,session_code,teacher_person_id" }).select("id,checked_in_at").single();
      if (error) throw new Error("Teacher check-in could not be saved.");
      const { data: students, error: studentError } = await db.from("school_people")
        .select("person_id,full_name,details").eq("school_id", schoolId)
        .eq("record_type", "Student").eq("details->>joining_standard", standardName)
        .eq("details->>section", section).order("full_name");
      if (studentError) throw new Error("Could not load the class student register.");
      const rows = (students || []).map((student: any) => ({
        person_id: student.person_id, full_name: student.full_name,
        roll_number: student.details?.roll_number || "",
      }));
      rows.sort((a: any, b: any) => String(a.roll_number || a.person_id).localeCompare(String(b.roll_number || b.person_id), undefined, { numeric: true }));
      return json({ success: true, check_in: checkin, students: rows });
    }
    if (action === "submit_attendance") {
      const { data: checkin } = await db.from("school_teacher_attendance").select("id")
        .eq("school_id", schoolId).eq("attendance_date", date)
        .eq("session_code", session).eq("teacher_person_id", verified.teacher.person_id)
        .eq("checked_in_for_section", section).maybeSingle();
      if (!checkin) return json({ error: "Teacher check-in is required before student attendance." }, 403);
      const { data: sessionId, error } = await db.rpc("submit_school_attendance_qr", {
        p_school_id: schoolId, p_attendance_date: date,
        p_session_code: session, p_standard_name: standardName,
        p_section_name: section, p_teacher_person_id: verified.teacher.person_id,
        p_marks: body.marks, p_location_lat: body.location_lat ?? null,
        p_location_lng: body.location_lng ?? null, p_location_accuracy_m: body.location_accuracy_m ?? null,
      });
      if (error) {
        if (error.code === "23505") return json({ error: "Attendance for this section and session is already submitted." }, 409);
        throw new Error(error.message);
      }
      return json({ success: true, session_id: sessionId });
    }
    return json({ error: "Unsupported attendance action." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Attendance request failed.";
    return json({ error: message }, message.includes("incorrect") || message.includes("locked") || message.includes("suspended") ? 401 : 400);
  }
});
