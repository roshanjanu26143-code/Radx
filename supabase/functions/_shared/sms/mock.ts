// Development-only simulated provider. Enabled only when the Edge Function secret SMS_ENABLE_MOCK_PROVIDER=true.
// Every row it touches is stored with is_simulated=true and the UI labels it "Simulated"; nothing is sent.
import type { SmsProvider } from "./types.ts";

export const mock: SmsProvider = {
  id: "mock",
  simulated: true,
  validateSecret: (secret) => (/^mock_[A-Za-z0-9]{4,40}$/.test(secret) ? null : "Simulated keys look like mock_test1234."),
  verify: async (secret) => (secret === "mock_invalid0" ? { ok: false, authFailure: true, error: "Simulated: invalid key" } : { ok: true, balance: 1000, hint: "••••" + secret.slice(-4) }),
  getTemplate: async (_secret, id) => ({
    providerTemplateId: id,
    name: `Simulated ${id}`,
    body: "SIMULATED: Dear Parent, {#var#} - {#var#}",
    providerVars: ["var1", "var2"],
    dltTemplateId: null,
    sender: null,
    approved: true,
    status: "approved (simulated)",
  }),
  send: async (input) => (input.to.endsWith("0000000000")
    ? { ok: false, kind: "permanent", code: "SIM", error: "Simulated permanent failure", raw: null }
    : { ok: true, providerMessageId: "sim-" + crypto.randomUUID(), raw: { simulated: true } }),
  parseReports: () => [],
};
