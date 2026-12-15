// deno test supabase/functions/_shared/sms/msg91_test.ts
import { mapMsg91Status, msg91, toDltBody } from "./msg91.ts";
import { providerVars } from "./providers.ts";

function eq(a: unknown, b: unknown, label: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

Deno.test("MSG91 ##var## template becomes DLT {#var#} with ordered names", () => {
  eq(toDltBody("Dear Parent, ##name## was absent on ##date##. -ALPHA"), { body: "Dear Parent, {#var#} was absent on {#var#}. -ALPHA", vars: ["name", "date"] }, "convert");
  eq(toDltBody("Fee {#var#} due"), { body: "Fee {#var#} due", vars: ["var1"] }, "dlt passthrough");
});

Deno.test("status codes map to RADX delivery statuses", () => {
  eq(["1", "0", "2", "9", "16", "17", "20", "25", "8"].map(mapMsg91Status), ["delivered", "sent", "failed", "failed", "failed", "failed", "failed", "failed", "unknown"], "map");
});

Deno.test("new webhook format, stringified number array, one report per number", () => {
  const r = msg91.parseReports({ requestId: "abc123", telNum: "[\"919876500001\",\"919876500002\"]", status: "2", failureReason: "Absent subscriber", credit: "1" });
  eq(r.length, 2, "count");
  eq([r[0].phone, r[0].mapped, r[0].reason, r[0].credits], ["919876500001", "failed", "Absent subscriber", 1], "fields");
});

Deno.test("legacy webhook format with report array", () => {
  const r = msg91.parseReports({ data: [{ requestId: "r1", report: [{ number: "919876500001", status: "1", desc: "DELIVERED", date: "2026-12-15 10:00:00" }] }] });
  eq([r.length, r[0].mapped, r[0].providerMessageId], [1, "delivered", "r1"], "legacy");
});

Deno.test("reports without requestId are ignored", () => {
  eq(msg91.parseReports([{ status: "1" }, "junk", null]).length, 0, "ignored");
});

Deno.test("provider variables follow the admin mapping order", () => {
  eq(providerVars([{ provider_var: "name" }, { provider_var: "date" }], ["Ravi", "15-Dec"]), { name: "Ravi", date: "15-Dec" }, "vars");
});

Deno.test("auth key shape validation", () => {
  eq(msg91.validateSecret("short"), "The MSG91 Auth Key should be 16-64 letters and digits. Copy it from MSG91 → Authkey.", "bad");
  eq(msg91.validateSecret("123456ABCDEFabcdef123456"), null, "good");
});
