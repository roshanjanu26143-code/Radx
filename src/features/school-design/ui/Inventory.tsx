import {useMemo, useState} from 'react'
import {AppWindow, Armchair, Boxes, DoorClosed, Presentation, Search, X} from 'lucide-react'
import {ASSETS, assetOf, type AssetDef} from '../assets'
import {lockPointer, usePlay} from '../scene/Walkthrough'
import {useThumb} from '../thumbnails'

const SEATING = ['exam_chair_desk', 'desk_single', 'bench2', 'bench3', 'chair', 'auditorium_seat', 'lab_table', 'computer_desk']
const FITTINGS = ['blackboard', 'whiteboard', 'smartboard', 'teacher_table', 'teacher_chair', 'podium', 'bookshelf', 'cupboard', 'ceiling_fan', 'wall_fan',
  'tube_light', 'ceiling_light', 'dustbin', 'wall_clock', 'notice_board', 'chart_poster', 'water_cooler', 'globe']
const STRUCTURE = ['wall', 'floor_slab', 'ceiling_panel', 'pillar', 'round_pillar', 'corridor', 'stage', 'ramp', 'stairs', 'elevator', 'building']

/** Inventory tabs: only what is needed to build school rooms and lay out exam seating. */
export const INVENTORY_TABS: {id: string; label: string; icon: typeof Boxes; match: (a: AssetDef) => boolean}[] = [
  {id: 'rooms', label: 'Rooms', icon: DoorClosed, match: a => a.category === 'Rooms'},
  {id: 'seating', label: 'Exam seating', icon: Armchair, match: a => SEATING.includes(a.key)},
  {id: 'teaching', label: 'Teaching & fittings', icon: Presentation, match: a => FITTINGS.includes(a.key)},
  {id: 'structure', label: 'Walls & floors', icon: Boxes, match: a => STRUCTURE.includes(a.key)},
  {id: 'openings', label: 'Doors & windows', icon: AppWindow, match: a => a.category === 'Doors & Windows'},
]
export const inSimulation = (a: AssetDef) => INVENTORY_TABS.some(t => t.match(a))

/** An item icon: a rendered thumbnail, or the item's initials while it draws. */
export function ItemIcon({assetKey, size = 40}: {assetKey: string; size?: number}) {
  const url = useThumb(assetKey)
  const a = assetOf(assetKey)
  if (url) return <img className="sd-item-icon" src={url} alt="" width={size} height={size} draggable={false}/>
  return <span className="sd-item-icon is-fallback" style={{width: size, height: size, background: a.color}} aria-hidden="true">{a.label.slice(0, 2)}</span>
}

const usable = (a: AssetDef) => a.special !== 'room' || a.key.startsWith('room_')

/**
 * Full-screen inventory (E): tabs, search, and a grid of every item. Clicking an item puts it
 * in the selected hotbar slot; dragging it onto a hotbar slot puts it there.
 */
export function Inventory({simulation = true}: {simulation?: boolean}) {
  const p = usePlay()
  const [tab, setTab] = useState('seating')
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState('')
  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const t = INVENTORY_TABS.find(x => x.id === tab) ?? INVENTORY_TABS[0]
    return ASSETS.filter(usable).filter(a => q ? (inSimulation(a) || !simulation) && (a.label + ' ' + a.category + ' ' + (a.keywords ?? '')).toLowerCase().includes(q) : t.match(a))
  }, [tab, query])
  const put = (slot: number, key: string) => { const hb = [...p.hotbar]; hb[slot] = key; p.set({hotbar: hb, slot, pickNonce: p.pickNonce + 1}) }
  const close = () => { p.set({inventory: false}); lockPointer() }
  const info = hover ? assetOf(hover) : assetOf(p.hotbar[p.slot] ?? 'bench2')
  return <div className="sd-inv-wrap" role="dialog" aria-label="Inventory" onContextMenu={e => e.preventDefault()}>
    <div className="sd-inv">
      <header className="sd-inv-head">
        <h2>Inventory</h2>
        <label className="sd-inv-search"><Search size={14}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search rooms, benches, desks, doors…" aria-label="Search items"/></label>
        <button type="button" className="sd-inv-close" onClick={close} aria-label="Close inventory (E)"><X size={16}/></button>
      </header>
      <nav className="sd-inv-tabs" role="tablist">
        {INVENTORY_TABS.map(t => <button key={t.id} type="button" role="tab" aria-selected={!query && tab === t.id} className={!query && tab === t.id ? 'is-active' : ''} onClick={() => { setTab(t.id); setQuery('') }}><t.icon size={14}/> {t.label}</button>)}
      </nav>
      <div className="sd-inv-grid" role="listbox" aria-label="Items">
        {items.map(a => <button key={a.key} type="button" role="option" aria-selected={p.hotbar[p.slot] === a.key} className={'sd-inv-item' + (p.hotbar.includes(a.key) ? ' is-in-bar' : '')} title={a.label}
          draggable onDragStart={e => e.dataTransfer.setData('text/sd-item', a.key)}
          onMouseEnter={() => setHover(a.key)} onMouseLeave={() => setHover('')} onClick={() => put(p.slot, a.key)}>
          <ItemIcon assetKey={a.key} size={44}/><span>{a.label}</span></button>)}
        {!items.length && <p className="sd-inv-empty">Nothing matches “{query}”.</p>}
      </div>
      <div className="sd-inv-info"><b>{info.label}</b><span>{info.category} · {info.w} × {info.d} × {info.h} m{info.seats ? ' · ' + info.seats + (info.seats > 1 ? ' seats' : ' seat') : ''}</span></div>
      <div className="sd-inv-bar" aria-label="Hotbar">
        {p.hotbar.map((k, i) => <button key={i} type="button" className={'sd-slot' + (i === p.slot ? ' is-active' : '')} title={assetOf(k).label} onClick={() => p.set({slot: i, pickNonce: p.pickNonce + 1})}
          onDragOver={e => { if (e.dataTransfer.types.includes('text/sd-item')) e.preventDefault() }}
          onDrop={e => { const key = e.dataTransfer.getData('text/sd-item'); if (key) put(i, key) }}>
          <ItemIcon assetKey={k} size={38}/><em>{i === 9 ? 0 : i + 1}</em></button>)}
      </div>
      <p className="sd-inv-hint">Click an item to put it in the selected slot, or drag it onto any slot. <kbd>E</kbd> or <kbd>Esc</kbd> goes back to the game.</p>
    </div>
  </div>
}
