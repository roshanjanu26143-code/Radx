// Small dependency-free Excel writer: several sheets, bold rows, column widths and a frozen, filterable header.
import {xml, zip} from './subjectExport'

export interface Sheet {
  name: string
  rows: (string | number | null | undefined)[][]
  /** 0-based index of the table header row: bold, frozen and with filter buttons */
  header?: number
  /** other bold rows (titles) */
  bold?: number[]
  widths?: number[]
  /** the cells people fill in are Text, so Excel does not turn a phone number, a date or "6-8" into something else */
  text?: boolean
  /** drop-down lists for whole columns: 0-based column and the cells that hold the choices, such as 'Lists'!$A$1:$A$9 */
  choices?: {column: number; cells: string}[]
}

export const columnName = (i: number): string => i < 26 ? String.fromCharCode(65 + i) : columnName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + i % 26)

/** Sheet names: at most 31 characters, none of []:*?/\ and unique in the workbook. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((raw, i) => {
    const base = raw.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Sheet ' + (i + 1)
    let name = base.slice(0, 31), n = 2
    while (used.has(name.toLowerCase())) { const tail = ' (' + n++ + ')'; name = base.slice(0, 31 - tail.length) + tail }
    used.add(name.toLowerCase())
    return name
  })
}

// characters XML 1.0 does not allow would make Excel refuse the file
// eslint-disable-next-line no-control-regex
const text = (v: string) => xml(v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''))
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const NS = 'http://schemas.openxmlformats.org/'

function sheetXml(s: Sheet): string {
  const width = Math.max(1, ...s.rows.map(r => r.length))
  const body = s.rows.map((row, i) => {
    const style = i === s.header ? ' s="2"' : s.bold?.includes(i) ? ' s="1"' : ''
    return '<row r="' + (i + 1) + '">' + row.map((v, c) => {
      const ref = columnName(c) + (i + 1)
      return v === null || v === undefined || v === '' ? (style ? '<c r="' + ref + '"' + style + '/>' : '') : typeof v === 'number' ? '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>' : '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + text(v) + '</t></is></c>'
    }).join('') + '</row>'
  }).join('')
  const h = s.header, top = h === undefined ? '' : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + (h + 1) + '" topLeftCell="A' + (h + 2) + '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
  const filter = h === undefined || h >= s.rows.length - 1 ? '' : '<autoFilter ref="A' + (h + 1) + ':' + columnName(s.rows[h].length - 1) + s.rows.length + '"/>'
  const cols = '<cols>' + Array.from({length: width}, (_, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (s.widths?.[i] ?? 16) + '" customWidth="1"' + (s.text ? ' style="3"' : '') + '/>').join('') + '</cols>'
  const first = (h ?? 0) + 2, choices = s.choices?.length ? '<dataValidations count="' + s.choices.length + '">' + s.choices.map(c => '<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Not in the list" error="Choose a value from the list." sqref="' + columnName(c.column) + first + ':' + columnName(c.column) + (first + 4999) + '"><formula1>' + text(c.cells) + '</formula1></dataValidation>').join('') + '</dataValidations>' : ''
  return HEAD + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main">' + top + cols + '<sheetData>' + body + '</sheetData>' + filter + choices + '<pageSetup orientation="landscape" fitToHeight="0"/></worksheet>'
}

export function buildWorkbook(sheets: Sheet[]): Blob {
  const names = sheetNames(sheets.map(s => s.name))
  return zip([
    {name: '[Content_Types].xml', content: HEAD + '<Types xmlns="' + NS + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'},
    {name: '_rels/.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name: 'xl/workbook.xml', content: HEAD + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets>' + names.map((n, i) => '<sheet name="' + text(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', content: HEAD + '<Relationships xmlns="' + NS + 'package/2006/relationships">' + sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + NS + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
    {name: 'xl/styles.xml', content: HEAD + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDE9C8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'},
    ...sheets.map((s, i) => ({name: 'xl/worksheets/sheet' + (i + 1) + '.xml', content: sheetXml(s)})),
  ])
}
