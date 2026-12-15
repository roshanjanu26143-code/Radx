import type { ChartSpec } from './api'

const SERIES_CLASSES = ['ai-series-1', 'ai-series-2', 'ai-series-3', 'ai-series-4']

/** Dependency-free SVG bar/line chart. Colours come from theme tokens via CSS classes. */
export default function ChartView({ chart, height = 220 }: { chart: ChartSpec; height?: number }) {
  const width = Math.max(320, chart.labels.length * (chart.type === 'bar' ? 26 * chart.series.length + 18 : 36))
  const pad = { top: 16, right: 12, bottom: 52, left: 46 }
  const values = chart.series.flatMap(s => s.values).filter((v): v is number => v !== null)
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  const span = max - min || 1
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const y = (v: number) => pad.top + innerH - ((v - min) / span) * innerH
  const groupW = innerW / chart.labels.length
  const barW = Math.max(6, Math.min(28, (groupW - 8) / chart.series.length))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => min + span * t)
  const fmt = (v: number) => (Math.abs(v) >= 100000 ? (v / 100000).toFixed(1) + 'L' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v * 10) / 10))
  return <figure className="ai-chart">
    <figcaption>{chart.title}{chart.unit ? ` (${chart.unit})` : ''}</figcaption>
    <div className="ai-chart-scroll">
      <svg width={width} height={height} role="img" aria-label={chart.title}>
        {ticks.map((t, i) => <g key={i}><line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="ai-chart-grid" /><text x={pad.left - 6} y={y(t) + 3} textAnchor="end" className="ai-chart-axis">{fmt(t)}</text></g>)}
        {chart.type === 'bar' && chart.series.map((s, si) => s.values.map((v, i) => v === null ? null :
          <rect key={`${si}-${i}`} className={SERIES_CLASSES[si % 4]} x={pad.left + i * groupW + (groupW - barW * chart.series.length) / 2 + si * barW} y={Math.min(y(v), y(0))} width={barW - 2} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={2}><title>{`${chart.labels[i]} · ${s.name}: ${v}${chart.unit ? ' ' + chart.unit : ''}`}</title></rect>))}
        {chart.type === 'line' && chart.series.map((s, si) => {
          const pts = s.values.map((v, i) => v === null ? null : `${pad.left + i * groupW + groupW / 2},${y(v)}`).filter(Boolean).join(' ')
          return <g key={si} className={SERIES_CLASSES[si % 4]}><polyline points={pts} fill="none" strokeWidth={2} />
            {s.values.map((v, i) => v === null ? null : <circle key={i} cx={pad.left + i * groupW + groupW / 2} cy={y(v)} r={3}><title>{`${chart.labels[i]} · ${s.name}: ${v}`}</title></circle>)}</g>
        })}
        {chart.labels.map((l, i) => <text key={i} x={pad.left + i * groupW + groupW / 2} y={height - pad.bottom + 14} textAnchor="end" transform={`rotate(-35 ${pad.left + i * groupW + groupW / 2} ${height - pad.bottom + 14})`} className="ai-chart-axis">{l.length > 16 ? l.slice(0, 15) + '…' : l}</text>)}
      </svg>
    </div>
    {chart.series.length > 1 && <div className="ai-chart-legend">{chart.series.map((s, i) => <span key={i}><i className={SERIES_CLASSES[i % 4]} />{s.name}</span>)}</div>}
  </figure>
}
