import {createElement, type ReactElement} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {benchNumbersFor, roomCapacity} from './examSync'
import {floorAtLevel, floorName, roomCode, type Rect} from './geometry'
import {openingsOnFloor} from './openings'
import {BuildingShell, Dimension, drawOrder, holesFor, ObjectSymbol, PLAN_CSS, roomFill, RoomShell} from './scene/PlanSymbols'
import type {DesignObject, SchoolDesign} from './types'

/** Turns a React drawing into an SVG file. Runs from click handlers only. */
function toSvg(node: ReactElement): string {
  const host = document.createElement('div'), root = createRoot(host)
  flushSync(() => root.render(node))
  const text = new XMLSerializer().serializeToString(host.firstElementChild!)
  root.unmount()
  return text
}

/**
 * The floor plan (level 0 and up) or the campus overview (level -1), drawn with the same symbols as the 2D editor.
 */
export function planSvg(d: SchoolDesign, level: number): {svg: string; width: number; height: number} {
  const buildings = level < 0 ? d.buildings : d.buildings.filter(b => floorAtLevel(b, level))
  const rects: Rect[] = buildings.length && level >= 0 ? buildings : [{x: 0, z: 0, width: d.campus.width, depth: d.campus.depth}, ...buildings]
  const x0 = Math.min(...rects.map(r => r.x - r.width / 2)) - 2, x1 = Math.max(...rects.map(r => r.x + r.width / 2)) + 2
  const z0 = Math.min(...rects.map(r => r.z - r.depth / 2)) - 2, z1 = Math.max(...rects.map(r => r.z + r.depth / 2)) + 2
  const w = x1 - x0, h = z1 - z0, scale = Math.min(60, Math.max(6, 2400 / Math.max(w, h))), px = 1 / scale, top = 64
  const width = Math.round(w * scale), height = Math.round(h * scale) + top
  const text = (x: number, y: number, size: number, value: string, weight = 400) => createElement('text', {key: value + x + y, x, y, fontSize: size * px, fontWeight: weight, textAnchor: 'middle', className: weight > 500 ? 'bp-text' : 'bp-muted'}, value)
  const draw = (o: DesignObject, openings: DesignObject[], no?: string) => createElement(ObjectSymbol, {key: o.id, o, benchNo: no, detail: 1, holes: holesFor(o, openings)})
  const parts: ReactElement[] = []
  const site = d.objects.filter(o => !o.buildingId && !o.hidden).sort((a, b) => drawOrder(a) - drawOrder(b))
  if (level < 0) {
    parts.push(createElement('rect', {key: 'site', x: -d.campus.width / 2, y: -d.campus.depth / 2, width: d.campus.width, height: d.campus.depth, fill: '#EEF4E6', stroke: '#8D958F', strokeWidth: 0.2}), ...site.map(o => draw(o, [])))
    buildings.forEach(b => parts.push(createElement('g', {key: b.id}, createElement('rect', {x: b.x - b.width / 2, y: b.z - b.depth / 2, width: b.width, height: b.depth, fill: '#F1E4CC', stroke: '#27313B', strokeWidth: 0.25}),
      text(b.x, b.z, 15, b.name, 700), text(b.x, b.z + 17 * px, 11, b.code + ', ' + b.floors.length + ' floor(s), ' + d.rooms.filter(r => r.buildingId === b.id).length + ' rooms'))))
  } else buildings.forEach(b => {
    const floor = floorAtLevel(b, level)!, openings = openingsOnFloor(d, floor.id)
    const L = b.x - b.width / 2, T = b.z - b.depth / 2
    parts.push(createElement('g', {key: b.id}, createElement('rect', {className: 'bp-slab', x: L, y: T, width: b.width, height: b.depth}), createElement(BuildingShell, {d, b, floor, openings}),
      createElement(Dimension, {px, x1: L, x2: L + b.width, z1: T - 0.7, z2: T - 0.7}), createElement(Dimension, {px, x1: L - 0.7, x2: L - 0.7, z1: T + b.depth, z2: T}), text(b.x, T - 1.3, 13, b.name + ' (' + b.code + ')', 700)))
    const rooms = d.rooms.filter(r => r.floorId === floor.id), numbers = new Map<string, string>()
    rooms.forEach(r => {
      benchNumbersFor(d, r.id).forEach((n, id) => numbers.set(id, String(n)))
      parts.push(createElement('g', {key: r.id}, createElement('rect', {x: r.x - r.width / 2, y: r.z - r.depth / 2, width: r.width, height: r.depth, fill: roomFill(r), opacity: 0.5}), createElement(RoomShell, {d, room: r, openings})))
    })
    d.objects.filter(o => o.floorId === floor.id && !o.hidden).sort((p, q) => drawOrder(p) - drawOrder(q)).forEach(o => parts.push(draw(o, openings, o.benchLabel || numbers.get(o.id))))
    rooms.forEach(r => {
      const cap = roomCapacity(d, r), lines = [roomCode(d, r), r.name, r.width.toFixed(1) + ' × ' + r.depth.toFixed(1) + ' m, ' + (r.width * r.depth).toFixed(1) + ' m²' + (cap ? ', ' + cap + ' seats' : ''), [r.standard, r.section].filter(Boolean).join(' ')].filter(Boolean)
      const bw = Math.min(r.width - 0.3, Math.max(...lines.map(l => l.length)) * 6.4 * px), y = r.z + r.depth / 2 - (lines.length * 13 + 10) * px
      parts.push(createElement('g', {key: 'label-' + r.id}, createElement('rect', {x: r.x - bw / 2, y, width: bw, height: (lines.length * 13 + 5) * px, rx: 0.05, fill: '#fff', opacity: 0.88}), ...lines.map((l, i) => text(r.x, y + (13 + i * 13) * px, i ? 10 : 12, l, i ? 400 : 700))))
    })
  })
  const node = createElement('svg', {xmlns: 'http://www.w3.org/2000/svg', className: 'bp', width, height, viewBox: `0 0 ${width} ${height}`},
    createElement('style', null, PLAN_CSS), createElement('rect', {width, height, fill: '#fff'}),
    createElement('text', {x: 24, y: 34, fontSize: 20, fontWeight: 700, className: 'bp-text'}, d.name + (level < 0 ? ', campus overview' : ', ' + floorName(level) + ' plan')),
    createElement('text', {x: 24, y: 52, fontSize: 11, className: 'bp-muted'}, 'All dimensions in metres. Drawn on ' + new Date().toLocaleDateString()),
    createElement('g', {transform: `translate(${-x0 * scale} ${top - z0 * scale}) scale(${scale})`}, parts))
  return {svg: toSvg(node), width, height}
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
