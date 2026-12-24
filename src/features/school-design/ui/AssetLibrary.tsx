import {useMemo, useState} from 'react'
import {Canvas} from '@react-three/fiber'
import {OrbitControls} from '@react-three/drei'
import {Matrix4} from 'three'
import {Armchair, Boxes, Building2, Bus, Cctv, DoorOpen, Flower2, Footprints, LayoutGrid, Search, Shapes, Sparkles, SquareDashed, TreePine, X} from 'lucide-react'
import {CATEGORIES, assetOf, searchAssets, type AssetDef, type Category} from '../assets'
import {useDesign} from '../store'
import {geometryOf, material, partMatrix} from '../scene/materials'

const ICONS: Record<Category, typeof Building2> = {
  Blocks: Boxes, Campus: LayoutGrid, Buildings: Building2, Structure: Shapes, Rooms: SquareDashed, 'Doors & Windows': DoorOpen,
  Stairs: Footprints, Furniture: Armchair, Vehicles: Bus, Landscape: TreePine, Decorations: Flower2,
}

function PreviewModel({asset}: {asset: AssetDef}) {
  const scale = 1.6 / Math.max(asset.w, asset.h, asset.d)
  if (asset.special) {
    const h = asset.special === 'building' ? asset.h * 2 : asset.h
    return <group scale={scale}><mesh position={[0, h / 2, 0]}><boxGeometry args={[asset.w, h, asset.d]}/><meshStandardMaterial color={asset.color} transparent opacity={asset.special === 'room' ? 0.55 : 1}/></mesh></group>
  }
  return <group scale={scale} position={[0, -asset.h * scale / 2, 0]}>
    {asset.parts.map((p, i) => <mesh key={i} geometry={geometryOf(p.shape)} material={material(p.c === 'main' ? asset.color : p.c, p.f)} matrixAutoUpdate={false}
      matrix={partMatrix(p, asset.w, asset.h, asset.d, new Matrix4())}/>)}
  </group>
}

export function AssetPreview({assetKey}: {assetKey: string}) {
  const a = assetOf(assetKey)
  return <div className="sd-preview">
    <Canvas camera={{position: [2.2, 1.6, 2.4], fov: 40}} dpr={[1, 1.5]}>
      <hemisphereLight args={['#ffffff', '#8C7B5E', 1]}/><directionalLight position={[3, 5, 2]} intensity={1.6}/>
      <PreviewModel asset={a}/>
      <OrbitControls autoRotate autoRotateSpeed={2.4} enableZoom={false} enablePan={false}/>
    </Canvas>
    <div className="sd-preview-meta"><b>{a.label}</b><span>{a.w} × {a.d} × {a.h} m{a.seats ? ' · ' + a.seats + ' seat' + (a.seats > 1 ? 's' : '') : ''}</span></div>
  </div>
}

export default function AssetLibrary({onClose, onCamera}: {onClose: () => void; onCamera?: () => void}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category | 'All'>('All')
  const [hover, setHover] = useState('bench2')
  const placing = useDesign(s => s.placing)
  const set = useDesign(s => s.set)
  const list = useMemo(() => searchAssets(query, category), [query, category])
  const grouped = useMemo(() => CATEGORIES.map(c => [c, list.filter(a => a.category === c)] as const).filter(([, l]) => l.length), [list])
  // cameras are kept by Campus Safety, not in the design itself
  const camera = onCamera && category === 'All' && 'cctv security camera campus safety'.includes(query.trim().toLowerCase())
  const pick = (a: AssetDef) => {
    const st = useDesign.getState()
    set({tool: 'place', placing: a.key, selection: [], level: a.special === 'building' || a.category === 'Campus' || a.category === 'Vehicles' || a.category === 'Landscape' ? st.level : Math.max(0, st.level)})
  }
  return <aside className="sd-library" aria-label="Asset library">
    <div className="sd-panel-head"><h3><Sparkles size={15}/> All objects</h3><button type="button" className="sd-link" onClick={onClose} aria-label="Close"><X size={14}/></button></div>
    <label className="sd-search"><Search size={14}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search assets"/></label>
    <div className="sd-chips" role="tablist">
      {(['All', ...CATEGORIES] as const).map(c => <button key={c} type="button" role="tab" aria-selected={category === c} className={category === c ? 'is-active' : ''} onClick={() => setCategory(c)}>{c}</button>)}
    </div>
    <div className="sd-asset-scroll">
      {camera && <div className="sd-asset-group"><h5><Cctv size={13}/> Campus Safety</h5><div className="sd-asset-grid"><button type="button" className="sd-asset" onClick={onCamera} title="Add a security camera to the plan">
        <span className="sd-swatch" style={{background: '#E8EEF2'}}><Cctv size={14}/></span><span>CCTV camera</span></button></div></div>}
      {grouped.map(([cat, items]) => {
        const Icon = ICONS[cat]
        return <div key={cat} className="sd-asset-group">
          <h5><Icon size={13}/> {cat}</h5>
          <div className="sd-asset-grid">
            {items.map(a => <button key={a.key} type="button" draggable className={'sd-asset' + (placing === a.key ? ' is-active' : '')}
              onClick={() => pick(a)} onMouseEnter={() => setHover(a.key)} onFocus={() => setHover(a.key)}
              onDragStart={e => { e.dataTransfer.setData('text/sd-asset', a.key); e.dataTransfer.effectAllowed = 'copy' }}
              title={a.label + ' · ' + a.w + ' × ' + a.d + ' m · drag onto the plan or click then click the plan'}>
              <span className="sd-swatch" style={{background: a.color}}><Icon size={14}/></span>
              <span>{a.label}</span>
            </button>)}
          </div>
        </div>
      })}
      {!grouped.length && !camera && <p className="sd-empty">No assets match “{query}”.</p>}
    </div>
    <AssetPreview assetKey={hover}/>
  </aside>
}
