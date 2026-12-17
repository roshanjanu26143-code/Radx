// 2D classroom seating chart drawn from the room's saved School Design geometry.
// Front of the room is at the top. Every bench is drawn where it really is, at one uniform scale, with its actual
// bench identifier and the students on its seats (EMPTY for free seats). Used on screen (with manual reassignment),
// on the invigilator print, and as the mini map on student slips.

import {benchPolygon, rotateXZ, toView, viewSize, type BenchRec, type SeatingRoom, type Side} from './model'
import {chartExtent, type ChartTile} from './printLayout'

export interface Occupant { name: string; roll: string; note?: string; tone?: number }
export type SeatKey = string // `${benchNumber}#${seat}`
export const seatKey = (benchNumber: number, seat: number): SeatKey => benchNumber + '#' + seat

const TONES = ['#2563EB', '#D97706', '#059669', '#DB2777', '#7C3AED', '#0891B2', '#65A30D', '#DC2626']

function doorPoint(side: Side, offset: number, w: number, d: number) {
  const t = Math.min(1, Math.max(0, offset))
  switch (side) {
    case 'north': return {x: -w / 2 + t * w, z: -d / 2}
    case 'south': return {x: -w / 2 + t * w, z: d / 2}
    case 'east': return {x: w / 2, z: -d / 2 + t * d}
    default: return {x: -w / 2, z: -d / 2 + t * d}
  }
}

const truncate = (s: string, n: number) => s.length <= n ? s : n <= 1 ? '…' : s.slice(0, n - 1) + '…'

export default function RoomChart({room, occupants, tile, mode = 'screen', selected, onSeat, highlight, className}: {
  room: SeatingRoom
  occupants: Map<SeatKey, Occupant>
  tile?: ChartTile
  mode?: 'screen' | 'print' | 'mini'
  selected?: SeatKey | null
  onSeat?: (key: SeatKey, bench: BenchRec, seat: number) => void
  highlight?: SeatKey
  className?: string
}) {
  const e = chartExtent(room)
  const size = viewSize(room.meta)
  const front = room.meta.front
  // benches that belong to this tile (by centre), and a view box that shows them whole
  const inTile = (b: BenchRec) => {
    if (!tile || tile.parts <= 1) return true
    const c = benchPolygon(front, b).reduce((a, p) => ({u: a.u + p.u / 4, v: a.v + p.v / 4}), {u: 0, v: 0})
    return c.u >= tile.u0 - 1e-6 && c.u < tile.u1 + 1e-6 && c.v >= tile.v0 - 1e-6 && c.v < tile.v1 + 1e-6
  }
  const benches = room.benches.filter(inTile)
  let [u0, u1, v0, v1] = tile ? [tile.u0, tile.u1, tile.v0, tile.v1] : [e.u0, e.u1, e.v0, e.v1]
  if (tile) for (const b of benches) for (const p of benchPolygon(front, b)) { u0 = Math.min(u0, p.u - 0.1); u1 = Math.max(u1, p.u + 0.1); v0 = Math.min(v0, p.v - 0.1); v1 = Math.max(v1, p.v + 0.1) }
  const mini = mode === 'mini'
  const door = room.meta.doorSide ? (() => { const p = doorPoint(room.meta.doorSide!, room.meta.doorOffset ?? 0.5, room.meta.widthM, room.meta.depthM); return toView(front, p.x, p.z) })() : null
  return <svg className={'xs-chart xs-chart-' + mode + (className ? ' ' + className : '')} viewBox={[u0, v0, u1 - u0, v1 - v0].map(n => n.toFixed(3)).join(' ')} preserveAspectRatio="xMidYMin meet" role="img"
    aria-label={'Seating layout of ' + room.name + ', ' + room.benches.length + ' benches'}>
    <defs><pattern id={'xs-hatch-' + room.id} width="0.12" height="0.12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.12" stroke="#9CA3AF" strokeWidth="0.03"/></pattern></defs>
    <rect className="xs-room" x={-size.w / 2} y={-size.h / 2} width={size.w} height={size.h} rx={0.05}/>
    {(!tile || tile.v0 <= -size.h / 2 + 0.5) && <g className="xs-front">
      <rect x={-Math.min(3, size.w * 0.45)} y={-size.h / 2 - 0.5} width={Math.min(6, size.w * 0.9)} height={0.34} rx={0.06}/>
      {!mini && <text x={0} y={-size.h / 2 - 0.27} fontSize={0.2} textAnchor="middle">FRONT · BOARD</text>}
    </g>}
    {door && <g className="xs-door"><circle cx={door.u} cy={door.v} r={mini ? 0.25 : 0.18}/>{!mini && <text x={door.u} y={door.v + (door.v > 0 ? 0.42 : -0.26)} fontSize={0.17} textAnchor="middle">DOOR</text>}</g>}
    {benches.map(b => <Bench key={b.benchNumber} room={room} b={b} occupants={occupants} mode={mode} selected={selected} onSeat={onSeat} highlight={highlight}/>)}
  </svg>
}

function Bench({room, b, occupants, mode, selected, onSeat, highlight}: {room: SeatingRoom; b: BenchRec; occupants: Map<SeatKey, Occupant>; mode: 'screen' | 'print' | 'mini'; selected?: SeatKey | null; onSeat?: (key: SeatKey, bench: BenchRec, seat: number) => void; highlight?: SeatKey}) {
  const front = room.meta.front
  const poly = benchPolygon(front, b)
  const c = toView(front, b.xm, b.zm)
  // text runs along the bench's long side, kept upright
  let angle = Math.atan2(poly[1].v - poly[0].v, poly[1].u - poly[0].u) * 180 / Math.PI
  if (angle > 90) angle -= 180
  if (angle <= -90) angle += 180
  const mini = mode === 'mini'
  const lines = 1 + b.seats.length
  const fs = Math.min(0.13, Math.max(0.05, (b.depth - 0.04) / (lines * 1.12)))
  // single desks may let their one name run a little past the desk edge
  const chars = Math.max(4, Math.floor((b.seats.length === 1 ? Math.max(b.width, 1.05) : b.width - 0.06) / (fs * 0.52)))
  // move the text a little towards the front edge of the bench, away from the seat markers
  const back = toView(front, b.xm + rotateXZ(0, 1, b.rotation).x, b.zm + rotateXZ(0, 1, b.rotation).z)
  const shift = Math.min(0.1, Math.max(0, b.depth / 2 - (lines * fs * 1.12) / 2 - 0.02))
  const tc = {u: c.u - (back.u - c.u) * shift, v: c.v - (back.v - c.v) * shift}
  const pts = poly.map(p => p.u.toFixed(3) + ',' + p.v.toFixed(3)).join(' ')
  return <g className={'xs-bench' + (b.available ? '' : ' is-off')}>
    <polygon points={pts} fill={b.available ? undefined : 'url(#xs-hatch-' + room.id + ')'}/>
    {b.seats.map(s => {
      const key = seatKey(b.benchNumber, s.seat)
      const p = toView(front, s.xm, s.zm)
      const occ = occupants.get(key)
      const cls = 'xs-seat' + (!s.available ? ' is-off' : occ ? ' is-taken' : ' is-free') + (selected === key ? ' is-selected' : '') + (highlight === key ? ' is-highlight' : '')
      return <circle key={key} className={cls} cx={p.u} cy={p.v} r={mini ? (highlight === key ? 0.24 : 0.11) : 0.06}
        style={occ && occ.tone != null && !mini ? {fill: TONES[occ.tone % TONES.length]} : undefined}
        onClick={onSeat && s.available && b.available ? () => onSeat(key, b, s.seat) : undefined}>
        {!mini && <title>{'Bench ' + b.label + ' · seat ' + s.label + ' — ' + (!s.available ? 'not in use' : occ ? occ.name + ' (' + occ.roll + ')' : 'empty')}</title>}
      </circle>
    })}
    {!mini && <g transform={'translate(' + tc.u.toFixed(3) + ' ' + tc.v.toFixed(3) + ') rotate(' + angle.toFixed(1) + ')'} fontSize={fs}>
      <text className="xs-bench-id" x={0} y={-((lines - 1) * fs * 1.12) / 2 + fs * 0.35} textAnchor="middle">{truncate('BENCH ' + b.label, chars)}</text>
      {b.seats.map((s, i) => {
        const key = seatKey(b.benchNumber, s.seat)
        const occ = occupants.get(key)
        const text = !b.available || !s.available ? s.label + '. NOT IN USE' : occ ? s.label + '. ' + occ.name.toUpperCase() + ' (' + occ.roll + ')' : s.label + '. EMPTY'
        return <text key={key} className={'xs-bench-line' + (occ ? '' : ' is-empty') + (selected === key ? ' is-selected' : '')} x={0} y={-((lines - 1) * fs * 1.12) / 2 + (i + 1) * fs * 1.12 + fs * 0.35} textAnchor="middle"
          onClick={onSeat && s.available && b.available ? () => onSeat(key, b, s.seat) : undefined}>{truncate(text, chars)}</text>
      })}
    </g>}
  </g>
}
