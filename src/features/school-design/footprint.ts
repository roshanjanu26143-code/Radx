import type {Building, BuildingShape, FootprintBlock, Side} from './types'

/**
 * Outline of a building. A building keeps one bounding rectangle (x, z, width, depth); L, U and other shapes list the
 * parts of it that are built on. Everything here also works for plain rectangles, which have no parts.
 */
interface R { x: number; z: number; width: number; depth: number }
type Shape = Pick<Building, 'x' | 'z' | 'width' | 'depth' | 'blocks'>

export const SHAPES: {value: BuildingShape; label: string}[] = [
  {value: 'rect', label: 'Rectangle'}, {value: 'L', label: 'L shape'}, {value: 'U', label: 'U shape'}, {value: 'T', label: 'T shape'},
  {value: 'H', label: 'H shape'}, {value: 'court', label: 'Courtyard'}, {value: 'linked', label: 'Connected blocks'}, {value: 'custom', label: 'Custom shape'},
]

/** Parts of a standard shape. `wing` is the depth of each wing in metres. */
export function shapeBlocks(shape: BuildingShape, width: number, depth: number, wing: number): FootprintBlock[] | undefined {
  const wx = Math.min(0.48, wing / width), wz = Math.min(0.48, wing / depth), b = (x0: number, z0: number, x1: number, z1: number) => ({x0, z0, x1, z1})
  switch (shape) {
    case 'L': return [b(0, 0, 1, Math.min(0.8, wing / depth)), b(0, 0, Math.min(0.8, wing / width), 1)]
    case 'U': return [b(0, 0, 1, Math.min(0.8, wing / depth)), b(0, 0, wx, 1), b(1 - wx, 0, 1, 1)]
    case 'T': return [b(0, 0, 1, Math.min(0.8, wing / depth)), b(0.5 - wx / 2, 0, 0.5 + wx / 2, 1)]
    case 'H': return [b(0, 0, wx, 1), b(1 - wx, 0, 1, 1), b(0, 0.5 - wz / 2, 1, 0.5 + wz / 2)]
    case 'court': return [b(0, 0, 1, wz), b(0, 1 - wz, 1, 1), b(0, 0, wx, 1), b(1 - wx, 0, 1, 1)]
    case 'linked': return [b(0, 0, 0.42, 1), b(0.42, 0.5 - Math.min(0.5, 2 / depth), 0.58, 0.5 + Math.min(0.5, 2 / depth)), b(0.58, 0, 1, 1)]
    default: return undefined
  }
}

/** The parts as written (they may overlap), in metres. */
export function buildingBlocks(b: Shape): R[] {
  if (!b.blocks?.length) return [{x: b.x, z: b.z, width: b.width, depth: b.depth}]
  const l = b.x - b.width / 2, t = b.z - b.depth / 2
  return b.blocks.map(k => ({x: l + (k.x0 + k.x1) / 2 * b.width, z: t + (k.z0 + k.z1) / 2 * b.depth, width: (k.x1 - k.x0) * b.width, depth: (k.z1 - k.z0) * b.depth}))
}
const has = (r: R, x: number, z: number, pad = 0) => Math.abs(x - r.x) <= r.width / 2 + pad && Math.abs(z - r.z) <= r.depth / 2 + pad
export const insideBuilding = (b: Shape, x: number, z: number, pad = 0) => has(b, x, z, pad) && (!b.blocks?.length || buildingBlocks(b).some(r => has(r, x, z, pad)))

const lines = (v: number[]) => [...v].sort((a, b) => a - b).filter((x, i, all) => !i || x - all[i - 1] > 1e-4)
function cells(b: Shape) {
  const rs = buildingBlocks(b), xs = lines(rs.flatMap(r => [r.x - r.width / 2, r.x + r.width / 2])), zs = lines(rs.flatMap(r => [r.z - r.depth / 2, r.z + r.depth / 2]))
  const on = (i: number, j: number) => i >= 0 && j >= 0 && i < xs.length - 1 && j < zs.length - 1 && rs.some(r => has(r, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2))
  return {xs, zs, on}
}

/** The built area as rectangles that do not overlap. */
export function footprintParts(b: Shape): R[] {
  if (!b.blocks?.length) return [{x: b.x, z: b.z, width: b.width, depth: b.depth}]
  const {xs, zs, on} = cells(b), out: R[] = []
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    if (!on(i, j)) continue
    let k = i; while (on(k + 1, j)) k++
    const x0 = xs[i], x1 = xs[k + 1], above = out.find(r => Math.abs(r.x - r.width / 2 - x0) < 1e-4 && Math.abs(r.x + r.width / 2 - x1) < 1e-4 && Math.abs(r.z + r.depth / 2 - zs[j]) < 1e-4)
    if (above) { above.depth += zs[j + 1] - zs[j]; above.z += (zs[j + 1] - zs[j]) / 2 } else out.push({x: (x0 + x1) / 2, z: (zs[j] + zs[j + 1]) / 2, width: x1 - x0, depth: zs[j + 1] - zs[j]})
    i = k
  }
  return out
}
export const footprintArea = (b: Shape) => footprintParts(b).reduce((s, r) => s + r.width * r.depth, 0)

/** One straight outside wall. `u` runs from `start` along (dx, dz); (nx, nz) points into the building. */
export interface Edge { side: Side; start: {x: number; z: number}; length: number; dx: number; dz: number; nx: number; nz: number }
const edge = (side: Side, x: number, z: number, length: number): Edge => {
  const along = side === 'north' || side === 'south', [nx, nz] = {north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0]}[side]
  return {side, start: {x, z}, length, dx: along ? 1 : 0, dz: along ? 0 : 1, nx, nz}
}
/** Outside walls of a building: four for a rectangle (north, south, east, west), more for other shapes. */
export function buildingEdges(b: Shape): Edge[] {
  const l = b.x - b.width / 2, t = b.z - b.depth / 2
  if (!b.blocks?.length) return [edge('north', l, t, b.width), edge('south', l, t + b.depth, b.width), edge('east', l + b.width, t, b.depth), edge('west', l, t, b.depth)]
  const {xs, zs, on} = cells(b), out: Edge[] = []
  const runs = (n: number, test: (i: number) => boolean, add: (from: number, to: number) => void) => { for (let i = 0; i < n; i++) if (test(i)) { let k = i; while (k + 1 < n && test(k + 1)) k++; add(i, k + 1); i = k } }
  for (let j = 0; j < zs.length; j++) {
    runs(xs.length - 1, i => on(i, j) && !on(i, j - 1), (p, q) => out.push(edge('north', xs[p], zs[j], xs[q] - xs[p])))
    runs(xs.length - 1, i => on(i, j - 1) && !on(i, j), (p, q) => out.push(edge('south', xs[p], zs[j], xs[q] - xs[p])))
  }
  for (let i = 0; i < xs.length; i++) {
    runs(zs.length - 1, j => on(i - 1, j) && !on(i, j), (p, q) => out.push(edge('east', xs[i], zs[p], zs[q] - zs[p])))
    runs(zs.length - 1, j => on(i, j) && !on(i - 1, j), (p, q) => out.push(edge('west', xs[i], zs[p], zs[q] - zs[p])))
  }
  return out
}

/** Corners where two wings meet, seen from inside. Their walls only touch, so a small post closes them. */
export function innerCorners(b: Shape): {x: number; z: number; sx: number; sz: number}[] {
  if (!b.blocks?.length) return []
  const {xs, zs, on} = cells(b), out: {x: number; z: number; sx: number; sz: number}[] = []
  for (let i = 1; i < xs.length - 1; i++) for (let j = 1; j < zs.length - 1; j++) {
    const q = [[-1, -1], [0, -1], [-1, 0], [0, 0]], off = q.filter(([a, c]) => !on(i + a, j + c))
    if (off.length === 1) out.push({x: xs[i], z: zs[j], sx: off[0][0] ? 1 : -1, sz: off[0][1] ? 1 : -1})
  }
  return out
}

/** Is a rectangle completely on the built area? */
export function rectInBuilding(b: Shape, r: R, tol = 0.05): boolean {
  const x0 = r.x - r.width / 2 + tol, x1 = r.x + r.width / 2 - tol, z0 = r.z - r.depth / 2 + tol, z1 = r.z + r.depth / 2 - tol
  if (x0 < b.x - b.width / 2 || x1 > b.x + b.width / 2 || z0 < b.z - b.depth / 2 || z1 > b.z + b.depth / 2) return false
  if (!b.blocks?.length) return true
  const {xs, zs, on} = cells(b)
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) if (!on(i, j) && xs[i] < x1 && xs[i + 1] > x0 && zs[j] < z1 && zs[j + 1] > z0) return false
  return true
}
export const buildingsOverlap = (a: Shape, b: Shape, tol = 0.02) => buildingBlocks(a).some(p => buildingBlocks(b).some(q => Math.abs(p.x - q.x) < (p.width + q.width) / 2 - tol && Math.abs(p.z - q.z) < (p.depth + q.depth) / 2 - tol))

/** Where the main entrance is: the outside wall it is in, the distance along that wall and the point on the plan. */
export function entranceOf(b: Pick<Building, 'x' | 'z' | 'width' | 'depth' | 'blocks' | 'entranceSide' | 'entranceOffset'>): {edge: Edge; u: number; x: number; z: number} {
  const all = buildingEdges(b).filter(e => e.side === b.entranceSide), along = b.entranceSide === 'north' || b.entranceSide === 'south'
  const want = (along ? b.x - b.width / 2 : b.z - b.depth / 2) + Math.min(1, Math.max(0, b.entranceOffset)) * (along ? b.width : b.depth)
  const gap = (e: Edge) => { const s = along ? e.start.x : e.start.z; return Math.max(0, s - want, want - s - e.length) }
  const out = (e: Edge) => -(e.start.x * e.nx + e.start.z * e.nz)
  const e = all.sort((p, q) => gap(p) - gap(q) || out(q) - out(p))[0]
  let u = want - (along ? e.start.x : e.start.z)
  if (b.blocks?.length) u = Math.min(e.length - 1.6, Math.max(1.6, u))
  return {edge: e, u, x: e.start.x + e.dx * u, z: e.start.z + e.dz * u}
}
/** SVG path of the outline, in metres. */
export const footprintPath = (b: Shape) => footprintParts(b).map(r => `M ${r.x - r.width / 2} ${r.z - r.depth / 2} h ${r.width} v ${r.depth} h ${-r.width} Z`).join(' ')
