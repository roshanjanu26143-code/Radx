import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  AlertTriangle, Bot, Check, CheckCircle2, Copy, Database, Download, FileSpreadsheet, FileText, Loader2, Maximize2, MessageSquarePlus, Minimize2, Minus, Paperclip,
  PanelLeftClose, PanelLeftOpen, Pencil, RefreshCw, RotateCcw, Search, Send, Settings2, ShieldCheck, Sparkles, Square, Trash2, UserPlus, X, XCircle,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import {
  AiServiceError, CAPABILITY_SUGGESTIONS, callAi, friendlyError, streamChat,
  type ActionCard, type AiStatus, type ChatMessage, type Conversation,
} from './api'
import { ACCEPT, uploadKnowledgeDocument } from './documentsApi'
import Markdown from './Markdown'
import ChartView from './ChartView'
import { downloadAnswer, hasTableData } from './reportExport'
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
  role_not_permitted: 'The AI Assistant is not available for your role yet.',
  no_capabilities: 'No AI capabilities are enabled for your role.',
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function AiChat({ schoolId, schoolName, mode, onClose, onMinimize, onOpenSettings }: Props) {
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [statusError, setStatusError] = useState<AiServiceError | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState<{ err: AiServiceError; retry?: () => void } | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(() => mode === 'page' && typeof window !== 'undefined' && window.innerWidth > 820)
  const [fullscreen, setFullscreen] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [uploadNote, setUploadNote] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const streaming = messages.some(m => m.status === 'streaming')

  const loadStatus = useCallback(async () => {
    setStatusError(null)
    try { setStatus(await callAi<AiStatus>('status', schoolId)) } catch (e) { setStatusError(friendlyError(e)) }
  }, [schoolId])
  useEffect(() => { void loadStatus() }, [loadStatus])

  const loadConversations = useCallback(async (query = '') => {
    const { data, error: e } = await supabase.rpc('ai_search_conversations', { p_school_id: schoolId, p_query: query })
    if (!e) setConversations((data || []) as Conversation[])
  }, [schoolId])
  useEffect(() => {
    if (!status?.access.member) return
    const t = window.setTimeout(() => void loadConversations(search), search ? 300 : 0)
    return () => window.clearTimeout(t)
  }, [search, status, loadConversations])

  const scrollDown = () => requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }))

  const openConversation = useCallback(async (id: string) => {
    if (streaming) return
    setActiveId(id); setError(null); setLoadingMessages(true)
    const { data, error: e } = await supabase.from('ai_messages').select('id,role,content,metadata,status,created_at').eq('conversation_id', id).eq('school_id', schoolId).order('created_at')
    setLoadingMessages(false)
    if (e) { setError({ err: friendlyError(e) }); return }
    const list = (data || []) as ChatMessage[]
    const actionIds = list.flatMap(m => (m.metadata?.actions || []).map(a => a.id))
    if (actionIds.length) {
      const { data: acts } = await supabase.from('ai_action_requests').select('id,status,result').in('id', actionIds)
      const map = new Map((acts || []).map(a => [a.id as string, a as { status: ActionCard['status']; result: Record<string, unknown> | null }]))
      for (const m of list) for (const a of m.metadata?.actions || []) { const row = map.get(a.id); if (row) { a.status = row.status; a.result = row.result || undefined } }
    }
    setMessages(list)
    if (mode === 'panel' || window.innerWidth <= 820) setSidebarOpen(false)
    scrollDown()
  }, [schoolId, streaming, mode])

  const newConversation = () => { if (streaming) return; setActiveId(null); setMessages([]); setError(null); setInput('') }

  const patchLast = (fn: (m: ChatMessage) => ChatMessage) => setMessages(list => list.map((m, i) => (i === list.length - 1 ? fn(m) : m)))

  const run = async (payload: { message?: string; regenerate?: boolean }, conversationId: string | null) => {
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    let saved = false
    let convId = conversationId
    const placeholder: ChatMessage = { id: 'streaming', role: 'assistant', content: '', metadata: { charts: [], actions: [], sources: [] }, status: 'streaming', created_at: new Date().toISOString(), statusText: 'Thinking…' }
    setMessages(list => [...list, placeholder])
    scrollDown()
    try {
      await streamChat(schoolId, { conversation_id: conversationId, ...payload }, {
        onMeta: m => { saved = true; convId = m.conversation_id; setActiveId(m.conversation_id); setMessages(list => list.map(x => x.id === 'pending-user' ? { ...x, id: m.user_message_id } : x)) },
        onStatus: text => patchLast(m => ({ ...m, statusText: text })),
        onDelta: text => { patchLast(m => ({ ...m, content: m.content + text, statusText: undefined })); },
        onChart: c => patchLast(m => ({ ...m, metadata: { ...m.metadata, charts: [...(m.metadata.charts || []), c] } })),
        onAction: a => patchLast(m => ({ ...m, metadata: { ...m.metadata, actions: [...(m.metadata.actions || []), a] } })),
        onError: e => setError({ err: e, retry: e.retryable ? () => void regenerate() : undefined }),
        onDone: d => patchLast(m => ({ ...m, id: d.message_id || m.id, status: (d.status as ChatMessage['status']) || 'complete', statusText: undefined, metadata: { ...m.metadata, sources: d.sources } })),
      }, controller.signal)
      if (controller.signal.aborted) patchLast(m => ({ ...m, status: 'stopped', statusText: undefined }))
    } catch (e) {
      const err = friendlyError(e)
      setMessages(list => list.filter(m => m.id !== 'streaming'))
      if (!saved && payload.message) {
        setMessages(list => list.filter(m => m.id !== 'pending-user'))
        setInput(payload.message)
      }
      setError({ err, retry: err.retryable ? () => (saved ? void regenerate() : void send(payload.message || '')) : undefined })
    } finally {
      abortRef.current = null
      patchLast(m => (m.status === 'streaming' ? { ...m, status: 'complete', statusText: undefined } : m))
      void loadConversations(search)
      if (convId) setActiveId(convId)
      scrollDown()
    }
  }

  const send = async (text: string) => {
    const clean = text.trim()
    if (!clean || streaming) return
    setInput('')
    setMessages(list => [...list, { id: 'pending-user', role: 'user', content: clean, metadata: {}, status: 'complete', created_at: new Date().toISOString() }])
    await run({ message: clean }, activeId)
  }

  const regenerate = async () => {
    if (streaming || !activeId) return
    setMessages(list => (list.length && list[list.length - 1].role === 'assistant' ? list.slice(0, -1) : list))
    await run({ regenerate: true }, activeId)
  }

  const stop = () => abortRef.current?.abort()

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(input) }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input) } }

  const copy = async (m: ChatMessage) => {
    try { await navigator.clipboard.writeText(m.content); setCopied(m.id); window.setTimeout(() => setCopied(null), 1500) } catch { /* clipboard blocked */ }
  }

  const rename = async () => {
    if (!renaming) return
    const title = renaming.title.trim().slice(0, 120)
    if (title) {
      const { error: e } = await supabase.from('ai_conversations').update({ title }).eq('id', renaming.id).eq('school_id', schoolId)
      if (e) setError({ err: friendlyError(e) })
    }
    setRenaming(null); void loadConversations(search)
  }

  const remove = async (id: string) => {
    if (!window.confirm('Delete this conversation permanently?')) return
    const { error: e } = await supabase.from('ai_conversations').delete().eq('id', id).eq('school_id', schoolId)
    if (e) { setError({ err: friendlyError(e) }); return }
    if (id === activeId) newConversation()
    void loadConversations(search)
  }

  const decide = async (action: ActionCard, decision: 'confirm' | 'cancel') => {
    const setActionStatus = (s: ActionCard['status'], err?: string, result?: Record<string, unknown>) => setMessages(list => list.map(m => ({ ...m, metadata: { ...m.metadata, actions: (m.metadata.actions || []).map(a => (a.id === action.id ? { ...a, status: s, error: err, result: result || a.result } : a)) } })))
    try {
      const r = await callAi<{ status: ActionCard['status']; result?: Record<string, unknown> }>('confirm_action', schoolId, { action_id: action.id, decision })
      setActionStatus(r.status, undefined, r.result)
    } catch (e) {
      const err = friendlyError(e)
      setActionStatus(err.code === 'conflict' ? 'expired' : action.status, err.message)
    }
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setUploadNote(`Uploading “${file.name}” to the school knowledge base…`)
    try {
      await uploadKnowledgeDocument(schoolId, file, file.name.replace(/\.[^.]+$/, ''), 'other')
      setUploadNote(`“${file.name}” was added. It is being indexed and can be asked about in a minute. Manage documents in Settings → Connectors → AI Assistant.`)
    } catch (e) {
      setUploadNote(null); setError({ err: friendlyError(e) })
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const questionFor = (idx: number) => { for (let i = idx - 1; i >= 0; i--) if (messages[i].role === 'user') return messages[i].content; return 'report' }

  const suggestions = useMemo(() => {
    const caps = status?.access.capabilities || []
    return caps.flatMap(c => CAPABILITY_SUGGESTIONS[c] || []).slice(0, 6)
  }, [status])

  const shellClass = `ai-chat ai-chat-${mode}${fullscreen ? ' ai-chat-fullscreen' : ''}${sidebarOpen ? ' ai-sidebar-open' : ''}`
  const header = <header className="ai-chat-head">
    <button type="button" className="ai-icon-btn" onClick={() => setSidebarOpen(v => !v)} aria-label={sidebarOpen ? 'Hide conversations' : 'Show conversations'} title="Conversations">{sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}</button>
    <div className="ai-chat-avatar"><Sparkles size={16} /></div>
    <div className="ai-chat-title"><b>Acadamix AI</b><span>{schoolName}{status?.access.role ? ` · ${status.access.role}` : ''}</span></div>
    <div className="ai-chat-head-actions">
      <button type="button" className="ai-icon-btn" onClick={newConversation} disabled={streaming} title="New conversation" aria-label="New conversation"><MessageSquarePlus size={16} /></button>
      {activeId && <button type="button" className="ai-icon-btn" onClick={() => void remove(activeId)} disabled={streaming} title="Clear this conversation" aria-label="Clear conversation"><RotateCcw size={15} /></button>}
      {status?.access.is_admin && onOpenSettings && <button type="button" className="ai-icon-btn" onClick={onOpenSettings} title="AI settings" aria-label="AI settings"><Settings2 size={16} /></button>}
      {mode === 'panel' && <button type="button" className="ai-icon-btn" onClick={() => setFullscreen(v => !v)} title={fullscreen ? 'Exit full screen' : 'Full screen'} aria-label="Toggle full screen">{fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}
      {mode === 'panel' && onMinimize && <button type="button" className="ai-icon-btn" onClick={onMinimize} title="Minimise" aria-label="Minimise"><Minus size={16} /></button>}
      {mode === 'panel' && onClose && <button type="button" className="ai-icon-btn" onClick={onClose} title="Close" aria-label="Close"><X size={16} /></button>}
    </div>
  </header>

  if (!status) {
    return <section className={shellClass}>{header}<div className="ai-blocked">
      {statusError ? <><XCircle size={26} /><b>AI service unavailable</b><p>{statusError.message}</p><p className="ai-muted">Everything else in Acadamix keeps working.</p><button type="button" className="ai-btn" onClick={() => void loadStatus()}><RefreshCw size={14} /> Retry</button></>
        : <><Loader2 className="ai-spin" size={22} /><p>Connecting to Acadamix AI…</p></>}
    </div></section>
  }

  if (!status.access.allowed) {
    return <section className={shellClass}>{header}<div className="ai-blocked">
      <ShieldCheck size={26} /><b>AI Assistant not available</b>
      <p>{REASON_TEXT[status.access.reason || ''] || 'You do not have AI access for this school.'}</p>
      {status.access.is_admin && onOpenSettings && status.access.reason !== 'school_suspended' && status.access.reason !== 'service_disabled' && <button type="button" className="ai-btn ai-btn-primary" onClick={onOpenSettings}><Settings2 size={14} /> AI settings</button>}
      {!status.access.is_admin && status.access.reason === 'school_not_activated' && <p className="ai-muted">Ask your school Admin to turn it on in Settings → Connectors → AI Assistant.</p>}
    </div></section>
  }

  return <section className={shellClass}>
    {header}
    <div className="ai-chat-body">
      <aside className="ai-sidebar" aria-label="Conversation history">
        <div className="ai-search"><Search size={14} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" /></div>
        <button type="button" className="ai-new-btn" onClick={newConversation} disabled={streaming}><MessageSquarePlus size={15} /> New conversation</button>
        <ul className="ai-conv-list">
          {conversations.map(c => <li key={c.id} className={c.id === activeId ? 'active' : ''}>
            {renaming?.id === c.id
              ? <form onSubmit={e => { e.preventDefault(); void rename() }} className="ai-rename"><input autoFocus value={renaming.title} onChange={e => setRenaming({ ...renaming, title: e.target.value })} onBlur={() => void rename()} maxLength={120} aria-label="Conversation title" /></form>
              : <button type="button" className="ai-conv-open" onClick={() => void openConversation(c.id)}><b>{c.title}</b><span>{fmtTime(c.last_message_at)}</span></button>}
            <div className="ai-conv-actions">
              <button type="button" onClick={() => setRenaming({ id: c.id, title: c.title })} aria-label="Rename" title="Rename"><Pencil size={13} /></button>
              <button type="button" onClick={() => void remove(c.id)} aria-label="Delete" title="Delete"><Trash2 size={13} /></button>
            </div>
          </li>)}
          {!conversations.length && <li className="ai-conv-empty">{search ? 'No conversations match.' : 'No conversations yet.'}</li>}
        </ul>
        <p className="ai-retention">Conversations are private to you and deleted after {status.access.retention_days} days.</p>
      </aside>

      <div className="ai-main">
        <div className="ai-messages" aria-live="polite">
          {loadingMessages && <div className="ai-loading"><Loader2 className="ai-spin" size={18} /> Loading conversation…</div>}
          {!loadingMessages && !messages.length && <div className="ai-welcome">
            <div className="ai-welcome-icon"><Bot size={26} /></div>
            <h3>How can I help {schoolName}?</h3>
            <p>I answer from your school’s live Acadamix records and uploaded documents, within your permissions. I show the source and date of the data I use.</p>
            <div className="ai-suggestions">{suggestions.map(s => <button type="button" key={s} onClick={() => void send(s)}>{s}</button>)}</div>
          </div>}
          {messages.map((m, idx) => <article key={m.id + idx} className={`ai-msg ai-msg-${m.role}`}>
            {m.role === 'assistant' && <span className="ai-msg-avatar"><Sparkles size={13} /></span>}
            <div className="ai-msg-bubble">
              {m.role === 'user' ? <p className="ai-user-text">{m.content}</p> : <>
                {m.content ? <Markdown text={m.content} /> : null}
                {m.status === 'streaming' && <div className="ai-typing"><Loader2 className="ai-spin" size={14} /> {m.statusText || 'Writing…'}</div>}
                {(m.metadata.charts || []).map((c, i) => <ChartView key={i} chart={c} />)}
                {(m.metadata.actions || []).map(a => <ActionPreview key={a.id} action={a} onDecide={decide} />)}
                {m.status === 'stopped' && <p className="ai-note"><Square size={11} /> Generation stopped.</p>}
                {m.status === 'error' && <p className="ai-note ai-note-error"><AlertTriangle size={12} /> This answer could not be completed.</p>}
                {!!m.metadata.sources?.length && m.status !== 'streaming' && <div className="ai-sources">
                  {m.metadata.sources.map((s, i) => <span key={i} title={s.detail}>{s.kind === 'document' ? <FileText size={11} /> : <Database size={11} />}{s.label}</span>)}
                  <em>as of {m.metadata.sources[0].as_of}</em>
                </div>}
                {m.status !== 'streaming' && m.content && <div className="ai-msg-tools">
                  <button type="button" onClick={() => void copy(m)} title="Copy" aria-label="Copy response">{copied === m.id ? <Check size={13} /> : <Copy size={13} />}</button>
                  <button type="button" onClick={() => downloadAnswer(m, questionFor(idx), schoolName, 'md')} title="Download report" aria-label="Download report"><Download size={13} /></button>
                  {hasTableData(m) && <button type="button" onClick={() => downloadAnswer(m, questionFor(idx), schoolName, 'csv')} title="Download table (CSV, opens in Excel)" aria-label="Download table as CSV"><FileSpreadsheet size={13} /></button>}
                  {idx === messages.length - 1 && <button type="button" onClick={() => void regenerate()} title="Regenerate" aria-label="Regenerate response"><RefreshCw size={13} /></button>}
                </div>}
              </>}
            </div>
          </article>)}
          <div ref={endRef} />
        </div>

        {error && <div className="ai-error" role="alert"><AlertTriangle size={15} /><span>{error.err.message}</span>
          {error.retry && <button type="button" onClick={() => { const r = error.retry!; setError(null); r() }}><RefreshCw size={13} /> Retry</button>}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss"><X size={13} /></button></div>}
        {uploadNote && <div className="ai-info"><CheckCircle2 size={14} /><span>{uploadNote}</span><button type="button" onClick={() => setUploadNote(null)} aria-label="Dismiss"><X size={13} /></button></div>}

        <form className="ai-composer" onSubmit={onSubmit}>
          {status.access.is_admin && status.access.capabilities.includes('documents') && <>
            <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={e => void onFile(e.target.files?.[0])} />
            <button type="button" className="ai-icon-btn" onClick={() => fileRef.current?.click()} title="Add a document to the school knowledge base" aria-label="Upload document"><Paperclip size={16} /></button>
          </>}
          <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={onKey} placeholder="Ask about attendance, fees, exams, timetable…" rows={1} maxLength={8000} aria-label="Message Acadamix AI" />
          {streaming
            ? <button type="button" className="ai-send ai-stop" onClick={stop} aria-label="Stop generating" title="Stop"><Square size={14} /></button>
            : <button type="submit" className="ai-send" disabled={!input.trim()} aria-label="Send"><Send size={16} /></button>}
        </form>
        <p className="ai-disclaimer">Acadamix AI can make mistakes. Check important figures in the source module.</p>
      </div>
    </div>
  </section>
}

function ActionPreview({ action, onDecide }: { action: ActionCard; onDecide: (a: ActionCard, d: 'confirm' | 'cancel') => void }) {
  const [busy, setBusy] = useState(false)
  const p = action.preview as Record<string, unknown>
  const go = async (d: 'confirm' | 'cancel') => { setBusy(true); await onDecide(action, d); setBusy(false) }
  const isAnnouncement = action.action_type === 'draft_announcement'
  const fields = (p.fields as { label: string; value: string }[] | undefined) || []
  const changes = (p.changes as { label: string; from: string; to: string }[] | undefined) || []
  const duplicates = (p.duplicates as string[] | undefined) || []
  const savedId = action.result?.person_id as string | undefined
  const statusText = action.status === 'pending' ? 'Needs your confirmation' : action.status === 'executed' ? (isAnnouncement ? 'Saved as draft' : savedId ? `Saved · ID ${savedId}` : 'Saved') : action.status
  const audience = p.audience_type === 'all' ? 'Whole school' : p.audience_type === 'standard' ? String(p.standard_name) : `${p.standard_name} – ${p.section_name}`
  return <div className={`ai-action ai-action-${action.status}`}>
    <div className="ai-action-head">{isAnnouncement ? <FileText size={15} /> : <UserPlus size={15} />}<b>{action.title}</b><span className="ai-action-status">{statusText}</span></div>
    {isAnnouncement && <><dl><dt>Type</dt><dd>{p.content_type === 'message' ? 'Message' : 'Circular'}</dd><dt>Audience</dt><dd>{audience}</dd><dt>Title</dt><dd>{String(p.title)}</dd></dl>
      <div className="ai-action-body">{String(p.body)}</div></>}
    {!!fields.length && <dl>{fields.map(f => <Fragment key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></Fragment>)}</dl>}
    {!!changes.length && <table className="ai-action-changes"><thead><tr><th>Field</th><th>Now</th><th>New</th></tr></thead><tbody>{changes.map(c => <tr key={c.label}><td>{c.label}</td><td>{c.from}</td><td><b>{c.to}</b></td></tr>)}</tbody></table>}
    {!!duplicates.length && action.status === 'pending' && <p className="ai-note ai-note-warn"><AlertTriangle size={12} /> Possible duplicate: {duplicates.join(', ')} already has this name.</p>}
    <p className="ai-muted">{String(p.will_do || '')}</p>
    {action.error && <p className="ai-note ai-note-error">{action.error}</p>}
    {action.status === 'pending' && <div className="ai-action-buttons">
      <button type="button" className="ai-btn secondary" disabled={busy} onClick={() => void go('cancel')}>Cancel</button>
      <button type="button" className="ai-btn ai-btn-primary" disabled={busy} onClick={() => void go('confirm')}>{busy ? <Loader2 className="ai-spin" size={13} /> : <Check size={13} />} {isAnnouncement ? 'Confirm and save draft' : 'Confirm and save'}</button>
    </div>}
  </div>
}
