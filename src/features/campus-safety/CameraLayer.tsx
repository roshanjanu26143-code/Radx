import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { DoubleSide, Shape } from 'three'
import { groundFromScreen, activeElevation } from '../school-design/scene/Interaction'
import { usePublishLabels, type Label } from '../school-design/scene/Labels'
import { useDesign } from '../school-design/store'
import { elevationAtLevel, snapTo } from '../school-design/geometry'
import { cameraState, type Camera, type CameraLocation } from './api'
import { coverage, direction, locationAt, locationOf, saveLocation, useCctv, wallsFor } from './cctv'
import { useSafety } from './store'

const NONE: Camera[] = []
const TONE = { good: '#15803D', warn: '#D97706', bad: '#DC2626', mute: '#64748B' }
function useShown() {
  const cameras = useSafety(s => s.list?.cameras) ?? NONE, draft = useCctv(s => s.draft), level = useDesign(s => s.level)
  return useMemo(() => cameras.map(c => ({ c, at: locationOf(c, draft) })).filter(({ at }) => at.x != null && at.z != null && (level < 0 || (at.level ?? 0) === level)), [cameras, draft, level])
}

/** Camera markers on the 2D plan, inside the plan's own metres. px = one screen pixel. */
export function CameraPlanLayer({ px, schoolId, editable }: { px: number; schoolId: string; editable: boolean }) {
  const shown = useShown(), design = useDesign(s => s.design), { rooms, campus } = design
  const { picked, placing, coverage: showCoverage, hot, set } = useCctv()
  const place = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const c = useSafety.getState().list?.cameras.find(x => x.id === placing), p = groundFromScreen(e.clientX, e.clientY), st = useDesign.getState()
    set({ placing: null }); if (!c || !p) return
    const at = locationAt(snapTo(p.x, 0.1), snapTo(p.z, 0.1), st.level, c.location.x == null ? undefined : c.location)
    set({ picked: c.id }); void saveLocation(schoolId, c, at)
  }
  const drag = (c: Camera, at: CameraLocation, how: 'move' | 'turn') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation(); e.preventDefault(); set({ picked: c.id })
    if (!editable) return
    const x0 = e.clientX, y0 = e.clientY; let last: CameraLocation | null = null
    const move = (ev: PointerEvent) => {
      if (!last && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return
      const p = groundFromScreen(ev.clientX, ev.clientY); if (!p) return
      if (how === 'move') last = locationAt(snapTo(p.x, 0.1), snapTo(p.z, 0.1), useDesign.getState().level, at)
      else { const deg = Math.atan2(p.x - at.x!, -(p.z - at.z!)) * 180 / Math.PI; last = { ...at, rotation: (Math.round(ev.shiftKey ? deg : deg / 5) * (ev.shiftKey ? 1 : 5) + 360) % 360 } }
      set({ draft: { id: c.id, at: last } })
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (last) void saveLocation(schoolId, c, last) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const hotRoom = rooms.find(r => r.id === hot?.roomId)
  return <g className="cs">
    {hotRoom && <rect className="cs-room-hot" pointerEvents="none" x={hotRoom.x - hotRoom.width / 2} y={hotRoom.z - hotRoom.depth / 2} width={hotRoom.width} height={hotRoom.depth} strokeWidth={3 * px}/>}
    {hot?.at.x != null && !shown.some(s => s.c.id === hot.cameraId) && <g className="cs-marker" transform={`translate(${hot.at.x} ${hot.at.z}) scale(${px})`}><circle className="cs-ping" r={17} strokeWidth={3}/><text y={-22} textAnchor="middle">Incident place</text></g>}
    {[...shown].sort((a, b) => +(a.c.id === picked) - +(b.c.id === picked)).map(({ c, at }) => {
      const on = c.id === picked, d = direction(at.rotation ?? 0), tone = cameraState(c).tone, alert = hot?.cameraId === c.id || c.top_priority === 'critical' || c.top_priority === 'high'
      return <g key={c.id} className={'cs-marker is-' + tone + (on ? ' is-picked' : '')} data-camera={c.code}>
        {(showCoverage || on) && <polygon className="cs-cone" points={coverage(at, wallsFor(design, at)).map(p => p.join()).join(' ')} strokeWidth={1.2 * px} pointerEvents="none"/>}
        <g transform={`translate(${at.x} ${at.z}) scale(${px})`} onPointerDown={drag(c, at, 'move')} role="button" tabIndex={0} aria-label={`${c.code} ${c.name}, ${cameraState(c).text}`} aria-pressed={on} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set({ picked: c.id }) } }}>
          <title>{`${c.code} · ${c.name} · ${cameraState(c).text}`}</title>
          {alert && <circle className="cs-ping" r={19} strokeWidth={3}/>}
          <circle r={14} fill="transparent"/>
          <g transform={`rotate(${at.rotation ?? 0})`}><path className="cs-body" strokeWidth={1.6} d="M-6 7V-4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2V7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2ZM-4-6-6-12H6L4-6Z"/></g>
          <circle className="cs-dot" r={3.6} cy={1.5}/>
          <text y={26} textAnchor="middle">{c.code}{at.state === 'outdated' ? ' ⚠' : ''}</text>
        </g>
        {on && editable && <g onPointerDown={drag(c, at, 'turn')}>
          <line x1={at.x! + d.x * 15 * px} y1={at.z! + d.z * 15 * px} x2={at.x! + d.x * 44 * px} y2={at.z! + d.z * 44 * px} stroke="#CC5803" strokeWidth={2 * px}/>
          <circle className="cs-aim" cx={at.x! + d.x * 48 * px} cy={at.z! + d.z * 48 * px} r={7.5 * px} strokeWidth={2.5 * px}><title>Drag to turn the camera</title></circle></g>}
      </g>
    })}
    {placing && <rect x={-campus.width * 2} y={-campus.depth * 2} width={campus.width * 4} height={campus.depth * 4} fill="transparent" style={{ cursor: 'crosshair' }} onPointerDown={place} data-place-layer/>}
  </g>
}

/** The same cameras inside the 3D school. */
export function Camera3DLayer() {
  const shown = useShown(), design = useDesign(s => s.design), level = useDesign(s => s.level), { picked, coverage: showCoverage, hot, set } = useCctv(), { invalidate } = useThree()
  const placed = useMemo(() => shown.map(({ c, at }) => {
    const b = design.buildings.find(x => x.id === at.building_id)
    return { c, at, floor: b ? elevationAtLevel(b, at.level ?? 0) : level > 0 ? activeElevation(level) : 0 }
  }), [shown, design, level])
  useEffect(() => { invalidate() }, [placed, picked, showCoverage, hot, invalidate])
  usePublishLabels('cctv', useMemo<Label[]>(() => placed.map(({ c, at, floor }) => ({ id: 'cam-' + c.id, kind: 'measure', x: at.x!, y: floor + (at.mount_height ?? 2.6) + 0.5, z: at.z!, title: (hot?.cameraId === c.id ? '⚠ ' : '') + c.code + ' ' + c.name, sub: '', active: c.id === picked, onClick: () => set({ picked: c.id }) })), [placed, picked, hot, set]))
  return <>{placed.map(({ c, at, floor }) => {
    const on = c.id === picked || hot?.cameraId === c.id, y = floor + (at.mount_height ?? 2.6), rad = -(at.rotation ?? 0) * Math.PI / 180
    const pts = coverage(at, wallsFor(design, at)), shape = new Shape()
    pts.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z))
    return <group key={c.id}>
      <group position={[at.x!, y, at.z!]} rotation={[0, rad, 0]} onClick={e => { e.stopPropagation(); set({ picked: c.id }) }}>
        <mesh castShadow rotation={[-0.25, 0, 0]}><boxGeometry args={[0.24, 0.22, 0.5]}/><meshStandardMaterial color={on ? '#FF9505' : '#F3F4F6'}/></mesh>
        <mesh position={[0, -0.05, -0.3]} rotation={[Math.PI / 2 - 0.25, 0, 0]}><cylinderGeometry args={[0.1, 0.1, 0.14, 16]}/><meshStandardMaterial color="#14171A"/></mesh>
        <mesh position={[0, 0.16, 0.1]}><sphereGeometry args={[0.07, 12, 12]}/><meshStandardMaterial color={TONE[cameraState(c).tone]} emissive={TONE[cameraState(c).tone]} emissiveIntensity={0.7}/></mesh>
      </group>
      {(showCoverage || on) && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, floor + 0.09, 0]}><shapeGeometry args={[shape]}/><meshBasicMaterial color={hot?.cameraId === c.id ? '#DC2626' : '#CC5803'} transparent opacity={on ? 0.36 : 0.2} side={DoubleSide} depthWrite={false}/></mesh>}
    </group>
  })}</>
}
