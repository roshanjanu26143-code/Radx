/** Reads the first sheet of an .xlsx file, or a .csv file, as rows of text. No formulas are run and nothing leaves the browser. */
export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > 5 * 1048576) throw new Error('The file is larger than 5 MB.')
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text())
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose an Excel (.xlsx) or CSV file.')
  const files = await unzip(new Uint8Array(await file.arrayBuffer()), n => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
  const name = [...files.keys()].filter(n => n.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0]
  if (!name) throw new Error('This file has no worksheet.')
  const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml'), text = (el: Element) => [...el.getElementsByTagName('t')].map(t => t.textContent || '').join('')
  const shared = files.has('xl/sharedStrings.xml') ? [...parse(files.get('xl/sharedStrings.xml')!).getElementsByTagName('si')].map(text) : []
  const rows: string[][] = []
  for (const c of parse(files.get(name)!).getElementsByTagName('c')) {
    const ref = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || ''); if (!ref) continue
    const col = [...ref[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1, row = Number(ref[2]) - 1, type = c.getAttribute('t'), v = c.getElementsByTagName('v')[0]?.textContent || ''
    if (row > 20000 || col > 200) continue
    while (rows.length <= row) rows.push([])
    rows[row][col] = type === 's' ? shared[Number(v)] || '' : type === 'inlineStr' ? text(c) : v
  }
  return rows.map(r => Array.from(r, v => v || ''))
}

async function unzip(data: Uint8Array, want: (name: string) => boolean): Promise<Map<string, string>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), out = new Map<string, string>()
  let end = data.length - 22; while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not a valid Excel file.')
  let at = view.getUint32(end + 16, true)
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), full = view.getUint32(at + 24, true), nameLength = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength))
    if (want(name)) {
      if (full > 40 * 1048576) throw new Error('This Excel file is too large.')
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true), part = data.slice(from, from + size)
      out.set(name, method === 0 ? new TextDecoder().decode(part) : await new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text())
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return out
}

function parseCsv(input: string): string[][] {
  const rows: string[][] = [[]]; let cell = '', quoted = false
  const text = input.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c }
    else if (c === '"') quoted = true
    else if (c === ',') { rows[rows.length - 1].push(cell); cell = '' }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]) }
    else if (c !== '\r') cell += c
  }
  rows[rows.length - 1].push(cell)
  return rows
}
