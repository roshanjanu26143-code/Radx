import type { Facts, Language } from '../../supabase/functions/_shared/parent/messages.ts'

/** The clips that say the number of the bus: "Bus 7", or the last four characters of a longer number one by one, or "your school bus". */
export function busClips(bus: string) {
  const name = bus.replace(/^Bus (?=\S)/, '').trim(), n = /^\d{1,3}$/.test(name) ? Number(name) : 0
  if (n >= 1 && n <= 100) return [`b${n}`]
  const short = name.toUpperCase().replace(/[\s./-]/g, ''), said = !/^[A-Z0-9]+$/.test(short) ? '' : short.length <= 4 ? short : /\d{3,4}$/.exec(short)?.[0] ?? ''
  return said ? ['bus', ...[...said].map(c => (/\d/.test(c) ? 'd' : 'l') + c)] : ['school-bus']
}
const near = (min: number) => { const n = Math.max(1, Math.round(min)); return n > 60 ? 'hour' : n > 20 ? Math.max(25, Math.round(n / 5) * 5) : n }
/**
 * Which clips say an announcement, in this order (scripts/voice/make.py has the words). null: there is nothing true to say.
 * Clips cannot say the name of a stop or a child, so they say "your stop": only parents of children at that stop get the message.
 * Above 20 minutes the number is rounded to five.
 */
export function clipsFor(kind: string, f: Facts, at: number): string[] | null {
  if (!f.bus) return null
  const bus = busClips(f.bus), left = f.eta ? (Date.parse(f.eta) - at) / 60_000 : null
  if (kind === 'stop_reached') return [...bus, 'reached']
  if (kind === 'departed') return [...bus, 'departed']
  if (kind === 'trip_started') return [...bus, 'started']
  if (kind === 'trip_completed') return [...bus, f.direction === 'evening' ? 'finished' : 'at-school']
  if (kind === 'delayed') return f.minutes ? [...bus, near(f.minutes) === 'hour' ? 't-hour' : `t${near(f.minutes)}`] : null
  if (left === null || left < -.5) return null
  const soon = near(left) === 'hour' ? 'n-hour' : `n${near(left)}`
  if (kind === 'near' || kind === 'one_minute') return [...bus, soon]
  if (kind === 'very_near') return [...bus, 'very-near', 'ready']
  if (kind === 'held_up') return [...bus, 'held-up', soon]
  return null
}
/** English is spoken by every phone. Tamil and Telugu voices are missing on most computers and many phones, so those two have clips. */
export const hasClips = (l: Language): l is 'ta' | 'te' => l !== 'en'
