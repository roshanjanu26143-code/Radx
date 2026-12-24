// Timetable AI assistant (Claude).
// action "propose": reads the scheduling brief built by the app and proposes a weekly grid per section.
// action "explain": explains the validated result and any conflicts in plain language.
// The app never trusts the proposal directly: src/utils/timetableEngine.ts re-solves and validates every lesson.
//
// Secrets: ANTHROPIC_API_KEY (set with `supabase secrets set ANTHROPIC_API_KEY=...`).
// Optional: TIMETABLE_AI_MODEL (defaults to claude-opus-5-5).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";
import { serviceClient } from "../_shared/ai/context.ts";
import { loadKnownPeople, PLACEHOLDER_RULES, PrivacyShield } from "../_shared/ai/privacy.ts";
import { owesSignInCode, SIGN_IN_CODE_NEEDED } from "../_shared/sign-in-code.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM = `You are the timetable planning assistant inside AI Acadamix, a school management system.
You receive a JSON brief with the school's working days, teaching periods, breaks, selected sections, each section's subjects with required weekly periods and the teachers the administrator has assigned to them (assigned_teachers), teacher workload limits, and slots that are already locked or blocked.

Hard rules (a deterministic validator re-checks all of them, so never trade them away):
1. A teacher cannot teach two sections in the same day and period.
2. A section has at most one subject per period.
3. Teachers are decided by the administrator, never by you. Plan around the assigned_teachers only; never suggest, invent or swap a teacher. Subjects marked combined_class with the same key are taught to those sections together in the same period.
4. Respect teacher daily and weekly limits and their already_booked slots.
5. Only use the listed working days and teaching periods. Never use locked_slots or blocked_slots.
6. Each subject gets exactly its weekly_periods, counting locked slots for that subject.
Preferences: spread each subject across the week, avoid the same subject in consecutive periods unless it is a double period, put heavier academic subjects earlier in the day, keep one teacher per subject per section.

Use only ids that appear in the brief. If the rules cannot all be met, still return your best grid and say exactly what could not be met in notes.`;

const proposalSchema = {
  type: "object",
  additionalProperties: false,
  required: ["notes", "sections"],
  properties: {
    notes: { type: "array", items: { type: "string" } },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section_key", "cells"],
        properties: {
          section_key: { type: "string" },
          cells: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["day", "period", "subject_id"],
              properties: {
                day: { type: "integer" },
                period: { type: "integer" },
                subject_id: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
};

const explainSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "decisions", "conflicts"],
  properties: {
    summary: { type: "string" },
    decisions: { type: "array", items: { type: "string" } },
    conflicts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["issue", "suggestion"],
        properties: { issue: { type: "string" }, suggestion: { type: "string" } },
      },
    },
  },
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!url || !anonKey) return json({ error: "Server authentication is not configured." }, 500);
  if (!apiKey) return json({ error: "The AI timetable assistant is not configured on the server yet.", code: "ai_not_configured" }, 503);

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userError } = await caller.auth.getUser();
  if (userError || !user) return json({ error: "Your session is invalid or expired." }, 401);
  if (await owesSignInCode(caller)) return json({ error: SIGN_IN_CODE_NEEDED }, 403);

  const body = await req.json().catch(() => null);
  const schoolId = typeof body?.school_id === "string" ? body.school_id.trim() : "";
  const action = body?.action === "explain" ? "explain" : body?.action === "propose" ? "propose" : "";
  if (!schoolId || !action || typeof body?.brief !== "object" || body.brief === null) return json({ error: "Invalid request." }, 400);
  const briefText = JSON.stringify(body.brief);
  if (briefText.length > 200_000) return json({ error: "Too many sections for one request. Select fewer sections." }, 413);

  // Same permission rule as the timetable tables: school admin, or a non-teacher role with the Timetable page.
  const [{ data: tenant }, { data: role }] = await Promise.all([
    caller.from("school_tenants").select("school_id").eq("school_id", schoolId).eq("admin_user_id", user.id).maybeSingle(),
    caller.from("school_user_roles").select("role,allowed_pages,status").eq("school_id", schoolId).eq("user_id", user.id).eq("status", "active").maybeSingle(),
  ]);
  const allowed = !!tenant || (!!role && role.role !== "Teacher" && Array.isArray(role.allowed_pages) && role.allowed_pages.includes("Timetable"));
  if (!allowed) return json({ error: "You do not have timetable management access for this school." }, 403);

  // Teacher names and IDs stay here: the model plans with placeholders and the answer is put back below.
  let shield: PrivacyShield;
  try {
    const db = serviceClient();
    const { data: school } = await db.from("school_tenants").select("school_name").eq("school_id", schoolId).maybeSingle();
    shield = new PrivacyShield(await loadKnownPeople(db, schoolId), { id: schoolId, name: school?.school_name || "" }, SYSTEM);
  } catch {
    return json({ error: "Data protection could not be switched on, so nothing was sent to the AI model. Try again." }, 503);
  }
  const safeBrief = shield.hideText(briefText);

  const client = new Anthropic({ apiKey });
  const model = Deno.env.get("TIMETABLE_AI_MODEL") || "claude-opus-5-5";
  const prompt = action === "propose"
    ? `Propose a weekly timetable for every section in this brief. Return one cell per lesson with the day, period and subject_id only.\n\n<brief>\n${safeBrief}\n</brief>`
    : `Explain this validated timetable result to a school administrator in plain language: the key scheduling decisions, and for each conflict or unplaced lesson, the cause and a concrete fix using data they can change in the app (subject quotas, teacher allotments, workload limits, rooms, period grid). Keep it short.\n\n<result>\n${safeBrief}\n</result>`;

  try {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: action === "propose" ? 64000 : 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: `${SYSTEM}\n\n${PLACEHOLDER_RULES}`,
      output_config: { effort: action === "propose" ? "medium" : "low", format: { type: "json_schema", schema: action === "propose" ? proposalSchema : explainSchema } },
      messages: [{ role: "user", content: prompt }],
    } as never);
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") return json({ error: "The AI assistant declined this request." }, 422);
    if (message.stop_reason === "max_tokens") return json({ error: "The AI response was cut off. Select fewer sections and try again." }, 422);
    const text = message.content.map((block: { type: string; text?: string }) => (block.type === "text" ? block.text || "" : "")).join("");
    const parsed = shield.restoreValue(JSON.parse(text));
    return json({ success: true, model: message.model, result: parsed });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return json({ error: "The AI assistant is busy. Try again in a minute." }, 429);
    if (error instanceof Anthropic.AuthenticationError) return json({ error: "The AI assistant key on the server is invalid.", code: "ai_not_configured" }, 503);
    if (error instanceof Anthropic.APIError) return json({ error: "AI request failed (" + error.status + ")." }, 502);
    if (error instanceof SyntaxError) return json({ error: "The AI response could not be read." }, 502);
    return json({ error: "AI request failed." }, 500);
  }
});
