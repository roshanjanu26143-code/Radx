/** One description of a printable document. PDF, print, Word and Excel are all made from it, so they always hold the same data. */
export type Cell = string | number | null | undefined
export type Align = 'left' | 'center' | 'right'
export type DocImage = { data: string; w: number; h: number }

export type TableBlock = {
  kind: 'table'; title?: string; head: string[]; rows: Cell[][]
  /** relative column widths; equal to the text length when left out */
  widths?: number[]; align?: Align[]
  /** rows drawn bold on a tinted background (totals, breaks) */
  strong?: number[]
  /** timetable look: taller, centred cells */
  grid?: boolean
}
export type Bench = { label: string; row: number; col: number; lines: string[] }
export type Block =
  | TableBlock
  | { kind: 'facts'; items: [string, Cell][]; columns?: number }
  | { kind: 'text'; text: string; tone?: 'heading' | 'body' | 'note' }
  /** a picture on its own line; `size` in millimetres */
  | { kind: 'image'; image: string; width: number; height: number; caption?: string }
  /** large centred title, used on QR sheets */
  | { kind: 'banner'; text: string; sub?: string }
  /** the room as it is designed: benches at their real row and column */
  | { kind: 'benches'; rows: number; cols: number; benches: Bench[]; front?: string; notes?: { row: number; col: number; text: string }[] }
  | { kind: 'signatures'; items: { role: string; name?: string; image?: string | null; date?: string; note?: string }[] }

export type DocSection = {
  /** Excel sheet name and, when several sections share a document, the page subtitle */
  name: string; subtitle?: string; blocks: Block[]
  /** small picture (the standard QR) in the top right corner of the section's first page */
  corner?: { image: string; caption: string; payload?: string }
}
export type SchoolDoc = {
  title: string; academicYear?: string; filters?: string; fileName: string
  orientation?: 'auto' | 'portrait' | 'landscape'; paper?: 'a4' | 'a5' | 'a3' | 'letter'
  sections: DocSection[]
}
export type SchoolIdentity = {
  schoolId: string; name: string; address: string; contact: string; logo: string | null; logoRatio: number
}
export type Format = 'print' | 'pdf' | 'xlsx' | 'docx' | 'csv'

export const cellText = (v: Cell) => v === null || v === undefined ? '' : String(v)
/** Wide tables and bench maps read better in landscape. */
export function orientationFor(doc: SchoolDoc): 'portrait' | 'landscape' {
  if (doc.orientation && doc.orientation !== 'auto') return doc.orientation
  for (const s of doc.sections) for (const b of s.blocks) {
    if (b.kind === 'benches') return 'landscape'
    if (b.kind === 'table') {
      if (b.grid || b.head.length > 8) return 'landscape'
      const chars = b.head.map((h, c) => Math.min(38, Math.max(h.length, ...b.rows.slice(0, 200).map(r => Math.max(0, ...cellText(r[c]).split('\n').map(l => l.length)))))).reduce((a, n) => a + n, 0)
      if (chars > 118) return 'landscape'
    }
  }
  return 'portrait'
}
/** Column widths as fractions of the page, from the real text so nothing is squeezed. */
export function columnShares(t: TableBlock): number[] {
  const raw = t.widths?.length === t.head.length ? t.widths : t.head.map((h, c) => {
    const longest = Math.max(h.length, ...t.rows.slice(0, 300).map(r => Math.max(0, ...cellText(r[c]).split('\n').map(l => l.length))))
    return t.grid ? (c === 0 ? 14 : 16) : Math.max(Math.min(34, Math.max(5, longest)), Math.max(...h.split(/\s/).map(w => w.length)) + 3)
  })
  const sum = raw.reduce((a, n) => a + n, 0) || 1
  return raw.map(n => n / sum)
}
/** Numbers, percentages, "81 / 100" and AB for absent line up on the right. */
const isFigure = (v: Cell) => typeof v === 'number' || /^(-?[\d,]+(\.\d+)?( ?%| \/ [\d,]+(\.\d+)?)|AB|\d{1,3}(\.\d{1,2})?)$/.test(cellText(v))
export const alignFor = (t: TableBlock, c: number): Align => t.align?.[c] || (t.grid ? 'center' : t.rows.length && t.rows.every(r => isFigure(r[c]) || cellText(r[c]) === '') && t.rows.some(r => isFigure(r[c])) ? 'right' : 'left')
export const safeFileName = (name: string) => name.replace(/[^\p{L}\p{N}._ -]+/gu, ' ').trim().replace(/\s+/g, '-').slice(0, 110) || 'document'
