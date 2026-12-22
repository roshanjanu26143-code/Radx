// HTTP helpers for the Acadamix AI service: CORS, JSON, typed errors and Server-Sent Events.
// The RADX Acadamix Windows app runs its own copy of the pages under this address.
const DESKTOP_ORIGIN = "https://tauri.localhost";
const ALLOWED_ORIGINS = (Deno.env.get("RADX_ALLOWED_ORIGINS") || "https://radx-os.vercel.app,http://localhost:5173")
  .split(",").map((s) => s.trim()).filter(Boolean);

export function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.includes(origin) || origin === DESKTOP_ORIGIN || /^https:\/\/radx-os(-[a-z0-9-]+)?\.vercel\.app$/.test(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** Error codes are stable strings the frontend maps to plain-English messages and retry buttons. */
export type AiErrorCode =
  | "not_signed_in" | "invalid_request" | "permission_denied" | "not_a_member" | "school_not_activated" | "school_suspended"
  | "role_not_permitted" | "no_capabilities" | "service_disabled" | "service_unavailable" | "provider_not_configured"
  | "provider_auth_failed" | "model_timeout" | "rate_limited" | "daily_limit" | "monthly_limit" | "document_invalid"
  | "document_failed" | "data_retrieval_failed" | "not_found" | "conflict" | "internal";

export class AiError extends Error {
  constructor(public code: AiErrorCode, message: string, public status = 400, public retryable = false) {
    super(message);
  }
}

export function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export function errorResponse(req: Request, error: unknown): Response {
  if (error instanceof AiError) {
    return jsonResponse(req, { error: { code: error.code, message: error.message, retryable: error.retryable } }, error.status);
  }
  console.error("acadamix-ai internal error", error);
  return jsonResponse(req, { error: { code: "internal", message: "The AI service hit an unexpected error. Try again.", retryable: true } }, 500);
}

/** Minimal SSE writer. Every event is `event: <name>\ndata: <json>\n\n`. */
export class SseStream {
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  private encoder = new TextEncoder();
  closed = false;
  readonly stream: ReadableStream<Uint8Array>;
  constructor(onCancel: () => void) {
    this.stream = new ReadableStream<Uint8Array>({
      start: (controller) => { this.controller = controller; },
      cancel: () => { this.closed = true; onCancel(); },
    });
  }
  send(event: string, data: unknown) {
    if (this.closed) return;
    try {
      this.controller.enqueue(this.encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    } catch {
      this.closed = true;
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.controller.close(); } catch { /* already closed */ }
  }
  response(req: Request): Response {
    return new Response(this.stream, {
      headers: { ...corsFor(req), "Content-Type": "text/event-stream", "Cache-Control": "no-store", "Connection": "keep-alive", "X-Accel-Buffering": "no" },
    });
  }
}

export function str(value: unknown, max = 500): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
