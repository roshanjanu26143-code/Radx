// Every paper size with short and very long receipts: nothing may leave the page, overlap or get lost.
import { readFileSync } from 'node:fs'
import { jsPDF } from 'jspdf'
import type { ReceiptContent } from '../src/features/fees/receipt/content'
import { layoutReceipt, type Item, type Measure } from '../src/features/fees/receipt/layout'
import { cleanPaper, cleanSettings, DEFAULTS, FIELDS, paperSize, type FieldId, type PaperId } from '../src/features/fees/receipt/settings'

const pdf = new jsPDF({ unit: 'mm' }), dir = 'src/features/fees/receipt/fonts/NotoSans-'
for (const [file, style] of [['Regular', 'normal'], ['Bold', 'bold']]) { pdf.addFileToVFS(style, readFileSync(dir + file + '.ttf').toString('base64')); pdf.addFont(style, 'R', style) }
const measure: Measure = (t, size, bold) => { pdf.setFont('R', bold ? 'bold' : 'normal'); return pdf.getStringUnitWidth(t) * size }
let checks = 0, failed = 0
const ok = (v: boolean, what: string) => { checks++; if (!v) { failed++; console.log('FAIL', what) } }

const line = (name: string, due: number, discount: number, paid: number) => ({ name, due, discount, payable: due - discount, paid, balance: due - discount - paid })
const make = (lines: ReceiptContent['lines'], more: Partial<ReceiptContent> = {}): ReceiptContent => {
  const sum = (f: (l: typeof lines[0]) => number) => lines.reduce((n, l) => n + f(l), 0), discount = sum(l => l.discount)
  return { number: 'RCT-2627-000123', school: { id: 'RDX-SCH-0001', name: 'Green Valley School', address: '12 Lake Road, Salem, Tamil Nadu - 636001', contact: 'Phone: +91 98765 43210 · Email: office@school.example', logo: 'logo', logoRatio: 1 }, student: 'Asha K', admissionNo: 'STU-GVS-00012', classSection: 'Standard 5 A', parent: 'Kumar R (Father)', academicYear: '2026-27', paidOn: '24 Dec 2026, 2:10 pm', recordedOn: '', method: 'UPI', reference: 'UPI402918374655', notes: '', receivedBy: 'Mala S', signature: 'sig', lines, due: sum(l => l.due!), discount, paid: sum(l => l.paid), balance: 1000, approval: discount ? { reason: 'Sibling concession', by: 'Teacher One', signature: 'sig2' } : null, ...more }
}
const cases: [string, ReceiptContent][] = [
  ['short', make([line('Tuition fee', 10000, 0, 9000)])],
  ['discount', make([line('Tuition fee', 125000.5, 5000, 120000.5), line('Transport fee', 8000, 0, 7000)])],
  ['long names', make([line('Laboratory, computer and smart classroom maintenance contribution for the year', 100000, 100, 99900)], { student: 'Venkatanarasimharajuvaripeta Subramaniam Chandrasekhara Ananthapadmanabhan Iyer', parent: 'Subramaniam Venkatanarasimharajuvaripeta Krishnamoorthy (Father)', reference: 'NEFTX'.repeat(16), notes: 'Paid in two parts. '.repeat(24).trim(), receivedBy: 'Lakshmi Narayanan Balasubramanian Venkataraghavan', school: { id: 'RDX', name: 'Sri Ramakrishna Vivekananda Matriculation Higher Secondary School and Junior College', address: 'Plot 118 and 119, Second Cross Street, Venkateswara Nagar Extension, Near the Old Bus Stand, Coimbatore, Tamil Nadu - 641001', contact: 'Phone: +91 98765 43210 · Email: administration.office@ramakrishnaschools.example', logo: 'logo', logoRatio: 2.4 } })],
  ['twenty fees', make(Array.from({ length: 20 }, (_, i) => line('Fee number ' + (i + 1) + ' of the academic year', 9999999.99, i % 3 ? 0 : 1000.25, 9998000)))],
  ['old payment', make([{ name: 'Tuition fee', due: null, discount: 0, payable: null, paid: 5000, balance: null }], { due: null, balance: null, discount: 0, paid: 5000, receivedBy: '', signature: null, parent: '' })],
]
const papers = [...(['a4', 'a5', 'a6', 't80', 't58'] as PaperId[]).map(id => ({ ...DEFAULTS.paper, id })), ...[[48, 80], [70, 100], [100, 150], [90, 80], [210, 99], [300, 420]].map(([w, h]) => ({ id: 'custom' as const, custom: { w, h } }))]
const none = Object.fromEntries(Object.keys(FIELDS).map(f => [f, false])) as Record<FieldId, boolean>

for (const [name, c] of cases) for (const paper of papers) for (const s of [DEFAULTS, { ...DEFAULTS, show: none }, { ...DEFAULTS, show: { ...DEFAULTS.show, schoolId: true, breakdown: false }, footer: 'Fees once paid are not returned. '.repeat(6) }]) {
  const size = paperSize(paper), l = layoutReceipt(c, s, size, measure), at = `${name}, ${paper.id} ${size.w}x${size.h}`, all = l.pages.flat().filter((i): i is Extract<Item, { k: 'text' }> => i.k === 'text')
  ok(l.w === size.w && (l.roll ? l.h > l.w && l.pages.length === 1 : l.h === size.h), at + ': paper size')
  for (const p of l.pages) {
    const texts = p.filter((i): i is Extract<Item, { k: 'text' }> => i.k === 'text').map(i => ({ t: i.text, x0: i.align === 'left' ? i.x : i.align === 'right' ? i.x - i.width : i.x - i.width / 2, w: i.width, y0: i.y - i.size * .72, y1: i.y + i.size * .2 }))
    for (const t of texts) ok(t.x0 >= 3.9 && t.x0 + t.w <= l.w - 3.9 && t.y0 >= 3 && t.y1 <= l.h - 3, `${at}: "${t.t}" is inside the page`)
    for (const i of p) if (i.k !== 'text') ok(i.x >= 0 && i.x + i.w <= l.w + .01 && i.y >= 0 && i.y + ('h' in i ? i.h : 0) <= l.h, at + ': ' + i.k + ' is inside the page')
    texts.sort((a, b) => a.y0 - b.y0).forEach((a, n) => { for (const b of texts.slice(n + 1)) { if (b.y0 >= a.y1) break; ok(a.x0 + a.w <= b.x0 + .01 || b.x0 + b.w <= a.x0 + .01, `${at}: "${a.t}" and "${b.t}" do not overlap`) } })
  }
  const squash = (t: string) => t.replace(/[\s\u00a0]/g, ''), said = squash(all.map(i => i.text).join(''))
  ok(said.includes(squash(c.number)), at + ': receipt number'); ok(squash(all.filter(i => i.bold).map(i => i.text).join('')).includes(squash(c.student)), at + ': student')
  ok(all.every(i => i.size >= 1.99), at + ': letters stay readable')
  if (s.show.breakdown) ok(all.filter(i => i.text === 'Fee category').length >= 1 && (paper.id === 'a4' || l.pages.length < 30), at + ': fee table')
}
// what is always printed cannot be switched off, and bad settings fall back
const bare = layoutReceipt(cases[1][1], { ...DEFAULTS, show: none }, { w: 80, h: 0 }, measure).pages.flat().map(i => i.k === 'text' ? i.text : '').join(' ')
for (const t of ['Tuition fee', 'Amount paid', '₹1,27,000.50', '− ₹5,000', '24 Dec 2026']) ok(bare.includes(t), 'always printed: ' + t)
ok(cleanPaper({ id: 'x', custom: { w: 5, h: 9999 } }).id === 'a4' && cleanPaper({ id: 'custom', custom: { w: 5, h: 9999 } }).custom.w === 48, 'bad paper sizes are corrected')
ok(cleanSettings(null).show.logo && cleanSettings({ show: { logo: false } }).show.logo === false, 'settings are read safely')
console.log(failed ? failed + ' of ' + checks + ' checks failed' : checks + ' checks passed')
process.exit(failed ? 1 : 0)
