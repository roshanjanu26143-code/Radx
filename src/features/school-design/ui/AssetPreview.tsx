import {Canvas} from '@react-three/fiber'
import {OrbitControls} from '@react-three/drei'
import {useEffect, useState} from 'react'
import {Matrix4} from 'three'
import {assetOf, isCustomModel, type AssetDef} from '../assets'
import {geometryOf, material, partMatrix} from '../scene/materials'
import {loadModel, modelFor, type LoadedModel} from '../scene/models'
import {useDesign} from '../store'

function PreviewModel({asset}: {asset: AssetDef}) {
  const scale = 1.6 / Math.max(asset.w, asset.h, asset.d), own = useDesign(s => isCustomModel(asset.key) ? modelFor(s.design, asset.key) : undefined), [loaded, setLoaded] = useState<LoadedModel | null>(null)
  useEffect(() => { let on = true; setLoaded(null); if (own) loadModel(own).load.then(x => { if (on) setLoaded(x) }, () => {}); return () => { on = false } }, [own])
  return <group scale={scale} position={[0, -asset.h * scale / 2, 0]}>
    {own ? loaded?.parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={p.material} matrixAutoUpdate={false} matrix={new Matrix4().makeScale(asset.w, asset.h, asset.d).multiply(p.matrix)}/>)
      : asset.parts.map((p, i) => <mesh key={asset.key + i} geometry={geometryOf(p.shape)} material={material(p.c === 'main' ? asset.color : p.c, p.f)} matrixAutoUpdate={false}
      matrix={partMatrix(p, asset.w, asset.h, asset.d, new Matrix4())}/>)}
  </group>
}

/** Slowly turning 3D picture of one library object. */
export function AssetPreview({assetKey}: {assetKey: string}) {
  const a = assetOf(assetKey)
  return <div className="sd-preview">
    <Canvas camera={{position: [2.2, 1.6, 2.4], fov: 40}} dpr={[1, 1.5]}>
      <hemisphereLight args={['#ffffff', '#8C7B5E', 1.6]}/><directionalLight position={[3, 5, 2]} intensity={2}/>
      <PreviewModel asset={a}/>
      <OrbitControls autoRotate autoRotateSpeed={2.4} enableZoom={false} enablePan={false}/>
    </Canvas>
    <div className="sd-preview-meta"><b>{a.label}</b><span>{a.w} × {a.d} × {a.h} m{a.seats ? ' · ' + a.seats + ' seat' + (a.seats > 1 ? 's' : '') : ''}</span></div>
  </div>
}
