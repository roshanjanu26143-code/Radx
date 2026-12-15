import { useEffect, useState } from 'react'
import { ChevronRight, MessageSquare, Plug } from 'lucide-react'
import { CONNECTORS, type ConnectorStatus } from './registry'
import { WhatsAppLogo } from '../whatsapp/WhatsAppLogo'
import './ConnectorsHub.css'

export default function ConnectorsHub({ schoolId, onOpen }: { schoolId: string; onOpen?: (navChild: string) => void }) {
  const [statuses, setStatuses] = useState<Record<string, ConnectorStatus | null>>({})
  useEffect(() => {
    let alive = true
    void Promise.all(CONNECTORS.map(async c => [c.key, c.loadStatus ? await c.loadStatus(schoolId).catch(() => null) : null] as const))
      .then(rows => { if (alive) setStatuses(Object.fromEntries(rows)) })
    return () => { alive = false }
  }, [schoolId])

  return <section className="ax-card">
    <div className="ax-card-head"><div><h3><Plug size={15} /> Connectors</h3><p className="ax-muted">Each school connects its own accounts. Credentials stay on the server and are never shared with other schools.</p></div></div>
    <div className="cx-grid">{CONNECTORS.map(c => {
      const st = statuses[c.key]
      return <button key={c.key} type="button" className="cx-card" onClick={() => onOpen?.(c.navChild)} disabled={!onOpen}>
        <span className={'cx-brand cx-' + c.brand}>{c.brand === 'whatsapp' ? <WhatsAppLogo size={36} /> : <MessageSquare size={20} />}</span>
        <span className="cx-text"><span className="cx-title"><b>{c.title}</b>{st && <span className={'cx-status cx-tone-' + st.tone}>{st.label}</span>}</span><small>{c.description}</small></span>
        <ChevronRight size={16} className="cx-chevron" />
      </button>
    })}</div>
  </section>
}
