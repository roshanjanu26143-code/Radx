import {assetOf, tintedTexture} from './assets'
import {isDoor, isWindow} from './openings'
import type {Building, DesignObject, Room, SchoolDesign, Selection, WallFinish} from './types'

/** Materials of the toolbox: click one to use it on the selection, or drag it onto a wall, floor or object. */
export type LookKind = 'paint' | 'tiles' | 'wood' | 'glass' | 'metal' | 'concrete' | 'stone'
export interface Look { id: string; label: string; kind: LookKind; color: string; /** pattern shown on the swatch */ map?: string; wall?: WallFinish; floor?: Room['floorMaterial']; finish?: DesignObject['finish']; texture?: DesignObject['texture'] }
export const LOOK_GROUPS: {id: LookKind; label: string}[] = [{id: 'paint', label: 'Wall paint'}, {id: 'tiles', label: 'Tiles and marble'}, {id: 'wood', label: 'Wood'}, {id: 'glass', label: 'Glass'}, {id: 'metal', label: 'Metal'}, {id: 'concrete', label: 'Concrete'}, {id: 'stone', label: 'Brick and stone'}]
const paint = (id: string, label: string, color: string): Look => ({id: 'paint-' + id, label, kind: 'paint', color, wall: 'plaster', finish: 'matte'})
export const LOOKS: Look[] = [
  paint('white', 'White', '#F7F6F1'), paint('cream', 'Cream', '#F3E8D2'), paint('sand', 'Sand', '#E3CDA4'), paint('yellow', 'Sunny yellow', '#F4CF6B'), paint('orange', 'Orange', '#EE8434'), paint('brick', 'Terracotta', '#C2674A'),
  paint('red', 'Red', '#B83B34'), paint('pink', 'Soft pink', '#EFC6C0'), paint('sky', 'Sky blue', '#A9D0E6'), paint('blue', 'School blue', '#2F6CA8'), paint('navy', 'Navy', '#23395B'), paint('mint', 'Mint', '#BFE0CF'), paint('green', 'Green', '#4F9462'), paint('grey', 'Light grey', '#CDD1D3'), paint('dark', 'Dark grey', '#555C61'),
  {id: 'tiles-cream', label: 'Cream tiles', kind: 'tiles', color: '#EDE6D8', map: 'tiles', wall: 'tiles', floor: 'tiles', texture: 'tiles'}, {id: 'tiles-grey', label: 'Grey wall tiles', kind: 'tiles', color: '#C7CBCD', map: 'cladding', wall: 'tiles', floor: 'tiles', texture: 'tiles'}, {id: 'tiles-terracotta', label: 'Terracotta wall tiles', kind: 'tiles', color: '#C98A68', map: 'cladding', wall: 'tiles', floor: 'tiles', texture: 'tiles'}, {id: 'marble', label: 'Marble floor', kind: 'tiles', color: '#F4F1EC', map: 'marble', wall: 'tiles', floor: 'marble', texture: 'tiles'}, {id: 'carpet', label: 'Carpet', kind: 'tiles', color: '#7F93A8', map: 'weave', floor: 'carpet', finish: 'fabric'},
  {id: 'wood-oak', label: 'Oak', kind: 'wood', color: '#C39A6B', map: 'wood', wall: 'wood', floor: 'wood', finish: 'wood'}, {id: 'wood-teak', label: 'Teak', kind: 'wood', color: '#9A6B42', map: 'woodgrain', wall: 'wood', floor: 'wood', finish: 'wood'}, {id: 'wood-dark', label: 'Dark walnut', kind: 'wood', color: '#5E4129', map: 'woodgrain', wall: 'wood', floor: 'wood', finish: 'wood'},
  {id: 'glass-clear', label: 'Clear glass', kind: 'glass', color: '#BFE3EF', wall: 'glass', finish: 'glass'}, {id: 'glass-blue', label: 'Blue glass', kind: 'glass', color: '#6FA9C9', wall: 'glass', finish: 'glass'}, {id: 'glass-dark', label: 'Dark glass', kind: 'glass', color: '#4C5F6B', wall: 'glass', finish: 'glass'},
  {id: 'metal-steel', label: 'Steel', kind: 'metal', color: '#9AA3AA', finish: 'metal'}, {id: 'metal-dark', label: 'Black metal', kind: 'metal', color: '#2B3136', finish: 'metal'}, {id: 'metal-gold', label: 'Brass', kind: 'metal', color: '#C9A24B', finish: 'metal'},
  {id: 'concrete-light', label: 'Light concrete', kind: 'concrete', color: '#D9D7D1', map: 'concrete', wall: 'concrete', floor: 'concrete', texture: 'concrete'}, {id: 'concrete-dark', label: 'Dark concrete', kind: 'concrete', color: '#9A9C9B', map: 'concrete', wall: 'concrete', floor: 'concrete', texture: 'concrete'},
  {id: 'brick-red', label: 'Red brick', kind: 'stone', color: '#B5654A', map: 'brick', wall: 'brick', texture: 'brick'}, {id: 'brick-cream', label: 'Cream brick', kind: 'stone', color: '#EAD9BB', map: 'brick', wall: 'brick', texture: 'brick'}, {id: 'stone', label: 'Natural stone', kind: 'stone', color: '#B9B2A6', map: 'stone', wall: 'stone', texture: 'paving'},
]
const lower = (l: Look) => l.label.toLowerCase()

export function applyLook(d: SchoolDesign, l: Look, targets: Selection[]): {done: number; message: string} {
  let done = 0, message = ''
  for (const t of targets) {
    if (t.kind === 'building') {
      const b = d.buildings.find(x => x.id === t.id); if (!b) continue
      if (l.wall) { b.wallFinish = l.wall; b.color = l.color; done++; message = 'Outside walls of ' + b.name + ': ' + lower(l) + '.' }
      else if (l.kind === 'metal') { b.roofFinish = 'metal'; b.roofColor = l.color; done++; message = 'Roof of ' + b.name + ': ' + lower(l) + '.' }
      else message = l.label + ' is for floors. Select a room to use it.'
    } else if (t.kind === 'room') {
      const r = d.rooms.find(x => x.id === t.id); if (!r) continue
      if (l.floor) { r.floorMaterial = l.floor; done++; message = 'Floor of ' + r.name + ': ' + lower(l) + '.' }
      else if (l.kind === 'paint') { r.wallColor = l.color; done++; message = 'Walls of ' + r.name + ' painted ' + lower(l) + '.' }
      else message = l.label + ' cannot be used on a room. Use it on a building, a wall or furniture.'
    } else {
      const o = d.objects.find(x => x.id === t.id); if (!o) continue
      if (o.locked) { message = o.name + ' is locked.'; continue }
      done++; message = o.name + ': ' + lower(l) + '.'
      if (l.kind === 'glass' && (isWindow(o.asset) || isDoor(o.asset) && assetOf(o.asset).parts.some(p => p.f === 'glass'))) { o.glass = l.color; o.glassTint = l.id === 'glass-clear' ? 0.3 : 0.55; continue }
      o.finish = l.finish; o.texture = l.texture; o.color = l.texture && !tintedTexture(l.texture) ? '#FFFFFF' : l.color
      if (l.id === 'concrete-dark') o.color = l.color
    }
  }
  return {done, message: done > 1 ? l.label + ' used on ' + done + ' items.' : message}
}
export const buildingLook = (b: Building) => b.wallFinish ?? 'brick'
