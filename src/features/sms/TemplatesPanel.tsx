import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Download, FileText, RefreshCw, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { CATEGORY_LABEL, CONTENT_TYPE_LABEL, SOURCES, connector, fmtDateTime, renderPreview, rpc, sampleContext, varCount, type Category, type ContentType, type Template, type VariableSlot } from './api'
import type { Notify } from './SmsConnector'

const LANGS: Record<string, string> = { en: 'English', ta: 'Tamil', hi: 'Hindi', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', bn: 'Bengali', gu: 'Gujarati', pa: 'Punjabi', or: 'Odia' }
const APPROVAL: Record<Template['approval_status'], { label: string; tone: string }> = {
  approved: { label: 'DLT approved', tone: 'ok' }, pending: { label: 'Pending approval', tone: 'warn' }, rejected: { label: 'Rejected', tone: 'bad' }, inactive: { label: 'Inactive', tone: 'idle' },
}

export default function TemplatesPanel({ schoolId, connected, reload, notify, compact }: { schoolId: string; connected: boolean; reload: () => Promise<void>; notify: Notify; compact?: boolean }) {
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [importId, setImportId] = useState('')
  const [importCat, setImportCat] = useState<Category>('attendance')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  const load = async () => {
    const { data, error } = await supabase.from('sms_templates').select('*').eq('school_id', schoolId).order('category').order('template_name')
    if (error) notify('error', error.message)
    setTemplates((data || []) as Template[]); setLoading(false)
  }
  useEffect(() => { void load() }, [schoolId])

  const importTemplate = async () => {
    setBusy('import')
    try {
      const r = await connector<{ results: { ok: boolean; approved?: boolean; error?: string }[] }>(schoolId, 'import_template', { provider_template_id: importId.trim(), category: importCat })
      const first = r.results[0]
      if (!first?.ok) notify('error', first?.error || 'Template could not be fetched.')
      else { notify(first.approved ? 'success' : 'warning', first.approved ? 'Template imported and DLT-approved. Map its variables next.' : 'Template imported but not DLT-approved yet. It cannot be used until MSG91 shows it as verified.'); setImportId('') }
      await load(); await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setBusy('') }
  }
  const syncAll = async () => {
    setBusy('sync')
    try {
      const r = await connector<{ results: { ok: boolean }[] }>(schoolId, 'sync_templates')
      const failed = r.results.filter(x => !x.ok).length
      notify(failed ? 'warning' : 'success', `Synchronized ${r.results.length} template(s) from MSG91${failed ? `, ${failed} failed (see each template)` : ''}.`)
      await load(); await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setBusy('') }
  }

  return <section className={compact ? 'ax-stack' : 'ax-card ax-stack'}>
    <div className="ax-card-head"><div><h3><FileText size={15} /> DLT message templates</h3><p className="ax-muted">Templates come from your MSG91 account (MSG91 → SMS → Templates). Approval status is read from MSG91 and cannot be set here.</p></div>
      <button className="secondary-action" disabled={!connected || busy === 'sync' || !templates.length} onClick={syncAll}><RefreshCw size={15} /> {busy === 'sync' ? 'Synchronizing…' : 'Synchronize from MSG91'}</button></div>
    <div className="sms-import">
      <label>MSG91 Template ID<input className="ax-mono" value={importId} onChange={e => setImportId(e.target.value.trim())} placeholder="e.g. 66599071d6fc0570c311f352" /></label>
      <label>Use for<select value={importCat} onChange={e => setImportCat(e.target.value as Category)}>{(Object.keys(CATEGORY_LABEL) as (Category | 'test')[]).filter(k => k !== 'test').map(k => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}</select></label>
      <button className="primary-action" disabled={!connected || !/^[A-Za-z0-9_-]{4,64}$/.test(importId) || busy === 'import'} onClick={importTemplate}><Download size={15} /> {busy === 'import' ? 'Fetching…' : 'Import template'}</button>
    </div>
    {!connected && <p className="ax-warning-text">Connect the SMS provider first.</p>}
    {loading ? <p className="ax-skeleton">Loading templates…</p> : templates.length === 0 ? <div className="ax-empty-state"><FileText size={18} /><div><b>No templates yet</b><p>Import each DLT-approved template by its MSG91 Template ID.</p></div></div>
      : <div className="sms-template-list">{templates.map(t => <TemplateRow key={t.id} t={t} open={open === t.id} toggle={() => setOpen(open === t.id ? null : t.id)} schoolId={schoolId} notify={notify} onSaved={async () => { await load(); await reload() }} />)}</div>}
  </section>
}

function TemplateRow({ t, open, toggle, schoolId, notify, onSaved }: { t: Template; open: boolean; toggle: () => void; schoolId: string; notify: Notify; onSaved: () => Promise<void> }) {
  const [slots, setSlots] = useState<VariableSlot[]>(t.variables)
  const [category, setCategory] = useState<Category>(t.category)
  const [contentType, setContentType] = useState<ContentType>(t.dlt_content_type)
  const [language, setLanguage] = useState(t.language)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setSlots(t.variables); setCategory(t.category); setContentType(t.dlt_content_type); setLanguage(t.language) }, [t])
  const needed = varCount(t.body)
  const unmapped = slots.filter(s => !s.source).length
  const sample = useMemo(() => sampleContext(), [])
  const preview = renderPreview(t.body, slots.map(s => (s.source ? sample[s.source] : `[var ${s.provider_var}]`)))
  const approval = APPROVAL[t.approval_status]
  const save = async () => {
    setSaving(true)
    try { await rpc('sms_save_template_mapping', { p_school_id: schoolId, p_template_id: t.id, p_category: category, p_content_type: contentType, p_language: language, p_variables: slots }); notify('success', 'Template mapping saved.'); await onSaved() }
    catch (e) { notify('error', (e as Error).message) } finally { setSaving(false) }
  }
  const remove = async () => {
    if (!window.confirm('Remove this template from RADX? Automations using it will be switched off. It stays in your MSG91 account.')) return
    try { await rpc('sms_delete_template', { p_school_id: schoolId, p_template_id: t.id }); notify('success', 'Template removed.'); await onSaved() } catch (e) { notify('error', (e as Error).message) }
  }
  return <article className={'sms-template' + (open ? ' open' : '')}>
    <button type="button" className="sms-template-head" onClick={toggle}>
      {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      <span className="sms-template-name"><b>{t.template_name}</b><small className="ax-mono">MSG91 {t.provider_template_id} · DLT {t.dlt_template_id || '—'}</small></span>
      <span>{CATEGORY_LABEL[t.category]}</span><span>{LANGS[t.language] || t.language}</span>
      <span className={'sms-pill sms-pill-' + approval.tone}>{approval.label}</span>{t.is_simulated && <span className="sms-sim-badge">SIM</span>}
      {(unmapped > 0 || slots.length !== needed) && <span className="sms-pill sms-pill-warn"><AlertTriangle size={12} /> {unmapped || needed} unmapped</span>}
      <small className="ax-muted">Synced {fmtDateTime(t.last_synced_at)}</small>
    </button>
    {open && <div className="sms-template-body ax-stack">
      {t.sync_error && <p className="ax-error-text">Last sync: {t.sync_error}</p>}
      <div className="sms-preview"><small>Registered DLT text</small><p className="ax-mono">{t.body || '(empty)'}</p><span>Sender {t.provider_sender || '—'} · provider status {t.provider_status || '—'}</span></div>
      <div className="ax-form-grid">
        <label>Message category<select value={category} onChange={e => setCategory(e.target.value as Category)}>{(Object.keys(CATEGORY_LABEL) as string[]).filter(k => k !== 'test').map(k => <option key={k} value={k}>{CATEGORY_LABEL[k as Category]}</option>)}</select></label>
        <label>DLT content type<select value={contentType} onChange={e => setContentType(e.target.value as ContentType)}>{Object.entries(CONTENT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><small className="ax-muted">Must match how it was registered. Promotional and explicit-consent templates only go to numbers with recorded consent.</small></label>
        <label>Language<select value={language} onChange={e => setLanguage(e.target.value)}>{Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      <div><h3>Variables</h3>
        {needed === 0 ? <p className="ax-muted">This template has no variables.</p> : <div className="sms-var-grid">{slots.map((s, i) => <label key={i}>{'{#var#}'} {i + 1} <small className="ax-mono">MSG91 ##{s.provider_var}##</small>
          <select value={s.source || ''} aria-invalid={!s.source} onChange={e => setSlots(slots.map((x, j) => (j === i ? { ...x, source: e.target.value || null } : x)))}>
            <option value="">— choose Acadamix data —</option>{SOURCES.map(src => <option key={src.key} value={src.key}>{src.label}</option>)}</select></label>)}</div>}
        {slots.length !== needed && <p className="ax-error-text">MSG91 returned {slots.length} variables but the DLT text has {needed}. Fix the template in MSG91 and synchronize again.</p>}
        {unmapped > 0 && <p className="ax-warning-text"><AlertTriangle size={13} /> {unmapped} variable(s) not mapped. Messages using this template are blocked until every variable is mapped.</p>}
      </div>
      <div className="sms-preview"><small>Personalized preview (sample data, values are cut to the 30-character DLT limit)</small><p>{preview}</p></div>
      <div className="ax-form-footer"><button className="ax-danger-button" onClick={remove}><Trash2 size={14} /> Remove</button><button className="primary-action" disabled={saving || slots.length !== needed} onClick={save}>{saving ? 'Saving…' : 'Save mapping'}</button></div>
    </div>}
  </article>
}
