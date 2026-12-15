// Acadamix AI — central multi-school AI service (RADX operated).
//
// POST { action, school_id, ... } with the user's Supabase session token.
//   status            any member   → effective AI access + service availability
//   chat              allowed user → Server-Sent Events stream (meta, status, delta, chart, action, done, error)
//   confirm_action    allowed user → confirm/cancel a prepared draft (stage 3)
//   verify            school Admin → real connectivity check required before activation
//   document_register school Admin → validate + index an uploaded knowledge file (async)
//   document_delete   school Admin
//   document_reindex  school Admin
//   platform_health   RADX operator
//
// Secrets (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY (RADX central account).
// Optional: RADX_ALLOWED_ORIGINS. Deploy with verify_jwt = false (the function verifies the JWT itself).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsFor, errorResponse, jsonResponse, AiError } from "../_shared/ai/http.ts";
import { handleChat } from "../_shared/ai/chat.ts";
import { handleConfirmAction, handleDocumentDelete, handleDocumentRegister, handleDocumentReindex, handlePlatformHealth, handleStatus, handleVerify } from "../_shared/ai/admin.ts";

const MAX_BODY = 64 * 1024;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsFor(req) });
  if (req.method !== "POST") return jsonResponse(req, { error: { code: "invalid_request", message: "Method not allowed." } }, 405);
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) throw new AiError("invalid_request", "The request is too large.", 413);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { throw new AiError("invalid_request", "Invalid request."); }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new AiError("invalid_request", "Invalid request.");
    switch (body.action) {
      case "chat": return await handleChat(req, body);
      case "status": return jsonResponse(req, await handleStatus(req, body));
      case "verify": return jsonResponse(req, await handleVerify(req, body));
      case "confirm_action": return jsonResponse(req, await handleConfirmAction(req, body));
      case "document_register": return jsonResponse(req, await handleDocumentRegister(req, body));
      case "document_delete": return jsonResponse(req, await handleDocumentDelete(req, body));
      case "document_reindex": return jsonResponse(req, await handleDocumentReindex(req, body));
      case "platform_health": return jsonResponse(req, await handlePlatformHealth(req, body));
      default: throw new AiError("invalid_request", "Unknown action.");
    }
  } catch (error) {
    return errorResponse(req, error);
  }
});
