// Status, connection verification, action confirmation and knowledge-document endpoints.
import { executeAction } from "./actions.ts";
import { resolveCaller, type Caller } from "./context.ts";
import { AiError, str } from "./http.ts";
import { chatModels, estimateCostUsd, isFailoverError, PDF_PAGE_MARKER, providerFor, toAiError } from "./provider.ts";
import { chunkPages, embed, embeddingsAvailable, extractText, parseTranscript, pdfPageCount, sha256Hex, toBase64, toVectorLiteral, validateFile, ALLOWED_TYPES, type Page } from "./documents.ts";
import { logUsage } from "./chat.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CHUNKS = 600;

async function setHealth(caller: Caller, component: string, status: string, latency: number | null, detail: string) {
  await caller.serviceDb.from("ai_service_health").upsert({ component, status, latency_ms: latency, detail: detail.slice(0, 300), checked_at: new Date().toISOString() });
}

/** Any member: what the chat panel needs to decide what to show. */
export async function handleStatus(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id);
  const { data: health } = await caller.serviceDb.from("ai_service_health").select("component,status,checked_at");
  let providerConfigured = false;
  try { providerConfigured = providerFor((await chatModels(caller.serviceDb))[0].provider).configured(); } catch { providerConfigured = false; }
  const { pages: _pages, ...access } = caller.access;
  return { access, provider_configured: providerConfigured, health: health || [] };
}

const SOURCE_TABLES: Record<string, { table: string; label: string; filter?: Record<string, string> }> = {
  school_info: { table: "school_people", label: "People records" },
  student_analytics: { table: "school_people", label: "Student records", filter: { record_type: "Student" } },
  attendance: { table: "school_attendance_sessions", label: "Attendance sessions" },
  academic_performance: { table: "school_exam_marks", label: "Exam marks" },
  examination: { table: "school_exam_schedules", label: "Exam schedules" },
  timetable: { table: "school_academic_subjects", label: "Subjects" },
  people: { table: "school_people", label: "Teacher and staff records", filter: { record_type: "Teacher" } },
  fee_analysis: { table: "school_fee_structures", label: "Fee structures" },
  transport: { table: "school_transport_routes", label: "Transport routes" },
  seating: { table: "school_exam_rooms", label: "Rooms" },
};

/** Admin: really checks the model, the embedding runtime and each connected module. Never simulated. */
export async function handleVerify(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id, { requireAdmin: true });
  const started = Date.now();
  const checks: { key: string; label: string; ok: boolean; detail: string; required: boolean }[] = [];

  const { data: platform } = await caller.serviceDb.from("ai_platform_settings").select("service_enabled").eq("id", true).maybeSingle();
  checks.push({ key: "service", label: "Central AI service", ok: !!platform?.service_enabled, detail: platform?.service_enabled ? "Enabled by RADX" : "Turned off by RADX", required: true });

  // Model provider
  try {
    const models = await chatModels(caller.serviceDb);
    const provider = providerFor(models[0].provider);
    if (!provider.configured()) {
      checks.push({ key: "model", label: "AI model", ok: false, detail: "RADX has not configured the central model provider credential yet.", required: true });
      await setHealth(caller, "llm", "not_configured", null, "Provider credential missing");
    } else {
      const ping = await provider.ping(models[0]);
      let detail = ping.detail;
      let ok = ping.ok;
      if (!ok && models[1]) {
        const fb = await providerFor(models[1].provider).ping(models[1]);
        if (fb.ok) { ok = true; detail = `Primary unavailable; fallback ${fb.detail}`; }
      }
      checks.push({ key: "model", label: "AI model", ok, detail, required: true });
      await setHealth(caller, "llm", ok ? (ping.ok ? "operational" : "degraded") : "down", ping.latencyMs, detail);
    }
  } catch (error) {
    if (error instanceof AiError && error.code === "provider_not_configured") {
      checks.push({ key: "model", label: "AI model", ok: false, detail: "RADX has not configured the central model provider credential yet.", required: true });
      await setHealth(caller, "llm", "not_configured", null, "Provider credential missing");
    } else {
      checks.push({ key: "model", label: "AI model", ok: false, detail: error instanceof AiError ? error.message : "Model check failed", required: true });
    }
  }

  // Embeddings (needed only for documents)
  const { data: caps } = await caller.serviceDb.from("ai_school_capabilities").select("capability").eq("school_id", caller.schoolId).eq("enabled", true);
  const enabled = new Set(((caps || []) as { capability: string }[]).map((c) => c.capability));
  try {
    const t = Date.now();
    if (!embeddingsAvailable()) throw new Error("Embedding runtime not available in this deployment");
    const v = await embed("Acadamix connection check");
    if (v.length !== 384) throw new Error(`Unexpected embedding size ${v.length}`);
    checks.push({ key: "embeddings", label: "Document search engine", ok: true, detail: "Embedding runtime working", required: enabled.has("documents") });
    await setHealth(caller, "embeddings", "operational", Date.now() - t, "gte-small ok");
  } catch (error) {
    checks.push({ key: "embeddings", label: "Document search engine", ok: false, detail: (error as Error).message, required: enabled.has("documents") });
    await setHealth(caller, "embeddings", "down", null, (error as Error).message);
  }

  // Storage for knowledge documents
  const { error: bucketError } = await caller.serviceDb.storage.getBucket("ai-knowledge");
  checks.push({ key: "storage", label: "Knowledge document storage", ok: !bucketError, detail: bucketError ? "Storage bucket missing" : "Private storage ready", required: enabled.has("documents") });

  // School modules, read with the Admin's own permissions (proves tenant-scoped access works)
  let dbOk = true;
  for (const [cap, src] of Object.entries(SOURCE_TABLES)) {
    if (!enabled.has(cap)) {
      await caller.serviceDb.from("ai_knowledge_sources").upsert({ school_id: caller.schoolId, source_key: cap, status: "disabled", record_count: null, detail: null, checked_at: new Date().toISOString() });
      continue;
    }
    let q = caller.userDb.from(src.table).select("id", { count: "exact", head: true }).eq("school_id", caller.schoolId);
    for (const [k, v] of Object.entries(src.filter || {})) q = q.eq(k, v);
    const { count, error } = await q;
    if (error) dbOk = false;
    await caller.serviceDb.from("ai_knowledge_sources").upsert({
      school_id: caller.schoolId, source_key: cap, status: error ? "error" : (count || 0) > 0 ? "connected" : "empty",
      record_count: error ? null : count, detail: error ? "Could not read this module" : `${src.label}: ${count} records`, checked_at: new Date().toISOString(),
    });
  }
  checks.push({ key: "data", label: "School data connection", ok: dbOk, detail: dbOk ? "Enabled modules readable with your permissions" : "One or more modules could not be read", required: true });
  await setHealth(caller, "database", dbOk ? "operational" : "degraded", Date.now() - started, dbOk ? "ok" : "module read failed");

  const ok = checks.every((c) => c.ok || !c.required);
  const verification = { ok, checked_at: new Date().toISOString(), checks };
  await caller.serviceDb.from("ai_school_settings").upsert({ school_id: caller.schoolId, last_verification: verification, ...(ok ? { last_verified_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString() });
  await logUsage(caller, { request_kind: "verification", status: ok ? "success" : "error", error_code: ok ? null : checks.find((c) => !c.ok && c.required)?.key, latency_ms: Date.now() - started });
  return verification;
}

/** Stage 3 of an AI action: the user's explicit confirmation. Permissions are re-checked now. */
export async function handleConfirmAction(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id, { requireAllowed: true });
  const id = str(body.action_id, 40);
  const decision = body.decision === "confirm" ? "confirm" : body.decision === "cancel" ? "cancel" : "";
  if (!UUID.test(id) || !decision) throw new AiError("invalid_request", "Invalid action.");
  const { data: action } = await caller.serviceDb.from("ai_action_requests").select("*").eq("id", id).eq("school_id", caller.schoolId).eq("user_id", caller.userId).maybeSingle();
  if (!action) throw new AiError("not_found", "This draft no longer exists.", 404);
  const audit = (event: string, details: Record<string, unknown> = {}) =>
    caller.serviceDb.from("ai_action_audit_logs").insert({ school_id: caller.schoolId, action_request_id: id, user_id: caller.userId, event, details });
  if (action.status !== "pending") throw new AiError("conflict", `This draft was already ${action.status}.`, 409);
  if (new Date(action.expires_at).getTime() < Date.now()) {
    await caller.serviceDb.from("ai_action_requests").update({ status: "expired", decided_at: new Date().toISOString() }).eq("id", id).eq("status", "pending");
    await audit("expired");
    throw new AiError("conflict", "This draft expired. Ask the assistant to prepare it again.", 409);
  }
  if (decision === "cancel") {
    await caller.serviceDb.from("ai_action_requests").update({ status: "cancelled", decided_at: new Date().toISOString() }).eq("id", id).eq("status", "pending");
    await audit("cancelled");
    return { status: "cancelled" };
  }
  const isAnnouncement = action.action_type === "draft_announcement";
  const requiredCap = isAnnouncement ? "workflows" : "registrations";
  if (!caller.access.capabilities.includes(requiredCap) || (isAnnouncement && !caller.access.is_admin && !caller.access.pages.includes("Announcements"))) {
    await audit("denied", { reason: "permission" });
    throw new AiError("permission_denied", isAnnouncement ? "You no longer have permission to create announcements." : "You no longer have AI access to registrations.", 403);
  }
  // Claim exactly once (idempotent even on double-click).
  const { data: claimed } = await caller.serviceDb.from("ai_action_requests").update({ status: "executed", decided_at: new Date().toISOString() }).eq("id", id).eq("status", "pending").select("id");
  if (!claimed?.length) throw new AiError("conflict", "This draft is already being processed.", 409);
  await audit("confirmed");
  if (!isAnnouncement) {
    try {
      const result = await executeAction(caller, action);
      await caller.serviceDb.from("ai_action_requests").update({ result: { ...(action.result || {}), ...result } }).eq("id", id);
      await audit("executed", result);
      return { status: "executed", result };
    } catch (error) {
      const message = error instanceof AiError ? error.message : "The action failed.";
      await caller.serviceDb.from("ai_action_requests").update({ status: "failed", error_message: message.slice(0, 300) }).eq("id", id);
      await audit("failed", { error: message.slice(0, 300) });
      throw error instanceof AiError ? error : new AiError("internal", message, 500);
    }
  }
  const p = action.params as Record<string, string | null>;
  // Written with the user's own token: existing Announcements RLS decides.
  const { data: ann, error } = await caller.userDb.from("school_announcements").insert({
    school_id: caller.schoolId, title: p.title, body: p.body, content_type: p.content_type, audience_type: p.audience_type,
    standard_name: p.standard_name, section_name: p.section_name, status: "draft", delivery_channels: ["in_app"], created_by: caller.userId,
  }).select("id").single();
  if (error) {
    await caller.serviceDb.from("ai_action_requests").update({ status: "failed", error_message: error.message.slice(0, 300) }).eq("id", id);
    await audit("failed", { error: error.message.slice(0, 300) });
    throw new AiError("permission_denied", "The draft could not be saved: your account is not allowed to create announcements, or the details were invalid.", 403);
  }
  await caller.serviceDb.from("ai_action_requests").update({ result: { ...(action.result || {}), announcement_id: ann.id } }).eq("id", id);
  await audit("executed", { announcement_id: ann.id });
  await caller.serviceDb.from("school_audit_logs").insert({ school_id: caller.schoolId, actor_user_id: caller.userId, action: "ai.announcement_draft_created", module: "AI Assistant", entity_type: "school_announcement", entity_id: ann.id, details: { title: p.title } });
  return { status: "executed", announcement_id: ann.id };
}

// ---------------- Knowledge documents ----------------
const CATEGORIES = ["policy", "academic_guidelines", "examination_rules", "fee_policy", "handbook", "circular", "administrative", "other"];

export async function handleDocumentRegister(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id, { requireAdmin: true });
  const path = str(body.storage_path, 400);
  const title = str(body.title, 160);
  const category = CATEGORIES.includes(str(body.category, 40)) ? str(body.category, 40) : "other";
  const m = new RegExp(`^${caller.schoolId.replace(/[-]/g, "\\-")}/([0-9a-f-]{36})/([A-Za-z0-9 ._()-]{1,140})$`).exec(path);
  if (!m || !UUID.test(m[1])) throw new AiError("document_invalid", "Invalid upload location.");
  const fileName = m[2];
  const { data: limits } = await caller.serviceDb.rpc("ai_internal_check_quota", { p_school_id: caller.schoolId, p_user_id: caller.userId });
  const { count } = await caller.serviceDb.from("ai_documents").select("id", { count: "exact", head: true }).eq("school_id", caller.schoolId);
  const removeUpload = () => caller.serviceDb.storage.from("ai-knowledge").remove([path]);
  if ((count || 0) >= Number(limits?.max_documents_per_school ?? 100)) { await removeUpload(); throw new AiError("document_invalid", "Your school has reached the knowledge document limit. Delete an old document first."); }

  const { data: blob, error } = await caller.serviceDb.storage.from("ai-knowledge").download(path);
  if (error || !blob) throw new AiError("document_failed", "The uploaded file could not be found. Upload it again.", 400, true);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let mime: string;
  try { mime = validateFile(fileName, bytes, Number(limits?.max_document_bytes ?? 10485760)); } catch (e) { await removeUpload(); throw e; }
  const hash = await sha256Hex(bytes);
  const { data: dup } = await caller.serviceDb.from("ai_documents").select("title").eq("school_id", caller.schoolId).eq("content_sha256", hash).maybeSingle();
  if (dup) { await removeUpload(); throw new AiError("document_invalid", `This file is already in the knowledge base as "${dup.title}".`); }

  const { data: doc, error: insertError } = await caller.serviceDb.from("ai_documents").insert({
    school_id: caller.schoolId, title: title || fileName.replace(/\.[^.]+$/, ""), category, file_name: fileName, mime_type: mime,
    size_bytes: bytes.length, storage_path: path, content_sha256: hash, status: "processing", uploaded_by: caller.userId,
  }).select("*").single();
  if (insertError) { await removeUpload(); throw new AiError("document_failed", "Could not register the document.", 500, true); }
  await caller.serviceDb.from("school_audit_logs").insert({ school_id: caller.schoolId, actor_user_id: caller.userId, action: "ai.document_uploaded", module: "AI Assistant", entity_type: "ai_document", entity_id: doc.id, details: { title: doc.title, size: bytes.length } });
  const job = indexDocument(caller, doc.id, fileName, bytes);
  // Asynchronous processing: respond now, index in the background.
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(job); else await job;
  return { document: doc };
}

export async function indexDocument(caller: Caller, documentId: string, fileName: string, bytes: Uint8Array) {
  const started = Date.now();
  const fail = async (message: string) => {
    await caller.serviceDb.from("ai_documents").update({ status: "failed", error_message: message.slice(0, 300) }).eq("id", documentId).eq("school_id", caller.schoolId);
    await logUsage(caller, { request_kind: "document", status: "error", error_code: "document_failed", latency_ms: Date.now() - started });
  };
  try {
    let pages = await extractText(fileName, bytes);
    let text = pages.map((p) => p.text).join("\n");
    if (text.replace(/\s/g, "").length < 40 && /\.pdf$/i.test(fileName)) {
      // No text layer: a scanned PDF. Read it with the AI model (no separate OCR provider).
      pages = await readScannedPdf(caller, bytes);
      text = pages.map((p) => p.text).join("\n");
    }
    if (text.replace(/\s/g, "").length < 40) return fail("No readable text was found in this document.");
    const chunks = chunkPages(pages);
    if (chunks.length > MAX_CHUNKS) return fail(`The document is too long (${chunks.length} sections). Split it into smaller files.`);
    const rowsOut: Record<string, unknown>[] = [];
    for (const c of chunks) rowsOut.push({ school_id: caller.schoolId, document_id: documentId, chunk_index: c.index, page_number: c.page, content: c.content, embedding: toVectorLiteral(await embed(c.content)) });
    await caller.serviceDb.from("ai_document_chunks").delete().eq("document_id", documentId).eq("school_id", caller.schoolId);
    for (let i = 0; i < rowsOut.length; i += 50) {
      const { error } = await caller.serviceDb.from("ai_document_chunks").insert(rowsOut.slice(i, i + 50));
      if (error) throw new Error(error.message);
    }
    await caller.serviceDb.from("ai_documents").update({ status: "indexed", error_message: null, chunk_count: chunks.length, char_count: text.length, indexed_at: new Date().toISOString() }).eq("id", documentId).eq("school_id", caller.schoolId);
    await logUsage(caller, { request_kind: "document", provider: "supabase", model: "gte-small", status: "success", tool_calls: chunks.length, latency_ms: Date.now() - started });
  } catch (error) {
    console.error("acadamix-ai indexing failed", error);
    await fail(error instanceof AiError ? error.message : "Indexing failed. Try re-indexing the document.");
  }
}

const MAX_SCANNED_PAGES = 100;
const SCAN_MAX_OUTPUT_TOKENS = 32000;

/** Transcribes an image-only PDF with the enabled chat models (in routing order). */
export async function readScannedPdf(caller: Caller, bytes: Uint8Array): Promise<Page[]> {
  const pageCount = await pdfPageCount(bytes);
  if (pageCount > MAX_SCANNED_PAGES) throw new AiError("document_invalid", `This scanned PDF has ${pageCount} pages. Scanned PDFs can have at most ${MAX_SCANNED_PAGES} pages; split it into smaller files.`);
  const notConfigured = () => new AiError("provider_not_configured", "This looks like a scanned PDF. Reading scanned PDFs needs the central AI model, which RADX has not configured yet.");
  let models;
  try { models = await chatModels(caller.serviceDb); } catch (error) {
    throw error instanceof AiError && error.code === "provider_not_configured" ? notConfigured() : error;
  }
  // A scan is a picture, so personal details inside it cannot be hidden first.
  models = models.filter((m) => m.data_terms === "no_training");
  if (!models.length) throw new AiError("document_invalid", "This is a scanned PDF. To protect your school's data it was not sent to the AI model. Upload a PDF, Word or text file that has selectable text.");
  const started = Date.now();
  const data = toBase64(bytes);
  let lastError: unknown;
  for (const model of models) {
    const provider = providerFor(model.provider);
    if (!provider.configured()) { lastError = notConfigured(); break; }
    try {
      const { text, usage } = await provider.transcribePdf(model, data, SCAN_MAX_OUTPUT_TOKENS);
      await logUsage(caller, { request_kind: "document", provider: model.provider, model: model.model_id, input_tokens: usage.input, output_tokens: usage.output,
        status: "success", latency_ms: Date.now() - started, estimated_cost_usd: estimateCostUsd(model, usage) });
      return parseTranscript(text, PDF_PAGE_MARKER);
    } catch (error) {
      lastError = error;
      if (!isFailoverError(error)) break;
    }
  }
  const err = toAiError(lastError);
  throw err.code === "provider_not_configured" || err.code === "document_invalid" ? err : new AiError(err.code, `Could not read this scanned PDF: ${err.message}`, err.status, true);
}

export async function handleDocumentDelete(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id, { requireAdmin: true });
  const id = str(body.document_id, 40);
  if (!UUID.test(id)) throw new AiError("invalid_request", "Invalid document.");
  const { data: doc } = await caller.serviceDb.from("ai_documents").select("id,title,storage_path").eq("id", id).eq("school_id", caller.schoolId).maybeSingle();
  if (!doc) throw new AiError("not_found", "Document not found.", 404);
  const { error } = await caller.serviceDb.from("ai_documents").delete().eq("id", id).eq("school_id", caller.schoolId); // chunks cascade
  if (error) throw new AiError("internal", "Could not delete the document.", 500, true);
  await caller.serviceDb.storage.from("ai-knowledge").remove([doc.storage_path]);
  await caller.serviceDb.from("school_audit_logs").insert({ school_id: caller.schoolId, actor_user_id: caller.userId, action: "ai.document_deleted", module: "AI Assistant", entity_type: "ai_document", entity_id: id, details: { title: doc.title } });
  return { deleted: true };
}

export async function handleDocumentReindex(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id, { requireAdmin: true });
  const id = str(body.document_id, 40);
  if (!UUID.test(id)) throw new AiError("invalid_request", "Invalid document.");
  const { data: doc } = await caller.serviceDb.from("ai_documents").select("id,file_name,storage_path").eq("id", id).eq("school_id", caller.schoolId).maybeSingle();
  if (!doc) throw new AiError("not_found", "Document not found.", 404);
  const { data: blob, error } = await caller.serviceDb.storage.from("ai-knowledge").download(doc.storage_path);
  if (error || !blob) throw new AiError("document_failed", "The stored file is missing. Delete and upload it again.");
  await caller.serviceDb.from("ai_documents").update({ status: "processing", error_message: null }).eq("id", id).eq("school_id", caller.schoolId);
  const job = indexDocument(caller, id, doc.file_name, new Uint8Array(await blob.arrayBuffer()));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(job); else await job;
  return { status: "processing" };
}

/** RADX operators: live health check of every enabled model + embeddings. */
export async function handlePlatformHealth(req: Request, body: Record<string, unknown>) {
  const caller = await resolveCaller(req, body.school_id);
  const { data: isAdmin } = await caller.userDb.rpc("ai_platform_is_admin");
  if (!isAdmin) throw new AiError("permission_denied", "Only RADX platform administrators can run this check.", 403);
  const models = await chatModels(caller.serviceDb, { includeUnconfigured: true });
  const results = [];
  for (const m of models) {
    const p = providerFor(m.provider);
    results.push({ model: m.model_id, ...(p.configured() ? await p.ping(m) : { ok: false, latencyMs: 0, detail: "Provider credential not configured" }) });
  }
  const primary = results[0];
  await setHealth(caller, "llm", primary.ok ? "operational" : results.some((r) => r.ok) ? "degraded" : providerFor(models[0].provider).configured() ? "down" : "not_configured", primary.latencyMs, primary.detail);
  let embeddings = { ok: false, detail: "Embedding runtime not available" };
  if (embeddingsAvailable()) {
    try { await embed("health"); embeddings = { ok: true, detail: "gte-small ok" }; } catch (e) { embeddings = { ok: false, detail: (e as Error).message }; }
  }
  await setHealth(caller, "embeddings", embeddings.ok ? "operational" : "down", null, embeddings.detail);
  return { models: results, embeddings, allowed_types: Object.keys(ALLOWED_TYPES) };
}
