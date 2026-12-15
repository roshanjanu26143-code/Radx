import {useEffect, useMemo, useRef} from 'react'
import {Canvas, useFrame, useThree} from '@react-three/fiber'
import {Environment, Grid, Lightformer, OrbitControls, OrthographicCamera, PerspectiveCamera, Sky} from '@react-three/drei'
import {MOUSE, Spherical, Vector3} from 'three'
import type {OrbitControls as OrbitControlsImpl} from 'three-stdlib'
import {levelOf} from '../geometry'
import {useDesign} from '../store'
import {repeated} from '../textures'
import {BuildingLayer} from './BuildingLayer'
import {GroundBridge, Gizmo, WorkPlane, activeElevation} from './Interaction'
import {ObjectsLayer, SelectionOutline, placedObjects} from './ObjectsLayer'
import {SimulationLayer} from './SimulationLayer'
import {Walkthrough} from './Walkthrough'
import {LabelBridge} from './Labels'
import {DragGuides, ResizeHandles} from './Handles'

function Ground() {
  const campus = useDesign(s => s.design.campus)
  return <group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.06, 0]} receiveShadow>
      <planeGeometry args={[campus.width * 4, campus.depth * 4]}/>
      <meshStandardMaterial map={repeated('soil', campus.width * 4, campus.depth * 4, 6)} color="#C9BCA4" roughness={1}/>
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
      <planeGeometry args={[campus.width, campus.depth]}/>
      <meshStandardMaterial map={repeated('grass', campus.width, campus.depth, 5)} color={campus.groundColor === '#8DB071' ? '#ffffff' : campus.groundColor} roughness={1}/>
    </mesh>
  </group>
}

/** Camera commands for the on-screen navigation buttons. */
export const cameraApi: {zoom: (f: number) => void; orbit: (azimuth: number, polar: number) => void} = {zoom: () => {}, orbit: () => {}}

function CameraRig() {
  const controls = useRef<OrbitControlsImpl>(null)
  const {camera, invalidate, size} = useThree()
  const view = useDesign(s => s.view)
  const preset = useDesign(s => s.preset)
  const presetNonce = useDesign(s => s.presetNonce)
  const focus = useDesign(s => s.focus)
  const dragging = useDesign(s => s.dragging)
  const campus = useDesign(s => s.design.campus)
  useEffect(() => {
    const c = controls.current; if (!c) return
    const bs = useDesign.getState().design.buildings
    let span = Math.max(campus.width, campus.depth)
    if (bs.length) {
      const minX = Math.min(...bs.map(b => b.x - b.width / 2)), maxX = Math.max(...bs.map(b => b.x + b.width / 2))
      const minZ = Math.min(...bs.map(b => b.z - b.depth / 2)), maxZ = Math.max(...bs.map(b => b.z + b.depth / 2))
      c.target.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
      span = Math.max(40, (maxX - minX) * 2.2, (maxZ - minZ) * 2.2)
    } else c.target.set(0, 0, 0)
    const t = c.target.clone()
    const far = span * 0.7, up = Math.max(8, span * 0.12)
    const p = preset === 'top' || view === '2d' ? new Vector3(t.x, t.y + span * 0.9, t.z + 0.01)
      : preset === 'front' ? new Vector3(t.x, t.y + up, t.z + far)
      : preset === 'back' ? new Vector3(t.x, t.y + up, t.z - far)
      : preset === 'right' || preset === 'side' ? new Vector3(t.x + far, t.y + up, t.z)
      : preset === 'left' ? new Vector3(t.x - far, t.y + up, t.z)
      : new Vector3(t.x + span * 0.42, t.y + span * 0.38, t.z + span * 0.52)
    camera.position.copy(p)
    if ('zoom' in camera && view === '2d') { (camera as {zoom: number}).zoom = Math.max(1, Math.min(size.width, size.height) / span); camera.updateProjectionMatrix() }
    c.update(); invalidate()
  }, [presetNonce, view, camera]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = controls.current; if (!c || !focus) return
    const dir = camera.position.clone().sub(c.target).normalize()
    c.target.set(focus.x, focus.y, focus.z)
    if (view === '2d') { camera.position.set(focus.x, focus.y + 200, focus.z + 0.01); (camera as {zoom: number}).zoom = Math.max(2, Math.min(size.width, size.height) / Math.max(6, focus.size * 1.4)); camera.updateProjectionMatrix() }
    else camera.position.copy(c.target.clone().add(dir.multiplyScalar(Math.max(8, focus.size * 1.6))))
    c.update(); invalidate()
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    cameraApi.zoom = f => {
      const c = controls.current; if (!c) return
      if ('isOrthographicCamera' in camera && camera.isOrthographicCamera) { (camera as unknown as {zoom: number}).zoom = Math.min(400, Math.max(0.5, (camera as unknown as {zoom: number}).zoom / f)); camera.updateProjectionMatrix() }
      else { const off = camera.position.clone().sub(c.target); off.setLength(Math.min(600, Math.max(2, off.length() * f))); camera.position.copy(c.target).add(off) }
      c.update(); invalidate()
    }
    cameraApi.orbit = (az, polar) => {
      const c = controls.current; if (!c) return
      const off = camera.position.clone().sub(c.target)
      const sph = new Spherical().setFromVector3(off)
      sph.theta += az
      sph.phi = Math.min(Math.PI * 0.495, Math.max(0.05, sph.phi + polar))
      off.setFromSpherical(sph)
      camera.position.copy(c.target).add(off)
      c.update(); invalidate()
    }
  }, [camera, invalidate])
  // left button belongs to selection and dragging; right orbits (pans in 2D), middle pans, wheel zooms
  const none = -1 as unknown as MOUSE
  return <>
    {view === '2d'
      ? <OrthographicCamera makeDefault position={[0, 200, 0.01]} zoom={6} near={0.1} far={2000}/>
      : <PerspectiveCamera makeDefault position={[60, 55, 75]} fov={42} near={0.1} far={3000}/>}
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} enabled={!dragging} enableRotate={view === '3d'}
      maxPolarAngle={Math.PI * 0.495} minDistance={2} maxDistance={600} screenSpacePanning={view === '2d'}
      mouseButtons={{LEFT: none, MIDDLE: MOUSE.PAN, RIGHT: view === '2d' ? MOUSE.PAN : MOUSE.ROTATE}} zoomToCursor/>
  </>
}

/** Soft ceiling-height light that follows the player, so classrooms are evenly lit without dozens of lights. */
function PlayerLamp() {
  const ref = useRef<import('three').PointLight>(null)
  useFrame(({camera}) => { ref.current?.position.set(camera.position.x, camera.position.y + 1.3, camera.position.z) })
  return <pointLight ref={ref} intensity={14} distance={14} decay={1.6} color="#FFF3E0"/>
}

function Lights() {
  const campus = useDesign(s => s.design.campus)
  const half = Math.max(campus.width, campus.depth) * 0.6
  const walk = useDesign(s => s.walk)
  return <>
    {/* first person spends most time indoors under a roof: brighter, warm fill stands in for the room's ceiling lights */}
    <hemisphereLight args={walk ? ['#FFF8EE', '#B9AE9C', 1.05] : ['#EAF4FF', '#8C7B5E', 0.55]}/>
    <ambientLight intensity={walk ? 0.38 : 0.15}/>
    {walk && <PlayerLamp/>}
    <directionalLight position={[half * 0.6, half * 0.9, half * 0.45]} intensity={2.4} color="#FFF4E0" castShadow
      shadow-mapSize-width={4096} shadow-mapSize-height={4096} shadow-bias={-0.0003} shadow-normalBias={0.03} shadow-radius={3}
      shadow-camera-left={-half} shadow-camera-right={half} shadow-camera-top={half} shadow-camera-bottom={-half} shadow-camera-far={half * 4}/>
    {/* image-based light built in the scene (no download): soft sky dome + sun card, for believable metal / glass / paint */}
    <Environment resolution={128} frames={1}>
      <Lightformer form="rect" intensity={1.6} color="#DCEBFF" scale={[60, 60, 1]} position={[0, 40, 0]} rotation={[Math.PI / 2, 0, 0]}/>
      <Lightformer form="rect" intensity={0.8} color="#FFF1DA" scale={[40, 12, 1]} position={[30, 10, 20]} target={[0, 0, 0]}/>
      <Lightformer form="rect" intensity={0.35} color="#B9C7B0" scale={[80, 8, 1]} position={[-30, 2, -30]} target={[0, 0, 0]}/>
    </Environment>
  </>
}

function Scene() {
  const design = useDesign(s => s.design)
  const level = useDesign(s => s.level)
  const walk = useDesign(s => s.walk)
  const selection = useDesign(s => s.selection)
  const mode = useDesign(s => s.mode)
  const grid = useDesign(s => s.grid)
  const view = useDesign(s => s.view)
  const cutaway = useDesign(s => s.cutaway)
  const visible = useMemo(() => placedObjects(design, o => {
    if (o.hidden) return false
    if (!o.buildingId) return true
    if (walk) return true
    const l = levelOf(design, o)
    if (level < 0) return mode === 'simulation'
    // with walls cut away, ceiling fittings would float over the plan
    if ((cutaway || view === '2d') && o.y >= 2.2) return false
    return l === level
  }), [design, level, walk, mode, cutaway, view])
  const selected = useMemo(() => {
    const ids = new Set(selection.filter(s => s.kind === 'object').map(s => s.id))
    return visible.filter(p => ids.has(p.o.id))
  }, [visible, selection])
  const start = useMemo(() => {
    const sel = selection[0]
    const room = sel?.kind === 'room' ? design.rooms.find(r => r.id === sel.id) : undefined
    if (room) {
      const lvl = levelOf(design, room)
      const off = {north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0]}[room.doorSide]
      return {x: room.x + off[0] * (room.width / 2 - 0.8), z: room.z + off[1] * (room.depth / 2 - 0.8), level: lvl}
    }
    const gate = design.objects.find(o => o.asset === 'gate')
    if (gate) return {x: gate.x, z: gate.z + 3, level: 0}
    return {x: 0, z: design.campus.depth / 2 - 4, level: 0}
  }, [walk]) // eslint-disable-line react-hooks/exhaustive-deps
  const elevation = activeElevation(level)
  return <>
    <Sky distance={4500} sunPosition={[80, 60, 40]} turbidity={6} rayleigh={1.2} mieCoefficient={0.004}/>
    <fog attach="fog" args={['#DCE6EE', 260, 900]}/>
    <Lights/>
    <Ground/>
    {!walk && <Grid position={[0, elevation + (level < 0 ? 0.005 : 0.03), 0]} args={[10, 10]} cellSize={grid} cellThickness={0.5} cellColor="#9FB0A8"
      sectionSize={5} sectionThickness={1} sectionColor={view === '2d' ? '#D97706' : '#7C8C84'} fadeDistance={view === '2d' ? 2000 : 220} fadeStrength={1.2} infiniteGrid followCamera={false}/>}
    <BuildingLayer walk={walk}/>
    <ObjectsLayer items={visible}/>
    <SelectionOutline items={selected}/>
    {mode === 'simulation' && <SimulationLayer/>}
    {!walk && mode === 'design' && <><WorkPlane/><Gizmo/><ResizeHandles/><DragGuides/></>}
    {walk ? <Walkthrough start={start}/> : <CameraRig/>}
    <GroundBridge/>
    <LabelBridge/>
  </>
}

export default function Viewport() {
  const walk = useDesign(s => s.walk)
  const set = useDesign(s => s.set)
  return <Canvas shadows dpr={[1, 1.75]} frameloop={walk ? 'always' : 'demand'} gl={{antialias: true, preserveDrawingBuffer: true}}
    onPointerMissed={e => { const st = useDesign.getState(); if (e.button === 0 && st.tool === 'select' && !st.dragging && !(e.ctrlKey || e.shiftKey || e.metaKey)) set({selection: [], menu: null}) }}
    onContextMenu={e => e.preventDefault()}>
    <Scene/>
  </Canvas>
}
