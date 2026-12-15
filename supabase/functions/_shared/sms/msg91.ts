// MSG91 adapter (India, DLT). Uses only official MSG91 HTTP APIs:
//  - Send:      POST https://control.msg91.com/api/v5/flow            (header authkey; template_id + recipients[{mobiles, var...}])
//  - Template:  POST https://control.msg91.com/api/v5/sms/getTemplateVersions  (header authkey; body {template_id})
//  - Balance:   GET  https://control.msg91.com/api/balance.php?authkey=…&type=4 (4 = transactional route)
//  - Delivery:  MSG91 "Webhook (New)" → On Report Received, JSON. One event per number.
import type { DeliveryReport, ProviderTemplate, SendInput, SendResult, SmsProvider, VerifyResult } from "./types.ts";

const BASE = "https://control.msg91.com";
const TIMEOUT_MS = 15000;

async function call(url: string, init: RequestInit): Promise<{ status: number; text: string; json: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* plain text */ }
    return { status: res.status, text, json };
  } finally {
    clearTimeout(timer);
  }
}

const AUTH_WORDS = /auth|unauthori[sz]ed|invalid\s*(auth)?key|authkey/i;

function hint(secret: string) {
  return "••••" + secret.slice(-4);
}

/** "Hi ##name##, fee ##var2##" → { body: "Hi {#var#}, fee {#var#}", vars: ["name","var2"] }. DLT-style {#var#} is kept as is. */
export function toDltBody(templateData: string): { body: string; vars: string[] } {
  const vars: string[] = [];
  let anon = 0;
  const body = (templateData || "").replace(/##([A-Za-z0-9_]{1,30})##|\{#var#\}/g, (_m, name?: string) => {
    vars.push(name ?? `var${++anon}`);
    return "{#var#}";
  });
  return { body, vars };
}

const truthy = (v: unknown) => v === true || v === 1 || v === "1" || (typeof v === "string" && /^(true|yes|approved|verified|active)$/i.test(v));

export function mapMsg91Status(code: string): DeliveryReport["mapped"] {
  if (code === "1") return "delivered";
  if (code === "0") return "sent";
  if (["2", "9", "16", "17", "20", "25"].includes(code)) return "failed";
  return "unknown";
}

const FAILURE_TEXT: Record<string, string> = {
  "2": "Failed at operator", "9": "Number is on NDNC (promotional only)", "16": "Rejected", "17": "Blocked number",
  "20": "Country code blocked", "25": "Rejected",
};

function parseMaybeJson(v: unknown): unknown {
  if (typeof v === "string" && /^\s*[\[{]/.test(v)) { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

export const msg91: SmsProvider = {
  id: "msg91",
  simulated: false,

  validateSecret(secret) {
    if (!/^[A-Za-z0-9]{16,64}$/.test(secret)) return "The MSG91 Auth Key should be 16-64 letters and digits. Copy it from MSG91 → Authkey.";
    return null;
  },

  async verify(secret): Promise<VerifyResult> {
    try {
      const r = await call(`${BASE}/api/balance.php?authkey=${encodeURIComponent(secret)}&type=4`, { method: "GET" });
      const n = Number(r.text.trim());
      if (r.status === 200 && r.text.trim() !== "" && Number.isFinite(n)) return { ok: true, balance: n, hint: hint(secret) };
      const message = (r.json?.message || r.json?.msg || r.text || `HTTP ${r.status}`).toString().slice(0, 300);
      return { ok: false, authFailure: r.status === 401 || AUTH_WORDS.test(message), error: `MSG91 rejected the key: ${message}` };
    } catch (e) {
      return { ok: false, authFailure: false, error: `Could not reach MSG91: ${(e as Error).message}` };
    }
  },

  async getTemplate(secret, providerTemplateId) {
    try {
      const r = await call(`${BASE}/api/v5/sms/getTemplateVersions`, {
        method: "POST",
        headers: { authkey: secret, accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ template_id: providerTemplateId }),
      });
      if (r.status === 401) return { error: "MSG91 rejected the Auth Key (401).", authFailure: true };
      const data: any[] = Array.isArray(r.json?.data) ? r.json.data : [];
      if (r.json?.hasError || r.json?.status === "error" || r.json?.status === "fail" || data.length === 0) {
        const msg = (Array.isArray(r.json?.errors) ? r.json.errors.join(", ") : r.json?.errors || r.json?.message || "Template not found").toString();
        return { error: `MSG91: ${msg}`.slice(0, 300), authFailure: AUTH_WORDS.test(msg) };
      }
      const v = data.find((d) => truthy(d.active_status)) ?? data[0];
      const { body, vars } = toDltBody(String(v.template_data ?? ""));
      const dlt = String(v.DLT_ID ?? v.dlt_id ?? "").trim();
      const approved = truthy(v.dlt_verified) && !v.reject_reason;
      const tpl: ProviderTemplate = {
        providerTemplateId,
        name: String(v.template_name || providerTemplateId).slice(0, 120),
        body,
        providerVars: vars,
        dltTemplateId: /^[0-9]{10,25}$/.test(dlt) ? dlt : null,
        sender: v.sender_id ? String(v.sender_id).toUpperCase() : null,
        approved,
        status: approved ? "approved" : v.reject_reason ? "rejected" : String(v.status ?? "pending"),
      };
      return tpl;
    } catch (e) {
      return { error: `Could not reach MSG91: ${(e as Error).message}` };
    }
  },

  async send(input: SendInput): Promise<SendResult> {
    const recipient: Record<string, string> = { mobiles: input.to.replace(/^\+/, "") };
    for (const [k, v] of Object.entries(input.vars)) recipient[k] = v;
    try {
      const r = await call(`${BASE}/api/v5/flow`, {
        method: "POST",
        headers: { authkey: input.secret, accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ template_id: input.providerTemplateId, short_url: "0", recipients: [recipient] }),
      });
      const raw = r.json ?? { text: r.text.slice(0, 500) };
      if (r.status >= 200 && r.status < 300 && r.json?.type === "success" && r.json?.message) {
        return { ok: true, providerMessageId: String(r.json.message), raw };
      }
      const msg = String(r.json?.message ?? r.text ?? `HTTP ${r.status}`).slice(0, 300);
      if (r.status === 401 || AUTH_WORDS.test(msg)) return { ok: false, kind: "auth", code: String(r.status), error: msg, raw };
      if (r.status === 429 || r.status >= 500 || /balance|credit|timeout|try again|temporar/i.test(msg)) {
        return { ok: false, kind: "temporary", code: String(r.status), error: msg, raw };
      }
      return { ok: false, kind: "permanent", code: String(r.json?.code ?? r.status), error: msg, raw };
    } catch (e) {
      return { ok: false, kind: "temporary", code: "NETWORK", error: `Could not reach MSG91: ${(e as Error).message}`, raw: null };
    }
  },

  parseReports(body: unknown): DeliveryReport[] {
    const out: DeliveryReport[] = [];
    const parsed = parseMaybeJson(body) as any;
    const items: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : parsed ? [parsed] : [];
    for (const raw of items) {
      const item = parseMaybeJson(raw) as any;
      if (!item || typeof item !== "object") continue;
      const requestId = String(item.requestId ?? item.request_id ?? "").trim();
      if (!requestId) continue;
      // Legacy format: { requestId, report: [{ number, status, desc, date }] }
      const legacy = parseMaybeJson(item.report);
      if (Array.isArray(legacy)) {
        for (const rep of legacy) {
          const code = String(rep?.status ?? "");
          out.push({ providerMessageId: requestId, phone: rep?.number ? String(rep.number) : null, statusCode: code, mapped: mapMsg91Status(code),
            reason: mapMsg91Status(code) === "failed" ? String(rep?.desc || FAILURE_TEXT[code] || "") || null : null,
            credits: null, reportedAt: rep?.date ? new Date(String(rep.date).replace(" ", "T") + "+05:30").toISOString() : null, raw: rep });
        }
        continue;
      }
      const code = String(item.status ?? item.statusCode ?? "");
      const numbers = parseMaybeJson(item.telNum ?? item.number ?? item.mobile);
      const list = Array.isArray(numbers) ? numbers.map(String) : [numbers == null ? null : String(numbers)];
      const credit = Number(item.credit);
      const when = item.deliveryTime ?? item.deliveryDate ?? null;
      for (const phone of list) {
        out.push({ providerMessageId: requestId, phone, statusCode: code, mapped: mapMsg91Status(code),
          reason: mapMsg91Status(code) === "failed" ? String(item.failureReason || FAILURE_TEXT[code] || "") || null : null,
          credits: Number.isFinite(credit) ? credit : null,
          reportedAt: when && !Number.isNaN(Date.parse(when)) ? new Date(when).toISOString() : null, raw: item });
      }
    }
    return out;
  },
};
