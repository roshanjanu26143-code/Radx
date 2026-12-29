import {memo, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode} from 'react'
import {AlertTriangle, Armchair, Building2, Cctv, ChevronDown, ChevronRight, Hand, History, Lightbulb, ListTree, MousePointer2, Palette, PanelLeftClose, PanelLeftOpen, PanelsTopLeft, Plus, Ruler, Search, SquareDashed, Star, TreePine, Upload, X} from 'lucide-react'
import {isCustomModel} from '../assets'
import {readModelFile} from '../scene/models'
import {useThumb} from '../scene/thumbs'
import {useDesign} from '../store'
import {texture} from '../textures'
import {validateDesign} from '../validation'
import {findItems, itemOfAsset, SHELVES, startPlacing, type Item} from './catalogue'
import {applyLookTo} from './commands'
import {Hierarchy, Templates, useSettledDesign, Warnings} from './DesignLists'
import {toggleFavourite, toggleOpen, useShelf, useToolTab, type ToolTab} from './shelf'
import {pickTool} from './ToolRail'

const ICONS: Record<string, typeof Building2> = {buildings: Building2, rooms: SquareDashed, furniture: Armchair, openings: PanelsTopLeft, exterior: TreePine, lighting: Lightbulb, materials: Palette}
const drag = (i: Item) => (e: DragEvent) => {
  const [type, value] = i.asset ? ['text/sd-asset', i.asset] : i.look ? ['text/sd-look', i.look] : ['text/sd-item', i.id]
  e.dataTransfer.setData(type, value); e.dataTransfer.effectAllowed = 'copy'
}

const Card = memo(function Card({item, active, star}: {item: Item; active: boolean; star: boolean}) {
  const src = useThumb(item.thumb ?? 'texture:plaster'), key = item.asset
  const pick = () => { if (item.look) applyLookTo(item.look); else if (key) startPlacing(key); else item.run?.() }
  const how = item.look ? 'Click to use on the selection, or drag it onto something' : key ? 'Drag into the view, or click and then click the place' : 'Click to add'
  return <div className={'sd-card' + (active ? ' is-active' : '') + (item.look || item.swatch ? ' is-swatch' : '')}>
    <button type="button" draggable onDragStart={drag(item)} onClick={pick} aria-pressed={key ? active : undefined} title={item.label + (item.note ? ', ' + item.note : '') + '. ' + how}>
      <span className="sd-thumb">{item.swatch ? <Swatch color={item.swatch.color} map={item.swatch.map}/> : src && <img src={src} alt="" draggable={false}/>}</span>
      <span className="sd-card-label">{item.label}</span></button>
    {key && <button type="button" className={'sd-star' + (star ? ' is-on' : '')} aria-pressed={star} aria-label={(star ? 'Remove from favourites: ' : 'Add to favourites: ') + item.label} title={star ? 'Remove from favourites' : 'Add to favourites'} onClick={() => toggleFavourite(key)}><Star size={12}/></button>}
  </div>
})
const patterns = new Map<string, string>()
function Swatch({color, map}: {color: string; map?: string}) {
  const url = useMemo(() => { if (!map) return ''; const hit = patterns.get(map); if (hit) return hit; const v = (texture(map as Parameters<typeof texture>[0]).image as HTMLCanvasElement).toDataURL('image/jpeg', 0.7); patterns.set(map, v); return v }, [map])
  return <i className="sd-swatch-fill" style={{background: color, ...(url ? {backgroundImage: `url(${url})`, backgroundBlendMode: 'multiply'} : {})}}/>
}

function Cards({items}: {items: Item[]}) {
  const placing = useDesign(s => s.tool === 'place' ? s.placing : null), fav = useShelf(s => s.favourites)
  return <div className="sd-cards">{items.map(i => <Card key={i.id} item={i} active={!!i.asset && placing === i.asset} star={!!i.asset && fav.includes(i.asset)}/>)}</div>
}

function Fold({id, label, icon: Icon, count, children}: {id: string; label: string; icon: typeof Building2; count?: number; children: () => ReactNode}) {
  const open = useShelf(s => s.open.includes(id))
  return <section data-shelf={id} className={'sd-fold' + (open ? ' is-open' : '')}><button type="button" className="sd-fold-head" aria-expanded={open} onClick={() => toggleOpen(id)}><Icon size={16}/><span>{label}</span>{count !== undefined && <em>{count}</em>}{open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button>{open && <div className="sd-fold-body">{children()}</div>}</section>
}

function OwnModels() {
  const models = useDesign(s => s.design.models), file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false)
  const add = async (f: File) => {
    const st = useDesign.getState(); setBusy(true)
    try { const m = await readModelFile(f, st.design); st.change(d => { d.models = [...(d.models ?? []), m] }); st.notify(m.name + ' is in your toolbox. Drag it into the view.') } catch (e) { st.notify(e instanceof Error ? e.message : 'This model could not be opened.') }
    setBusy(false)
  }
  return <><h5>My 3D models</h5>{!!models?.length && <Cards items={models.map(m => ({...itemOfAsset((m.seats ? 'mbench:' : 'model:') + m.id), label: m.name}))}/>}
    <button type="button" className="sd-import" disabled={busy} onClick={() => file.current?.click()}><Upload size={14}/> {busy ? 'Reading the model…' : 'Import a 3D model (.glb)'}</button>
    <input ref={file} type="file" accept=".glb,model/gltf-binary" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void add(f); e.target.value = '' }}/></>
}

function AddTab({onCamera}: {onCamera?: () => void}) {
  const [query, setQuery] = useState(''), q = useDeferredValue(query.trim()), fav = useShelf(s => s.favourites), recent = useShelf(s => s.recent), models = useDesign(s => s.design.models)
  const known = (k: string) => !isCustomModel(k) || !!models?.some(m => k.endsWith(m.id)), hits = useMemo(() => q ? findItems(q) : [], [q]), camera = onCamera && (!q || 'cctv security camera'.includes(q.toLowerCase()))
  const favourites = fav.filter(known), recents = recent.filter(known)
  return <>
    <label className="sd-search"><Search size={14}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search objects, rooms, materials" aria-label="Search the toolbox" onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() } }}/>{query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={13}/></button>}</label>
    <div className="sd-toolbox-scroll">
      {q ? <>{hits.map(g => <div key={g.label}><h5>{g.label}</h5><Cards items={g.items}/></div>)}{!hits.length && !camera && <p className="sd-empty">Nothing matches “{q}”. Try a simpler word, such as bench, door or tree.</p>}</> : <>
        {!!favourites.length && <Fold id="favourites" label="Favourites" icon={Star} count={favourites.length}>{() => <Cards items={favourites.map(itemOfAsset)}/>}</Fold>}
        {!!recents.length && <Fold id="recent" label="Recently used" icon={History} count={recents.length}>{() => <Cards items={recents.map(itemOfAsset)}/>}</Fold>}
        {SHELVES.map(s => <Fold key={s.id} id={s.id} label={s.label} icon={ICONS[s.id]}>{() => <>
          {s.id === 'materials' && <p className="sd-hint">Select a building, room or object and click a material, or drag the material onto it.</p>}
          {s.groups.map(g => <div key={g.label}>{g.label && <h5>{g.label}</h5>}<Cards items={g.items}/></div>)}{s.id === 'furniture' && <OwnModels/>}</>}</Fold>)}
      </>}
      {camera && <button type="button" className="sd-import" onClick={onCamera}><Cctv size={14}/> Add a CCTV camera</button>}
    </div></>
}

const TOOLS = [{tool: 'select' as const, label: 'Select and move', key: 'V', icon: MousePointer2}, {tool: 'pan' as const, label: 'Move the plan', key: 'H', icon: Hand, flat: true}, {tool: 'room' as const, label: 'Draw a room', key: 'B', icon: SquareDashed}, {tool: 'wall' as const, label: 'Draw a wall', key: 'L', icon: Plus}, {tool: 'measure' as const, label: 'Measure', key: 'M', icon: Ruler, flat: true}]

/** The one toolbox of the campus designer, on the left. */
export default memo(function Toolbox({onCamera}: {onCamera?: () => void}) {
  const open = useDesign(s => s.toolbox), tool = useDesign(s => s.tool), flat = useDesign(s => s.view === '2d'), set = useDesign.getState().set
  const tab = useToolTab(s => s.tab), setTab = (tab: ToolTab) => useToolTab.setState({tab})
  const design = useSettledDesign(), warnings = useMemo(() => validateDesign(design), [design]), serious = warnings.filter(w => w.level !== 'info').length
  useEffect(() => { const slash = (e: KeyboardEvent) => { if (e.key !== '/' || e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; e.preventDefault(); useDesign.getState().set({toolbox: true}); setTab('add'); window.setTimeout(() => document.querySelector<HTMLInputElement>('.sd-toolbox .sd-search input')?.focus(), 30) }; window.addEventListener('keydown', slash); return () => window.removeEventListener('keydown', slash) }, [])
  if (!open) return <nav className="sd-toolbox is-closed" aria-label="Toolbox">
    <button type="button" title="Open the toolbox" aria-label="Open the toolbox" onClick={() => set({toolbox: true})}><PanelLeftOpen size={17}/></button><hr/>
    {SHELVES.map(s => { const Icon = ICONS[s.id]; return <button key={s.id} type="button" title={s.label} aria-label={s.label} onClick={() => { set({toolbox: true}); setTab('add'); if (!useShelf.getState().open.includes(s.id)) toggleOpen(s.id) }}><Icon size={17}/></button> })}<hr/>
    <button type="button" title="Campus list" aria-label="Campus list" onClick={() => { set({toolbox: true}); setTab('campus') }}><ListTree size={17}/></button>
  </nav>
  return <aside className="sd-toolbox" aria-label="Toolbox">
    <div className="sd-toolbox-head"><div className="sd-tools" role="group" aria-label="Tools">{TOOLS.filter(t => flat || !t.flat).map(t => <button key={t.tool} type="button" className={tool === t.tool ? 'is-active' : ''} aria-pressed={tool === t.tool} aria-label={t.label} title={t.label + ' (' + t.key + ')'} onClick={() => pickTool(t.tool)}>{t.tool === 'wall' ? <i className="sd-wall-icon"/> : <t.icon size={16}/>}</button>)}</div>
      <button type="button" className="sd-hide" title="Hide the toolbox" aria-label="Hide the toolbox" onClick={() => set({toolbox: false})}><PanelLeftClose size={16}/></button></div>
    <div className="sd-toolbox-tabs" role="tablist" aria-label="Toolbox">{([['add', 'Add', Plus], ['campus', 'Campus', ListTree], ['checks', 'Checks', AlertTriangle]] as const).map(([id, label, Icon]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}><Icon size={13}/> {label}{id === 'checks' && serious > 0 && <em>{serious}</em>}</button>)}</div>
    {tab === 'add' ? <AddTab onCamera={onCamera}/> : <div className="sd-toolbox-scroll">{tab === 'campus' ? <Hierarchy/> : <><Warnings list={warnings}/><h5>Classroom templates</h5><Templates/></>}</div>}
  </aside>
})
