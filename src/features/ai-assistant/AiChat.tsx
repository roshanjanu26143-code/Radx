import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AlertTriangle, Bot, Check, FileText, Loader2, MessageSquarePlus, Minus, RefreshCw, Send, Settings2, ShieldCheck, Sparkles, Square, X, XCircle } from 'lucide-react'
import {
  AiServiceError, callAi, friendlyError, streamChat,
  type ActionCard, type AiStatus, type ChatMessage,
} from './api'
import Markdown from './Markdown'
import ChartView from './ChartView'
import './ai.css'

type Props = {
  schoolId: string
  schoolName: string
  mode: 'page' | 'panel'
  onClose?: () => void
  onMinimize?: () => void
  onOpenSettings?: () => void
}

const REASON_TEXT: Record<string, string> = {
  service_disabled: 'The Acadamix AI service is temporarily turned off by RADX.',
  school_suspended: 'AI access for this school is suspended. Contact RADX support.',
  school_not_activated: 'The school Admin has turned the AI Assistant off.',
  role_not_permitted: 'The AI Assistant is not available for your role.',
  no_capabilities: 'No AI capabilities are enabled for your role.',
}

export default function AiChat({ schoolId, schoolName, mode, onClose, onMinimize, onOpenSettings }: Props) {
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [statusError, setStatusError] = useState<AiServiceError | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [error, setError] = useState<{ err: AiServiceError; retry?: () => void } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const streaming = messages.some(m => m.status === 'streaming')

  const loadStatus = useCallback(async () => {
    setStatusError(null)
    try { setStatus(await callAi<AiStatus>('status', schoolId)) } catch (e) { setStatusError(friendlyError(e)) }
  }, [schoolId])
  useEffect(() => { void loadStatus() }, [loadStatus])

  const scrollDown = () => requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }))

  const newChat = () => { if (streaming) return; setActiveId(null); setMessages([]); setError(null); setInput('') }

  const patchLast = (fn: (m: ChatMessage) => ChatMessage) => setMessages(list => list.map((m, i) => (i === list.length - 1 ? fn(m) : m)))

  const send = async (text: string) => {
    const clean = text.trim()
    if (!clean || streaming) return
    setInput('')
    setError(null)
    const controller = new AbortController()
    abortRef.current = controller
    let saved = false
    let convId = activeId
    setMessages(list => [...list,
      { id: 'pending-user', role: 'user', content: clean, metadata: {}, status: 'complete', created_at: new Date().toISOString() },
      { id: 'streaming', role: 'assistant', content: '', metadata: { charts: [], actions: [], sources: [] }, status: 'streaming', created_at: new Date().toISOString(), statusText: 'Thinking…' }])
    scrollDown()
    try {
      await streamChat(schoolId, { conversation_id: activeId, message: clean }, {
        onMeta: m => { saved = true; convId = m.conversation_id; setActiveId(m.conversation_id); setMessages(list => list.map(x => x.id === 'pending-user' ? { ...x, id: m.user_message_id } : x)) },
        onStatus: t => patchLast(m => ({ ...m, statusText: t })),
        onDelta: t => patchLast(m => ({ ...m, content: m.content + t, statusText: undefined })),
        onChart: c => patchLast(m => ({ ...m, metadata: { ...m.metadata, charts: [...(m.metadata.charts || []), c] } })),
        onAction: a => patchLast(m => ({ ...m, metadata: { ...m.metadata, actions: [...(m.metadata.actions || []), a] } })),
        onError: e => setError({ err: e }),
        onDone: d => patchLast(m => ({ ...m, id: d.message_id || m.id, status: (d.status as ChatMessage['status']) || 'complete', statusText: undefined })),
      }, controller.signal)
      if (controller.signal.aborted) patchLast(m => ({ ...m, status: 'stopped', statusText: undefined }))
    } catch (e) {
      const err = friendlyError(e)
      setMessages(list => list.filter(m => m.id !== 'streaming' && (saved || m.id !== 'pending-user')))
      if (!saved) setInput(clean)
      setError({ err, retry: !saved && err.retryable ? () => void send(clean) : undefined })
    } finally {
      abortRef.current = null
      patchLast(m => (m.status === 'streaming' ? { ...m, status: 'complete', statusText: undefined } : m))
      if (convId) setActiveId(convId)
      scrollDown()
    }
  }

  const stop = () => abortRef.current?.abort()
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(input) }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input) } }

  const decide = async (action: ActionCard, decision: 'confirm' | 'cancel') => {
    const setActionStatus = (s: ActionCard['status'], err?: string) => setMessages(list => list.map(m => ({ ...m, metadata: { ...m.metadata, actions: (m.metadata.actions || []).map(a => (a.id === action.id ? { ...a, status: s, error: err } : a)) } })))
    try {
      const r = await callAi<{ status: ActionCard['status'] }>('confirm_action', schoolId, { action_id: action.id, decision })
      setActionStatus(r.status)
    } catch (e) {
      const err = friendlyError(e)
      setActionStatus(err.code === 'conflict' ? 'expired' : action.status, err.message)
    }
  }

  const header = <header className="ai-chat-head">
    <div className="ai-chat-avatar"><Sparkles size={16} /></div>
    <div className="ai-chat-title"><b>Acadamix AI</b><span>{schoolName}</span></div>
    <div className="ai-chat-head-actions">
      {messages.length > 0 && <button type="button" className="ai-icon-btn" onClick={newChat} disabled={streaming} title="New chat" aria-label="New chat"><MessageSquarePlus size={16} /></button>}
      {mode === 'panel' && onMinimize && <button type="button" className="ai-icon-btn" onClick={onMinimize} title="Minimise" aria-label="Minimise"><Minus size={16} /></button>}
      {mode === 'panel' && onClose && <button type="button" className="ai-icon-btn" onClick={onClose} title="Close" aria-label="Close"><X size={16} /></button>}
    </div>
  </header>
  const shellClass = `ai-chat ai-chat-simple ai-chat-${mode}`

  if (!status) {
    return <section className={shellClass}>{header}<div className="ai-blocked">
      {statusError ? <><XCircle size={26} /><b>AI is not available right now</b><p>{statusError.message}</p><button type="button" className="ai-btn" onClick={() => void loadStatus()}><RefreshCw size={14} /> Try again</button></>
        : <><Loader2 className="ai-spin" size={22} /><p>Loading…</p></>}
    </div></section>
  }

  if (!status.access.allowed) {
    return <section className={shellClass}>{header}<div className="ai-blocked">
      <ShieldCheck size={26} /><b>AI is not available</b>
      <p>{REASON_TEXT[status.access.reason || ''] || 'You do not have AI access for this school.'}</p>
      {status.access.is_admin && onOpenSettings && status.access.reason === 'school_not_activated' && <button type="button" className="ai-btn ai-btn-primary" onClick={onOpenSettings}><Settings2 size={14} /> Turn it on</button>}
    </div></section>
  }

  return <section className={shellClass}>
    {header}
    <div className="ai-main">
      <div className="ai-messages" aria-live="polite">
        {!messages.length && <div className="ai-welcome">
          <div className="ai-welcome-icon"><Bot size={26} /></div>
          <h3>Ask me anything about {schoolName}</h3>
        </div>}
        {messages.map((m, idx) => <article key={m.id + idx} className={`ai-msg ai-msg-${m.role}`}>
          {m.role === 'assistant' && <span className="ai-msg-avatar"><Sparkles size={13} /></span>}
          <div className="ai-msg-bubble">
            {m.role === 'user' ? <p className="ai-user-text">{m.content}</p> : <>
              {m.content ? <Markdown text={m.content} /> : null}
              {m.status === 'streaming' && <div className="ai-typing"><Loader2 className="ai-spin" size={14} /> {m.statusText || 'Writing…'}</div>}
              {(m.metadata.charts || []).map((c, i) => <ChartView key={i} chart={c} />)}
              {(m.metadata.actions || []).map(a => <ActionPreview key={a.id} action={a} onDecide={decide} />)}
              {m.status === 'stopped' && <p className="ai-note"><Square size={11} /> Stopped.</p>}
              {m.status === 'error' && <p className="ai-note ai-note-error"><AlertTriangle size={12} /> This answer could not be completed.</p>}
            </>}
          </div>
        </article>)}
        <div ref={endRef} />
      </div>

      {error && <div className="ai-error" role="alert"><AlertTriangle size={15} /><span>{error.err.message}</span>
        {error.retry && <button type="button" onClick={() => { const r = error.retry!; setError(null); r() }}><RefreshCw size={13} /> Retry</button>}
        <button type="button" onClick={() => setError(null)} aria-label="Dismiss"><X size={13} /></button></div>}

      <form className="ai-composer" onSubmit={onSubmit}>
        <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={onKey} placeholder="Type your question…" rows={1} maxLength={8000} aria-label="Ask Acadamix AI" autoFocus />
        {streaming
          ? <button type="button" className="ai-send ai-stop" onClick={stop} aria-label="Stop" title="Stop"><Square size={14} /></button>
          : <button type="submit" className="ai-send" disabled={!input.trim()} aria-label="Send"><Send size={16} /></button>}
      </form>
      <p className="ai-disclaimer">AI can make mistakes. Check important figures.</p>
    </div>
  </section>
}

function ActionPreview({ action, onDecide }: { action: ActionCard; onDecide: (a: ActionCard, d: 'confirm' | 'cancel') => void }) {
  const [busy, setBusy] = useState(false)
  const p = action.preview as Record<string, string | null>
  const audience = p.audience_type === 'all' ? 'Whole school' : p.audience_type === 'standard' ? p.standard_name : `${p.standard_name} – ${p.section_name}`
  const go = async (d: 'confirm' | 'cancel') => { setBusy(true); await onDecide(action, d); setBusy(false) }
  return <div className={`ai-action ai-action-${action.status}`}>
    <div className="ai-action-head"><FileText size={15} /><b>{action.title}</b><span className="ai-action-status">{action.status === 'pending' ? 'Needs your confirmation' : action.status === 'executed' ? 'Saved as draft' : action.status}</span></div>
    <dl><dt>Type</dt><dd>{p.content_type === 'message' ? 'Message' : 'Circular'}</dd><dt>Audience</dt><dd>{audience}</dd><dt>Title</dt><dd>{p.title}</dd></dl>
    <div className="ai-action-body">{p.body}</div>
    <p className="ai-muted">{String(p.will_do || '')}</p>
    {action.error && <p className="ai-note ai-note-error">{action.error}</p>}
    {action.status === 'pending' && <div className="ai-action-buttons">
      <button type="button" className="ai-btn secondary" disabled={busy} onClick={() => void go('cancel')}>Cancel</button>
      <button type="button" className="ai-btn ai-btn-primary" disabled={busy} onClick={() => void go('confirm')}>{busy ? <Loader2 className="ai-spin" size={13} /> : <Check size={13} />} Confirm and save draft</button>
    </div>}
  </div>
}
