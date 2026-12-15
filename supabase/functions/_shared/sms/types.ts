// Provider-adapter contract. Add a provider by implementing SmsProvider and registering it in providers.ts.

export type ProviderId = "msg91" | "mock";

export type VerifyResult =
  | { ok: true; balance: number | null; hint: string }
  | { ok: false; authFailure: boolean; error: string };

export type ProviderTemplate = {
  providerTemplateId: string;
  name: string;
  /** Registered DLT text with every variable written as {#var#}. */
  body: string;
  /** Provider variable names in the order they appear in body. */
  providerVars: string[];
  dltTemplateId: string | null;
  sender: string | null;
  approved: boolean;
  status: string;
};

export type SendInput = {
  secret: string;
  /** E.164, e.g. +919876543210 */
  to: string;
  providerTemplateId: string;
  dltTemplateId: string | null;
  sender: string;
  /** provider variable name → value */
  vars: Record<string, string>;
  /** Fully rendered DLT text (used by providers that send text, and for logs). */
  text: string;
};

export type SendResult =
  | { ok: true; providerMessageId: string; raw: unknown }
  | { ok: false; kind: "temporary" | "permanent" | "auth"; code: string; error: string; raw: unknown };

export type DeliveryReport = {
  providerMessageId: string;
  phone: string | null;
  statusCode: string;
  mapped: "sent" | "delivered" | "failed" | "unknown";
  reason: string | null;
  credits: number | null;
  reportedAt: string | null;
  raw: unknown;
};

export interface SmsProvider {
  id: ProviderId;
  simulated: boolean;
  /** Validates the credential shape before any network call. Returns an error message or null. */
  validateSecret(secret: string): string | null;
  verify(secret: string): Promise<VerifyResult>;
  getTemplate(secret: string, providerTemplateId: string): Promise<ProviderTemplate | { error: string; authFailure?: boolean }>;
  send(input: SendInput): Promise<SendResult>;
  parseReports(body: unknown): DeliveryReport[];
}
