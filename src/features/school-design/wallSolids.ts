import type {Hole} from './openings'

export interface Solid { u0: number; u1: number; v0: number; v1: number }

/** Splits a wall of length x height into solid rectangles around rectangular openings. */
export function wallSolids(length: number, height: number, holes: Hole[]): Solid[] {
  const cuts = new Set<number>([0, length])
  holes.forEach(h => { cuts.add(Math.max(0, Math.min(length, h.u0))); cuts.add(Math.max(0, Math.min(length, h.u1))) })
  const us = [...cuts].sort((a, b) => a - b)
  const out: Solid[] = []
  for (let i = 0; i < us.length - 1; i++) {
    const u0 = us[i], u1 = us[i + 1]
    if (u1 - u0 < 1e-3) continue
    const mid = (u0 + u1) / 2
    const blocking = holes.filter(h => h.u0 <= mid && h.u1 >= mid).map(h => [Math.max(0, h.v0), Math.min(height, h.v1)] as [number, number]).sort((a, b) => a[0] - b[0])
    let v = 0
    for (const [a, b] of blocking) { if (a > v + 1e-3) out.push({u0, u1, v0: v, v1: a}); v = Math.max(v, b) }
    if (height > v + 1e-3) out.push({u0, u1, v0: v, v1: height})
  }
  // merge vertically-aligned neighbours to cut the mesh count
  const merged: Solid[] = []
  for (const s of out) {
    const prev = merged.find(m => Math.abs(m.u1 - s.u0) < 1e-6 && Math.abs(m.v0 - s.v0) < 1e-6 && Math.abs(m.v1 - s.v1) < 1e-6)
    if (prev) prev.u1 = s.u1; else merged.push({...s})
  }
  return merged
}
