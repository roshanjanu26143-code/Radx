import {useEffect} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {Vector3} from 'three'
import {create} from 'zustand'

/**
 * Screen-space labels for the 3D scene.
 * Scene layers publish label data; one DOM overlay (outside the canvas) renders them and a
 * bridge inside the canvas moves each label to its projected position every frame.
 * This avoids mounting a separate React root per label.
 */
export interface Label {
  id: string
  x: number; y: number; z: number
  kind: 'room' | 'building' | 'seat' | 'measure'
  title: string
  sub?: string
  note?: string
  active?: boolean
  onClick?: () => void
}

interface LabelStore { groups: Record<string, Label[]>; setGroup: (key: string, list: Label[]) => void }
export const useLabelStore = create<LabelStore>(set => ({
  groups: {},
  setGroup: (key, list) => set(s => ({groups: {...s.groups, [key]: list}})),
}))

/** Publish a group of labels while the calling component is mounted. */
export function usePublishLabels(key: string, list: Label[]) {
  useEffect(() => {
    useLabelStore.getState().setGroup(key, list)
  }, [key, list])
  useEffect(() => () => useLabelStore.getState().setGroup(key, []), [key])
}

const elements = new Map<string, HTMLElement>()
const v = new Vector3()

export function LabelBridge() {
  const {camera, size, invalidate} = useThree()
  useEffect(() => useLabelStore.subscribe(() => invalidate()), [invalidate])
  useFrame(() => {
    const groups = useLabelStore.getState().groups
    for (const list of Object.values(groups)) for (const l of list) {
      const el = elements.get(l.id)
      if (!el) continue
      v.set(l.x, l.y, l.z).project(camera)
      const visible = v.z < 1 && v.z > -1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2
      el.style.display = visible ? '' : 'none'
      if (visible) el.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2 * size.width).toFixed(1)}px, ${((1 - v.y) / 2 * size.height).toFixed(1)}px)`
    }
  })
  return null
}

export function LabelOverlay() {
  const groups = useLabelStore(s => s.groups)
  const list = Object.values(groups).flat()
  return <div className="sd-labels" aria-hidden={false}>
    {list.map(l => {
      const cls = l.kind === 'building' ? 'sd-building-tag' : l.kind === 'seat' ? 'sd-seat-tag' : l.kind === 'measure' ? 'sd-measure' : 'sd-room-tag'
      const content = <>{l.kind === 'room' ? <b>{l.title}</b> : l.kind === 'measure' ? l.title : <b>{l.title}</b>}{l.sub && <span>{l.sub}</span>}{l.note && <small>{l.note}</small>}</>
      const ref = (el: HTMLElement | null) => { if (el) elements.set(l.id, el); else elements.delete(l.id) }
      return l.onClick
        ? <button key={l.id} ref={ref} type="button" className={cls + (l.active ? ' is-active is-selected' : '')} style={{display: 'none'}} onClick={l.onClick}>{content}</button>
        : <div key={l.id} ref={ref} className={cls + (l.active ? ' is-selected' : '')} style={{display: 'none'}}>{content}</div>
    })}
  </div>
}
