// whatsapp-message-service: builds and sends approved template messages through the school's own phone number.
import { digitsOnly, graph } from "./graph.ts";

export type Param = { name: string; text: string };

export function buildTemplatePayload(p: { to: string; templateName: string; language: string; parameterFormat: string; body: Param[]; header: Param[] }) {
  const named = p.parameterFormat === "NAMED";
  const toParam = (x: Param) => named ? { type: "text", parameter_name: x.name, text: x.text } : { type: "text", text: x.text };
  const components: any[] = [];
  if (p.header.length) components.push({ type: "header", parameters: p.header.map(toParam) });
  if (p.body.length) components.push({ type: "body", parameters: p.body.map(toParam) });
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: digitsOnly(p.to),
    type: "template",
    template: { name: p.templateName, language: { code: p.language }, ...(components.length ? { components } : {}) },
  };
}

export async function sendTemplate(phoneNumberId: string, token: string, payload: ReturnType<typeof buildTemplatePayload>): Promise<string> {
  const res = await graph<{ messages?: { id: string }[] }>(`${phoneNumberId}/messages`, { method: "POST", token, body: payload, timeoutMs: 12000 });
  const id = res?.messages?.[0]?.id;
  if (!id) throw new Error("Meta accepted the request but returned no message id");
  return id;
}
