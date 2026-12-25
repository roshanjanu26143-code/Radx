import { WHATSAPP_AVAILABLE } from '../whatsapp/available'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Paperclip, Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'

type Standard = { name: string; sections: string[]; groupSections?: Record<string, string[]> }
type Target = { standard: string; section?: string; student?: undefined } | { student: string; standard?: undefined; section?: undefined }
type Pupil = { id: string; name: string; type: string; details: Record<string, string> }
type Audience = 'all' | 'students' | 'teachers' | 'everyone' | 'classes' | 'standard' | 'section'
type Item = { id: string; title: string; body: string; priority: 'general' | 'important'; content_type: 'message' | 'circular'; audience_type: Audience; standard_name: string | null; section_name: string | null; targets: Target[]; status: string; scheduled_for: string | null; expires_at: string | null; delivery_channels: string[]; attachments: { path: string; name: string }[]; created_at: string; published_at: string | null }
const CHANNELS = [['in_app', 'Parent inbox'], ['sms', 'SMS'], ['whatsapp', 'WhatsApp'], ['push', 'Phone notification']] as const
/** What can be chosen now. Older announcements still show every channel they used. */
const OFFERED = CHANNELS.filter(([k]) => k !== 'whatsapp' || WHATSAPP_AVAILABLE), PHONE = WHATSAPP_AVAILABLE ? 'SMS or WhatsApp' : 'SMS'
const AUDIENCES: [Audience, string][] = [['all', 'All parents'], ['classes', 'Standards and sections'], ['students', 'Single students'], ['teachers', 'Teachers'], ['everyone', 'Parents and teachers']]
const sectionsOf = (s: Standard) => s.sections?.length ? s.sections : [...new Set(Object.values(s.groupSections || {}).flat())]
const when = (v: string | null) => v ? new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'
/** The value of a datetime-local field, in the clock of this device. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
const stateOf = (i: Item) => i.status === 'expired' || (['published', 'scheduled'].includes(i.status) && i.expires_at && new Date(i.expires_at) <= new Date()) ? 'Expired' : i.status === 'published' ? 'Active' : i.status === 'scheduled' ? 'Scheduled' : i.status === 'draft' ? 'Draft' : 'Archived'
const TONE = { Active: 'green', Scheduled: 'blue', Draft: 'amber', Expired: 'grey', Archived: 'grey' } as const
const audienceOf = (i: Item) => i.audience_type === 'students' ? (i.targets.length === 1 ? '1 student' : i.targets.length + ' students') : i.audience_type === 'classes' ? i.targets.map(t => t.standard + (t.section ? ' ' + t.section : '')).join(', ') : i.audience_type === 'standard' ? i.standard_name! : i.audience_type === 'section' ? i.standard_name + ' ' + i.section_name : AUDIENCES.find(a => a[0] === i.audience_type)![1]
const reaches = (i: Item, standard: string, section: string) => {
  if (i.audience_type === 'all' || i.audience_type === 'everyone') return true
  const list: Target[] = i.audience_type === 'classes' ? i.targets : i.standard_name ? [{ standard: i.standard_name, section: i.section_name || undefined }] : []
  return list.some(t => (!standard || t.standard === standard) && (!section || !t.section || t.section === section))
}
const blank = () => ({ id: '', priority: 'general' as Item['priority'], type: 'message' as Item['content_type'], title: '', body: '', audience: 'all' as Audience, targets: [] as Target[], channels: ['in_app', 'push'] as string[], mode: 'now' as 'now' | 'schedule' | 'draft', from: local(new Date(Date.now() + 3600e3)), until: '' , kept: [] as Item['attachments'] })

export default function Announcements({ schoolId, academicYear, standards, records, notify }: { schoolId: string; academicYear: string; standards: Standard[]; records: Pupil[]; notify: (message: string) => void }) {
  const [items, setItems] = useState<Item[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState(''), [form, setForm] = useState<ReturnType<typeof blank> | null>(null), [files, setFiles] = useState<File[]>([]), [counts, setCounts] = useState<Record<string, number> | null>(null), [ending, setEnding] = useState(false), [find, setFind] = useState('')
  const [state, setState] = useState('All'), [search, setSearch] = useState(''), [standard, setStandard] = useState(''), [section, setSection] = useState(''), [kind, setKind] = useState('')
  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.from('school_announcements').select('id,title,body,priority,content_type,audience_type,standard_name,section_name,targets,status,scheduled_for,expires_at,delivery_channels,attachments,created_at,published_at').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(500)
    setError(failed ? 'Announcements could not be loaded: ' + failed.message : ''); setItems((data || []) as Item[]); setLoading(false)
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    setCounts(null); setEnding(false); if (!openId) return
    let live = true
    const all = CHANNELS.flatMap(([c]) => ['pending', 'processing', 'sent', 'failed', 'skipped'].map(s => [c, s] as const))
    void Promise.all(all.map(async ([c, s]) => [c + '|' + s, (await supabase.from('school_announcement_deliveries').select('id', { count: 'exact', head: true }).eq('school_id', schoolId).eq('announcement_id', openId).eq('channel', c).eq('status', s)).count || 0] as const)).then(r => { if (live) setCounts(Object.fromEntries(r)) })
    return () => { live = false }
  }, [openId, schoolId])

  const fields: FilterField[] = [
    { key: 'search', label: 'Title', type: 'search', value: search, onChange: setSearch, placeholder: 'Search the title or text' },
    { key: 'kind', label: 'Type', value: kind, onChange: setKind, options: [{ value: '', label: 'All' }, { value: 'message', label: 'Message' }, { value: 'circular', label: 'Circular' }] },
    { key: 'standard', label: 'Standard', value: standard, onChange: v => { setStandard(v); setSection('') }, options: [{ value: '', label: 'All' }, ...standards.map(s => s.name)] },
    { key: 'section', label: 'Section', value: section, onChange: setSection, options: [{ value: '', label: 'All' }, ...new Set(standards.filter(s => !standard || s.name === standard).flatMap(sectionsOf))] },
  ]
  const matching = items.filter(i => (!search.trim() || (i.title + ' ' + i.body).toLowerCase().includes(search.trim().toLowerCase())) && (!kind || i.content_type === kind) && (!(standard || section) || reaches(i, standard, section)))
  const visible = matching.filter(i => state === 'All' || stateOf(i) === state)

  const save = async (event: FormEvent) => {
    event.preventDefault(); if (!form) return
    const teachersOnly = form.audience === 'teachers', channels = form.channels.filter(c => OFFERED.some(([k]) => k === c) && (!teachersOnly || c === 'sms' || c === 'whatsapp'))
    const from = form.mode === 'schedule' ? new Date(form.from) : null, until = form.until ? new Date(form.until) : null
    const problem = !form.title.trim() || !form.body.trim() ? 'Enter a title and a description.' : form.audience === 'classes' && !form.targets.length ? 'Choose at least one standard or section.' : form.audience === 'students' && !form.targets.length ? 'Choose at least one student.' : form.targets.length > 200 ? 'Choose at most 200.'
      : !channels.length ? (teachersOnly ? 'Teachers have no parent inbox. Choose ' + PHONE + '.' : 'Choose at least one way to send it.') : from && !(from > new Date()) ? 'The publishing date must be in the future.'
        : from && !until ? 'Enter an end date for a scheduled announcement.' : until && !(until > (from || new Date())) ? 'The end date must be after the publishing date.' : files.some(f => f.size > 10 * 1048576) ? 'Each document must be 10 MB or smaller.' : ''
    if (problem) { setError(problem); return }
    setBusy(true); setError('')
    const row = { title: form.title.trim(), body: form.body.trim(), priority: form.priority, content_type: form.type, audience_type: form.audience, targets: form.audience === 'classes' || form.audience === 'students' ? form.targets : [], standard_name: null, section_name: null, delivery_channels: channels, scheduled_for: from?.toISOString() || null, expires_at: until?.toISOString() || null }
    // Saved as a draft first, so nothing goes out before its documents are stored.
    const saved = form.id ? await supabase.from('school_announcements').update(row).eq('school_id', schoolId).eq('id', form.id).eq('status', 'draft').select('id').maybeSingle() : await supabase.from('school_announcements').insert({ ...row, school_id: schoolId, status: 'draft' }).select('id').single()
    if (saved.error || !saved.data) { setBusy(false); setError(saved.error?.message || 'This announcement is no longer a draft.'); return }
    const id = saved.data.id as string, attachments: (Item['attachments'][number] & { type?: string; size?: number })[] = [...form.kept]
    const stop = async (text: string) => { setBusy(false); setError(text); setForm({ ...form, id, kept: attachments }); setFiles(files.slice(attachments.length - form.kept.length)); await load() }
    for (const file of files) {
      const path = schoolId + '/' + id + '/' + crypto.randomUUID() + '-' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
      const { error: failed } = await supabase.storage.from('school-announcements').upload(path, file, { contentType: file.type || 'application/octet-stream' })
      if (failed) { await stop('Saved as a draft, but ' + file.name + ' could not be attached: ' + failed.message); return }
      attachments.push({ path, name: file.name, type: file.type, size: file.size })
    }
    const status = form.mode === 'draft' ? 'draft' : form.mode === 'schedule' ? 'scheduled' : 'published'
    const { error: failed } = await supabase.from('school_announcements').update({ attachments, status, published_at: status === 'published' ? new Date().toISOString() : null }).eq('school_id', schoolId).eq('id', id)
    if (failed) { await stop('Saved as a draft, but it could not be ' + status + ': ' + failed.message); return }
    if (status === 'published' && channels.some(c => c !== 'in_app')) void supabase.functions.invoke('dispatch-announcement-deliveries', { body: { source: 'admin-publish' } })
    setBusy(false); setForm(null); setFiles([]); await load(); setOpenId(id)
    notify(status === 'published' ? 'Announcement published.' : status === 'scheduled' ? 'Announcement scheduled.' : 'Draft saved.')
  }
  const viewFile = async (path: string) => { const { data, error: failed } = await supabase.storage.from('school-announcements').createSignedUrl(path, 300); if (failed || !data) setError('The document could not be opened: ' + (failed?.message || '')); else window.open(data.signedUrl, '_blank', 'noopener') }

  if (form) {
    const set = (v: Partial<typeof form>) => setForm({ ...form, ...v }), has = (s: string, sec?: string) => form.targets.some(t => t.standard === s && (t.section || '') === (sec || ''))
    const pupils = records.filter(r => r.type === 'Student'), q = find.trim().toLowerCase(), found = q.length < 2 ? [] : pupils.filter(s => (s.name + ' ' + s.id).toLowerCase().includes(q) && !form.targets.some(x => x.student === s.id)).slice(0, 12)
    const flip = (s: string, sec?: string) => set({ targets: has(s, sec) ? form.targets.filter(t => !(t.standard === s && (t.section || '') === (sec || ''))) : [...form.targets.filter(t => t.standard !== s || (sec && t.section)), sec ? { standard: s, section: sec } : { standard: s }] })
    return <DetailView title={form.id ? 'Edit draft' : 'New announcement'} back="Announcements" onBack={() => { setForm(null); setFiles([]); setError('') }}>
      <form className="pg-form" onSubmit={save}>
        <label>Type<select value={form.type} onChange={e => set({ type: e.target.value as Item['content_type'] })}><option value="message">Message</option><option value="circular">Official circular</option></select></label>
        <label>Priority<select value={form.priority} onChange={e => set({ priority: e.target.value as Item['priority'] })}><option value="general">General</option><option value="important">Important</option></select><small>Important ones stay at the top of the parent portal until they are read.</small></label>
        <label className="is-wide">Title<input value={form.title} maxLength={180} onChange={e => set({ title: e.target.value })} required/></label>
        <label className="is-wide">Description<textarea rows={7} maxLength={10000} value={form.body} onChange={e => set({ body: e.target.value })} required/></label>
        <div className="pg-field is-wide">Who should get it<div className="pg-chips">{AUDIENCES.map(([k, l]) => <button key={k} type="button" aria-pressed={form.audience === k} onClick={() => set({ audience: k, targets: k === form.audience ? form.targets : [] })}>{l}</button>)}</div></div>
        {form.audience === 'classes' && <div className="pg-field is-wide">Standards and sections<div className="an-targets">{standards.filter(s => sectionsOf(s).length).map(s => <div key={s.name}><b>{s.name}</b><div className="pg-chips"><button type="button" aria-pressed={has(s.name)} onClick={() => flip(s.name)}>All sections</button>{sectionsOf(s).map(x => <button key={x} type="button" aria-label={s.name + ' ' + x} aria-pressed={has(s.name, x)} onClick={() => flip(s.name, x)}>{x}</button>)}</div></div>)}</div></div>}
        {form.audience === 'students' && <div className="pg-field is-wide">Students{form.targets.length > 0 && <div className="pg-chips">{form.targets.map(x => { const s = pupils.find(p => p.id === x.student); return <button key={x.student} type="button" aria-label={'Remove ' + (s?.name || x.student)} onClick={() => set({ targets: form.targets.filter(y => y !== x) })}>{s?.name || x.student} <X size={13}/></button> })}</div>}<input className="pg-input" type="search" aria-label="Find a student" placeholder="Name or admission number" value={find} onChange={e => setFind(e.target.value)}/>{found.length > 0 && <div className="pg-chips">{found.map(s => <button key={s.id} type="button" onClick={() => { set({ targets: [...form.targets, { student: s.id }] }); setFind('') }}><Plus size={13}/> {s.name}, {[s.details.joining_standard, s.details.section].filter(Boolean).join(' ')} ({s.id})</button>)}</div>}<small>Only the parents of these students see it.</small></div>}
        <div className="pg-field is-wide">How to send it<div className="pg-chips">{OFFERED.map(([k, l]) => { const no = form.audience === 'teachers' && (k === 'in_app' || k === 'push'); return <button key={k} type="button" disabled={no} aria-pressed={!no && form.channels.includes(k)} onClick={() => set({ channels: form.channels.includes(k) ? form.channels.filter(c => c !== k) : [...form.channels, k] })}>{l}</button> })}</div><small>Phone notifications reach parents who switched them on in the parent portal. {PHONE} only {WHATSAPP_AVAILABLE ? 'go' : 'goes'} out when that service is connected in Settings, Connectors.{form.audience === 'everyone' && ' Teachers can only be reached by ' + PHONE + '.'}</small></div>
        <div className="pg-field is-wide">Documents<div className="pg-chips"><label><Paperclip size={14}/> Attach documents<input type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx" onChange={e => { setFiles([...files, ...Array.from(e.target.files || [])]); e.target.value = '' }}/></label>
          {form.kept.map(f => <button key={f.path} type="button" aria-label={'Remove ' + f.name} onClick={() => set({ kept: form.kept.filter(x => x !== f) })}>{f.name} <X size={13}/></button>)}{files.map((f, i) => <button key={f.name + i} type="button" aria-label={'Remove ' + f.name} onClick={() => setFiles(files.filter((_, j) => j !== i))}>{f.name} <X size={13}/></button>)}</div><small>PDF, pictures, Word or Excel, up to 10 MB each.</small></div>
        <label>Publishing<select value={form.mode} onChange={e => set({ mode: e.target.value as typeof form.mode })}><option value="now">Publish now</option><option value="schedule">Publish on a date</option><option value="draft">Save as draft</option></select></label>
        {form.mode === 'schedule' && <label>Publishing date<input type="datetime-local" value={form.from} min={local(new Date())} onChange={e => set({ from: e.target.value })} required/></label>}
        {form.mode !== 'draft' && <label>End date{form.mode === 'now' && ' (optional)'}<input type="datetime-local" value={form.until} min={local(new Date())} onChange={e => set({ until: e.target.value })} required={form.mode === 'schedule'}/></label>}
        {error && <p className="pg-note is-error is-wide" role="alert">{error}</p>}
        <div className="pg-actions is-wide"><button className="primary-action" disabled={busy}>{busy ? 'Saving…' : form.mode === 'draft' ? 'Save draft' : form.mode === 'schedule' ? 'Schedule' : 'Publish'}</button><button type="button" className="secondary-action" onClick={() => { setForm(null); setFiles([]); setError('') }}>Cancel</button></div>
      </form>
    </DetailView>
  }
  const open = items.find(i => i.id === openId)
  if (open) {
    const st = stateOf(open), sent = CHANNELS.filter(([c]) => open.delivery_channels.includes(c))
    const end = async () => { setBusy(true); const { error: failed } = await supabase.from('school_announcements').update({ status: st === 'Scheduled' ? 'draft' : 'expired', expires_at: st === 'Scheduled' ? open.expires_at : new Date().toISOString() }).eq('school_id', schoolId).eq('id', open.id); setBusy(false); setEnding(false); if (failed) { setError(failed.message); return } notify(st === 'Scheduled' ? 'The announcement is a draft again.' : 'The announcement has ended.'); await load() }
    return <DetailView title={open.title} subtitle={open.content_type === 'circular' ? 'Official circular' : 'Message'} back="Announcements" onBack={() => { setOpenId(''); setError('') }} badge={<Badge tone={TONE[st]}>{st}</Badge>}
      actions={<>{st === 'Draft' && <button type="button" className="secondary-action" onClick={() => { setForm({ ...blank(), id: open.id, priority: open.priority, type: open.content_type, title: open.title, body: open.body, audience: open.standard_name ? 'classes' : open.audience_type, targets: open.standard_name ? [{ standard: open.standard_name, section: open.section_name || undefined }] : open.targets || [], channels: open.delivery_channels, kept: open.attachments || [], mode: 'draft' }); setOpenId('') }}>Edit</button>}
        {(st === 'Active' || st === 'Scheduled') && (ending ? <><button type="button" className="secondary-action" disabled={busy} onClick={() => void end()}>{st === 'Scheduled' ? 'Yes, stop it' : 'Yes, end it now'}</button><button type="button" className="secondary-action" onClick={() => setEnding(false)}>Keep it</button></> : <button type="button" className="secondary-action" onClick={() => setEnding(true)}>{st === 'Scheduled' ? 'Stop the schedule' : 'End now'}</button>)}
        <FilterPanel schoolId={schoolId} documents={[{ id: 'one', label: open.content_type === 'circular' ? 'Circular' : 'Announcement', scopes: ['all'], formats: ['print', 'pdf', 'docx'], build: () => ({ title: open.content_type === 'circular' ? 'Circular' : 'Announcement', academicYear, fileName: open.title.slice(0, 60), sections: [{ name: 'Announcement', blocks: [{ kind: 'facts', items: [['Date', when(open.published_at || open.scheduled_for || open.created_at)], ['To', audienceOf(open)]] }, { kind: 'banner', text: open.title }, ...open.body.split(/\n+/).filter(Boolean).map(text => ({ kind: 'text' as const, text })), { kind: 'signatures', items: [{ role: 'Principal' }] }] }] }) }]}/></>}>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      <Facts items={[['To', open.audience_type === 'students' ? open.targets.map(x => records.find(r => r.id === x.student)?.name || x.student).join(', ') : audienceOf(open)], ['Priority', open.priority === 'important' ? 'Important' : 'General'], ['Published', when(open.published_at)], ...(open.scheduled_for ? [['Planned for', when(open.scheduled_for)] as [string, string]] : []), ['Ends', open.expires_at ? when(open.expires_at) : 'No end date']]}/>
      <div className="an-body">{open.body}</div>
      {open.attachments?.length > 0 && <><h3 className="pg-section">Documents</h3><div className="pg-chips">{open.attachments.map(f => <button key={f.path} type="button" onClick={() => void viewFile(f.path)}><Paperclip size={13}/> {f.name}</button>)}</div></>}
      {open.published_at && <><h3 className="pg-section">Delivery</h3><div className="pg-table"><table><thead><tr><th>Sent by</th><th className="num">Waiting</th><th className="num">Sent</th><th className="num">Failed</th><th className="num">Not sent</th></tr></thead><tbody>{sent.map(([c, l]) => { const n = (...s: string[]) => counts ? s.reduce((t, x) => t + (counts[c + '|' + x] || 0), 0) : '…'; return <tr key={c}><td>{l}</td><td className="num">{n('pending', 'processing')}</td><td className="num">{n('sent')}</td><td className="num">{n('failed')}</td><td className="num">{n('skipped')}</td></tr> })}</tbody></table></div></>}
    </DetailView>
  }
  return <section className="workspace-panel">
    <PageHead title="Announcements" text="Messages and circulars for parents and teachers."><button type="button" className="primary-action" onClick={() => { setForm(blank()); setError('') }}><Plus size={15}/> New announcement</button>
      <FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'list', label: 'Announcement list', build: scope => tableDoc({ title: 'Announcements', academicYear, fileName: 'Announcements', filters: scope === 'filtered' ? [describeFilters(fields), state !== 'All' && 'Status: ' + state].filter(Boolean).join(' · ') : undefined, head: ['Title', 'Type', 'To', 'Status', 'Published', 'Ends'], widths: [30, 10, 22, 10, 14, 14], rows: (scope === 'all' ? items : visible).map(i => [i.title, i.content_type === 'circular' ? 'Circular' : 'Message', audienceOf(i), stateOf(i), when(i.published_at || i.scheduled_for), when(i.expires_at)]) }) }]}/></PageHead>
    <div className="pg-tabs" role="tablist">{['All', 'Active', 'Scheduled', 'Draft', 'Expired'].map(t => <button key={t} type="button" role="tab" aria-selected={state === t} onClick={() => setState(t)}>{t} ({t === 'All' ? matching.length : matching.filter(i => stateOf(i) === t).length})</button>)}</div>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading announcements…</div> : visible.length ? <div className="pg-table"><table><thead><tr><th>Announcement</th><th>To</th><th>Published</th><th>Ends</th><th>Status</th><th/></tr></thead><tbody>{visible.map(i => { const s = stateOf(i); return <tr key={i.id}><td><b>{i.title}</b><small>{i.priority === 'important' && 'Important · '}{i.content_type === 'circular' ? 'Circular' : 'Message'}{i.attachments?.length ? ' · ' + i.attachments.length + (i.attachments.length === 1 ? ' document' : ' documents') : ''}</small></td><td>{audienceOf(i)}</td><td>{when(i.published_at || i.scheduled_for)}</td><td>{i.expires_at ? when(i.expires_at) : '—'}</td><td><Badge tone={TONE[s]}>{s}</Badge></td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + i.title} onClick={() => setOpenId(i.id)}>View</button></td></tr> })}</tbody></table></div>
      : <div className="pg-empty"><b>{items.length ? 'Nothing here' : 'No announcements yet'}</b></div>}
  </section>
}
