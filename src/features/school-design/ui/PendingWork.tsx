import {useEffect, useMemo} from 'react'
import {Armchair, ArrowRight, Building2, CheckCircle2, ClipboardList, DoorOpen, School, Users, X} from 'lucide-react'
import {sectionList} from '../classAllotment'
import type {StudentInfo} from '../examSync'
import {pendingWork, type PendingItem, type PendingKind} from '../setup'
import {useSetup} from '../setupStore'
import {useSettledDesign} from './DesignLists'
import type {StandardOption} from './Inspector'

const GROUPS: {kind: PendingKind; title: string; icon: typeof School}[] = [
  {kind: 'building', title: 'Building', icon: Building2}, {kind: 'rooms', title: 'Floors without rooms', icon: DoorOpen}, {kind: 'benches', title: 'Rooms without benches', icon: Armchair},
  {kind: 'seats', title: 'Students without a seat', icon: Users}, {kind: 'class', title: 'Classes without a room', icon: School},
]

export function usePending(standards: StandardOption[], students: StudentInfo[], loading: boolean): PendingItem[] {
  const design = useSettledDesign()
  return useMemo(() => loading ? [] : pendingWork(design, sectionList(design, standards, students)), [design, standards, students, loading])
}
export function PendingButton({count}: {count: number}) {
  const open = useSetup(s => s.pending), set = useSetup(s => s.set)
  return <button type="button" className={'sd-tb-btn sd-pending-btn' + (open ? ' is-active' : '')} aria-expanded={open} onClick={() => set({pending: !open})}><ClipboardList size={15}/><span>Pending Work</span>{count > 0 && <em>{count}</em>}</button>
}
/** Everything that was left for later, with a way straight to it. */
export function PendingWork({items, onOpen}: {items: PendingItem[]; onOpen: (item: PendingItem) => void}) {
  const open = useSetup(s => s.pending), set = useSetup(s => s.set)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); set({pending: false}) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, set])
  if (!open) return null
  return <aside className="sd-pending" aria-label="Pending Work">
    <header><h3>Pending Work</h3><button type="button" aria-label="Close" onClick={() => set({pending: false})}><X size={17}/></button></header>
    <div className="sd-pending-list">
      {!items.length && <div className="sd-pending-done"><CheckCircle2 size={36} strokeWidth={1.5}/><b>Nothing is pending</b><p>Every room has benches and every class has its seats.</p></div>}
      {GROUPS.map(g => { const list = items.filter(i => i.kind === g.kind); return list.length > 0 && <section key={g.kind}><h4><g.icon size={15}/> {g.title} <em>{list.length}</em></h4>
        <ul>{list.map(i => <li key={i.id}><button type="button" onClick={() => { set({pending: false}); onOpen(i) }}><span><b>{i.title}</b><small>{i.note}</small></span><ArrowRight size={15}/></button></li>)}</ul></section> })}
    </div>
  </aside>
}
