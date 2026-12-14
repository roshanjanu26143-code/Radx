import {assetOf} from './assets'
import {roomCapacity} from './examSync'
import {floorAtLevel, floorName, objectFootprint, roomCode, roomTypeLabel} from './geometry'
import type {SchoolDesign} from './types'

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!))

/**
 * Builds an SVG drawing straight from the design data.
 * level = -1 draws the campus overview (site objects and building footprints);
 * level >= 0 draws the floor plan of that level for every building that has it.
 */
export function planSvg(d: SchoolDesign, level: number): {svg: string; width: number; height: number} {
  const scale = level < 0 ? 8 : 18
  const pad = 40
  let minX = -d.campus.width / 2, maxX = d.campus.width / 2, minZ = -d.campus.depth / 2, maxZ = d.campus.depth / 2
  if (level >= 0) {
    const bs = d.buildings.filter(b => floorAtLevel(b, level))
    if (bs.length) {
      minX = Math.min(...bs.map(b => b.x - b.width / 2)) - 2; maxX = Math.max(...bs.map(b => b.x + b.width / 2)) + 2
      minZ = Math.min(...bs.map(b => b.z - b.depth / 2)) - 2; maxZ = Math.max(...bs.map(b => b.z + b.depth / 2)) + 2
    }
  }
  const W = Math.round((maxX - minX) * scale + pad * 2), H = Math.round((maxZ - minZ) * scale + pad * 2 + 40)
  const X = (x: number) => (x - minX) * scale + pad, Z = (z: number) => (z - minZ) * scale + pad + 40
  const parts: string[] = []
  const title = level < 0 ? d.name + ' — Campus overview' : d.name + ' — ' + floorName(level) + ' plan'
  parts.push(`<rect width="${W}" height="${H}" fill="#FFFFFF"/>`)
  parts.push(`<text x="${pad}" y="34" font-family="Inter,Arial,sans-serif" font-size="20" font-weight="700" fill="#181B1F">${esc(title)}</text>`)
  parts.push(`<text x="${W - pad}" y="34" text-anchor="end" font-family="Inter,Arial,sans-serif" font-size="12" fill="#5A626A">Scale: 1 grid square = 1 m · Exported ${new Date().toLocaleDateString()}</text>`)
  if (level < 0) {
    parts.push(`<rect x="${X(-d.campus.width / 2)}" y="${Z(-d.campus.depth / 2)}" width="${d.campus.width * scale}" height="${d.campus.depth * scale}" fill="#E4EDD9" stroke="#8D958F" stroke-width="2"/>`)
    for (const o of d.objects.filter(o => !o.buildingId)) {
      const a = assetOf(o.asset), fp = objectFootprint(o)
      const fill = a.surface ? o.color ?? a.color : a.category === 'Landscape' ? '#6FA557' : a.category === 'Vehicles' ? '#E9B021' : '#9AA3A8'
      parts.push(`<rect x="${X(fp.x - fp.width / 2)}" y="${Z(fp.z - fp.depth / 2)}" width="${fp.width * scale}" height="${fp.depth * scale}" fill="${fill}" fill-opacity="${a.surface ? .55 : .9}" stroke="#4A5359" stroke-width=".6"/>`)
      if (a.surface && fp.width * scale > 60) parts.push(`<text x="${X(fp.x)}" y="${Z(fp.z) + 4}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" fill="#26352e">${esc(o.name)}</text>`)
    }
    for (const b of d.buildings) {
      parts.push(`<rect x="${X(b.x - b.width / 2)}" y="${Z(b.z - b.depth / 2)}" width="${b.width * scale}" height="${b.depth * scale}" fill="#EAD9BB" stroke="#5E4129" stroke-width="2"/>`)
      parts.push(`<text x="${X(b.x)}" y="${Z(b.z)}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="13" font-weight="700" fill="#181B1F">${esc(b.name)}</text>`)
      parts.push(`<text x="${X(b.x)}" y="${Z(b.z) + 16}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" fill="#5A626A">${esc(b.code)} · ${b.floors.length} floor(s) · ${d.rooms.filter(r => r.buildingId === b.id).length} rooms</text>`)
    }
  } else {
    for (let gx = Math.ceil(minX); gx <= maxX; gx++) parts.push(`<line x1="${X(gx)}" y1="${Z(minZ)}" x2="${X(gx)}" y2="${Z(maxZ)}" stroke="#EEF1F3" stroke-width="1"/>`)
    for (let gz = Math.ceil(minZ); gz <= maxZ; gz++) parts.push(`<line x1="${X(minX)}" y1="${Z(gz)}" x2="${X(maxX)}" y2="${Z(gz)}" stroke="#EEF1F3" stroke-width="1"/>`)
    for (const b of d.buildings) {
      const floor = floorAtLevel(b, level); if (!floor) continue
      parts.push(`<rect x="${X(b.x - b.width / 2)}" y="${Z(b.z - b.depth / 2)}" width="${b.width * scale}" height="${b.depth * scale}" fill="#F5F1EA" stroke="#2B3036" stroke-width="${Math.max(3, b.wallThickness * scale)}"/>`)
      parts.push(`<text x="${X(b.x - b.width / 2)}" y="${Z(b.z - b.depth / 2) - 8}" font-family="Inter,Arial,sans-serif" font-size="12" font-weight="700" fill="#2B3036">${esc(b.name)} (${esc(b.code)})</text>`)
      for (const r of d.rooms.filter(r => r.floorId === floor.id)) {
        parts.push(`<rect x="${X(r.x - r.width / 2)}" y="${Z(r.z - r.depth / 2)}" width="${r.width * scale}" height="${r.depth * scale}" fill="${r.wallColor}" fill-opacity=".55" stroke="#2B3036" stroke-width="2.5"/>`)
        const label = [roomCode(d, r), r.name, roomTypeLabel(r.type) + (roomCapacity(d, r) ? ' · ' + roomCapacity(d, r) + ' seats' : ''), r.standard ? r.standard + (r.section ? ' – ' + r.section : '') : '']
        label.filter(Boolean).forEach((t, i) => parts.push(`<text x="${X(r.x)}" y="${Z(r.z - r.depth / 2) + 16 + i * 13}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="${i ? 10 : 12}" font-weight="${i ? 400 : 700}" fill="#181B1F">${esc(t)}</text>`))
        parts.push(`<text x="${X(r.x)}" y="${Z(r.z + r.depth / 2) - 6}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="9" fill="#5A626A">${r.width.toFixed(1)} m × ${r.depth.toFixed(1)} m</text>`)
      }
      for (const o of d.objects.filter(o => o.floorId === floor.id)) {
        const a = assetOf(o.asset)
        if (a.category === 'Furniture' && o.y > 1.5) continue
        const cx = X(o.x), cz = Z(o.z)
        const fill = a.key === 'wall' ? '#2B3036' : a.category === 'Doors & Windows' ? (a.key.includes('door') ? '#8A5E3B' : '#9CCFE3') : a.key === 'stairs' ? '#CFC8BA' : '#C49A69'
        parts.push(`<rect x="${cx - o.width * scale / 2}" y="${cz - o.depth * scale / 2}" width="${o.width * scale}" height="${o.depth * scale}" fill="${fill}" stroke="#4A3A2A" stroke-width=".6" transform="rotate(${-o.rotation} ${cx} ${cz})"/>`)
        if (a.key === 'stairs') parts.push(`<text x="${cx}" y="${cz + 3}" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="9" fill="#181B1F">UP</text>`)
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`
  return {svg, width: W, height: H}
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export async function exportPlanPng(d: SchoolDesign, level: number) {
  const {svg, width, height} = planSvg(d, level)
  const img = new Image()
  const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}))
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('Could not render plan')); img.src = url })
  const canvas = document.createElement('canvas')
  const ratio = Math.min(2, 8000 / Math.max(width, height))
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio)
  const g = canvas.getContext('2d')!
  g.scale(ratio, ratio); g.drawImage(img, 0, 0)
  URL.revokeObjectURL(url)
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'))
  if (!blob) throw new Error('Could not create PNG')
  const slug = level < 0 ? 'campus-overview' : 'floor-plan-' + floorName(level).toLowerCase().replace(/\s+/g, '-')
  download(slug + '.png', blob)
}

export function exportPlanSvg(d: SchoolDesign, level: number) {
  const {svg} = planSvg(d, level)
  download((level < 0 ? 'campus-overview' : 'floor-plan-level-' + level) + '.svg', new Blob([svg], {type: 'image/svg+xml'}))
}

export function exportJson(d: SchoolDesign) {
  download((d.name || 'school-design').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.acadamix-design.json', new Blob([JSON.stringify(d, null, 2)], {type: 'application/json'}))
}
