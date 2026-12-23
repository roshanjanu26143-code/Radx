'use server'
import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { API } from '@/lib/content'

export type ContactState = { ok?: boolean; reference?: string; message?: string; values?: Record<string, string> }
export async function sendMessage(_: ContactState, form: FormData): Promise<ContactState> {
  const v = (k: string) => String(form.get(k) ?? '').trim(); const values = { name: v('name'), email: v('email'), topic: v('topic'), product: v('product'), message: v('message') }
  // People never see this field. Programs that fill every field do.
  if (v('website')) return { ok: true }
  // The address itself is not sent on, only a code of it that changes every day, so one visitor cannot flood the form.
  const ip = ((await headers()).get('x-forwarded-for') ?? '').split(',')[0].trim(); const visitor = createHash('sha256').update(`${new Date().toISOString().slice(0, 10)}|${ip}`).digest('hex')
  try {
    const res = await fetch(`${API}/contact`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: values.name, email: values.email, message: values.message, topic: values.product ? `${values.product}: ${values.topic}`.slice(0, 60) : values.topic, visitor }), cache: 'no-store', signal: AbortSignal.timeout(10000) }); const body = await res.json().catch(() => ({}))
    return res.ok && body.ok ? { ok: true, reference: body.reference } : { message: body.message ?? 'Your message was not sent. Please try again in a minute.', values }
  } catch { return { message: 'Your message was not sent because our server did not answer. Please try again in a minute.', values } }
}
