// Page planning for invigilator charts: picks orientation, scale and pagination from the room's real geometry.
// The room is never squeezed into a template: one uniform scale (no stretching), and when the benches would print
// too small to read, the room is split into page tiles instead.

import {benchPolygon, viewSize, type SeatingRoom} from './model'

export interface ChartTile { u0: number; v0: number; u1: number; v1: number; part: number; parts: number; label: string }
export interface ChartPagePlan { orientation: 'portrait' | 'landscape'; mmPerMetre: number; tiles: ChartTile[]; cropped: boolean }

/** A4 drawing area (mm) left for the chart after 10 mm margins, the page header and the legend. */
export const A4_AREA = {portrait: {w: 190, h: 228}, landscape: {w: 277, h: 152}}
/** Below this scale (1:62.5) bench text gets too small to read. */
export const MIN_MM_PER_METRE = 16
const MARGIN_M = 0.4

export interface Extent { u0: number; u1: number; v0: number; v1: number }

/** Extent of everything to draw (room walls and every bench), in chart coordinates. */
export function chartExtent(room: SeatingRoom): Extent {
  const size = viewSize(room.meta)
  let u0 = -size.w / 2, u1 = size.w / 2, v0 = -size.h / 2, v1 = size.h / 2
  for (const b of room.benches) for (const p of benchPolygon(room.meta.front, b)) { u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v) }
  return {u0: u0 - MARGIN_M, u1: u1 + MARGIN_M, v0: v0 - MARGIN_M - 0.6 /* front label strip */, v1: v1 + MARGIN_M}
}
/** Extent of the seating area only (benches plus a 1 m margin); used when the whole room does not fit one readable page. */
export function seatingExtent(room: SeatingRoom): Extent {
  if (!room.benches.length) return chartExtent(room)
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const b of room.benches) for (const p of benchPolygon(room.meta.front, b)) { u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v) }
  return {u0: u0 - 1, u1: u1 + 1, v0: v0 - 1, v1: v1 + 1}
}

function layout(e: Extent) {
  const w = e.u1 - e.u0, h = e.v1 - e.v0
  return (['landscape', 'portrait'] as const).map(orientation => {
    const area = A4_AREA[orientation]
    const fit = Math.min(area.w / w, area.h / h)
    const scale = Math.min(60, Math.max(fit, MIN_MM_PER_METRE))
    const cols = Math.max(1, Math.ceil(w * scale / area.w - 1e-6)), rows = Math.max(1, Math.ceil(h * scale / area.h - 1e-6))
    return {orientation, scale, cols, rows, pages: cols * rows, e}
  }).sort((a, b) => a.pages - b.pages || b.scale - a.scale)[0]
}

export function planChartPages(room: SeatingRoom): ChartPagePlan {
  // whole room on one page when readable; else only the seating area; else page tiles over the seating area
  const whole = layout(chartExtent(room))
  const best = whole.pages === 1 ? whole : layout(seatingExtent(room))
  const {e} = best
  const tw = (e.u1 - e.u0) / best.cols, th = (e.v1 - e.v0) / best.rows
  const centres = room.benches.map(b => benchPolygon(room.meta.front, b).reduce((c, p) => ({u: c.u + p.u / 4, v: c.v + p.v / 4}), {u: 0, v: 0}))
  const raw: Omit<ChartTile, 'part' | 'parts'>[] = []
  for (let r = 0; r < best.rows; r++) for (let c = 0; c < best.cols; c++) {
    const t = {u0: e.u0 + c * tw, u1: e.u0 + (c + 1) * tw, v0: e.v0 + r * th, v1: e.v0 + (r + 1) * th}
    const last = {u: c === best.cols - 1, v: r === best.rows - 1}
    // skip tiles without any bench
    if (room.benches.length && !centres.some(p => p.u >= t.u0 && (p.u < t.u1 || last.u) && p.v >= t.v0 && (p.v < t.v1 || last.v))) continue
    const rowName = best.rows > 1 ? (r === 0 ? 'front' : r === best.rows - 1 ? 'back' : 'middle ' + r) : ''
    const colName = best.cols > 1 ? (c === 0 ? 'left' : c === best.cols - 1 ? 'right' : 'centre ' + c) : ''
    raw.push({...t, label: [rowName, colName].filter(Boolean).join(' ') || (best === whole ? 'whole room' : 'seating area')})
  }
  const tiles = raw.map((t, i) => ({...t, part: i + 1, parts: raw.length}))
  return {orientation: best.orientation, mmPerMetre: best.scale, tiles, cropped: best !== whole}
}
