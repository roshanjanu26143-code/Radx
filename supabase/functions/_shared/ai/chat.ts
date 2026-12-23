// Streaming chat orchestration: auth → quota → history → model/tool loop → persist → usage.
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { resolveCaller, type Caller } from "./context.ts";
import { AiError, SseStream, str } from "./http.ts";
import { istToday, type Source } from "./data.ts";
import { chatModels, type ChatModel, estimateCostUsd, type MessageParam, providerFor, routedTurn, toAiError } from "./provider.ts";
import { loadKnownPeople, PrivacyShield } from "./privacy.ts";
import { systemPrompt, turnContext } from "./prompt.ts";
import { type ChartSpec, runTool, toolsFor, toolStatus } from "./tools.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TOOL_ROUNDS = 8;
const COMPACT_AFTER_MESSAGES = 80;
const COMPACT_AFTER_CHARS = 350_000;

type StoredMessage = { id: string; role: "user" | "assistant"; content: string; api_content: MessageParam[]; status: string; created_at: string };

export async function logUsage(caller: Caller, row: Record<string, unknown>) {
  const { error } = await caller.serviceDb.from("ai_usage_logs").insert({ school_id: caller.schoolId, user_id: caller.userId, ...row });
  if (error) console.error("acadamix-ai usage log failed", error.message);
}

function nowIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().replace("T", " ").slice(0, 16);
}

export async function handleChat(req: Request, body: Record<string, unknown>): Promise<Response> {
  const caller = await resolveCaller(req, body.school_id, { requireAllowed: true });
  const regenerate = body.regenerate === true;
  const message = str(body.message, 8000);
  if (!message && !regenerate) throw new AiError("invalid_request", "Type a question first.");
  const conversationIdIn = typeof body.conversation_id === "string" && UUID.test(body.conversation_id) ? body.conversation_id : null;
  if (regenerate && !conversationIdIn) throw new AiError("invalid_request", "Nothing to regenerate.");

  const { data: quota, error: quotaError } = await caller.serviceDb.rpc("ai_internal_check_quota", { p_school_id: caller.schoolId, p_user_id: caller.userId });
  if (quotaError) throw new AiError("service_unavailable", "Could not check AI usage limits. Try again.", 503, true);
  if (!quota.allowed) {
    await logUsage(caller, { request_kind: "chat", status: quota.reason === "rate_limited" ? "rate_limited" : "quota_exceeded", error_code: quota.reason });
    if (quota.reason === "rate_limited") throw new AiError("rate_limited", "You are sending questions too quickly. Wait a minute and try again.", 429, true);
    if (quota.reason === "daily_limit") throw new AiError("daily_limit", "Your school has reached today's AI request limit. It resets at midnight (IST).", 429);
    if (quota.reason === "plan_not_included") throw new AiError("monthly_limit", "The AI Assistant is not included in your school's current plan. The school Admin can change the plan in Settings, Subscription & Billing.", 403);
    if (quota.reason === "plan_allowance_used") throw new AiError("monthly_limit", "Your school has used this month's AI allowance. It resets on the 1st, or the school Admin can add more in Subscription & Billing.", 429);
    throw new AiError("monthly_limit", "Your school has used this month's AI allowance. Contact RADX to raise the limit.", 429);
  }
  const models = await chatModels(caller.serviceDb);
  if (!providerFor(models[0].provider).configured()) throw new AiError("provider_not_configured", "The central AI model provider has not been configured by RADX yet, so the assistant cannot answer.", 503);

  // Everything sent to the outside model goes through this shield. No names, no request.
  const system = systemPrompt(caller);
  const tools = toolsFor(caller.access.capabilities);
  const shield = new PrivacyShield(await loadKnownPeople(caller.serviceDb, caller.schoolId), { id: caller.schoolId, name: caller.schoolName }, system + JSON.stringify(tools));

  // ----- conversation -----
  let conversationId = conversationIdIn;
  if (conversationId) {
    const { data } = await caller.serviceDb.from("ai_conversations").select("id").eq("id", conversationId).eq("school_id", caller.schoolId).eq("user_id", caller.userId).maybeSingle();
    if (!data) throw new AiError("not_found", "This conversation no longer exists.", 404);
  } else {
    const title = message.replace(/\s+/g, " ").slice(0, 70) || "New conversation";
    const { data, error } = await caller.serviceDb.from("ai_conversations").insert({ school_id: caller.schoolId, user_id: caller.userId, title }).select("id").single();
    if (error) throw new AiError("internal", "Could not start a conversation.", 500, true);
    conversationId = data.id as string;
  }

  const today = istToday();
  const now = nowIst();
  let userMessageId: string;
  if (regenerate) {
    const { data: last } = await caller.serviceDb.from("ai_messages").select("id,role").eq("conversation_id", conversationId).eq("school_id", caller.schoolId).order("created_at", { ascending: false }).limit(2);
    const lastRows = (last || []) as { id: string; role: string }[];
    if (lastRows[0]?.role === "assistant") await caller.serviceDb.from("ai_messages").delete().eq("id", lastRows[0].id).eq("school_id", caller.schoolId);
    const userRow = lastRows.find((r) => r.role === "user");
    if (!userRow) throw new AiError("invalid_request", "Nothing to regenerate.");
    userMessageId = userRow.id;
  } else {
    const userParam: MessageParam = { role: "user", content: [{ type: "text", text: message }, { type: "text", text: turnContext(caller, today, now) + (conversationIdIn ? await actionUpdates(caller, conversationIdIn) : "") }] };
    const { data, error } = await caller.serviceDb.from("ai_messages").insert({ school_id: caller.schoolId, conversation_id: conversationId, user_id: caller.userId, role: "user", content: message, api_content: [userParam] }).select("id").single();
    if (error) throw new AiError("internal", "Could not save your message.", 500, true);
    userMessageId = data.id as string;
  }

  const history = await buildHistory(caller, conversationId!, models, shield);

  const abort = new AbortController();
  const sse = new SseStream(() => abort.abort());
  sse.send("meta", { conversation_id: conversationId, user_message_id: userMessageId });
  const work = runConversation(caller, conversationId!, history, models, sse, abort, today, now, { shield, system, tools }).finally(() => sse.close());
  // Keep the worker alive until the reply is saved, even if the browser disconnects.
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(work);
  return sse.response(req);
}

async function buildHistory(caller: Caller, conversationId: string, models: ChatModel[], shield: PrivacyShield): Promise<MessageParam[]> {
  const [{ data: summaryRow }, { data: rowsData, error }] = await Promise.all([
    caller.serviceDb.from("ai_conversation_summaries").select("summary,covers_until").eq("conversation_id", conversationId).eq("school_id", caller.schoolId).maybeSingle(),
    caller.serviceDb.from("ai_messages").select("id,role,content,api_content,status,created_at").eq("conversation_id", conversationId).eq("school_id", caller.schoolId).order("created_at", { ascending: true }).limit(1000),
  ]);
  if (error) throw new AiError("internal", "Could not load the conversation.", 500, true);
  let stored = ((rowsData || []) as StoredMessage[]).filter((m) => m.status !== "error" && (!summaryRow || m.created_at > summaryRow.covers_until));
  let messages = stored.flatMap((m) => m.api_content);
  const chars = JSON.stringify(messages).length;
  let summary = summaryRow?.summary as string | undefined;
  if (stored.length > 1 && (messages.length > COMPACT_AFTER_MESSAGES || chars > COMPACT_AFTER_CHARS)) {
    // Simple compaction: summarise everything before the newest user turn, then replay summary + that turn only.
    const older = stored.slice(0, -1);
    const transcript = (summary ? `Earlier summary:\n${summary}\n\n` : "") + older.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n").slice(-200_000);
    const model = models.at(-1)!;
    try {
      const out = await providerFor(model.provider).complete(model, "You summarise school-assistant conversations so the assistant can continue them. Keep: the user's goals and open questions, filters/periods used, key figures with their source and date, decisions made, drafts prepared and whether they were confirmed. Do not add facts. English only. Copy placeholders such as {{P1}} exactly as written.", shield.hideText(transcript), 2000);
      summary = shield.restoreText(out.text);
      await caller.serviceDb.from("ai_conversation_summaries").upsert({ conversation_id: conversationId, school_id: caller.schoolId, summary, covers_until: older.at(-1)!.created_at });
      await logUsage(caller, { conversation_id: conversationId, request_kind: "summary", provider: model.provider, model: model.model_id, input_tokens: out.usage.input, output_tokens: out.usage.output, status: "success", estimated_cost_usd: estimateCostUsd(model, out.usage) });
      stored = stored.slice(-1);
      messages = stored.flatMap((m) => m.api_content);
    } catch (error) {
      console.warn("acadamix-ai compaction failed; using recent history", error);
      stored = stored.slice(-20);
      while (stored.length && stored[0].role !== "user") stored.shift();
      messages = stored.flatMap((m) => m.api_content);
    }
  }
  if (summary) messages = [{ role: "user", content: `Summary of the earlier part of this conversation (for context only):\n${summary}` }, ...messages];
  return messages;
}

async function runConversation(caller: Caller, conversationId: string, history: MessageParam[], models: ChatModel[], sse: SseStream, abort: AbortController, today: string, now: string, safe: { shield: PrivacyShield; system: string; tools: ReturnType<typeof toolsFor> }) {
  const started = Date.now();
  const { data: quota } = await caller.serviceDb.rpc("ai_internal_check_quota", { p_school_id: caller.schoolId, p_user_id: caller.userId });
  const effort = (quota?.chat_effort || "low") as "low" | "medium" | "high";
  const maxTokens = Number(quota?.max_output_tokens) || 8000;
  const sources: Source[] = [];
  const charts: ChartSpec[] = [];
  const actions: Record<string, unknown>[] = [];
  const toolsUsed: string[] = [];
  const turn: MessageParam[] = [];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let text = "";
  let status: "complete" | "stopped" | "error" = "complete";
  let errorCode: string | null = null;
  let modelUsed: ChatModel | undefined;
  let servedModel = "";
  const ctx = {
    caller, today, now: `${now} IST`, sources, cache: new Map<string, unknown>(), conversationId, messageId: "",
    events: {
      chart: (c: ChartSpec) => { charts.push(c); sse.send("chart", c); },
      action: (a: Record<string, unknown>) => { actions.push(a); sse.send("action", a); },
      status: (t: string) => sse.send("status", { text: t }),
    },
  };
  const { shield, system, tools } = safe;

  try {
    let jsonRetries = 0;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let result;
      const answer = shield.stream((t) => { text += t; sse.send("delta", { text: t }); });
      try {
        result = await routedTurn(models, {
          system, tools, maxTokens, effort, signal: abort.signal,
          messages: shield.hideMessages([...history, ...turn]),
          onText: answer.push,
        });
        answer.flush();
        result = { ...result, content: shield.restoreContent(result.content) };
      } catch (error) {
        // Unparseable streamed tool input (not an API error): re-issue the turn once.
        if (!abort.signal.aborted && !(error instanceof Anthropic.APIError) && !(error instanceof AiError) && jsonRetries++ < 1) { round--; continue; }
        throw error;
      }
      modelUsed = result.modelConfig;
      servedModel = result.model;
      usage.input += result.usage.input; usage.output += result.usage.output; usage.cacheRead += result.usage.cacheRead;
      turn.push({ role: "assistant", content: result.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
      const toolUses = result.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (result.stopReason === "refusal") {
        const note = "\n\nI can't help with that request.";
        text += note; sse.send("delta", { text: note });
        break;
      }
      if (result.stopReason === "max_tokens" && toolUses.length) throw new AiError("invalid_request", "The answer was too long. Ask for a narrower period or fewer classes.", 400, true);
      if (result.stopReason === "pause_turn") continue;
      if (result.stopReason !== "tool_use" || !toolUses.length) break;
      if (text && !text.endsWith("\n")) { text += "\n\n"; sse.send("delta", { text: "\n\n" }); }
      const results = await Promise.all(toolUses.map(async (tu) => {
        toolsUsed.push(tu.name);
        sse.send("status", { text: toolStatus(tu.name) });
        const r = await runTool(ctx, tu.name, tu.input);
        return { type: "tool_result" as const, tool_use_id: tu.id, content: r.content, is_error: r.isError };
      }));
      turn.push({ role: "user", content: results });
      if (round === MAX_TOOL_ROUNDS - 1) {
        const note = "I needed more steps than allowed to answer this. Please ask a narrower question.";
        text += note; sse.send("delta", { text: note });
      }
    }
  } catch (error) {
    if (abort.signal.aborted) {
      status = "stopped";
    } else {
      status = "error";
      const e = toAiError(error);
      errorCode = e.code;
      sse.send("error", { code: e.code, message: e.message, retryable: e.retryable });
    }
  }
  if (status === "stopped") {
    turn.push({ role: "assistant", content: [{ type: "text", text: text.trim() ? text + "\n\n(Response stopped by the user.)" : "(Response stopped by the user.)" }] });
  }

  const finalText = status === "error" && !text.trim() ? "The assistant could not complete this answer." : text.trim();
  const metadata = { sources, charts, actions, tools_used: [...new Set(toolsUsed)], model: servedModel || modelUsed?.model_id || null, error_code: errorCode };
  const { data: saved } = await caller.serviceDb.from("ai_messages").insert({
    school_id: caller.schoolId, conversation_id: conversationId, user_id: caller.userId, role: "assistant",
    content: finalText, api_content: status === "error" ? [] : turn, metadata, status, input_tokens: usage.input, output_tokens: usage.output,
  }).select("id").single();
  const { count } = await caller.serviceDb.from("ai_messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("school_id", caller.schoolId);
  await caller.serviceDb.from("ai_conversations").update({ last_message_at: new Date().toISOString(), updated_at: new Date().toISOString(), message_count: count ?? 0 }).eq("id", conversationId).eq("school_id", caller.schoolId);
  if (actions.length && saved) {
    for (const a of actions) await caller.serviceDb.from("ai_action_requests").update({ result: { message_id: saved.id } }).eq("id", a.id as string).eq("school_id", caller.schoolId);
  }
  await logUsage(caller, {
    conversation_id: conversationId, request_kind: "chat", provider: modelUsed?.provider || "anthropic", model: servedModel || modelUsed?.model_id || null,
    input_tokens: usage.input, output_tokens: usage.output, cache_read_tokens: usage.cacheRead, tool_calls: toolsUsed.length,
    latency_ms: Date.now() - started, status: status === "complete" ? "success" : status, error_code: errorCode, estimated_cost_usd: estimateCostUsd(modelUsed, usage),
  });
  sse.send("done", { message_id: saved?.id || null, status, sources, usage: { input_tokens: usage.input, output_tokens: usage.output } });
}

/** Outcomes of review cards decided since the user's previous message, so the model knows what was really saved. */
async function actionUpdates(caller: Caller, conversationId: string): Promise<string> {
  const { data: lastUser } = await caller.serviceDb.from("ai_messages").select("created_at").eq("conversation_id", conversationId).eq("school_id", caller.schoolId)
    .eq("role", "user").order("created_at", { ascending: false }).limit(1).maybeSingle();
  let q = caller.serviceDb.from("ai_action_requests").select("title,status,result,error_message,decided_at").eq("conversation_id", conversationId)
    .eq("school_id", caller.schoolId).eq("user_id", caller.userId).not("decided_at", "is", null).order("decided_at", { ascending: true }).limit(10);
  if (lastUser?.created_at) q = q.gt("decided_at", lastUser.created_at);
  const { data } = await q;
  if (!data?.length) return "";
  const lines = data.map((a) => {
    const r = (a.result || {}) as Record<string, unknown>;
    const saved = r.person_id ? ` Saved with ID ${r.person_id}.` : r.announcement_id ? " Saved as an announcement draft." : "";
    return `- "${String(a.title).slice(0, 120)}": ${a.status === "executed" ? "confirmed by the user and saved." + saved : a.status === "failed" ? `confirmed but FAILED: ${String(a.error_message || "").slice(0, 160)}` : a.status}`;
  });
  return `\n[Review card results since the last message (from the server, reliable):\n${lines.join("\n")}]`;
}
