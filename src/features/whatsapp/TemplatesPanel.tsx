import { useMemo, useState } from 'react'
import { FilePlus2, Loader2, RefreshCw, X } from 'lucide-react'
import { LANGUAGES, SAMPLE_VALUES, fmtDateTime, renderTemplate, templateBody, templateHeader, waAction, type Connection, type Template } from './api'
import type { WaNotice } from './WhatsAppBusiness'

const STATUS_TONE: Record<string, string> = { APPROVED: 'success', PENDING: 'warning', IN_APPEAL: 'warning', REJECTED: 'danger', PAUSED: 'danger', DISABLED: 'danger', DELETED: 'muted' }
const vars = (s: string) => [...new Set([...s.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map(m => m[1]))]

export default function TemplatesPanel({ schoolId, conn, templates, reload, setNotice }: { schoolId: string; conn: Connection | null; templates: Template[]; reload: () => Promise<void>; setNotice: (n: WaNotice) => void }) {
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string>('')
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState('')
  const linked = !!conn?.business_account_id && ['connected', 'verification_required'].includes(conn.status)
  const list = templates.filter(t => !filter || t.status === filter)
  const current = templates.find(t => t.id === selected) || list[0]

  const sync = async () => {
    setBusy(true)
    try { const r = await waAction<{ synced: number }>(schoolId, 'sync_templates'); setNotice({ tone: 'success', text: `${r.synced} templates synchronized from Meta.` }) }
    catch (e) { setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(false); await reload() }
  }

  return <div className="ax-stack">
    <section className="ax-card">
      <div className="ax-card-head">
        <div><h3>Message templates</h3><p className="ax-muted">Business-initiated WhatsApp messages must use a template approved by Meta for this school's WhatsApp Business Account.</p></div>
        <div className="ax-inline-actions">
          <select className="ax-compact" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter by status"><option value="">All statuses</option>{['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED'].map(s => <option key={s} value={s}>{s.toLowerCase()}</option>)}</select>
          <button className="secondary-action" disabled={!linked || busy} onClick={sync}>{busy ? <Loader2 className="wa-spin" size={15} /> : <RefreshCw size={15} />} Sync from Meta</button>
          <button className="primary-action" disabled={!linked} onClick={() => setCreating(true)}><FilePlus2 size={15} /> Request template</button>
        </div>
      </div>
      {!linked && <p className="ax-muted">Connect WhatsApp Business to view and request templates.</p>}
      {linked && templates.length === 0 && <div className="ax-empty-state"><div><b>No templates yet</b><p>Click Sync from Meta, or request a new template.</p></div></div>}
      {list.length > 0 && <div className="wa-template-layout">
        <table className="ax-table wa-template-table"><thead><tr><th>Name</th><th>Language</th><th>Category</th><th>Status</th><th>Variables</th></tr></thead><tbody>
          {list.map(t => <tr key={t.id} className={current?.id === t.id ? 'wa-row-active' : ''} onClick={() => setSelected(t.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setSelected(t.id)}>
            <td className="ax-mono">{t.name}{t.source === 'acadamix_request' && <small> requested here</small>}</td><td>{t.language}</td><td>{t.category.toLowerCase()}</td>
            <td><span className={'wa-pill wa-tone-' + (STATUS_TONE[t.status] || 'muted')}>{t.status.toLowerCase().replace('_', ' ')}</span></td>
            <td className="ax-small">{t.variables.length ? t.variables.map(v => `{{${v}}}`).join(' ') : '—'}</td></tr>)}
        </tbody></table>
        {current && <aside className="wa-preview">
          <span className="wa-preview-label">Preview · {current.name}</span>
          <div className="wa-bubble">{templateHeader(current) && <b>{renderTemplate(templateHeader(current), SAMPLE_VALUES)}<br /></b>}{renderTemplate(templateBody(current), { ...SAMPLE_VALUES, ...Object.fromEntries(current.variables.filter(v => /^\d+$/.test(v)).map(v => [v, `[value ${v}]`])) })}</div>
          {current.rejected_reason && <p className="wa-error">Rejected: {current.rejected_reason}</p>}
          <p className="ax-muted ax-small">Last synced {fmtDateTime(current.last_synced_at)}{current.quality_score ? ` · quality ${current.quality_score}` : ''}</p>
        </aside>}
      </div>}
    </section>
    {creating && <CreateTemplate schoolId={schoolId} onClose={() => setCreating(false)} onDone={async (msg) => { setCreating(false); setNotice({ tone: 'success', text: msg }); await reload() }} onError={t => setNotice({ tone: 'error', text: t })} />}
  </div>
}

function CreateTemplate({ schoolId, onClose, onDone, onError }: { schoolId: string; onClose: () => void; onDone: (m: string) => void; onError: (t: string) => void }) {
  const [name, setName] = useState('')
  const [language, setLanguage] = useState('en')
  const [category, setCategory] = useState<'UTILITY' | 'MARKETING'>('UTILITY')
  const [header, setHeader] = useState('')
  const [body, setBody] = useState('Dear {{parent_name}}, ')
  const [footer, setFooter] = useState('')
  const [examples, setExamples] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const allVars = useMemo(() => [...new Set([...vars(header), ...vars(body)])], [header, body])
  const values = Object.fromEntries(allVars.map(v => [v, examples[v] || SAMPLE_VALUES[v] || `{{${v}}}`]))
  const problems = [
    !/^[a-z0-9_]{1,250}$/.test(name) && 'Name: lowercase letters, numbers and underscores',
    allVars.some(v => !/^[a-z_][a-z0-9_]*$/.test(v)) && 'Variables must be lowercase names like {{student_name}}',
    /^\s*\{\{|\}\}\s*$/.test(body.trim()) && 'Body cannot start or end with a variable',
    vars(header).length > 1 && 'Header supports one variable',
    !body.trim() && 'Body is required',
  ].filter(Boolean) as string[]

  const submit = async () => {
    setBusy(true)
    try {
      const r = await waAction<{ status: string }>(schoolId, 'create_template', { template: { name, language, category, header: header || undefined, body, footer: footer || undefined, examples: values } })
      onDone(`Template "${name}" submitted to Meta (${r.status.toLowerCase()}). Approval usually takes minutes to a day.`)
    } catch (e) { onError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wa-new-tpl">
    <div className="ax-modal wa-modal-wide">
      <header><h3 id="wa-new-tpl">Request a new template</h3><button className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
      <div className="wa-template-layout">
        <div className="ax-form-grid">
          <label>Template name<input value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} placeholder="fee_due_reminder" /></label>
          <label>Language<select value={language} onChange={e => setLanguage(e.target.value)}>{LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label} ({l.code})</option>)}</select></label>
          <label className="ax-span-2">Category<select value={category} onChange={e => setCategory(e.target.value as 'UTILITY' | 'MARKETING')}>
            <option value="UTILITY">Utility: attendance, fees, exams, transport, circulars</option><option value="MARKETING">Marketing: promotions and admissions campaigns</option></select>
            <small className="ax-muted">Meta may re-categorise a template. Promotional wording in a Utility template is usually changed to Marketing.</small></label>
          <label className="ax-span-2">Header (optional)<input value={header} maxLength={60} onChange={e => setHeader(e.target.value)} placeholder="Attendance alert" /></label>
          <label className="ax-span-2">Body<textarea rows={5} maxLength={1024} value={body} onChange={e => setBody(e.target.value)} />
            <small className="ax-muted">Insert variables: {['student_name', 'parent_name', 'admission_number', 'date', 'amount', 'due_date', 'exam_name'].map(v => <button key={v} type="button" className="ax-link-button" onClick={() => setBody(b => b + `{{${v}}}`)}>{`{{${v}}}`}</button>)}</small></label>
          <label className="ax-span-2">Footer (optional)<input value={footer} maxLength={60} onChange={e => setFooter(e.target.value)} placeholder="Reply STOP to opt out" /></label>
          {allVars.length > 0 && <div className="ax-span-2"><b className="ax-small">Example values for Meta review</b><div className="ax-form-grid">{allVars.map(v => <label key={v}>{`{{${v}}}`}<input value={examples[v] ?? SAMPLE_VALUES[v] ?? ''} onChange={e => setExamples({ ...examples, [v]: e.target.value })} /></label>)}</div></div>}
        </div>
        <aside className="wa-preview"><span className="wa-preview-label">Preview</span>
          <div className="wa-bubble">{header && <b>{renderTemplate(header, values)}<br /></b>}{renderTemplate(body, values)}{footer && <small><br />{footer}</small>}</div>
          {problems.length > 0 && <ul className="wa-error-list">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
        </aside>
      </div>
      <footer><button className="secondary-action" onClick={onClose}>Cancel</button><button className="primary-action" disabled={busy || problems.length > 0} onClick={submit}>{busy ? <Loader2 className="wa-spin" size={15} /> : <FilePlus2 size={15} />} Submit to Meta</button></footer>
    </div>
  </div>
}
