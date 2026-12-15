// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config -A supabase/functions/_shared/ai/tests/
import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { zipSync, strToU8 } from "npm:fflate@0.8.2";
import { chunkPages, extractText, validateFile } from "../documents.ts";
import { runTool, toolsFor, type ToolContext } from "../tools.ts";
import type { Access, Capability, Caller } from "../context.ts";
import { AiError } from "../http.ts";

// ---------- in-memory Supabase fake (records every filter) ----------
type Row = Record<string, unknown>;
class FakeQuery {
  filters: [string, string, unknown][] = [];
  constructor(private db: FakeDb, private table: string) {}
  select() { return this; }
  order() { return this; }
  eq(c: string, v: unknown) { this.filters.push(["eq", c, v]); return this; }
  in(c: string, v: unknown[]) { this.filters.push(["in", c, v]); return this; }
  gte(c: string, v: unknown) { this.filters.push(["gte", c, v]); return this; }
  lte(c: string, v: unknown) { this.filters.push(["lte", c, v]); return this; }
  range(from: number, to: number) {
    this.db.log.push({ table: this.table, filters: this.filters });
    const data = (this.db.tables[this.table] || []).filter((r) => this.filters.every(([op, c, v]) =>
      op === "eq" ? r[c] === v : op === "in" ? (v as unknown[]).includes(r[c]) : op === "gte" ? String(r[c]) >= String(v) : String(r[c]) <= String(v)));
    return Promise.resolve({ data: data.slice(from, to + 1), error: null });
  }
}
class FakeDb {
  log: { table: string; filters: [string, string, unknown][] }[] = [];
  constructor(public tables: Record<string, Row[]>) {}
  from(t: string) { return new FakeQuery(this, t); }
}
const explodingDb = new Proxy({}, { get() { throw new Error("database must not be touched"); } });

function ctxFor(caps: Capability[], db: unknown, extra: Partial<Access> = {}): ToolContext {
  const access: Access = { member: true, is_admin: false, role: "Principal", pages: ["Students"], school_status: "active", service_enabled: true, role_enabled: true, capabilities: caps, retention_days: 180, allowed: true, reason: null, ...extra };
  const caller = { userId: "u1", email: null, schoolId: "SCHA", schoolName: "School A", access, userDb: db, serviceDb: explodingDb } as unknown as Caller;
  return { caller, today: "2026-12-15", now: "2026-12-15 10:00 IST", sources: [], cache: new Map(), conversationId: "c1", messageId: "m1", events: { chart() {}, action() {}, status() {} } };
}

const people: Row[] = [
  { school_id: "SCHA", id: "1", person_id: "A-1", record_type: "Student", full_name: "Asha", created_at: "2026-06-10T00:00:00Z", details: { joining_standard: "Standard 5", section: "A", gender: "Female", father_mobile: "9876543210", date_of_birth: "2015-01-01", admission_number: "A-1" } },
  { school_id: "SCHA", id: "2", person_id: "A-2", record_type: "Student", full_name: "Bala", created_at: "2026-07-02T00:00:00Z", details: { joining_standard: "Standard 5", section: "A", gender: "Male" } },
  { school_id: "SCHB", id: "3", person_id: "B-1", record_type: "Student", full_name: "Secret B Student", created_at: "2026-06-10T00:00:00Z", details: { joining_standard: "Standard 5", section: "A" } },
];

// ---------- documents ----------
Deno.test("rejects disguised, empty and oversized files", () => {
  const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff, 0, 0]);
  assertThrows(() => validateFile("policy.pdf", exe, 1e6), AiError, "not a valid PDF");
  assertThrows(() => validateFile("policy.txt", exe, 1e6), AiError, "does not look like a text");
  assertThrows(() => validateFile("virus.exe", exe, 1e6), AiError, "Only PDF");
  assertThrows(() => validateFile("handbook.docx", strToU8("hello"), 1e6), AiError, "not a valid DOCX");
  assertThrows(() => validateFile("a.txt", new Uint8Array(), 1e6), AiError, "empty");
  assertThrows(() => validateFile("a.txt", new Uint8Array(2_000_000).fill(65), 1e6), AiError, "larger than");
  assertEquals(validateFile("Fee Policy.txt", strToU8("Late fee is 100 rupees."), 1e6), "text/plain");
});

Deno.test("extracts DOCX text and chunks with overlap", async () => {
  const xml = `<w:document><w:body>${Array.from({ length: 40 }, (_, i) => `<w:p><w:r><w:t>Rule ${i + 1}: Students must arrive before 8:30 am &amp; carry their ID card at all times in the campus.</w:t></w:r></w:p>`).join("")}</w:body></w:document>`;
  const docx = zipSync({ "word/document.xml": strToU8(xml), "[Content_Types].xml": strToU8("<Types/>") });
  const pages = await extractText("handbook.docx", docx);
  assert(pages[0].text.includes("Rule 40: Students must arrive before 8:30 am & carry"));
  const chunks = chunkPages(pages);
  assert(chunks.length >= 3, `expected several chunks, got ${chunks.length}`);
  for (const c of chunks) assert(c.content.length <= 1400, `chunk too long ${c.content.length}`);
  assert(chunks.map((c) => c.content).join(" ").includes("Rule 1:"));
});

// ---------- tools & permissions ----------
Deno.test("tool list follows the role's capabilities", () => {
  const names = toolsFor(["attendance"]).map((t) => t.name);
  assert(names.includes("get_attendance_summary"));
  assert(names.includes("show_chart"));
  assert(!names.includes("get_fee_summary"));
  assert(!names.includes("propose_announcement_draft"));
  assert(toolsFor(["attendance"]).every((t) => t.eager_input_streaming === true));
});

Deno.test("a tool outside the user's capabilities is refused without touching data (prompt-injection safe)", async () => {
  const r = await runTool(ctxFor(["attendance"], explodingDb), "get_pending_fees", { limit: 100 });
  assert(r.isError);
  assert(r.content.includes("permission_denied"));
  const unknown = await runTool(ctxFor(["attendance"], explodingDb), "run_sql", { sql: "select * from school_people" });
  assert(unknown.isError && unknown.content.includes("Unknown tool"));
});

Deno.test("invalid tool input is rejected", async () => {
  const r = await runTool(ctxFor(["attendance"], new FakeDb({})), "get_attendance_summary", { from: "15/12/2026" });
  assert(r.isError && r.content.includes("invalid_input"));
  const s = await runTool(ctxFor(["attendance"], new FakeDb({})), "get_attendance_summary", "not an object");
  assert(s.isError && s.content.includes("INVALID_JSON"));
});

Deno.test("every read is filtered to the verified school (no cross-tenant rows)", async () => {
  const db = new FakeDb({ school_people: people });
  const r = await runTool(ctxFor(["student_analytics"], db), "search_students", { query: "", standard: "Standard 5" });
  assert(!r.isError, r.content);
  const out = JSON.parse(r.content);
  assertEquals(out.total_matches, 2);
  assert(!r.content.includes("Secret B"));
  assert(!r.content.includes("9876543210"), "parent phone numbers must not be sent to the model");
  assert(db.log.length > 0 && db.log.every((q) => q.filters.some(([op, c, v]) => op === "eq" && c === "school_id" && v === "SCHA")));
});

Deno.test("attendance rate, repeated absences and missing-vs-zero", async () => {
  const sessions = [1, 2, 3, 4].map((d) => ({ school_id: "SCHA", id: `s${d}`, attendance_date: `2026-12-0${d}`, session_code: "MORNING", standard_name: "Standard 5", section_name: "A" }));
  const marks = sessions.flatMap((se, i) => [
    { school_id: "SCHA", session_id: se.id, student_person_id: "A-1", attendance_status: "PRESENT" },
    { school_id: "SCHA", session_id: se.id, student_person_id: "A-2", attendance_status: i === 0 ? "PRESENT" : "ABSENT" },
  ]);
  const db = new FakeDb({ school_people: people, school_attendance_sessions: sessions, school_attendance_marks: marks });
  const r = await runTool(ctxFor(["attendance"], db), "get_attendance_summary", { from: "2026-12-01", to: "2026-12-10" });
  const out = JSON.parse(r.content);
  assertEquals(out.overall.present, 5);
  assertEquals(out.overall.absent, 3);
  assertEquals(out.overall.attendance_rate_percent, 62.5);
  assertEquals(out.repeated_absences.students[0].student_id, "A-2");
  assertEquals(out.repeated_absences.students[0].absent_days, 3);
  const none = JSON.parse((await runTool(ctxFor(["attendance"], db), "get_attendance_summary", { from: "2026-11-01", to: "2026-11-05" })).content);
  assert(String(none.data_status).includes("No attendance sessions"), "missing data must not be reported as 0%");
});

Deno.test("exam totals, percentages and pass/fail use school pass marks", async () => {
  const exams = [
    { school_id: "SCHA", id: "e1", academic_year: "2026-27", exam_name: "Term 1", standard_name: "Standard 5", section_name: null, subject_name: "Maths", exam_date: "2026-09-01", max_marks: 100, pass_marks: 35, is_published: true },
    { school_id: "SCHA", id: "e2", academic_year: "2026-27", exam_name: "Term 1", standard_name: "Standard 5", section_name: null, subject_name: "Science", exam_date: "2026-09-02", max_marks: 50, pass_marks: 18, is_published: true },
  ];
  const marks = [
    { school_id: "SCHA", exam_schedule_id: "e1", student_person_id: "A-1", marks_obtained: 90 },
    { school_id: "SCHA", exam_schedule_id: "e2", student_person_id: "A-1", marks_obtained: 45 },
    { school_id: "SCHA", exam_schedule_id: "e1", student_person_id: "A-2", marks_obtained: 30 },
    { school_id: "SCHA", exam_schedule_id: "e2", student_person_id: "A-2", marks_obtained: 20 },
  ];
  const db = new FakeDb({ school_people: people, school_exam_schedules: exams, school_exam_marks: marks });
  const out = JSON.parse((await runTool(ctxFor(["examination"], db), "get_exam_results", { exam_name: "Term 1" })).content);
  const maths = out.subject_summary.find((s: Row) => s.subject === "Maths");
  assertEquals(maths.average_percent, 60);
  assertEquals(maths.passed, 1);
  assertEquals(maths.failed, 1);
  const top = out.top_students[0];
  assertEquals(top.student_id, "A-1");
  assertEquals(top.total, 135);
  assertEquals(top.percent, 90);
  assertEquals(out.bottom_students[0].failed_subjects, ["Maths"]);
});

Deno.test("fee expected/paid/pending per student", async () => {
  const db = new FakeDb({
    school_people: people,
    school_fee_structures: [{ school_id: "SCHA", id: "f1", academic_year: "2026-27", standard_name: "Standard 5", fee_name: "Tuition", amount: 10000, due_date: "2026-07-01", is_active: true }],
    school_fee_payments: [{ school_id: "SCHA", id: "p1", fee_structure_id: "f1", student_person_id: "A-1", academic_year: "2026-27", paid_amount: 10000, payment_method: "UPI", paid_on: "2026-12-02", receipt_number: "R1" },
      { school_id: "SCHA", id: "p2", fee_structure_id: "f1", student_person_id: "A-2", academic_year: "2026-27", paid_amount: 4000, payment_method: "Cash", paid_on: "2026-11-20", receipt_number: "R2" }],
  });
  const out = JSON.parse((await runTool(ctxFor(["fee_analysis"], db), "get_fee_summary", {})).content);
  assertEquals(out.totals.expected, 20000);
  assertEquals(out.totals.collected, 14000);
  assertEquals(out.totals.pending, 6000);
  assertEquals(out.totals.collection_rate_percent, 70);
  assertEquals(out.this_month_vs_last.this_month.collected, 10000);
  assertEquals(out.this_month_vs_last.last_month.collected, 4000);
  const pend = JSON.parse((await runTool(ctxFor(["fee_analysis"], db), "get_pending_fees", {})).content);
  assertEquals(pend.students[0].id, "A-2");
  assertEquals(pend.students[0].pending, 6000);
});

Deno.test("announcement drafts need the Announcements page even with the capability", async () => {
  const r = await runTool(ctxFor(["workflows"], explodingDb, { pages: ["Students"] }), "propose_announcement_draft", { title: "Holiday", body: "School closed on Friday for maintenance." });
  assert(r.isError && r.content.includes("permission_denied"));
});

Deno.test("data errors become a clear tool error, not an exception", async () => {
  const failing = { from() { return { select() { return this; }, eq() { return this; }, order() { return this; }, range() { return Promise.resolve({ data: null, error: { message: "boom" } }); } }; } };
  const r = await runTool(ctxFor(["student_analytics"], failing), "search_students", {});
  assert(r.isError && r.content.includes("data_retrieval_failed"));
  await assertRejects(() => Promise.reject(new AiError("internal", "x")));
});
