// whatsapp-registration: validate the assets chosen in Embedded Signup, register the number, subscribe webhooks.
import { graph, graphAll, MetaApiError } from "./graph.ts";

export type PhoneInfo = {
  id: string; display_phone_number?: string; verified_name?: string; code_verification_status?: string;
  quality_rating?: string; name_status?: string; platform_type?: string;
};

export async function wabaDetails(wabaId: string, token: string) {
  return await graph<{ id: string; name?: string; currency?: string; timezone_id?: string; message_template_namespace?: string }>(
    wabaId, { token, query: { fields: "id,name,currency,timezone_id,message_template_namespace" } });
}

/** The phone number must belong to the WABA the token can manage (the browser-reported ids are not trusted). */
export async function verifyPhoneBelongsToWaba(wabaId: string, phoneNumberId: string, token: string): Promise<PhoneInfo> {
  const phones = await graphAll<PhoneInfo>(`${wabaId}/phone_numbers`, token,
    { fields: "id,display_phone_number,verified_name,code_verification_status,quality_rating,name_status,platform_type", limit: "100" });
  const found = phones.find(p => String(p.id) === String(phoneNumberId));
  if (!found) throw new Error("The selected phone number does not belong to the selected WhatsApp Business Account");
  return found;
}

export async function phoneHealth(phoneNumberId: string, token: string): Promise<PhoneInfo> {
  return await graph<PhoneInfo>(phoneNumberId, { token, query: { fields: "id,display_phone_number,verified_name,code_verification_status,quality_rating,name_status,platform_type" } });
}

/** Step 8: subscribe our app to the school's WABA webhooks. */
export async function subscribeWebhooks(wabaId: string, token: string) {
  await graph(`${wabaId}/subscribed_apps`, { method: "POST", token, body: {} });
}

export async function unsubscribeWebhooks(wabaId: string, token: string) {
  await graph(`${wabaId}/subscribed_apps`, { method: "DELETE", token });
}

/** Step 5: register the number for Cloud API with a random 6-digit two-step verification PIN. */
export async function registerPhone(phoneNumberId: string, token: string, pin: string) {
  try {
    await graph(`${phoneNumberId}/register`, { method: "POST", token, body: { messaging_product: "whatsapp", pin } });
  } catch (e) {
    // Already registered on Cloud API by this business: fine, carry on.
    if (e instanceof MetaApiError && /already registered/i.test(e.message)) return;
    throw e;
  }
}

export function newPin(): string {
  const b = new Uint32Array(1); crypto.getRandomValues(b);
  return String(100000 + (b[0] % 900000));
}
