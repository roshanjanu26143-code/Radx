// Leak tests: what leaves for the outside AI model, and what comes back.
// Run: DENO_NO_PACKAGE_JSON=1 deno test --no-config -A supabase/functions/_shared/ai/tests/
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { handleChat } from "../chat.ts";
import { AiError } from "../http.ts";
import { loadKnownPeople, PrivacyShield } from "../privacy.ts";
import type { MessageParam } from "../provider.ts";

const PEOPLE = {
  names: ["Arun Kumar", "S. Priya", "Tamil Selvan", "Joy Grace", "Mark Antony", "Meenakshi Sundaram", "அருண் குமார்", "Ramesh"],
  ids: ["2026RADXSTU0001", "2026RADXTCH0007"],
};
const shield = () => new PrivacyShield(PEOPLE, { id: "2026RADXID000009", name: "Green Valley School" }, "attendance exam results subject Tamil");

Deno.test("names, record numbers, contacts and the school's name are hidden and come back exactly", () => {
  const cases = [
    "How is Arun Kumar doing? Call +91 98765 43210 or 9876543210.",
    "arun's attendance and S. Priya's marks for 2026RADXSTU0001",
    "Mail parent.one@example.com, Aadhaar 2345 6789 0123, PAN ABCDE1234F",
    "Green Valley School (2026RADXID000009) teacher Mark Antony",
    "அருண் குமார் வருகை",
    "Tamil Selvan scored 45 in Tamil",
    "Joy Grace was absent on 2026-12-15",
  ];
  for (const text of cases) {
    const s = shield(), out = s.hideText(text);
    for (const secret of ["Arun", "arun", "Priya", "98765", "9876543210", "0001", "example.com", "6789", "ABCDE", "Green Valley", "000009", "Antony", "அருண்", "Selvan", "Joy", "Grace"]) {
      assert(!out.includes(secret), `${secret} left the system in: ${out}`);
    }
    assertEquals(s.restoreText(out), text);
    assertEquals(s.hideText(out), out, "hiding twice changes nothing");
  }
});

Deno.test("ordinary questions reach the model unchanged", () => {
  for (const text of [
    "Show the Tamil exam results for Standard 8 A between 2026-06-01 and 2026-12-15",
    "Which standard has the lowest attendance this month?", "Mark the due date for fees: 45000 pending, 6 of 10 periods",
    "Student Attendance report for Standard 10", "How do we address the issue of late fees?", "Teacher Allotment for Standard 5",
    "[Context for this message: today is 2026-12-15 (India Standard Time), current time 2026-12-15 10:30. User role: Admin.]",
  ]) assertEquals(shield().hideText(text), text);
});

Deno.test("a new admission typed in chat is hidden before the person exists in the school", () => {
  const s = shield();
  const text = "Register student Kavin Raj, father Velu Pandian, mobile 9123456780, date of birth 12/03/2015, address: 14 Temple Road, Karur, standard 5";
  const out = s.hideText(text);
  for (const secret of ["Kavin", "Raj", "Velu", "Pandian", "9123456780", "12/03/2015", "14 Temple", "Karur"]) assert(!out.includes(secret), `${secret} left in: ${out}`);
  assert(out.includes("standard 5"), out);
  const dob = /\{\{D\d+\}\}/.exec(out)![0];
  assertEquals(s.restoreText(dob), "2015-03-12", "tools receive the date in the form they need");
  assert(!shield().hideText("the student name is kavin raj, standard 5").includes("kavin"));
});

Deno.test("tool results: personal fields are hidden whole, figures stay", () => {
  const s = shield();
  const hidden = s.hideMessages([{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: JSON.stringify({
    people: [{ id: "X-77", name: "Zaheer Q", work_phone: "044-223344", subject_or_role: "Physics", missing_fields: ["phone"] }], total: 45, teacher: "not assigned", series: [{ name: "Attendance", values: [90] }],
  }) }] }] as unknown as MessageParam[]);
  const text = JSON.stringify(hidden);
  for (const secret of ["X-77", "Zaheer", "044-223344"]) assert(!text.includes(secret), text);
  for (const kept of ["Physics", "45", "not assigned", "Attendance", "missing_fields"]) assert(text.includes(kept), kept);
  assert(!s.hideText("Zaheer again").includes("Zaheer"), "a name learned from a record stays hidden later");
});

Deno.test("placeholders split across a stream are restored; unknown ones never show another value", () => {
  const s = shield();
  const token = s.hideText("Arun Kumar");
  let shown = "";
  const out = s.stream((t) => { shown += t; });
  for (const ch of `Hello ${token}, {{P99}} {x} {`) out.push(ch);
  out.flush();
  assertEquals(shown, "Hello Arun Kumar, (not available) {x} {");
});

Deno.test("known names are read for one school only, and a failure stops the request", async () => {
  const seen: unknown[] = [];
  const db = (error: unknown) => ({ from: () => { const q = { select: () => q, eq: (c: string, v: unknown) => { seen.push([c, v]); return q; }, order: () => q, range: () => Promise.resolve({ data: [{ person_id: "P1", full_name: "Anbu" }], error }) }; return q; } }) as never;
  assertEquals((await loadKnownPeople(db(null), "SCHOOL-X")).names, ["Anbu"]);
  assertEquals(seen, [["school_id", "SCHOOL-X"]]);
  await assertRejects(() => loadKnownPeople(db({ message: "down" }), "SCHOOL-Y"), AiError, "nothing was sent");
});

// ---------- whole chat, with Supabase and Gemini replaced at the network edge ----------
type Row = Record<string, unknown>;
Deno.test("whole chat: Gemini never receives personal data, the user gets the real answer, other schools stay out", async () => {
  const person = (school: string, id: string, name: string, phone: string): Row => ({
    id, school_id: school, person_id: id, record_type: "Student", full_name: name, created_at: "2026-06-01T00:00:00Z", name, father: `${name} Senior`,
    details: { name, joining_standard: "Standard 5", section: "A", gender: "Female", father_phone: phone, address: "9 Mill Road" },
  });
  const people = [person("SCHA", "SCHA-S-1", "Kaviya Mohan", "+919876501234"), person("SCHB", "SCHB-S-1", "Outsider Bala", "+919876509999")];
  const sentToGemini: string[] = [], saved: Row[] = [], userReads: string[] = [];
  const env = { SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", GEMINI_API_KEY: "secret-key" };
  for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
  Deno.env.delete("ANTHROPIC_API_KEY");
  const realFetch = globalThis.fetch;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json", "Content-Range": "0-0/1" } });
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init), url = new URL(req.url), raw = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
    if (url.hostname === "generativelanguage.googleapis.com") {
      sentToGemini.push(raw);
      const body = JSON.parse(raw);
      const last = body.contents.at(-1).parts[0];
      if (!last.functionResponse) {
        const name = /\{\{P\d+\}\}/.exec(raw.slice(raw.indexOf('"contents"')))![0];
        return json({ candidates: [{ content: { parts: [{ functionCall: { name: "search_students", args: { query: name } }, thoughtSignature: "SIG" }] }, finishReason: "STOP" }] });
      }
      const found = last.functionResponse.response.output;
      return json({ candidates: [{ content: { parts: [{ text: `${found.students[0].name} (${found.students[0].id}) is in ${found.students[0].standard}. Matches: ${found.total_matches}` }] }, finishReason: "STOP" }] });
    }
    if (url.pathname === "/auth/v1/user") return json({ id: "11111111-1111-4111-8111-111111111111", aud: "authenticated", email: "head@example.com" });
    if (url.pathname.endsWith("/rpc/ai_internal_access")) return json({ member: true, is_admin: true, role: "Admin", pages: [], school_status: "active", service_enabled: true, role_enabled: true, capabilities: ["student_analytics"], retention_days: 30, allowed: true, reason: null });
    if (url.pathname.endsWith("/rpc/ai_internal_check_quota")) return json({ allowed: true, chat_effort: "low", max_output_tokens: 1000 });
    const table = url.pathname.split("/").at(-1)!;
    const object = (req.headers.get("Accept") || "").includes("vnd.pgrst.object");
    if (req.method === "POST") { const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), status: "complete", ...JSON.parse(raw) }; saved.push({ table, ...row }); return json(object ? row : [row], 201); }
    if (req.method === "PATCH") return json([]);
    const school = url.searchParams.get("school_id")?.replace("eq.", "");
    if (table === "school_people") {
      if (!req.headers.get("Authorization")!.includes("service")) userReads.push(school || "ALL SCHOOLS");
      return json(people.filter((p) => !school || p.school_id === school));
    }
    if (table === "school_tenants") return json([{ school_name: "Lotus Public School" }]);
    if (table === "ai_platform_models") return json([{ provider: "google", model_id: "gemini-x", display_name: "G", data_terms: "may_train", input_cost_per_mtok: 0, output_cost_per_mtok: 0 }]);
    if (table === "ai_messages") return json(saved.filter((r) => r.table === "ai_messages"));
    return json([]);
  };
  try {
    const res = await handleChat(new Request("https://fn.test", { method: "POST", headers: { Authorization: "Bearer user-token" } }), { school_id: "SCHA", message: "Find Kaviya, her father's number is 98765 01234, at Lotus Public School" });
    const events = await res.text();
    assertEquals(sentToGemini.length, 2);
    for (const body of sentToGemini) for (const secret of ["Kaviya", "Mohan", "SCHA", "98765", "01234", "Lotus", "Mill Road", "head@example.com", "11111111", "Bala", "SCHB", "secret-key", "user-token"]) {
      assert(!body.includes(secret), `${secret} was sent to Gemini: ${body.slice(body.indexOf('"contents"'))}`);
    }
    assert(events.includes("Kaviya Mohan (SCHA-S-1) is in Standard 5. Matches: 1"), events);
    assert(!events.includes("{{") && !events.includes("Outsider"), events);
    assertEquals([...new Set(userReads)], ["SCHA"]);
    const stored = JSON.stringify(saved.filter((r) => r.table === "ai_messages"));
    assert(stored.includes("Kaviya Mohan") && !stored.includes("{{P"), "the school's own history keeps real values, never the placeholder list");
  } finally {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(env)) Deno.env.delete(k);
  }
});
