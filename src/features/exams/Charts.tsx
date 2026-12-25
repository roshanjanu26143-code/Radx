import { useRef, useState } from 'react'
import './exams.css'

export type Point = { label: string; value: number; detail?: string }
const pct = (v: number) => Math.round(v * 10) / 10 + '%'

/** Percentages of a few named things, compared by length. The value is written at the end of every bar. */
export function Bars({ title, items }: { title: string; items: Point[] }) {
  return <figure className="ch-card"><figcaption>{title}</figcaption>{items.length ? <div className="ch-bars" role="list">{items.map(i => <div key={i.label} role="listitem" className="ch-row" title={i.label + ': ' + pct(i.value) + (i.detail ? ' · ' + i.detail : '')}><span>{i.label}</span><i><b style={{ width: Math.max(.5, Math.min(100, i.value)) + '%' }}/></i><em>{pct(i.value)}</em></div>)}</div> : <p className="ch-none">No marks yet</p>}</figure>
}

/** One percentage followed over time, oldest on the left. */
export function Trend({ title, items }: { title: string; items: Point[] }) {
  const [at, setAt] = useState<number | null>(null), box = useRef<SVGSVGElement>(null)
  const W = 520, H = 210, L = 38, R = 22, T = 18, B = 30, x = (i: number) => items.length < 2 ? (L + W - R) / 2 : L + i * (W - L - R) / (items.length - 1), y = (v: number) => T + (1 - v / 100) * (H - T - B)
  const move = (clientX: number) => { const r = box.current!.getBoundingClientRect(), px = (clientX - r.left) / r.width * W; setAt(items.reduce((best, _, i) => Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best, 0)) }
  const every = Math.ceil(items.length / 5), short = (s: string) => s.length > 15 ? s.slice(0, 14) + '…' : s, tip = at === null ? null : items[at]
  return <figure className="ch-card"><figcaption>{title}</figcaption>{items.length ? <div className="ch-plot"><svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label={title + '. ' + items.map(i => i.label + ' ' + pct(i.value)).join(', ')} onPointerMove={e => move(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setAt(a => Math.max(0, Math.min(items.length - 1, (a ?? (e.key === 'ArrowRight' ? -1 : items.length)) + (e.key === 'ArrowRight' ? 1 : -1)))) } }}>
    {[0, 25, 50, 75, 100].map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="ch-grid"/><text x={L - 7} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
    {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="ch-cross"/>}
    <polyline points={items.map((i, k) => x(k) + ',' + y(i.value)).join(' ')} className="ch-line"/>
    {items.map((i, k) => <circle key={k} cx={x(k)} cy={y(i.value)} r={at === k ? 6 : 4.5} className="ch-dot"/>)}
    {items.map((i, k) => k % every === 0 && (k === 0 || items.length - 1 - k >= every * .7) || k === items.length - 1 ? <text key={k} x={x(k)} y={H - 9} textAnchor={items.length > 1 && k === 0 ? 'start' : items.length > 1 && k === items.length - 1 ? 'end' : 'middle'}>{short(i.label)}</text> : null)}
    {at === null && <text x={x(items.length - 1)} y={y(items[items.length - 1].value) - 11} textAnchor={items.length > 1 ? 'end' : 'middle'} className="ch-last">{pct(items[items.length - 1].value)}</text>}
  </svg>{tip && at !== null && <div className="ch-tip" style={{ left: Math.max(16, Math.min(84, x(at) / W * 100)) + '%', top: y(tip.value) / H * 100 + '%' }}><b>{pct(tip.value)}</b><span>{tip.label}</span>{tip.detail && <span>{tip.detail}</span>}</div>}</div> : <p className="ch-none">No results yet</p>}</figure>
}
