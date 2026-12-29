import {create} from 'zustand'
import {allowFeature} from '../subscription/entitlements'
import {useDesign, type ViewFrom} from './store'
import {startOf, walkWorld, type WalkStart} from './walk'

/** Something to notice while walking, such as a camera. `feet` is the floor below it. */
export interface Landmark { id: string; title: string; x: number; y: number; z: number; feet: number }
interface WalkState {
  /** where the person is now, updated a few times a second */
  at: {x: number; z: number; feet: number; yaw: number; level: number; building: string; place: string} | null
  landmarks: Landmark[]
  /** landmarks in view with no wall in between, nearest first */
  seen: string[]
  locked: boolean
  /** walking speed in metres per second; the mouse wheel changes it */
  speed: number
}
export const useWalk = create<WalkState>(() => ({at: null, landmarks: [], seen: [], locked: false, speed: 2.2}))
/** Faster or slower by one step, between a stroll and a cycle ride. */
export const changeSpeed = (dir: 1 | -1) => useWalk.setState(s => ({speed: Math.round(Math.min(8, Math.max(0.6, s.speed + dir * (s.speed + dir * 0.01 < 3 ? 0.2 : 0.5))) * 10) / 10}))

export type Move = 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight' | 'run'
/** Keys and on-screen buttons held down now. */
export const held = new Set<Move>()
/** Set by the 3D view while someone walks. */
export const walkApi: {goTo: (s: WalkStart) => void; press: (m: Move) => void; lockMouse: () => void} = {goTo: () => {}, press: () => {}, lockMouse: () => {}}

const CLEAN = {tool: 'select' as const, placing: null, menu: null, benchEdit: false, inspect: null, dragInfo: null, preview: null, dialog: null}
/** Starts walking: in the chosen room, on the open floor, or in front of the main entrance. */
export function startWalk() {
  if (!allowFeature('school_design.view_3d')) return
  const st = useDesign.getState()
  if (!st.design.buildings.length) { st.notify('Create a building first, then you can walk through it.'); return }
  const from = startOf(walkWorld(st.design), st.level, st.selection)
  useWalk.setState({at: null, seen: []})
  st.set({...CLEAN, view: '3d', viewFrom: null, walk: {...from, back: st.view}, ...(st.view === '2d' ? {preset: 'perspective' as const, presetNonce: Date.now()} : {})})
}
export function stopWalk() {
  const st = useDesign.getState(); if (!st.walk) return
  held.clear(); st.set({walk: null, viewFrom: null, view: st.walk.back, ...(st.walk.back === '2d' ? {gizmo: 'select' as const} : {})})
}
/** Shows the school from a fixed point. Called again with new values while the point is being adjusted. */
export function lookFrom(v: ViewFrom) {
  const st = useDesign.getState()
  if (!st.viewFrom && !allowFeature('school_design.view_3d')) return
  held.clear()
  st.set({...CLEAN, view: '3d', viewFrom: {...v, back: st.viewFrom?.back ?? st.view}, ...(st.view === '2d' ? {preset: 'perspective' as const, presetNonce: Date.now()} : {})})
}
/** Back to the walk, or to the plan. */
export function stopLooking() {
  const st = useDesign.getState(); if (!st.viewFrom) return
  st.set({viewFrom: null, view: st.walk ? '3d' : st.viewFrom.back})
}
