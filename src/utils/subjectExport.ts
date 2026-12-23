// Dependency-free exporters for the Subject Management page: PDF, DOCX and XLSX.
// Each document carries the school name, academic year, and per standard / group the subject list.

export type ExportSubjectRow = {
  standard: string
  group: string
  subject: string
  code: string
  category: string
  type: string
  status: string
}
export type ExportMeta = { schoolName: string; academicYear: string; scope: string }
export type ExportFormat = 'pdf' | 'docx' | 'xlsx'

const encoder = new TextEncoder()

/* ---------- tiny ZIP writer (stored, no compression) ---------- */
const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
export const zip = (files: { name: string; content: string | Uint8Array }[]) => {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const data = typeof file.content === 'string' ? encoder.encode(file.content) : file.content
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true)
    local.setUint16(8, 0, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, data)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, 20, true)
    dir.setUint16(6, 20, true)
    dir.setUint16(8, 0x0800, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, data.length, true)
    dir.setUint32(24, data.length, true)
    dir.setUint16(28, name.length, true)
    dir.setUint32(42, offset, true)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + data.length
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[])
}

export const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Rows grouped by "Standard" or "Standard · Group", in the order they arrive. */
export const groupRows = (rows: ExportSubjectRow[]) => {
  const map = new Map<string, { standard: string; group: string; rows: ExportSubjectRow[] }>()
  for (const row of rows) {
    const key = row.standard + '|' + row.group
    if (!map.has(key)) map.set(key, { standard: row.standard, group: row.group, rows: [] })
    map.get(key)!.rows.push(row)
  }
  return [...map.values()]
}

/* ---------- XLSX ---------- */
const columnLetter = (index: number) => String.fromCharCode(65 + index)
const buildXlsx = (rows: ExportSubjectRow[], meta: ExportMeta) => {
  const header = ['Standard', 'Group', 'Subject', 'Subject code', 'Category', 'Type', 'Status']
  const sheetRows: { cells: string[]; bold?: boolean }[] = [
    { cells: [meta.schoolName || 'School'], bold: true },
    { cells: ['Academic year', meta.academicYear] },
    { cells: ['Export', meta.scope] },
    { cells: [] },
    { cells: header, bold: true },
    ...rows.map(r => ({ cells: [r.standard, r.group || 'All groups', r.subject, r.code, r.category, r.type, r.status] })),
  ]
  const body = sheetRows
    .map((row, i) => '<row r="' + (i + 1) + '">' + row.cells.map((value, c) => '<c r="' + columnLetter(c) + (i + 1) + '" t="inlineStr"' + (row.bold ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xml(value) + '</t></is></c>').join('') + '</row>')
    .join('')
  const widths = [16, 16, 30, 14, 16, 16, 10]
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + body + '</sheetData></worksheet>'
  return zip([
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Subjects" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', content: sheet },
  ])
}

/* ---------- DOCX ---------- */
const buildDocx = (rows: ExportSubjectRow[], meta: ExportMeta) => {
  const run = (text: string, opts: { bold?: boolean; size?: number } = {}) => '<w:r><w:rPr>' + (opts.bold ? '<w:b/>' : '') + (opts.size ? '<w:sz w:val="' + opts.size + '"/>' : '') + '</w:rPr><w:t xml:space="preserve">' + xml(text) + '</w:t></w:r>'
  const para = (content: string, spacingAfter = 120) => '<w:p><w:pPr><w:spacing w:after="' + spacingAfter + '"/></w:pPr>' + content + '</w:p>'
  const cell = (text: string, width: number, bold = false) => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (bold ? '<w:shd w:val="clear" w:color="auto" w:fill="EEEEEE"/>' : '') + '</w:tcPr>' + para(run(text, { bold, size: 20 }), 0) + '</w:tc>'
  const widths = [600, 3400, 1500, 1900, 1700]
  const border = '<w:top w:val="single" w:sz="4" w:color="999999"/><w:left w:val="single" w:sz="4" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:color="999999"/><w:right w:val="single" w:sz="4" w:color="999999"/><w:insideH w:val="single" w:sz="4" w:color="999999"/><w:insideV w:val="single" w:sz="4" w:color="999999"/>'
  const sections = groupRows(rows).map(section => {
    const title = section.standard + (section.group ? ' · ' + section.group : '')
    const tableRows = ['<w:tr><w:trPr><w:tblHeader/></w:trPr>' + ['#', 'Subject', 'Code', 'Category', 'Type'].map((h, i) => cell(h, widths[i], true)).join('') + '</w:tr>',
      ...section.rows.map((r, i) => '<w:tr>' + [String(i + 1), r.subject, r.code || '—', r.category, r.type].map((v, c) => cell(v, widths[c])).join('') + '</w:tr>')]
    return para(run(title, { bold: true, size: 24 }), 80) + para(run('Standard: ' + section.standard + (section.group ? '   Group: ' + section.group : '') + '   Subjects: ' + section.rows.length, { size: 18 }), 80) +
      '<w:tbl><w:tblPr><w:tblW w:w="9100" w:type="dxa"/><w:tblBorders>' + border + '</w:tblBorders></w:tblPr><w:tblGrid>' + widths.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>' + tableRows.join('') + '</w:tbl>' + para('', 240)
  }).join('')
  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    para(run(meta.schoolName || 'School', { bold: true, size: 32 }), 40) +
    para(run('Subject list · Academic year ' + meta.academicYear, { size: 22 }), 40) +
    para(run(meta.scope, { size: 18 }), 240) +
    (sections || para(run('No subjects match this export.'))) +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'
  return zip([
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', content: document },
  ])
}

/* ---------- PDF (A4, Helvetica, plain text table) ---------- */
const pdfText = (value: string) => value.replace(/·/g, '-').replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max - 1) + '.' : value)
const buildPdf = (rows: ExportSubjectRow[], meta: ExportMeta) => {
  const pages: string[] = []
  let ops: string[] = []
  let y = 0
  const text = (x: number, yy: number, value: string, size = 10, bold = false) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x + ' ' + yy + ' Td (' + pdfText(value) + ') Tj ET')
  const line = (yy: number) => ops.push('0.6 G 0.5 w 48 ' + yy + ' m 547 ' + yy + ' l S')
  const columns = [{ x: 52, label: '#', max: 4 }, { x: 76, label: 'Subject', max: 40 }, { x: 300, label: 'Code', max: 14 }, { x: 380, label: 'Category', max: 16 }, { x: 470, label: 'Type', max: 16 }]
  const newPage = () => {
    if (ops.length) pages.push(ops.join('\n'))
    ops = []
    text(48, 800, meta.schoolName || 'School', 15, true)
    text(48, 782, 'Subject list - Academic year ' + meta.academicYear, 10)
    text(48, 768, clip(meta.scope, 95), 8)
    line(760)
    y = 740
  }
  const tableHeader = () => {
    columns.forEach(c => text(c.x, y, c.label, 9, true))
    y -= 6
    line(y)
    y -= 13
  }
  newPage()
  const sections = groupRows(rows)
  if (!sections.length) text(48, y, 'No subjects match this export.', 10)
  for (const section of sections) {
    if (y < 120) newPage()
    text(48, y, section.standard + (section.group ? ' - ' + section.group : ''), 12, true)
    y -= 14
    text(48, y, 'Standard: ' + section.standard + (section.group ? '    Group: ' + section.group : '') + '    Subjects: ' + section.rows.length, 8)
    y -= 16
    tableHeader()
    section.rows.forEach((r, i) => {
      if (y < 60) {
        newPage()
        text(48, y, section.standard + (section.group ? ' - ' + section.group : '') + ' (continued)', 11, true)
        y -= 18
        tableHeader()
      }
      const values = [String(i + 1), r.subject, r.code || '-', r.category, r.type]
      columns.forEach((c, ci) => text(c.x, y, clip(values[ci], c.max), 9))
      y -= 15
    })
    y -= 14
  }
  pages.push(ops.join('\n'))
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 5 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = '<< /Type /Pages /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>'
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  pages.forEach((content, i) => {
    const pageId = pageIds[i]
    const footer = '\nBT /F1 8 Tf 48 30 Td (' + pdfText('Page ' + (i + 1) + ' of ' + pages.length + '  -  Generated by Acadamix') + ') Tj ET'
    const stream = content + footer
    objects[pageId] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (pageId + 1) + ' 0 R >>'
    objects[pageId + 1] = '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length
    out += id + ' 0 obj\n' + objects[id] + '\nendobj\n'
  }
  const xref = out.length
  out += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF'
  return new Blob([out], { type: 'application/pdf' })
}

export const exportSubjects = (format: ExportFormat, rows: ExportSubjectRow[], meta: ExportMeta, filename: string) => {
  const blob = format === 'pdf' ? buildPdf(rows, meta) : format === 'docx' ? buildDocx(rows, meta) : buildXlsx(rows, meta)
  const typed = format === 'pdf' ? blob : new Blob([blob], { type: format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(typed)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename + '.' + format
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
