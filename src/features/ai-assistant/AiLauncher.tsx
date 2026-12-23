import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import AiChat from './AiChat'
import { callAi, type AiStatus } from './api'
import './ai.css'

/**
 * Floating AI button available on every Acadamix page. It only appears when the
 * signed-in user actually has AI access (checked by the AI service), and it never
 * blocks the page: if the AI service is down the button simply does not show.
 */
export default function AiLauncher({ schoolId, schoolName, hidden, onOpenSettings }: { schoolId: string; schoolName: string; hidden?: boolean; onOpenSettings?: () => void }) {
  const [available, setAvailable] = useState(false)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    let cancelled = false
    callAi<AiStatus>('status', schoolId)
      .then(s => { if (!cancelled) setAvailable(s.access.allowed || s.access.is_admin) })
      .catch(() => { if (!cancelled) setAvailable(false) })
    return () => { cancelled = true }
  }, [schoolId])

  // "Open chat" elsewhere in the app
  useEffect(() => { const show = () => { setMounted(true); setOpen(true) }; window.addEventListener('radx-open-ai', show); return () => window.removeEventListener('radx-open-ai', show) }, [])

  if (!available || hidden) return null
  const toggle = () => { if (open) setOpen(false); else { setMounted(true); setOpen(true) } }
  return <>
    {mounted && <div className={`ai-panel-wrap${open ? ' ai-panel-open' : ''}`} role="dialog" aria-label="Acadamix AI assistant" aria-hidden={!open}>
      <AiChat schoolId={schoolId} schoolName={schoolName} mode="panel" onMinimize={() => setOpen(false)} onClose={() => { setOpen(false); setMounted(false) }}
        onOpenSettings={onOpenSettings ? () => { setOpen(false); onOpenSettings() } : undefined} />
    </div>}
    <button type="button" className={`ai-edge-tab${open ? ' is-open' : ''}`} onClick={toggle} aria-expanded={open} aria-label={open ? 'Close Acadamix AI' : 'Open Acadamix AI'} title="Acadamix AI">
      <span className="ai-edge-orb"><Sparkles size={16} /></span>
      <span className="ai-edge-label">Acadamix AI</span>
    </button>
  </>
}
