import {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {PointerLockControls} from '@react-three/drei'
import {BoxGeometry, EdgesGeometry, Plane, Ray, Vector3} from 'three'
import {create} from 'zustand'
import {deleteEntities, duplicateObjects, moveEntity, placeAsset} from '../actions'
import {assetOf} from '../assets'
import {buildingHeight, containsPoint, floorElevation, roomCode, rotateXZ, snapTo, sortedFloors, wallPoint} from '../geometry'
import {isOpening, smartPlace} from '../snapping'
import {roomCapacity, roomBenchesOf} from '../examSync'
import {useDesign} from '../store'
import type {Building, DesignObject, SchoolDesign, Side} from '../types'
import {wallSolids, type Hole} from './BuildingLayer'

/**
 * First-person play mode (explore + build), Minecraft-style:
 * WASD walk, mouse look (pointer lock), Space jump, Shift run, gravity, stairs and ramps,
 * collisions with walls, furniture and vehicles. In Build mode the player aims with the
 * crosshair: right click places the hotbar item (with a see-through preview), left click
 * removes the aimed object. All edits go through the normal design store, so undo, autosave
 * and the exam-room sync keep working.
 */

export const HOTBAR_DEFAULT = ['building', 'room_classroom', 'wall', 'floor_slab', 'stairs', 'door', 'window', 'bench2', 'desk_single', 'blackboard']
/** Simulation Mode starts with exam rooms and seating (9 slots). */
export const HOTBAR_SIMULATION = ['room_exam_hall', 'exam_chair_desk', 'bench2', 'desk_single', 'chair', 'teacher_table', 'blackboard', 'door', 'window']
export const isBlock = (key: string) => key.startsWith('block_')

export type PlayMode = 'explore' | 'build'
interface PlayState {
  mode: PlayMode
  paused: boolean
  hotbar: string[]
  slot: number
  /** preview rotation (degrees) and size factor */
  rot: number
  scale: number
  speed: number
  sensitivity: number
  /** live readouts for the HUD */
  level: number
  where: string
  target: string
  valid: boolean
  message: string
  /** fly (no gravity), inventory screen open, HUD hidden (F1), coordinates shown (F3) */
  fly: boolean
  inventory: boolean
  hideHud: boolean
  debug: boolean
  /** bumped on every hotbar change so the HUD can show the item name */
  pickNonce: number
  /** feet position text for the F3 readout */
  coords: string
  /** object picked with a left click in build mode (moved, rotated, resized, duplicated or deleted) */
  selectedId: string | null
  set: (p: Partial<PlayState>) => void
}
export const usePlay = create<PlayState>(set => ({
  mode: 'explore', paused: true, hotbar: HOTBAR_DEFAULT, slot: 2, rot: 0, scale: 1, speed: 1, sensitivity: 1,
  level: 0, where: '', target: '', valid: true, message: '', fly: false, inventory: false, hideHud: false, debug: false, pickNonce: 0, coords: '', selectedId: null,
  set: p => set(p),
}))

/** set by the page: saves the design and updates Seat Allotment */
let saveHandler: (() => void) | null = null
export const setPlaySaveHandler = (fn: (() => void) | null) => { saveHandler = fn }

let lockApi: {lock: () => void; unlock: () => void} | null = null
export const lockPointer = () => { try { lockApi?.lock() } catch { /* browser refused; stays paused */ } }
export const unlockPointer = () => { try { lockApi?.unlock() } catch { /* ignore */ } }

type Seg = [number, number, number, number]
const SIDES: Side[] = ['north', 'south', 'east', 'west']
const EYE = 1.62, RADIUS = 0.28, STEP = 0.55, GRAVITY = 22, JUMP = 7.0, REACH = 9, FLY = 6

function sideSegments(r: {x: number; z: number; width: number; depth: number}, side: Side, holes: Hole[], height: number): Seg[] {
  const length = side === 'north' || side === 'south' ? r.width : r.depth
  const a = wallPoint(r, side, 0), b = wallPoint(r, side, 1)
  const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length
  return wallSolids(length, height, holes).filter(s => s.v0 < 1.2 && s.v1 > 0.3).map(s => [a.x + dx * s.u0, a.z + dz * s.u0, a.x + dx * s.u1, a.z + dz * s.u1])
}

/** Wall centre lines (with door and entrance gaps) that block walking on one storey. */
function collisionSegments(d: SchoolDesign, level: number): Seg[] {
  const segs: Seg[] = []
  for (const b of d.buildings) {
    const floor = b.floors.find(f => f.level === level)
    if (!floor) continue
    for (const side of SIDES) {
      const length = side === 'north' || side === 'south' ? b.width : b.depth
      const holes: Hole[] = level === 0 && side === b.entranceSide ? [{u0: b.entranceOffset * length - 1.4, u1: b.entranceOffset * length + 1.4, v0: 0, v1: 2.6, kind: 'entrance'}] : []
      segs.push(...sideSegments(b, side, holes, floor.height))
    }
    for (const r of d.rooms.filter(x => x.floorId === floor.id)) for (const side of SIDES) {
      const length = side === 'north' || side === 'south' ? r.width : r.depth
      const c = Math.min(length - 0.6, Math.max(0.6, r.doorOffset * length))
      segs.push(...sideSegments(r, side, side === r.doorSide ? [{u0: c - 0.55, u1: c + 0.55, v0: 0, v1: 2.1, kind: 'door'}] : [], floor.height))
    }
  }
  return segs
}

const distToSeg = (px: number, pz: number, [x1, z1, x2, z2]: Seg) => {
  const dx = x2 - x1, dz = z2 - z1
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz))
}

interface Body { o: DesignObject; base: number; b?: Building }

/** Objects as boxes in world space (base = elevation of the floor they stand on). */
function bodies(d: SchoolDesign): Body[] {
  const byId = new Map(d.buildings.map(b => [b.id, b]))
  return d.objects.filter(o => !o.hidden).map(o => { const b = byId.get(o.buildingId ?? ''); return {o, b, base: floorElevation(b, o.floorId)} })
}
const isRamp = (k: string) => k === 'stairs' || k === 'ramp'
/** Things the player walks through: openings (doors stand open), flat surfaces and ceiling fittings. */
const passable = (o: DesignObject) => isOpening(o.asset) || !!assetOf(o.asset).surface || o.asset === 'ceiling_panel' || o.asset === 'roof_slab' || o.asset === 'corridor'
const localOf = (x: number, z: number, o: DesignObject) => rotateXZ(x - o.x, z - o.z, -o.rotation)
const inside = (x: number, z: number, o: DesignObject, pad = 0) => { const l = localOf(x, z, o); return Math.abs(l.x) <= o.width / 2 + pad && Math.abs(l.z) <= o.depth / 2 + pad }

/** Height of the walking surface under (x, z) that can be reached from feet height `feet`. */
function groundAt(d: SchoolDesign, list: Body[], x: number, z: number, feet: number): number {
  let best = 0
  const consider = (h: number) => { if (h <= feet + STEP && h > best) best = h }
  // stairwells: the slab above a staircase is open
  const ramps = list.filter(r => isRamp(r.o.asset) && inside(x, z, r.o))
  for (const b of d.buildings) {
    if (!containsPoint(b, x, z)) continue
    let e = 0
    for (const f of sortedFloors(b)) {
      const open = ramps.some(r => r.b?.id === b.id && Math.abs(r.base + r.o.height - e) < 0.3 && e > 0)
      if (!open) consider(e)
      e += f.height
    }
    if (feet > buildingHeight(b) - 0.3) consider(buildingHeight(b)) // roof
  }
  for (const r of ramps) {
    const l = localOf(x, z, r.o)
    const t = Math.max(0, Math.min(1, (l.z + r.o.depth / 2) / r.o.depth))
    consider(r.base + r.o.y + t * r.o.height)
  }
  for (const it of list) {
    if (isRamp(it.o.asset) || passable(it.o) || it.o.asset === 'wall' || it.o.asset === 'boundary_wall') continue
    if (!inside(x, z, it.o)) continue
    consider(it.base + it.o.y + it.o.height)
  }
  return best
}

/** Storey the player is on: the highest floor at or below the feet inside a building. */
function levelAt(d: SchoolDesign, x: number, z: number, feet: number): number {
  for (const b of d.buildings) {
    if (!containsPoint(b, x, z)) continue
    let e = 0, level = 0
    for (const f of sortedFloors(b)) { if (e <= feet + 0.3) level = f.level; e += f.height }
    return level
  }
  return 0
}

/** Ray against an object's box; returns distance and the face normal hit. */
function rayBox(ray: Ray, it: Body): {t: number; normal: Vector3} | null {
  const o = it.o
  const th = o.rotation * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th)
  // world -> object local (same convention as localOf / the instanced matrices)
  const toLocal = (x: number, z: number) => [x * c - z * sn, x * sn + z * c]
  const [lox, loz] = toLocal(ray.origin.x - o.x, ray.origin.z - o.z)
  const [ldx, ldz] = toLocal(ray.direction.x, ray.direction.z)
  const ro = [lox, ray.origin.y - (it.base + o.y), loz], rd = [ldx, ray.direction.y, ldz]
  const min = [-o.width / 2, 0, -o.depth / 2], max = [o.width / 2, Math.max(0.05, o.height), o.depth / 2]
  let t0 = -Infinity, t1 = Infinity, axis = 0, sign = 1
  for (let i = 0; i < 3; i++) {
    if (Math.abs(rd[i]) < 1e-9) { if (ro[i] < min[i] || ro[i] > max[i]) return null; continue }
    let ta = (min[i] - ro[i]) / rd[i], tb = (max[i] - ro[i]) / rd[i], sg = -1
    if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; sg = 1 }
    if (ta > t0) { t0 = ta; axis = i; sign = sg }
    t1 = Math.min(t1, tb)
    if (t0 > t1) return null
  }
  if (t1 < 0 || t0 < 0) return null
  const nx = axis === 0 ? sign : 0, ny = axis === 1 ? sign : 0, nz = axis === 2 ? sign : 0
  // object local -> world
  return {t: t0, normal: new Vector3(nx * c + nz * sn, ny, -nx * sn + nz * c)}
}

interface Aim { target: Body | null; point: {x: number; z: number; y: number} | null; level: number; normal?: Vector3; hit?: Vector3 }

export function Walkthrough({start}: {start: {x: number; z: number; level: number}}) {
  const {camera} = useThree()
  const design = useDesign(s => s.design)
  const mode = usePlay(s => s.mode)
  const paused = usePlay(s => s.paused)
  const sensitivity = usePlay(s => s.sensitivity)
  const keys = useRef(new Set<string>())
  const feet = useRef(new Vector3())
  const vel = useRef({y: 0, grounded: true})
  const aim = useRef<Aim>({target: null, point: null, level: 0})
  const preview = useRef<import('three').Mesh>(null)
  const list = useMemo(() => bodies(design), [design])
  const segCache = useMemo(() => new Map<number, Seg[]>(), [design])
  const segs = (l: number) => { let v = segCache.get(l); if (!v) { v = collisionSegments(design, l); segCache.set(l, v) } return v }
  const wallObjects = useMemo(() => list.filter(it => it.o.asset === 'wall' || it.o.asset === 'boundary_wall'), [list])

  // spawn at the start point, looking toward the middle of the school
  useEffect(() => {
    const d = useDesign.getState().design
    const b = d.buildings.find(x => x.floors.some(f => f.level === start.level) && containsPoint(x, start.x, start.z))
    let e = 0
    if (b) for (const f of sortedFloors(b)) { if (f.level >= start.level) break; e += f.height }
    feet.current.set(start.x, e, start.z)
    camera.position.set(start.x, e + EYE, start.z)
    const cx = d.buildings.length ? d.buildings.reduce((s, x) => s + x.x, 0) / d.buildings.length : 0
    const cz = d.buildings.length ? d.buildings.reduce((s, x) => s + x.z, 0) / d.buildings.length : 0
    if (Math.hypot(cx - start.x, cz - start.z) > 1) camera.lookAt(cx, e + EYE, cz)
    else camera.lookAt(start.x, e + EYE, start.z - 5)
    vel.current = {y: 0, grounded: true}
    usePlay.getState().set({paused: true})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  // test hook (localStorage 'sd-debug'): play store and a teleport
  useEffect(() => {
    if (typeof localStorage === 'undefined' || !localStorage.getItem('sd-debug')) return
    const w = window as unknown as Record<string, unknown>
    w.__sdPlay = usePlay
    w.__sdTeleport = (x: number, z: number, y: number, lx: number, ly: number, lz: number) => { feet.current.set(x, y, z); vel.current = {y: 0, grounded: true}; camera.position.set(x, y + EYE, z); camera.lookAt(lx, ly, lz) }
    w.__sdFeet = () => feet.current.toArray()
    w.__sdAim = () => ({target: aim.current.target?.o.id ?? null, point: aim.current.point, cam: camera.position.toArray(), dir: camera.getWorldDirection(new Vector3()).toArray()})
  }, [camera])

  // keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const p = usePlay.getState()
      const k = e.key.toLowerCase()
      keys.current.add(k === ' ' ? 'space' : k)
      // E opens / closes the inventory (also from the pause menu); Esc closes it
      if (k === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        if (p.inventory) { p.set({inventory: false}); lockPointer() }
        else { p.set({inventory: true, mode: 'build'}); unlockPointer() }
        return
      }
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); saveHandler?.(); return }
      if (k === 'escape' && p.inventory) { p.set({inventory: false}); lockPointer(); return }
      if (k === 'tab' && p.paused) { e.preventDefault(); lockPointer(); return }
      if (p.paused) return
      if (k === 'f1') { e.preventDefault(); p.set({hideHud: !p.hideHud}); return }
      if (k === 'f3') { e.preventDefault(); p.set({debug: !p.debug}); return }
      if (k === 'f' && !e.ctrlKey && !e.metaKey) { p.set({fly: !p.fly, message: p.fly ? 'Flying off' : 'Flying on · Space up · C down'}); vel.current.y = 0; return }
      if (k === ' ' || k.startsWith('arrow')) e.preventDefault()
      // B switches build / explore, Tab opens the menu
      if (k === 'b' && !e.ctrlKey && !e.metaKey) { p.set({mode: p.mode === 'build' ? 'explore' : 'build', message: p.mode === 'build' ? 'Explore mode' : 'Build mode'}); return }
      if (k === 'tab') { e.preventDefault(); unlockPointer(); return }
      if (p.mode !== 'build') return
      // Z undo (also Ctrl+Z), Shift+Z / Ctrl+Y redo
      if (k === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) { if (e.shiftKey) useDesign.getState().redo(); else useDesign.getState().undo(); p.set({message: e.shiftKey ? 'Redo' : 'Undo'}); return }
      if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); keys.current.delete('d'); duplicateTarget(aim.current, list); return }
      if (k === 'delete' || k === 'backspace' || k === 'x') { e.preventDefault(); removeSelectedOrAimed(aim.current); return }
      if (/^[0-9]$/.test(k)) { const i = k === '0' ? 9 : Number(k) - 1; if (i < p.hotbar.length) p.set({slot: i, pickNonce: p.pickNonce + 1}) }
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) useDesign.getState().redo(); else useDesign.getState().undo(); return }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); useDesign.getState().redo(); return }
      const sel = selectedBody(list)
      const t = sel ?? (e.altKey ? aim.current.target : null)
      if (k === 'r') {
        const step = e.shiftKey ? -15 : 90
        if (t && !t.o.locked) useDesign.getState().change(d => { const o = d.objects.find(x => x.id === t.o.id); if (o) o.rotation = ((o.rotation + step) % 360 + 360) % 360 })
        else p.set({rot: ((p.rot + step) % 360 + 360) % 360})
      }
      if (k === '=' || k === '+' || k === ']' || k === '-' || k === '[') {
        const f = k === '=' || k === '+' || k === ']' ? 1.1 : 1 / 1.1
        if (t && !t.o.locked) useDesign.getState().change(d => { const o = d.objects.find(x => x.id === t.o.id); if (o) { o.width *= f; o.depth *= f; if (!assetOf(o.asset).fullHeight) o.height *= f } })
        else p.set({scale: Math.min(4, Math.max(0.25, p.scale * f))})
      }
    }
    const up = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); keys.current.delete(k === ' ' ? 'space' : k); if (k === 'shift') keys.current.delete('shift') }
    const blur = () => keys.current.clear()
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur) }
  }, [])

  // mouse buttons + wheel while playing
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const p = usePlay.getState()
      if (p.paused || !document.pointerLockElement && !(window as unknown as {__sdPlayTest?: boolean}).__sdPlayTest) return
      e.preventDefault()
      const a = aim.current
      if (p.mode === 'explore') {
        if (e.button === 0) p.set({message: a.target ? a.target.o.name + (a.target.o.roomId ? ' · ' + roomLabel(a.target.o.roomId) : '') : ''})
        return
      }
      if (e.button === 0) startSelect(a, camera)
      if (e.button === 1 && a.target) { const i = p.hotbar.indexOf(a.target.o.asset); const hb = [...p.hotbar]; if (i >= 0) p.set({slot: i, pickNonce: p.pickNonce + 1}); else { hb[p.slot] = a.target.o.asset; p.set({hotbar: hb, pickNonce: p.pickNonce + 1}) } }
      if (e.button === 2) placeItem(a, e.ctrlKey || e.metaKey)
    }
    const onWheel = (e: WheelEvent) => {
      const p = usePlay.getState()
      if (p.paused) return
      if (p.mode === 'build') p.set({slot: (p.slot + (e.deltaY > 0 ? 1 : -1) + p.hotbar.length) % p.hotbar.length, pickNonce: p.pickNonce + 1})
      else p.set({speed: Math.min(3, Math.max(0.4, Math.round((p.speed + (e.deltaY > 0 ? -0.1 : 0.1)) * 10) / 10)), message: ''})
    }
    const menu = (e: MouseEvent) => { if (!usePlay.getState().paused) e.preventDefault() }
    const onUp = (e: MouseEvent) => { if (e.button === 0) endDrag() }
    window.addEventListener('mouseup', onUp)
    window.addEventListener('mousedown', onDown); window.addEventListener('wheel', onWheel, {passive: true}); window.addEventListener('contextmenu', menu)
    return () => { window.removeEventListener('mouseup', onUp); window.removeEventListener('mousedown', onDown); window.removeEventListener('wheel', onWheel); window.removeEventListener('contextmenu', menu) }
  }, [])

  useFrame((_, delta) => {
    const p = usePlay.getState()
    const d = useDesign.getState().design
    const k = keys.current
    const pos = feet.current
    // fixed sub-steps keep walking speed, jumps and collisions right even at low frame rates
    let remaining = p.paused ? 0 : Math.min(delta, 0.25)
    while (remaining > 1e-4) {
      const dt = Math.min(remaining, 1 / 30)
      remaining -= dt
      const forward = camera.getWorldDirection(new Vector3()); forward.y = 0; forward.normalize()
      const right = new Vector3().crossVectors(forward, camera.up).normalize()
      const run = k.has('shift')
      const speed = (run ? 5.2 : 2.7) * p.speed * dt
      const move = new Vector3()
      if (k.has('w') || k.has('arrowup')) move.add(forward)
      if (k.has('s') || k.has('arrowdown')) move.sub(forward)
      if (k.has('a') || k.has('arrowleft')) move.sub(right)
      if (k.has('d') || k.has('arrowright')) move.add(right)
      if (move.lengthSq() > 0) move.normalize().multiplyScalar(speed)
      const level = levelAt(d, pos.x, pos.z, pos.y)
      const blocked = (x: number, z: number) => {
        if (segs(level).some(s => distToSeg(x, z, s) < RADIUS)) return true
        for (const it of list) {
          const o = it.o
          if (passable(o) || isRamp(o.asset)) continue
          if (Math.abs(o.x - x) > o.width + o.depth + 1 || Math.abs(o.z - z) > o.width + o.depth + 1) continue
          const bottom = it.base + o.y, top = bottom + o.height
          if (top <= pos.y + STEP || bottom >= pos.y + 1.75) continue
          if (inside(x, z, o, RADIUS)) return true
        }
        return false
      }
      let nx = pos.x + move.x, nz = pos.z
      if (blocked(nx, nz)) nx = pos.x
      nz = pos.z + move.z
      if (blocked(nx, nz)) nz = pos.z
      const half = Math.max(d.campus.width, d.campus.depth) * 0.75
      nx = Math.max(-half, Math.min(half, nx)); nz = Math.max(-half, Math.min(half, nz))
      // gravity, jumping, ground and steps
      const ground = groundAt(d, list, nx, nz, pos.y)
      let ny: number
      if (p.fly) {
        // fly: no gravity, Space rises, C / Ctrl sinks, never below the ground
        const up = (k.has('space') ? 1 : 0) - (k.has('c') || k.has('control') ? 1 : 0)
        ny = Math.min(pos.y + up * FLY * p.speed * dt, 80)
        vel.current.y = 0
        if (ny <= ground) { ny = Math.max(ny, ground); vel.current.grounded = true } else vel.current.grounded = false
      } else {
      if (k.has('space') && vel.current.grounded) { vel.current.y = JUMP; vel.current.grounded = false }
      vel.current.y -= GRAVITY * dt
      ny = pos.y + vel.current.y * dt
      }
      if (!p.fly && ny <= ground) {
        // step up smoothly onto stairs or low objects, land on floors
        ny = ground - pos.y > 0.02 && vel.current.grounded ? pos.y + Math.min(ground - pos.y, dt * 6) : ground
        if (ny >= ground - 0.001) ny = Math.max(ny, ground)
        vel.current.y = 0; vel.current.grounded = true
      } else if (!p.fly && ny - ground > 0.05) vel.current.grounded = false
      pos.set(nx, ny, nz)
      camera.position.set(nx, ny + EYE, nz)
    }
    // HUD readouts (cheap, only when changed)
    const level = levelAt(d, pos.x, pos.z, pos.y)
    const room = d.rooms.find(r => containsPoint(r, pos.x, pos.z) && d.buildings.find(b => b.id === r.buildingId)?.floors.find(f => f.id === r.floorId)?.level === level)
    const bld = d.buildings.find(b => containsPoint(b, pos.x, pos.z))
    const seats = room ? roomCapacity(d, room) : 0
    const where = room ? roomCode(d, room) + ' · ' + room.name + (seats ? ' · ' + seats + ' exam seats on ' + roomBenchesOf(d, room.id).length + ' benches' : '') : bld ? bld.name : 'Campus grounds'
    // aim
    const ray = new Ray(camera.position.clone(), camera.getWorldDirection(new Vector3()))
    let best: {t: number; normal: Vector3; it: Body} | null = null
    for (const it of list) {
      if (Math.abs(it.o.x - pos.x) > REACH + it.o.width + it.o.depth || Math.abs(it.o.z - pos.z) > REACH + it.o.width + it.o.depth) continue
      const h = rayBox(ray, it)
      if (h && h.t <= REACH && (!best || h.t < best.t)) best = {...h, it}
    }
    // walls of the current storey stop the aim
    let wallT = Infinity
    const floorE = (() => { const b = d.buildings.find(x => containsPoint(x, pos.x, pos.z)); if (!b) return 0; let e = 0; for (const f of sortedFloors(b)) { if (f.level >= level) break; e += f.height } return e })()
    for (const s of segs(level)) {
      const hit = raySeg(ray, s)
      if (hit !== null && hit < wallT) { const y = ray.origin.y + ray.direction.y * hit; if (y > floorE && y < floorE + 3.2) wallT = hit }
    }
    let point: Aim['point'] = null
    if (best && best.t < wallT) {
      const hp = ray.at(best.t, new Vector3())
      if (best.normal.y > 0.5) point = {x: hp.x, z: hp.z, y: best.it.o.y + best.it.o.height + (best.it.base - floorE)}
      else point = {x: hp.x + best.normal.x * 0.3, z: hp.z + best.normal.z * 0.3, y: 0}
    } else {
      const plane = new Plane(new Vector3(0, 1, 0), -floorE)
      const hp = new Vector3()
      if (ray.intersectPlane(plane, hp) && hp.distanceTo(ray.origin) <= Math.min(REACH, wallT)) point = {x: hp.x, z: hp.z, y: 0}
      else if (wallT < REACH) { const w = ray.at(wallT - 0.05, new Vector3()); point = {x: w.x, z: w.z, y: 0} }
    }
    const target = best && best.t < wallT ? best.it : null
    if (drag) updateDrag(camera, d, level)
    aim.current = {target, point, level, normal: best && best.t < wallT ? best.normal : undefined, hit: best && best.t < wallT ? ray.at(best.t, new Vector3()) : undefined}
    // preview of the hotbar item
    let valid = true
    const mesh = preview.current
    if (mesh) {
      const key = p.hotbar[p.slot]
      const a = key ? assetOf(key) : null
      if (p.mode === 'build' && !p.paused && !drag && a && point && !(p.selectedId && target?.o.id === p.selectedId)) {
        const snap = useDesign.getState().snap, grid = useDesign.getState().grid
        let x = snapTo(point.x, grid, snap), z = snapTo(point.z, grid, snap), rot = p.rot
        const w = a.w * p.scale, dep = a.d * p.scale, h = Math.max(0.05, a.h * p.scale)
        if (isBlock(key)) {
          // blocks sit in a 1 m grid and stack on the face you aim at
          const cell = blockCell(aim.current, floorE, h)
          x = cell.x; z = cell.z; rot = 0; point.y = cell.y
          valid = cell.y >= -0.001 && !occupied(list, x, z, floorE + cell.y, h)
          const fy = floorE + cell.y
          if (Math.abs(pos.x - x) < 0.5 + RADIUS && Math.abs(pos.z - z) < 0.5 + RADIUS && fy < pos.y + 1.75 && fy + h > pos.y + 0.01) valid = false
        } else if (!a.special) {
          const probe: DesignObject = {id: '__probe', asset: key, x, z, y: point.y, rotation: rot, width: w, depth: dep, height: h, name: a.label}
          const r = smartPlace(d, probe, x, z, level, {smart: true, collisions: true})
          x = r.x; z = r.z; if (r.rotation !== undefined) rot = r.rotation
          valid = !r.blocked
        }
        // never build on top of the player
        if (!isBlock(key) && !isOpening(key) && !a.special && point.y < 1.7 && inside(pos.x, pos.z, {x, z, width: w, depth: dep, rotation: rot} as DesignObject, RADIUS)) valid = false
        mesh.visible = true
        mesh.position.set(x, floorE + (a.special ? 0 : point.y + (a.y ?? 0)) + h / 2, z)
        mesh.rotation.set(0, rot * Math.PI / 180, 0)
        mesh.scale.set((a.special ? a.w : w) + (isBlock(key) ? 0.02 : 0), a.special ? 0.2 : h + (isBlock(key) ? 0.02 : 0), (a.special ? a.d : dep) + (isBlock(key) ? 0.02 : 0))
        const mat = mesh.material as import('three').MeshBasicMaterial
        mat.color.set(valid ? '#22C55E' : '#EF4444'); mat.opacity = valid ? 0.22 : 0.1
        placement = {key, x, z, y: point.y, rot, w, dep, h, level, valid, floorE}
      } else { mesh.visible = false; placement = null }
    }
    const tName = target ? target.o.name + (target.o.locked ? ' (locked)' : '') : ''
    const coords = p.debug ? 'X ' + pos.x.toFixed(1) + '  Y ' + pos.y.toFixed(1) + '  Z ' + pos.z.toFixed(1) + (aim.current.target ? '  · ' + aim.current.target.o.asset : '') : ''
    if (p.level !== level || p.where !== where || p.target !== tName || p.valid !== valid || p.coords !== coords) p.set({level, where, target: tName, valid, coords})
  })

  return <>
    <PointerLockControls ref={(c: unknown) => { lockApi = c as typeof lockApi }} makeDefault selector="#sd-play-resume" pointerSpeed={sensitivity}
      onLock={() => usePlay.getState().set({paused: false, inventory: false, message: ''})}
      onUnlock={() => usePlay.getState().set({paused: true})}/>
    <mesh ref={preview} visible={false} raycast={() => null} renderOrder={20}>
      <boxGeometry args={[1, 1, 1]}/>
      <meshBasicMaterial color="#22C55E" transparent opacity={0.2} depthWrite={false}/>
    </mesh>
    {mode === 'build' && !paused && <AimOutline aim={aim}/>}
    {mode === 'build' && <SelectedOutline list={list}/>}
  </>
}

/** Thin outline on the object the crosshair is on (build mode). */
function AimOutline({aim}: {aim: React.RefObject<Aim>}) {
  const ref = useRef<import('three').LineSegments>(null)
  useFrame(() => {
    const m = ref.current; if (!m) return
    const t = aim.current?.target
    if (!t) { m.visible = false; return }
    m.visible = true
    m.position.set(t.o.x, t.base + t.o.y + t.o.height / 2, t.o.z)
    m.rotation.set(0, t.o.rotation * Math.PI / 180, 0)
    m.scale.set(t.o.width + 0.04, Math.max(0.05, t.o.height) + 0.04, t.o.depth + 0.04)
  })
  const edges = useMemo(() => new EdgesGeometry(new BoxGeometry(1, 1, 1)), [])
  return <lineSegments ref={ref} geometry={edges} raycast={() => null} renderOrder={19}>
    <lineBasicMaterial color="#FFFFFF" transparent opacity={0.85} depthTest={false}/>
  </lineSegments>
}

function raySeg(ray: Ray, [x1, z1, x2, z2]: Seg): number | null {
  const ox = ray.origin.x, oz = ray.origin.z, dx = ray.direction.x, dz = ray.direction.z
  const sx = x2 - x1, sz = z2 - z1
  const den = dx * sz - dz * sx
  if (Math.abs(den) < 1e-9) return null
  const t = ((x1 - ox) * sz - (z1 - oz) * sx) / den
  const u = ((x1 - ox) * dz - (z1 - oz) * dx) / den
  return t > 0 && u >= 0 && u <= 1 ? t : null
}

function roomLabel(roomId: string) {
  const d = useDesign.getState().design
  const r = d.rooms.find(x => x.id === roomId)
  return r ? roomCode(d, r) : ''
}

let placement: {key: string; x: number; z: number; y: number; rot: number; w: number; dep: number; h: number; level: number; valid: boolean; floorE: number} | null = null


function placeItem(a: Aim, replace: boolean) {
  const p = usePlay.getState()
  const pl = placement
  if (!pl) { p.set({message: 'Aim at the floor or an object to place.'}); return }
  if (replace && a.target && !a.target.o.locked) {
    const old = a.target.o
    let res: ReturnType<typeof placeAsset> = ''
    useDesign.getState().change(d => {
      deleteEntities(d, [{kind: 'object', id: old.id}])
      res = placeAsset(d, pl.key, old.x, old.z, pl.level)
      if (typeof res !== 'string') { const o = d.objects.find(x => x.id === (res as {id: string}).id); if (o) { o.rotation = old.rotation; o.y = old.y } }
    })
    p.set({message: typeof res === 'string' ? res : 'Replaced ' + old.name + ' with ' + assetOf(pl.key).label})
    return
  }
  if (!pl.valid) { p.set({message: 'Something is in the way there.'}); return }
  let res: ReturnType<typeof placeAsset> = ''
  useDesign.getState().change(d => {
    res = placeAsset(d, pl.key, pl.x, pl.z, pl.level)
    if (typeof res !== 'string' && res.kind === 'object') {
      const o = d.objects.find(x => x.id === (res as {id: string}).id)
      if (o) { o.rotation = pl.rot; o.width = pl.w; o.depth = pl.dep; if (!assetOf(pl.key).fullHeight) o.height = pl.h; o.y = pl.y + (assetOf(pl.key).y ?? 0); if (isBlock(pl.key)) { o.x = pl.x; o.z = pl.z } }
    }
  })
  p.set({message: typeof res === 'string' ? res : 'Placed ' + assetOf(pl.key).label})
}

const cellOf = (v: number) => Math.floor(v) + 0.5

/** Grid cell (centre x/z, bottom y above the storey floor) for a new block. */
function blockCell(a: Aim, floorE: number, h: number): {x: number; z: number; y: number} {
  const t = a.target, n = a.normal
  if (t && n && isBlock(t.o.asset)) {
    // next to the aimed block, on the face the crosshair is on
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z)
    const bottom = t.base + t.o.y - floorE
    if (ay >= ax && ay >= az) return {x: t.o.x, z: t.o.z, y: n.y > 0 ? bottom + t.o.height : bottom - h}
    if (ax >= az) return {x: t.o.x + Math.sign(n.x) * (t.o.width + 1) / 2, z: t.o.z, y: bottom}
    return {x: t.o.x, z: t.o.z + Math.sign(n.z) * (t.o.depth + 1) / 2, y: bottom}
  }
  if (t && n && a.hit) {
    // on top of / beside anything else
    if (n.y > 0.5) return {x: cellOf(a.hit.x), z: cellOf(a.hit.z), y: a.hit.y - floorE}
    return {x: cellOf(a.hit.x + n.x * 0.5), z: cellOf(a.hit.z + n.z * 0.5), y: Math.max(0, Math.floor(a.hit.y - floorE))}
  }
  const p = a.point
  return p ? {x: cellOf(p.x), z: cellOf(p.z), y: p.y} : {x: 0, z: 0, y: -1}
}

/** Is there already a solid block or object filling this cell? */
function occupied(list: Body[], x: number, z: number, y: number, h: number): boolean {
  for (const it of list) {
    const o = it.o
    if (passable(o) && !isBlock(o.asset)) continue
    const bottom = it.base + o.y, top = bottom + o.height
    if (top <= y + 0.02 || bottom >= y + h - 0.02) continue
    if (inside(x, z, o, -0.05)) return true
  }
  return false
}

/** Ctrl+D: copy the aimed object right next to it, on the face the crosshair is on. */
function duplicateTarget(a: Aim, list: Body[]) {
  const p = usePlay.getState()
  const sel = selectedBody(list)
  const t = sel ?? a.target, n = sel && sel !== a.target ? new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), -sel.o.rotation * Math.PI / 180) : a.normal
  if (!t || !n) { p.set({message: 'Aim at something to duplicate it.'}); return }
  const o = t.o
  const turned = Math.round(o.rotation / 90) % 2 !== 0
  const ex = turned ? o.depth : o.width, ez = turned ? o.width : o.depth
  let dx = 0, dz = 0, dy = 0
  if (n.y > 0.5 && Math.abs(n.y) >= Math.abs(n.x) && Math.abs(n.y) >= Math.abs(n.z)) dy = o.height
  else if (Math.abs(n.x) >= Math.abs(n.z)) dx = Math.sign(n.x) * ex
  else dz = Math.sign(n.z) * ez
  if (isBlock(o.asset) && occupied(list, o.x + dx, o.z + dz, t.base + o.y + dy, o.height)) { p.set({message: 'That spot is already filled.'}); return }
  const level = a.level
  useDesign.getState().change(d => {
    const src = d.objects.find(x => x.id === o.id); if (!src) return
    const [sel] = duplicateObjects(d, [src], dx, dz, level)
    const copy = d.objects.find(x => x.id === sel.id)
    if (copy) { copy.y = src.y + dy; copy.locked = false; if (isBlock(src.asset)) { copy.x = src.x + dx; copy.z = src.z + dz } }
  })
  const all = useDesign.getState().design.objects, newest = all[all.length - 1]
  p.set({message: 'Duplicated ' + o.name + ' · Z to undo', selectedId: newest && newest.asset === o.asset ? newest.id : p.selectedId})
}

// ---- select, drag to move, delete (build mode) ----
let drag: {id: string; dx: number; dz: number; base: number; startX: number; startZ: number; started: boolean} | null = null
const floorHit = (camera: import('three').Camera, y: number) => {
  const ray = new Ray(camera.position.clone(), camera.getWorldDirection(new Vector3()))
  const hp = new Vector3()
  return ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -y), hp) && hp.distanceTo(ray.origin) < REACH * 1.6 ? hp : null
}
function selectedBody(list: Body[]): Body | null {
  const id = usePlay.getState().selectedId
  return id ? list.find(b => b.o.id === id) ?? null : null
}

/** Left click: select the aimed object and start dragging it along the floor; on empty space, clear the selection. */
function startSelect(a: Aim, camera: import('three').Camera) {
  const p = usePlay.getState()
  const t = a.target
  if (!t) { p.set({selectedId: null, message: ''}); return }
  const st = useDesign.getState()
  const benchNo = t.o.benchNumber ? ' · bench ' + t.o.benchNumber : ''
  p.set({selectedId: t.o.id, message: t.o.locked ? t.o.name + ' is locked.' : 'Selected ' + t.o.name + benchNo + ' · drag to move'})
  st.set({selection: [{kind: 'object', id: t.o.id}]})
  if (t.o.locked || isBlock(t.o.asset) || assetOf(t.o.asset).fullHeight) return
  const hit = floorHit(camera, t.base)
  drag = {id: t.o.id, dx: hit ? t.o.x - hit.x : 0, dz: hit ? t.o.z - hit.z : 0, base: t.base, startX: t.o.x, startZ: t.o.z, started: false}
}

function updateDrag(camera: import('three').Camera, d: SchoolDesign, level: number) {
  const g = drag; if (!g) return
  const hit = floorHit(camera, g.base); if (!hit) return
  const o = d.objects.find(x => x.id === g.id); if (!o) { drag = null; return }
  const st = useDesign.getState()
  let x = snapTo(hit.x + g.dx, 0.05, true), z = snapTo(hit.z + g.dz, 0.05, true)
  if (!g.started && Math.hypot(x - g.startX, z - g.startZ) < 0.08) return
  if (Math.abs(x - o.x) < 0.01 && Math.abs(z - o.z) < 0.01) return
  const r = smartPlace(d, o, x, z, level, {smart: st.smartSnap, collisions: st.collisions})
  if (r.blocked) return
  x = r.x; z = r.z
  if (!g.started) { st.checkpoint(); g.started = true }
  st.change(dd => { moveEntity(dd, {kind: 'object', id: g.id}, x, z, Math.max(0, level)); const ob = dd.objects.find(v => v.id === g.id); if (ob && r.rotation !== undefined) ob.rotation = r.rotation }, {history: false})
}

function endDrag() {
  const g = drag; drag = null
  if (!g || !g.started) return
  const o = useDesign.getState().design.objects.find(x => x.id === g.id)
  if (o) usePlay.getState().set({message: 'Moved ' + o.name + ' · Z to undo'})
}

function removeSelectedOrAimed(a: Aim) {
  const p = usePlay.getState()
  const d = useDesign.getState().design
  const o = (p.selectedId && d.objects.find(x => x.id === p.selectedId)) || a.target?.o
  if (!o) { p.set({message: 'Select or aim at something to delete it.'}); return }
  if (o.locked) { p.set({message: o.name + ' is locked.'}); return }
  useDesign.getState().change(dd => { deleteEntities(dd, [{kind: 'object', id: o.id}]) })
  p.set({selectedId: null, message: 'Deleted ' + o.name + ' · Z to undo'})
}

/** Amber box edges around the selected object. */
function SelectedOutline({list}: {list: Body[]}) {
  const ref = useRef<import('three').LineSegments>(null)
  const edges = useMemo(() => new EdgesGeometry(new BoxGeometry(1, 1, 1)), [])
  useFrame(() => {
    const m = ref.current; if (!m) return
    const t = selectedBody(list)
    if (!t) { m.visible = false; return }
    m.visible = true
    m.position.set(t.o.x, t.base + t.o.y + t.o.height / 2, t.o.z)
    m.rotation.set(0, t.o.rotation * Math.PI / 180, 0)
    m.scale.set(t.o.width + 0.06, Math.max(0.05, t.o.height) + 0.06, t.o.depth + 0.06)
  })
  return <lineSegments ref={ref} geometry={edges} raycast={() => null} renderOrder={21}>
    <lineBasicMaterial color="#F59E0B" depthTest={false} transparent opacity={0.95}/>
  </lineSegments>
}
