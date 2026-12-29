import {create} from 'zustand'
import {useDesign} from '../store'

/** Favourite and recently used objects and the open parts of the toolbox, kept on this device. */
const KEY = 'acadamix-school-design-toolbox'
interface Shelf { favourites: string[]; recent: string[]; open: string[] }
const start: Shelf = (() => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '') as Shelf; if (Array.isArray(v.favourites) && Array.isArray(v.recent) && Array.isArray(v.open)) return v } catch { /* first time */ } return {favourites: [], recent: [], open: ['buildings']} })()
export const useShelf = create<Shelf>(() => start)
const put = (p: Partial<Shelf>) => { useShelf.setState(p); try { localStorage.setItem(KEY, JSON.stringify(useShelf.getState())) } catch { /* private window */ } }
export const noteRecent = (key: string) => { const r = useShelf.getState().recent; if (r[0] !== key) put({recent: [key, ...r.filter(k => k !== key)].slice(0, 8)}) }
export const toggleFavourite = (key: string) => { const f = useShelf.getState().favourites; put({favourites: f.includes(key) ? f.filter(k => k !== key) : [...f, key]}) }
export const toggleOpen = (id: string) => { const o = useShelf.getState().open; put({open: o.includes(id) ? o.filter(k => k !== id) : [...o, id]}) }

/** The open tab of the toolbox; the assistant and the toolbox itself both change it. */
export type ToolTab = 'add' | 'campus' | 'checks'
export const useToolTab = create<{tab: ToolTab}>(() => ({tab: 'add'}))
export function openToolbox(tab: ToolTab, shelf?: string) {
  useDesign.getState().set({toolbox: true}); useToolTab.setState({tab})
  if (!shelf) return
  if (!useShelf.getState().open.includes(shelf)) toggleOpen(shelf)
  window.setTimeout(() => document.querySelector(`[data-shelf="${shelf}"]`)?.scrollIntoView({block: 'start'}), 60)
}
