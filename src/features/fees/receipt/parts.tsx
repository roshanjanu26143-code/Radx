import { useEffect, useMemo, useState } from 'react'
import type { ReceiptContent } from './content'
import { receiptFonts, type Fonts } from './fonts'
import { layoutReceipt, type ReceiptLayout } from './layout'
import ReceiptPaper from './ReceiptPaper'
import { LIMITS, PAPERS, paperSize, type Paper, type PaperId, type ReceiptSettings } from './settings'
import './receipt.css'

export function useReceiptLayout(content: ReceiptContent | null, settings: ReceiptSettings | null, paper: Paper | null): { layout: ReceiptLayout | null; error: string } {
  const [fonts, setFonts] = useState<Fonts | null>(null), [error, setError] = useState('')
  useEffect(() => { let live = true; receiptFonts().then(f => { if (live) setFonts(f) }, e => { if (live) setError((e as Error).message) }); return () => { live = false } }, [])
  return { layout: useMemo(() => fonts && content && settings && paper ? layoutReceipt(content, settings, paperSize(paper), fonts.measure) : null, [fonts, content, settings, paper]), error }
}

export function PaperPicker({ paper, onChange, label = 'Paper size' }: { paper: Paper; onChange: (p: Paper) => void; label?: string }) {
  const [w, setW] = useState(String(paper.custom.w)), [h, setH] = useState(String(paper.custom.h))
  const fits = (v: string, [min, max]: readonly [number, number]) => Number(v) >= min && Number(v) <= max
  const size = (nw: string, nh: string) => { setW(nw); setH(nh); if (fits(nw, LIMITS.w) && fits(nh, LIMITS.h)) onChange({ id: 'custom', custom: { w: Math.round(Number(nw)), h: Math.round(Number(nh)) } }) }
  return <fieldset className="rc-papers"><legend>{label}</legend>
    <div role="radiogroup" aria-label={label}>{(Object.keys(PAPERS) as PaperId[]).map(id => { const p = PAPERS[id], s = paperSize({ ...paper, id }), k = 30 / 297
      return <button key={id} type="button" role="radio" aria-checked={paper.id === id} onClick={() => onChange({ ...paper, id })}><span className="rc-shape"><i className={s.h ? '' : 'is-roll'} style={{ width: Math.min(32, Math.max(7, s.w * k)), height: s.h ? Math.min(32, Math.max(7, s.h * k)) : 28 }}/></span><b>{p.label}</b><small>{id === 'custom' ? p.text : s.h ? `${s.w} × ${s.h} mm` : `${s.w} mm wide`}</small></button> })}</div>
    {paper.id === 'custom' && <div className="rc-custom"><label>Width in mm<input className="pg-input" type="number" inputMode="numeric" min={LIMITS.w[0]} max={LIMITS.w[1]} value={w} aria-invalid={!fits(w, LIMITS.w)} onChange={e => size(e.target.value, h)}/></label><label>Height in mm<input className="pg-input" type="number" inputMode="numeric" min={LIMITS.h[0]} max={LIMITS.h[1]} value={h} aria-invalid={!fits(h, LIMITS.h)} onChange={e => size(w, e.target.value)}/></label>
      {!(fits(w, LIMITS.w) && fits(h, LIMITS.h)) && <p className="qr-error" role="alert">Width {LIMITS.w[0]} to {LIMITS.w[1]} mm, height {LIMITS.h[0]} to {LIMITS.h[1]} mm.</p>}</div>}
  </fieldset>
}

export function ReceiptPreview({ layout, error, number }: { layout: ReceiptLayout | null; error: string; number: string }) {
  if (!layout) return <div className="rc-preview"><p className="pg-hint">{error || 'Loading the preview…'}</p></div>
  const scale = layout.roll ? 3.5 : Math.min(720 / layout.h, 620 / layout.w, 3.2), width = Math.round(layout.w * scale), n = layout.pages.length
  return <figure className="rc-preview"><div>{layout.pages.map((_, page) => <ReceiptPaper key={page} layout={layout} page={page} className={'rc-paper' + (layout.roll ? ' is-roll' : '')} style={{ width }} label={'Preview of receipt ' + number + (n > 1 ? `, page ${page + 1} of ${n}` : '')}/>)}</div>
    <figcaption>{layout.w} × {layout.h} mm{n > 1 ? `, ${n} pages` : ''}</figcaption></figure>
}
