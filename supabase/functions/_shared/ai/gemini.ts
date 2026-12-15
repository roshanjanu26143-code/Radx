// Google Gemini provider (Gemini API, native generateContent REST endpoint).
//
// Used for RADX's free option: a Google AI Studio key on the free tier. The rest
// of the service keeps working with Anthropic-shaped messages (text / tool_use /
// tool_result blocks), so this class translates both ways:
//   * history -> Gemini `contents` (functionCall / functionResponse parts),
//   * Gemini response parts -> text and tool_use blocks.
// Gemini 3+ returns a `thoughtSignature` on the first function call of each step
// that must be sent back unchanged; it is kept on the stored block as
// `_gemini_sig` and stripped again before anything is sent to Anthropic.
import { AiError } from "./http.ts";
import { type ChatModel, type ContentBlock, type LlmProvider, type MessageParam, type ToolDefinition, TRANSCRIBE_SYSTEM, type TurnParams, type TurnResult } from "./provider.ts";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 90_000;
// Documented dummy value for function calls that did not come from Gemini
// (e.g. history written while a Claude model was primary).
const SKIP_SIGNATURE = "skip_thought_signature_validator";

export class GeminiHttpError extends Error {
  constructor(readonly status: number | undefined, message: string) { super(message); }
}

type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  inlineData?: { mimeType: string; data: string };
};
type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };
type GeminiResponse = {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
  modelVersion?: string;
};

const REFUSAL_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

type Block = Record<string, unknown> & { type: string };

/** Anthropic-shaped history -> Gemini contents. Exported for tests. */
export function toGeminiContents(messages: MessageParam[]): GeminiContent[] {
  const toolNames = new Map<string, string>();
  const out: GeminiContent[] = [];
  for (const message of messages) {
    const role = message.role === "assistant" ? "model" : "user";
    const blocks: Block[] = typeof message.content === "string"
      ? [{ type: "text", text: message.content }]
      : (message.content as unknown as Block[]);
    const parts: GeminiPart[] = [];
    let firstCallInMessage = true;
    for (const b of blocks) {
      if (b.type === "text" && typeof b.text === "string" && b.text) {
        const part: GeminiPart = { text: b.text };
        if (role === "model" && typeof b._gemini_sig === "string") part.thoughtSignature = b._gemini_sig;
        parts.push(part);
      } else if (b.type === "tool_use" && role === "model") {
        const id = String(b.id), name = String(b.name);
        toolNames.set(id, name);
        const part: GeminiPart = { functionCall: { name, args: (b.input as Record<string, unknown>) || {} } };
        if (typeof b._gemini_sig === "string") part.thoughtSignature = b._gemini_sig;
        else if (firstCallInMessage) part.thoughtSignature = SKIP_SIGNATURE;
        firstCallInMessage = false;
        parts.push(part);
      } else if (b.type === "tool_result" && role === "user") {
        const raw = typeof b.content === "string"
          ? b.content
          : Array.isArray(b.content) ? (b.content as Block[]).map((c) => (c.type === "text" ? String(c.text) : "")).join("") : "";
        let parsed: unknown = raw;
        try { parsed = JSON.parse(raw); } catch { /* keep text */ }
        const response = b.is_error ? { error: parsed } : { output: parsed };
        parts.push({ functionResponse: { name: toolNames.get(String(b.tool_use_id)) || "tool", response } });
      }
      // thinking / redacted_thinking / other provider-specific blocks are skipped.
    }
    if (!parts.length) continue;
    // Gemini wants alternating roles; merge consecutive same-role messages.
    const last = out.at(-1);
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts });
  }
  return out;
}

/** Gemini response parts -> Anthropic-shaped content blocks. Exported for tests. */
export function fromGeminiParts(parts: GeminiPart[]): ContentBlock[] {
  const blocks: Block[] = [];
  let pendingSig: string | undefined;
  for (const p of parts) {
    if (p.thought) continue; // thought summaries are never shown or stored
    if (p.functionCall) {
      const block: Block = { type: "tool_use", id: `toolu_g_${crypto.randomUUID().replace(/-/g, "")}`, name: p.functionCall.name, input: p.functionCall.args || {} };
      const sig = p.thoughtSignature || pendingSig;
      if (sig) block._gemini_sig = sig;
      pendingSig = undefined;
      blocks.push(block);
    } else if (typeof p.text === "string") {
      const prev = blocks.at(-1);
      if (prev && prev.type === "text") prev.text = String(prev.text) + p.text;
      else if (p.text) blocks.push({ type: "text", text: p.text });
      if (p.thoughtSignature) {
        const target = blocks.at(-1);
        if (target && target.type === "text") target._gemini_sig = p.thoughtSignature;
        else pendingSig = p.thoughtSignature;
      }
    } else if (p.thoughtSignature) {
      pendingSig = p.thoughtSignature;
    }
  }
  return blocks as unknown as ContentBlock[];
}

/** JSON-schema tool definitions -> Gemini function declarations. */
export function toGeminiTools(tools: ToolDefinition[]) {
  if (!tools.length) return undefined;
  return [{
    functionDeclarations: tools.map((t) => {
      const tool = t as unknown as { name: string; description?: string; input_schema: Record<string, unknown> };
      return { name: tool.name, description: tool.description || "", parametersJsonSchema: tool.input_schema };
    }),
  }];
}

function stopReasonOf(response: GeminiResponse, blocks: ContentBlock[]): string {
  if (response.promptFeedback?.blockReason) return "refusal";
  const finish = response.candidates?.[0]?.finishReason || "";
  if (REFUSAL_REASONS.has(finish)) return "refusal";
  if (blocks.some((b) => b.type === "tool_use")) return finish === "MAX_TOKENS" ? "max_tokens" : "tool_use";
  if (finish === "MAX_TOKENS") return "max_tokens";
  return "end_turn";
}

function usageOf(response: GeminiResponse): TurnResult["usage"] {
  const u = response.usageMetadata || {};
  return {
    input: u.promptTokenCount || 0,
    output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
    cacheRead: u.cachedContentTokenCount || 0,
    cacheWrite: 0,
  };
}

const thinkingLevel = (effort: string) => (effort === "high" ? "high" : effort === "medium" ? "medium" : "low");

export class GeminiProvider implements LlmProvider {
  readonly name = "google";
  private apiKey: string | null;
  constructor() { this.apiKey = Deno.env.get("GEMINI_API_KEY") || null; }
  configured() { return this.apiKey !== null; }

  private async call(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number }): Promise<GeminiResponse & Record<string, unknown>> {
    if (!this.apiKey) throw new AiError("provider_not_configured", "The Gemini model has not been configured by RADX yet.", 503);
    const timeout = AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    // One retry for transient server errors; 429 (free-tier quota) is not retried here.
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}/${path}`, {
          method: init.method || "POST",
          headers: { "x-goog-api-key": this.apiKey, "Content-Type": "application/json" },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal,
        });
      } catch (error) {
        if (init.signal?.aborted) throw error;
        if (timeout.aborted) throw new AiError("model_timeout", "The AI model took too long to respond. Try again.", 504, true);
        throw new GeminiHttpError(undefined, error instanceof Error ? error.message : "network error");
      }
      if (res.ok) return await res.json();
      const text = await res.text().catch(() => "");
      let message = text.slice(0, 300);
      try { message = JSON.parse(text)?.error?.message?.slice(0, 300) || message; } catch { /* raw text */ }
      if ((res.status === 500 || res.status === 503) && attempt < 1) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw new GeminiHttpError(res.status, message || `HTTP ${res.status}`);
    }
  }

  private generate(model: ChatModel, body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number) {
    return this.call(`models/${encodeURIComponent(model.model_id)}:generateContent`, { body, signal, timeoutMs });
  }

  async streamTurn(model: ChatModel, p: TurnParams): Promise<TurnResult> {
    const response = await this.generate(model, {
      systemInstruction: { parts: [{ text: p.system }] },
      contents: toGeminiContents(p.messages),
      tools: toGeminiTools(p.tools),
      toolConfig: p.tools.length ? { functionCallingConfig: { mode: "AUTO" } } : undefined,
      generationConfig: { maxOutputTokens: p.maxTokens, thinkingConfig: { thinkingLevel: thinkingLevel(p.effort) } },
    }, p.signal);
    const content = fromGeminiParts(response.candidates?.[0]?.content?.parts || []);
    // Non-streaming call: the whole answer is passed to the chat stream at once.
    const text = content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (text) p.onText(text);
    return { content, stopReason: stopReasonOf(response, content), model: response.modelVersion || model.model_id, usage: usageOf(response) };
  }

  async complete(model: ChatModel, system: string, prompt: string, maxTokens: number) {
    const response = await this.generate(model, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: "low" } },
    });
    const text = (response.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
    return { text, usage: usageOf(response) };
  }

  async ping(model: ChatModel) {
    const started = Date.now();
    try {
      // Model metadata only: confirms the key and the model id without using tokens.
      const info = await this.call(`models/${encodeURIComponent(model.model_id)}`, { method: "GET", timeoutMs: 15_000 });
      return { ok: true, latencyMs: Date.now() - started, detail: `${(info.displayName as string) || model.model_id} reachable` };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, detail: geminiToAiError(error).message };
    }
  }

  async transcribePdf(model: ChatModel, pdfBase64: string, maxTokens: number) {
    const response = await this.generate(model, {
      systemInstruction: { parts: [{ text: TRANSCRIBE_SYSTEM }] },
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: "application/pdf", data: pdfBase64 } }, { text: "Transcribe this document." }] }],
      generationConfig: { maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: "low" } },
    }, undefined, 180_000);
    const content = fromGeminiParts(response.candidates?.[0]?.content?.parts || []);
    if (stopReasonOf(response, content) === "refusal") throw new AiError("document_invalid", "The AI model declined to read this document.");
    const text = content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    return { text, usage: usageOf(response) };
  }
}

export function isGeminiFailover(error: unknown): boolean {
  if (!(error instanceof GeminiHttpError)) return false;
  return error.status === undefined || error.status >= 500 || error.status === 429 || error.status === 404;
}

export function geminiToAiError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (!(error instanceof GeminiHttpError)) return new AiError("internal", "The AI service hit an unexpected error. Try again.", 500, true);
  const s = error.status;
  if (s === 401 || s === 403) return new AiError("provider_auth_failed", "The AI provider rejected the RADX credentials. RADX has been notified; try again later.", 503);
  if (s === 429) return new AiError("service_unavailable", "The free AI model's usage limit was reached. Try again in a minute; if it keeps happening, today's free quota is used up.", 503, true);
  if (s === 400) {
    if (/api key/i.test(error.message)) return new AiError("provider_auth_failed", "The AI provider rejected the RADX credentials. RADX has been notified; try again later.", 503);
    return new AiError("invalid_request", "The AI model could not process this request. Start a new conversation and try again.", 400, true);
  }
  if (s === 404) return new AiError("service_unavailable", "The configured AI model is not available. RADX needs to update the model setting.", 503);
  return new AiError("service_unavailable", "The AI model is temporarily unavailable. Try again.", 503, true);
}
