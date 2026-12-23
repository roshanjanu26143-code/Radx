import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { BookOpen, LifeBuoy, Paperclip, Search, Send, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import { formatDate, readableError } from '../admin-settings/api'
import { FAQ, GUIDES, TROUBLE, UPDATES } from './content'

type File_ = { path: string; name: string }
type Ticket = { id: string; request_no: string; category: string; title: string; description: string; status: string; resolution: string | null; attachments: File_[] | null; created_at: string; updated_at: string; submitted_by: string | null; is_linked: boolean; messages: { kind: string; body: string; attachments: File_[] | null; created_at: string }[] }
const CATEGORIES: Record<string, string> = { technical_support: 'Something does not work', how_to: 'How do I do this?', billing: 'Plan and billing', account_recovery: 'Login problem', data_correction: 'Correct data', feature_request: 'Suggest a feature', platform_access: 'Access', other: 'Other' }
const MORE: Record<string, string> = { storage_extension: 'Storage', subscription_upgrade: 'Subscription', address_change: 'Address change' }
const categoryName = (c: string) => CATEGORIES[c] || MORE[c] || c.replace(/_/g, ' ')
const statusOf = (s: string): [string, 'blue' | 'amber' | 'green' | 'grey' | 'red'] => ({ in_progress: ['In Progress', 'amber'], in_review: ['In Progress', 'amber'], under_review: ['In Progress', 'amber'], waiting_user: ['Waiting for User', 'amber'], resolved: ['Resolved', 'green'], approved: ['Resolved', 'green'], rejected: ['Closed', 'red'], closed: ['Closed', 'grey'] } as Record<string, [string, 'amber' | 'green' | 'grey' | 'red']>)[s] || ['Open', 'blue']
const isOver = (s: string) => ['Resolved', 'Closed'].includes(statusOf(s)[0])
const TABS = ['Help Center', 'Submit a ticket', 'My Requests', 'Product Updates'] as const
type Tab = typeof TABS[number]
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], MAX = 5 * 1024 * 1024

/** Help and tickets for everyone who can sign in. People see their own tickets; the school Admin sees all tickets of the school. */
export default function RadxSupport({ schoolId, isAdmin, pages, notify }: { schoolId: string; isAdmin: boolean; pages: string[]; notify: (message: string) => void }) {
  const [tab, setTab] = useState<Tab>('Help Center'), [tickets, setTickets] = useState<Ticket[] | null>(null), [error, setError] = useState(''), [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.rpc('list_support_tickets', { p_school_id: schoolId })
    if (failed) setError(readableError(failed)); else { setError(''); setTickets((data || []) as Ticket[]) }
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  const ticket = tickets?.find(t => t.id === open), waiting = tickets?.filter(t => t.status === 'waiting_user').length || 0
  if (ticket) return <TicketView schoolId={schoolId} ticket={ticket} onBack={() => setOpen(null)} reload={load} notify={notify}/>
  return <section className="workspace-panel">
    <PageHead title="RADX Support" text="Guides, answers and direct contact with the RADX team."/>
    <div className="pg-tabs" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}{t === 'My Requests' && waiting > 0 && ' (' + waiting + ' waiting for you)'}</button>)}</div>
    {tab === 'Help Center' && <Help pages={pages} onContact={() => setTab('Submit a ticket')}/>}
    {tab === 'Submit a ticket' && <NewTicket schoolId={schoolId} onSent={async t => { await load(); setTab('My Requests'); notify('Ticket ' + t + ' sent to RADX.') }}/>}
    {tab === 'My Requests' && (error ? <p className="pg-note is-error" role="alert">{error}</p> : !tickets ? <p role="status">Loading…</p> : !tickets.length ? <div className="pg-empty"><LifeBuoy size={24}/><b>No requests yet</b>Tickets you send to RADX appear here with their answers.</div>
      : <div className="pg-table"><table><thead><tr><th>Ticket ID</th><th>Subject</th><th>Category</th><th>Status</th><th>Updated</th><th/></tr></thead><tbody>{tickets.map(t => { const [label, tone] = statusOf(t.status); return <tr key={t.id}><td>{t.request_no}</td><td><b>{t.title}</b>{isAdmin && t.submitted_by && <small>{t.submitted_by}</small>}</td><td>{categoryName(t.category)}</td><td><Badge tone={tone}>{label}</Badge></td><td>{formatDate(t.updated_at)}</td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + t.request_no} onClick={() => setOpen(t.id)}>View</button></td></tr> })}</tbody></table></div>)}
    {tab === 'Product Updates' && <><Facts items={[['App version', __APP_VERSION__], ['Build', __APP_BUILD__]]}/>{UPDATES.map(u => <article key={u.version}><h3 className="pg-section">Version {u.version} <small>· {u.date}</small></h3><ul>{u.items.map(i => <li key={i}>{i}</li>)}</ul></article>)}</>}
  </section>
}

function Help({ pages, onContact }: { pages: string[]; onContact: () => void }) {
  const [query, setQuery] = useState(''), [module, setModule] = useState('')
  const mine = (p?: string[]) => !p || p.some(x => pages.includes(x)), q = query.trim().toLowerCase(), hit = (...text: string[]) => !q || text.join(' ').toLowerCase().includes(q)
  const allowed = GUIDES.filter(g => mine(g.pages)), modules = [...new Set(allowed.map(g => g.module))]
  const guides = allowed.filter(g => (!module || g.module === module) && hit(g.module, g.title, g.text, ...g.steps)), faq = module ? [] : FAQ.filter(f => mine(f.pages) && hit(f.q, f.a)), trouble = module ? [] : TROUBLE.filter(t => hit(t.problem, ...t.steps))
  return <>
    <div className="pg-form"><label className="is-wide">Search the help<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="For example: receipt, photo, timetable"/></label></div>
    <div className="pg-chips" style={{ margin: '12px 0' }}><button type="button" aria-pressed={!module} onClick={() => setModule('')}>All</button>{modules.map(m => <button key={m} type="button" aria-pressed={module === m} onClick={() => setModule(m)}>{m}</button>)}</div>
    {guides.length > 0 && <><h3 className="pg-section">User guides</h3>{guides.map(g => <details key={g.id} className="pg-note"><summary><BookOpen size={14}/> <b>{g.title}</b> <small>· {g.module}</small></summary><p>{g.text}</p><ol>{g.steps.map(s => <li key={s}>{s}</li>)}</ol></details>)}</>}
    {faq.length > 0 && <><h3 className="pg-section">Frequently asked questions</h3>{faq.map(f => <details key={f.q} className="pg-note"><summary><b>{f.q}</b></summary><p>{f.a}</p></details>)}</>}
    {trouble.length > 0 && <><h3 className="pg-section">Troubleshooting</h3>{trouble.map(t => <details key={t.problem} className="pg-note"><summary><b>{t.problem}</b></summary><ol>{t.steps.map(s => <li key={s}>{s}</li>)}</ol></details>)}</>}
    {!guides.length && !faq.length && !trouble.length && <div className="pg-empty"><Search size={24}/><b>Nothing found</b>Try another word or ask RADX.</div>}
    <div className="pg-actions"><button type="button" className="primary-action" onClick={onContact}><LifeBuoy size={15}/> Contact RADX support</button></div>
  </>
}

async function sendFiles(schoolId: string, files: File[]): Promise<File_[]> {
  const { data } = await supabase.auth.getUser(), sent: File_[] = []
  if (!data.user) throw new Error('Sign in again to attach files.')
  for (const f of files) {
    const path = `${schoolId}/${data.user.id}/${crypto.randomUUID()}.${{ 'application/pdf': 'pdf', 'image/png': 'png', 'image/webp': 'webp' }[f.type] || 'jpg'}`
    const { error } = await supabase.storage.from('school-support').upload(path, f, { contentType: f.type, upsert: false })
    if (error) throw new Error(f.name + ' could not be uploaded: ' + error.message)
    sent.push({ path, name: f.name })
  }
  return sent
}
function Files({ files, setFiles }: { files: File[]; setFiles: (f: File[]) => void }) {
  const [error, setError] = useState('')
  const add = (list: FileList | null) => { const next = [...files]; setError(''); for (const f of list || []) { if (!TYPES.includes(f.type)) setError(f.name + ': use a picture or PDF.'); else if (f.size > MAX) setError(f.name + ': the limit is 5 MB.'); else if (next.length >= 5) setError('Attach up to 5 files.'); else next.push(f) } setFiles(next) }
  return <div className="is-wide"><div className="pg-chips"><label><Paperclip size={14}/> Attach files<input type="file" hidden multiple accept={TYPES.join(',')} onChange={e => { add(e.target.files); e.target.value = '' }}/></label>{files.map((f, i) => <button key={f.name + i} type="button" aria-label={'Remove ' + f.name} onClick={() => setFiles(files.filter((_, n) => n !== i))}>{f.name} <X size={12}/></button>)}</div>{error && <p className="fp-error" role="alert">{error}</p>}</div>
}
function NewTicket({ schoolId, onSent }: { schoolId: string; onSent: (no: string) => void }) {
  const [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const f = new FormData(event.currentTarget); setBusy(true); setError('')
    try {
      const { data, error: failed } = await supabase.rpc('submit_support_ticket', { p_school_id: schoolId, p_category: f.get('category'), p_subject: f.get('subject'), p_description: f.get('description'), p_attachments: await sendFiles(schoolId, files) })
      if (failed) throw failed
      onSent((data as { request_no: string }).request_no)
    } catch (e) { setError(readableError(e)) } finally { setBusy(false) }
  }
  return <form onSubmit={send}><div className="pg-form">
    <label>Category<select name="category" required defaultValue=""><option value="" disabled>Choose</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    <label>Subject<input name="subject" required minLength={4} maxLength={160}/></label>
    <label className="is-wide">Description<textarea name="description" rows={6} required minLength={10} maxLength={4000} placeholder="Which page, what you did and what happened. Do not write passwords here."/></label>
    <Files files={files} setFiles={setFiles}/>
  </div>{error && <p className="pg-note is-error" role="alert">{error}</p>}<div className="pg-actions"><button className="primary-action" disabled={busy}><Send size={15}/> {busy ? 'Sending…' : 'Send ticket'}</button></div></form>
}
function Attached({ files }: { files: File_[] | null }) {
  const [error, setError] = useState('')
  if (!files?.length) return null
  const show = async (f: File_) => { const { data, error: failed } = await supabase.storage.from('school-support').createSignedUrl(f.path, 120); if (failed || !data) setError('This file could not be opened.'); else window.open(data.signedUrl, '_blank', 'noopener,noreferrer') }
  return <div className="pg-chips" style={{ marginTop: 6 }}>{files.map(f => <button key={f.path} type="button" onClick={() => void show(f)}><Paperclip size={12}/> {f.name}</button>)}{error && <span className="fp-error">{error}</span>}</div>
}
function TicketView({ schoolId, ticket, onBack, reload, notify }: { schoolId: string; ticket: Ticket; onBack: () => void; reload: () => Promise<void>; notify: (m: string) => void }) {
  const [body, setBody] = useState(''), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [label, tone] = statusOf(ticket.status)
  const run = async (work: () => PromiseLike<{ error: unknown }>, done: string) => { setBusy(true); setError(''); try { const r = await work(); if (r.error) throw r.error; setBody(''); setFiles([]); await reload(); notify(done) } catch (e) { setError(readableError(e)) } finally { setBusy(false) } }
  return <DetailView title={ticket.title} badge={<Badge tone={tone}>{label}</Badge>} subtitle={ticket.request_no} back="My Requests" onBack={onBack}
    actions={!isOver(ticket.status) && !ticket.is_linked && <button type="button" className="secondary-action" disabled={busy} onClick={() => void run(() => supabase.rpc('close_support_ticket', { p_school_id: schoolId, p_request_id: ticket.id }), 'Ticket closed.')}>Close ticket</button>}>
    <Facts items={[['Category', categoryName(ticket.category)], ['Sent', formatDate(ticket.created_at, true)], ['Last update', formatDate(ticket.updated_at, true)], ...(ticket.submitted_by ? [['Sent by', ticket.submitted_by] as [string, string]] : [])]}/>
    <div className="pg-note"><p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{ticket.description}</p><Attached files={ticket.attachments}/></div>
    {ticket.messages.map((m, i) => <div key={i} className={'pg-note' + (m.kind === 'reply' ? ' is-warn' : '')}><b>{m.kind === 'reply' ? 'RADX' : m.kind === 'status' ? 'Status' : 'You'}</b> <small>{formatDate(m.created_at, true)}</small><p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.body}</p><Attached files={m.attachments}/></div>)}
    {ticket.resolution && <p className="pg-note"><b>Result:</b> {ticket.resolution}</p>}
    {!isOver(ticket.status) && <div className="pg-form"><label className="is-wide">Reply<textarea rows={3} value={body} maxLength={4000} onChange={e => setBody(e.target.value)}/></label><Files files={files} setFiles={setFiles}/><div className="is-wide pg-actions" style={{ marginTop: 0 }}><button type="button" className="primary-action" disabled={busy || !body.trim()} onClick={() => void run(async () => supabase.rpc('reply_support_ticket', { p_school_id: schoolId, p_request_id: ticket.id, p_body: body, p_attachments: await sendFiles(schoolId, files) }), 'Reply sent.')}><Send size={15}/> Send reply</button></div></div>}
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
  </DetailView>
}
