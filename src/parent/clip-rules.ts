import type { Facts, Language } from '../../supabase/functions/_shared/parent/messages.ts'

/** The clips that say the number of the bus: "Bus 7", or the last four characters of a longer number one by one, or "your school bus". */
export function busClips(bus: string) {
  const name = bus.replace(/^Bus (?=\S)/, '').trim(), n = /^\d{1,3}$/.test(name) ? Number(name) : 0
  if (n >= 1 && n <= 100) return [`b${n}`]
  const short = name.toUpperCase().replace(/[\s./-]/g, ''), said = !/^[A-Z0-9]+$/.test(short) ? '' : short.length <= 4 ? short : /\d{3,4}$/.exec(short)?.[0] ?? ''
  return said ? ['bus', ...[...said].map(c => (/\d/.test(c) ? 'd' : 'l') + c)] : ['school-bus']
}
/**
 * Which clips say an announcement, in this order (scripts/voice/make.py has the words). null: there is nothing true to say.
 * Clips cannot say the name of a stop or a child, so they say "your stop": only parents of children at that stop get the message.
 */
export function clipsFor(kind: string, f: Facts, at: number): string[] | null {
  if (!f.bus) return null
  const bus = busClips(f.bus), left = f.eta ? (Date.parse(f.eta) - at) / 60_000 : null, time = (n: number) => n > 60 ? 'hour' : `m${Math.max(1, Math.round(n))}`
  if (kind === 'stop_reached') return [...bus, 'reached']
  if (kind === 'departed') return [...bus, 'departed']
  if (kind === 'trip_started') return [...bus, 'started']
  if (kind === 'trip_completed') return [...bus, f.direction === 'evening' ? 'finished' : 'at-school']
  if (kind === 'delayed') return !f.minutes ? null : f.minutes > 60 ? [...bus, 'hour', 'late'] : [...bus, 'late-by', time(f.minutes), 'late']
  if (left === null || left < -.5) return null
  if (kind === 'near' || kind === 'one_minute') return [...bus, 'near', time(left)]
  if (kind === 'very_near') return [...bus, 'very-near', 'about', time(left), 'ready']
  if (kind === 'held_up') return [...bus, 'held-up', 'near', time(left)]
  return null
}
/** English is spoken by every phone. Tamil and Telugu voices are missing on most computers and many phones, so those two have clips. */
export const hasClips = (l: Language): l is 'ta' | 'te' => l !== 'en'
