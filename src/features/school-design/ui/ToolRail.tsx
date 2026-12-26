import {memo} from 'react'
import {useShallow} from 'zustand/react/shallow'
import {Archive, Armchair, BoxSelect, Cctv, DoorClosed, DoorOpen, Grid2x2, Hand, LayoutGrid, Minus, Monitor, MousePointer2, PanelsTopLeft, Plus, Presentation, RectangleEllipsis, Ruler, Shapes, Table} from 'lucide-react'
import {addFloor} from '../actions'
import {assetOf} from '../assets'
import {floorCode, floorName, ROOM_TYPES} from '../geometry'
import {useDesign} from '../store'
import type {RoomType, Tool} from '../types'

const TOOLS: {tool: Tool; label: string; title: string; key: string; icon: typeof Hand}[] = [
  {tool: 'select', label: 'Select', title: 'Select, move, resize and rotate. Drag over an empty area to select several', key: 'V', icon: MousePointer2},
  {tool: 'pan', label: 'Pan', title: 'Move around the plan. You can also hold Space or drag with the right mouse button', key: 'H', icon: Hand},
  {tool: 'room', label: 'Room', title: 'Drag to draw a room', key: 'B', icon: BoxSelect},
  {tool: 'wall', label: 'Wall', title: 'Drag to draw a wall', key: 'L', icon: Minus},
]
const PLACE: {key: string; label: string; icon: typeof Hand}[] = [
  {key: 'door', label: 'Door', icon: DoorOpen}, {key: 'sliding_door', label: 'Sliding', icon: PanelsTopLeft}, {key: 'double_door', label: 'Entrance', icon: DoorClosed}, {key: 'window', label: 'Window', icon: Grid2x2},
  {key: 'bench2', label: 'Bench', icon: RectangleEllipsis}, {key: 'desk_single', label: 'Desk', icon: Table}, {key: 'chair', label: 'Chair', icon: Armchair},
  {key: 'teacher_table', label: 'Teacher', icon: Table}, {key: 'blackboard', label: 'Board', icon: Presentation}, {key: 'cupboard', label: 'Cupboard', icon: Archive}, {key: 'computer_desk', label: 'Computer', icon: Monitor},
]

export function pickTool(tool: Tool) {
  const st = useDesign.getState()
  st.set({tool, placing: null, gizmo: 'select', ...(tool === 'room' || tool === 'wall' ? {selection: [], level: Math.max(0, st.level)} : {})})
}

/** Narrow strip of drawing tools on the left of the plan. */
export default memo(function ToolRail({libraryOpen, onLibrary, onCamera}: {libraryOpen: boolean; onLibrary: () => void; onCamera?: () => void}) {
  const tool = useDesign(s => s.tool), placing = useDesign(s => s.placing), view = useDesign(s => s.view)
  const place = (key: string) => {
    const st = useDesign.getState()
    st.set(placing === key ? {tool: 'select', placing: null} : {tool: 'place', placing: key, selection: [], level: Math.max(0, st.level)})
  }
  const button = (id: string, label: string, title: string, Icon: typeof Hand, active: boolean, run: () => void, asset?: string) =>
    <button key={id} type="button" className={active ? 'is-active' : ''} aria-pressed={active} title={title} onClick={run} draggable={!!asset}
      onDragStart={asset ? e => { e.dataTransfer.setData('text/sd-asset', asset); e.dataTransfer.effectAllowed = 'copy' } : undefined}><Icon size={17}/><span>{label}</span></button>
  return <nav className="sd-rail" aria-label="Design tools">
    {TOOLS.filter(t => t.tool !== 'pan' || view === '2d').map(t => button(t.tool, t.label, t.title + ' (' + t.key + ')', t.icon, tool === t.tool, () => pickTool(t.tool)))}
    {view === '2d' && button('measure', 'Measure', 'Drag to measure a distance (M)', Ruler, tool === 'measure', () => pickTool('measure'))}
    <hr/>
    {PLACE.map(p => { const a = assetOf(p.key); return button(p.key, p.label, a.label + ', ' + a.w + ' × ' + a.d + ' m. Click, then click the plan, or drag it onto the plan', p.icon, tool === 'place' && placing === p.key, () => place(p.key), p.key) })}
    {onCamera && button('cctv', 'CCTV', 'Add a security camera to the plan', Cctv, false, onCamera)}
    <hr/>
    {button('more', 'More', 'All rooms, stairs, furniture and site objects', Shapes, libraryOpen, onLibrary)}
  </nav>
})

/** Settings of the active drawing tool. */
export const ToolOptions = memo(function ToolOptions() {
  const {tool, placing, roomType, wallThickness, set} = useDesign(useShallow(s => ({tool: s.tool, placing: s.placing, roomType: s.roomType, wallThickness: s.wallThickness, set: s.set})))
  if (tool === 'room') return <div className="sd-tool-options"><b>Draw room</b>
    <select aria-label="Room type" value={roomType} onChange={e => set({roomType: e.target.value as RoomType})}>{ROOM_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select><span>Drag from corner to corner</span></div>
  if (tool === 'wall') return <div className="sd-tool-options"><b>Draw wall</b>
    <label>Thickness <select aria-label="Wall thickness" value={wallThickness} onChange={e => set({wallThickness: Number(e.target.value)})}>{[0.1, 0.115, 0.15, 0.2, 0.23, 0.3, 0.4].map(v => <option key={v} value={v}>{Math.round(v * 1000)} mm</option>)}</select></label><span>Shift keeps it straight, Esc stops</span></div>
  if (tool === 'measure') return <div className="sd-tool-options"><b>Measure</b><span>Drag between two points, Esc clears</span></div>
  if (tool === 'place' && placing) return <div className="sd-tool-options"><b>{assetOf(placing).label}</b><span>Click to place, Shift places several, Esc stops</span></div>
  return null
})

/** Floor switcher on the canvas. */
export const FloorTabs = memo(function FloorTabs({canAdd}: {canAdd: boolean}) {
  const buildings = useDesign(s => s.design.buildings), rooms = useDesign(s => s.design.rooms), level = useDesign(s => s.level), selection = useDesign(s => s.selection)
  const levels = [...new Set([0, ...buildings.flatMap(b => b.floors.map(f => f.level))])].sort((a, b) => a - b)
  const target = buildings.find(b => selection.some(s => s.id === b.id || rooms.some(r => r.id === s.id && r.buildingId === b.id))) ?? buildings[0]
  const go = (l: number) => { const st = useDesign.getState(); st.set({level: l, selection: [], inspect: null}); if (l < 0 || level < 0) st.set({presetNonce: Date.now()}) }
  return <div className="sd-floors" role="tablist" aria-label="Floors">
    {canAdd && <button type="button" role="tab" aria-selected={level < 0} className={level < 0 ? 'is-active' : ''} onClick={() => go(-1)} title="Whole campus"><LayoutGrid size={13}/> Campus</button>}
    {levels.map(l => <button key={l} type="button" role="tab" aria-selected={level === l} className={level === l ? 'is-active' : ''} onClick={() => go(l)} title={floorName(l)}>{l < 3 ? floorName(l) : floorCode(l)}</button>)}
    {canAdd && target && <button type="button" title={'Add a floor to ' + target.name} aria-label={'Add a floor to ' + target.name} onClick={() => {
      const st = useDesign.getState(); let l = 0
      st.change(d => { l = addFloor(d, target.id) }); st.set({level: l, selection: []}); st.notify(floorName(l) + ' added to ' + target.name + '.')
    }}><Plus size={13}/></button>}
  </div>
})
