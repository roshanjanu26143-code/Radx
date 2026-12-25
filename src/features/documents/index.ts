import { allowFeature } from '../subscription/entitlements'
import { schoolIdentity } from './school'
import { safeFileName, type Format, type SchoolDoc } from './types'
export * from './types'

/** Makes the file, or opens the print dialog. Printing uses the same PDF, so paper, margins and page breaks match the download. */
export async function deliver(doc: SchoolDoc, format: Format, schoolId: string) {
  if (format !== 'print' && !allowFeature('reports.exports')) return false
  const school = await schoolIdentity(schoolId)
  if (format === 'print') { await printBlob(await (await import('./pdf')).buildPdf(doc, school)); return true }
  const blob = format === 'pdf' ? await (await import('./pdf')).buildPdf(doc, school)
    : format === 'docx' ? await (await import('./word')).buildWord(doc, school)
    : format === 'csv' ? buildCsv(doc)
    : (await import('./excel')).buildExcel(doc, school)
  save(blob, safeFileName(doc.fileName) + '.' + format)
  return true
}
/** The tables of a document as plain values. A cell that a spreadsheet would run as a formula is kept as text. */
export function buildCsv(doc: SchoolDoc): Blob {
  const cell = (v: string | number | null | undefined) => { const t = v === null || v === undefined ? '' : String(v), s = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) && !/^[+-]?[\d ,.]+$/.test(t) ? "'" + t : t; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  const tables = doc.sections.flatMap(s => s.blocks.filter(b => b.kind === 'table'))
  return new Blob(['\uFEFF' + tables.map(t => [t.head, ...t.rows].map(r => r.map(cell).join(',')).join('\r\n')).join('\r\n\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
}
export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
let frame: HTMLIFrameElement | null = null
async function printBlob(blob: Blob) {
  frame?.remove()
  const url = URL.createObjectURL(blob), next = document.createElement('iframe')
  frame = next
  next.title = 'Print'; next.setAttribute('aria-hidden', 'true')
  next.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'
  next.src = url
  await new Promise<void>(done => { next.onload = () => done(); document.body.appendChild(next); window.setTimeout(done, 8000) })
  await new Promise(r => window.setTimeout(r, 250))
  try { next.contentWindow!.focus(); next.contentWindow!.print() } catch { window.open(url, '_blank', 'noopener') }
  window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000)
}

/** A QR code as a picture with its quiet zone, large enough to stay sharp on paper. */
export async function qrImage(payload: string, size = 720): Promise<string> {
  const [{ QRCodeCanvas }, { createRoot }, { createElement }, { flushSync }] = await Promise.all([import('qrcode.react'), import('react-dom/client'), import('react'), import('react-dom')])
  const host = document.createElement('div'), root = createRoot(host)
  flushSync(() => root.render(createElement(QRCodeCanvas, { value: payload, size, level: 'M', marginSize: 4, bgColor: '#ffffff', fgColor: '#000000' })))
  const data = host.querySelector('canvas')!.toDataURL('image/png')
  root.unmount()
  return data
}
export const tableDoc = (o: { title: string; fileName?: string; academicYear?: string; filters?: string; head: string[]; rows: (string | number | null | undefined)[][]; name?: string; widths?: number[]; facts?: [string, string | number][] }): SchoolDoc => ({
  title: o.title, academicYear: o.academicYear, filters: o.filters, fileName: o.fileName || o.title,
  sections: [{ name: o.name || o.title, blocks: [...(o.facts ? [{ kind: 'facts' as const, items: o.facts }] : []), { kind: 'table', head: o.head, rows: o.rows, widths: o.widths }] }],
})
