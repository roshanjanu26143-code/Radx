import { alignFor, cellText, columnShares, orientationFor, type Block, type SchoolDoc, type SchoolIdentity, type TableBlock } from './types'

type Pdf = import('jspdf').jsPDF
const INK: [number, number, number] = [24, 27, 31], GREY: [number, number, number] = [90, 98, 106], LINE: [number, number, number] = [190, 196, 204], TINT: [number, number, number] = [253, 240, 216], AMBER: [number, number, number] = [180, 83, 9]
const FONT = '"Noto Sans","Noto Sans Tamil","Noto Sans Devanagari",system-ui,sans-serif'
/** The built-in PDF fonts hold Western letters only; everything else is drawn as a sharp picture so Tamil or Hindi names stay correct. */
const plain = (s: string) => s.replace(/₹(?=\s*-?\d)\s*/g, 'Rs. ').replace(/₹/g, 'Rs.').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/→/g, '-').replace(/\u00a0/g, ' ')
const needsPicture = (s: string) => /[^\u0000-\u00ff\u2013\u2014\u2022\u2026]/.test(plain(s))

function textPicture(text: string, widthMm: number, ptSize: number, bold: boolean, align: 'left' | 'center' | 'right', colour = '#181b1f') {
  const px = 12, k = ptSize * 0.3528 * px, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!
  const font = (bold ? '700 ' : '400 ') + k + 'px ' + FONT
  ctx.font = font
  const lines: string[] = [], maxW = widthMm * px
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) { const next = line ? line + ' ' + word : word; if (line && ctx.measureText(next).width > maxW) { lines.push(line); line = word } else line = next }
    lines.push(line)
  }
  canvas.width = Math.ceil(maxW); canvas.height = Math.ceil(lines.length * k * 1.28)
  ctx.font = font; ctx.fillStyle = colour; ctx.textBaseline = 'top'; ctx.textAlign = align
  const x = align === 'left' ? 0 : align === 'right' ? canvas.width : canvas.width / 2
  lines.forEach((l, i) => ctx.fillText(l, x, i * k * 1.28, canvas.width))
  return { data: canvas.toDataURL('image/png'), w: widthMm, h: canvas.height / px }
}

export async function buildPdf(doc: SchoolDoc, school: SchoolIdentity): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const orientation = orientationFor(doc), pdf: Pdf = new jsPDF({ orientation, unit: 'mm', format: doc.paper || 'a4', compress: true })
  pdf.setProperties({ title: doc.title, author: school.name, creator: 'RADX Acadamix' })
  const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), small = Math.min(W, H) < 180
  const M = small ? 8 : 12, inner = W - M * 2, bottom = H - 14
  let y = M

  const write = (text: string, x: number, top: number, o: { size?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; width?: number; colour?: [number, number, number] } = {}) => {
    const size = o.size || 9, align = o.align || 'left', width = o.width || inner, colour = o.colour || INK, value = plain(text)
    if (needsPicture(value)) {
      const pic = textPicture(value, width, size, !!o.bold, align, `rgb(${colour.join(',')})`)
      pdf.addImage(pic.data, 'PNG', align === 'left' ? x : align === 'right' ? x - width : x - width / 2, top, pic.w, pic.h, undefined, 'FAST')
      return pic.h
    }
    pdf.setFont('helvetica', o.bold ? 'bold' : 'normal'); pdf.setFontSize(size); pdf.setTextColor(...colour)
    const lines = pdf.splitTextToSize(value, width) as string[], step = size * 0.3528 * 1.25
    pdf.text(lines, x, top + size * 0.3528 * 0.95, { align, lineHeightFactor: 1.25 })
    return lines.length * step
  }
  const measure = (text: string, size: number, width: number, bold = false) => {
    if (needsPicture(text)) return textPicture(plain(text), width, size, bold, 'left').h
    pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size)
    return (pdf.splitTextToSize(plain(text), width) as string[]).length * size * 0.3528 * 1.25
  }

  const header = (corner?: { image: string; caption: string }, subtitle?: string) => {
    y = M
    const logoH = small ? 13 : 18, logoW = school.logo ? Math.min(30, logoH * school.logoRatio) : 0, qr = corner ? (small ? 22 : 27) : 0
    if (school.logo) pdf.addImage(school.logo, 'PNG', M, y, logoW, logoW / school.logoRatio, 'logo', 'FAST')
    const left = M + (logoW ? logoW + 4 : 0), width = W - M - left - (qr ? qr + 5 : 0)
    let ty = y
    ty += write(school.name, left, ty, { size: small ? 13 : 16, bold: true, width })
    if (school.address) ty += write(school.address, left, ty + 0.4, { size: small ? 7.5 : 8.5, colour: GREY, width }) + 0.4
    if (school.contact) ty += write(school.contact, left, ty + 0.2, { size: small ? 7.5 : 8.5, colour: GREY, width }) + 0.2
    if (corner) {
      pdf.addImage(corner.image, 'PNG', W - M - qr, y, qr, qr, undefined, 'FAST')
      const h = write(corner.caption, W - M - qr / 2, y + qr + 0.6, { size: 6.5, align: 'center', width: qr + 8, colour: GREY })
      ty = Math.max(ty, y + qr + 0.6 + h)
    }
    y = Math.max(ty, y + (logoW ? logoW / school.logoRatio : 0)) + 2
    pdf.setDrawColor(...AMBER); pdf.setLineWidth(0.6); pdf.line(M, y, W - M, y); y += 2.5
    const yearText = doc.academicYear ? 'Academic year ' + doc.academicYear : ''
    const titleH = write(doc.title, M, y, { size: small ? 11 : 13, bold: true, width: inner - (yearText ? 50 : 0) })
    if (yearText) write(yearText, W - M, y + 0.7, { size: 9, bold: true, align: 'right', width: 50 })
    y += titleH + 0.5
    if (subtitle) y += write(subtitle, M, y, { size: 10, bold: true, colour: AMBER }) + 0.4
    if (doc.filters) y += write(doc.filters, M, y, { size: 8, colour: GREY }) + 0.4
    y += 2.5
  }
  const newPage = () => { pdf.addPage(doc.paper || 'a4', orientation); y = M + 2 }
  const need = (h: number) => { if (y + h > bottom && y > M + 4) newPage() }

  const table = (t: TableBlock) => {
    if (t.title) { need(16); y += write(t.title, M, y, { size: 10.5, bold: true }) + 1.2 }
    const size = t.grid ? (t.head.length > 9 ? 6.8 : 7.8) : t.head.length > 11 ? 6.8 : t.head.length > 8 ? 7.6 : 8.6
    const shares = columnShares(t), pad = t.grid ? 1.3 : 1.6
    autoTable(pdf, {
      startY: y, margin: { left: M, right: M, top: M + 2, bottom: 16 }, tableWidth: inner, theme: 'grid', rowPageBreak: 'avoid', showHead: 'everyPage',
      head: [t.head.map(plain)], body: t.rows.map(r => t.head.map((_, c) => plain(cellText(r[c])))),
      styles: { font: 'helvetica', fontSize: size, cellPadding: pad, overflow: 'linebreak', lineColor: LINE, lineWidth: 0.2, textColor: INK, valign: 'middle', ...(t.grid ? { minCellHeight: 12 } : {}) },
      headStyles: { fillColor: TINT, textColor: INK, fontStyle: 'bold', valign: 'middle' },
      columnStyles: Object.fromEntries(shares.map((s, c) => [c, { cellWidth: s * inner, halign: alignFor(t, c), ...(t.grid && c === 0 ? { fontStyle: 'bold' as const } : {}) }])),
      didParseCell: d => {
        if (d.section === 'head') d.cell.styles.halign = alignFor(t, d.column.index)
        if (d.section === 'body' && t.strong?.includes(d.row.index)) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [246, 247, 249] }
        const raw = d.cell.text.join('\n')
        if (needsPicture(raw)) d.cell.styles.minCellHeight = Math.max(t.grid ? 12 : 0, textPicture(raw, Math.max(4, shares[d.column.index] * inner - pad * 2), size, false, 'left').h + pad * 2)
      },
      willDrawCell: d => { const raw = d.section === 'head' ? plain(t.head[d.column.index]) : plain(cellText(t.rows[d.row.index]?.[d.column.index])); if (needsPicture(raw)) d.cell.text = [] },
      didDrawCell: d => {
        const raw = d.section === 'head' ? plain(t.head[d.column.index]) : plain(cellText(t.rows[d.row.index]?.[d.column.index]))
        if (!needsPicture(raw)) return
        const pic = textPicture(raw, d.cell.width - pad * 2, size, d.cell.styles.fontStyle === 'bold', alignFor(t, d.column.index)), k = Math.min(1, (d.cell.height - pad) / pic.h)
        pdf.addImage(pic.data, 'PNG', d.cell.x + pad, d.cell.y + (d.cell.height - pic.h * k) / 2, pic.w * k, pic.h * k, undefined, 'FAST')
      },
    })
    y = (pdf as Pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4
  }

  const benches = (b: Extract<Block, { kind: 'benches' }>, reserve = 0) => {
    if (!b.rows || !b.cols) return
    const lines = Math.max(1, ...b.benches.map(x => x.lines.length)), gap = 2, minH = Math.max(11, 5.5 + lines * 3.1)
    const w = (inner - gap * (b.cols - 1)) / b.cols
    const fit = (bottom - reserve - y - 12 - gap * b.rows) / b.rows, h = fit >= minH ? Math.min(fit, minH + 9) : minH
    if (b.front) { need(12 + h); pdf.setFillColor(...TINT); pdf.setDrawColor(...LINE); pdf.roundedRect(W / 2 - 45, y, 90, 6, 1, 1, 'FD'); write(b.front, W / 2, y + 1.4, { size: 8, bold: true, align: 'center', width: 86 }); y += 9 }
    for (let r = 0; r < b.rows; r++) {
      need(h)
      for (let c = 0; c < b.cols; c++) {
        const x = M + c * (w + gap), bench = b.benches.find(i => i.row === r && i.col === c), note = b.notes?.find(i => i.row === r && i.col === c)
        if (note && !bench) { write(note.text, x + w / 2, y + h / 2 - 1.5, { size: 7, align: 'center', width: w, colour: GREY }); continue }
        if (!bench) continue
        pdf.setDrawColor(...INK); pdf.setLineWidth(0.3); pdf.rect(x, y, w, h)
        pdf.setFillColor(...TINT); pdf.rect(x, y, w, 4.6, 'F'); pdf.rect(x, y, w, 4.6)
        write(bench.label, x + w / 2, y + 0.8, { size: 7.5, bold: true, align: 'center', width: w - 2 })
        const room = (h - 5.2) / Math.max(1, bench.lines.length); let size = Math.min(8, room / 0.3528 / 1.25)
        for (const line of bench.lines) while (size > 4.6 && measure(line, size, w - 2) > room + 0.2) size -= 0.3
        bench.lines.forEach((line, i) => { pdf.setLineWidth(0.1); if (i) { pdf.setDrawColor(...LINE); pdf.line(x, y + 4.9 + i * room, x + w, y + 4.9 + i * room) } write(line, x + 1, y + 4.9 + i * room + Math.max(0, (room - measure(line, size, w - 2)) / 2), { size, width: w - 2 }) })
      }
      y += h + gap
    }
    y += 2
  }

  const block = (b: Block, i: number, all: Block[]) => {
    if (b.kind === 'table') return table(b)
    if (b.kind === 'benches') return benches(b, all[i + 1]?.kind === 'signatures' ? 37 : 0)
    if (b.kind === 'text') { const size = b.tone === 'heading' ? 11 : b.tone === 'note' ? 7.8 : 9; need(measure(b.text, size, inner) + 3); y += write(b.text, M, y, { size, bold: b.tone === 'heading', colour: b.tone === 'note' ? GREY : INK }) + 2.5; return }
    if (b.kind === 'banner') { need(24); y += 3 + write(b.text, W / 2, y + 3, { size: small ? 30 : 44, bold: true, align: 'center' }); if (b.sub) y += write(b.sub, W / 2, y + 2, { size: small ? 11 : 15, align: 'center', colour: GREY }) + 2; y += 4; return }
    if (b.kind === 'image') {
      const k = Math.min(1, inner / b.width, (bottom - M - 12) / b.height), w = b.width * k, h = b.height * k
      need(h + 10); pdf.addImage(b.image, 'PNG', (W - w) / 2, y, w, h, undefined, 'FAST'); y += h + 2
      if (b.caption) y += write(b.caption, W / 2, y, { size: 9, align: 'center', colour: GREY }) + 2
      return
    }
    if (b.kind === 'facts') {
      const items = b.items.filter(i => cellText(i[1]) !== ''), cols = b.columns || (orientation === 'landscape' ? 4 : small ? 2 : 3), w = inner / cols
      for (let i = 0; i < items.length; i += cols) {
        const row = items.slice(i, i + cols), h = Math.max(...row.map(([, v]) => measure(cellText(v), 9.5, w - 4, true))) + 5
        need(h + 1)
        row.forEach(([label, v], c) => { write(label, M + c * w, y, { size: 7.2, colour: GREY, width: w - 3 }); write(cellText(v), M + c * w, y + 3.2, { size: 9.5, bold: true, width: w - 4 }) })
        y += h
      }
      y += 2; return
    }
    const cols = Math.min(3, b.items.length), w = inner / cols
    for (let i = 0; i < b.items.length; i += cols) {
      need(36); y += 2
      b.items.slice(i, i + cols).forEach((s, c) => {
        const x = M + c * w + 2, sw = w - 6
        if (s.image) pdf.addImage(s.image, 'PNG', x, y, Math.min(sw, 42), 14, undefined, 'FAST')
        pdf.setDrawColor(...INK); pdf.setLineWidth(0.3); pdf.line(x, y + 15, x + sw, y + 15)
        let ty = y + 16; ty += write(s.role, x, ty, { size: 8.5, bold: true, width: sw }); if (s.name) ty += write(s.name, x, ty, { size: 8.5, width: sw }); if (s.date) ty += write('Date: ' + s.date, x, ty, { size: 7.5, colour: GREY, width: sw }); if (s.note) write(s.note, x, ty, { size: 7.5, colour: GREY, width: sw })
      })
      y += 34
    }
  }

  doc.sections.forEach((s, i) => { if (i) pdf.addPage(doc.paper || 'a4', orientation); header(s.corner, s.subtitle); s.blocks.forEach(block) })
  const pages = pdf.getNumberOfPages(), stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  for (let p = 1; p <= pages; p++) {
    pdf.setPage(p); pdf.setDrawColor(...LINE); pdf.setLineWidth(0.2); pdf.line(M, H - 11, W - M, H - 11)
    write(school.name + ' · ' + doc.title, M, H - 9.5, { size: 7, colour: GREY, width: inner * 0.5 })
    write('Printed ' + stamp + '   Page ' + p + ' of ' + pages, W - M, H - 9.5, { size: 7, colour: GREY, align: 'right', width: inner * 0.48 })
  }
  return pdf.output('blob')
}
