import { xml, zip } from '../../utils/subjectExport'
import { columnName, sheetNames } from '../../utils/xlsx'
import { alignFor, cellText, orientationFor, type Cell, type SchoolDoc, type SchoolIdentity } from './types'

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', NS = 'http://schemas.openxmlformats.org/'
// eslint-disable-next-line no-control-regex
const text = (v: string) => xml(v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''))
const bytes = (data: string) => Uint8Array.from(atob(data.split(',')[1] || ''), c => c.charCodeAt(0))
/** cell styles, in the order of cellXfs below */
const S = { plain: 0, bold: 1, head: 2, body: 3, bodyCenter: 4, bodyRight: 5, strong: 6, school: 7, title: 8, small: 9, bench: 10, strongRight: 11 }
type Pic = { data: string; col: number; row: number; w: number; h: number }

/** One worksheet per section: letterhead with logo, the data as real cells (numbers stay numbers), print setup and page numbers. */
export function buildExcel(doc: SchoolDoc, school: SchoolIdentity): Blob {
  const landscape = orientationFor(doc) === 'landscape', names = sheetNames(doc.sections.map(s => s.name))
  const sheets = doc.sections.map(section => {
    const cells = new Map<number, Map<number, { v: Cell; s: number }>>(), merges: string[] = [], widths: number[] = [], heights = new Map<number, number>(), pics: Pic[] = []
    let row = 0, frozen: number | null = null, filter = ''
    const put = (r: number, c: number, v: Cell, s = 0) => { if (!cells.has(r)) cells.set(r, new Map()); cells.get(r)!.set(c, { v, s }) }
    const bodyWidth = Math.max(6, ...section.blocks.map(b => b.kind === 'table' ? b.head.length : b.kind === 'benches' ? b.cols : 6))
    const wide = (r: number, from: number, v: Cell, s: number, to = bodyWidth - 1) => { put(r, from, v, s); if (to > from) merges.push(columnName(from) + (r + 1) + ':' + columnName(to) + (r + 1)) }
    const start = school.logo ? 1 : 0, end = section.corner && bodyWidth > start + 2 ? bodyWidth - 2 : bodyWidth - 1
    if (school.logo) pics.push({ data: school.logo, col: 0, row: 0, w: 17 * Math.min(1.6, school.logoRatio), h: 17 * Math.min(1.6, school.logoRatio) / school.logoRatio })
    if (section.corner) { pics.push({ data: section.corner.image, col: Math.max(end + 1, bodyWidth - 1), row: 0, w: 27, h: 27 }) }
    wide(row, start, school.name, S.school, end); heights.set(row++, 22)
    if (school.address) wide(row++, start, school.address, S.small, end)
    if (school.contact) wide(row++, start, school.contact, S.small, end)
    wide(row, start, doc.title, S.title, end); heights.set(row++, 20)
    wide(row++, start, [doc.academicYear ? 'Academic year ' + doc.academicYear : '', section.subtitle].filter(Boolean).join('  ·  '), S.bold, end)
    if (doc.filters) wide(row++, start, doc.filters, S.small, end)
    if (section.corner) { wide(row++, start, section.corner.caption, S.small, end); while (row < 6) row++ }
    row++
    for (const b of section.blocks) {
      if (b.kind === 'text') { wide(row, 0, b.text, b.tone === 'heading' ? S.bold : S.small); heights.set(row, Math.max(15, 13 * Math.ceil(b.text.length / 95 + b.text.split('\n').length - 1))); row += 2 }
      else if (b.kind === 'banner') { wide(row, 0, b.text, S.school); heights.set(row++, 24); if (b.sub) wide(row++, 0, b.sub, S.small); row++ }
      else if (b.kind === 'image') { pics.push({ data: b.image, col: 0, row, w: b.width, h: b.height }); row += Math.ceil(b.height / 5.3) + 1; if (b.caption) wide(row++, 0, b.caption, S.small); row++ }
      else if (b.kind === 'facts') { for (const [k, v] of b.items) { if (cellText(v) === '') continue; put(row, 0, k, S.bold); wide(row++, 1, cellText(v), S.plain) } row++ }
      else if (b.kind === 'signatures') { for (const s of b.items) { if (s.image) { pics.push({ data: s.image, col: 1, row, w: 42, h: 14 }); heights.set(row, 42) } put(row, 0, s.role, S.bold); wide(row, s.image ? 3 : 1, [s.name, s.date, s.note].filter(Boolean).join(' · '), S.plain, Math.max(4, bodyWidth - 1)); row += 1 } row++ }
      else if (b.kind === 'benches') {
        if (b.front) wide(row++, 0, b.front, S.bench)
        const lines = Math.max(1, ...b.benches.map(x => x.lines.length)), longest = Math.min(44, Math.max(18, ...b.benches.flatMap(x => x.lines.map(l => l.length + 2))))
        for (let r = 0; r < b.rows; r++) { for (let c = 0; c < b.cols; c++) { const bench = b.benches.find(x => x.row === r && x.col === c), note = b.notes?.find(x => x.row === r && x.col === c); if (bench) put(row, c, [bench.label, ...bench.lines].join('\n'), S.bench); else if (note) put(row, c, note.text, S.small); widths[c] = Math.max(widths[c] || 0, longest) } heights.set(row++, 18 + lines * 15) }
        row++
      } else {
        if (b.title) wide(row++, 0, b.title, S.bold)
        const top = row
        b.head.forEach((h, c) => { put(row, c, h, S.head); widths[c] = Math.max(widths[c] || 0, Math.min(44, Math.max(h.length + 3, ...b.rows.slice(0, 500).map(r => Math.max(0, ...cellText(r[c]).split('\n').map(l => l.length)) + 2)))) })
        if (frozen === null && section.blocks.filter(x => x.kind === 'table').length === 1 && !b.grid) { frozen = row + 1; if (b.rows.length > 1) filter = 'A' + (top + 1) + ':' + columnName(b.head.length - 1) + (top + 1 + b.rows.length - (b.strong?.includes(b.rows.length - 1) ? 1 : 0)) }
        row++
        b.rows.forEach((r, i) => { b.head.forEach((_, c) => put(row, c, r[c], b.strong?.includes(i) ? (alignFor(b, c) === 'right' ? S.strongRight : S.strong) : ({ left: S.body, center: S.bodyCenter, right: S.bodyRight })[alignFor(b, c)])); const lines = Math.max(1, ...r.map((v, c) => cellText(v).split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / Math.max(8, (widths[c] || 12) - 1))), 0))); if (lines > 1) heights.set(row, lines * 14.5); row++ })
        row++
      }
    }
    const width = Math.max(bodyWidth, ...[...cells.values()].map(m => Math.max(...m.keys()) + 1))
    const body = [...cells.keys()].sort((a, b) => a - b).map(r => '<row r="' + (r + 1) + '"' + (heights.has(r) ? ' ht="' + heights.get(r) + '" customHeight="1"' : '') + '>' + [...cells.get(r)!.entries()].sort((a, b) => a[0] - b[0]).map(([c, { v, s }]) => {
      const ref = columnName(c) + (r + 1), style = s ? ' s="' + s + '"' : ''
      return v === null || v === undefined || v === '' ? '<c r="' + ref + '"' + style + '/>' : typeof v === 'number' && Number.isFinite(v) ? '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>' : '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + text(String(v)) + '</t></is></c>'
    }).join('') + '</row>').join('')
    const cols = '<cols>' + Array.from({ length: width }, (_, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.max(i === 0 && school.logo ? 16 : 10, widths[i] || 16) + '" customWidth="1"/>').join('') + '</cols>'
    const view = '<sheetViews><sheetView workbookViewId="0" showGridLines="0">' + (frozen ? '<pane ySplit="' + frozen + '" topLeftCell="A' + (frozen + 1) + '" activePane="bottomLeft" state="frozen"/>' : '') + '</sheetView></sheetViews>'
    const sheet = HEAD + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' + view + cols + '<sheetData>' + body + '</sheetData>' + (filter ? '<autoFilter ref="' + filter + '"/>' : '') + (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(m => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>' : '')
      + '<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.25" footer="0.3"/><pageSetup paperSize="' + ({ a4: 9, a5: 11, a3: 8, letter: 1 })[doc.paper || 'a4'] + '" orientation="' + (landscape ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>' + text('&L' + (school.name + ' - ' + doc.title).replace(/&/g, '&&') + '&RPage &P of &N') + '</oddFooter></headerFooter>' + (pics.length ? '<drawing r:id="rId1"/>' : '') + '</worksheet>'
    return { sheet, pics, frozen }
  })
  const files: { name: string; content: string | Uint8Array }[] = []
  let image = 0
  sheets.forEach((s, i) => {
    files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', content: s.sheet })
    if (!s.pics.length) return
    files.push({ name: 'xl/worksheets/_rels/sheet' + (i + 1) + '.xml.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/drawing" Target="../drawings/drawing' + (i + 1) + '.xml"/></Relationships>' })
    const rels: string[] = [], anchors: string[] = []
    s.pics.forEach((p, n) => {
      image++; files.push({ name: 'xl/media/image' + image + '.png', content: bytes(p.data) })
      rels.push('<Relationship Id="rId' + (n + 1) + '" Type="' + NS + 'officeDocument/2006/relationships/image" Target="../media/image' + image + '.png"/>')
      anchors.push('<xdr:oneCellAnchor><xdr:from><xdr:col>' + p.col + '</xdr:col><xdr:colOff>40000</xdr:colOff><xdr:row>' + p.row + '</xdr:row><xdr:rowOff>30000</xdr:rowOff></xdr:from><xdr:ext cx="' + Math.round(p.w * 36000) + '" cy="' + Math.round(p.h * 36000) + '"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' + (n + 2) + '" name="Picture ' + (n + 1) + '"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId' + (n + 1) + '"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>')
    })
    files.push({ name: 'xl/drawings/drawing' + (i + 1) + '.xml', content: HEAD + '<xdr:wsDr xmlns:xdr="' + NS + 'drawingml/2006/spreadsheetDrawing" xmlns:a="' + NS + 'drawingml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships">' + anchors.join('') + '</xdr:wsDr>' })
    files.push({ name: 'xl/drawings/_rels/drawing' + (i + 1) + '.xml.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships">' + rels.join('') + '</Relationships>' })
  })
  const border = '<border><left style="thin"><color rgb="FFBEC4CC"/></left><right style="thin"><color rgb="FFBEC4CC"/></right><top style="thin"><color rgb="FFBEC4CC"/></top><bottom style="thin"><color rgb="FFBEC4CC"/></bottom><diagonal/></border>'
  const xf = (font: number, fill: number, edge: number, h: string) => '<xf numFmtId="0" fontId="' + font + '" fillId="' + fill + '" borderId="' + edge + '" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="' + h + '" vertical="center" wrapText="1"/></xf>'
  const definedNames = sheets.map((s, i) => s.frozen ? '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">\'' + text(names[i].replace(/'/g, "''")) + '\'!$' + s.frozen + ':$' + s.frozen + '</definedName>' : '').join('')
  return zip([
    { name: '[Content_Types].xml', content: HEAD + '<Types xmlns="' + NS + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' + (s.pics.length ? '<Override PartName="/xl/drawings/drawing' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '')).join('') + '</Types>' },
    { name: '_rels/.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: HEAD + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets>' + names.map((n, i) => '<sheet name="' + text(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' + (definedNames ? '<definedNames>' + definedNames + '</definedNames>' : '') + '</workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships">' + sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + NS + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', content: HEAD + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main"><fonts count="5"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font><font><b/><sz val="13"/><color rgb="FFB45309"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF5A626A"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDF0D8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF6F7F9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + border + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="12">'
      + xf(0, 0, 0, 'left') + xf(1, 0, 0, 'left') + xf(1, 2, 1, 'center') + xf(0, 0, 1, 'left') + xf(0, 0, 1, 'center') + xf(0, 0, 1, 'right') + xf(1, 3, 1, 'left') + xf(2, 0, 0, 'left') + xf(3, 0, 0, 'left') + xf(4, 0, 0, 'left') + xf(0, 0, 1, 'center') + xf(1, 3, 1, 'right') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    ...files,
  ])
}
