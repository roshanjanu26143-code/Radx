import { buildWorkbook, columnName } from '../../utils/xlsx'

export type Column = {
  key: string; label: string; required?: boolean; hint?: string; example?: string
  /** the only values allowed; Excel shows them as a drop-down list */
  options?: string[]
  kind?: 'text' | 'phone' | 'date' | 'number' | 'whole'
  max?: number
}
export type Cells = Record<string, string>
/** What one row of the file becomes: a record to create, a row that is already saved, or a row to correct. */
export type Result<T> = { value: T } | { skip: string } | { problem: string }
export type Row<T> = { row: number; name: string; result: Result<T> }
export const MAX_ROWS = 3000

const squash = (v: string) => v.toLowerCase().replace(/[\s*.]+/g, '')
const two = (n: number) => String(n).padStart(2, '0')

/** The date as YYYY-MM-DD, or '' when it is not a date. Reads DD-MM-YYYY, YYYY-MM-DD and the day number that Excel stores for a date cell. */
export function readDate(value: string): string {
  const v = value.trim(); let y = 0, m = 0, d = 0, hit
  if (/^\d{4,5}(\.\d+)?$/.test(v) && Number(v) > 3000) { const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86400000); y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate() }
  else if ((hit = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(v))) [d, m, y] = hit.slice(1).map(Number)
  else if ((hit = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(v))) [y, m, d] = hit.slice(1).map(Number)
  else return ''
  const t = new Date(Date.UTC(y, m - 1, d))
  return y >= 1900 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? y + '-' + two(m) + '-' + two(d) : ''
}
/** +91 and ten digits, or '' when it is not an Indian mobile number. */
export function readPhone(value: string): string {
  let d = value.replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : ''
}
export const pickOption = (options: string[], value: string) => options.find(o => squash(o) === squash(value))
/** "5", "Std 5", "Class 5" and "Grade 5" all mean Standard 5. */
export const pickStandard = (standards: string[], value: string) => pickOption(standards, value) || pickOption(standards, 'Standard ' + Number(/^(?:standard|std|class|grade)?\.?\s*(\d{1,2})$/i.exec(value.trim())?.[1] || NaN))
/** Several standards in one cell: "1, 2, 3", "6-8", "LKG, UKG" or "All". */
export function pickStandards(standards: string[], value: string): string[] | { problem: string } {
  if (/^all$/i.test(value.trim())) return standards
  const found = new Set<string>()
  for (const part of value.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean)) {
    const one = pickStandard(standards, part); if (one) { found.add(one); continue }
    const ends = part.split(/\s*(?:-|–|\bto\b)\s*/i).map(p => pickStandard(standards, p)), from = standards.indexOf(ends[0] || ''), to = standards.indexOf(ends[1] || '')
    if (ends.length !== 2 || from < 0 || to < from) return { problem: '"' + part + '" is not a standard of this school' }
    standards.slice(from, to + 1).forEach(s => found.add(s))
  }
  return standards.filter(s => found.has(s))
}

export function buildTemplate(title: string, columns: Column[]): Blob {
  const listed = columns.filter(c => c.options?.length), longest = Math.max(0, ...listed.map(c => c.options!.length))
  const about = (c: Column) => [c.hint, c.options?.length ? 'Choose from the list' : '', c.kind === 'date' ? 'Day, month, year: DD-MM-YYYY' : '', c.kind === 'phone' ? '10-digit mobile number' : ''].filter(Boolean).join('. ')
  return buildWorkbook([
    { name: title, header: 0, text: true, rows: [columns.map(c => c.label + (c.required ? ' *' : ''))], widths: columns.map(c => Math.max(16, c.label.length + 6)), choices: listed.map((c, i) => ({ column: columns.indexOf(c), cells: "'Lists'!$" + columnName(i) + '$2:$' + columnName(i) + '$' + (c.options!.length + 1) })) },
    { name: 'How to fill', header: 3, bold: [0], widths: [30, 12, 64, 28], rows: [['How to fill the ' + title.toLowerCase() + ' sheet'], ['Write one record on each row of the first sheet, save the file, and upload it on the same page.'], [], ['Column', 'Needed', 'What to write', 'Example'], ...columns.map(c => [c.label, c.required ? 'Yes' : 'Optional', about(c), c.example || c.options?.[0] || ''])] },
    { name: 'Lists', header: 0, widths: listed.map(() => 26), rows: Array.from({ length: longest + 1 }, (_, i) => listed.map(c => i ? c.options![i - 1] || '' : c.label)) },
  ])
}

/** Finds the title row and reads every filled row under it. Values are checked against the column, then `check` decides what the row becomes. */
export function readRows<T>(sheet: string[][], columns: Column[], nameKey: string, check: (cells: Cells) => Result<T>): Row<T>[] {
  const titles = sheet.map(r => r.map(c => squash(c || ''))), needed = columns.filter(c => c.required)
  const at = titles.slice(0, 20).findIndex(r => needed.every(c => r.includes(squash(c.label))))
  if (at < 0) {
    const best = titles.slice(0, 20).sort((a, b) => needed.filter(c => b.includes(squash(c.label))).length - needed.filter(c => a.includes(squash(c.label))).length)[0] || []
    const missing = needed.filter(c => !best.includes(squash(c.label)))
    throw new Error('This file does not match the template of this page. Missing ' + (missing.length === 1 ? 'column: ' : 'columns: ') + missing.map(c => c.label).join(', ') + '.')
  }
  const place = columns.map(c => titles[at].indexOf(squash(c.label))), out: Row<T>[] = []
  sheet.forEach((r, i) => {
    if (i <= at) return
    const cells: Cells = {}, wrong: string[] = []
    columns.forEach((c, k) => {
      let v = (place[k] < 0 ? '' : r[place[k]] || '').trim(); if (v === '-') v = ''
      if (/^\d(\.\d+)?e\+?\d+$/i.test(v)) v = String(Number(v))
      cells[c.key] = v
    })
    if (Object.values(cells).every(v => !v)) return
    for (const c of columns) {
      const v = cells[c.key]
      if (!v) { if (c.required) wrong.push(c.label + ' is empty'); continue }
      if (c.options) { const o = pickOption(c.options, v) || pickStandard(c.options, v); if (o) cells[c.key] = o; else wrong.push(c.label + ': "' + v + '" is not in the list') }
      else if (c.kind === 'date') { const d = readDate(v); if (d) cells[c.key] = d; else wrong.push(c.label + ': "' + v + '" is not a date, write DD-MM-YYYY') }
      else if (c.kind === 'phone') { const p = readPhone(v); if (p) cells[c.key] = p; else wrong.push(c.label + ': "' + v + '" is not a 10-digit mobile number') }
      else if (c.kind === 'number' || c.kind === 'whole') { const n = v.replace(/[₹,\s]/g, ''); if (/^\d+(\.\d+)?$/.test(n) && (c.kind === 'number' || Number.isInteger(Number(n))) && Number(n) <= (c.max ?? 99999999)) cells[c.key] = String(Number(n)); else wrong.push(c.label + ': "' + v + '" is not a valid number') }
      else if (v.length > (c.max ?? 200)) wrong.push(c.label + ' is longer than ' + (c.max ?? 200) + ' characters')
    }
    out.push({ row: i + 1, name: cells[nameKey] || '', result: wrong.length ? { problem: wrong.join('. ') } : check(cells) })
  })
  if (!out.length) throw new Error('The file has no filled rows. Write one record on each row under the titles.')
  if (out.length > MAX_ROWS) throw new Error('The file has ' + out.length + ' rows. Upload at most ' + MAX_ROWS + ' at a time.')
  return out
}

export type Outcome = { created: number; failed: { row: number; name: string; problem: string }[]; stopped: string }
const lost = (m: string) => /failed to fetch|networkerror|load failed|network request|bad gateway|gateway time-?out/i.test(m)
/** Saves in groups. `save` stores a whole group or nothing. When a group is refused its rows are tried one by one, so one bad row does not hold back the others. */
export async function saveRows<T>(rows: Row<T>[], size: number, save: (values: T[]) => Promise<void>, progress: (done: number) => void): Promise<Outcome> {
  const out: Outcome = { created: 0, failed: [], stopped: '' }, values = (list: Row<T>[]) => list.map(r => (r.result as { value: T }).value)
  let repeat = 0, last = '', at = 0
  // after a lost connection nobody knows if the group was saved, so nothing is sent twice
  const stop = (m: string) => { out.stopped = lost(m) ? 'The connection was lost. Upload the same file again: rows that are already saved are skipped.' : m }
  for (; at < rows.length && !out.stopped; at += size) {
    const group = rows.slice(at, at + size)
    try { await save(values(group)); out.created += group.length }
    catch (e) {
      if (lost((e as Error).message)) { stop((e as Error).message); break }
      for (const r of group) {
        try { await save(values([r])); out.created++; repeat = 0; last = '' }
        catch (x) {
          const m = (x as Error).message; if (lost(m)) { stop(m); break }
          out.failed.push({ row: r.row, name: r.name, problem: m }); repeat = m === last ? repeat + 1 : 1; last = m
          if (repeat === 3) { stop(m); break } // a plan limit or a missing permission: the rest would fail in the same way
        }
      }
    }
    progress(Math.min(rows.length, at + size))
  }
  return out
}
