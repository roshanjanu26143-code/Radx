import {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import type {Fog, Group, PerspectiveCamera, PointLight} from 'three'
import {floorElevation, roomCode} from '../geometry'
import {isDoor} from '../openings'
import {useDesign} from '../store'
import {EYE, clearView, walkStep, walkWorld, whereIs, type Walker} from '../walk'
import {changeSpeed, held, useWalk, walkApi, type Move} from '../walkStore'
import type {DesignObject} from '../types'
import {material} from './materials'

const RUN = 2.1, TURN = 1.7, LOOK = 0.0042, FOV = 72
const KEYS: Record<string, Move> = {w: 'forward', arrowup: 'forward', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right', q: 'turnLeft', e: 'turnRight', shift: 'run'}
const clampPitch = (p: number) => Math.max(-1.35, Math.min(1.35, p))
const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)
/** The widest flat picture that still looks natural; wider cameras are looked around in. */
const WIDEST = 105

/** The person's or the planned camera's eyes. Puts the normal 3D camera back when it closes. */
export function Inside() {
  const camera = useThree(s => s.camera) as PerspectiveCamera, gl = useThree(s => s.gl), scene = useThree(s => s.scene), size = useThree(s => s.size), invalidate = useThree(s => s.invalidate)
  const design = useDesign(s => s.design), walk = useDesign(s => s.walk), from = useDesign(s => s.viewFrom)
  const world = useMemo(() => walkWorld(design), [design])
  const me = useRef<Walker & {yaw: number; pitch: number; eye: number}>({x: 0, z: 0, feet: 0, fall: 0, yaw: 0, pitch: 0, eye: EYE}), pace = useRef({x: 0, z: 0})
  const turn = useRef({yaw: 0, pitch: 0}), told = useRef(0), warm = useRef(0), lamp = useRef<PointLight>(null)
  const ready = camera.isPerspectiveCamera

  useEffect(() => {
    if (!ready) return
    const before = {position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov, order: camera.rotation.order}
    camera.rotation.order = 'YXZ'
    return () => { camera.rotation.order = before.order; camera.position.copy(before.position); camera.quaternion.copy(before.quaternion); camera.fov = before.fov; camera.updateProjectionMatrix(); invalidate() }
  }, [camera, ready, invalidate])

  // nothing moves the sun or the walls here, so shadows are drawn once instead of in every frame
  useEffect(() => {
    warm.current = 12; invalidate()
    return () => { gl.shadowMap.autoUpdate = true; gl.shadowMap.needsUpdate = true }
  }, [gl, design, invalidate])

  useEffect(() => {
    if (!walk) return
    const go = (s: {x: number; z: number; feet: number; yaw: number}) => { me.current = {x: s.x, z: s.z, feet: s.feet, fall: 0, yaw: s.yaw, pitch: 0, eye: s.feet + EYE}; pace.current = {x: 0, z: 0}; told.current = 0; invalidate() }
    go(walk)
    walkApi.goTo = go
    walkApi.press = m => { held.add(m); invalidate() }
    walkApi.lockMouse = () => { try { void Promise.resolve(gl.domElement.requestPointerLock()).catch(() => { /* not allowed here: dragging still works */ }) } catch { /* same */ } }
    // the button that started the walk also hands the mouse over; without a mouse the picture is dragged
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) walkApi.lockMouse()
    return () => { walkApi.goTo = walkApi.press = walkApi.lockMouse = () => {}; if (document.pointerLockElement) document.exitPointerLock(); useWalk.setState({at: null, seen: [], locked: false}) }
  }, [walk, gl, invalidate])
  useEffect(() => { turn.current = {yaw: 0, pitch: 0}; invalidate() }, [from?.id, invalidate])
  useEffect(() => { invalidate() }, [from, size, invalidate])

  // looking around: drag with mouse or finger, or move the mouse when it is locked to the view
  useEffect(() => {
    const el = gl.domElement, touch = el.style.touchAction
    el.style.touchAction = 'none'
    let finger: number | null = null, x = 0, y = 0, gone = 0
    const look = (dx: number, dy: number) => {
      const t = useDesign.getState().viewFrom ? turn.current : me.current
      t.yaw += dx; t.pitch = clampPitch(t.pitch + dy); invalidate()
    }
    const down = (e: PointerEvent) => { if (finger === null) { finger = e.pointerId; x = e.clientX; y = e.clientY; gone = 0 } }
    const move = (e: PointerEvent) => {
      if (document.pointerLockElement === el) { look(-e.movementX * LOOK * 0.55, -e.movementY * LOOK * 0.55); return }
      if (e.pointerId !== finger) return
      gone += Math.abs(e.clientX - x) + Math.abs(e.clientY - y)
      look((e.clientX - x) * LOOK, (e.clientY - y) * LOOK); x = e.clientX; y = e.clientY
    }
    const up = (e: PointerEvent) => { if (e.pointerId !== finger) return; finger = null
      // a click, not a drag, gives the mouse to the view again after Esc
      if (e.type === 'pointerup' && e.pointerType === 'mouse' && gone < 4 && useDesign.getState().walk && !useDesign.getState().viewFrom && !document.pointerLockElement) walkApi.lockMouse()
    }
    const wheel = (e: WheelEvent) => { const st = useDesign.getState(); if (!st.walk || st.viewFrom) return; e.preventDefault(); changeSpeed(e.deltaY < 0 ? 1 : -1) }
    const key = (e: KeyboardEvent) => {
      const m = KEYS[e.key.toLowerCase()]; if (!m) return
      if (e.type === 'keyup') { held.delete(m); return }
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || useDesign.getState().viewFrom) return
      if (m !== 'run') e.preventDefault()
      held.add(m); invalidate()
    }
    const clear = () => held.clear(), lock = () => useWalk.setState({locked: document.pointerLockElement === el})
    el.addEventListener('pointerdown', down); el.addEventListener('wheel', wheel, {passive: false}); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', clear); document.addEventListener('pointerlockchange', lock)
    return () => {
      el.style.touchAction = touch; clear()
      el.removeEventListener('pointerdown', down); el.removeEventListener('wheel', wheel); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', clear); document.removeEventListener('pointerlockchange', lock)
    }
  }, [gl, invalidate])

  // what a camera cannot make out any more fades away
  useEffect(() => {
    const fog = scene.fog as Fog | null; if (!fog || !from) return
    const before = {near: fog.near, far: fog.far}
    fog.near = from.range; fog.far = from.range * 2.5; invalidate()
    return () => { fog.near = before.near; fog.far = before.far; invalidate() }
  }, [scene, from?.range, !from, invalidate]) // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, delta) => {
    if (!ready) return
    if (warm.current > 0) { warm.current--; gl.shadowMap.autoUpdate = warm.current > 0; invalidate() }
    const aspect = size.width / Math.max(1, size.height)
    let fov = FOV
    if (from) {
      // a camera's angle is measured across the picture; the 3D camera wants it from top to bottom
      const across = Math.min(from.fov, WIDEST), room = Math.max(0, from.fov - across) / 2 * Math.PI / 180
      if (from.fov < 360) turn.current.yaw = Math.max(-room, Math.min(room, turn.current.yaw))
      turn.current.pitch = Math.max(-0.9, Math.min(0.9, turn.current.pitch))
      fov = 2 * Math.atan(Math.tan(across * Math.PI / 360) / aspect) * 180 / Math.PI
      camera.position.set(from.x, from.y, from.z)
      camera.rotation.set(clampPitch(from.pitch + turn.current.pitch), from.yaw + turn.current.yaw, 0, 'YXZ')
    } else if (walk) {
      const m = me.current, dt = Math.min(delta, 0.25)
      if (held.has('turnLeft')) m.yaw += TURN * dt
      if (held.has('turnRight')) m.yaw -= TURN * dt
      let f = Number(held.has('forward')) - Number(held.has('back')), side = Number(held.has('right')) - Number(held.has('left'))
      const len = Math.hypot(f, side) || 1; f /= len; side /= len
      // people speed up and slow down over a few steps instead of at once
      const v = useWalk.getState().speed * (held.has('run') ? RUN : 1), p = pace.current, ease = 1 - Math.exp(-dt * 11)
      p.x += ((-Math.sin(m.yaw) * f + Math.cos(m.yaw) * side) * v - p.x) * ease; p.z += ((-Math.cos(m.yaw) * f - Math.sin(m.yaw) * side) * v - p.z) * ease
      if (!f && !side && Math.hypot(p.x, p.z) < 0.03) p.x = p.z = 0
      Object.assign(m, walkStep(world, m, p.x * dt, p.z * dt, dt))
      // stairs and small steps are climbed smoothly
      const eye = m.feet + EYE; m.eye += (eye - m.eye) * Math.min(1, dt * 14); if (Math.abs(eye - m.eye) < 0.004) m.eye = eye
      camera.position.set(m.x, m.eye, m.z); camera.rotation.set(m.pitch, m.yaw, 0, 'YXZ')
      if (held.size || pace.current.x || pace.current.z || m.fall || m.eye !== eye) invalidate()
      const now = performance.now()
      if (now - told.current > 180) { told.current = now; tell(m) } else if (!held.size) later()
    }
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix() }
    if (lamp.current) {
      const p = camera.position, base = from ? p.y - 1 : me.current.feet
      lamp.current.position.set(p.x, base + 2.7, p.z); lamp.current.intensity = whereIs(design, p.x, p.z, Math.max(0, base)).b ? 9 : 0
    }
  })

  // one more frame after the last movement, so the shown place is the final one
  const timer = useRef(0)
  const later = () => { if (!timer.current) timer.current = window.setTimeout(() => { timer.current = 0; if (performance.now() - told.current > 180) tell(me.current) }, 200) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const tell = (m: typeof me.current) => {
    const w = whereIs(design, m.x, m.z, m.feet), {at, landmarks, seen} = useWalk.getState()
    const next = landmarks.map(l => ({l, dist: Math.hypot(l.x - m.x, l.z - m.z)})).filter(({l, dist}) => {
      if (dist > 25 || Math.abs(l.feet - m.feet) > 1.7) return false
      const angle = Math.atan2(m.x - l.x, m.z - l.z) - m.yaw
      return (dist < 1 || Math.cos(angle) > 0.45) && clearView(world, m.feet, m.x, m.z, l.x, l.z)
    }).sort((a, b) => a.dist - b.dist).map(({l}) => l.id)
    const place = w.room ? [w.room.name, roomCode(design, w.room)].filter(Boolean).join(' · ') : w.b ? 'Corridor' : 'Outside'
    if (at && at.x === m.x && at.z === m.z && at.yaw === m.yaw && at.feet === m.feet && next.join() === seen.join()) return
    useWalk.setState({at: {x: m.x, z: m.z, feet: m.feet, yaw: m.yaw, level: w.level, building: w.b?.name ?? '', place}, ...(next.join() === seen.join() ? {} : {seen: next})})
  }
  const landmarks = useWalk(s => s.landmarks)
  useEffect(() => { told.current = 0; invalidate() }, [landmarks, invalidate])

  // for browser tests (localStorage 'sd-debug')
  useEffect(() => {
    if (typeof localStorage === 'undefined' || !localStorage.getItem('sd-debug')) return
    const w = window as unknown as Record<string, unknown>
    w.__walkTo = (s: Parameters<typeof walkApi.goTo>[0]) => walkApi.goTo(s)
    w.__walk = () => ({...me.current, camera: camera.position.toArray(), rotation: [camera.rotation.x, camera.rotation.y], fov: camera.fov})
  }, [camera])

  return <pointLight ref={lamp} color="#FFF3DC" intensity={0} distance={16} decay={1.5}/>
}

/** Doors that swing or slide open when somebody walks up to them. */
export function Doors() {
  const design = useDesign(s => s.design)
  const list = useMemo(() => design.objects.filter(o => isDoor(o.asset) && !o.hidden).map(o => ({o, y: floorElevation(design.buildings.find(b => b.id === o.buildingId), o.floorId) + o.y})), [design])
  return <>{list.map(({o, y}) => <Door key={o.id} o={o} y={y}/>)}</>
}
function Door({o, y}: {o: DesignObject; y: number}) {
  const left = useRef<Group>(null), right = useRef<Group>(null), open = useRef(0)
  const {width: w, height: h} = o, slides = o.asset === 'sliding_door', glazed = slides || o.asset === 'glass_door', double = glazed || o.asset === 'double_door', leaf = double ? w / 2 : w
  const color = o.color ?? (glazed ? '#6F7A82' : '#8A5E3B'), frame = glazed ? '#59626B' : '#5E4129'
  useFrame(({camera, invalidate}, delta) => {
    const st = useDesign.getState(), p = camera.position
    const want = st.walk && !st.viewFrom && Math.abs(p.y - y - EYE) < 1.6 && Math.hypot(p.x - o.x, p.z - o.z) < w / 2 + 1.7 ? 1 : 0
    if (open.current === want) return
    const step = Math.min(delta, 0.1) * 3.2
    open.current = want ? Math.min(1, open.current + step) : Math.max(0, open.current - step)
    const t = open.current * open.current * (3 - 2 * open.current)
    if (left.current) { if (slides) left.current.position.x = -w / 2 - leaf * 0.92 * t; else left.current.rotation.y = -1.5 * t }
    if (right.current) { if (slides) right.current.position.x = w / 2 + leaf * 0.92 * t; else right.current.rotation.y = 1.5 * t }
    invalidate()
  })
  const panel = (dir: 1 | -1) => <>
    <mesh position={[dir * leaf / 2, h / 2, 0]} castShadow receiveShadow><boxGeometry args={[leaf - 0.02, h - 0.03, 0.05]}/><primitive object={glazed ? material(o.glass ?? '#9CCFE3', 'glass', o.glassTint === undefined ? {} : {opacity: Math.max(0.12, o.glassTint)}) : material(color, 'wood')} attach="material"/></mesh>
    {glazed ? <mesh position={[dir * leaf / 2, 0.05, 0]}><boxGeometry args={[leaf, 0.1, 0.06]}/><primitive object={material(color, 'metal')} attach="material"/></mesh>
      : <mesh position={[dir * (leaf - 0.12), h * 0.48, 0]}><boxGeometry args={[0.1, 0.03, 0.14]}/><primitive object={material('#D6B56B', 'metal')} attach="material"/></mesh>}
  </>
  return <group position={[o.x, y, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]}>
    <mesh position={[0, h - 0.02, 0]}><boxGeometry args={[w + 0.08, 0.06, 0.24]}/><primitive object={material(frame, glazed ? 'metal' : 'wood')} attach="material"/></mesh>
    {[-1, 1].map(s => <mesh key={s} position={[s * w / 2, h / 2, 0]}><boxGeometry args={[0.06, h, 0.24]}/><primitive object={material(frame, glazed ? 'metal' : 'wood')} attach="material"/></mesh>)}
    <group ref={left} position={[-w / 2, 0, slides ? 0.13 : 0]}>{panel(1)}</group>
    {double && <group ref={right} position={[w / 2, 0, slides ? 0.13 : 0]}>{panel(-1)}</group>}
  </group>
}
