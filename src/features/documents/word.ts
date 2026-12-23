import { alignFor, cellText, columnShares, orientationFor, type Block, type SchoolDoc, type SchoolIdentity } from './types'

const bytes = (data: string) => Uint8Array.from(atob(data.split(',')[1] || ''), c => c.charCodeAt(0))
const mmPx = (mm: number) => Math.round(mm * 96 / 25.4), twip = (mm: number) => Math.round(mm * 56.7)
const PAPER = { a4: [210, 297], a5: [148, 210], a3: [297, 420], letter: [216, 279] } as const

export async function buildWord(doc: SchoolDoc, school: SchoolIdentity): Promise<Blob> {
  const D = await import('docx')
  const landscape = orientationFor(doc) === 'landscape', [pw, ph] = PAPER[doc.paper || 'a4'], pageW = landscape ? ph : pw, margin = 12, inner = pageW - margin * 2
  const align = { left: D.AlignmentType.LEFT, center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT }
  const line = { style: D.BorderStyle.SINGLE, size: 4, color: 'BEC4CC' }, none = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  const noBorders = { top: none, bottom: none, left: none, right: none }, allBorders = { top: line, bottom: line, left: line, right: line }
  type Para = InstanceType<typeof D.Paragraph>; type Tab = InstanceType<typeof D.Table>
  const runs = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) => text.split('\n').map((t, i) => new D.TextRun({ text: t, bold: o.bold, size: (o.size || 9) * 2, color: o.color, font: 'Calibri', ...(i ? { break: 1 } : {}) }))
  const p = (text: string, o: { bold?: boolean; size?: number; color?: string; align?: keyof typeof align; after?: number; keep?: boolean } = {}) => new D.Paragraph({ children: runs(text, o), alignment: align[o.align || 'left'], spacing: { after: o.after ?? 40 }, keepNext: o.keep })
  const picture = (data: string, w: number, h: number) => new D.ImageRun({ type: 'png', data: bytes(data), transformation: { width: mmPx(w), height: mmPx(h) } })
  const cell = (children: Para[], width: number, o: { fill?: string; border?: boolean } = {}) => new D.TableCell({ children, width: { size: twip(width), type: D.WidthType.DXA }, borders: o.border === false ? noBorders : allBorders, verticalAlign: D.VerticalAlign.CENTER, margins: { top: 40, bottom: 40, left: 80, right: 80 }, ...(o.fill ? { shading: { fill: o.fill, type: D.ShadingType.CLEAR, color: 'auto' } } : {}) })
  const table = (widths: number[], rows: InstanceType<typeof D.TableRow>[]) => new D.Table({ rows, width: { size: twip(widths.reduce((a, n) => a + n, 0)), type: D.WidthType.DXA }, columnWidths: widths.map(twip), layout: D.TableLayoutType.FIXED })

  const headerBlock = (corner?: { image: string; caption: string }, subtitle?: string): (Para | Tab)[] => {
    const logoW = school.logo ? 24 : 0, qrW = corner ? 32 : 0, widths = [...(logoW ? [logoW] : []), inner - logoW - qrW, ...(qrW ? [qrW] : [])]
    const cells = [
      ...(school.logo ? [cell([new D.Paragraph({ children: [picture(school.logo, Math.min(20, 18 * school.logoRatio), Math.min(20, 18 * school.logoRatio) / school.logoRatio)] })], logoW, { border: false })] : []),
      cell([p(school.name, { bold: true, size: 16, after: 20 }), ...(school.address ? [p(school.address, { size: 8.5, color: '5A626A', after: 10 })] : []), ...(school.contact ? [p(school.contact, { size: 8.5, color: '5A626A', after: 10 })] : [])], inner - logoW - qrW, { border: false }),
      ...(corner ? [cell([new D.Paragraph({ children: [picture(corner.image, 27, 27)], alignment: D.AlignmentType.CENTER }), p(corner.caption, { size: 6.5, color: '5A626A', align: 'center', after: 0 })], qrW, { border: false })] : []),
    ]
    return [table(widths, [new D.TableRow({ children: cells })]),
      new D.Paragraph({ children: runs(doc.title, { bold: true, size: 13 }), border: { top: { style: D.BorderStyle.SINGLE, size: 10, color: 'B45309', space: 4 } }, spacing: { before: 80, after: 20 } }),
      ...[doc.academicYear ? 'Academic year ' + doc.academicYear : '', subtitle || ''].filter(Boolean).length ? [p([doc.academicYear ? 'Academic year ' + doc.academicYear : '', subtitle || ''].filter(Boolean).join('   ·   '), { bold: true, size: 10, color: 'B45309', after: 20 })] : [],
      ...(doc.filters ? [p(doc.filters, { size: 8, color: '5A626A' })] : []), p('', { size: 4, after: 0 })]
  }
  const block = (b: Block): (Para | Tab)[] => {
    if (b.kind === 'text') return [p(b.text, { bold: b.tone === 'heading', size: b.tone === 'heading' ? 11 : b.tone === 'note' ? 8 : 9.5, color: b.tone === 'note' ? '5A626A' : undefined, after: 100, keep: b.tone === 'heading' })]
    if (b.kind === 'banner') return [p(b.text, { bold: true, size: 40, align: 'center', after: 60 }), ...(b.sub ? [p(b.sub, { size: 14, align: 'center', color: '5A626A', after: 120 })] : [])]
    if (b.kind === 'image') { const k = Math.min(1, inner / b.width); return [new D.Paragraph({ children: [picture(b.image, b.width * k, b.height * k)], alignment: D.AlignmentType.CENTER, spacing: { after: 60 } }), ...(b.caption ? [p(b.caption, { align: 'center', color: '5A626A' })] : [])] }
    if (b.kind === 'facts') {
      const items = b.items.filter(i => cellText(i[1]) !== ''), cols = b.columns || (landscape ? 4 : 3), w = inner / cols, rows = []
      for (let i = 0; i < items.length; i += cols) rows.push(new D.TableRow({ cantSplit: true, children: Array.from({ length: cols }, (_, c) => cell(items[i + c] ? [p(items[i + c][0], { size: 7.5, color: '5A626A', after: 0 }), p(cellText(items[i + c][1]), { bold: true, size: 9.5, after: 0 })] : [p('')], w, { border: false })) }))
      return rows.length ? [table(Array(cols).fill(w), rows), p('', { size: 4 })] : []
    }
    if (b.kind === 'table') {
      const widths = columnShares(b).map(s => s * inner), size = b.head.length > 9 ? 7.5 : 8.5
      return [...(b.title ? [p(b.title, { bold: true, size: 10.5, keep: true })] : []), table(widths, [
        new D.TableRow({ tableHeader: true, cantSplit: true, children: b.head.map((h, c) => cell([p(h, { bold: true, size, align: alignFor(b, c), after: 0 })], widths[c], { fill: 'FDF0D8' })) }),
        ...b.rows.map((r, i) => new D.TableRow({ cantSplit: true, children: b.head.map((_, c) => cell([p(cellText(r[c]), { size, bold: b.strong?.includes(i) || (b.grid && c === 0), align: alignFor(b, c), after: 0 })], widths[c], b.strong?.includes(i) ? { fill: 'F6F7F9' } : {})) })),
      ]), p('', { size: 5 })]
    }
    if (b.kind === 'benches') {
      if (!b.rows || !b.cols) return []
      const w = inner / b.cols
      return [...(b.front ? [p(b.front, { bold: true, align: 'center', size: 9 })] : []), table(Array(b.cols).fill(w), Array.from({ length: b.rows }, (_, r) => new D.TableRow({ cantSplit: true, children: Array.from({ length: b.cols }, (_, c) => {
        const bench = b.benches.find(x => x.row === r && x.col === c), note = b.notes?.find(x => x.row === r && x.col === c)
        return cell(bench ? [p(bench.label, { bold: true, size: 8, align: 'center', after: 10 }), ...bench.lines.map(l => p(l, { size: 7.5, after: 0 }))] : [p(note?.text || '', { size: 7, align: 'center', color: '5A626A' })], w, { border: !!bench })
      }) }))), p('', { size: 5 })]
    }
    const cols = Math.min(3, b.items.length), w = inner / cols, rows = []
    for (let i = 0; i < b.items.length; i += cols) rows.push(new D.TableRow({ cantSplit: true, children: Array.from({ length: cols }, (_, c) => {
      const s = b.items[i + c]
      return cell(s ? [s.image ? new D.Paragraph({ children: [picture(s.image, 42, 14)] }) : p('\n\n', { size: 12, after: 0 }), new D.Paragraph({ children: runs(s.role, { bold: true, size: 8.5 }), border: { top: { style: D.BorderStyle.SINGLE, size: 4, color: '181B1F', space: 2 } }, spacing: { after: 0 } }), ...[s.name, s.date ? 'Date: ' + s.date : '', s.note].filter(Boolean).map(t => p(t!, { size: 8, after: 0 }))] : [p('')], w, { border: false })
    }) }))
    return [p('', { size: 6 }), table(Array(cols).fill(w), rows)]
  }
  const file = new D.Document({
    creator: school.name, title: doc.title, description: 'Made with RADX Acadamix',
    sections: [{
      properties: { page: { size: { width: twip(pw), height: twip(ph), orientation: landscape ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT }, margin: { top: twip(margin), bottom: twip(14), left: twip(margin), right: twip(margin), footer: twip(6) } } },
      footers: { default: new D.Footer({ children: [new D.Paragraph({ tabStops: [{ type: D.TabStopType.RIGHT, position: twip(inner) }], children: [...runs(school.name + ' · ' + doc.title, { size: 7.5, color: '5A626A' }), new D.TextRun({ size: 15, color: '5A626A', font: 'Calibri', children: ['\tPage ', D.PageNumber.CURRENT, ' of ', D.PageNumber.TOTAL_PAGES] })] })] }) },
      children: doc.sections.flatMap((s, i) => [...(i ? [new D.Paragraph({ children: [new D.PageBreak()], spacing: { after: 0 } })] : []), ...headerBlock(s.corner, s.subtitle), ...s.blocks.flatMap(block)]),
    }],
  })
  return D.Packer.toBlob(file)
}
