import { useCallback, useEffect, useState } from 'react'
import { Loader2, MessageSquare, RefreshCw, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { friendlyError } from './api'
import DocumentsManager from './DocumentsManager'
import PlatformAdmin from './PlatformAdmin'
import './ai.css'

type Status = 'inactive' | 'active' | 'paused' | 'suspended'
type Setup = { settings: { status: Status; suspended_reason?: string | null }; platform: { service_enabled: boolean } }
type Notice = { tone: 'success' | 'warning' | 'error' | 'info'; title: string; body?: string }

// Simple mode: the AI Assistant is on by default for every school.
// The Admin only has an on/off switch (plus optional knowledge documents).
export default function AiSettings({ schoolId, pushNotice, onOpenAssistant }: {
  schoolId: string; schoolName?: string
  pushNotice: (n: Notice) => void
  onOpenAssistant: () => void
}) {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('ai_get_school_setup', { p_school_id: schoolId })
    if (error) { setLoadError(friendlyError(error).message); return }
    setLoadError(''); setSetup(data as Setup)
  }, [schoolId])
  useEffect(() => {
    void load()
    supabase.rpc('ai_platform_is_admin').then(({ data }) => setIsPlatformAdmin(data === true))
  }, [load])

  if (loadError) return <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>AI settings could not load</b><p>{loadError}</p><button type="button" className="secondary-action" onClick={() => void load()}><RefreshCw size={14} /> Retry</button></div></div>
  if (!setup) return <div className="ax-card ax-skeleton"><Loader2 className="ai-spin" size={16} /> Loading AI settings…</div>

  const status = setup.settings.status
  const suspended = status === 'suspended'
  const on = status === 'active' || status === 'inactive'

  const toggle = async () => {
    setBusy(true)
    const { data, error } = await supabase.rpc('ai_set_school_status', { p_school_id: schoolId, p_status: on ? 'paused' : 'active' })
    setBusy(false)
    if (error) { pushNotice({ tone: 'error', title: 'Could not change the AI Assistant', body: friendlyError(error).message }); return }
    setSetup(data as Setup)
    pushNotice({ tone: 'success', title: on ? 'AI Assistant turned off' : 'AI Assistant turned on' })
  }

  return <div className="ax-stack">
    <div className="ax-card ai-simple-switch">
      <div>
        <h3>AI Assistant</h3>
        <p className="ax-muted">{suspended ? (setup.settings.suspended_reason || 'Suspended by RADX. Contact RADX support.')
          : !setup.platform.service_enabled ? 'The AI service is temporarily turned off by RADX.'
          : on ? 'On. Admin and staff can ask questions about your school. Each person only sees data from the pages they can already open, and teachers only see their own classes.'
          : 'Off. Nobody in your school can use the AI Assistant.'}</p>
      </div>
      <div className="ai-simple-actions">
        {on && !suspended && <button type="button" className="secondary-action" onClick={onOpenAssistant}><MessageSquare size={14} /> Open chat</button>}
        <label className={`ai-switch${busy || suspended ? ' disabled' : ''}`}>
          <input type="checkbox" role="switch" checked={on && !suspended} disabled={busy || suspended} onChange={() => void toggle()} aria-label="Turn the AI Assistant on or off" />
          <span className="ai-switch-track"><span className="ai-switch-thumb" /></span>
          <b>{busy ? <Loader2 className="ai-spin" size={14} /> : on && !suspended ? 'On' : 'Off'}</b>
        </label>
      </div>
    </div>
    <details className="ax-card ai-simple-docs">
      <summary>School documents (optional)</summary>
      <p className="ax-muted">Upload handbooks, circulars or policies so the AI can answer questions about them.</p>
      <DocumentsManager schoolId={schoolId} onError={m => pushNotice({ tone: 'error', title: 'Document action failed', body: m })} onSuccess={m => pushNotice({ tone: 'success', title: m })} />
    </details>
    {isPlatformAdmin && <details className="ax-card ai-simple-docs"><summary>RADX platform</summary><PlatformAdmin schoolId={schoolId} pushNotice={pushNotice} /></details>}
  </div>
}
