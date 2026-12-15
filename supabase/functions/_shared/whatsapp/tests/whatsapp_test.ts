// Run: deno test --allow-env supabase/functions/_shared/whatsapp/tests/
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { validSignature } from "../signature.ts";
import { buildTemplatePayload } from "../message-service.ts";
import { extractVariables, templateRow, validateTemplateRequest } from "../template-sync.ts";
import { classifyMetaError } from "../graph.ts";

Deno.env.set("WHATSAPP_TOKEN_ENCRYPTION_KEY", btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
const { encryptSecret, decryptSecret } = await import("../token-service.ts");

async function sign(body: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return "sha256=" + [...mac].map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.test("webhook signature: valid accepted, tampered/missing/wrong-secret rejected", async () => {
  const body = '{"object":"whatsapp_business_account","entry":[]}';
  const raw = new TextEncoder().encode(body);
  const sig = await sign(body, "app-secret");
  assert(await validSignature(raw, sig, "app-secret"));
  assert(!(await validSignature(new TextEncoder().encode(body + " "), sig, "app-secret")));
  assert(!(await validSignature(raw, sig, "other-secret")));
  assert(!(await validSignature(raw, null, "app-secret")));
  assert(!(await validSignature(raw, "sha1=abc", "app-secret")));
});

Deno.test("token encryption round-trips and is bound to the school", async () => {
  const enc = await encryptSecret("EAAG-token-123", "SCHA", "business_token");
  assert(!enc.ciphertext.includes("EAAG"));
  assertEquals(await decryptSecret(enc.ciphertext, enc.iv, "SCHA", "business_token"), "EAAG-token-123");
  await assertRejects(() => decryptSecret(enc.ciphertext, enc.iv, "SCHB", "business_token"));
  await assertRejects(() => decryptSecret(enc.ciphertext, enc.iv, "SCHA", "registration_pin"));
});

Deno.test("template payload: named and positional parameters", () => {
  const named = buildTemplatePayload({ to: "+91 98765 43210", templateName: "student_absent", language: "en", parameterFormat: "NAMED",
    body: [{ name: "student_name", text: "Asha" }], header: [] });
  assertEquals(named.to, "919876543210");
  assertEquals(named.template.components![0], { type: "body", parameters: [{ type: "text", parameter_name: "student_name", text: "Asha" }] });
  const pos = buildTemplatePayload({ to: "+919876543210", templateName: "fee", language: "en_US", parameterFormat: "POSITIONAL",
    body: [{ name: "1", text: "A" }, { name: "2", text: "B" }], header: [{ name: "1", text: "H" }] });
  assertEquals(pos.template.components!.map((c: any) => c.type), ["header", "body"]);
  assertEquals(pos.template.components![1].parameters[1], { type: "text", text: "B" });
  const none = buildTemplatePayload({ to: "+919876543210", templateName: "hello_world", language: "en_US", parameterFormat: "POSITIONAL", body: [], header: [] });
  assertEquals("components" in none.template, false);
});

Deno.test("template variables and validation", () => {
  assertEquals(extractVariables("Dear {{parent_name}}, {{student_name}} was absent on {{date}}. {{student_name}}"), ["parent_name", "student_name", "date"]);
  assertEquals(extractVariables("{{2}} and {{1}} and {{10}}"), ["1", "2", "10"]);
  const row = templateRow("SCHA", "w1", { id: "9", name: "x", language: "en", status: "approved", category: "utility", components: [{ type: "BODY", text: "Hi {{1}}" }] });
  assertEquals([row.status, row.category, row.parameter_format, row.variables], ["APPROVED", "UTILITY", "POSITIONAL", ["1"]]);
  const base = { name: "fee_due", language: "en", category: "UTILITY" as const, body: "Dear parent, fee of {{amount}} is due.", examples: { amount: "1,000" } };
  assertEquals(validateTemplateRequest(base), null);
  assert(validateTemplateRequest({ ...base, name: "Fee Due" }));
  assert(validateTemplateRequest({ ...base, body: "{{amount}} is due" }));
  assert(validateTemplateRequest({ ...base, examples: {} }));
  assert(validateTemplateRequest({ ...base, body: "Pay {{1}} now." }));
});

Deno.test("Meta error classification drives retry vs fail vs reconnect", () => {
  assertEquals(classifyMetaError("190", 400), "auth");
  assertEquals(classifyMetaError("130429", 400), "transient");
  assertEquals(classifyMetaError("131016", 503), "transient");
  assertEquals(classifyMetaError("network", 0), "transient");
  assertEquals(classifyMetaError("131026", 400), "permanent");
  assertEquals(classifyMetaError("132001", 404), "permanent");
});
