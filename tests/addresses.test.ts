// The addresses of the Parent Portal and the Bus Device: which phone moves, and what vercel.json opens where.
import { readFileSync } from 'node:fs'
import { busLink, moveTo, PARENT_ORIGIN, parentLink } from '../src/transport2/shared/addresses'

let bad = 0
const is = (what: string, got: unknown, want: unknown) => { if (got !== want) { bad++; console.error(`${what}\n  got  ${got}\n  want ${want}`) } }
const old = { origin: 'https://radx-os.vercel.app', pathname: '/parent/', search: '?school=abc', hash: '#x' }, fresh = { used: false, installed: false, online: true }
is('a new phone moves and keeps its code', moveTo(old, PARENT_ORIGIN, '/parent/', fresh), 'https://radx-parents.vercel.app/parent/?school=abc#x')
is('a signed-in phone stays', moveTo(old, PARENT_ORIGIN, '/parent/', { ...fresh, used: true }), null)
is('an installed app stays', moveTo(old, PARENT_ORIGIN, '/parent/', { ...fresh, installed: true }), null)
is('a phone without internet stays', moveTo(old, PARENT_ORIGIN, '/parent/', { ...fresh, online: false }), null)
is('no phone moves from the new address', moveTo({ ...old, origin: PARENT_ORIGIN }, PARENT_ORIGIN, '/parent/', fresh), null)
is('school code', parentLink('abc'), 'https://radx-parents.vercel.app/parent/?school=abc')
is('activation code', busLink('abc'), 'https://radx-bus.vercel.app/bus-device#activate=abc')

type Rule = { source: string; has: { value: string }[]; destination: string }
const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { redirects: Rule[] }
const open = (host: string, path: string) => { for (const r of redirects) { const m = r.has[0].value === host + '.vercel.app' && new RegExp(`^${r.source}$`).exec(path); if (m) return r.destination.replace('$1', m[1]) } return 'stays' }
for (const [host, path, want] of [
  ['radx-parents', '/', '/parent/'], ['radx-parents', '/login', '/parent/'], ['radx-parents', '/parent-notifications', '/parent/'], ['radx-parents', '/parent/', 'stays'], ['radx-parents', '/parent', 'stays'], ['radx-parents', '/parent/notifications', 'stays'],
  ['radx-parents', '/assets/a.js', 'stays'], ['radx-parents', '/transport-sw.js', 'stays'], ['radx-parents', '/transport/portal.webmanifest', 'stays'], ['radx-parents', '/bus-device', 'https://radx-bus.vercel.app/bus-device'],
  ['radx-bus', '/', '/bus-device'], ['radx-bus', '/bus-device', 'stays'], ['radx-bus', '/bus-device.html', 'stays'], ['radx-bus', '/assets/apps/bus_portal/1/a.js', 'stays'], ['radx-bus', '/parent/', 'https://radx-parents.vercel.app/parent/'],
  ['radx-os', '/', 'stays'], ['radx-os', '/parent/', 'stays'], ['radx-os', '/bus-device', 'stays'],
]) is(`${host}${path}`, open(host, path), want)
if (bad) process.exit(1)
console.log('addresses: all good')
