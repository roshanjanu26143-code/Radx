import type { ChartSpec, ChatMessage } from './api'

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')

/** Markdown pipe tables in an answer, as rows of cells (header first). */
export function markdownTables(md: string): string[][][] {
  const tables: string[][][] = []
  let cur: string[][] | null = null
  for (const raw of md.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('|') && line.endsWith('|') && line.length > 2) {
      const cells = line.slice(1, -1).split('|').map(c => c.trim().replace(/\*\*/g, ''))
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue
      ;(cur ??= []).push(cells)
    } else if (cur) { if (cur.length > 1) tables.push(cur); cur = null }
  }
  if (cur && cur.length > 1) tables.push(cur)
  return tables
}

export const chartRows = (c: ChartSpec): unknown[][] => [['Label', ...c.series.map(s => s.name)], ...c.labels.map((l, i) => [l, ...c.series.map(s => s.values[i])])]

export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'report'

/** Saves an answer as a Markdown report (with sources and date), plus CSV for its tables and charts. */
export function downloadAnswer(m: ChatMessage, question: string, schoolName: string, format: 'md' | 'csv') {
  const stamp = new Date(m.created_at)
  const base = `acadamix-${slug(question || 'report')}-${stamp.toISOString().slice(0, 10)}`
  if (format === 'csv') {
    const blocks = [...markdownTables(m.content), ...(m.metadata.charts || []).map(c => [[c.title], ...chartRows(c)] as unknown[][])]
    download(`${base}.csv`, toCsv(blocks.flatMap((t, i) => (i ? [[], ...t] : t))), 'text/csv;charset=utf-8')
    return
  }
  const src = m.metadata.sources || []
  const lines = [
    `# Acadamix AI report`, '', `**School:** ${schoolName}  `, `**Question:** ${question}  `, `**Generated:** ${stamp.toLocaleString('en-IN')}`, '', m.content, '',
    ...(m.metadata.charts || []).flatMap(c => [`## ${c.title}`, '', `| ${chartRows(c)[0].join(' | ')} |`, `|${chartRows(c)[0].map(() => '---').join('|')}|`, ...chartRows(c).slice(1).map(r => `| ${r.map(v => v ?? '—').join(' | ')} |`), '']),
    ...(src.length ? ['## Sources', '', ...src.map(s => `- ${s.label}${s.detail ? ` (${s.detail})` : ''}, as of ${s.as_of}`), ''] : []),
    '_Acadamix AI can make mistakes. Check important figures in the source module._',
  ]
  download(`${base}.md`, lines.join('\n'), 'text/markdown;charset=utf-8')
}

export const hasTableData = (m: ChatMessage) => markdownTables(m.content).length > 0 || !!m.metadata.charts?.length
