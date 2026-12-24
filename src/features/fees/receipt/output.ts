import { save, safeFileName } from '../../documents'
import { FAMILY, inFont, receiptFonts, STACK } from './fonts'
import type { Item, ReceiptLayout } from './layout'

const fileName = (number: string) => safeFileName('Receipt ' + number)

function paint(g: CanvasRenderingContext2D, items: Item[], pictures: Map<string, HTMLImageElement>) {
  for (const i of items) {
    if (i.k === 'rect') { g.fillStyle = i.fill; g.fillRect(i.x, i.y, i.w, i.h) }
    else if (i.k === 'line') { g.strokeStyle = i.colour; g.lineWidth = i.thick; g.setLineDash(i.dash ? [1, .8] : []); g.beginPath(); g.moveTo(i.x, i.y); g.lineTo(i.x + i.w, i.y); g.stroke() }
    else if (i.k === 'image') { const p = pictures.get(i.src); if (p) g.drawImage(p, i.x, i.y, i.w, i.h) }
    else { g.fillStyle = i.colour; g.textAlign = i.align; g.fontKerning = 'none'; g.font = `${i.bold ? 700 : 400} ${i.size}px ${STACK}`; g.fillText(i.text, i.x, i.y) }
  }
}

/** The PDF has the size of the chosen paper. Its text stays text, so it is sharp at any size and can be searched. */
export async function receiptPdf(layout: ReceiptLayout, number: string): Promise<Blob> {
  const [{ jsPDF }, fonts] = await Promise.all([import('jspdf'), receiptFonts()])
  const format: [number, number] = [layout.w, layout.h], orientation = layout.w > layout.h ? 'landscape' : 'portrait'
  const pdf = new jsPDF({ unit: 'mm', format, orientation, compress: true })
  pdf.setProperties({ title: 'Fee receipt ' + number, creator: 'RADX Acadamix' })
  for (const [style, data] of [['normal', fonts.regular], ['bold', fonts.bold]] as const) { pdf.addFileToVFS(style + '.ttf', data); pdf.addFont(style + '.ttf', FAMILY, style) }
  layout.pages.forEach((items, n) => {
    if (n) pdf.addPage(format, orientation)
    for (const i of items) {
      if (i.k === 'rect') { pdf.setFillColor(i.fill); pdf.rect(i.x, i.y, i.w, i.h, 'F') }
      else if (i.k === 'line') { pdf.setDrawColor(i.colour); pdf.setLineWidth(i.thick); pdf.setLineDashPattern(i.dash ? [1, .8] : [], 0); pdf.line(i.x, i.y, i.x + i.w, i.y) }
      else if (i.k === 'image') pdf.addImage(i.src, 'PNG', i.x, i.y, i.w, i.h, undefined, 'FAST')
      else if (inFont(i.text)) { pdf.setFont(FAMILY, i.bold ? 'bold' : 'normal'); pdf.setFontSize(i.size * 72 / 25.4); pdf.setTextColor(i.colour); pdf.text(i.text, i.x, i.y, { align: i.align }) }
      else {
        const k = 24, w = i.width + 1, h = i.size * 1.9, canvas = document.createElement('canvas'), g = canvas.getContext('2d')!, left = i.align === 'left' ? i.x - .5 : i.align === 'right' ? i.x - i.width - .5 : i.x - w / 2, top = i.y - i.size * 1.25
        canvas.width = Math.ceil(w * k); canvas.height = Math.ceil(h * k); g.scale(k, k); g.translate(-left, -top); paint(g, [i], new Map())
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', left, top, w, h, undefined, 'FAST')
      }
    }
  })
  return pdf.output('blob')
}

/** The receipt as a picture, pages under each other. */
export async function receiptPicture(layout: ReceiptLayout): Promise<Blob> {
  await receiptFonts()
  const pictures = new Map<string, HTMLImageElement>()
  await Promise.all([...new Set(layout.pages.flat().flatMap(i => i.k === 'image' ? [i.src] : []))].map(async src => { const p = new Image(); p.src = src; await p.decode(); pictures.set(src, p) }))
  const total = layout.h * layout.pages.length, k = Math.min(12, 16000 / total), canvas = document.createElement('canvas'), g = canvas.getContext('2d')!
  canvas.width = Math.round(layout.w * k); canvas.height = Math.round(total * k); g.scale(k, k); g.fillStyle = '#fff'; g.fillRect(0, 0, layout.w, total)
  for (const page of layout.pages) { paint(g, page, pictures); g.translate(0, layout.h) }
  return new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('The picture could not be made.')), 'image/png'))
}

/** A page of its own that holds the receipt and nothing else, so the app and the printer animation can never be printed with it. */
export async function printPage(layout: ReceiptLayout, number: string): Promise<string> {
  const [fonts, { createRoot }, { createElement }, { flushSync }, { default: Paper }] = await Promise.all([receiptFonts(), import('react-dom/client'), import('react'), import('react-dom'), import('./ReceiptPaper')])
  const host = document.createElement('div'), root = createRoot(host)
  flushSync(() => root.render(layout.pages.map((_, page) => createElement('section', { key: page }, createElement(Paper, { layout, page })))))
  const body = host.innerHTML
  root.unmount()
  const face = (data: string, weight: number) => `@font-face{font-family:"${FAMILY}";font-weight:${weight};src:url(data:font/ttf;base64,${data}) format("truetype")}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${fileName(number)}</title><style>${face(fonts.regular, 400)}${face(fonts.bold, 700)}
@page{size:${layout.w}mm ${layout.h}mm;margin:0}*{margin:0;padding:0}html,body{width:${layout.w}mm;background:#fff}
section{width:${layout.w}mm;height:${layout.h - .1}mm;overflow:hidden;break-after:page;break-inside:avoid}section:last-child{break-after:auto}
svg{display:block;width:${layout.w}mm;height:${layout.h}mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>${body}</body></html>`
}

let frame: HTMLIFrameElement | null = null
/** Opens the print dialog for the receipt alone. Resolves when the dialog is closed; a browser does not tell whether paper came out. */
export async function printReceipt(layout: ReceiptLayout, number: string) {
  const html = await printPage(layout, number)
  frame?.remove()
  const next = frame = document.createElement('iframe')
  next.title = 'Print receipt'; next.setAttribute('aria-hidden', 'true'); next.tabIndex = -1
  next.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none'
  next.srcdoc = html
  await new Promise<void>((done, fail) => { next.onload = () => done(); document.body.appendChild(next); window.setTimeout(() => fail(new Error('The print page did not open.')), 10_000) })
  const win = next.contentWindow, doc = next.contentDocument
  if (!win || !doc) throw new Error('The print page did not open.')
  await Promise.all([doc.fonts.load(`400 12px "${FAMILY}"`), doc.fonts.load(`700 12px "${FAMILY}"`)]); await doc.fonts.ready
  // the name of the file when "Save as PDF" is chosen in the print dialog
  const title = document.title
  document.title = fileName(number)
  try { win.focus(); win.print() } finally { document.title = title }
}

export async function downloadReceipt(layout: ReceiptLayout, number: string) { save(await receiptPdf(layout, number), fileName(number) + '.pdf') }

type Picker = (o: object) => Promise<{ name: string; createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>
const cancelled = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
/** Asks for a folder and saves a PDF or a picture there. Returns what to tell the cashier, or null when they cancelled. */
export async function saveReceipt(layout: ReceiptLayout, number: string): Promise<string | null> {
  const pick = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker
  if (!pick) { await downloadReceipt(layout, number); return 'Saved to your downloads.' }
  try {
    const file = await pick.call(window, { suggestedName: fileName(number) + '.pdf', types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }, { description: 'Picture', accept: { 'image/png': ['.png'] } }] })
    const out = await file.createWritable()
    await out.write(/\.png$/i.test(file.name) ? await receiptPicture(layout) : await receiptPdf(layout, number)); await out.close()
    return file.name + ' saved.'
  } catch (e) { if (cancelled(e)) return null; throw e }
}
/** The share window of the computer or phone. Where there is none, the picture goes to the clipboard to paste into a chat or email. */
export async function shareReceipt(layout: ReceiptLayout, number: string): Promise<string | null> {
  const file = new File([await receiptPdf(layout, number)], fileName(number) + '.pdf', { type: 'application/pdf' })
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Fee receipt ' + number }); return 'Receipt shared.' } catch (e) { if (cancelled(e)) return null }
  }
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': receiptPicture(layout) })]); return 'Receipt picture copied. Paste it into a chat or an email.' } catch { /* no clipboard for pictures here */ }
  save(file, file.name)
  return 'This computer has no share window. The PDF is in your downloads, ready to attach.'
}
