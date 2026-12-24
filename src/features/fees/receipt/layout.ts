import { money } from '../shared'
import type { ReceiptContent } from './content'
import type { ReceiptSettings, Size } from './settings'

/**
 * Places every line of a receipt on paper, in millimetres. The preview, the printer animation, the printed page and the PDF
 * all draw this one result, so they cannot differ. Text is measured and wrapped here, so nothing is ever cut off.
 */
export type Item =
  | { k: 'text'; x: number; y: number; size: number; bold: boolean; align: 'left' | 'center' | 'right'; text: string; colour: string; width: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill: string }
  | { k: 'line'; x: number; y: number; w: number; thick: number; colour: string; dash: boolean }
  | { k: 'image'; x: number; y: number; w: number; h: number; src: string }
export type ReceiptLayout = { w: number; h: number; roll: boolean; pages: Item[][] }
/** Width of a text in millimetres at a letter size in millimetres. */
export type Measure = (text: string, size: number, bold: boolean) => number

type Draw = (y: number, add: (i: Item) => void) => void
type Row = { h: number; draw: Draw; gap?: number; head?: Row; /** stay on one page with the next row */ keep?: boolean }
type Look = { size?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; colour?: string }
const LEAD = 1.34

export function layoutReceipt(c: ReceiptContent, s: ReceiptSettings, size: Size, measure: Measure): ReceiptLayout {
  const roll = !size.h, slip = size.w < 90
  // a fixed page gets slightly smaller letters, then closer lines, before a second page is used
  if (!roll) for (const [scale, tight] of [[1, 1], [.95, 1], [.95, .6], [.9, .5]]) { const made = attempt(c, s, size, measure, scale, slip, tight); if (made.pages.length === 1) return made }
  return attempt(c, s, size, measure, 1, slip, 1)
}

function attempt(c: ReceiptContent, s: ReceiptSettings, { w: W, h: H }: Size, measure: Measure, scale: number, slip: boolean, tight: number): ReceiptLayout {
  const roll = !H, full = W >= 180, half = W >= 125
  const M = full ? 13 : half ? 10 : !slip ? 7 : W >= 72 ? 4.5 : 5, inner = W - M * 2, right = W - M
  const base = (full ? 3.5 : half ? 3.15 : !slip ? 2.7 : W >= 72 ? 2.95 : 2.6) * scale, tiny = Math.max(2, base * .84)
  // thermal printers print black only, so tints and greys are left out on narrow paper
  const INK = slip ? '#000000' : '#221B16', GREY = slip ? '#000000' : '#655A51', BRAND = slip ? '#000000' : '#CC5803', RULE = slip ? '#000000' : '#E6D7C6', TINT = '#FFF3E0'
  const rows: Row[] = [], show = s.show

  const wrap = (text: string, size: number, bold: boolean, width: number) => {
    const out: string[] = []
    for (const para of text.replace(/[\t\r]/g, ' ').split('\n')) {
      let line = ''
      for (let word of para.split(/ +/)) {
        const next = line ? line + ' ' + word : word
        if (measure(next, size, bold) <= width) { line = next; continue }
        if (line) { out.push(line); line = '' }
        while (measure(word, size, bold) > width && [...word].length > 1) {
          const letters = [...word]; let n = letters.length - 1
          while (n > 1 && measure(letters.slice(0, n).join(''), size, bold) > width) n--
          out.push(letters.slice(0, n).join('')); word = letters.slice(n).join('')
        }
        line = word
      }
      out.push(line)
    }
    return out
  }
  const text = (add: (i: Item) => void, value: string, x: number, top: number, o: Look = {}) => {
    const size = o.size || base
    add({ k: 'text', x, y: top + size * 1.03, size, bold: !!o.bold, align: o.align || 'left', text: value, colour: o.colour || INK, width: measure(value, size, !!o.bold) })
  }
  const block = (value: string, width: number, o: Look = {}) => { const size = o.size || base, lines = wrap(value, size, !!o.bold, width); return { h: lines.length * size * LEAD, draw: (add: (i: Item) => void, x: number, top: number) => lines.forEach((l, i) => text(add, l, x, top + i * size * LEAD, o)) } }
  /** Free text, one row per line so that it can run over a page edge. */
  const paragraph = (value: string, o: Look = {}, gap = 0) => {
    const size = o.size || base, x = o.align === 'center' ? W / 2 : o.align === 'right' ? right : M
    wrap(value, size, !!o.bold, inner).forEach((l, i) => rows.push({ h: size * LEAD, gap: i ? 0 : gap, draw: (y, add) => text(add, l, x, y, o) }))
  }
  const rule = (gap: number, thick = .2, colour = RULE, dash = slip) => rows.push({ h: thick, gap, draw: (y, add) => add({ k: 'line', x: M, y: y + thick / 2, w: inner, thick, colour, dash }) })
  /** Label left, value right. A long value wraps under itself. */
  const pair = (label: string, value: string, o: Look & { labelBold?: boolean; gap?: number; from?: number; fill?: boolean } = {}) => {
    const size = o.size || base, from = o.from ?? M, pad = o.fill ? 1.6 : 0, width = right - from - pad * 2, lw = measure(label, size, !!o.labelBold)
    const one = lw + 2 + measure(value, size, !!o.bold) <= width, l = block(label, one ? width : width * .4, { ...o, bold: o.labelBold, align: 'left' }), v = block(value, one ? width : width * .57, { ...o, align: 'right' })
    const h = Math.max(l.h, v.h) + pad * 1.4
    rows.push({ h, gap: o.gap ?? size * .16, draw: (y, add) => { if (o.fill) add({ k: 'rect', x: from, y, w: right - from, h, fill: TINT }); l.draw(add, from + pad, y + pad * .7); v.draw(add, right - pad, y + pad * .7) } })
  }

  // ---- school
  const title = c.sample ? 'Sample receipt' : 'Fee receipt', address = show.address ? c.school.address : '', contact = show.contact ? c.school.contact : '', schoolId = show.schoolId ? 'School ID: ' + c.school.id : ''
  const logo = show.logo ? c.school.logo : null
  if (slip) {
    if (logo) { const lh = Math.min(15, inner * .3), lw = Math.min(inner * .6, lh * c.school.logoRatio), h = lw / c.school.logoRatio; rows.push({ h, draw: (y, add) => add({ k: 'image', x: (W - lw) / 2, y, w: lw, h, src: logo }) }) }
    paragraph(c.school.name, { size: base * 1.3, bold: true, align: 'center' }, 1.2)
    for (const t of [address, contact, schoolId]) if (t) paragraph(t, { size: tiny, align: 'center' }, .4)
    rule(1.6); paragraph(title.toUpperCase(), { bold: true, size: base * 1.08, align: 'center' }, 1); rule(1, .2)
  } else {
    const lh = full ? 20 : half ? 16 : 12, lw = logo ? Math.min(lh * c.school.logoRatio, inner * .28) : 0, h = logo ? lw / c.school.logoRatio : 0, x = M + (logo ? lw + (full ? 5 : 3.5) : 0), tw = right - x
    const parts = [block(c.school.name, tw, { size: base * (full ? 1.75 : 1.5), bold: true }), ...[address, contact, schoolId].filter(Boolean).map(t => block(t, tw, { size: tiny, colour: GREY }))]
    const textH = parts.reduce((n, p) => n + p.h + .3, 0), all = Math.max(h, textH)
    rows.push({ h: all, draw: (y, add) => { if (logo) add({ k: 'image', x: M, y: y + (all - h) / 2, w: lw, h, src: logo }); let t = y + (all - textH) / 2; for (const p of parts) { p.draw(add, x, t); t += p.h + .3 } } })
    rule(full ? 4 : 2.6, .7, BRAND, false)
    const ts = base * (full ? 1.4 : 1.25), number = 'No. ' + c.number, year = show.academicYear ? 'Academic year ' + c.academicYear : '', side = measure(title, ts, true) + 5 + measure(number, base * 1.1, true) <= inner
    rows.push({ h: ts * LEAD + (side ? 0 : base * LEAD * 1.1), gap: full ? 4 : 2.6, draw: (y, add) => { text(add, title, M, y, { size: ts, bold: true, colour: BRAND }); if (side) text(add, number, right, y + (ts - base * 1.1), { size: base * 1.1, bold: true, align: 'right' }); else text(add, number, M, y + ts * LEAD, { size: base * 1.1, bold: true }) } })
    if (year) rows.push({ h: tiny * LEAD, draw: (y, add) => text(add, year, M, y, { size: tiny, colour: GREY }) })
  }

  // ---- student and payment
  const facts: [string, string][] = [
    ...(slip ? [['Receipt no.', c.number], ...(show.academicYear ? [['Academic year', c.academicYear]] : [])] as [string, string][] : []),
    ['Student', c.student], ...(show.admissionNo ? [['Admission no.', c.admissionNo]] : []) as [string, string][], ...(show.classSection ? [[slip ? 'Class' : 'Standard and section', c.classSection]] : []) as [string, string][],
    ...(show.parent ? [['Parent or guardian', c.parent]] : []) as [string, string][],
    [slip ? 'Paid on' : 'Payment date', c.paidOn], ['Recorded on', c.recordedOn], ...(show.method ? [[slip ? 'Paid by' : 'Payment method', c.method]] : []) as [string, string][],
    ...(show.reference ? [[slip ? 'Reference' : 'Transaction reference', c.reference]] : []) as [string, string][], ...(show.receivedBy && !show.signature ? [['Received by', c.receivedBy]] : []) as [string, string][],
  ].filter(f => f[1]) as [string, string][]
  if (slip) facts.forEach(([l, v], i) => pair(l, v, { bold: l === 'Student' || l === 'Receipt no.', gap: i ? undefined : 1.2 }))
  else {
    const cols = full || tight < 1 ? 3 : 2, cw = (inner - (cols - 1) * 4) / cols
    for (let i = 0; i < facts.length; i += cols) {
      const cells = facts.slice(i, i + cols).map(([l, v]) => ({ l, v: block(v, cw, { bold: true }) })), h = tiny * LEAD + Math.max(...cells.map(x => x.v.h))
      rows.push({ h, gap: i ? base * .75 : base * 1.1, draw: (y, add) => cells.forEach((x, n) => { const left = M + n * (cw + 4); text(add, x.l, left, y, { size: tiny, colour: GREY }); x.v.draw(add, left, y + tiny * LEAD) }) })
    }
  }

  // ---- fees: a table where it fits, otherwise two lines for each fee
  if (show.breakdown) feeRows()
  else { if (slip) rule(1.4); paragraph(c.lines.length > 1 ? 'Fee categories' : 'Fee category', { size: tiny, colour: GREY }, slip ? 1 : base); paragraph(c.lines.map(l => l.name).join(', '), { bold: true }) }

  function feeRows() {
    type Col = { head: string; of: (l: ReceiptContent['lines'][0]) => string }
    const m = (n: number | null) => n === null ? '' : money(n), off = c.lines.some(l => l.discount > 0), known = c.lines.every(l => l.due !== null)
    const paid: Col = { head: 'Paid', of: l => m(l.paid) }, balance: Col[] = show.balance && known ? [{ head: 'Balance', of: l => m(l.balance) }] : [], due: Col[] = known ? [{ head: 'Amount', of: l => m(l.due) }] : [], discount: Col[] = off ? [{ head: 'Discount', of: l => l.discount ? m(l.discount) : '–' }] : []
    const pad = full ? 2.2 : 1.6, widthOf = (col: Col) => Math.max(measure(col.head, tiny, true), ...c.lines.map(l => measure(col.of(l), base, true))) + pad * 2
    const fits = slip ? null : [[...due, ...discount, ...(off && known ? [{ head: 'Payable', of: (l: ReceiptContent['lines'][0]) => m(l.payable) }] : []), paid, ...balance], [...due, ...discount, paid, ...balance]].map(cols => ({ cols, widths: cols.map(widthOf) })).find(t => inner - t.widths.reduce((a, b) => a + b, 0) >= inner * .34)
    if (fits) {
      const { cols, widths } = fits, name = inner - widths.reduce((a, b) => a + b, 0), at = widths.map((_, i) => right - widths.slice(i + 1).reduce((a, b) => a + b, 0) - pad), hh = tiny * LEAD + pad * 1.3
      const head: Row = { h: hh, gap: base * 1.5, keep: true, draw: (y, add) => { add({ k: 'rect', x: M, y, w: inner, h: hh, fill: TINT }); text(add, 'Fee category', M + pad, y + pad * .65, { size: tiny, bold: true }); cols.forEach((col, i) => text(add, col.head, at[i], y + pad * .65, { size: tiny, bold: true, align: 'right' })) } }
      rows.push(head)
      for (const l of c.lines) {
        const n = block(l.name, name - pad * 2), h = n.h + pad * 1.4
        rows.push({ h, head, draw: (y, add) => { n.draw(add, M + pad, y + pad * .7); cols.forEach((col, i) => text(add, col.of(l), at[i], y + pad * .7, { align: 'right', bold: col === paid })); add({ k: 'line', x: M, y: y + h, w: inner, thick: .2, colour: RULE, dash: false }) } })
      }
      return
    }
    if (slip) rule(1.4)
    const line = slip ? base : tiny, head: Row = { h: line * LEAD + (slip ? 0 : 1.6), gap: slip ? 1 : base * 1.3, keep: true, draw: (y, add) => { if (!slip) add({ k: 'rect', x: M, y, w: inner, h: line * LEAD + 1.6, fill: TINT }); const t = y + (slip ? 0 : .8), p = slip ? 0 : 1.4; text(add, 'Fee category', M + p, t, { size: line, bold: true }); text(add, 'Paid', right - p, t, { size: line, bold: true, align: 'right' }) } }
    rows.push(head)
    for (const l of c.lines) {
      const p = slip ? 0 : 1.4, amount = m(l.paid), aw = measure(amount, base, true), n = block(l.name, inner - p * 2 - aw - 2.5)
      const more = [known && 'Amount ' + m(l.due), l.discount > 0 && 'Discount ' + m(l.discount), show.balance && known && 'Balance ' + m(l.balance)].filter(Boolean).join(' · ')
      const d = more ? block(more.replace(/ (?=₹)/g, '\u00a0'), inner - p * 2, { size: tiny, colour: GREY }) : null, h = n.h + (d ? d.h : 0) + (slip ? 0 : 1.6)
      rows.push({ h, gap: slip ? .9 : 0, head, draw: (y, add) => { const t = y + (slip ? 0 : .8); n.draw(add, M + p, t); text(add, amount, right - p, t, { bold: true, align: 'right' }); d?.draw(add, M + p, t + n.h); if (!slip) add({ k: 'line', x: M, y: y + h, w: inner, thick: .2, colour: RULE, dash: false }) } })
    }
  }

  // ---- totals
  if (slip) rule(1.4)
  const from = full ? M + inner * .52 : half ? M + inner * .42 : M, total = (l: string, v: string, o: Parameters<typeof pair>[2] = {}) => pair(l, v, { from, ...o }), many = c.discount > 0 || c.lines.length > 1
  if (c.due !== null && many) total('Total amount', money(c.due), { gap: slip ? 1.2 : base })
  if (c.discount > 0) { total('Discount', '− ' + money(c.discount)); if (c.due !== null) total('Payable', money(c.due - c.discount)) }
  total('Amount paid', money(c.paid), { size: base * (slip ? 1.22 : 1.25), bold: true, labelBold: true, fill: !slip, gap: slip ? 1 : base * .55 })
  if (show.balance && c.balance !== null) total(slip ? 'Pending balance' : 'Pending balance of the year', money(c.balance), { gap: slip ? .8 : base * .5 })
  if (c.approval && show.discountDetails) { if (slip) rule(1.2); paragraph('Discount for: ' + c.approval.reason, { size: tiny, colour: GREY }, slip ? 1 : base); paragraph('Recommended by ' + c.approval.by, { size: tiny, colour: GREY }) }
  if (show.notes && c.notes) paragraph('Notes: ' + c.notes, { size: tiny, colour: GREY }, slip ? 1 : base * .8)

  // ---- signatures
  if (show.signature) {
    const people = [{ role: 'Authorized signature', name: show.receivedBy && c.receivedBy ? 'Received by ' + c.receivedBy : '', image: c.signature }, ...(c.approval && show.discountDetails ? [{ role: 'Discount recommended by', name: c.approval.by, image: c.approval.signature }] : [])]
    const two = people.length === 2 && inner >= 84, sw = two ? (inner - 8) / 2 : slip ? inner : inner * .55, w = Math.min(sw, full ? 62 : 48), ih = Math.min(full ? 14 : 11, w / 3)
    const one = (p: typeof people[0], x: number, align: 'left' | 'center') => { const a = align === 'center' ? x + w / 2 : x, r = block(p.role, w, { size: tiny, bold: true, align }), n = p.name ? block(p.name, w, { size: tiny, align }) : null; return { h: ih + 1 + r.h + (n?.h || 0), draw: (y: number, add: (i: Item) => void) => { if (p.image) add({ k: 'image', x: align === 'center' ? x + (w - ih * 3) / 2 : x, y, w: ih * 3, h: ih, src: p.image }); add({ k: 'line', x, y: y + ih + .5, w, thick: .25, colour: INK, dash: false }); r.draw(add, a, y + ih + 1); n?.draw(add, a, y + ih + 1 + r.h) } } }
    const gap = slip ? 3 : base * 2
    if (two) { const a = one(people[1], M, 'left'), b = one(people[0], right - w, 'left'); rows.push({ h: Math.max(a.h, b.h), gap, draw: (y, add) => { a.draw(y, add); b.draw(y, add) } }) }
    else for (const p of people) { const b = one(p, slip ? (W - w) / 2 : right - w, slip ? 'center' : 'left'); rows.push({ h: b.h, gap, draw: b.draw }) }
  }
  if (s.footer.trim()) { if (slip) rule(2); paragraph(s.footer.trim(), { size: tiny, colour: GREY, align: 'center' }, slip ? 1 : base * 1.6) }

  // ---- pages
  const pages: Item[][] = [[]], top = roll ? 4 : M, foot = tiny * LEAD, body = rows.reduce((n, r, i) => n + r.h + (i ? (r.gap || 0) * tight : 0), 0)
  // the line for the page number is kept free only when there is more than one page
  const limit = roll ? Infinity : H - M - (top + body <= H - M ? 0 : foot)
  let y = top, fresh = true
  const put = (r: Row) => { if (!fresh) y += (r.gap || 0) * tight; r.draw(y, i => pages[pages.length - 1].push(i)); y += r.h; fresh = false }
  rows.forEach((r, i) => {
    const next = r.keep ? (rows[i + 1]?.gap || 0) * tight + (rows[i + 1]?.h || 0) : 0
    if (!fresh && y + (r.gap || 0) * tight + r.h + next > limit + .001) {
      pages.push([]); y = top; fresh = true
      const again = block('Receipt ' + c.number + ' · ' + c.student + ', continued', inner, { size: tiny, colour: GREY })
      put({ h: again.h + 1, draw: (t, add) => again.draw(add, M, t) }); if (r.head) put(r.head)
    }
    put(r)
  })
  if (pages.length > 1) pages.forEach((p, i) => text(it => p.push(it), 'Page ' + (i + 1) + ' of ' + pages.length, right, H - M - foot + foot * .2, { size: tiny, colour: GREY, align: 'right' }))
  // a roll shorter than it is wide would be turned sideways by the printer
  return { w: W, h: roll ? Math.max(Math.ceil(y + 6), W + 5) : H, roll, pages }
}
