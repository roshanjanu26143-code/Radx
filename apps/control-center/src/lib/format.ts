export const fmtNum = (n: unknown) => (n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-IN'))
export function fmtBytes(n: unknown): string {
  if (n === null || n === undefined) return '—'
  let v = Number(n); const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`
}
export const fmtInr = (n: unknown) => (n === null || n === undefined ? '—' : `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`)
export const fmtUsd = (n: unknown) => (n === null || n === undefined ? '—' : `$${Number(n).toFixed(Number(n) < 1 ? 4 : 2)}`)
export function fmtDate(s: unknown, withTime = false): string {
  if (!s) return '—'
  const d = new Date(String(s)); if (isNaN(d.getTime())) return String(s)
  return d.toLocaleString('en-IN', withTime ? { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' } : { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).replace(/ /g, '\u00a0').replace(',\u00a0', ', ')   // a date never breaks over two lines
}
export function fmtAgo(s: unknown): string {
  if (!s) return 'never'
  const ms = Date.now() - new Date(String(s)).getTime(); if (isNaN(ms)) return '—'
  const m = Math.round(ms / 60000)
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60); if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}
export const pct = (a: number, b: number) => (b ? Math.round((a * 1000) / b) / 10 : 0)
export const title = (s: unknown) => String(s ?? '').replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
/** An event code such as payment.failed as words: Payment failed. */
export const sentence = (s: unknown) => { const t = String(s ?? '').replace(/[._]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
export function todayIST(offsetDays = 0): string {
  const d = new Date(Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400000)
  return d.toISOString().slice(0, 10)
}
export function toCsv(rows: Record<string, unknown>[], cols?: string[]): string {
  if (!rows.length) return ''
  const keys = cols ?? Object.keys(rows[0])
  const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v).replace(/\u00a0/g, ' '); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n')
}
export function download(name: string, content: string, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
