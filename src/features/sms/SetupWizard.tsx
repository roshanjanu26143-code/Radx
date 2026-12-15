import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Circle, Copy, ExternalLink, Info, KeyRound, Lock, Send, ShieldCheck, Zap } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { CONTENT_TYPE_LABEL, SOURCE_LABEL, connector, fmtDateTime, renderPreview, rpc, sampleContext, type ContentType, type DltEntity, type Header, type Overview, type Template } from './api'
import TemplatesPanel from './TemplatesPanel'
import type { Notify } from './SmsConnector'

const STEPS = ['Select provider', 'Connect account', 'DLT configuration', 'Templates', 'Test SMS', 'Activate']

export default function SetupWizard({ schoolId, overview, step, setStep, reload, notify, onActivate, activating }: {
  schoolId: string; overview: Overview | null; step: number; setStep: (n: number) => void; reload: () => Promise<void>; notify: Notify; onActivate: () => void; activating: boolean
}) {
  const [providers, setProviders] = useState<string[]>(['msg91'])
  const [provider, setProvider] = useState(overview?.provider || 'msg91')
  useEffect(() => { connector<{ providers: string[] }>(schoolId, 'capabilities').then(r => setProviders(r.providers || ['msg91'])).catch(() => undefined) }, [schoolId])

  const done = [
    !!overview?.provider,
    !!overview?.credentials_verified_at && !['connection_error', 'connection_expired', 'disconnected'].includes(overview?.status || ''),
    !!overview?.principal_entity_id && !!overview?.sender_header,
    (overview?.templates_approved || 0) > 0,
    ['submitted', 'sent', 'delivered'].includes(overview?.last_test_status || ''),
    overview?.status === 'connected',
  ]

  return <div className="sms-wizard">
    <ol className="sms-stepper">{STEPS.map((label, i) => <li key={label} className={(step === i + 1 ? 'current ' : '') + (done[i] ? 'done' : '')}>
      <button type="button" onClick={() => setStep(i + 1)}>{done[i] ? <CheckCircle2 size={16} /> : <Circle size={16} />}<span>Step {i + 1}</span><b>{label}</b></button>
    </li>)}</ol>
    <div className="sms-wizard-body">
      {step === 1 && <StepProvider providers={providers} provider={provider} setProvider={setProvider} next={() => setStep(2)} />}
      {step === 2 && <StepCredentials schoolId={schoolId} provider={provider} overview={overview} reload={reload} notify={notify} next={() => setStep(3)} />}
      {step === 3 && <StepDlt schoolId={schoolId} reload={reload} notify={notify} next={() => setStep(4)} />}
      {step === 4 && <div className="ax-stack"><TemplatesPanel schoolId={schoolId} connected={!!overview?.provider} reload={reload} notify={notify} compact />
        <div className="ax-form-footer"><button className="primary-action" onClick={() => setStep(5)}>Continue to Test SMS</button></div></div>}
      {step === 5 && <StepTest schoolId={schoolId} reload={reload} notify={notify} next={() => setStep(6)} />}
      {step === 6 && <StepActivate overview={overview} done={done} onActivate={onActivate} activating={activating} goto={setStep} />}
    </div>
  </div>
}

function StepProvider({ providers, provider, setProvider, next }: { providers: string[]; provider: string; setProvider: (p: string) => void; next: () => void }) {
  return <section className="ax-card">
    <h3>Choose your school's SMS gateway</h3>
    <p className="ax-muted">Use the provider account registered to your school. RADX supports more providers through the same setup later.</p>
    <div className="sms-provider-grid">
      <button type="button" className={'sms-provider' + (provider === 'msg91' ? ' selected' : '')} onClick={() => setProvider('msg91')}>
        <b>MSG91</b><span>Indian DLT-ready gateway. Supports DLT template IDs, sender headers, balance and delivery reports.</span>
        <small>You need: an MSG91 account in your school's name, your DLT Principal Entity linked in MSG91, and approved templates.</small>
      </button>
      {providers.includes('mock') && <button type="button" className={'sms-provider sim' + (provider === 'mock' ? ' selected' : '')} onClick={() => setProvider('mock')}>
        <b>Simulated provider</b><span>Development only. Nothing is sent; every result is labelled SIMULATED.</span><small>Key format: mock_test1234</small>
      </button>}
      <div className="sms-provider disabled"><b>More providers</b><span>Additional gateways can be added without changing your templates or automations.</span></div>
    </div>
    <div className="ax-form-footer"><button className="primary-action" onClick={next}>Continue</button></div>
  </section>
}

function StepCredentials({ schoolId, provider, overview, reload, notify, next }: { schoolId: string; provider: string; overview: Overview | null; reload: () => Promise<void>; notify: Notify; next: () => void }) {
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [webhookUrl, setWebhookUrl] = useState('')
  const connect = async () => {
    setBusy(true)
    try {
      const r = await connector<{ webhook_url: string; balance: number | null }>(schoolId, 'connect', { provider, secret })
      setSecret(''); setWebhookUrl(r.webhook_url)
      notify('success', 'Provider account verified and saved securely.' + (r.balance !== null ? ` Balance: ${r.balance}.` : ''))
      await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setBusy(false) }
  }
  const rotate = async () => {
    try { const r = await connector<{ webhook_url: string }>(schoolId, 'rotate_webhook'); setWebhookUrl(r.webhook_url); notify('info', 'New delivery-report URL created. Update it in MSG91; the old URL stops working now.') }
    catch (e) { notify('error', (e as Error).message) }
  }
  return <section className="ax-card ax-stack">
    <div><h3><KeyRound size={15} /> Connect your {provider === 'mock' ? 'simulated' : 'MSG91'} account</h3>
      <p className="ax-muted">In MSG91, open <b>Authkey</b> and create a key for RADX (you can restrict it to SMS). Paste it below. It is checked with MSG91, stored encrypted on the server and never shown again.</p></div>
    {overview?.credential_hint && <div className="sms-inline-ok"><Lock size={14} /> A key ending {overview.credential_hint} is saved (verified {fmtDateTime(overview.credentials_verified_at)}). Enter a new key only to reconnect.</div>}
    <label>{provider === 'mock' ? 'Simulated key' : 'MSG91 Auth Key'}
      <input type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={e => setSecret(e.target.value.trim())} placeholder={provider === 'mock' ? 'mock_test1234' : 'Paste the Auth Key'} />
    </label>
    <div className="ax-row-actions">
      <button className="primary-action" disabled={!secret || busy} onClick={connect}>{busy ? 'Verifying with provider…' : overview?.credential_hint ? 'Reconnect' : 'Verify & connect'}</button>
      {overview?.credential_hint && <button className="secondary-action" onClick={rotate}>Create new delivery-report URL</button>}
      {overview?.credential_hint && <button className="secondary-action" onClick={next}>Continue</button>}
    </div>
    {webhookUrl && <div className="sms-webhook">
      <b>Delivery report URL (shown once)</b>
      <p className="ax-muted">In MSG91 → SMS → Webhook (New) → Create Webhook: event <b>On Report Received</b>, format <b>JSON</b>, include <b>requestId, telNum, status, failureReason, credit, deliveryTime</b>, and paste this URL. Treat it like a password.</p>
      <div className="sms-copy"><code>{webhookUrl}</code><button className="secondary-action ax-compact" onClick={() => { void navigator.clipboard.writeText(webhookUrl); notify('success', 'Copied.') }}><Copy size={14} /> Copy</button></div>
    </div>}
    {!webhookUrl && overview?.webhook_token_hint && <p className="ax-muted ax-small">A delivery-report URL ending …{overview.webhook_token_hint} is active. Create a new one if you lost it.</p>}
  </section>
}

function StepDlt({ schoolId, reload, notify, next }: { schoolId: string; reload: () => Promise<void>; notify: Notify; next: () => void }) {
  const [entity, setEntity] = useState<DltEntity>({ principal_entity_name: '', principal_entity_id: '', telemarketer_name: '', telemarketer_id: '', consent_template_id: '', consent_notes: '' })
  const [headers, setHeaders] = useState<Header[]>([])
  const [header, setHeader] = useState({ header: '', header_type: 'service_implicit' as ContentType, dlt_header_id: '' })
  const [saving, setSaving] = useState(false)
  const load = async () => {
    const [{ data: e }, { data: h }] = await Promise.all([
      supabase.from('sms_dlt_entities').select('*').eq('school_id', schoolId).maybeSingle(),
      supabase.from('sms_sender_headers').select('*').eq('school_id', schoolId).order('created_at'),
    ])
    if (e) setEntity({ ...(e as DltEntity) })
    setHeaders((h || []) as Header[])
  }
  useEffect(() => { void load() }, [schoolId])
  const entityErrors = useMemo(() => {
    const list: string[] = []
    if (entity.principal_entity_name.trim().length < 2) list.push('Enter the Principal Entity name exactly as registered on DLT.')
    if (!/^[0-9]{10,25}$/.test(entity.principal_entity_id.trim())) list.push('Principal Entity ID is the numeric ID from your DLT portal (usually 19 digits).')
    if (entity.consent_template_id && !/^[0-9]{10,25}$/.test(entity.consent_template_id)) list.push('Consent template ID must be numeric.')
    return list
  }, [entity])
  const headerError = header.header && !/^[A-Za-z0-9]{6}$/.test(header.header) ? 'Header must be exactly 6 characters.' : header.header && header.header_type !== 'promotional' && !/^[A-Za-z]{6}$/.test(header.header) ? 'Transactional and service headers are 6 letters.' : ''
  const save = async () => {
    setSaving(true)
    try {
      await rpc('sms_save_dlt_entity', { p_school_id: schoolId, p_entity: entity })
      if (header.header) await rpc('sms_save_sender_header', { p_school_id: schoolId, p_header: header.header, p_header_type: header.header_type, p_dlt_header_id: header.dlt_header_id || null, p_make_default: true })
      setHeader({ header: '', header_type: 'service_implicit', dlt_header_id: '' })
      notify('success', 'DLT details saved. The header becomes active when a DLT-approved template using it is synced.')
      await load(); await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setSaving(false) }
  }
  return <section className="ax-card ax-stack">
    <div className="sms-explain-box"><Info size={16} /><div>
      <b>What must be registered on your telecom operator's DLT portal first</b>
      <ul><li>Your school (or trust) as a <b>Principal Entity</b>: you get a Principal Entity ID.</li>
        <li>A 6-character <b>sender header</b> (e.g. ALPHAS) of the right type: transactional or service for school updates.</li>
        <li>Every <b>content template</b>, with variables written as {'{#var#}'}, linked to that header. Then add the same templates in MSG91.</li>
        <li>For promotional or explicit-consent messages, a <b>consent template</b> and recorded parent consent.</li></ul>
      <p>RADX cannot register or approve these for you. It checks the approval status from MSG91 and only sends approved templates.</p></div></div>
    <div className="ax-form-grid">
      <label>Principal Entity name<input value={entity.principal_entity_name} onChange={e => setEntity({ ...entity, principal_entity_name: e.target.value })} /></label>
      <label>Principal Entity ID<input inputMode="numeric" className="ax-mono" value={entity.principal_entity_id} onChange={e => setEntity({ ...entity, principal_entity_id: e.target.value.replace(/\D/g, '') })} /></label>
      <label>Registered Telemarketer name <small className="ax-muted">(if applicable)</small><input value={entity.telemarketer_name || ''} onChange={e => setEntity({ ...entity, telemarketer_name: e.target.value })} placeholder="e.g. MSG91 (Walkover Web Solutions)" /></label>
      <label>Telemarketer ID <small className="ax-muted">(if applicable)</small><input className="ax-mono" value={entity.telemarketer_id || ''} onChange={e => setEntity({ ...entity, telemarketer_id: e.target.value.trim() })} /></label>
      <label>Consent template ID <small className="ax-muted">(for explicit consent)</small><input inputMode="numeric" className="ax-mono" value={entity.consent_template_id || ''} onChange={e => setEntity({ ...entity, consent_template_id: e.target.value.replace(/\D/g, '') })} /></label>
      <label>Consent notes<input value={entity.consent_notes || ''} onChange={e => setEntity({ ...entity, consent_notes: e.target.value })} placeholder="How parent consent is collected" /></label>
    </div>
    <div>
      <h3>Sender headers</h3>
      {headers.length > 0 && <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Header</th><th>Type</th><th>DLT header ID</th><th>Status</th></tr></thead><tbody>
        {headers.map(h => <tr key={h.id}><td className="ax-mono">{h.header}</td><td>{CONTENT_TYPE_LABEL[h.header_type]}</td><td className="ax-mono">{h.dlt_header_id || '—'}</td><td><span className={'sms-pill sms-pill-' + (h.status === 'active' ? 'ok' : 'warn')}>{h.status === 'active' ? 'Active (DLT verified)' : 'Pending verification'}</span>{h.is_simulated && <span className="sms-sim-badge">SIM</span>}</td></tr>)}
      </tbody></table></div>}
      <div className="ax-form-grid sms-header-form">
        <label>Registered sender header<input maxLength={6} className="ax-mono" value={header.header} aria-invalid={!!headerError} onChange={e => setHeader({ ...header, header: e.target.value.toUpperCase() })} placeholder="ALPHAS" /></label>
        <label>Header type<select value={header.header_type} onChange={e => setHeader({ ...header, header_type: e.target.value as ContentType })}>{Object.entries(CONTENT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>DLT header ID <small className="ax-muted">(optional)</small><input inputMode="numeric" className="ax-mono" value={header.dlt_header_id} onChange={e => setHeader({ ...header, dlt_header_id: e.target.value.replace(/\D/g, '') })} /></label>
      </div>
      {headerError && <p className="ax-error-text">{headerError}</p>}
    </div>
    {entityErrors.length > 0 && <ul className="ax-error-text sms-errors">{entityErrors.map(e => <li key={e}>{e}</li>)}</ul>}
    <div className="ax-form-footer">
      <button className="secondary-action" onClick={next}>Skip to templates</button>
      <button className="primary-action" disabled={saving || entityErrors.length > 0 || !!headerError || (headers.length === 0 && !header.header)} onClick={save}>{saving ? 'Saving…' : 'Save DLT details'}</button>
    </div>
  </section>
}

function StepTest({ schoolId, reload, notify, next }: { schoolId: string; reload: () => Promise<void>; notify: Notify; next: () => void }) {
  const [templates, setTemplates] = useState<Template[]>([])
  const [templateId, setTemplateId] = useState('')
  const [values, setValues] = useState<Record<string, string>>(sampleContext())
  const [phone, setPhone] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; simulated: boolean; text: string; provider_message_id: string | null; error: string | null; provider_response: unknown; message_id: string } | null>(null)
  const [delivery, setDelivery] = useState<string>('')
  useEffect(() => {
    supabase.from('sms_templates').select('*').eq('school_id', schoolId).eq('approval_status', 'approved').order('template_name')
      .then(({ data }) => { const list = (data || []) as Template[]; setTemplates(list); if (list[0]) setTemplateId(id => id || list[0].id) })
  }, [schoolId])
  const t = templates.find(x => x.id === templateId)
  const mapped = !!t && t.variables.length > 0 && t.variables.every(v => v.source) || (!!t && t.variables.length === 0)
  const preview = t ? renderPreview(t.body, t.variables.map(v => (v.source ? values[v.source] : '') || '')) : ''
  const phoneOk = /^(\+?91)?[6-9][0-9]{9}$/.test(phone.replace(/[\s-]/g, ''))

  useEffect(() => {
    if (!result?.ok || !result.message_id) return
    let n = 0
    const timer = window.setInterval(async () => {
      n++
      const { data } = await supabase.from('sms_message_logs').select('status,failure_reason').eq('id', result.message_id).maybeSingle()
      if (data) setDelivery(data.status + (data.failure_reason ? ` · ${data.failure_reason}` : ''))
      if (!data || ['delivered', 'failed'].includes(data.status) || n > 20) window.clearInterval(timer)
    }, 6000)
    return () => window.clearInterval(timer)
  }, [result])

  const send = async () => {
    setSending(true); setConfirming(false); setResult(null); setDelivery('')
    try {
      const ctx = Object.fromEntries((t?.variables || []).filter(v => v.source).map(v => [v.source as string, values[v.source as string] || '']))
      const r = await connector<NonNullable<typeof result>>(schoolId, 'test_send', { template_id: templateId, phone: phone.replace(/[\s-]/g, ''), values: ctx })
      setResult(r)
      notify(r.ok ? 'success' : 'error', r.ok ? (r.simulated ? 'Simulated test accepted (nothing was sent).' : 'MSG91 accepted the test SMS.') : 'Provider rejected the test SMS: ' + r.error)
      await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setSending(false) }
  }

  if (!templates.length) return <section className="ax-card"><div className="ax-empty-state"><Info size={18} /><div><b>No DLT-approved template yet</b><p>Sync a template from MSG91 in step 4. Only approved templates can be tested or used.</p></div></div></section>
  return <section className="ax-card ax-stack">
    <h3><Send size={15} /> Send a test SMS</h3>
    <div className="ax-form-grid">
      <label>Approved template<select value={templateId} onChange={e => setTemplateId(e.target.value)}>{templates.map(x => <option key={x.id} value={x.id}>{x.template_name} ({x.provider_template_id})</option>)}</select></label>
      <label>Authorized test recipient<input inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="98765 43210" aria-invalid={!!phone && !phoneOk} /><small className="ax-muted">Use your own number or a staff member who agreed to receive tests.</small></label>
      {t?.variables.map((v, i) => <label key={i}>{'{#var#}'} {i + 1}: {v.source ? SOURCE_LABEL[v.source] : <span className="ax-danger-text">not mapped</span>}
        <input maxLength={30} disabled={!v.source} value={v.source ? values[v.source] || '' : ''} onChange={e => v.source && setValues({ ...values, [v.source]: e.target.value })} /></label>)}
    </div>
    {!mapped && <p className="ax-warning-text">Map every variable of this template in the Templates tab first.</p>}
    <div className="sms-preview"><small>Message preview (exact DLT text, {preview.length} characters)</small><p>{preview}</p><span>Sender: {t?.provider_sender || '—'} · DLT template {t?.dlt_template_id || '—'}</span></div>
    {!confirming ? <div className="ax-row-actions"><button className="primary-action" disabled={!mapped || !phoneOk || sending} onClick={() => setConfirming(true)}>{sending ? 'Sending…' : 'Review & send test'}</button></div>
      : <div className="sms-confirm"><Info size={18} /><div><b>Send this SMS to {phone}?</b><p>This sends a real SMS through your provider and may be charged.</p><div className="ax-row-actions"><button className="primary-action" onClick={send}>Send now</button><button className="secondary-action" onClick={() => setConfirming(false)}>Cancel</button></div></div></div>}
    {result && <div className={'sms-result ' + (result.ok ? 'ok' : 'bad')}>
      <b>{result.ok ? (result.simulated ? 'SIMULATED · accepted (nothing sent)' : 'Accepted by MSG91') : 'Rejected by provider'}</b>
      {result.provider_message_id && <span>Provider request ID: <code>{result.provider_message_id}</code></span>}
      {result.error && <span>{result.error}</span>}
      {result.ok && <span>Delivery status: <b>{delivery || 'waiting for operator report…'}</b></span>}
      <details><summary>Provider response</summary><pre>{JSON.stringify(result.provider_response, null, 2)}</pre></details>
      {result.ok && <div className="ax-row-actions"><button className="primary-action" onClick={next}>Continue to Activate</button></div>}
    </div>}
  </section>
}

function StepActivate({ overview, done, onActivate, activating, goto }: { overview: Overview | null; done: boolean[]; onActivate: () => void; activating: boolean; goto: (n: number) => void }) {
  const checks = [
    { ok: done[1], label: 'Provider credentials verified', step: 2 },
    { ok: overview?.sender_header_status === 'active', label: `Sender header validated${overview?.sender_header ? ' (' + overview.sender_header + ')' : ''}`, step: 3 },
    { ok: !!overview?.principal_entity_id, label: 'DLT Principal Entity configured', step: 3 },
    { ok: (overview?.templates_approved || 0) > 0, label: 'At least one DLT-approved template', step: 4 },
    { ok: done[4], label: 'Test SMS accepted by the provider', step: 5 },
  ]
  const allOk = checks.every(c => c.ok)
  return <section className="ax-card ax-stack">
    <h3><ShieldCheck size={15} /> Activate SMS automation</h3>
    <ul className="sms-checklist">{checks.map(c => <li key={c.label} className={c.ok ? 'ok' : ''}>{c.ok ? <CheckCircle2 size={16} /> : <Circle size={16} />}<span>{c.label}</span>{!c.ok && <button className="ax-link-button" onClick={() => goto(c.step)}>Fix <ExternalLink size={12} /></button>}</li>)}</ul>
    {overview?.status === 'connected' ? <div className="sms-inline-ok"><CheckCircle2 size={14} /> SMS is active since {fmtDateTime(overview.activated_at)}. Turn on automations in the Automations tab.</div>
      : <div className="ax-row-actions"><button className="primary-action" disabled={!allOk || activating} onClick={onActivate}><Zap size={15} /> {activating ? 'Activating…' : 'Activate SMS'}</button>{!allOk && <span className="ax-muted ax-small">Complete every item above first.</span>}</div>}
    <p className="ax-muted ax-small">Activation does not send anything by itself. Each automation stays off until you switch it on.</p>
  </section>
}
