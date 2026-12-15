import { useEffect, useMemo, useState } from 'react'
import { Clock3, Megaphone, Send, Zap } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { CATEGORY_LABEL, EVENTS, RECIPIENT_LABEL, SOURCE_LABEL, fmtDateTime, renderPreview, rpc, sampleContext, type Automation, type Category, type EventDef, type RecipientRule, type Template } from './api'
import type { Notify } from './SmsConnector'

type StandardOption = { name: string; sections: string[] }
const KIND_LABEL = { trigger: 'Automatic', scheduled: 'Scheduled', manual: 'Send manually' }

export default function AutomationsPanel({ schoolId, active, standards, notify, onTest }: { schoolId: string; active: boolean; standards: StandardOption[]; notify: Notify; onTest: () => void }) {
  const [rows, setRows] = useState<Record<string, Automation>>({})
  const [templates, setTemplates] = useState<Template[]>([])
  const load = async () => {
    const [{ data: a }, { data: t }] = await Promise.all([
      supabase.from('sms_automations').select('*').eq('school_id', schoolId),
      supabase.from('sms_templates').select('*').eq('school_id', schoolId).eq('approval_status', 'approved').order('template_name'),
    ])
    setRows(Object.fromEntries(((a || []) as Automation[]).map(r => [r.event_key, r])))
    setTemplates((t || []) as Template[])
  }
  useEffect(() => { void load() }, [schoolId])
  const groups = (Object.keys(CATEGORY_LABEL) as (Category | 'test')[]).filter(c => c !== 'test') as Category[]

  return <div className="ax-stack">
    {!active && <div className="ax-notice ax-notice-info"><Zap size={17} /><div><b>SMS is not active</b><span>You can prepare automations now. They can be switched on after SMS is activated in Setup.</span></div></div>}
    {groups.map(cat => <section key={cat} className="ax-card">
      <h3>{CATEGORY_LABEL[cat]}</h3>
      <div className="sms-automation-list">{EVENTS.filter(e => e.category === cat).map(ev => <AutomationRow key={ev.key} ev={ev} row={rows[ev.key]} templates={templates.filter(t => t.category === cat)}
        schoolId={schoolId} active={active} standards={standards} notify={notify} onTest={onTest} onSaved={load} />)}</div>
    </section>)}
  </div>
}

function AutomationRow({ ev, row, templates, schoolId, active, standards, notify, onTest, onSaved }: {
  ev: EventDef; row?: Automation; templates: Template[]; schoolId: string; active: boolean; standards: StandardOption[]; notify: Notify; onTest: () => void; onSaved: () => Promise<void>
}) {
  const [enabled, setEnabled] = useState(row?.enabled ?? false)
  const [templateId, setTemplateId] = useState(row?.template_id ?? '')
  const [rule, setRule] = useState<RecipientRule>(row?.recipient_rule ?? 'primary_contact')
  const [schedule, setSchedule] = useState<Record<string, number>>(row?.schedule ?? {})
  const [saving, setSaving] = useState(false)
  const [manual, setManual] = useState(false)
  useEffect(() => { setEnabled(row?.enabled ?? false); setTemplateId(row?.template_id ?? ''); setRule(row?.recipient_rule ?? 'primary_contact'); setSchedule(row?.schedule ?? {}) }, [row])
  const t = templates.find(x => x.id === templateId)
  const sample = useMemo(() => sampleContext(), [])
  const unmapped = t ? t.variables.filter(v => !v.source).length : 0
  const dirty = enabled !== (row?.enabled ?? false) || templateId !== (row?.template_id ?? '') || rule !== (row?.recipient_rule ?? 'primary_contact') || JSON.stringify(schedule) !== JSON.stringify(row?.schedule ?? {})

  const save = async () => {
    setSaving(true)
    try {
      await rpc('sms_save_automation', { p_school_id: schoolId, p_event_key: ev.key, p_enabled: enabled, p_template_id: templateId || null, p_recipient_rule: rule, p_schedule: schedule })
      notify('success', `${ev.label}: ${enabled ? 'enabled' : 'saved (off)'}.`); await onSaved()
    } catch (e) { notify('error', (e as Error).message); setEnabled(row?.enabled ?? false) } finally { setSaving(false) }
  }
  const lastTone = row?.last_run_status === 'queued' ? 'ok' : row?.last_run_status === 'error' || row?.last_run_status === 'blocked' ? 'bad' : 'idle'

  return <article className={'sms-automation' + (enabled ? ' on' : '')}>
    <div className="sms-automation-head">
      <label className="ax-switch"><input type="checkbox" checked={enabled} disabled={!active && !enabled} onChange={e => setEnabled(e.target.checked)} /><b>{ev.label}</b></label>
      <span className="sms-kind">{ev.kind === 'scheduled' ? <Clock3 size={12} /> : ev.kind === 'manual' ? <Megaphone size={12} /> : <Zap size={12} />} {KIND_LABEL[ev.kind]}</span>
    </div>
    <p className="ax-muted ax-small">{ev.detail}</p>
    <div className="ax-form-grid">
      <label>Approved template<select value={templateId} onChange={e => setTemplateId(e.target.value)}><option value="">— choose —</option>{templates.map(x => <option key={x.id} value={x.id}>{x.template_name}</option>)}</select>
        {!templates.length && <small className="ax-muted">No approved {CATEGORY_LABEL[ev.category]} template. Import one in Templates.</small>}</label>
      <label>Recipients<select value={rule} onChange={e => setRule(e.target.value as RecipientRule)}>{Object.entries(RECIPIENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {ev.schedule?.includes('days_before') && <label>Days before<input type="number" min={0} max={30} value={schedule.days_before ?? (ev.key === 'academic.exam_reminder' ? 1 : 3)} onChange={e => setSchedule({ ...schedule, days_before: Number(e.target.value) })} /></label>}
      {ev.schedule?.includes('repeat_every_days') && <label>Repeat every (days)<input type="number" min={1} max={30} value={schedule.repeat_every_days ?? 7} onChange={e => setSchedule({ ...schedule, repeat_every_days: Number(e.target.value) })} /></label>}
      {ev.schedule?.includes('send_hour') && <label>Send at (IST)<select value={schedule.send_hour ?? 10} onChange={e => setSchedule({ ...schedule, send_hour: Number(e.target.value) })}>{Array.from({ length: 12 }, (_, i) => i + 9).map(h => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>}
    </div>
    {t && <div className="sms-preview"><small>Preview with sample data</small><p>{renderPreview(t.body, t.variables.map(v => (v.source ? sample[v.source] : '')))}</p>
      {unmapped > 0 && <span className="ax-warning-text">{unmapped} variable(s) not mapped. Map them in Templates.</span>}
      {t.variables.length > 0 && <span>Uses: {t.variables.map(v => (v.source ? SOURCE_LABEL[v.source] : '?')).join(', ')}</span>}</div>}
    <div className="sms-automation-foot">
      <span className={'sms-pill sms-pill-' + lastTone}>Last run: {row?.last_run_status ? `${row.last_run_status.replace('_', ' ')} · ${fmtDateTime(row.last_run_at)}` : 'never'}</span>
      {row?.last_run_detail && <small className="ax-muted">{row.last_run_detail}</small>}
      <span className="sms-spacer" />
      <button className="secondary-action ax-compact" onClick={onTest}><Send size={13} /> Test</button>
      {ev.kind === 'manual' && row?.enabled && <button className="secondary-action ax-compact" onClick={() => setManual(!manual)}><Megaphone size={13} /> Send now</button>}
      <button className="primary-action ax-compact" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
    </div>
    {manual && <ManualSend ev={ev} schoolId={schoolId} standards={standards} template={t} notify={notify} close={() => setManual(false)} onSent={onSaved} />}
  </article>
}

function ManualSend({ ev, schoolId, standards, template, notify, close, onSent }: { ev: EventDef; schoolId: string; standards: StandardOption[]; template?: Template; notify: Notify; close: () => void; onSent: () => Promise<void> }) {
  const [standard, setStandard] = useState('')
  const [section, setSection] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState(false)
  const [sending, setSending] = useState(false)
  const fields = ev.manualFields || []
  const sections = standards.find(s => s.name === standard)?.sections || []
  const missing = fields.filter(f => template?.variables.some(v => v.source === f) && !values[f]?.trim())
  const send = async () => {
    setSending(true)
    try {
      const n = await rpc<number>('sms_send_broadcast', { p_school_id: schoolId, p_event_key: ev.key, p_standard: standard || null, p_section: section || null, p_values: values })
      notify('success', `${n} SMS queued. Track them in Messages.`); setConfirm(false); close(); await onSent()
    } catch (e) { notify('error', (e as Error).message) } finally { setSending(false) }
  }
  return <div className="sms-manual">
    <div className="ax-form-grid">
      <label>Standard<select value={standard} onChange={e => { setStandard(e.target.value); setSection('') }}><option value="">All standards</option>{standards.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}</select></label>
      <label>Section<select value={section} disabled={!standard} onChange={e => setSection(e.target.value)}><option value="">All sections</option>{sections.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
      {fields.map(f => <label key={f}>{SOURCE_LABEL[f]}<input maxLength={30} value={values[f] || ''} onChange={e => setValues({ ...values, [f]: e.target.value })} /></label>)}
    </div>
    {template && <div className="sms-preview"><small>Preview</small><p>{renderPreview(template.body, template.variables.map(v => (v.source ? (values[v.source] || sampleContext()[v.source]) : '')))}</p></div>}
    {missing.length > 0 && <p className="ax-warning-text">Fill: {missing.map(m => SOURCE_LABEL[m]).join(', ')}</p>}
    {!confirm ? <div className="ax-row-actions"><button className="primary-action ax-compact" disabled={missing.length > 0} onClick={() => setConfirm(true)}>Review</button><button className="secondary-action ax-compact" onClick={close}>Cancel</button></div>
      : <div className="sms-confirm"><Megaphone size={18} /><div><b>Send “{ev.label}” to {standard ? `Standard ${standard}${section ? ' ' + section : ''}` : 'all students'}?</b><p>One SMS per selected parent contact. Opted-out numbers are skipped. Provider charges apply.</p>
        <div className="ax-row-actions"><button className="primary-action" disabled={sending} onClick={send}>{sending ? 'Queuing…' : 'Send'}</button><button className="secondary-action" onClick={() => setConfirm(false)}>Back</button></div></div></div>}
  </div>
}
