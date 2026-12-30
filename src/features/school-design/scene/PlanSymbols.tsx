import {memo} from 'react'
import {assetOf, isSeatingBench} from '../assets'
import {benchCapacity, isTeachingBoard} from '../examSync'
import {ROOM_TYPES, seatOffsets, type Rect} from '../geometry'
import {SIDES, facades, roomSideHoles, roomWall, sideAxes, wallObjectHoles, type Hole} from '../openings'
import {innerCorners, type Edge} from '../footprint'
import type {Building, DesignObject, Floor, Room} from '../types'

/**
 * Architectural drawing symbols for the 2D plan, in metres (x right = east, y down = south).
 * The editor, the exported floor plans and the printed room plans all draw with these, so they always match.
 */

/** Light drawing colours are the fallbacks; the workspace overrides the --bp-* variables for its themes. */
export const PLAN_CSS = `
.bp{font-family:Inter,system-ui,Arial,sans-serif}
.bp text{user-select:none;pointer-events:none}
.bp-wall{fill:var(--bp-wall,#27313B)}
.bp-wall.is-partition{fill:var(--bp-partition,#46525E)}
.bp-line{fill:none;stroke:var(--bp-ink,#3A4651);stroke-width:.025}
.bp-thin{fill:none;stroke:var(--bp-ink,#3A4651);stroke-width:.012}
.bp-dash{fill:none;stroke:var(--bp-soft,#8995A1);stroke-width:.02;stroke-dasharray:.08 .06}
.bp-arc{fill:var(--bp-swing,rgba(39,49,59,.05));stroke:var(--bp-soft,#8995A1);stroke-width:.014}
.bp-leaf{fill:var(--bp-door,#8A5E3B)}
.bp-glass{fill:var(--bp-glass,#CDE8F3);stroke:var(--bp-ink,#3A4651);stroke-width:.014}
.bp-slab{fill:var(--bp-slab,#F1EEE7)}
.bp-wood{fill:var(--bp-wood,#EBD7BC);stroke:var(--bp-wood-line,#8A6239);stroke-width:.018}
.bp-metal{fill:var(--bp-metal,#DDE2E6);stroke:var(--bp-ink,#3A4651);stroke-width:.018}
.bp-seat{fill:var(--bp-paper,#fff);stroke:var(--bp-wood-line,#8A6239);stroke-width:.016}
.bp-seat.is-off{fill:var(--bp-off,#D5DADF);stroke:var(--bp-soft,#8995A1)}
.bp-seat.is-reserved{fill:var(--bp-reserved,#FCD34D);stroke:#B45309}
.bp-seat.is-free{fill:var(--bp-free,#BBF0CB);stroke:#15803D}
.bp-seat.is-taken{fill:var(--bp-taken,#BFD7FE);stroke:#1D4ED8}
.bp-seat.is-picked{stroke:var(--bp-pick,#DC2626);stroke-width:.05}
.bp-seat.is-match{stroke:var(--bp-select,#D97706);stroke-width:.05}
.bp-text{fill:var(--bp-text,#1B232B)}
.bp-muted{fill:var(--bp-muted,#5D6873)}
.bp-seat-text{fill:#14202B}
.bp-bench-id{fill:var(--bp-wood-text,#6B4522);font-weight:700}
`

export interface SeatView { status: 'free' | 'taken' | 'reserved' | 'off'; /** group colour (paper or class) */ color?: string; name?: string; sub?: string; title?: string; picked?: boolean; match?: boolean }
export type SeatMap = Map<string, SeatView>
export const planSeatKey = (benchId: string, seat: number) => benchId + '#' + seat

/** Stretches of wall left over between openings. */
export function wallRuns(length: number, holes: Hole[]): [number, number][] {
  const out: [number, number][] = []
  let u = 0
  for (const h of [...holes].sort((a, b) => a.u0 - b.u0)) { if (h.u0 > u + 0.001) out.push([u, h.u0]); u = Math.max(u, h.u1) }
  if (length > u + 0.001) out.push([u, length])
  return out
}

/** Built-in door or window drawn in a wall (rooms and facades that do not use door objects). */
function BuiltIn({h, x, z, angle, t}: {h: Hole; x: number; z: number; angle: number; t: number}) {
  const w = h.u1 - h.u0
  return <g transform={`translate(${x} ${z}) rotate(${angle})`}>
    {h.kind === 'window' ? <WindowSymbol w={w} d={t}/> : h.v1 > 2.4 ? <DoubleDoor w={w}/> : <SwingDoor w={w}/>}
  </g>
}

/** Four walls of a room or building with their openings cut out. */
export const WallRing = memo(function WallRing({rect, edges, thickness, holes, builtIn, partition, className}: {rect: Rect; /** walls of a building that is not a plain rectangle */ edges?: Edge[]; thickness: number; holes: Hole[][]; builtIn: boolean; partition?: boolean; className?: string}) {
  return <g className={className}>
    {(edges ?? SIDES.map(side => ({side, ...sideAxes(rect, side)}))).map((a, i) => {
      const t = thickness, side = a.side
      const mid = (u: number) => ({x: a.start.x + a.dx * u + a.nx * t / 2, z: a.start.z + a.dz * u + a.nz * t / 2})
      const inward = {north: 0, south: 180, east: 90, west: 270}[side]
      return <g key={i}>
        {wallRuns(a.length, holes[i]).map(([u0, u1]) => {
          const x0 = a.start.x + a.dx * u0, z0 = a.start.z + a.dz * u0
          const x1 = a.start.x + a.dx * u1 + a.nx * t, z1 = a.start.z + a.dz * u1 + a.nz * t
          return <rect key={u0} className={'bp-wall' + (partition ? ' is-partition' : '')} x={Math.min(x0, x1)} y={Math.min(z0, z1)} width={Math.abs(x1 - x0)} height={Math.abs(z1 - z0)}/>
        })}
        {builtIn && holes[i].filter(h => h.kind !== 'entrance' || h.v1 >= 2.6).map(h => { const p = mid((h.u0 + h.u1) / 2); return <BuiltIn key={'h' + h.u0} h={h} x={p.x} z={p.z} angle={inward} t={t}/> })}
      </g>
    })}
  </g>
}, (a, b) => a.thickness === b.thickness && a.className === b.className && a.builtIn === b.builtIn && a.partition === b.partition && a.rect.x === b.rect.x && a.rect.z === b.rect.z && a.rect.width === b.rect.width && a.rect.depth === b.rect.depth && JSON.stringify([a.holes, a.edges]) === JSON.stringify([b.holes, b.edges]))

const n = (v: number) => Number(v.toFixed(3))
function SwingDoor({w}: {w: number}) {
  return <g>
    <path className="bp-arc" d={`M ${n(-w / 2)} 0 L ${n(-w / 2)} ${n(w)} A ${n(w)} ${n(w)} 0 0 0 ${n(w / 2)} 0 Z`}/>
    <rect className="bp-leaf" x={-w / 2} y={0} width={0.045} height={w}/>
  </g>
}
function DoubleDoor({w}: {w: number}) {
  const r = w / 2
  return <g>
    <path className="bp-arc" d={`M ${n(-r)} 0 L ${n(-r)} ${n(r)} A ${n(r)} ${n(r)} 0 0 0 0 0 Z`}/>
    <path className="bp-arc" d={`M ${n(r)} 0 L ${n(r)} ${n(r)} A ${n(r)} ${n(r)} 0 0 1 0 0 Z`}/>
    <rect className="bp-leaf" x={-r} y={0} width={0.045} height={r}/><rect className="bp-leaf" x={r - 0.045} y={0} width={0.045} height={r}/>
  </g>
}
function WindowSymbol({w, d}: {w: number; d: number}) {
  return <g><rect className="bp-glass" x={-w / 2} y={-d / 2} width={w} height={d}/><line className="bp-line" x1={-w / 2} x2={w / 2} y1={0} y2={0}/></g>
}

/** Seats of a bench: plain numbered seats while designing, coloured and named when seating is shown. */
function Seats({o, views, detail, onSeat}: {o: DesignObject; views?: SeatMap; detail: number; onSeat?: (o: DesignObject, seat: number, e: React.MouseEvent) => void}) {
  const count = isSeatingBench(o.asset) ? benchCapacity(o) : Math.max(1, o.seats ?? 1)
  const offs = seatOffsets({...o, seats: count}), pitch = o.width / count
  const size = Math.min(0.36, pitch - 0.05)
  return <>{offs.map((x, i) => {
    const seat = i + 1, v = views?.get(planSeatKey(o.id, seat))
    const off = !!o.unavailable || (o.unavailableSeats ?? []).includes(seat), reserved = (o.reservedSeats ?? []).includes(seat)
    const status = v?.status ?? (off ? 'off' : reserved ? 'reserved' : '')
    const big = !!views
    const w = big ? Math.min(0.62, pitch - 0.04) : size, h = big ? 0.42 : Math.min(0.3, o.depth * 0.42)
    const z = big ? Math.min(0.2, o.depth / 2 - 0.1) : Math.min(0.25, o.depth / 2 - h / 2 + 0.04)
    const chars = Math.max(3, Math.floor(w / 0.058))
    return <g key={seat} transform={`translate(${n(x)} ${n(z)})`} className={onSeat ? 'bp-click' : undefined} data-seat={onSeat ? planSeatKey(o.id, seat) : undefined}
      onPointerDown={onSeat ? e => { if (e.button === 0) e.stopPropagation() } : undefined} onClick={onSeat ? e => { e.stopPropagation(); onSeat(o, seat, e) } : undefined}>
      {v?.title && <title>{v.title}</title>}
      <rect className={'bp-seat' + (status ? ' is-' + status : '') + (v?.picked ? ' is-picked' : v?.match ? ' is-match' : '')} x={-w / 2} y={-h / 2} width={w} height={h} rx={0.06}/>
      <g transform={`rotate(${o.rotation})`}>
        {v?.color && <circle cx={-w / 2 + 0.07} cy={-h / 2 + 0.07} r={0.045} fill={v.color}/>}
        {status === 'off' ? <path d="M -.07 -.07 L .07 .07 M .07 -.07 L -.07 .07" className="bp-line"/>
          : detail > 0 && v?.name && detail > 1 ? <>
            <text className="bp-seat-text" textAnchor="middle" y={0.0} fontSize={0.1} fontWeight={700}>{cut(v.name, chars)}</text>
            <text className="bp-seat-text" textAnchor="middle" y={0.12} fontSize={0.085}>{cut(v.sub ?? '', chars + 1)}</text>
          </> : detail > 0 && <text className={big ? 'bp-seat-text' : 'bp-muted'} textAnchor="middle" y={0.045} fontSize={0.13} fontWeight={600}>{status === 'reserved' && !v?.name ? 'R' : seat}</text>}
      </g>
    </g>
  })}</>
}
const cut = (s: string, max: number) => s.length <= max ? s : s.slice(0, Math.max(1, max - 1)) + '…'

export interface SymbolProps {
  o: DesignObject
  benchNo?: string
  /** 0 = outlines, 1 = bench and seat numbers, 2 = names */
  detail: number
  holes?: Hole[]
  views?: SeatMap
  onSeat?: (o: DesignObject, seat: number, e: React.MouseEvent) => void
}

/** Top view of one object, drawn around its centre and unrotated. */
function Shape({o, benchNo, detail, holes, views, onSeat}: SymbolProps) {
  const a = assetOf(o.asset), w = o.width, d = o.depth
  const box = (cls: string, rx = 0.03) => <rect className={cls} x={-w / 2} y={-d / 2} width={w} height={d} rx={rx}/>
  const cross = <path className="bp-thin" d={`M ${n(-w / 2)} ${n(-d / 2)} L ${n(w / 2)} ${n(d / 2)} M ${n(w / 2)} ${n(-d / 2)} L ${n(-w / 2)} ${n(d / 2)}`}/>
  const back = (cls: string) => <><rect className={cls} x={-w / 2} y={-d / 2} width={w} height={d * 0.82} rx={0.07}/><rect className={cls} x={-w / 2} y={d / 2 - d * 0.18} width={w} height={d * 0.18} rx={0.03}/></>
  if (isSeatingBench(o.asset)) return <g opacity={o.unavailable ? 0.65 : 1}>
    <rect className="bp-wood" x={-w / 2} y={-d / 2} width={w} height={d * 0.52} rx={0.03}/>
    <rect className="bp-wood" x={-w / 2} y={d * 0.12} width={w} height={d * 0.38} rx={0.03}/>
    {benchNo && detail > 0 && <g transform={`translate(0 ${n(-d * 0.27)}) rotate(${o.rotation})`}><text className="bp-bench-id" textAnchor="middle" y={0.05} fontSize={Math.min(0.16, w * 0.24)}>{benchNo}</text></g>}
    <Seats o={o} views={views} detail={detail} onSeat={onSeat}/>
  </g>
  switch (o.asset) {
    case 'wall': return <>{wallRuns(w, holes ?? []).map(([u0, u1]) => <rect key={u0} className="bp-wall" x={u0 - w / 2} y={-d / 2} width={u1 - u0} height={d}/>)}<rect x={-w / 2} y={-d / 2 - 0.05} width={w} height={d + 0.1} fill="transparent"/></>
    case 'boundary_wall': return box('bp-wall is-partition', 0)
    case 'pillar': return box('bp-wall', 0)
    case 'round_pillar': return <ellipse className="bp-wall" rx={w / 2} ry={d / 2}/>
    case 'door': return <><SwingDoor w={w}/><rect x={-w / 2} y={-d / 2} width={w} height={d} fill="transparent"/></>
    case 'double_door': return <><DoubleDoor w={w}/><rect x={-w / 2} y={-d / 2} width={w} height={d} fill="transparent"/></>
    case 'glass_door': return <><rect className="bp-glass" x={-w / 2} y={-d * 0.3} width={w} height={d * 0.6}/><line className="bp-line" x1={0} x2={0} y1={-d / 2} y2={d / 2}/></>
    case 'sliding_door': return <><rect className="bp-glass" x={-w / 2} y={-d * 0.4} width={w * 0.54} height={d * 0.36}/><rect className="bp-glass" x={-w * 0.04} y={d * 0.04} width={w * 0.54} height={d * 0.36}/></>
    case 'window': case 'window_plain': case 'window_sliding': case 'window_tall': case 'window_louvre': case 'ventilator': return <WindowSymbol w={w} d={Math.min(d, 0.2)}/>
    case 'chair': case 'teacher_chair': case 'auditorium_seat': return back(o.asset === 'chair' ? 'bp-wood' : 'bp-metal')
    case 'blackboard': case 'whiteboard': case 'smartboard': case 'notice_board': return <><rect fill={o.color ?? a.color} stroke="#3A4651" strokeWidth={0.014} x={-w / 2} y={-Math.max(d, 0.1) / 2} width={w} height={Math.max(d, 0.1)}/>
      {isTeachingBoard(o.asset) && detail > 0 && <text className="bp-muted" textAnchor="middle" y={0.26} fontSize={0.13} letterSpacing={0.04} transform={o.rotation === 180 ? 'rotate(180 0 .21)' : undefined}>{a.label.toUpperCase()}</text>}</>
    case 'computer_desk': return <>{box('bp-wood')}<rect className="bp-metal" x={-w * 0.22} y={-d * 0.38} width={w * 0.44} height={d * 0.2}/><rect className="bp-metal" x={-w * 0.18} y={-d * 0.05} width={w * 0.36} height={d * 0.16}/></>
    case 'office_desk': case 'reception_desk': return <>{box('bp-wood')}<rect className="bp-metal" x={-w * 0.15} y={-d * 0.3} width={w * 0.4} height={d * 0.16}/></>
    case 'round_table': return <ellipse className="bp-wood" rx={w / 2} ry={d / 2}/>
    case 'sofa': return <>{box('bp-metal', 0.1)}<rect className="bp-thin" x={-w * 0.4} y={-d * 0.2} width={w * 0.8} height={d * 0.66} rx={0.06}/></>
    case 'toilet_stall': return <>{box('bp-seat', 0)}<ellipse className="bp-metal" cy={-d * 0.25} rx={w * 0.2} ry={d * 0.17}/></>
    case 'wash_basin': case 'urinal': return <>{box('bp-seat', 0.06)}<ellipse className="bp-glass" rx={w * 0.3} ry={d * 0.28}/></>
    case 'entrance_steps': return <>{box('bp-slab', 0)}{[-1 / 6, 1 / 6].map(f => <line key={f} className="bp-thin" x1={-w / 2} x2={w / 2} y1={f * d} y2={f * d}/>)}</>
    case 'locker': case 'storage_rack': case 'filing_cabinet': case 'cupboard': return <>{box('bp-metal')}{cross}</>
    case 'open_shelf': case 'bookshelf': return <>{box('bp-wood')}{[-0.25, 0, 0.25].map(f => <line key={f} className="bp-thin" x1={f * w} x2={f * w} y1={-d / 2} y2={d / 2}/>)}</>
    case 'lab_table': return <>{box('bp-metal')}<rect className="bp-glass" x={w * 0.22} y={-d * 0.25} width={w * 0.18} height={d * 0.5} rx={0.04}/></>
    case 'elevator': return <>{box('bp-metal', 0)}{cross}</>
    case 'stairs': return <>{box('bp-slab', 0)}{Array.from({length: 13}, (_, i) => <line key={i} className="bp-thin" x1={-w / 2} x2={w / 2} y1={-d / 2 + i * d / 12} y2={-d / 2 + i * d / 12}/>)}
      <path className="bp-line" d={`M 0 ${n(-d * 0.42)} V ${n(d * 0.4)} M -.14 ${n(d * 0.4 - 0.2)} L 0 ${n(d * 0.4)} L .14 ${n(d * 0.4 - 0.2)}`}/>{detail > 0 && <text className="bp-text" x={0.12} y={0} fontSize={0.24} fontWeight={700}>UP</text>}</>
    case 'ramp': return <>{box('bp-slab', 0)}<path className="bp-line" d={`M 0 ${n(-d * 0.42)} V ${n(d * 0.4)} M -.14 ${n(d * 0.4 - 0.2)} L 0 ${n(d * 0.4)} L .14 ${n(d * 0.4 - 0.2)}`}/></>
    case 'stage': return <>{box('bp-wood', 0)}<rect className="bp-thin" x={-w / 2 + 0.12} y={-d / 2 + 0.12} width={Math.max(0.01, w - 0.24)} height={Math.max(0.01, d - 0.24)}/></>
  }
  // above head height (fans, lights, ceilings): dashed, as on an architect's plan
  if (o.y >= 2) return a.w === a.d && o.asset.includes('fan') ? <g><circle className="bp-dash" r={w / 2}/><path className="bp-dash" d={`M ${n(-w / 2)} 0 H ${n(w / 2)} M 0 ${n(-d / 2)} V ${n(d / 2)}`}/></g> : box('bp-dash', 0)
  if (a.surface) return <rect x={-w / 2} y={-d / 2} width={w} height={d} rx={0.1} fill={o.color ?? a.color} opacity={0.4}/>
  if (a.category === 'Landscape' && Math.abs(w - d) < 0.2) return <g><circle r={w / 2} fill={o.color ?? a.color} opacity={0.35} stroke={o.color ?? a.color} strokeWidth={0.05}/><circle r={w * 0.08} fill="#6E4B31"/></g>
  if (a.category === 'Vehicles') return <g>{box('bp-metal', Math.min(w, d) * 0.2)}<rect className="bp-glass" x={w * 0.2} y={-d * 0.36} width={w * 0.12} height={d * 0.72} rx={0.1}/></g>
  if (a.category === 'Structure') return box('bp-slab', 0)
  return <>{box(a.parts[0]?.f === 'wood' ? 'bp-wood' : 'bp-metal')}{detail > 0 && w > 0.5 && <text className="bp-muted" textAnchor="middle" y={0.045} fontSize={0.12}>{cut(a.label, Math.floor(w / 0.065))}</text>}</>
}

const list = (v?: number[]) => v?.join() ?? ''
const sameObject = (a: DesignObject, b: DesignObject) => a === b || (a.x === b.x && a.z === b.z && a.rotation === b.rotation && a.width === b.width && a.depth === b.depth && a.asset === b.asset && a.color === b.color && a.y === b.y
  && a.seats === b.seats && a.unavailable === b.unavailable && a.locked === b.locked && list(a.unavailableSeats) === list(b.unavailableSeats) && list(a.reservedSeats) === list(b.reservedSeats))

export const ObjectSymbol = memo(function ObjectSymbol(p: SymbolProps) {
  return <g transform={`translate(${n(p.o.x)} ${n(p.o.z)}) rotate(${n(-p.o.rotation)})`}><Shape {...p}/></g>
}, (a, b) => sameObject(a.o, b.o) && a.benchNo === b.benchNo && a.detail === b.detail && a.views === b.views && a.onSeat === b.onSeat && JSON.stringify(a.holes) === JSON.stringify(b.holes))

const TYPE_COLOR = new Map(ROOM_TYPES.map(t => [t.value, t.color]))
export const roomFill = (r: Pick<Room, 'type'>) => TYPE_COLOR.get(r.type) ?? '#EEE'

export function RoomShell({room, openings: list}: {room: Room; openings: DesignObject[]}) {
  return <WallRing rect={room} thickness={roomWall(room)} holes={SIDES.map(s => roomSideHoles(room, s, list))} builtIn partition/>
}
export function BuildingShell({b, floor, openings: list}: {b: Building; floor: Floor; openings: DesignObject[]}) {
  const walls = facades(b, floor, list), t = b.wallThickness
  return <><WallRing rect={b} edges={walls.map(({holes: _, ...e}) => e)} thickness={t} holes={walls.map(w => w.holes)} builtIn/>
    {innerCorners(b).map(c => <rect key={c.x + ',' + c.z} className="bp-wall" x={c.sx < 0 ? c.x - t : c.x} y={c.sz < 0 ? c.z - t : c.z} width={t} height={t}/>)}</>
}
export const holesFor = (o: DesignObject, openings: DesignObject[]) => o.asset === 'wall' ? wallObjectHoles(o, openings) : undefined

/** Drawing order: floor finishes, walls, furniture, then openings and overhead items. */
export const drawOrder = (o: DesignObject) => {
  const a = assetOf(o.asset)
  if (a.surface || ['corridor', 'floor_slab', 'stage', 'balcony'].includes(o.asset)) return 0
  if (o.asset === 'wall') return 1
  if (o.y >= 2 && o.asset !== 'ventilator') return 4
  return a.category === 'Doors & Windows' ? 3 : 2
}

/** Dimension line between two points, offset sideways, with end ticks and text. `px` = metres per screen pixel. */
export function Dimension({x1, z1, x2, z2, px, strong}: {x1: number; z1: number; x2: number; z2: number; px: number; strong?: boolean}) {
  const len = Math.hypot(x2 - x1, z2 - z1)
  if (len < 0.02) return null
  const vertical = Math.abs(x2 - x1) < Math.abs(z2 - z1)
  let angle = Math.atan2(z2 - z1, x2 - x1) * 180 / Math.PI
  if (angle > 90 || angle <= -90) angle += 180
  if (vertical && Math.abs(Math.abs(angle) - 90) < 0.5) angle = -90
  const text = len.toFixed(2) + ' m', fs = (strong ? 11.5 : 10) * px, room = text.length * fs * 0.58
  const c = strong ? 'var(--bp-select,#C2570C)' : 'var(--bp-dim,#2B6CB0)'
  const tick = 4 * px, t = Math.atan2(z2 - z1, x2 - x1) + Math.PI / 4, tx = Math.cos(t) * tick, tz = Math.sin(t) * tick
  return <g className="bp-dim" pointerEvents="none">
    <path d={`M ${n(x1)} ${n(z1)} L ${n(x2)} ${n(z2)} M ${n(x1 - tx)} ${n(z1 - tz)} l ${n(2 * tx)} ${n(2 * tz)} M ${n(x2 - tx)} ${n(z2 - tz)} l ${n(2 * tx)} ${n(2 * tz)}`} stroke={c} strokeWidth={px} fill="none"/>
    {(room < len || strong) && <text transform={`translate(${n((x1 + x2) / 2)} ${n((z1 + z2) / 2)}) rotate(${n(angle)})`} textAnchor="middle" y={-3.5 * px} fontSize={fs} fontWeight={600} fill={c} stroke="var(--bp-paper,#fff)" strokeWidth={3 * px} paintOrder="stroke">{text}</text>}
  </g>
}
