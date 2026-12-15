// Meta Graph API client for the WhatsApp Business Platform (Cloud API). Server-side only.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/

export const GRAPH_VERSION = Deno.env.get("META_GRAPH_API_VERSION") || "v25.0";
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export type MetaErrorKind = "auth" | "transient" | "permanent";

export class MetaApiError extends Error {
  code: string;
  subcode: string | null;
  httpStatus: number;
  kind: MetaErrorKind;
  constructor(message: string, code: string, subcode: string | null, httpStatus: number) {
    super(message);
    this.code = code;
    this.subcode = subcode;
    this.httpStatus = httpStatus;
    this.kind = classifyMetaError(code, httpStatus);
  }
}

// Token / permission problems: the school must reconnect. Messages are held, not failed.
const AUTH_CODES = new Set(["190", "102", "10", "200", "3", "131005"]);
// Temporary: retry with exponential backoff.
const TRANSIENT_CODES = new Set(["1", "2", "4", "17", "32", "613", "80007", "130429", "131016", "131048", "131056", "131000", "133004"]);

export function classifyMetaError(code: string, httpStatus: number): MetaErrorKind {
  if (AUTH_CODES.has(code) || httpStatus === 401) return "auth";
  if (TRANSIENT_CODES.has(code) || httpStatus === 429 || httpStatus >= 500 || httpStatus === 0) return "transient";
  return "permanent";
}

/** Friendly text for the errors school admins will actually see. */
export function explainMetaError(err: unknown): string {
  if (!(err instanceof MetaApiError)) return err instanceof Error ? err.message : String(err);
  const hints: Record<string, string> = {
    "190": "Meta authorization expired or was removed. Reconnect WhatsApp Business.",
    "200": "The app is missing a WhatsApp permission. Reconnect and approve every requested permission.",
    "10": "Permission denied by Meta. Reconnect and approve every requested permission.",
    "130429": "Meta rate limit reached. Messages will retry automatically.",
    "131026": "The recipient cannot receive this message (not on WhatsApp or old app version).",
    "131047": "More than 24 hours since the parent last replied; an approved template is required.",
    "131049": "Meta did not deliver this message to protect the user experience (per-user marketing limit).",
    "131051": "Unsupported message type.",
    "131056": "Too many messages to the same number in a short time. Will retry.",
    "132000": "Template variable count does not match the approved template.",
    "132001": "Template does not exist in this language or is not approved.",
    "132005": "Translated text too long for the template.",
    "132007": "Template content violates WhatsApp policy.",
    "132015": "Template is paused due to low quality.",
    "132016": "Template is disabled.",
    "133005": "Two-step verification PIN mismatch. Turn off two-step verification for this number in WhatsApp Manager, then reconnect.",
    "133010": "Phone number is not registered with the Cloud API.",
    "131030": "Recipient number is not in the allowed list (test mode). Add it in the Meta App Dashboard.",
    "368": "The Meta business account is restricted for policy reasons. Check Business Support Home.",
  };
  return hints[err.code] ? `${hints[err.code]} (Meta code ${err.code})` : `${err.message} (Meta code ${err.code})`;
}

export async function graph<T = any>(path: string, opts: { method?: string; token?: string; body?: unknown; query?: Record<string, string>; timeoutMs?: number } = {}): Promise<T> {
  const url = new URL(path.startsWith("http") ? path : `${GRAPH_BASE}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.query || {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
  } catch (e) {
    throw new MetaApiError(`Network error contacting Meta: ${e instanceof Error ? e.message : e}`, "network", null, 0);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok || data?.error) {
    const e = data?.error || {};
    throw new MetaApiError(String(e.error_user_msg || e.message || `Meta request failed (${res.status})`).slice(0, 500),
      String(e.code ?? res.status), e.error_subcode != null ? String(e.error_subcode) : null, res.status);
  }
  return data as T;
}

/** Follows Graph cursor pagination (bounded). */
export async function graphAll<T = any>(path: string, token: string, query: Record<string, string>, maxPages = 20): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = null;
  let page = 0;
  do {
    const data: any = next ? await graph(next, { token }) : await graph(path, { token, query });
    out.push(...(data?.data || []));
    next = data?.paging?.next || null;
    page++;
  } while (next && page < maxPages);
  return out;
}

export function digitsOnly(phone: string): string {
  return phone.replace(/[^0-9]/g, "");
}
