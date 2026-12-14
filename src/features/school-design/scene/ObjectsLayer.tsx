import {useLayoutEffect, useMemo, useRef} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {Edges} from '@react-three/drei'
import {Color, Matrix4, type InstancedMesh} from 'three'
import {assetOf, type AssetDef} from '../assets'
import {floorElevation} from '../geometry'
import {useDesign} from '../store'
import {repeated, type TextureKind} from '../textures'
import type {DesignObject, SchoolDesign} from '../types'
import {geometryOf, material, partMatrix} from './materials'

export interface PlacedObject { o: DesignObject; elevation: number }

export function placedObjects(d: SchoolDesign, filter: (o: DesignObject) => boolean): PlacedObject[] {
  const byId = new Map(d.buildings.map(b => [b.id, b]))
  return d.objects.filter(filter).map(o => ({o, elevation: floorElevation(byId.get(o.buildingId ?? ''), o.floorId)}))
}

const objectMatrix = new Matrix4(), local = new Matrix4(), world = new Matrix4(), white = new Color('#ffffff'), tint = new Color()

/** One InstancedMesh per part of an asset; every copy of the asset is a single draw call per part. */
function InstancedAsset({asset, items, onPick, onMenu, interactive}: {asset: AssetDef; items: PlacedObject[]; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; interactive: boolean}) {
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
  const pick = (e: ThreeEvent<MouseEvent>) => { if (e.instanceId === undefined) return; e.stopPropagation(); onPick(items[e.instanceId].o, e) }
  const menu = (e: ThreeEvent<MouseEvent>) => { if (e.instanceId === undefined) return; e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(items[e.instanceId].o, e) }
  return <>{asset.parts.map((part, pi) => (
    <instancedMesh key={pi + ':' + items.length} ref={el => { refs.current[pi] = el }} args={[geometryOf(part.shape), material(part.c === 'main' ? '#ffffff' : part.c, part.f), Math.max(1, items.length)]}
      castShadow={part.f !== 'glass' && part.f !== 'emissive'} receiveShadow frustumCulled={false}
      onClick={interactive ? pick : undefined} onContextMenu={interactive ? menu : undefined} raycast={interactive ? undefined : () => null}/>
  ))}</>
}

const SURFACE_TILE: Record<string, number> = {grass: 4, asphalt: 6, paving: 3, soil: 4}

function Surface({p, index, onPick, onMenu}: {p: PlacedObject; index: number; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void}) {
  const a = assetOf(p.o.asset)
  const kind = a.surface as TextureKind
  const tile = SURFACE_TILE[kind] ?? 0
  const map = tile ? repeated(kind, p.o.width, p.o.depth, tile) : repeated(kind, 1, 1, 1)
  const h = Math.max(0.02, p.o.height)
  return <mesh position={[p.o.x, p.elevation + p.o.y + h / 2 + (index % 7) * 0.003, p.o.z]} rotation={[0, p.o.rotation * Math.PI / 180, 0]} receiveShadow
    onClick={e => { e.stopPropagation(); onPick(p.o, e) }} onContextMenu={e => { e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(p.o, e) }}>
    <boxGeometry args={[p.o.width, h, p.o.depth]}/>
    <meshStandardMaterial map={map} color={kind === 'court' || kind === 'track' ? '#ffffff' : p.o.color && p.o.color !== a.color ? p.o.color : '#ffffff'} roughness={0.95}/>
  </mesh>
}

export function ObjectsLayer({items, interactive = true}: {items: PlacedObject[]; interactive?: boolean}) {
  const select = useDesign(s => s.select)
  const setState = useDesign(s => s.set)
  const tool = useDesign(s => s.tool)
  const groups = useMemo(() => {
    const map = new Map<string, PlacedObject[]>()
    items.forEach(p => { if (!assetOf(p.o.asset).surface) map.set(p.o.asset, [...(map.get(p.o.asset) ?? []), p]) })
    return [...map.entries()]
  }, [items])
  const surfaces = useMemo(() => items.filter(p => assetOf(p.o.asset).surface), [items])
  const onPick = (o: DesignObject, e: ThreeEvent<MouseEvent>) => { if (tool === 'select') select({kind: 'object', id: o.id}, e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey) }
  const onMenu = (o: DesignObject, e: ThreeEvent<MouseEvent>) => { select({kind: 'object', id: o.id}); setState({menu: {x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, target: {kind: 'object', id: o.id}}}) }
  return <group>
    {surfaces.map((p, i) => <Surface key={p.o.id} p={p} index={i} onPick={interactive ? onPick : () => {}} onMenu={interactive ? onMenu : () => {}}/>)}
    {groups.map(([key, list]) => <InstancedAsset key={key} asset={assetOf(key)} items={list} onPick={onPick} onMenu={onMenu} interactive={interactive}/>)}
  </group>
}

/** Orange outline boxes around the selected objects. */
export function SelectionOutline({items}: {items: PlacedObject[]}) {
  return <>{items.map(({o, elevation}) => (
    <mesh key={o.id} position={[o.x, elevation + o.y + o.height / 2, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]} raycast={() => null}>
      <boxGeometry args={[o.width + 0.06, Math.max(0.05, o.height) + 0.06, o.depth + 0.06]}/>
      <meshBasicMaterial transparent opacity={0.08} color="#F59E0B" depthWrite={false}/>
      <Edges color="#F59E0B" lineWidth={2}/>
    </mesh>
  ))}</>
}
