import { msg91 } from "./msg91.ts";
import { mock } from "./mock.ts";
import type { SmsProvider } from "./types.ts";

export function mockEnabled(): boolean {
  return Deno.env.get("SMS_ENABLE_MOCK_PROVIDER") === "true";
}

export function getProvider(id: string): SmsProvider | null {
  if (id === "msg91") return msg91;
  if (id === "mock" && mockEnabled()) return mock;
  return null;
}

/** Build provider variables from the template mapping (ordered) and the rendered values (same order). */
export function providerVars(mapping: unknown, values: unknown): Record<string, string> {
  const m = Array.isArray(mapping) ? mapping : [];
  const v = Array.isArray(values) ? values : [];
  const out: Record<string, string> = {};
  m.forEach((slot: any, i: number) => { if (slot?.provider_var) out[String(slot.provider_var)] = String(v[i] ?? ""); });
  return out;
}
