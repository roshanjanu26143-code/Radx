import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer, X } from 'lucide-react'
import type { ReceiptLayout } from './layout'
import ReceiptPaper from './ReceiptPaper'

/**
 * The animated printer. It only shows the receipt: the paper that is really printed comes from a separate page (see output.ts).
 * The browser never tells whether paper came out, so the texts speak of the print window, not of a finished print.
 */
export default function PrinterDialog({ layout, number, onPrint, onDownload, onClose }: { layout: ReceiptLayout; number: string; onPrint: () => Promise<void>; onDownload: () => Promise<void>; onClose: () => void }) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches, pages = Math.min(layout.pages.length, 3)
  const [page, setPage] = useState(calm ? pages - 1 : 0), [phase, setPhase] = useState<'feeding' | 'ready' | 'done'>(calm ? 'ready' : 'feeding'), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null), paper = useRef<HTMLDivElement>(null), percent = useRef<HTMLElement>(null), screen = useRef<HTMLElement>(null), bar = useRef<HTMLElement>(null), run = useRef(onPrint)
  run.current = onPrint
  const [view] = useState(() => ({ w: window.innerWidth, h: window.innerHeight })), stage = Math.max(170, Math.min(600, view.h - 372))
  const pw = Math.round(Math.min(view.w - 150, layout.roll ? (layout.w < 70 ? 200 : 250) : Math.min(400, (stage - 14) * layout.w / layout.h))), ph = pw * layout.h / layout.w, fit = Math.min(1, (stage - 18) / ph)
  const ms = Math.round((layout.roll ? Math.min(4600, Math.max(2600, layout.h * 17)) : 3000) * (page ? .5 : 1))

  useEffect(() => { const d = dialog.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  // the number follows the paper's own animation, without drawing the page again
  useEffect(() => {
    const show = (v: number) => { const t = Math.round(v * 100) + '%'; if (percent.current) percent.current.textContent = t; if (screen.current) screen.current.textContent = t; if (bar.current) bar.current.style.transform = `scaleX(${v})` }
    if (phase !== 'feeding') { show(1); return }
    let id = 0
    const tick = () => { const t = paper.current?.getAnimations()[0]?.effect?.getComputedTiming().progress; if (typeof t === 'number') show((page + t) / pages); id = requestAnimationFrame(tick) }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [phase, page, pages])
  const print = async () => { setBusy(true); setError(''); try { await run.current() } catch { setError('The print window did not open. Try again, or download the PDF and print that.') } setBusy(false); setPhase('done') }
  // the tick is drawn first, then the real print window opens
  useEffect(() => { if (phase !== 'ready') return; const t = window.setTimeout(() => void print(), calm ? 60 : 1150); return () => window.clearTimeout(t) }, [phase, calm])
  const download = async () => { setBusy(true); setError(''); try { await onDownload() } catch { setError('The PDF could not be made. Try again.') } setBusy(false) }

  const feeding = phase === 'feeding'
  return createPortal(<dialog ref={dialog} role="dialog" className={'rp' + (feeding ? ' is-feeding' : ' is-ready')} aria-labelledby="rp-title" onCancel={e => { e.preventDefault(); onClose() }}>
    <button type="button" className="fp-close rp-close" aria-label="Close" onClick={onClose}><X size={18}/></button>
    <div className="rp-scene" aria-hidden="true" style={{ '--pw': pw + 'px', '--ph': ph + 'px', '--stage': stage + 'px', '--fit': fit, '--ms': ms + 'ms' } as React.CSSProperties}>
      <div className={'rp-out' + (ph > stage ? ' is-long' : '')}>
        {page > 0 && <div className="rp-paper is-before"><ReceiptPaper layout={layout} page={page - 1}/></div>}
        <div key={page} ref={paper} className={'rp-paper' + (layout.roll ? ' is-roll' : '')} onAnimationEnd={e => { if (e.target !== e.currentTarget || e.animationName !== 'rp-feed') return; if (page + 1 < pages) setPage(page + 1); else setPhase('ready') }}><ReceiptPaper layout={layout} page={page}/></div>
      </div>
      <div className="rp-machine">
        <div className="rp-lid"><span className="rp-slot"/></div>
        <div className="rp-body">
          <div className="rp-window"><div className="rp-roll"><i/></div></div>
          <div className="rp-panel"><span className="rp-brand">RADX</span><span className="rp-screen"><small>{feeding ? 'PRINT' : 'READY'}</small><b ref={screen}>0%</b></span><span className="rp-led"/><span className="rp-key"/></div>
        </div>
        <span className="rp-foot"/><span className="rp-foot"/>
      </div>
    </div>
    <div className="rp-text">
      <div className="rp-line" aria-live="polite">{!feeding && <svg className="rp-tick" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="12.5"/><path d="M8.4 14.6l3.9 3.8 7.6-8.2"/></svg>}<h2 id="rp-title">{feeding ? 'Preparing receipt' : 'Receipt ready'}</h2></div>
      <p>{feeding ? <>{number} · <span ref={percent}>0%</span></> : phase === 'ready' ? 'Opening the print window…' : 'The print window was opened for ' + number + '.'}</p>
      <div className="rp-bar"><i ref={bar}/></div>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      <div className="rp-actions">{feeding ? <button type="button" className="secondary-action" onClick={() => { setPage(pages - 1); setPhase('ready') }}>Skip animation</button>
        : <><button type="button" className="primary-action" disabled={busy || phase !== 'done'} onClick={() => void print()}><Printer size={15}/> Print again</button><button type="button" className="secondary-action" disabled={busy || phase !== 'done'} onClick={() => void download()}><Download size={15}/> Download PDF</button><button type="button" className="secondary-action" onClick={onClose}>Close</button></>}</div>
    </div>
  </dialog>, document.body)
}
