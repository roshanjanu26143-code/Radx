import { supabase } from '../../lib/supabase'

/** All model calls go through the central RADX AI service; no model credentials exist in the browser. */
const FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/acadamix-ai`

export type Capability = 'school_info' | 'student_analytics' | 'attendance' | 'academic_performance' | 'examination' | 'timetable'
  | 'people' | 'fee_analysis' | 'transport' | 'seating' | 'reports' | 'documents' | 'workflows' | 'registrations'

export type AiAccess = {
  member: boolean; is_admin: boolean; role: string; school_status: 'inactive' | 'active' | 'paused' | 'suspended'
  service_enabled: boolean; role_enabled: boolean; capabilities: Capability[]; retention_days: number; allowed: boolean; reason: string | null
}
export type HealthRow = { component: string; status: 'operational' | 'degraded' | 'down' | 'not_configured'; latency_ms?: number | null; detail?: string | null; checked_at: string }
export type AiStatus = { access: AiAccess; provider_configured: boolean; health: HealthRow[] }

export type Source = { kind: 'data' | 'document'; label: string; detail?: string; as_of: string }
export type ChartSpec = { title: string; type: 'bar' | 'line'; labels: string[]; series: { name: string; values: (number | null)[] }[]; unit?: string }
export type ActionCard = { id: string; action_type: string; title: string; preview: Record<string, unknown>; status: 'pending' | 'executed' | 'cancelled' | 'failed' | 'expired'; expires_at?: string; error?: string; result?: Record<string, unknown> }
export type MessageMeta = { sources?: Source[]; charts?: ChartSpec[]; actions?: ActionCard[]; tools_used?: string[]; model?: string | null; error_code?: string | null }
export type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string; metadata: MessageMeta; status: 'complete' | 'stopped' | 'error' | 'streaming'; created_at: string; statusText?: string }
export type Conversation = { id: string; title: string; last_message_at: string; message_count: number }

export class AiServiceError extends Error {
  constructor(public code: string, message: string, public retryable = false) { super(message) }
}

const FRIENDLY: Record<string, string> = {
  service_unavailable: 'The AI service is unavailable right now. Your school data and the rest of Acadamix are not affected.',
  provider_not_configured: 'The central AI model has not been configured by RADX yet.',
  network: 'Could not reach the AI service. Check your connection and try again.',
}

async function authHeaders() {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new AiServiceError('not_signed_in', 'Your session has expired. Sign in again.')
  return { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' }
}

async function readError(res: Response): Promise<AiServiceError> {
  try {
    const body = await res.json()
    const e = body?.error
    if (e?.code) return new AiServiceError(e.code, e.message || FRIENDLY[e.code] || 'The AI service returned an error.', !!e.retryable)
  } catch { /* not JSON */ }
  if (res.status === 404) return new AiServiceError('service_unavailable', 'The AI service has not been deployed yet. Ask RADX to deploy it.', true)
  return new AiServiceError('service_unavailable', FRIENDLY.service_unavailable, true)
}

export async function callAi<T>(action: string, schoolId: string, body: Record<string, unknown> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(FUNCTION_URL, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ action, school_id: schoolId, ...body }) })
  } catch (error) {
    if (error instanceof AiServiceError) throw error
    throw new AiServiceError('network', FRIENDLY.network, true)
  }
  if (!res.ok) throw await readError(res)
  return res.json() as Promise<T>
}

export type StreamHandlers = {
  onMeta?: (m: { conversation_id: string; user_message_id: string }) => void
  onDelta?: (text: string) => void
  onStatus?: (text: string) => void
  onChart?: (c: ChartSpec) => void
  onAction?: (a: ActionCard) => void
  onDone?: (d: { message_id: string | null; status: string; sources: Source[] }) => void
  onError?: (e: AiServiceError) => void
}

/** Streams a chat turn (Server-Sent Events). Abort the signal to stop generation. */
export async function streamChat(schoolId: string, payload: { conversation_id?: string | null; message?: string; regenerate?: boolean }, handlers: StreamHandlers, signal: AbortSignal) {
  let res: Response
  try {
    res = await fetch(FUNCTION_URL, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ action: 'chat', school_id: schoolId, ...payload }), signal })
  } catch (error) {
    if (signal.aborted) return
    throw error instanceof AiServiceError ? error : new AiServiceError('network', FRIENDLY.network, true)
  }
  if (!res.ok || !res.body) throw await readError(res)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const event = /^event: (.*)$/m.exec(raw)?.[1]
        const dataLine = /^data: (.*)$/m.exec(raw)?.[1]
        if (!event || !dataLine) continue
        const data = JSON.parse(dataLine)
        if (event === 'meta') handlers.onMeta?.(data)
        else if (event === 'delta') handlers.onDelta?.(data.text)
        else if (event === 'status') handlers.onStatus?.(data.text)
        else if (event === 'chart') handlers.onChart?.(data)
        else if (event === 'action') handlers.onAction?.(data)
        else if (event === 'done') handlers.onDone?.(data)
        else if (event === 'error') handlers.onError?.(new AiServiceError(data.code, data.message, data.retryable))
      }
    }
  } catch (error) {
    if (signal.aborted) return
    throw new AiServiceError('network', 'The connection to the AI service was interrupted. Try again.', true)
  }
}

export function friendlyError(error: unknown): AiServiceError {
  if (error instanceof AiServiceError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (/does not exist|schema cache|Could not find the (function|table)/i.test(message)) return new AiServiceError('service_unavailable', 'The AI database update has not been applied yet. Ask RADX to apply it.')
  return new AiServiceError('internal', message.replace(/^.*?ERROR:\s*/, ''))
}

export const CAPABILITY_SUGGESTIONS: Partial<Record<Capability, string[]>> = {
  school_info: ['Summarise the school’s status today'],
  attendance: ['Which standard has the lowest attendance this month?', 'Show students with repeated absences in the last 30 days'],
  fee_analysis: ['How much fee is pending, by standard?', 'Compare this month’s fee collection with last month'],
  examination: ['Which subjects need more attention in the latest exam?'],
  academic_performance: ['Show students whose performance has declined'],
  timetable: ['Which subjects have no assigned teacher?', 'Are there any timetable conflicts?'],
  transport: ['Show students who need transport but have no route'],
  student_analytics: ['Which student records are incomplete?'],
  people: ['Which teachers have no class assignment?'],
  seating: ['Are any exam rooms over capacity?'],
  documents: ['What does our fee policy say about late payment?'],
  workflows: ['Draft a circular about the half-yearly exam schedule'],
  registrations: ['Create a new admission for a student in Standard 8', 'Add a new mathematics teacher'],
}
