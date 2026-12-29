import { store } from './store'

// Three addresses, one website: vercel.json shows the right app at each of them.
// Phones keep sign-ins and permissions for each address. So a phone that already works at the first address stays there.
export const FIRST_ORIGIN = 'https://radx-os.vercel.app', PARENT_ORIGIN = 'https://radx-parents.vercel.app', BUS_ORIGIN = 'https://radx-bus.vercel.app'
export const parentLink = (school: string) => `${PARENT_ORIGIN}/parent/?school=${school}`
export const busLink = (code: string) => `${BUS_ORIGIN}/bus-device#activate=${code}`

/** Where a phone that opened the first address belongs now, or null when it stays: it is in use there, runs the installed app, or is offline. */
export function moveTo(here: { origin: string; pathname: string; search: string; hash: string }, home: string, path: string, phone: { used: boolean; installed: boolean; online: boolean }) {
  return here.origin === FIRST_ORIGIN && !phone.used && !phone.installed && phone.online ? home + path + here.search + here.hash : null
}
/** Leaves for the own address of this app when nothing is lost by it. */
export function moved(home: string, path: string, session: string, installed: boolean) {
  const to = moveTo(location, home, path, { used: !!store.get(session), installed, online: navigator.onLine })
  if (to) location.replace(to)
  return !!to
}
