import {create} from 'zustand'

export type SetupStep = 'building' | 'rooms' | 'classes'
interface SetupState {
  step: SetupStep
  buildingId: string
  level: number
  /** room whose class and benches are open */
  roomId: string | null
  /** the list of pending work is open */
  pending: boolean
  set: (p: Partial<Omit<SetupState, 'set'>>) => void
}
/** Where the person is in the easy setup. What was set up lives in the design. */
export const useSetup = create<SetupState>(set => ({step: 'building', buildingId: '', level: 0, roomId: null, pending: false, set: p => set(p)}))
