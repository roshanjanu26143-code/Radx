import {create} from 'zustand'

interface ClassState {
  standard: string; section: string
  /** student picked for a new seat */
  picked: string | null
  search: string
  set: (p: Partial<Omit<ClassState, 'set'>>) => void
}
/** What the classroom allotment page is showing. The allotment itself lives in the design. */
export const useClass = create<ClassState>(set => ({standard: '', section: '', picked: null, search: '', set: p => set(p)}))
