import {ASSETS, assetOf, type AssetDef} from '../assets'
import {addElevator, addEntrance, addFacility, addMainRoad, addStaircase, EXTERIOR_STYLES, applyStyle, customExterior, FACILITIES, generateBoundary, type Facility} from '../campus'
import {SHAPES} from '../footprint'
import {ROOM_TYPES} from '../geometry'
import {LOOK_GROUPS, LOOKS} from '../looks'
import {useDesign} from '../store'
import type {BuildingShape, RoofType, RoomType, SchoolDesign, Selection} from '../types'
import {addFloorTo, currentBuilding, startPlacing} from './commands'
import {pickTool} from './ToolRail'

/** One card of the toolbox. `asset` can be placed and dragged; `run` does something at once; `look` is a material. */
export interface Item { id: string; label: string; note?: string; thumb?: string; swatch?: {color: string; map?: string}; asset?: string; look?: string; words?: string; run?: (at?: {x: number; z: number}) => void }
export interface Group { label: string; items: Item[] }
export interface Shelf { id: string; label: string; groups: Group[] }

const asset = (key: string, label?: string): Item => { const a = assetOf(key); return {id: key, asset: key, label: label ?? a.label, thumb: key, note: size(a), words: (a.keywords ?? '') + ' ' + a.category} }
const size = (a: AssetDef) => a.w + ' × ' + a.d + ' m'
const assets = (...keys: string[]) => keys.map(k => asset(k))

/** Changes the design with one engine function and tells the person what happened. */
function act(fn: (d: SchoolDesign) => Selection | string | number | void, done: string | ((n: number) => string), campus = false) {
  const st = useDesign.getState(); let res: Selection | string | number | void = undefined
  st.change(d => { res = fn(d) })
  const out = res as Selection | string | number | undefined, now = useDesign.getState()
  if (typeof out === 'string') { now.notify(out); return }
  if (campus) now.set({level: -1, selection: []})
  if (out && typeof out === 'object') now.select(out)
  now.notify(typeof done === 'string' ? done : done(typeof out === 'number' ? out : 0))
}
/** Runs with the building the person works on. */
function withBuilding(run: (id: string, name: string) => void) {
  const st = useDesign.getState(), b = currentBuilding(st.design, st.selection)
  if (b) run(b.id, b.name); else { st.set({dialog: {kind: 'building'}}); st.notify('Create a building first.') }
}
export const setRoof = (roofType: RoofType) => withBuilding((id, name) => act(d => { const b = d.buildings.find(x => x.id === id)!; b.roofType = roofType; if (roofType !== 'flat' && !b.roofFinish) b.roofFinish = 'tiles' }, name + ' has a new roof.', true))
export function chooseStyle(id: string) {
  const s = EXTERIOR_STYLES.find(x => x.id === id)!
  withBuilding((bid, name) => {
    const st = useDesign.getState(), run = () => act(d => { applyStyle(d.buildings.find(x => x.id === bid)!, s) }, name + ' now has the look “' + s.label + '”.', true)
    if (customExterior(st.design.buildings.find(b => b.id === bid)!)) st.askConfirm('Replace the walls, windows and roof colours of ' + name + ' with “' + s.label + '”? Rooms and furniture stay as they are, and you can undo this.', run, {title: 'Replace the exterior?', confirmLabel: 'Replace'}); else run()
  })
}
export function makeBoundary() { act(d => generateBoundary(d), 'The compound wall and the main gate are on the campus. Drag the gate to move it.', true) }
export function addPlace(id: Facility) { act(d => addFacility(d, id), FACILITIES.find(f => f.id === id)!.label + ' added.', true) }

const openRoom = (type: RoomType) => (at?: {x: number; z: number}) => { const st = useDesign.getState(), b = currentBuilding(st.design, st.selection); st.set({dialog: {kind: 'room', type, buildingId: b?.id, level: Math.max(0, st.level), near: at}}) }
const PLACE_THUMB: Record<Facility, string> = {parking: 'parking', bus_parking: 'bus_parking', playground: 'playground', garden: 'garden', sports_court: 'sports_court', trees: 'tree', lights: 'street_light'}

export const SHELVES: Shelf[] = [
  {id: 'buildings', label: 'Buildings', groups: [
    {label: 'Building structures', items: SHAPES.map(s => ({id: 'shape-' + s.value, label: s.label, thumb: 'shape:' + s.value, words: 'new building block wing shape', run: (at?: {x: number; z: number}) => useDesign.getState().set({dialog: {kind: 'building', shape: s.value as BuildingShape, near: at}})}))},
    {label: 'Walls', items: [{id: 'draw-wall', label: 'Draw a wall', thumb: 'wall', note: 'Drag on the plan', words: 'inside partition', run: () => pickTool('wall')}, ...assets('pillar', 'round_pillar', 'railing', 'block_glass')]},
    {label: 'Floors', items: [{id: 'add-floor', label: 'Add a floor', thumb: 'building', note: 'On top of the building', words: 'storey level', run: () => withBuilding(id => addFloorTo(id))}, ...assets('floor_slab', 'corridor', 'balcony', 'ceiling_panel')]},
    {label: 'Roofs', items: [...([['flat', 'Flat roof'], ['gable', 'Gable roof'], ['hip', 'Hip roof'], ['shed', 'Sloped to one side']] as [RoofType, string][]).map(([v, l]) => ({id: 'roof-' + v, label: l, thumb: 'roof:' + v, words: 'roof top sloped', run: () => setRoof(v)})), asset('roof_slab')]},
    {label: 'Staircases and elevators', items: [
      {id: 'staircase', label: 'Staircase', thumb: 'stairs', note: 'Through all floors', words: 'steps', run: () => withBuilding((id, name) => act(d => addStaircase(d, id), 'A staircase connects the floors of ' + name + '.'))},
      {id: 'lift', label: 'Elevator', thumb: 'elevator', note: 'On every floor', words: 'lift', run: () => withBuilding((id, name) => act(d => addElevator(d, id), 'An elevator serves every floor of ' + name + '.'))},
      asset('stairs', 'One flight of stairs'), asset('ramp')]},
  ]},
  {id: 'rooms', label: 'Rooms', groups: [{label: '', items: [{id: 'draw-room', label: 'Draw a room', note: 'Drag from corner to corner', thumb: 'corridor', words: 'custom', run: () => pickTool('room')},
    ...ROOM_TYPES.map(t => ({id: 'room-' + t.value, label: t.label, thumb: ASSETS.some(a => a.key === 'room_' + t.value) ? 'room_' + t.value : 'room_classroom', words: 'room ' + t.value.replace('_', ' '), run: openRoom(t.value)}))]}]},
  {id: 'furniture', label: 'Furniture', groups: [
    {label: 'Benches and desks', items: [{id: 'bench-setup', label: 'Set up benches', note: 'For a whole classroom', thumb: 'bench_wood', words: 'classroom seats arrange', run: () => {
      const st = useDesign.getState(), ids = new Set(st.selection.map(s => s.id)), room = st.design.rooms.find(r => ids.has(r.id) || st.design.objects.some(o => ids.has(o.id) && o.roomId === r.id))
      if (room) st.set({dialog: {kind: 'benches', roomId: room.id}}); else st.notify('Select a classroom first, then set up its benches.')
    }}, ...assets('bench_wood', 'bench2', 'bench3', 'bench_modern', 'desk_single', 'exam_chair_desk')]},
    {label: 'Chairs', items: assets('chair', 'teacher_chair', 'auditorium_seat', 'sofa')},
    {label: 'Tables', items: assets('teacher_table', 'office_desk', 'round_table', 'meeting_table', 'student_table', 'lab_table', 'computer_desk', 'reception_desk', 'podium')},
    {label: 'Cupboards and shelves', items: assets('cupboard', 'bookshelf', 'open_shelf', 'filing_cabinet')},
    {label: 'Storage', items: assets('locker', 'storage_rack', 'dustbin')},
    {label: 'Boards', items: assets('blackboard', 'whiteboard', 'smartboard')},
    {label: 'Washroom', items: assets('wash_basin', 'toilet_stall', 'urinal', 'water_cooler')},
    {label: 'Hall', items: assets('stage')},
  ]},
  {id: 'openings', label: 'Doors and Windows', groups: [{label: 'Doors', items: assets('door', 'double_door', 'sliding_door', 'glass_door')}, {label: 'Windows', items: assets('window', 'window_plain', 'window_sliding', 'window_tall', 'window_louvre', 'ventilator')}]},
  {id: 'exterior', label: 'Exterior Objects', groups: [
    {label: 'Campus', items: [{id: 'boundary', label: 'Compound wall and gate', thumb: 'boundary_wall', note: 'Around the campus', words: 'boundary fence', run: makeBoundary},
      {id: 'land', label: 'Land size', thumb: 'grass_patch', note: 'Length and width', words: 'campus dimensions ground area boundary', run: () => useDesign.getState().set({selection: [], level: -1, campusPanel: true})}, ...assets('boundary_wall', 'gate', 'side_gate', 'custom_gate')]},
    {label: 'Building style', items: EXTERIOR_STYLES.map(s => ({id: 'style-' + s.id, label: s.label, swatch: {color: s.color, map: {plaster: 'plaster', brick: 'brick', tiles: 'cladding', concrete: 'concrete', stone: 'stone', wood: 'wood', glass: ''}[s.wallFinish]}, words: 'exterior facade modern look wall', run: () => chooseStyle(s.id)}))},
    {label: 'Entrance', items: [{id: 'entrance', label: 'Entrance with name board', thumb: 'school_name_board', words: 'main door sign logo', run: () => withBuilding((id, name) => act(d => addEntrance(d, id), n => n ? 'The entrance of ' + name + ' has a name board, logo, lights and plants.' : 'The entrance of ' + name + ' already has all of this.', true))}, ...assets('entrance_steps', 'ramp', 'entrance_plaza', 'reception_desk')]},
    {label: 'Roads and parking', items: [{id: 'main-road', label: 'Road from gate to entrance', thumb: 'road', words: 'main road path', run: () => { const st = useDesign.getState(); if (!st.design.objects.some(o => o.asset === 'gate' && !o.buildingId)) { st.notify('Add the main gate first.'); return } act(d => addMainRoad(d, currentBuilding(d, useDesign.getState().selection)?.id), n => n ? 'The main road is laid.' : 'There is no clear way for a straight road. Draw it with road pieces.', true) }},
      ...ASSETS.filter(a => ['road', 'pathway', 'path', 'walkway'].includes(a.key)).map(a => asset(a.key)), ...FACILITIES.filter(f => f.id === 'parking' || f.id === 'bus_parking').map(place), ...assets('car', 'van', 'mini_truck', 'school_bus', 'cycle_stand')]},
    {label: 'Playground and sport', items: [...FACILITIES.filter(f => f.id === 'playground' || f.id === 'sports_court').map(place), ...ASSETS.filter(a => a.surface && ['court', 'track'].includes(a.surface) && a.key !== 'sports_court').map(a => asset(a.key)), ...assets('swing', 'slide', 'seesaw', 'merry_go_round', 'basketball_hoop')]},
    {label: 'Garden and trees', items: [...FACILITIES.filter(f => f.id === 'garden' || f.id === 'trees').map(place), ...assets('tree', 'conifer', 'palm', 'shrub', 'hedge', 'flower_bed', 'grass_patch', 'planter_box', 'fountain', 'outdoor_bench')]},
    {label: 'Other', items: assets('flag_pole', 'water_tank', 'direction_sign')},
  ]},
  {id: 'lighting', label: 'Lighting and Decoration', groups: [
    {label: 'Lights and fans', items: assets('ceiling_light', 'tube_light', 'pendant_light', 'wall_light', 'ceiling_fan', 'wall_fan')},
    {label: 'Outdoor lights', items: [...FACILITIES.filter(f => f.id === 'lights').map(place), ...assets('street_light', 'garden_light', 'flood_light')]},
    {label: 'School signs', items: assets('school_name_board', 'logo_board', 'direction_sign', 'notice_board')},
    {label: 'Decorations', items: assets('wall_clock', 'chart_poster', 'globe', 'potted_plant')},
  ]},
  {id: 'materials', label: 'Materials', groups: LOOK_GROUPS.map(g => ({label: g.label, items: LOOKS.filter(l => l.kind === g.id).map(l => ({id: 'look-' + l.id, look: l.id, label: l.label, swatch: {color: l.color, map: l.map}, words: 'material finish colour ' + g.label}))}))},
]
function place(f: {id: Facility; label: string}): Item { return {id: 'place-' + f.id, label: f.label, thumb: PLACE_THUMB[f.id], note: 'Finds free ground', words: 'campus outside facility', run: () => addPlace(f.id)} }

const listed = new Set(SHELVES.flatMap(s => s.groups.flatMap(g => g.items.map(i => i.asset).filter(Boolean))))
/** Everything of the library that no shelf names, so nothing older designs used is lost. */
const rest = ASSETS.filter(a => !listed.has(a.key) && !a.special && !a.key.startsWith('bench_modern') && a.key !== 'wall')
if (rest.length) SHELVES.find(s => s.id === 'exterior')!.groups.push({label: 'More pieces', items: rest.map(a => asset(a.key))})

export const itemOfAsset = (key: string): Item => asset(key)
export function findItems(query: string): Group[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set<string>()
  const all = SHELVES.flatMap(s => s.groups.flatMap(g => g.items.map(i => ({i, shelf: s.label, label: ' ' + i.label.toLowerCase(), text: (' ' + i.label + ' ' + (i.words ?? '') + ' ' + g.label + ' ' + s.label).toLowerCase()}))))
  // words are matched from their beginning ("tree" is not "street"); parts of words only count when nothing else fits
  const starts = all.filter(x => words.every(w => x.text.includes(' ' + w))), hits = (starts.length ? starts : all.filter(x => words.every(w => x.text.includes(w)))).filter(x => !seen.has(x.i.id) && seen.add(x.i.id))
  const named = (x: typeof hits[number]) => words.every(w => x.label.includes(' ' + w))
  const groups = new Map<string, typeof hits>(); [...hits.filter(named), ...hits.filter(x => !named(x))].forEach(x => groups.set(x.shelf, [...groups.get(x.shelf) ?? [], x]))
  return [...groups].map(([label, items]) => ({label, items: items.map(x => x.i)}))
}
export const itemById = (id: string) => SHELVES.flatMap(s => s.groups).flatMap(g => g.items).find(i => i.id === id)
export {startPlacing}
