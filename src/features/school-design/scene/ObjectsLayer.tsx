import {memo, useCallback, useLayoutEffect, useMemo, useRef} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {Edges} from '@react-three/drei'
import {Color, Matrix4, type InstancedMesh} from 'three'
import {assetOf, isCustomModel, type AssetDef} from '../assets'
import {floorElevation} from '../geometry'
import {sameItems} from '../share'
import {showsAll, useDesign} from '../store'
import {repeated, type TextureKind} from '../textures'
import type {DesignObject, SchoolDesign} from '../types'
import {WallObjects} from './BuildingLayer'
import {SpecialObjects} from './SpecialObjects'
import {geometryOf, material, partMatrix} from './materials'
import {pressEntity, requestMenu} from './drag'
import {setCanvasCursor} from './Interaction'

export interface PlacedObject { o: DesignObject; elevation: number }

export function placedObjects(d: SchoolDesign, filter: (o: DesignObject) => boolean): PlacedObject[] {
  const byId = new Map(d.buildings.map(b => [b.id, b]))
  return d.objects.filter(filter).map(o => {
    // an object that did not change keeps its entry, so only the instances of the moved asset are written again
    const elevation = floorElevation(byId.get(o.buildingId ?? ''), o.floorId), before = placed.get(o)
    if (before?.elevation === elevation) return before
    const p = {o, elevation}
    placed.set(o, p)
    return p
  })
}
const placed = new WeakMap<DesignObject, PlacedObject>()

const objectMatrix = new Matrix4(), local = new Matrix4(), world = new Matrix4(), white = new Color('#ffffff'), tint = new Color()

/** One InstancedMesh per part of an asset; every copy of the asset is a single draw call per part. */
const InstancedAsset = memo(function InstancedAsset({asset, items, onPick, onMenu, interactive, finish, map, glass, tint: solid}: {asset: AssetDef; items: PlacedObject[]; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; interactive: boolean; finish?: DesignObject['finish']; map?: DesignObject['texture']; glass?: string; tint?: number}) {
  const refs = useRef<(InstancedMesh | null)[]>([])
  const invalidate = useThree(s => s.invalidate)
  useLayoutEffect(() => {
    asset.parts.forEach((part, pi) => {
      const mesh = refs.current[pi]
      if (!mesh) return
      items.forEach(({o, elevation}, i) => {
        objectMatrix.makeRotationY(o.rotation * Math.PI / 180).setPosition(o.x, elevation + o.y, o.z)
        partMatrix(part, o.width, o.height, o.depth, local)
        world.multiplyMatrices(objectMatrix, local)
        mesh.setMatrixAt(i, world)
        if (part.c === 'main') mesh.setColorAt(i, tint.set(o.color ?? asset.color))
        else mesh.setColorAt(i, white)
      })
      mesh.count = items.length
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    })
    invalidate()
  }, [asset, items, invalidate])
  const hoverOn = (e: ThreeEvent<PointerEvent>) => { if (e.instanceId === undefined) return; const st = useDesign.getState(); if (st.tool === 'select' && !st.dragging) setCanvasCursor(items[e.instanceId]?.o.locked ? 'not-allowed' : 'move') }
  const hoverOff = () => { if (!useDesign.getState().dragging) setCanvasCursor('') }
  const pick = (e: ThreeEvent<MouseEvent>) => { if (e.instanceId === undefined) return; onPick(items[e.instanceId].o, e) }
  const menu = (e: ThreeEvent<MouseEvent>) => { if (e.instanceId === undefined) return; e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(items[e.instanceId].o, e) }
  return <>{asset.parts.map((part, pi) => (
    <instancedMesh key={pi + ':' + items.length} ref={el => { refs.current[pi] = el }} args={[geometryOf(part.shape), part.c === 'main' ? material('#ffffff', finish ?? part.f, {map}) : part.f === 'glass' && (glass || solid !== undefined) ? material(glass ?? part.c, 'glass', solid === undefined ? {} : {opacity: Math.min(0.98, Math.max(0.12, solid))}) : material(part.c, part.f), Math.max(1, items.length)]}
      castShadow={part.f !== 'glass' && part.f !== 'emissive'} receiveShadow frustumCulled={false}
      onPointerDown={interactive ? pick : undefined} onContextMenu={interactive ? menu : undefined} raycast={interactive ? undefined : () => null}
      onPointerOver={interactive ? hoverOn : undefined} onPointerOut={interactive ? hoverOff : undefined}/>
  ))}</>
})

const SURFACE_TILE: Record<string, number> = {grass: 4, asphalt: 6, paving: 3, soil: 4}

function Surface({p, index, onPick, onMenu}: {p: PlacedObject; index: number; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void}) {
  const a = assetOf(p.o.asset)
  const kind = a.surface as TextureKind
  const tile = SURFACE_TILE[kind] ?? 0
  const map = tile ? repeated(kind, p.o.width, p.o.depth, tile) : repeated(kind, 1, 1, 1)
  const h = Math.max(0.02, p.o.height)
  return <mesh position={[p.o.x, p.elevation + p.o.y + h / 2 + (index % 7) * 0.003, p.o.z]} rotation={[0, p.o.rotation * Math.PI / 180, 0]} receiveShadow
    onPointerDown={e => onPick(p.o, e)} onContextMenu={e => { e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(p.o, e) }}>
    <boxGeometry args={[p.o.width, h, p.o.depth]}/>
    <meshStandardMaterial map={map} color={kind === 'court' || kind === 'track' ? '#ffffff' : p.o.color && p.o.color !== a.color ? p.o.color : '#ffffff'} roughness={0.95}/>
  </mesh>
}

export function ObjectsLayer({items, interactive = true}: {items: PlacedObject[]; interactive?: boolean}) {
  const select = useDesign(s => s.select)
  const setState = useDesign(s => s.set)
  const tool = useDesign(s => s.tool)
  const kept = useRef(new Map<string, PlacedObject[]>())
  const groups = useMemo(() => {
    const map = new Map<string, PlacedObject[]>()
    items.forEach(p => { if (!assetOf(p.o.asset).surface && p.o.asset !== 'wall' && !isCustomModel(p.o.asset)) { const k = [p.o.asset, p.o.finish, p.o.texture, p.o.glass, p.o.glassTint].join('|'); const list = map.get(k); if (list) list.push(p); else map.set(k, [p]) } })
    kept.current = new Map([...map].map(([k, list]) => { const before = kept.current.get(k); return [k, before && sameItems(before, list) ? before : list] }))
    return [...kept.current.entries()]
  }, [items])
  const walls = useMemo(() => items.filter(p => p.o.asset === 'wall'), [items])
  const cut = useDesign(s => s.cutaway && s.level >= 0 && !s.inspect && !showsAll(s) ? 1.3 : null)
  const surfaces = useMemo(() => items.filter(p => assetOf(p.o.asset).surface), [items])
  const onPick = useCallback((o: DesignObject, e: ThreeEvent<MouseEvent>) => { if (interactive && tool === 'select') pressEntity({kind: 'object', id: o.id}, e) }, [interactive, tool])
  const onMenu = useCallback((o: DesignObject, e: ThreeEvent<MouseEvent>) => { if (!interactive) return; const x = e.nativeEvent.clientX, y = e.nativeEvent.clientY; requestMenu(() => { select({kind: 'object', id: o.id}); setState({menu: {x, y, target: {kind: 'object', id: o.id}}}) }) }, [interactive, select, setState])
  return <group>
    {surfaces.map((p, i) => <Surface key={p.o.id} p={p} index={i} onPick={onPick} onMenu={onMenu}/>)}
    <WallObjects items={walls} cut={cut} onPick={onPick} onMenu={onMenu}/>
    {groups.map(([key, list]) => <InstancedAsset key={key} asset={assetOf(list[0].o.asset)} items={list} onPick={onPick} onMenu={onMenu} interactive={interactive} finish={list[0].o.finish} map={list[0].o.texture} glass={list[0].o.glass} tint={list[0].o.glassTint}/>)}
    <SpecialObjects items={items} onPick={onPick} onMenu={onMenu} interactive={interactive}/>
  </group>
}

/** Orange outline boxes around the selected objects. */
export function SelectionOutline({items}: {items: PlacedObject[]}) {
  const hit = useDesign(s => !!s.dragInfo?.collision)
  const c = hit ? '#DC2626' : '#F59E0B'
  return <>{items.map(({o, elevation}) => (
    <mesh key={o.id} position={[o.x, elevation + o.y + o.height / 2, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]} raycast={() => null}>
      <boxGeometry args={[o.width + 0.06, Math.max(0.05, o.height) + 0.06, o.depth + 0.06]}/>
      <meshBasicMaterial transparent opacity={hit ? 0.18 : 0.08} color={c} depthWrite={false}/>
      <Edges color={c} lineWidth={2}/>
    </mesh>
  ))}</>
}
