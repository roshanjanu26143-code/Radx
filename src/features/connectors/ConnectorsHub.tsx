import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, MapPin, MessageSquare, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import DetailView, { PageHead } from '../common/DetailView'
import { WhatsAppLogo } from '../whatsapp/WhatsAppLogo'
import { CONNECTORS, type ConnectorKey, type ConnectorStatus } from './registry'
import './ConnectorsHub.css'

const ICON: Record<ConnectorKey, ReactNode> = { whatsapp: <WhatsAppLogo size={36}/>, sms: <MessageSquare size={20}/>, gps: <MapPin size={20}/>, camera: <ShieldCheck size={20}/>, ai: <Sparkles size={20}/> }

/** Every outside service of the school in one place. `render` gives the configuration page of one connector. */
export default function ConnectorsHub({ schoolId, open, onOpen, render }: { schoolId: string; open: ConnectorKey | null; onOpen: (key: ConnectorKey | null) => void; render: (key: ConnectorKey) => ReactNode }) {
  const [statuses, setStatuses] = useState<Partial<Record<ConnectorKey, ConnectorStatus>>>({}), [checking, setChecking] = useState(false)
  const check = useCallback(async () => {
    setChecking(true)
    await Promise.all(CONNECTORS.map(async c => { const s = await c.loadStatus(schoolId).catch((): ConnectorStatus => ({ label: 'Status not available', tone: 'warning' })); setStatuses(v => ({ ...v, [c.key]: s })) }))
    setChecking(false)
  }, [schoolId])
  useEffect(() => { if (!open) void check() }, [check, open])
  const current = CONNECTORS.find(c => c.key === open)
  if (current) return <DetailView title={current.title} subtitle={current.description} back="All connectors" onBack={() => onOpen(null)}>
    <details className="pg-note"><summary><b>How to set it up</b></summary><ol>{current.steps.map(s => <li key={s}>{s}</li>)}</ol></details>
    {render(current.key)}
  </DetailView>
  return <section className="workspace-panel">
    <PageHead title="Connectors" text="Outside services this school uses. Only the Admin can open them. Passwords and keys stay on the server."><button type="button" className="secondary-action" disabled={checking} onClick={() => void check()}><RefreshCw size={15} className={checking ? 'fp-spin' : ''}/> Check status</button></PageHead>
    <div className="cx-grid">{CONNECTORS.map(c => { const s = statuses[c.key]; return <button key={c.key} type="button" className="cx-card" onClick={() => onOpen(c.key)}>
      <span className={'cx-brand' + (c.key === 'whatsapp' ? '' : ' cx-sms')}>{ICON[c.key]}</span>
      <span className="cx-text"><span className="cx-title"><b>{c.title}</b>{s ? <span className={'cx-status cx-tone-' + s.tone}>{s.label}</span> : <span className="cx-status cx-tone-muted">Checking…</span>}</span><small>{c.description}</small>{s?.error && <small className="cx-tone-danger">Last error: {s.error}</small>}</span>
      <ChevronRight size={16} className="cx-chevron"/></button> })}</div>
  </section>
}
