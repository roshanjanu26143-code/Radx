import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BarChart3, CheckCircle2, FileText, History, Info, MessageSquare, PlugZap, RefreshCw, Send, Settings2, ShieldCheck, ShieldOff, Users, XCircle, Zap } from 'lucide-react'
import { STATUS_META, connector, fmtDateTime, fmtMoney, fmtNumber, rpc, type Overview } from './api'
import SetupWizard from './SetupWizard'
import TemplatesPanel from './TemplatesPanel'
import AutomationsPanel from './AutomationsPanel'
import HistoryPanel from './HistoryPanel'
import UsagePanel from './UsagePanel'
import ConsentPanel from './ConsentPanel'
import '../admin-settings/AdminSettings.css'
import './Sms.css'

export type SmsNotice = { tone: 'success' | 'warning' | 'error' | 'info'; text: string }
export type Notify = (tone: SmsNotice['tone'], text: string) => void
type StandardOption = { name: string; sections: string[] }
const TABS = ['Overview', 'Setup', 'Templates', 'Automations', 'Messages', 'Usage', 'Consent'] as const
type Tab = typeof TABS[number]

export default function SmsConnector({ schoolId, schoolName, userRole, standards = [] }: { schoolId: string; schoolName: string; userRole: string; standards?: StandardOption[] }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<Tab>('Overview')
  const [wizardStep, setWizardStep] = useState(1)
  const [notice, setNotice] = useState<SmsNotice | null>(null)
  const [busy, setBusy] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  const notify = useCallback<Notify>((tone, text) => { setNotice({ tone, text }); if (tone === 'success') window.setTimeout(() => setNotice(n => (n?.text === text ? null : n)), 7000) }, [])
  const reload = useCallback(async () => {
    try { setOverview(await rpc<Overview>('sms_get_overview', { p_school_id: schoolId })); setLoadError('') }
    catch (e) { setLoadError((e as Error).message) }
  }, [schoolId])
  useEffect(() => { void reload() }, [reload])

  if (userRole !== 'Admin') {
    return <section className="workspace-panel ax-settings-restricted"><ShieldCheck size={28} /><h2>SMS settings are restricted</h2><p>Only the school Admin can configure, activate or disconnect SMS.</p></section>
  }

  const status = overview?.status || 'not_connected'
  const meta = STATUS_META[status]
  const openSetup = (step: number) => { setWizardStep(step); setTab('Setup') }
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); try { await fn() } catch (e) { notify('error', (e as Error).message) } finally { setBusy('') } }

  const verify = () => run('verify', async () => {
    const r = await connector<{ ok: boolean; balance?: number; error?: string; reactivate?: boolean }>(schoolId, 'verify')
    if (r.ok) notify('success', r.reactivate ? 'Credentials are valid again. Re-run the test SMS and activate.' : 'Provider connection verified.')
    else notify('error', r.error || 'Verification failed.')
    await reload()
  })
  const disconnect = () => run('disconnect', async () => {
    await connector(schoolId, 'disconnect'); setConfirmDisconnect(false)
    notify('success', 'SMS disconnected. Saved credentials were deleted and queued messages were cancelled. Other schools are not affected.')
    await reload()
  })
  const activate = () => run('activate', async () => { await rpc('sms_activate', { p_school_id: schoolId }); notify('success', 'SMS is active. Enable the automations you want next.'); await reload() })
  const pause = () => run('pause', async () => { await rpc('sms_pause', { p_school_id: schoolId }); notify('info', 'SMS sending paused. No new automated SMS will be queued.'); await reload() })

  const lowBalance = overview?.balance !== null && overview?.balance !== undefined && overview.low_balance_threshold !== null && overview.balance < (overview.low_balance_threshold ?? 0)
  const estCost = overview?.cost_per_sms !== null && overview?.cost_per_sms !== undefined && overview.month ? overview.month.credits * overview.cost_per_sms : null
  const ready = overview?.status_detail === 'Ready to activate.'

  return <div className="ax-settings sms-connector">
    <section className="sms-hero">
      <div className="sms-brand"><MessageSquare size={26} /></div>
      <div className="sms-hero-text">
        <span className="section-eyebrow">SETTINGS · COMMON SETUP · CONNECTORS</span>
        <h2>SMS</h2>
        <p>Send DLT-compliant SMS to parents from this school's own SMS provider account and sender ID. {schoolName ? `Configured for ${schoolName} only.` : ''}</p>
      </div>
      <div className="sms-hero-status">
        <span className={'sms-status sms-status-' + meta.tone}><i />{meta.label}</span>
        {overview?.is_simulated && <span className="sms-sim-badge">SIMULATED · development only</span>}
        {overview?.status_detail && <small>{overview.status_detail}</small>}
      </div>
    </section>

    {notice && <div className={'ax-notice ax-notice-' + notice.tone} role="status">
      {notice.tone === 'success' ? <CheckCircle2 size={17} /> : notice.tone === 'error' ? <XCircle size={17} /> : notice.tone === 'warning' ? <AlertTriangle size={17} /> : <Info size={17} />}
      <div><span>{notice.text}</span></div>
      <button type="button" className="ax-icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}><XCircle size={15} /></button>
    </div>}
    {status === 'connection_expired' && <div className="ax-notice ax-notice-error"><AlertTriangle size={17} /><div><b>SMS connection expired</b><span>The provider rejected the saved Auth Key. Automated SMS are held (not lost) for up to 48 hours. Reconnect with a new key from your MSG91 account.</span></div><button className="ax-link-button" onClick={() => openSetup(2)}>Reconnect</button></div>}
    {lowBalance && <div className="ax-notice ax-notice-warning"><AlertTriangle size={17} /><div><b>Low SMS balance</b><span>Provider balance is {fmtNumber(overview?.balance)}, below your alert level of {fmtNumber(overview?.low_balance_threshold)}. Recharge in your MSG91 account.</span></div></div>}
    {loadError && <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>SMS settings could not load</b><p>{loadError}</p></div></div>}

    <nav className="sms-tabs" role="tablist">{TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>)}</nav>

    {tab === 'Overview' && overview && <div className="ax-stack">
      <section className="sms-stat-grid">
        <Stat icon={PlugZap} label="Connected provider" value={overview.provider ? (overview.provider === 'msg91' ? 'MSG91' : 'Simulated') : '—'} sub={overview.credential_hint ? 'Auth Key ' + overview.credential_hint : 'Not connected'} />
        <Stat icon={Send} label="Sender ID / Header" value={overview.sender_header || '—'} sub={overview.sender_header_status ? 'DLT header ' + overview.sender_header_status : 'Not configured'} />
        <Stat icon={ShieldCheck} label="DLT Principal Entity ID" value={overview.principal_entity_id || '—'} sub={overview.principal_entity_name || 'Not configured'} mono />
        <Stat icon={FileText} label="Registered templates" value={`${overview.templates_approved} / ${overview.templates_total}`} sub="DLT-approved / synced" />
        <Stat icon={Zap} label="SMS balance" value={overview.balance === null ? '—' : fmtNumber(overview.balance)} sub={overview.balance_checked_at ? 'Checked ' + fmtDateTime(overview.balance_checked_at) : 'Provider balance (transactional route)'} />
        <Stat icon={Send} label="Total SMS sent" value={fmtNumber(overview.totals.submitted)} sub={overview.pending ? `${fmtNumber(overview.pending)} pending` : 'All time'} />
        <Stat icon={CheckCircle2} label="Delivered" value={fmtNumber(overview.totals.delivered)} sub="Confirmed by operator" />
        <Stat icon={XCircle} label="Failed" value={fmtNumber(overview.totals.failed)} sub="Provider or operator failures" />
        <Stat icon={BarChart3} label="Monthly usage" value={fmtNumber(overview.month?.submitted ?? 0)} sub={`${fmtNumber(overview.month?.credits ?? 0)} SMS credits this month`} />
        <Stat icon={BarChart3} label="Estimated SMS cost" value={estCost === null ? '—' : fmtMoney(estCost)} sub={overview.cost_per_sms === null ? 'Set your rate in Usage' : `At ${fmtMoney(overview.cost_per_sms)} per SMS (provider charge)`} />
      </section>

      <section className="ax-card">
        <div className="ax-card-head"><div><h3>Actions</h3><p className="ax-muted">Automations: {overview.automations_enabled} enabled · Last verified {fmtDateTime(overview.last_verified_at)} · Last test {overview.last_test_status ? `${overview.last_test_status} (${fmtDateTime(overview.last_test_at)})` : 'not sent'}</p></div></div>
        <div className="ax-row-actions">
          {(status === 'not_connected' || status === 'disconnected') && <button className="primary-action" onClick={() => openSetup(1)}><PlugZap size={15} /> Connect SMS</button>}
          {status !== 'not_connected' && status !== 'disconnected' && <button className="secondary-action" onClick={() => openSetup(3)}><Settings2 size={15} /> Configure</button>}
          {overview.provider && status !== 'disconnected' && <button className="secondary-action" onClick={() => openSetup(5)}><Send size={15} /> Test SMS</button>}
          {(status === 'connection_error' || status === 'connection_expired') && <button className="primary-action" onClick={() => openSetup(2)}><RefreshCw size={15} /> Reconnect</button>}
          {overview.provider && status !== 'disconnected' && <button className="secondary-action" disabled={busy === 'verify'} onClick={verify}><RefreshCw size={15} /> {busy === 'verify' ? 'Verifying…' : 'Verify & refresh balance'}</button>}
          {ready && <button className="primary-action" disabled={busy === 'activate'} onClick={activate}><Zap size={15} /> Activate SMS</button>}
          {status === 'connected' && <button className="secondary-action" disabled={busy === 'pause'} onClick={pause}><ShieldOff size={15} /> Pause sending</button>}
          <button className="secondary-action" onClick={() => setTab('Usage')}><BarChart3 size={15} /> View Usage</button>
          <button className="secondary-action" onClick={() => setTab('Messages')}><History size={15} /> View Message History</button>
          {overview.provider && status !== 'disconnected' && <button className="ax-danger-button" onClick={() => setConfirmDisconnect(true)}><ShieldOff size={15} /> Disconnect</button>}
        </div>
        {confirmDisconnect && <div className="sms-confirm">
          <AlertTriangle size={18} />
          <div><b>Disconnect SMS for this school?</b><p>The saved MSG91 Auth Key is deleted from secure storage, all SMS automations are switched off and queued messages are cancelled. Message history is kept. Other schools are not affected.</p>
            <div className="ax-row-actions"><button className="ax-danger-button" disabled={busy === 'disconnect'} onClick={disconnect}>{busy === 'disconnect' ? 'Disconnecting…' : 'Yes, disconnect'}</button><button className="secondary-action" onClick={() => setConfirmDisconnect(false)}>Cancel</button></div></div>
        </div>}
      </section>

      <section className="ax-card sms-explain">
        <h3><Users size={15} /> How SMS works for your school</h3>
        <ul>
          <li>Your school uses <b>its own</b> SMS provider account, DLT Principal Entity, sender header and approved templates. RADX is the software platform, not the sender.</li>
          <li>Messages are only sent with DLT-approved templates. Only the template's variables are filled with Acadamix data; the text itself cannot be changed here.</li>
          <li>Each automation must be switched on by the Admin. Opted-out numbers never receive automated SMS.</li>
          <li>SMS charges are billed by your provider and are separate from your Acadamix subscription.</li>
        </ul>
      </section>
    </div>}

    {tab === 'Setup' && <SetupWizard schoolId={schoolId} overview={overview} step={wizardStep} setStep={setWizardStep} reload={reload} notify={notify} onActivate={activate} activating={busy === 'activate'} />}
    {tab === 'Templates' && <TemplatesPanel schoolId={schoolId} connected={!!overview?.provider} reload={reload} notify={notify} />}
    {tab === 'Automations' && <AutomationsPanel schoolId={schoolId} active={status === 'connected'} standards={standards} notify={notify} onTest={() => openSetup(5)} />}
    {tab === 'Messages' && <HistoryPanel schoolId={schoolId} standards={standards} notify={notify} />}
    {tab === 'Usage' && <UsagePanel schoolId={schoolId} overview={overview} reload={reload} notify={notify} />}
    {tab === 'Consent' && <ConsentPanel schoolId={schoolId} notify={notify} />}
  </div>
}

function Stat({ icon: Icon, label, value, sub, mono }: { icon: typeof Send; label: string; value: string; sub?: string; mono?: boolean }) {
  return <article className="sms-stat"><span className="sms-stat-icon"><Icon size={16} /></span><div><small>{label}</small><b className={mono ? 'ax-mono' : ''} title={value}>{value}</b>{sub && <span>{sub}</span>}</div></article>
}
