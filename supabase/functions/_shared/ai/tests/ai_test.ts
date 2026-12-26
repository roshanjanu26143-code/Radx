// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config -A supabase/functions/_shared/ai/tests/
import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { zipSync, strToU8 } from "npm:fflate@0.8.2";
import { chunkPages, extractText, parseTranscript, pdfPageCount, validateFile } from "../documents.ts";
import { readScannedPdf } from "../admin.ts";
import { PDF_PAGE_MARKER } from "../provider.ts";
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
  then<T>(resolve: (v: { data: Row[]; error: null }) => T, reject?: (e: unknown) => T) { return this.range(0, 1e9).then(resolve, reject); }
}
class FakeDb {
  year: unknown = null;
  rpc() { return Promise.resolve({ data: this.year, error: null }); }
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

Deno.test("a finished academic year never uses the classes of today, and the active year is the default", async () => {
  const fee = (id: string, year: string) => ({ school_id: "SCHA", id, academic_year: year, standard_name: "Standard 5", fee_name: "Tuition", amount: 10000, due_date: null, is_active: true });
  const db = new FakeDb({ school_people: people, school_fee_structures: [fee("f0", "2025-26"), fee("f1", "2026-27"), fee("f2", "2027-28")], school_fee_payments: [] });
  db.year = { name: "2026-27", next: "2027-28", archived: ["2025-26"] };
  const now = JSON.parse((await runTool(ctxFor(["fee_analysis"], db), "get_fee_summary", {})).content);
  assertEquals([now.academic_year, now.totals.expected], ["2026-27", 20000]);
  const old = JSON.parse((await runTool(ctxFor(["fee_analysis"], db), "get_pending_fees", { academic_year: "2025-26" })).content);
  assert(old.data_status.includes("archived") && !old.students);
});

Deno.test("approved discounts and All Standards fees are counted; pending discounts are not", async () => {
  const db = new FakeDb({
    school_people: people,
    school_fee_structures: [{ school_id: "SCHA", id: "f1", academic_year: "2026-27", standard_name: "All Standards", fee_name: "Tuition", amount: 10000, due_date: "2026-07-01", is_active: true }],
    school_fee_payments: [{ school_id: "SCHA", id: "p1", fee_structure_id: "f1", student_person_id: "A-2", academic_year: "2026-27", paid_amount: 4000, payment_method: "Cash", paid_on: "2026-11-20", receipt_number: "R1" }],
    school_fee_discounts: [{ school_id: "SCHA", id: "d1", fee_structure_id: "f1", student_person_id: "A-2", discount_amount: 1500, status: "approved" },
      { school_id: "SCHA", id: "d2", fee_structure_id: "f1", student_person_id: "A-1", discount_amount: 9000, status: "pending" },
      { school_id: "SCHB", id: "d3", fee_structure_id: "f1", student_person_id: "A-1", discount_amount: 9000, status: "approved" }],
  });
  const out = JSON.parse((await runTool(ctxFor(["fee_analysis"], db), "get_fee_summary", {})).content);
  assertEquals(out.totals.discounts, 1500);
  assertEquals(out.totals.pending, 14500);
});

Deno.test("absent students are counted on their own, not as a zero", async () => {
  const db = new FakeDb({
    school_people: people,
    school_exam_schedules: [{ school_id: "SCHA", id: "e1", academic_year: "2026-27", exam_name: "Term 1", standard_name: "Standard 5", section_name: null, subject_name: "Maths", exam_date: "2026-09-01", max_marks: 100, pass_marks: 35, is_published: true }],
    school_exam_marks: [{ school_id: "SCHA", exam_schedule_id: "e1", student_person_id: "A-1", marks_obtained: 80, is_absent: false }, { school_id: "SCHA", exam_schedule_id: "e1", student_person_id: "A-2", marks_obtained: null, is_absent: true }],
  });
  const out = JSON.parse((await runTool(ctxFor(["examination"], db), "get_exam_results", { exam_name: "Term 1" })).content);
  assertEquals(out.subject_summary[0].absent, 1);
  assertEquals(out.subject_summary[0].average_percent, 80);
  assertEquals(out.subject_summary[0].students_with_marks, 1);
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

// ---------- scanned PDFs ----------
function blankPdf(pages: number): Uint8Array {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ");
  const objs = [`1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj`, `2 0 obj<</Type/Pages/Kids[${kids}]/Count ${pages}>>endobj`,
    ...Array.from({ length: pages }, (_, i) => `${3 + i} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj`)];
  let body = "%PDF-1.4\n"; const offsets: number[] = [];
  for (const o of objs) { offsets.push(body.length); body += o + "\n"; }
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return strToU8(body);
}

Deno.test("scanned PDF: no text layer is detected and pages are counted", async () => {
  const pdf = blankPdf(3);
  assertEquals(validateFile("scan.pdf", pdf, 1e6), "application/pdf");
  assertEquals(await extractText("scan.pdf", pdf), []);
  assertEquals(await pdfPageCount(pdf), 3);
});

Deno.test("scanned PDF transcript is split into pages; illegible pages are dropped", () => {
  const pages = parseTranscript("<<<PAGE 1>>>\nFee Policy\nLate fee: Rs 100\n<<<PAGE 2>>>\n[illegible]\n<<<PAGE 3>>>\n| Term | Due |\n|---|---|\n| 1 | June |", PDF_PAGE_MARKER);
  assertEquals(pages.map((p) => p.page), [1, 3]);
  assert(pages[0].text.includes("Late fee: Rs 100"));
  assert(pages[1].text.includes("| 1 | June |"));
  assertEquals(parseTranscript("No markers here", PDF_PAGE_MARKER), [{ page: 1, text: "No markers here" }]);
});

Deno.test("scanned PDF reading fails clearly without a model credential and enforces the page limit", async () => {
  Deno.env.delete("ANTHROPIC_API_KEY");
  const serviceDb = new FakeDb({ ai_platform_models: [{ provider: "anthropic", model_id: "claude-opus-5-5", display_name: "Claude Opus 5.5", data_terms: "no_training", input_cost_per_mtok: 4, output_cost_per_mtok: 20, purpose: "chat", is_enabled: true }] });
  const caller = { userId: "u1", schoolId: "SCHA", serviceDb } as unknown as Caller;
  await assertRejects(() => readScannedPdf(caller, blankPdf(2)), AiError, "has not configured");
  await assertRejects(() => readScannedPdf(caller, blankPdf(101)), AiError, "at most 100 pages");
});

Deno.test("a scanned PDF is never sent to a model that may train on it", async () => {
  Deno.env.set("GEMINI_API_KEY", "k");
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("the scan must not leave the system"); };
  try {
    const serviceDb = new FakeDb({ ai_platform_models: [{ provider: "google", model_id: "g", display_name: "G", data_terms: "may_train", purpose: "chat", is_enabled: true }] });
    await assertRejects(() => readScannedPdf({ userId: "u1", schoolId: "SCHA", serviceDb } as unknown as Caller, blankPdf(2)), AiError, "was not sent to the AI model");
  } finally { globalThis.fetch = realFetch; Deno.env.delete("GEMINI_API_KEY"); }
});

// ---------- Gemini (free provider) ----------
import { fromGeminiParts, GeminiHttpError, GeminiProvider, toGeminiContents, toGeminiTools } from "../gemini.ts";
import { chatModels, forAnthropic, isFailoverError, toAiError, type MessageParam } from "../provider.ts";

Deno.test("Gemini: response parts become text/tool_use blocks and keep the thought signature", () => {
  const blocks = fromGeminiParts([
    { text: "secret reasoning", thought: true },
    { text: "Checking " }, { text: "attendance." },
    { functionCall: { name: "get_attendance_summary", args: { standard: "5" } }, thoughtSignature: "SIG-A" },
    { functionCall: { name: "get_fee_summary", args: {} } },
  ]) as unknown as Record<string, unknown>[];
  assertEquals(blocks.length, 3);
  assertEquals(blocks[0], { type: "text", text: "Checking attendance." });
  assertEquals(blocks[1].type, "tool_use");
  assertEquals(blocks[1].name, "get_attendance_summary");
  assertEquals(blocks[1]._gemini_sig, "SIG-A");
  assertEquals(blocks[2]._gemini_sig, undefined);
  assert(String(blocks[1].id) !== String(blocks[2].id));
});

Deno.test("Gemini: history is translated with function names, signatures and merged roles", () => {
  const history = [
    { role: "user", content: [{ type: "text", text: "How is attendance?" }, { type: "text", text: "[Context]" }] },
    { role: "assistant", content: [
      { type: "thinking", thinking: "", signature: "x" },
      { type: "tool_use", id: "t1", name: "get_attendance_summary", input: { standard: "5" }, _gemini_sig: "SIG-A" },
      { type: "tool_use", id: "t2", name: "get_fee_summary", input: {} },
    ] },
    { role: "user", content: [
      { type: "tool_result", tool_use_id: "t1", content: '{"rate":92.5}' },
      { type: "tool_result", tool_use_id: "t2", content: '{"error":"permission_denied"}', is_error: true },
    ] },
    { role: "assistant", content: [{ type: "tool_use", id: "t3", name: "get_school_overview", input: {} }] },
  ] as unknown as MessageParam[];
  const contents = toGeminiContents(history);
  assertEquals(contents.map((c) => c.role), ["user", "model", "user", "model"]);
  assertEquals(contents[0].parts.length, 2);
  assertEquals(contents[1].parts, [
    { functionCall: { name: "get_attendance_summary", args: { standard: "5" } }, thoughtSignature: "SIG-A" },
    { functionCall: { name: "get_fee_summary", args: {} } },
  ]);
  assertEquals(contents[2].parts[0], { functionResponse: { name: "get_attendance_summary", response: { output: { rate: 92.5 } } } });
  assertEquals(contents[2].parts[1].functionResponse?.response, { error: { error: "permission_denied" } });
  // A call written by another model gets the documented skip value.
  assertEquals(contents[3].parts[0].thoughtSignature, "skip_thought_signature_validator");
});

Deno.test("Gemini: tools use full JSON schema; Anthropic never sees Gemini-only fields", () => {
  const tools = toGeminiTools(toolsFor(["school_info", "reports"] as Capability[]));
  const decl = tools![0].functionDeclarations;
  assert(decl.some((d) => d.name === "show_chart"));
  const chart = decl.find((d) => d.name === "show_chart")!;
  assertEquals((chart.parametersJsonSchema as { type: string }).type, "object");
  assert(!("eager_input_streaming" in chart));
  const cleaned = forAnthropic([{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "x", input: {}, _gemini_sig: "S" }] }] as unknown as MessageParam[]);
  assertEquals((cleaned[0].content as unknown as Record<string, unknown>[])[0], { type: "tool_use", id: "t1", name: "x", input: {} });
});

Deno.test("Gemini: one streamTurn round trip against a mocked API", async () => {
  Deno.env.set("GEMINI_API_KEY", "test-key");
  const realFetch = globalThis.fetch;
  let sent: { url: string; key: string | null; body: Record<string, unknown> } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent = { url, key: new Headers(init.headers).get("x-goog-api-key"), body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Attendance is 92.5%." , thoughtSignature: "SIG-T" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 40, thoughtsTokenCount: 60 },
      modelVersion: "gemini-3.8-flash",
    }), { status: 200 });
  }) as typeof fetch;
  try {
    let streamed = "";
    const result = await new GeminiProvider().streamTurn(
      { provider: "google", model_id: "gemini-3.8-flash", display_name: "Gemini", input_cost_per_mtok: 0, output_cost_per_mtok: 0 },
      { system: "SYS", messages: [{ role: "user", content: "hi" }], tools: [], maxTokens: 800, effort: "low", signal: new AbortController().signal, onText: (t) => { streamed += t; } },
    );
    assert(sent!.url.endsWith("/models/gemini-3.8-flash:generateContent"));
    assertEquals(sent!.key, "test-key");
    assertEquals((sent!.body.systemInstruction as { parts: { text: string }[] }).parts[0].text, "SYS");
    assertEquals(streamed, "Attendance is 92.5%.");
    assertEquals(result.stopReason, "end_turn");
    assertEquals(result.usage, { input: 1200, output: 100, cacheRead: 0, cacheWrite: 0 });
  } finally {
    globalThis.fetch = realFetch;
    Deno.env.delete("GEMINI_API_KEY");
  }
});

Deno.test("Gemini: quota and auth errors map to clear messages; 429 fails over", () => {
  assert(isFailoverError(new GeminiHttpError(429, "quota")));
  assert(!isFailoverError(new GeminiHttpError(400, "bad")));
  assert(toAiError(new GeminiHttpError(429, "quota")).message.includes("free AI model"));
  assertEquals(toAiError(new GeminiHttpError(403, "denied")).code, "provider_auth_failed");
  assertEquals(toAiError(new GeminiHttpError(400, "API key not valid")).code, "provider_auth_failed");
});

Deno.test("routing only uses models whose provider key is set", async () => {
  Deno.env.delete("ANTHROPIC_API_KEY");
  Deno.env.set("GEMINI_API_KEY", "k");
  try {
    const db = new FakeDb({ ai_platform_models: [
      { provider: "anthropic", model_id: "claude-opus-5-5", display_name: "Claude", input_cost_per_mtok: 4, output_cost_per_mtok: 20, purpose: "chat", is_enabled: true, priority: 10 },
      { provider: "google", model_id: "gemini-3.8-flash", display_name: "Gemini", input_cost_per_mtok: 0, output_cost_per_mtok: 0, purpose: "chat", is_enabled: true, priority: 30 },
    ] }) as unknown as Parameters<typeof chatModels>[0];
    const ready = await chatModels(db);
    assertEquals(ready.map((m) => m.model_id), ["gemini-3.8-flash"]);
    assertEquals((await chatModels(db, { includeUnconfigured: true })).length, 2);
  } finally {
    Deno.env.delete("GEMINI_API_KEY");
  }
});
