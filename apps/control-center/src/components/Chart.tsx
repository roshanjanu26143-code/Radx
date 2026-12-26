import { useEffect, useMemo, useRef, useState } from 'react'
import { Table2, LineChart as LineIcon } from 'lucide-react'

// Validated categorical slots (reference palette, light/dark selected per theme via CSS variables).
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']

type Series = { key: string; label: string }
type Props = { data: Record<string, any>[]; x: string; series: Series[]; height?: number; kind?: 'line' | 'bar'; format?: (v: number) => string; xFormat?: (v: string) => string; emptyLabel?: string }

const defaultX = (v: string) => { const d = new Date(v); return isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) }

/** Line or bar chart with crosshair tooltip, a legend for 2+ series, and a table view. Max 3 series. */
export function Chart({ data, x, series, height = 220, kind = 'line', format = (v) => v.toLocaleString('en-IN'), xFormat = defaultX, emptyLabel = 'No recorded data in this range.' }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const ref = useRef<SVGSVGElement>(null), box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(720)
  // Drawn at the real width, so the text keeps its size on wide and narrow cards.
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width)))); o.observe(el); return () => o.disconnect() }, [data.length, table])
  const H = height, P = { l: 48, r: 12, t: 12, b: 26 }
  const s = series.slice(0, 3)
  const max = useMemo(() => Math.max(1, ...data.flatMap((d) => s.map((k) => Number(d[k.key] ?? 0)))), [data, s])
  // four or five even steps that are round numbers; whole numbers stay whole, because half a school does not exist
  const whole = data.every((d) => s.every((k) => Number.isInteger(Number(d[k.key] ?? 0))))
  const step = (() => { const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p, r = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; return whole ? Math.max(1, Math.ceil(r)) : r })()
  const nice = Math.ceil(max / step - 1e-9) * step
  const iw = W - P.l - P.r, ih = H - P.t - P.b
  const xs = (i: number) => P.l + (data.length <= 1 ? iw / 2 : kind === 'bar' ? (i + 0.5) * (iw / data.length) : (i * iw) / (data.length - 1))
  const ys = (v: number) => P.t + ih - (v / nice) * ih
  const total = data.reduce((n, d) => n + s.reduce((m, k) => m + Number(d[k.key] ?? 0), 0), 0)
  const ticks = Array.from({ length: Math.round(nice / step) + 1 }, (_, i) => i * step)
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.min(8, Math.floor(iw / 72)))))

  const onMove = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect(); if (!r || !data.length) return
    const px = ((e.clientX - r.left) / r.width) * W
    const i = kind === 'bar' ? Math.floor((px - P.l) / (iw / data.length)) : Math.round(((px - P.l) / iw) * (data.length - 1))
    setHover(Math.max(0, Math.min(data.length - 1, i)))
  }
  if (!data.length || total === 0) return <div className="chart-empty muted">{emptyLabel}</div>
  return (
    <div className="chart">
      <div className={s.length > 1 ? 'chart-top' : 'chart-top bare'}>
        {s.length > 1 ? <div className="legend">{s.map((k, i) => <span key={k.key}><i style={{ background: SERIES[i] }} />{k.label}</span>)}</div> : <span />}
        <button className="icon-btn" onClick={() => setTable(!table)} aria-label={table ? 'Show chart' : 'Show table'} title={table ? 'Show chart' : 'Show table'}>{table ? <LineIcon size={15} /> : <Table2 size={15} />}</button>
      </div>
      {table ? (
        <div className="table-scroll chart-table"><table className="table"><thead><tr><th>{x}</th>{s.map((k) => <th key={k.key} style={{ textAlign: 'right' }}>{k.label}</th>)}</tr></thead>
          <tbody>{data.map((d, i) => <tr key={i}><td>{xFormat(d[x])}</td>{s.map((k) => <td key={k.key} style={{ textAlign: 'right' }}>{format(Number(d[k.key] ?? 0))}</td>)}</tr>)}</tbody></table></div>
      ) : (
        <div className="chart-svg-wrap" ref={box}>
          <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="chart-svg" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`${s.map((k) => k.label).join(', ')} chart`}>
            {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={ys(t)} y2={ys(t)} className="grid" /><text x={P.l - 8} y={ys(t) + 4} className="axis" textAnchor="end">{format(t)}</text></g>)}
            {data.map((d, i) => i % labelEvery === 0 && <text key={i} x={xs(i)} y={H - 6} className="axis" textAnchor="middle">{xFormat(d[x])}</text>)}
            {kind === 'bar' ? data.map((d, i) => {
              const bw = Math.max(2, iw / data.length / s.length - 2)
              return s.map((k, j) => { const v = Number(d[k.key] ?? 0); const h = (v / nice) * ih; const bx = xs(i) - (bw * s.length) / 2 + j * (bw + 2) - 1
                return v > 0 ? <path key={`${i}-${k.key}`} d={`M${bx},${P.t + ih} v${-Math.max(0, h - 4)} q0,-4 4,-4 h${Math.max(0, bw - 8)} q4,0 4,4 v${Math.max(0, h - 4)} z`} fill={SERIES[j]} opacity={hover === null || hover === i ? 1 : 0.55} /> : null })
            }) : s.map((k, j) => (
              <g key={k.key}>
                <path d={data.map((d, i) => `${i ? 'L' : 'M'}${xs(i)},${ys(Number(d[k.key] ?? 0))}`).join(' ')} fill="none" stroke={SERIES[j]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {data.length <= 2 && data.map((d, i) => <circle key={i} cx={xs(i)} cy={ys(Number(d[k.key] ?? 0))} r={4} fill={SERIES[j]} />)}
              </g>
            ))}
            {hover !== null && <>
              {kind === 'line' && <line x1={xs(hover)} x2={xs(hover)} y1={P.t} y2={P.t + ih} className="crosshair" />}
              {kind === 'line' && s.map((k, j) => <circle key={k.key} cx={xs(hover)} cy={ys(Number(data[hover][k.key] ?? 0))} r={4.5} fill={SERIES[j]} stroke="var(--surface)" strokeWidth={2} />)}
            </>}
          </svg>
          {hover !== null && <div className="tooltip" style={{ left: `${(xs(hover) / W) * 100}%` }}>
            <strong>{xFormat(data[hover][x])}</strong>
            {s.map((k, j) => <div key={k.key}>{s.length > 1 && <i style={{ background: SERIES[j] }} />}{k.label}: <b>{format(Number(data[hover][k.key] ?? 0))}</b></div>)}
          </div>}
        </div>
      )}
    </div>
  )
}

/** Horizontal bars for a ranked distribution (one series, labels direct). */
export function BarList({ items, format = (v) => v.toLocaleString('en-IN'), empty = 'No data yet.' }: { items: { label: string; value: number; hint?: string }[]; format?: (v: number) => string; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (!items.length) return <div className="chart-empty muted">{empty}</div>
  return <div className="barlist">{items.map((i) => <div key={i.label} className="barlist-row" title={`${i.label}: ${format(i.value)}`}>
    <span className="barlist-label">{i.label}{i.hint && <small className="muted"> {i.hint}</small>}</span>
    <span className="barlist-track"><span className="barlist-fill" style={{ width: `${(i.value / max) * 100}%` }} /></span>
    <span className="barlist-value">{format(i.value)}</span></div>)}</div>
}
