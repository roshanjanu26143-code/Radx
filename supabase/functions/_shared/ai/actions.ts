// Real record-changing actions (stage 4): register students, teachers, staff,
// drivers and cleaners, and update a student's contact details.
//
// Flow, for every action:
//   1. The model calls a propose_* tool. Inputs are validated here exactly like
//      the existing Admission forms; missing or invalid fields go back to the
//      model so it can ask the user. Nothing is written to school records.
//   2. A pending ai_action_requests row + preview card is shown to the user.
//   3. Only when the user presses Confirm (handleConfirmAction), the record is
//      written with the USER's own JWT: the existing RLS policies and the
//      allocate_school_person_id permission check decide, never the model.
//   4. The saved row is read back to verify it, the real ID is returned and the
//      action is written to ai_action_audit_logs and school_audit_logs.
// Passwords (teacher QR attendance, staff login) are never collected through AI.
import type { Caller } from "./context.ts";
import { AiError } from "./http.ts";
import { schoolYear } from "./data.ts";
import type { ToolContext } from "./tools.ts";

export type PersonType = "Student" | "Teacher" | "Staff" | "Driver & Cleaner";
export const PERSON_TYPES: PersonType[] = ["Student", "Teacher", "Staff", "Driver & Cleaner"];
export const CREATE_PAGE: Record<PersonType, string> = {
  Student: "Create Student", Teacher: "Create Teacher", Staff: "Create Staff", "Driver & Cleaner": "Create Driver & Cleaner",
};
const ID_CATEGORY: Record<PersonType, string> = { Student: "student", Teacher: "teacher", Staff: "staff", "Driver & Cleaner": "driver_cleaner" };
export const DEFAULT_GROUPS = ["BIO-MAT", "COMPUTER SCIENCE", "COMMERCE", "PURE SCIENCE", "BUSINESS MATHS"];
const STANDARDS = ["LKG", "UKG", ...Array.from({ length: 12 }, (_, i) => `Standard ${i + 1}`)];
const TEACHING_RANGES = ["KG - UKG", "1 - 5", "6 - 8", "9 - 10", "11 - 12"];
const GENDERS = ["Male", "Female", "Other"];

/** Thrown for model mistakes: returned to the model as a tool error so it can fix them. */
export class ActionInputError extends Error {}

type Input = Record<string, unknown>;
const text = (input: Input, key: string, max = 120): string => {
  const v = input[key];
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" && typeof v !== "number") throw new ActionInputError(`${key} must be text`);
  return String(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
};

export function academicYear(today: string): string {
  const [y, m] = today.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/** "Grade 8", "std 8", "class VIII"→ no; "8", "8th" → "Standard 8"; LKG/UKG kept. */
export function normaliseStandard(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/\./g, "");
  if (!s) return "";
  if (/^l\s*kg$/.test(s)) return "LKG";
  if (/^u\s*kg$/.test(s)) return "UKG";
  const m = /^(?:standard|std|class|grade)?\s*(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:standard|std|grade))?$/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `Standard ${Number(m[1])}`;
  return "";
}

/** Indian mobile number, stored like the Admission forms: +91XXXXXXXXXX. */
export function normalisePhone(raw: string): string | null {
  if (!raw || raw === "-") return "";
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

const pick = (value: string, options: string[]) => options.find((o) => o.toLowerCase() === value.toLowerCase()) || "";

export type PersonDraft = { type: PersonType; name: string; details: Record<string, string>; missing: string[]; invalid: string[] };

/** Same rules as the Create Student / Teacher / Staff / Driver & Cleaner forms. */
export function validatePerson(type: PersonType, input: Input, opts: { today: string; groups: string[]; year?: string | null }): PersonDraft {
  const missing: string[] = [], invalid: string[] = [];
  const d: Record<string, string> = {};
  const name = text(input, "name", 120);
  if (!name) missing.push("name");
  else if (!/[A-Za-zऀ-෿]/.test(name)) invalid.push("name must contain letters");
  d.name = name;
  const phone = (key: string, required: boolean) => {
    const raw = text(input, key, 20);
    if (!raw) { if (required) missing.push(key); return; }
    const p = normalisePhone(raw);
    if (p === null) invalid.push(`${key} must be a valid 10-digit Indian mobile number`);
    else if (p) d[key] = p;
  };
  const optional = (key: string, max = 160) => { const v = text(input, key, max); if (v) d[key] = v; };
  const gender = () => {
    const g = text(input, "gender", 10);
    if (!g) missing.push("gender");
    else if (!pick(g, GENDERS)) invalid.push("gender must be Male, Female or Other");
    else d.gender = pick(g, GENDERS);
  };
  const dob = () => {
    const v = text(input, "dob", 10);
    if (!v) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || v >= opts.today) invalid.push("dob must be a past date in YYYY-MM-DD format");
    else d.dob = v;
  };
  const salary = () => {
    const v = text(input, "salary_per_month", 12).replace(/[₹,\s]/g, "");
    if (!v) return;
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(v)) invalid.push("salary_per_month must be a number in rupees");
    else d.salary_per_month = v;
  };

  if (type === "Student") {
    gender(); dob();
    const rawStd = text(input, "joining_standard", 30);
    const std = normaliseStandard(rawStd);
    if (!rawStd) missing.push("joining_standard");
    else if (!std) invalid.push(`joining_standard must be one of ${STANDARDS.join(", ")}`);
    else d.joining_standard = std;
    if (std === "Standard 11" || std === "Standard 12") {
      const g = text(input, "academic_group", 40);
      if (!g) missing.push("academic_group");
      else if (!pick(g, opts.groups)) invalid.push(`academic_group must be one of ${opts.groups.join(", ")}`);
      else d.academic_group = pick(g, opts.groups);
    }
    for (const k of ["mother_name", "father_name", "guardian_name"]) optional(k, 120);
    for (const k of ["mother_phone", "father_phone", "guardian_phone"]) phone(k, false);
    if (!d.mother_phone && !d.father_phone && !d.guardian_phone && !invalid.some((x) => x.includes("_phone"))) missing.push("a mobile number for the mother, father or guardian");
    if (d.guardian_name) { const r = text(input, "guardian_relationship", 40); if (!r) missing.push("guardian_relationship"); else d.guardian_relationship = r; }
    const pc = pick(text(input, "primary_contact", 10), ["Mother", "Father", "Guardian"]);
    if (pc && !d[`${pc.toLowerCase()}_phone`]) invalid.push(`primary_contact is ${pc} but no ${pc.toLowerCase()} mobile number was given`);
    d.primary_contact = pc || (d.father_phone ? "Father" : d.mother_phone ? "Mother" : "Guardian");
    for (const k of ["address", "town_city", "sub_town", "previous_schooling"]) optional(k);
    d.academic_year = opts.year || academicYear(opts.today);
    d.section = "";
  } else if (type === "Teacher") {
    gender(); dob(); phone("phone", true); salary();
    const tr = text(input, "teaching_range", 12).replace(/\s*-\s*/, " - ").toUpperCase();
    const range = TEACHING_RANGES.find((r) => r.toUpperCase() === tr);
    if (!tr) missing.push("teaching_range");
    else if (!range) invalid.push(`teaching_range must be one of ${TEACHING_RANGES.join(", ")}`);
    else d.teaching_range = range;
    optional("experience_subject", 80);
    const yrs = text(input, "experience_years", 4);
    if (yrs) { if (!/^\d{1,2}$/.test(yrs)) invalid.push("experience_years must be a whole number"); else d.experience_years = yrs; }
    for (const k of ["previous_teaching_school", "address", "town_city"]) optional(k);
    d.joining_year = opts.today.slice(0, 4);
  } else if (type === "Staff") {
    phone("phone", true); salary();
    const role = text(input, "work_role", 60);
    if (!role) missing.push("work_role"); else d.work_role = role;
    const email = text(input, "email", 120).toLowerCase();
    if (email) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid.push("email is not valid"); else d.email = email; }
    for (const k of ["address", "town_city"]) optional(k);
  } else {
    phone("phone", true); salary();
    const role = pick(text(input, "work_role", 10), ["Driver", "Cleaner"]);
    if (!text(input, "work_role", 10)) missing.push("work_role (Driver or Cleaner)");
    else if (!role) invalid.push("work_role must be Driver or Cleaner");
    else d.work_role = role;
    for (const k of ["address", "town_city"]) optional(k);
  }
  return { type, name, details: d, missing, invalid };
}

export function canCreate(caller: Caller, type: PersonType): boolean {
  return caller.access.is_admin || caller.access.pages.includes(CREATE_PAGE[type]);
}

const LABELS: Record<string, string> = {
  name: "Name", gender: "Gender", dob: "Date of birth", joining_standard: "Joining standard", academic_group: "Academic group", academic_year: "Academic year",
  mother_name: "Mother", mother_phone: "Mother mobile", father_name: "Father", father_phone: "Father mobile", guardian_name: "Guardian",
  guardian_relationship: "Guardian relationship", guardian_phone: "Guardian mobile", primary_contact: "Primary contact", address: "Address",
  town_city: "Town / City", sub_town: "Sub-town / Village", previous_schooling: "Previous schooling", phone: "Phone", teaching_range: "Teaching range",
  experience_subject: "Experience subject", experience_years: "Experience (years)", previous_teaching_school: "Previous school", joining_year: "Joining year",
  salary_per_month: "Salary per month (₹)", work_role: "Role of work", email: "Email",
};
const fields = (d: Record<string, string>) => Object.entries(d).filter(([k, v]) => v && k !== "section").map(([k, v]) => ({ label: LABELS[k] || k, value: v }));

async function schoolGroups(ctx: ToolContext): Promise<string[]> {
  // Read with the user's own token; fall back to the app defaults when the saved setup is not visible.
  const { data } = await ctx.caller.userDb.from("school_workspace_state").select("standards").eq("school_id", ctx.caller.schoolId).maybeSingle();
  const rows = Array.isArray(data?.standards) ? data.standards as { name?: string; groups?: string[] }[] : [];
  const g = rows.find((r) => r?.name === "Standard 11")?.groups;
  return Array.isArray(g) && g.length ? g.map(String) : DEFAULT_GROUPS;
}

async function createAction(ctx: ToolContext, actionType: string, title: string, params: Record<string, unknown>, preview: Record<string, unknown>) {
  const { data, error } = await ctx.caller.serviceDb.from("ai_action_requests").insert({
    school_id: ctx.caller.schoolId, user_id: ctx.caller.userId, conversation_id: ctx.conversationId, action_type: actionType,
    title, params, preview, idempotency_key: crypto.randomUUID(),
  }).select("id,expires_at").single();
  if (error) throw new AiError("internal", "Could not prepare the action.", 500, true);
  await ctx.caller.serviceDb.from("ai_action_audit_logs").insert({ school_id: ctx.caller.schoolId, action_request_id: data.id, user_id: ctx.caller.userId, event: "proposed", details: { action_type: actionType, title } });
  ctx.events.action({ id: data.id, action_type: actionType, title, preview, status: "pending", expires_at: data.expires_at });
  return { prepared: true, action_id: data.id, status: "waiting_for_user_confirmation", note: "NOT saved yet. The user must review the card and press Confirm. Never say the record was created; after Confirm the app shows the real ID." };
}

// ---------------- tools ----------------
export async function proposePerson(ctx: ToolContext, input: Input) {
  const rawType = text(input, "record_type", 20);
  const type = PERSON_TYPES.find((t) => t.toLowerCase() === rawType.toLowerCase()) ||
    (/driver|cleaner/i.test(rawType) ? "Driver & Cleaner" : /student|admission/i.test(rawType) ? "Student" : null);
  if (!type) throw new ActionInputError(`record_type must be one of ${PERSON_TYPES.join(", ")}`);
  if (!canCreate(ctx.caller, type)) throw new AiError("permission_denied", `Your role cannot register a ${type === "Driver & Cleaner" ? "driver or cleaner" : type.toLowerCase()} (needs the ${CREATE_PAGE[type]} page).`, 403);
  const draft = validatePerson(type, input, { today: ctx.today, groups: type === "Student" ? await schoolGroups(ctx) : DEFAULT_GROUPS, year: type === "Student" ? (await schoolYear(ctx)).name : null });
  if (draft.missing.length || draft.invalid.length) {
    return {
      prepared: false, record_type: type, missing_fields: draft.missing, invalid_fields: draft.invalid,
      instruction: "Ask the user for the missing or invalid details (all in one short question), then call this tool again with every field. Do not invent values.",
    };
  }
  // Possible duplicates (same type and name) visible to this user.
  const { data: dupes } = await ctx.caller.userDb.from("school_people").select("person_id,details")
    .eq("school_id", ctx.caller.schoolId).eq("record_type", type).ilike("full_name", draft.name.replace(/[%_]/g, "")).limit(5);
  const duplicates = (dupes || []).map((r) => {
    const d = (r.details || {}) as Record<string, string>;
    return `${r.person_id}${d.joining_standard ? ` · ${d.joining_standard}` : ""}${d.work_role ? ` · ${d.work_role}` : ""}`;
  });
  const what = type === "Student" ? "admission" : type === "Driver & Cleaner" ? (draft.details.work_role || "driver/cleaner").toLowerCase() : type.toLowerCase();
  const note = type === "Teacher" ? " Set the teacher's QR attendance password afterwards in Attendance → Teacher passwords."
    : type === "Staff" ? " No login account is created; add one in Settings → Role Users if needed." : "";
  const preview = {
    kind: `New ${what}`, record_type: type, fields: fields(draft.details), duplicates,
    will_do: `Create this ${type === "Driver & Cleaner" ? draft.details.work_role : type} record in the school database with the next ${type} ID, using your own permissions.${note}`,
  };
  return createAction(ctx, "create_person", `New ${what}: ${draft.name}`, { record_type: type, name: draft.name, details: draft.details }, preview);
}

const STUDENT_EDITABLE = ["name", "gender", "dob", "mother_name", "mother_phone", "father_name", "father_phone", "guardian_name", "guardian_relationship",
  "guardian_phone", "primary_contact", "address", "town_city", "sub_town", "previous_schooling"];

export async function proposeStudentUpdate(ctx: ToolContext, input: Input) {
  if (!ctx.caller.access.is_admin) throw new AiError("permission_denied", "Only the school Admin can change student records.", 403);
  const id = text(input, "student_id", 60);
  if (!id) throw new ActionInputError("student_id is required (find it with search_students first)");
  const changes = (input.changes && typeof input.changes === "object" && !Array.isArray(input.changes)) ? input.changes as Input : null;
  if (!changes || !Object.keys(changes).length) throw new ActionInputError(`changes must be an object with one or more of: ${STUDENT_EDITABLE.join(", ")}`);
  const unknown = Object.keys(changes).filter((k) => !STUDENT_EDITABLE.includes(k));
  if (unknown.length) throw new ActionInputError(`These fields cannot be changed through AI: ${unknown.join(", ")}. Standard and section are changed in Standards.`);
  const { data: row } = await ctx.caller.userDb.from("school_people").select("person_id,full_name,details")
    .eq("school_id", ctx.caller.schoolId).eq("record_type", "Student").eq("person_id", id).maybeSingle();
  if (!row) throw new AiError("not_found", `No student with ID ${id} in this school.`, 404);
  const before = (row.details || {}) as Record<string, string>;
  const next: Record<string, string> = {};
  const invalid: string[] = [];
  for (const [k, v] of Object.entries(changes)) {
    const val = text(changes, k, 160);
    if (k.endsWith("_phone")) { const p = normalisePhone(val); if (p === null) invalid.push(`${k} must be a valid 10-digit Indian mobile number`); else next[k] = p; }
    else if (k === "gender") { const g = pick(val, GENDERS); if (!g) invalid.push("gender must be Male, Female or Other"); else next[k] = g; }
    else if (k === "dob") { if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || val >= ctx.today) invalid.push("dob must be a past date in YYYY-MM-DD"); else next[k] = val; }
    else if (k === "primary_contact") { const p = pick(val, ["Mother", "Father", "Guardian"]); if (!p) invalid.push("primary_contact must be Mother, Father or Guardian"); else next[k] = p; }
    else if (k === "name" && !val) invalid.push("name cannot be empty");
    else next[k] = val;
    void v;
  }
  const after = { ...before, ...next };
  if (!after.mother_phone && !after.father_phone && !after.guardian_phone) invalid.push("the student must keep at least one parent or guardian mobile number");
  if (after.primary_contact && !after[`${after.primary_contact.toLowerCase()}_phone`]) invalid.push(`primary contact ${after.primary_contact} would have no mobile number`);
  if (invalid.length) return { prepared: false, invalid_fields: invalid, instruction: "Ask the user to correct these values." };
  const diff = Object.keys(next).filter((k) => (before[k] || "") !== next[k]).map((k) => ({ label: LABELS[k] || k, from: before[k] || "—", to: next[k] || "—" }));
  if (!diff.length) return { prepared: false, note: "Nothing changes: the record already has these values." };
  const preview = { kind: "Update student", record_type: "Student", person_id: row.person_id, student_name: row.full_name, changes: diff,
    will_do: `Update ${row.full_name} (${row.person_id}) with the changes above. Other fields stay as they are.` };
  return createAction(ctx, "update_student", `Update ${row.full_name} (${row.person_id})`, { person_id: row.person_id, changes: next, expected_before: Object.fromEntries(Object.keys(next).map((k) => [k, before[k] ?? null])) }, preview);
}

// ---------------- execution after the user confirms ----------------
type ActionRow = { id: string; action_type: string; params: Record<string, unknown> };

export async function executeAction(caller: Caller, action: ActionRow): Promise<Record<string, unknown>> {
  if (action.action_type === "create_person") return executeCreatePerson(caller, action);
  if (action.action_type === "update_student") return executeStudentUpdate(caller, action);
  throw new AiError("invalid_request", "Unknown action type.");
}

async function executeCreatePerson(caller: Caller, action: ActionRow) {
  const p = action.params as { record_type: PersonType; name: string; details: Record<string, string> };
  if (!PERSON_TYPES.includes(p.record_type)) throw new AiError("invalid_request", "Invalid record type.");
  if (!canCreate(caller, p.record_type)) throw new AiError("permission_denied", `You no longer have the ${CREATE_PAGE[p.record_type]} permission.`, 403);
  // Same server-side ID sequence and permission check the Admission pages use.
  const { data: personId, error: idError } = await caller.userDb.rpc("allocate_school_person_id", { p_school_id: caller.schoolId, p_category: ID_CATEGORY[p.record_type] });
  if (idError || typeof personId !== "string") throw new AiError("permission_denied", `Could not generate the ID: ${(idError?.message || "no ID returned").slice(0, 200)}`, 403);
  const { error } = await caller.userDb.from("school_people").insert({ school_id: caller.schoolId, person_id: personId, record_type: p.record_type, full_name: p.name, details: p.details });
  if (error) {
    const msg = /duplicate key/i.test(error.message) ? "This ID already exists. Try again." : /row-level security|permission/i.test(error.message) ? "Your account is not allowed to add this record." : error.message;
    throw new AiError("permission_denied", `The record was not saved: ${msg.slice(0, 200)}`, 403);
  }
  // Verify it really exists before reporting success.
  const { data: saved } = await caller.userDb.from("school_people").select("person_id,record_type,full_name")
    .eq("school_id", caller.schoolId).eq("person_id", personId).maybeSingle();
  if (!saved) throw new AiError("internal", `The record ${personId} could not be verified after saving. Check the People list before trying again.`, 500);
  await caller.serviceDb.from("school_audit_logs").insert({ school_id: caller.schoolId, actor_user_id: caller.userId, action: "ai.person_created", module: "AI Assistant", entity_type: "school_person", entity_id: personId, details: { record_type: p.record_type, name: p.name } });
  return { person_id: personId, record_type: p.record_type, name: saved.full_name };
}

async function executeStudentUpdate(caller: Caller, action: ActionRow) {
  if (!caller.access.is_admin) throw new AiError("permission_denied", "Only the school Admin can change student records.", 403);
  const p = action.params as { person_id: string; changes: Record<string, string>; expected_before: Record<string, string | null> };
  const { data: row } = await caller.userDb.from("school_people").select("id,full_name,details").eq("school_id", caller.schoolId).eq("record_type", "Student").eq("person_id", p.person_id).maybeSingle();
  if (!row) throw new AiError("not_found", "This student no longer exists.", 404);
  const current = (row.details || {}) as Record<string, string>;
  // Refuse if someone changed the same fields since the preview was shown.
  if (Object.entries(p.expected_before).some(([k, v]) => (current[k] ?? null) !== v)) throw new AiError("conflict", "The student record changed after this preview. Ask the assistant to prepare the update again.", 409);
  const details = { ...current, ...p.changes };
  const fullName = p.changes.name || row.full_name;
  const { data: updated, error } = await caller.userDb.from("school_people").update({ details, full_name: fullName })
    .eq("school_id", caller.schoolId).eq("id", row.id).select("person_id,details").maybeSingle();
  if (error || !updated) throw new AiError("permission_denied", "The student record was not updated: your account is not allowed to change it.", 403);
  const ok = Object.entries(p.changes).every(([k, v]) => (updated.details as Record<string, string>)[k] === v);
  if (!ok) throw new AiError("internal", "The update could not be verified. Check the student record.", 500);
  await caller.serviceDb.from("school_audit_logs").insert({ school_id: caller.schoolId, actor_user_id: caller.userId, action: "ai.student_updated", module: "AI Assistant", entity_type: "school_person", entity_id: p.person_id, details: { fields: Object.keys(p.changes) } });
  return { person_id: p.person_id, updated_fields: Object.keys(p.changes) };
}
