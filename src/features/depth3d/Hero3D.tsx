import { useMemo, useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import * as THREE from 'three'

/**
 * Small real-time 3D emblem: a floating graduation cap over a stack of books,
 * with amber rings and crystals orbiting it. Follows the pointer a little.
 * Colours read the --ax-* tokens so it matches light and dark theme.
 */
type Palette = { primary: string; accent: string; surface: string; text: string; muted: string }

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement)
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
  return {
    primary: get('--ax-primary', '#D97706'),
    accent: get('--ax-primary-hover', '#B45309'),
    surface: get('--ax-surface', '#FFFFFF'),
    text: get('--ax-text', '#181B1F'),
    muted: get('--ax-muted', '#5A626A'),
  }
}

function useFloat(speed: number, amp: number, phase = 0) {
  const ref = useRef<THREE.Group>(null)
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = clock.getElapsedTime() * speed + phase
    ref.current.position.y = Math.sin(t) * amp
    ref.current.rotation.z = Math.sin(t * 0.7) * 0.05
  })
  return ref
}

function GradCap({ p }: { p: Palette }) {
  const ref = useFloat(1.1, 0.12)
  const tassel = useRef<THREE.Group>(null)
  useFrame(({ clock }) => { if (tassel.current) tassel.current.rotation.z = Math.sin(clock.getElapsedTime() * 2.2) * 0.25 })
  return <group ref={ref}>
    <group position={[0, 0.55, 0]} rotation={[0.18, -0.5, 0]}>
      <mesh position={[0, -0.28, 0]} castShadow>
        <cylinderGeometry args={[0.62, 0.7, 0.5, 40]}/>
        <meshStandardMaterial color={p.text} roughness={0.55} metalness={0.15}/>
      </mesh>
      <RoundedBox args={[2, 0.1, 2]} radius={0.04} smoothness={3} rotation={[0, Math.PI / 4, 0]} castShadow>
        <meshStandardMaterial color={p.text} roughness={0.45} metalness={0.2}/>
      </RoundedBox>
      <mesh position={[0, 0.08, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.06, 20]}/>
        <meshStandardMaterial color={p.primary} roughness={0.3} metalness={0.6}/>
      </mesh>
      <group ref={tassel} position={[0, 0.08, 0]}>
        <mesh position={[0.5, 0, 0.5]} rotation={[0, -Math.PI / 4, 0]}>
          <boxGeometry args={[1.4, 0.025, 0.04]}/>
          <meshStandardMaterial color={p.primary} metalness={0.5} roughness={0.35}/>
        </mesh>
        <mesh position={[0.98, -0.32, 0.98]}>
          <cylinderGeometry args={[0.035, 0.09, 0.62, 12]}/>
          <meshStandardMaterial color={p.primary} metalness={0.5} roughness={0.35}/>
        </mesh>
      </group>
    </group>
  </group>
}

function Books({ p }: { p: Palette }) {
  const ref = useFloat(0.9, 0.06, 1.2)
  const colours = [p.primary, p.text, p.accent]
  return <group ref={ref} position={[0, -0.75, 0]}>
    {colours.map((c, i) => <group key={i} position={[(i - 1) * 0.06, i * 0.3 - 0.3, 0]} rotation={[0, i * 0.28 - 0.3, 0]}>
      <RoundedBox args={[1.9 - i * 0.18, 0.26, 1.3 - i * 0.08]} radius={0.05} smoothness={3} castShadow receiveShadow>
        <meshStandardMaterial color={c} roughness={0.5} metalness={0.1}/>
      </RoundedBox>
      <mesh position={[0.06, 0, 0]}>
        <boxGeometry args={[1.82 - i * 0.18, 0.2, 1.32 - i * 0.08]}/>
        <meshStandardMaterial color={p.surface} roughness={0.9}/>
      </mesh>
    </group>)}
  </group>
}

function Orbiters({ p }: { p: Palette }) {
  const ring = useRef<THREE.Group>(null)
  const gems = useRef<THREE.Group>(null)
  useFrame(({ clock }, dt) => {
    if (ring.current) ring.current.rotation.z += dt * 0.15
    if (gems.current) {
      gems.current.rotation.y += dt * 0.35
      gems.current.children.forEach((c, i) => { c.rotation.x += dt * (0.6 + i * 0.2); c.position.y = Math.sin(clock.getElapsedTime() * 1.3 + i * 2) * 0.25 })
    }
  })
  return <>
    <group ref={ring} rotation={[1.25, 0.15, 0]}>
      <mesh><torusGeometry args={[2.5, 0.022, 12, 120]}/><meshStandardMaterial color={p.primary} metalness={0.7} roughness={0.25} emissive={p.primary} emissiveIntensity={0.25}/></mesh>
      <mesh rotation={[0.35, 0.2, 0]}><torusGeometry args={[2.95, 0.012, 10, 120]}/><meshStandardMaterial color={p.muted} transparent opacity={0.55}/></mesh>
    </group>
    <group ref={gems}>
      {[0, 1, 2, 3].map(i => {
        const a = (i / 4) * Math.PI * 2
        return <mesh key={i} position={[Math.cos(a) * 2.6, 0, Math.sin(a) * 1.4]}>
          {i % 2 ? <icosahedronGeometry args={[0.17, 0]}/> : <octahedronGeometry args={[0.19, 0]}/>}
          <meshStandardMaterial color={i % 2 ? p.primary : p.surface} metalness={0.4} roughness={0.2} flatShading/>
        </mesh>
      })}
    </group>
  </>
}

function Rig({ children, scale = 1 }: { children: React.ReactNode; scale?: number }) {
  const ref = useRef<THREE.Group>(null)
  useFrame(({ pointer }, dt) => {
    if (!ref.current) return
    const k = Math.min(1, dt * 3)
    ref.current.rotation.y += (pointer.x * 0.45 - ref.current.rotation.y) * k
    ref.current.rotation.x += (-pointer.y * 0.25 - ref.current.rotation.x) * k
  })
  return <group ref={ref} scale={scale}>{children}</group>
}

export default function Hero3D({ className = '' }: { className?: string }) {
  const p = useMemo(readPalette, [document.documentElement.dataset.theme])
  return <div className={'ax3d-hero ' + className} aria-hidden="true">
    <Canvas shadows dpr={[1, 1.75]} camera={{ position: [0, 0.6, className.includes('compact') ? 5.2 : 6.2], fov: 38 }} gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}>
      <ambientLight intensity={0.55}/>
      <hemisphereLight args={['#ffffff', p.primary, 0.45]}/>
      <directionalLight position={[3, 5, 4]} intensity={1.6} castShadow shadow-mapSize={[1024, 1024]}/>
      <pointLight position={[-3, -1, 2]} intensity={6} color={p.primary} distance={9}/>
      <Rig scale={className.includes('compact') ? 0.72 : 1}>
        <GradCap p={p}/>
        <Books p={p}/>
        <Orbiters p={p}/>
      </Rig>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.55, 0]} receiveShadow>
        <circleGeometry args={[2.4, 48]}/>
        <shadowMaterial opacity={0.1}/>
      </mesh>
    </Canvas>
  </div>
}
