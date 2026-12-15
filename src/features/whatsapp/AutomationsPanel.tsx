import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, Loader2, Save } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ACADAMIX_FIELDS, EVENTS, MODULE_ORDER, SAMPLE_VALUES, fmtDateTime, renderTemplate, templateBody, type Automation, type Connection, type EventDef, type Template } from './api'
import type { WaNotice } from './WhatsAppBusiness'

type Draft = { enabled: boolean; template_id: string; variable_map: Record<string, string>; recipient_rule: 'primary' | 'all_parents'; days_before: number }

export default function AutomationsPanel({ schoolId, conn, templates, automations, reload, setNotice }: {
  schoolId: string; conn: Connection | null; templates: Template[]; automations: Automation[]; reload: () => Promise<void>; setNotice: (n: WaNotice) => void
}) {
  const [module, setModule] = useState<typeof MODULE_ORDER[number]>('Attendance')
  const usable = templates.filter(t => t.status !== 'DELETED')
  return <div className="ax-stack">
    {!conn?.automation_active && <div className="ax-notice ax-notice-info"><div><b>Automations are not active yet</b><span>You can prepare them now. Nothing is sent until the connection is verified, a test message succeeds and you click Activate on the Overview tab.</span></div></div>}
    <nav className="wa-subtabs">{MODULE_ORDER.map(m => {
      const n = EVENTS.filter(e => e.module === m && automations.find(a => a.event_key === e.key)?.enabled).length
      return <button key={m} className={module === m ? 'active' : ''} onClick={() => setModule(m)}>{m}{n > 0 && <span className="wa-count">{n}</span>}</button>
    })}</nav>
    {EVENTS.filter(e => e.module === module).map(ev => <AutomationCard key={ev.key} schoolId={schoolId} ev={ev} saved={automations.find(a => a.event_key === ev.key)} templates={usable} reload={reload} setNotice={setNotice} />)}
  </div>
}

function AutomationCard({ schoolId, ev, saved, templates, reload, setNotice }: { schoolId: string; ev: EventDef; saved?: Automation; templates: Template[]; reload: () => Promise<void>; setNotice: (n: WaNotice) => void }) {
  const initial: Draft = useMemo(() => ({ enabled: !!saved?.enabled, template_id: saved?.template_id || '', variable_map: saved?.variable_map || {}, recipient_rule: saved?.recipient_rule || 'primary', days_before: saved?.settings?.days_before ?? 3 }), [saved])
  const [draft, setDraft] = useState<Draft>(initial)
  const [saving, setSaving] = useState(false)
  useEffect(() => setDraft(initial), [initial])
  const tpl = templates.find(t => t.id === draft.template_id)
  const vars = [...(tpl?.header_variables || []).map(v => 'header.' + v), ...(tpl?.variables || [])]
  const mapped = (v: string) => draft.variable_map[v] || (ACADAMIX_FIELDS.some(f => f.key === v.replace(/^header\./, '')) ? v.replace(/^header\./, '') : '')
  const missing = vars.filter(v => !mapped(v))
  const values = Object.fromEntries(vars.map(v => [v.replace(/^header\./, ''), SAMPLE_VALUES[mapped(v)] ?? `{{${v}}}`]))
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const approved = tpl?.status === 'APPROVED'

  const save = async () => {
    setSaving(true)
    const variable_map = Object.fromEntries(vars.map(v => [v, mapped(v)]).filter(([, f]) => f))
    const { error } = await supabase.rpc('whatsapp_save_automation', { p_school_id: schoolId, p_event_key: ev.key, p_enabled: draft.enabled, p_template_id: draft.template_id || null, p_variable_map: variable_map, p_recipient_rule: draft.recipient_rule, p_settings: { days_before: draft.days_before } })
    setSaving(false)
    if (error) { setNotice({ tone: 'error', text: error.message }); return }
    setNotice({ tone: 'success', text: `${ev.label}: ${draft.enabled ? 'enabled' : 'saved (off)'}.` })
    await reload()
  }

  return <section className={'ax-card wa-auto' + (ev.available ? '' : ' wa-unavailable')}>
    <div className="ax-card-head">
      <div><h3>{ev.label}</h3><p className="ax-muted">{ev.scheduled && <CalendarClock size={13} />} {ev.trigger}</p></div>
      <label className="wa-toggle" title={!ev.available ? 'No Acadamix source for this event yet' : !approved ? 'Choose an approved template first' : ''}>
        <input type="checkbox" checked={draft.enabled} disabled={!ev.available || (!draft.enabled && (!approved || missing.length > 0))} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} />
        <span>{draft.enabled ? 'On' : 'Off'}</span>
      </label>
    </div>
    {ev.available && <>
      <div className="ax-form-grid">
        <label>Message template
          <select value={draft.template_id} onChange={e => setDraft({ ...draft, template_id: e.target.value, enabled: false, variable_map: {} })}>
            <option value="">Choose a template…</option>
            {templates.map(t => <option key={t.id} value={t.id} disabled={t.status !== 'APPROVED'}>{t.name} · {t.language} · {t.category.toLowerCase()}{t.status !== 'APPROVED' ? ` (${t.status.toLowerCase()})` : ''}</option>)}
          </select>
          <small className="ax-muted">Only Meta-approved templates can be used. Utility category is cheapest for school updates.</small>
        </label>
        <label>Recipients
          <select value={draft.recipient_rule} onChange={e => setDraft({ ...draft, recipient_rule: e.target.value as Draft['recipient_rule'] })}>
            <option value="primary">Primary parent contact (from Student Admission)</option>
            <option value="all_parents">All parent / guardian numbers</option>
          </select>
          <small className="ax-muted">{ev.module === 'General' || ev.key === 'academic_notice' || ev.key === 'transport_announcement' ? 'Announcements use the audience and numbers chosen in Announcements.' : 'Opted-out numbers are always skipped.'}</small>
        </label>
        {ev.key === 'fee_due_reminder' && <label>Days before due date<input type="number" min={0} max={30} value={draft.days_before} onChange={e => setDraft({ ...draft, days_before: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })} /></label>}
      </div>
      {tpl && <div className="wa-mapping">
        <div>
          <h4>Map template variables to Acadamix data</h4>
          {vars.length === 0 ? <p className="ax-muted">This template has no variables.</p> : <table className="ax-table"><thead><tr><th>Template variable</th><th>Acadamix field</th></tr></thead><tbody>
            {vars.map(v => <tr key={v}><td className="ax-mono">{`{{${v.replace(/^header\./, '')}}}`}{v.startsWith('header.') && <small> header</small>}</td><td>
              <select value={mapped(v)} aria-invalid={!mapped(v)} onChange={e => setDraft({ ...draft, variable_map: { ...draft.variable_map, [v]: e.target.value } })}>
                <option value="">Choose…</option>
                {ACADAMIX_FIELDS.map(f => <option key={f.key} value={f.key}>{f.label}{ev.fields.includes(f.key) ? '' : ' (may be empty for this event)'}</option>)}
              </select></td></tr>)}
          </tbody></table>}
          {missing.length > 0 && <p className="wa-error"><AlertTriangle size={14} /> Map every variable before switching this on.</p>}
        </div>
        <div className="wa-preview"><span className="wa-preview-label">Preview</span><div className="wa-bubble">{renderTemplate(templateBody(tpl), values)}</div></div>
      </div>}
    </>}
    <div className="ax-form-footer wa-auto-foot">
      <span className="ax-muted ax-small">{saved?.last_triggered_at ? <>Last run {fmtDateTime(saved.last_triggered_at)} · {saved.last_status || '—'}{saved.last_error && <span className="ax-danger-text"> · {saved.last_error}</span>}</> : 'Not triggered yet'}</span>
      {ev.available && <button className="primary-action" disabled={!dirty || saving || (draft.enabled && (!approved || missing.length > 0))} onClick={save}>{saving ? <Loader2 className="wa-spin" size={15} /> : <Save size={15} />} Save</button>}
    </div>
  </section>
}
