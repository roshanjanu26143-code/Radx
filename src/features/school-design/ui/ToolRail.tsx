import {memo} from 'react'
import {useShallow} from 'zustand/react/shallow'
import {LayoutGrid, Plus} from 'lucide-react'
import {assetOf} from '../assets'
import {floorCode, floorName, ROOM_TYPES} from '../geometry'
import {useDesign} from '../store'
import type {RoomType, Tool} from '../types'
import {addFloorTo} from './commands'

export function pickTool(tool: Tool) {
  const st = useDesign.getState()
  st.set({tool, placing: null, gizmo: 'select', ...(tool === 'room' || tool === 'wall' ? {selection: [], level: Math.max(0, st.level)} : {})})
}

/** Settings of the active drawing tool. */
export const ToolOptions = memo(function ToolOptions() {
  const {tool, placing, roomType, wallThickness, left, set} = useDesign(useShallow(s => ({left: s.placeWith?.left ?? 0, tool: s.tool, placing: s.placing, roomType: s.roomType, wallThickness: s.wallThickness, set: s.set})))
  if (tool === 'room') return <div className="sd-tool-options"><b>Draw room</b>
    <select aria-label="Room type" value={roomType} onChange={e => set({roomType: e.target.value as RoomType})}>{ROOM_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select><span>Drag from corner to corner</span></div>
  if (tool === 'wall') return <div className="sd-tool-options"><b>Draw wall</b>
    <label>Thickness <select aria-label="Wall thickness" value={wallThickness} onChange={e => set({wallThickness: Number(e.target.value)})}>{[0.1, 0.115, 0.15, 0.2, 0.23, 0.3, 0.4].map(v => <option key={v} value={v}>{Math.round(v * 1000)} mm</option>)}</select></label><span>Shift keeps it straight, Esc stops</span></div>
  if (tool === 'measure') return <div className="sd-tool-options"><b>Measure</b><span>Drag between two points, Esc clears</span></div>
  if (tool === 'place' && placing) return <div className="sd-tool-options"><b>{assetOf(placing).label}</b><span>{left ? 'Click in the room for each bench, ' + left + ' left. Esc stops' : 'Click to place, Shift places several, Esc stops'}</span></div>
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
    {canAdd && target && <button type="button" title={'Add a floor to ' + target.name} aria-label={'Add a floor to ' + target.name} onClick={() => addFloorTo(target.id)}><Plus size={13}/></button>}
  </div>
})
