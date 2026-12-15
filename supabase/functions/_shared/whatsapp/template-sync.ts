// whatsapp-template-sync: pull the school's templates from Meta and submit new template requests.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { graph, graphAll } from "./graph.ts";

type MetaTemplate = {
  id: string; name: string; language: string; status: string; category: string; parameter_format?: string;
  components?: any[]; rejected_reason?: string; quality_score?: { score?: string };
};

export function extractVariables(text: string | undefined | null): string[] {
  if (!text) return [];
  const seen: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) if (!seen.includes(m[1])) seen.push(m[1]);
  // Positional variables must be sent in numeric order.
  if (seen.every(v => /^\d+$/.test(v))) seen.sort((a, b) => Number(a) - Number(b));
  return seen;
}

export function templateRow(schoolId: string, businessAccountId: string, t: MetaTemplate) {
  const body = (t.components || []).find(c => String(c.type).toUpperCase() === "BODY");
  const header = (t.components || []).find(c => String(c.type).toUpperCase() === "HEADER" && String(c.format || "TEXT").toUpperCase() === "TEXT");
  const vars = extractVariables(body?.text);
  return {
    school_id: schoolId, business_account_id: businessAccountId, meta_template_id: String(t.id), name: t.name,
    language: t.language, category: String(t.category || "UTILITY").toUpperCase(), status: String(t.status || "PENDING").toUpperCase(),
    parameter_format: (t.parameter_format || (vars.some(v => !/^\d+$/.test(v)) ? "NAMED" : "POSITIONAL")).toUpperCase(),
    components: t.components || [], body_text: body?.text || null, variables: vars, header_variables: extractVariables(header?.text),
    rejected_reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
    quality_score: t.quality_score?.score || null, last_synced_at: new Date().toISOString(),
  };
}

export async function syncTemplates(db: SupabaseClient, schoolId: string, businessAccountId: string, wabaId: string, token: string) {
  const list = await graphAll<MetaTemplate>(`${wabaId}/message_templates`, token,
    { fields: "id,name,language,status,category,components,parameter_format,rejected_reason,quality_score", limit: "100" });
  const rows = list.filter(t => /^[a-z0-9_]{1,250}$/.test(t.name) && ["MARKETING", "UTILITY", "AUTHENTICATION"].includes(String(t.category).toUpperCase()))
    .map(t => templateRow(schoolId, businessAccountId, t));
  if (rows.length) {
    const { error } = await db.from("whatsapp_templates").upsert(rows, { onConflict: "school_id,business_account_id,name,language" });
    if (error) throw new Error("Could not save templates: " + error.message);
  }
  // Templates deleted in WhatsApp Manager are marked so they cannot be used.
  const keep = new Set(rows.map(r => `${r.name}|${r.language}`));
  const { data: local } = await db.from("whatsapp_templates").select("id,name,language,status,meta_template_id").eq("school_id", schoolId).eq("business_account_id", businessAccountId);
  for (const t of local || []) {
    if (t.meta_template_id && !keep.has(`${t.name}|${t.language}`) && t.status !== "DELETED") await db.from("whatsapp_templates").update({ status: "DELETED" }).eq("id", t.id);
  }
  return rows.length;
}

export type TemplateRequest = {
  name: string; language: string; category: "UTILITY" | "MARKETING";
  header?: string; body: string; footer?: string; examples: Record<string, string>;
};

const NAME_RE = /^[a-z0-9_]{1,250}$/;
const LANG_RE = /^[a-z]{2,3}(_[A-Za-z0-9]{2,8})?$/;

export function validateTemplateRequest(r: TemplateRequest): string | null {
  if (!r || typeof r !== "object") return "Invalid template request";
  if (!NAME_RE.test(r.name || "")) return "Template name: lowercase letters, numbers and underscores only";
  if (!LANG_RE.test(r.language || "")) return "Choose a valid template language";
  if (!["UTILITY", "MARKETING"].includes(r.category)) return "Category must be Utility or Marketing";
  if (!r.body || r.body.length > 1024) return "Body is required (max 1024 characters)";
  if (r.header && r.header.length > 60) return "Header max 60 characters";
  if (r.footer && r.footer.length > 60) return "Footer max 60 characters";
  if (/\{\{\s*\d+\s*\}\}/.test(r.body)) return "Use named variables such as {{student_name}}";
  if (/^\s*\{\{|\}\}\s*$/.test(r.body)) return "The body cannot start or end with a variable (Meta rule)";
  for (const v of extractVariables(r.body)) {
    if (!/^[a-z_][a-z0-9_]*$/.test(v)) return `Variable {{${v}}} must be lowercase`;
    if (!r.examples?.[v]) return `Give an example value for {{${v}}}`;
  }
  if (r.header && extractVariables(r.header).length > 1) return "Header supports at most one variable";
  return null;
}

export async function submitTemplate(wabaId: string, token: string, r: TemplateRequest) {
  const components: any[] = [];
  if (r.header) {
    const hv = extractVariables(r.header);
    components.push({ type: "HEADER", format: "TEXT", text: r.header,
      ...(hv.length ? { example: { header_text_named_params: hv.map(v => ({ param_name: v, example: r.examples[v] || "Sample" })) } } : {}) });
  }
  const bv = extractVariables(r.body);
  components.push({ type: "BODY", text: r.body, ...(bv.length ? { example: { body_text_named_params: bv.map(v => ({ param_name: v, example: r.examples[v] })) } } : {}) });
  if (r.footer) components.push({ type: "FOOTER", text: r.footer });
  const res = await graph<{ id: string; status: string; category: string }>(`${wabaId}/message_templates`, {
    method: "POST", token, body: { name: r.name, language: r.language, category: r.category, parameter_format: "NAMED", components },
  });
  return { res, components };
}
