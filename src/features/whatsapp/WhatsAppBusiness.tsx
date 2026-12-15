import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleDot, Link2, Loader2, LockKeyhole, PauseCircle, PlayCircle, PlugZap, RefreshCw, Send, ShieldCheck, Unplug, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { STATUS_META, fmtDateTime, fmtMoney, waAction, type Automation, type BusinessAccount, type Connection, type PhoneNumber, type Template, type Usage } from './api'
import { launchEmbeddedSignup, loadFacebookSdk } from './embeddedSignup'
import AutomationsPanel from './AutomationsPanel'
import TemplatesPanel from './TemplatesPanel'
import MessagesPanel from './MessagesPanel'
import ConsentPanel from './ConsentPanel'
import '../admin-settings/AdminSettings.css'
import './WhatsAppBusiness.css'
import { WhatsAppLogo } from './WhatsAppLogo'

type Tab = 'Overview' | 'Automations' | 'Templates' | 'Messages' | 'Consent & settings'
const TABS: Tab[] = ['Overview', 'Automations', 'Templates', 'Messages', 'Consent & settings']

export type WaNotice = { tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null

export default function WhatsAppBusiness({ schoolId, schoolName, isAdmin }: { schoolId: string; schoolName: string; isAdmin: boolean }) {
  const [tab, setTab] = useState<Tab>('Overview')
  const [conn, setConn] = useState<Connection | null>(null)
  const [waba, setWaba] = useState<BusinessAccount | null>(null)
  const [phone, setPhone] = useState<PhoneNumber | null>(null)
  const [templates, setTemplates] = useState<Template[]>([])
  const [automations, setAutomations] = useState<Automation[]>([])
  const [usage, setUsage] = useState<Usage[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<WaNotice>(null)

  const reload = useCallback(async () => {
    const month = new Date(); month.setDate(1)
    const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`
    const [c, t, a, u] = await Promise.all([
      supabase.from('whatsapp_connections').select('*').eq('school_id', schoolId).maybeSingle(),
      supabase.from('whatsapp_templates').select('*').eq('school_id', schoolId).order('name'),
      supabase.from('whatsapp_automations').select('*').eq('school_id', schoolId),
      supabase.from('whatsapp_usage').select('*').eq('school_id', schoolId).eq('usage_month', monthKey),
    ])
    const err = c.error || t.error || a.error || u.error
    if (err) { setLoadError(err.message.includes('does not exist') ? 'WhatsApp Business tables are not installed on the server yet.' : err.message); setLoading(false); return }
    setLoadError('')
    setConn(c.data as Connection | null)
    setTemplates((t.data || []) as Template[])
    setAutomations((a.data || []) as Automation[])
    setUsage((u.data || []) as Usage[])
    const cd = c.data as Connection | null
    if (cd?.business_account_id) {
      const { data } = await supabase.from('whatsapp_business_accounts').select('*').eq('id', cd.business_account_id).maybeSingle(); setWaba(data as BusinessAccount | null)
    } else setWaba(null)
    if (cd?.phone_number_id) {
      const { data } = await supabase.from('whatsapp_phone_numbers').select('*').eq('id', cd.phone_number_id).maybeSingle(); setPhone(data as PhoneNumber | null)
    } else setPhone(null)
    setLoading(false)
  }, [schoolId])

  useEffect(() => { if (isAdmin) void reload() }, [isAdmin, reload])

  if (!isAdmin) return <section className="workspace-panel ax-settings-restricted"><LockKeyhole size={28} /><h2>WhatsApp Business is restricted</h2><p>Only the school Admin can view or change the WhatsApp Business connection, templates and messages.</p></section>

  const status = conn?.status || 'not_connected'
  const meta = STATUS_META[status]

  return <div className="ax-settings wa-page">
    <header className="wa-hero">
      <WhatsAppLogo size={48} />
      <div className="wa-hero-text">
        <span className="section-eyebrow">SETTINGS · COMMON SETUP · CONNECTORS</span>
        <h2>WhatsApp Business</h2>
        <p>{schoolName}'s own WhatsApp Business number, connected through Meta's official WhatsApp Cloud API.</p>
      </div>
      <span className={'wa-status wa-tone-' + meta.tone}><CircleDot size={13} /> {meta.label}</span>
    </header>

    {notice && <div className={'ax-notice ax-notice-' + notice.tone} role="status"><div><b>{notice.text}</b></div><button type="button" className="ax-icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}><XCircle size={15} /></button></div>}

    <nav className="wa-tabs" role="tablist">{TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>)}</nav>

    {loading ? <div className="ax-card ax-skeleton"><Loader2 className="wa-spin" size={16} /> Loading WhatsApp Business…</div>
      : loadError ? <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>WhatsApp Business could not load</b><p>{loadError}</p></div></div>
      : tab === 'Overview' ? <Overview schoolId={schoolId} conn={conn} waba={waba} phone={phone} templates={templates} automations={automations} usage={usage} reload={reload} setNotice={setNotice} goTo={setTab} />
      : tab === 'Automations' ? <AutomationsPanel schoolId={schoolId} conn={conn} templates={templates} automations={automations} reload={reload} setNotice={setNotice} />
      : tab === 'Templates' ? <TemplatesPanel schoolId={schoolId} conn={conn} templates={templates} reload={reload} setNotice={setNotice} />
      : tab === 'Messages' ? <MessagesPanel schoolId={schoolId} conn={conn} usage={usage} setNotice={setNotice} />
      : <ConsentPanel schoolId={schoolId} conn={conn} reload={reload} setNotice={setNotice} />}
  </div>
}

const WIZARD = [
  'Start connection', 'Sign in with Meta', 'Choose the school\'s Business Portfolio', 'Select or create its WhatsApp Business Account',
  'Register and verify the phone number', 'Approve the requested permissions', 'Acadamix server validates and completes onboarding',
  'Subscribe to WhatsApp webhooks', 'Synchronize approved templates', 'Send a test message', 'Activate automations',
]

function Overview({ schoolId, conn, waba, phone, templates, automations, usage, reload, setNotice, goTo }: {
  schoolId: string; conn: Connection | null; waba: BusinessAccount | null; phone: PhoneNumber | null; templates: Template[]; automations: Automation[]; usage: Usage[]
  reload: () => Promise<void>; setNotice: (n: WaNotice) => void; goTo: (t: Tab) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [wizardStep, setWizardStep] = useState<number | null>(null)
  const [testTo, setTestTo] = useState('')
  const [testTemplate, setTestTemplate] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const status = conn?.status || 'not_connected'
  const approved = templates.filter(t => t.status === 'APPROVED')
  const enabledCount = automations.filter(a => a.enabled).length
  const totals = useMemo(() => usage.reduce((acc, u) => ({ sent: acc.sent + u.sent_count, delivered: acc.delivered + u.delivered_count, failed: acc.failed + u.failed_count, cost: acc.cost + Number(u.estimated_cost || 0) }), { sent: 0, delivered: 0, failed: 0, cost: 0 }), [usage])
  const testOk = ['sent', 'delivered', 'read'].includes(conn?.test_message_status || '')
  const isLinked = !!conn?.phone_number_id && ['connected', 'verification_required', 'expired', 'error'].includes(status)

  useEffect(() => { if (!testTemplate && approved.length) setTestTemplate((approved.find(t => t.name === 'hello_world') || approved[0]).id) }, [approved, testTemplate])

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    try { await fn() } catch (e) { setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(null); await reload() }
  }

  const connect = () => run('connect', async () => {
    setWizardStep(0)
    const cfg = await waAction<{ ready: boolean; app_id: string | null; config_id: string | null; graph_version: string }>(schoolId, 'config')
    if (!cfg.ready || !cfg.app_id || !cfg.config_id) throw new Error('WhatsApp Business onboarding is not enabled yet. RADX must finish its Meta Tech Provider app setup (App ID, Embedded Signup configuration and App Review). No connection was made.')
    const { nonce } = await waAction<{ nonce: string }>(schoolId, 'start')
    setWizardStep(1)
    await loadFacebookSdk(cfg.app_id, cfg.graph_version)
    const result = await launchEmbeddedSignup(cfg.config_id)
    if (result.kind === 'cancel') {
      await waAction(schoolId, 'cancel', { step: result.step, reason: result.message }).catch(() => {})
      setWizardStep(null)
      setNotice({ tone: 'warning', text: result.message + ' Nothing was changed. Click Connect to try again.' })
      return
    }
    setWizardStep(6)
    const res = await waAction<{ status: string; steps: Record<string, string> }>(schoolId, 'complete', { code: result.code, waba_id: result.waba_id, phone_number_id: result.phone_number_id, business_id: result.business_id, nonce })
    setWizardStep(9)
    setNotice(res.status === 'connected'
      ? { tone: 'success', text: `Connected and verified by Meta. Templates: ${res.steps?.templates || 'synced'}. Next: send a test message, then activate.` }
      : { tone: 'warning', text: 'Connected, but Meta has not verified the phone number yet. Finish verification in WhatsApp Manager, then click Verify.' })
  })

  return <div className="ax-stack">
    <section className="ax-card wa-connection">
      <div className="ax-card-head">
        <div><h3>Connection</h3><p className="ax-muted">{STATUS_META[status].help}</p></div>
        <div className="ax-inline-actions">
          {(status === 'not_connected' || status === 'disconnected' || status === 'connecting') && <button className="primary-action" disabled={!!busy} onClick={connect}>{busy === 'connect' ? <Loader2 className="wa-spin" size={15} /> : <PlugZap size={15} />} Connect WhatsApp Business</button>}
          {(status === 'expired' || status === 'error' || status === 'verification_required' || status === 'connected') && <button className={status === 'connected' ? 'secondary-action' : 'primary-action'} disabled={!!busy} onClick={connect}><Link2 size={15} /> Reconnect</button>}
          {isLinked && <button className="secondary-action" disabled={!!busy} onClick={() => run('verify', async () => { const r = await waAction<{ status: string; error?: string }>(schoolId, 'verify'); setNotice(r.status === 'connected' ? { tone: 'success', text: 'Meta confirmed the connection.' } : { tone: 'warning', text: r.error || STATUS_META[r.status as keyof typeof STATUS_META]?.help || 'Check the connection.' }) })}>{busy === 'verify' ? <Loader2 className="wa-spin" size={15} /> : <RefreshCw size={15} />} Verify now</button>}
          {isLinked && <button className="ax-danger-button" disabled={!!busy} onClick={() => setConfirmDisconnect(true)}><Unplug size={15} /> Disconnect</button>}
        </div>
      </div>
      {conn?.last_error_message && status !== 'connected' && <p className="wa-error"><AlertTriangle size={14} /> {conn.last_error_message}</p>}
      <dl className="wa-facts">
        <div><dt>Status</dt><dd><span className={'wa-status wa-tone-' + STATUS_META[status].tone}><CircleDot size={12} /> {STATUS_META[status].label}</span></dd></div>
        <div><dt>Connected phone number</dt><dd>{phone?.display_phone_number || '—'}{phone?.verified_name && <small>{phone.verified_name}</small>}</dd></div>
        <div><dt>WhatsApp Business Account ID</dt><dd className="ax-mono">{waba?.waba_id || '—'}{waba?.name && <small>{waba.name}</small>}</dd></div>
        <div><dt>Last connection verification</dt><dd>{fmtDateTime(conn?.last_verified_at)}</dd></div>
        <div><dt>Phone quality / verification</dt><dd>{phone ? `${phone.quality_rating || '—'} · ${phone.code_verification_status || '—'}` : '—'}</dd></div>
        <div><dt>Automation status</dt><dd>{conn?.automation_active ? <span className="wa-ok"><PlayCircle size={14} /> Active · {enabledCount} enabled</span> : <span className="ax-muted"><PauseCircle size={14} /> Off</span>}</dd></div>
        <div><dt>Messages this month</dt><dd>{totals.sent} sent · {totals.delivered} delivered · {totals.failed} failed</dd></div>
        <div><dt>Estimated Meta charges (this month)</dt><dd>{fmtMoney(totals.cost, conn?.currency || 'INR')}<small>Billed by Meta to the school, separate from Acadamix fees</small></dd></div>
      </dl>
    </section>

    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Setup steps</h3><p className="ax-muted">The Meta window handles steps 2 to 6. Administrators never type API tokens or webhook secrets.</p></div></div>
      <ol className="wa-steps">{WIZARD.map((label, i) => {
        const done = status === 'connected' ? (i < 9 || (i === 9 && testOk) || (i === 10 && !!conn?.automation_active))
          : status === 'verification_required' ? i < 4 || (i >= 5 && i < 9) : false
        const current = wizardStep !== null && busy === 'connect' ? i === wizardStep || (wizardStep === 1 && i > 1 && i < 6) : false
        return <li key={label} className={done ? 'done' : current ? 'current' : ''}>{done ? <CheckCircle2 size={15} /> : current ? <Loader2 className="wa-spin" size={15} /> : <span className="wa-step-num">{i + 1}</span>}<span>{label}</span></li>
      })}</ol>
    </section>

    <div className="ax-grid-2">
      <section className="ax-card">
        <h3>Step 10 · Send a test message</h3>
        <p className="ax-muted">Send an approved template to a WhatsApp number you control (for example the Admin's own phone).</p>
        <div className="ax-form-grid">
          <label>Recipient WhatsApp number<input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="+91 98765 43210" inputMode="tel" disabled={status !== 'connected'} /></label>
          <label>Approved template<select value={testTemplate} onChange={e => setTestTemplate(e.target.value)} disabled={status !== 'connected' || !approved.length}>
            {!approved.length && <option value="">No approved templates</option>}
            {approved.map(t => <option key={t.id} value={t.id}>{t.name} ({t.language})</option>)}
          </select></label>
        </div>
        <div className="ax-form-footer">
          {conn?.test_message_status && <span className={'wa-pill wa-msg-' + conn.test_message_status}>Last test: {conn.test_message_status} · {fmtDateTime(conn.test_message_sent_at)}</span>}
          <button className="primary-action" disabled={status !== 'connected' || !testTo.trim() || !testTemplate || !!busy}
            onClick={() => run('test', async () => {
              const tpl = approved.find(t => t.id === testTemplate)
              const variables = Object.fromEntries([...(tpl?.variables || []), ...(tpl?.header_variables || [])].map(v => [v, 'Test']))
              await waAction(schoolId, 'send_test', { to: testTo, template_id: testTemplate, variables })
              setNotice({ tone: 'success', text: 'Test message accepted by Meta. Delivery status will update here and in Messages.' })
            })}>{busy === 'test' ? <Loader2 className="wa-spin" size={15} /> : <Send size={15} />} Send test</button>
        </div>
      </section>
      <section className="ax-card">
        <h3>Step 11 · Activate automations</h3>
        <p className="ax-muted">Automations send messages only after activation, and only the ones you switch on in the Automations tab.</p>
        <ul className="wa-checklist">
          <li className={status === 'connected' ? 'ok' : ''}>{status === 'connected' ? <CheckCircle2 size={14} /> : <XCircle size={14} />} Connection verified by the server</li>
          <li className={approved.length ? 'ok' : ''}>{approved.length ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {approved.length} approved template{approved.length === 1 ? '' : 's'}</li>
          <li className={testOk ? 'ok' : ''}>{testOk ? <CheckCircle2 size={14} /> : <XCircle size={14} />} Successful test message</li>
          <li className={enabledCount ? 'ok' : ''}>{enabledCount ? <CheckCircle2 size={14} /> : <CircleDot size={14} />} {enabledCount} automation{enabledCount === 1 ? '' : 's'} switched on <button className="ax-link-button" onClick={() => goTo('Automations')}>Configure</button></li>
        </ul>
        <div className="ax-form-footer">
          {conn?.automation_active
            ? <button className="secondary-action" disabled={!!busy} onClick={() => run('pause', async () => { await waAction(schoolId, 'deactivate'); setNotice({ tone: 'info', text: 'Automations paused. Nothing new will be queued.' }) })}><PauseCircle size={15} /> Pause automations</button>
            : <button className="primary-action" disabled={status !== 'connected' || !testOk || !!busy} onClick={() => run('activate', async () => { await waAction(schoolId, 'activate'); setNotice({ tone: 'success', text: 'WhatsApp automations are active.' }) })}><PlayCircle size={15} /> Activate</button>}
        </div>
      </section>
    </div>

    <section className="ax-card wa-security">
      <ShieldCheck size={18} />
      <div><b>How this school's data is protected</b>
        <p className="ax-muted">This connection belongs only to this school. The Meta access token is encrypted on the server and never sent to the browser. Meta webhooks are signature-checked and matched to this school by its verified phone number. Only the school Admin can see or change this page. Parents who reply STOP are opted out automatically.</p></div>
    </section>

    {confirmDisconnect && <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wa-disc">
      <div className="ax-modal">
        <header><h3 id="wa-disc">Disconnect WhatsApp Business?</h3></header>
        <p className="ax-muted">Acadamix will unsubscribe from this number's webhooks, permanently delete the stored Meta credentials, stop all automations and cancel messages that are still queued. Message history is kept. Other schools are not affected. You can reconnect later.</p>
        <footer><button className="secondary-action" onClick={() => setConfirmDisconnect(false)}>Keep connected</button>
          <button className="ax-danger-button" disabled={!!busy} onClick={() => { setConfirmDisconnect(false); void run('disconnect', async () => { await waAction(schoolId, 'disconnect'); setNotice({ tone: 'info', text: 'WhatsApp Business disconnected and credentials deleted.' }) }) }}><Unplug size={15} /> Disconnect</button></footer>
      </div>
    </div>}
  </div>
}
