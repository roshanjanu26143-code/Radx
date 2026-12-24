import bold from './fonts/NotoSans-Bold.ttf?url'
import regular from './fonts/NotoSans-Regular.ttf?url'
import type { Measure } from './layout'

export const FAMILY = 'Radx Receipt'
/** The receipt font first, then the computer's own fonts for Tamil, Hindi and other scripts. */
export const STACK = `"${FAMILY}","Noto Sans","Noto Sans Tamil","Noto Sans Devanagari","Nirmala UI",system-ui,sans-serif`
/** Letters the receipt font holds. A PDF line with any other letter is placed as a sharp picture. */
export const inFont = (s: string) => /^[\u0020-\u007e\u00a0-\u017f\u2010-\u2015\u2018-\u201d\u2022\u2026\u20b9\u2212]*$/.test(s)
export type Fonts = { regular: string; bold: string; measure: Measure }

const base64 = (b: ArrayBuffer) => { const bytes = new Uint8Array(b); let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s) }
let ready: Promise<Fonts> | null = null
export function receiptFonts(): Promise<Fonts> {
  ready ??= (async () => {
    const [r, b] = await Promise.all([regular, bold].map(async url => { const res = await fetch(url); if (!res.ok) throw new Error('The receipt font could not be loaded.'); return res.arrayBuffer() }))
    for (const [data, weight] of [[r, '400'], [b, '700']] as const) document.fonts.add(await new FontFace(FAMILY, data.slice(0), { weight }).load())
    const g = document.createElement('canvas').getContext('2d')!, known = new Map<string, number>()
    g.fontKerning = 'none'
    const measure: Measure = (text, size, isBold) => {
      const key = (isBold ? 'b' : 'r') + text; let w = known.get(key)
      if (w === undefined) { g.font = `${isBold ? 700 : 400} 100px ${STACK}`; w = g.measureText(text).width / 100; if (known.size > 20000) known.clear(); known.set(key, w) }
      return w * size
    }
    return { regular: base64(r), bold: base64(b), measure }
  })()
  ready.catch(() => { ready = null })
  return ready
}
