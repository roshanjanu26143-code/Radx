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

  if (!available || hidden) return null
  return <>
    {mounted && <div className={`ai-panel-wrap${open ? '' : ' ai-panel-hidden'}`} role="dialog" aria-label="Acadamix AI assistant">
      <AiChat schoolId={schoolId} schoolName={schoolName} mode="panel" onMinimize={() => setOpen(false)} onClose={() => { setOpen(false); setMounted(false) }}
        onOpenSettings={onOpenSettings ? () => { setOpen(false); onOpenSettings() } : undefined} />
    </div>}
    {!open && <button type="button" className="ai-launcher" onClick={() => { setMounted(true); setOpen(true) }} aria-label="Open Acadamix AI" title="Acadamix AI"><Sparkles size={20} /><span>Ask AI</span></button>}
  </>
}
