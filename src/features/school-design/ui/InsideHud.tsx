import {useEffect, useMemo, useRef, type PointerEvent, type ReactNode} from 'react'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Footprints, Gauge, MousePointer2, RotateCcw, RotateCw, X} from 'lucide-react'
import {containsPoint, floorName, roomCode, sortedFloors} from '../geometry'
import {footprintPath} from '../footprint'
import {isInside, useDesign} from '../store'
import {startAtEntrance, startInRoom, walkWorld} from '../walk'
import {changeSpeed, held, stopLooking, stopWalk, useWalk, walkApi, type Move} from '../walkStore'

/** Everything shown over the 3D view while walking or while looking from a planned camera. `onNext` steps through the cameras. */
export default function InsideHud({onNext}: {onNext?: (step: 1 | -1) => void}) {
  const on = useDesign(isInside), from = useDesign(s => s.viewFrom), top = useRef<HTMLSpanElement>(null)
  // on a phone the buttons are far below the picture
  useEffect(() => { if (on) top.current?.parentElement?.scrollIntoView({block: 'nearest'}) }, [on, from?.id])
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape' || document.pointerLockElement) return; e.preventDefault(); if (useDesign.getState().viewFrom) stopLooking(); else stopWalk() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [on])
  if (!on) return null
  return <><span ref={top} hidden/>{from ? <LookBar onNext={onNext}/> : <WalkBar/>}</>
}

function LookBar({onNext}: {onNext?: (step: 1 | -1) => void}) {
  const from = useDesign(s => s.viewFrom), walking = useDesign(s => !!s.walk)
  if (!from) return null
  return <div className="sd-inside is-camera">
    <div className="sd-inside-top"><div className="sd-inside-title"><b>{from.title}</b><span>{from.place}</span></div>
      <button type="button" onClick={stopLooking}><X size={14}/> {walking ? 'Back to the walk' : 'Close view'}</button></div>
    <p className="sd-sim" role="note"><b>Simulation from the plan, not real video.</b> The tilt is estimated.{from.fov > 105 ? ' Drag to look around the full ' + Math.round(from.fov) + '° angle.' : ''}</p>
    {onNext && <div className="sd-inside-pad"><button type="button" onClick={() => onNext(-1)}><ChevronLeft size={16}/> Previous</button><button type="button" onClick={() => onNext(1)}>Next camera <ChevronRight size={16}/></button></div>}
  </div>
}

function WalkBar() {
  const at = useWalk(s => s.at), locked = useWalk(s => s.locked), speed = useWalk(s => s.speed), design = useDesign(s => s.design)
  const goTo = (value: string) => {
    const w = walkWorld(design), room = design.rooms.find(r => r.id === value), b = design.buildings.find(x => x.id === value)
    if (room) walkApi.goTo(startInRoom(w, room)); else if (b) walkApi.goTo(startAtEntrance(w, b))
  }
  const hold = (m: Move, label: string, icon: ReactNode) => {
    const up = () => { held.delete(m) }
    return <button type="button" aria-label={label} title={label} onContextMenu={e => e.preventDefault()} onPointerDown={(e: PointerEvent<HTMLButtonElement>) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); walkApi.press(m) }} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>{icon}</button>
  }
  return <div className="sd-inside">
    <div className="sd-inside-top"><Footprints size={16}/><div className="sd-inside-title" role="status"><b>{at?.place ?? 'Walk view'}</b><span>{at?.building ? at.building + ' · ' + floorName(at.level) : 'Campus grounds'}</span></div>
      <select aria-label="Go to" value="" onChange={e => { goTo(e.target.value); e.target.blur() }}>
        <option value="" disabled>Go to…</option>
        {design.buildings.map(b => <optgroup key={b.id} label={b.name}><option value={b.id}>Main entrance</option>
          {sortedFloors(b).flatMap(f => design.rooms.filter(r => r.floorId === f.id).map(r => <option key={r.id} value={r.id}>{floorName(f.level)}, {roomCode(design, r)} {r.name}</option>))}</optgroup>)}
      </select>
      <button type="button" className="sd-only-mouse" title="Look around by moving the mouse. Esc gives the mouse back" onClick={() => walkApi.lockMouse()}><MousePointer2 size={14}/> Mouse look</button>
      <button type="button" className="is-exit" onClick={stopWalk}><X size={14}/> Exit Walk Mode</button></div>
    <div className="sd-walk-guide">
      <span className="sd-only-mouse"><kbd>↑</kbd><kbd>↓</kbd> walk</span><span className="sd-only-mouse"><kbd>←</kbd><kbd>→</kbd> sideways</span><span className="sd-only-mouse"><kbd>Shift</kbd> faster</span>
      <span className="sd-only-mouse">{locked ? <><b>Mouse</b> looks around</> : <><b>Click the view</b> to look with the mouse</>}</span><span className="sd-only-mouse"><kbd>Esc</kbd> {locked ? 'free the mouse' : 'exit'}</span>
      <span className="sd-only-touch">Slide a finger to look around. Hold the arrows to walk.</span>
      <span className="sd-speed" role="group" aria-label="Walking speed"><Gauge size={14}/><button type="button" aria-label="Slower" onClick={() => changeSpeed(-1)}>−</button><b aria-live="polite">{speed.toFixed(1)} m/s</b><button type="button" aria-label="Faster" onClick={() => changeSpeed(1)}>+</button><i className="sd-only-mouse">wheel</i></span>
    </div>
    <MiniPlan/>
    <div className="sd-inside-pad is-walk">{hold('turnLeft', 'Turn left', <RotateCcw size={17}/>)}{hold('left', 'Step left', <ArrowLeft size={17}/>)}{hold('forward', 'Walk forward', <ArrowUp size={17}/>)}{hold('back', 'Walk back', <ArrowDown size={17}/>)}{hold('right', 'Step right', <ArrowRight size={17}/>)}{hold('turnRight', 'Turn right', <RotateCw size={17}/>)}</div>
  </div>
}

/** Small plan of the floor the person is on, with an arrow where they look. */
function MiniPlan() {
  const at = useWalk(s => s.at), landmarks = useWalk(s => s.landmarks), design = useDesign(s => s.design)
  const box = useMemo(() => {
    const bs = design.buildings, x0 = Math.min(...bs.map(b => b.x - b.width / 2)) - 8, x1 = Math.max(...bs.map(b => b.x + b.width / 2)) + 8, z0 = Math.min(...bs.map(b => b.z - b.depth / 2)) - 8, z1 = Math.max(...bs.map(b => b.z + b.depth / 2)) + 8
    return {x0, z0, w: x1 - x0, h: z1 - z0}
  }, [design])
  if (!at || !Number.isFinite(box.w)) return null
  const u = Math.max(box.w / 150, box.h / 100), here = design.rooms.find(r => containsPoint(r, at.x, at.z) && design.buildings.some(b => b.floors.some(f => f.id === r.floorId && f.level === at.level)))
  const px = Math.max(box.x0 + 5 * u, Math.min(box.x0 + box.w - 5 * u, at.x)), pz = Math.max(box.z0 + 5 * u, Math.min(box.z0 + box.h - 5 * u, at.z))
  return <svg className="sd-miniplan" viewBox={[box.x0, box.z0, box.w, box.h].join(' ')} width={box.w / u} height={box.h / u} role="img" aria-label="Where you are on the plan">
    {design.buildings.map(b => <g key={b.id}><path className="is-building" d={footprintPath(b)} strokeWidth={1.4 * u}/>
      {design.rooms.filter(r => b.floors.some(f => f.id === r.floorId && f.level === at.level)).map(r => <rect key={r.id} className={r === here ? 'is-here' : ''} x={r.x - r.width / 2} y={r.z - r.depth / 2} width={r.width} height={r.depth} strokeWidth={0.8 * u}/>)}</g>)}
    {landmarks.filter(l => Math.abs(l.feet - at.feet) < 1.7).map(l => <circle key={l.id} cx={l.x} cy={l.z} r={2.6 * u}/>)}
    <path transform={`translate(${px} ${pz}) rotate(${-at.yaw * 180 / Math.PI}) scale(${u})`} d="M0-7 5 5 0 2.5-5 5Z"/>
  </svg>
}
