import type { Road } from '../../../supabase/functions/_shared/transport/road'

// The road for the driver. The service gives lines and turns; where the bus is on them, and whether it left them, is worked out here
// and needs no internet.

type Spot = [number, number]
export type Measured = Road & { from: number[] }
export type Way = { off: number; along: number }

const R = Math.PI / 180, flat = (o: Spot, p: Spot) => [(p[1] - o[1]) * Math.cos(o[0] * R) * 111195, (p[0] - o[0]) * 111195]
export const far = (a: Spot, b: Spot) => Math.hypot(...flat(a, b))
/** The metres from the start to every point of the line. */
export function measure(road: Road): Measured { let sum = 0; return { ...road, from: road.line.map((p, i) => i ? sum += far(road.line[i - 1], p) : 0) } }

/** How far the bus stands beside the road, and how far along it is. A road that passes a place twice is read near the last known point first. */
export function wayOn(road: Measured, at: Spot, last: number | null): Way {
  const look = (a: number, b: number) => {
    let best: Way = { off: Infinity, along: 0 }
    for (let i = 1; i < road.line.length; i++) {
      if (road.from[i] < a || road.from[i - 1] > b) continue
      const [ax, ay] = flat(at, road.line[i - 1]), [bx, by] = flat(at, road.line[i]), dx = bx - ax, dy = by - ay, n = dx * dx + dy * dy, t = n ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / n)) : 0, off = Math.hypot(ax + t * dx, ay + t * dy)
      if (off < best.off) best = { off, along: road.from[i - 1] + t * Math.sqrt(n) }
    }
    return best
  }
  if (last !== null) { const near = look(last - 80, last + 800); if (near.off < 40) return near }
  return look(-1, Infinity)
}

export type Step = { metres: number; at: Spot; stop: boolean; text: string; angle: number; round: boolean }
/** What comes next on the road: a turn, or the next stop when that is nearer. */
export function stepAfter(road: Measured, along: number): Step | null {
  const turn = road.turns.find(x => road.from[x.at] > along + 12), leg = road.legs.find(i => road.from[i] > along + 20)
  if (leg !== undefined && (!turn || road.from[leg] <= road.from[turn.at])) return { metres: road.from[leg] - along, at: road.line[leg], stop: true, text: '', angle: 0, round: false }
  return turn ? { metres: road.from[turn.at] - along, at: road.line[turn.at], stop: false, text: turn.text, angle: bend(road, turn.at), round: /roundabout/i.test(turn.way) } : null
}
/** The change of direction in degrees, right is positive. It is measured over some metres, because the first piece after a crossing can be tiny. */
export function bend(road: Measured, at: number) {
  let a = at, b = at
  while (a > 0 && road.from[at] - road.from[a] < 18) a--
  while (b < road.line.length - 1 && road.from[b] - road.from[at] < 18) b++
  if (a === at || b === at) return 0
  const p = road.line[at], [x1, y1] = flat(road.line[a], p), [x2, y2] = flat(p, road.line[b])
  return ((Math.atan2(x2, y2) - Math.atan2(x1, y1)) / R + 540) % 360 - 180
}
export const metresText = (m: number) => m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`
