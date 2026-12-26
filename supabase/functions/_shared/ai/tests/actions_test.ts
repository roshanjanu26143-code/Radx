// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config -A supabase/functions/_shared/ai/tests/
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { DEFAULT_GROUPS, executeAction, normalisePhone, normaliseStandard, validatePerson } from "../actions.ts";
import { runTool, toolsFor, type ToolContext } from "../tools.ts";
import type { Access, Caller } from "../context.ts";
import { AiError } from "../http.ts";

// ---------- tiny chainable Supabase fake ----------
type Row = Record<string, unknown>;
class Q {
  f: [string, unknown][] = []; op: "select" | "insert" | "update" = "select"; payload: Row | null = null;
  constructor(private db: Fake, private t: string) {}
  select() { return this; }
  order() { return this; }
  limit() { return this; }
  not() { return this; }
  gt() { return this; }
  eq(c: string, v: unknown) { this.f.push([c, v]); return this; }
  ilike(c: string, v: string) { this.f.push([c, { ilike: v.toLowerCase() }]); return this; }
  insert(p: Row) { this.op = "insert"; this.payload = p; return this; }
  update(p: Row) { this.op = "update"; this.payload = p; return this; }
  private match = (r: Row) => this.f.every(([c, v]) => (v && typeof v === "object" && "ilike" in v) ? String(r[c]).toLowerCase() === (v as { ilike: string }).ilike : r[c] === v);
  private run(): { data: Row[] | null; error: { message: string } | null } {
    const table = (this.db.tables[this.t] ??= []);
    this.db.log.push({ t: this.t, op: this.op, f: this.f, payload: this.payload });
    if (this.op === "insert") {
      if (this.db.denyInsert.includes(this.t)) return { data: null, error: { message: "new row violates row-level security policy" } };
      const row = { id: crypto.randomUUID(), expires_at: "2026-12-16T12:00:00Z", ...this.payload! };
      table.push(row); return { data: [row], error: null };
    }
    if (this.op === "update") { const hit = table.filter(this.match); hit.forEach((r) => Object.assign(r, this.payload)); return { data: hit, error: null }; }
    return { data: table.filter(this.match), error: null };
  }
  single() { const r = this.run(); return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error }); }
  maybeSingle() { return this.single(); }
  then<T>(res: (v: { data: Row[] | null; error: unknown }) => T, rej?: (e: unknown) => T) { return Promise.resolve(this.run()).then(res, rej); }
}
class Fake {
  log: { t: string; op: string; f: [string, unknown][]; payload: Row | null }[] = [];
  rpcCalls: [string, Row][] = [];
  denyInsert: string[] = [];
  constructor(public tables: Record<string, Row[]> = {}, private nextId = "ADM-GVS-00042") {}
  from(t: string) { return new Q(this, t); }
  rpc(name: string, args: Row) { if (name === "academic_year_current") return Promise.resolve({ data: null, error: null }); this.rpcCalls.push([name, args]); return Promise.resolve(name === "allocate_school_person_id" ? { data: this.nextId, error: null } : { data: null, error: { message: "unknown" } }); }
}

function setup(extra: Partial<Access> = {}, userDb = new Fake(), serviceDb = new Fake()) {
  const access: Access = { member: true, is_admin: false, role: "Principal", pages: ["Create Student", "Students Data"], school_status: "active", service_enabled: true, role_enabled: true, capabilities: ["registrations", "student_analytics"], retention_days: 180, allowed: true, reason: null, ...extra };
  const caller = { userId: "u1", email: null, schoolId: "SCHA", schoolName: "School A", access, userDb, serviceDb } as unknown as Caller;
  const actions: Row[] = [];
  const ctx: ToolContext = { caller, today: "2026-12-16", now: "", sources: [], cache: new Map(), conversationId: "c1", messageId: "m1", events: { chart() {}, action(a) { actions.push(a); }, status() {} } };
  return { ctx, caller, userDb, serviceDb, actions };
}

// ---------- validation ----------
Deno.test("standards and phone numbers are normalised like the Admission forms", () => {
  assertEquals(normaliseStandard("Grade 8"), "Standard 8");
  assertEquals(normaliseStandard("8th"), "Standard 8");
  assertEquals(normaliseStandard("std. 12"), "Standard 12");
  assertEquals(normaliseStandard("lkg"), "LKG");
  assertEquals(normaliseStandard("Grade 13"), "");
  assertEquals(normalisePhone("98765 43210"), "+919876543210");
  assertEquals(normalisePhone("+91-9876543210"), "+919876543210");
  assertEquals(normalisePhone("12345"), null);
  assertEquals(normalisePhone("5876543210"), null);
});

Deno.test("student admission: missing and invalid fields are reported, never invented", () => {
  const d = validatePerson("Student", { name: "Rahul", joining_standard: "Grade 8" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assert(d.missing.includes("gender"));
  assert(d.missing.some((m) => m.includes("mobile number")));
  const bad = validatePerson("Student", { name: "Rahul", gender: "male", joining_standard: "Standard 11", father_phone: "123" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assert(bad.missing.includes("academic_group"));
  assert(bad.invalid.some((m) => m.startsWith("father_phone")));
  const ok = validatePerson("Student", { name: "Rahul", gender: "male", joining_standard: "Grade 8", father_phone: "9876543210", dob: "2013-04-02" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assertEquals(ok.missing, []); assertEquals(ok.invalid, []);
  assertEquals(ok.details.joining_standard, "Standard 8");
  assertEquals(ok.details.gender, "Male");
  assertEquals(ok.details.primary_contact, "Father");
  assertEquals(ok.details.academic_year, "2026-27");
  assertEquals(ok.details.father_phone, "+919876543210");
});

Deno.test("teacher, staff, driver/cleaner required fields", () => {
  const t = validatePerson("Teacher", { name: "Meena", gender: "Female", phone: "9123456789", teaching_range: "6-8" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assertEquals([t.missing, t.invalid], [[], []]);
  assertEquals(t.details.teaching_range, "6 - 8");
  const t2 = validatePerson("Teacher", { name: "Meena" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assertEquals(t2.missing.sort(), ["gender", "phone", "teaching_range"]);
  const dc = validatePerson("Driver & Cleaner", { name: "Ravi", phone: "9123456789", work_role: "pilot" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assert(dc.invalid.includes("work_role must be Driver or Cleaner"));
  const st = validatePerson("Staff", { name: "Kumar", phone: "9123456789", work_role: "Office assistant", salary_per_month: "₹18,000" }, { today: "2026-12-16", groups: DEFAULT_GROUPS });
  assertEquals(st.details.salary_per_month, "18000");
});

// ---------- propose: permission, missing fields, no write ----------
Deno.test("propose: role without the Create page is refused", async () => {
  const { ctx, serviceDb } = setup({ pages: ["Students Data"] });
  const r = await runTool(ctx, "propose_person_registration", { record_type: "Teacher", name: "X" });
  assert(r.isError && r.content.includes("permission_denied"));
  assertEquals(serviceDb.log.length, 0);
});

Deno.test("propose: incomplete admission asks for fields and prepares nothing", async () => {
  const { ctx, serviceDb, actions } = setup();
  const r = await runTool(ctx, "propose_person_registration", { record_type: "Student", name: "Rahul", joining_standard: "Grade 8" });
  assert(!r.isError);
  const out = JSON.parse(r.content);
  assertEquals(out.prepared, false);
  assert(out.missing_fields.includes("gender"));
  assertEquals(actions.length, 0);
  assertEquals(serviceDb.log.filter((l) => l.op === "insert").length, 0);
});

Deno.test("propose: complete admission creates a pending review card only", async () => {
  const userDb = new Fake({ school_people: [{ school_id: "SCHA", person_id: "ADM-GVS-00007", record_type: "Student", full_name: "Rahul", details: { joining_standard: "Standard 6" } }] });
  const { ctx, serviceDb, actions } = setup({}, userDb);
  const r = await runTool(ctx, "propose_person_registration", { record_type: "Student", name: "Rahul", gender: "Male", joining_standard: "8", mother_phone: "9876543210" });
  const out = JSON.parse(r.content);
  assertEquals(out.prepared, true);
  assertEquals(out.status, "waiting_for_user_confirmation");
  assertEquals(actions.length, 1);
  const preview = actions[0].preview as Row;
  assertEquals((preview.duplicates as string[])[0], "ADM-GVS-00007 · Standard 6");
  const req = serviceDb.tables.ai_action_requests[0];
  assertEquals(req.school_id, "SCHA"); assertEquals(req.action_type, "create_person"); assertEquals(req.status ?? "pending", "pending");
  assertEquals(userDb.log.filter((l) => l.op !== "select").length, 0, "no school record is written before confirmation");
  assertEquals(userDb.rpcCalls.length, 0, "no ID is allocated before confirmation");
});

Deno.test("only the Admin can propose student updates", async () => {
  const { ctx } = setup();
  const r = await runTool(ctx, "propose_student_update", { student_id: "ADM-1", changes: { father_phone: "9876543210" } });
  assert(r.isError && r.content.includes("permission_denied"));
});

Deno.test("student update refuses standard/section and shows before/after", async () => {
  const userDb = new Fake({ school_people: [{ school_id: "SCHA", id: "p1", person_id: "ADM-1", record_type: "Student", full_name: "Rahul", details: { father_phone: "+919000000000", primary_contact: "Father" } }] });
  const { ctx, actions } = setup({ is_admin: true }, userDb);
  const bad = await runTool(ctx, "propose_student_update", { student_id: "ADM-1", changes: { section: "B" } });
  assert(bad.isError && bad.content.includes("cannot be changed"));
  const ok = await runTool(ctx, "propose_student_update", { student_id: "ADM-1", changes: { father_phone: "9876543210" } });
  assertEquals(JSON.parse(ok.content).prepared, true);
  assertEquals((actions[0].preview as Row).changes, [{ label: "Father mobile", from: "+919000000000", to: "+919876543210" }]);
});

// ---------- execute after confirmation ----------
Deno.test("confirmed registration uses the user's token, real ID sequence and verifies the row", async () => {
  const userDb = new Fake({ school_people: [] });
  const { caller, serviceDb } = setup({}, userDb);
  const res = await executeAction(caller, { id: "a1", action_type: "create_person", params: { record_type: "Student", name: "Rahul", details: { name: "Rahul", gender: "Male", joining_standard: "Standard 8" } } });
  assertEquals(res.person_id, "ADM-GVS-00042");
  assertEquals(userDb.rpcCalls[0], ["allocate_school_person_id", { p_school_id: "SCHA", p_category: "student" }]);
  const saved = userDb.tables.school_people[0];
  assertEquals([saved.school_id, saved.person_id, saved.record_type, saved.full_name], ["SCHA", "ADM-GVS-00042", "Student", "Rahul"]);
  assertEquals(serviceDb.tables.school_audit_logs[0].action, "ai.person_created");
  assertEquals(serviceDb.log.some((l) => l.t === "school_people"), false, "school records are never written with the service role");
});

Deno.test("confirmed registration: RLS refusal is reported, not faked", async () => {
  const userDb = new Fake({ school_people: [] });
  userDb.denyInsert.push("school_people");
  const { caller } = setup({}, userDb);
  await assertRejects(() => executeAction(caller, { id: "a1", action_type: "create_person", params: { record_type: "Student", name: "Rahul", details: {} } }), AiError, "not allowed");
});

Deno.test("confirmed registration re-checks permission at execution time", async () => {
  const { caller, userDb } = setup({ pages: [] });
  await assertRejects(() => executeAction(caller, { id: "a1", action_type: "create_person", params: { record_type: "Teacher", name: "Meena", details: {} } }), AiError, "no longer have");
  assertEquals(userDb.rpcCalls.length, 0);
});

Deno.test("registration tools are only offered with the registrations capability", () => {
  assert(toolsFor(["registrations"]).some((t) => t.name === "propose_person_registration"));
  assert(!toolsFor(["student_analytics"]).some((t) => t.name === "propose_person_registration"));
});
