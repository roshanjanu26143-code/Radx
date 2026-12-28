import type { Language } from '../../supabase/functions/_shared/parent/messages.ts'
import type { SaidLine } from './data'

export const region: Record<Language, string> = { en: 'en-IN', ta: 'ta-IN', te: 'te-IN' }
const code = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase()
/** A voice of this language on the phone. One that is installed comes before one the browser loads itself, and an Indian one before others. */
export function voiceFor(l: Language, from: SpeechSynthesisVoice[]) {
  const fit = from.filter(v => code(v) === l || code(v).startsWith(l + '-')), rank = (v: SpeechSynthesisVoice) => (v.localService ? 0 : 2) + (code(v) === region[l].toLowerCase() ? 0 : 1)
  return [...fit].sort((a, b) => rank(a) - rank(b))[0]
}

const STEPS = ['near', 'very_near', 'one_minute', 'held_up']
/** What is still worth saying: new, a few minutes old at most, and of the steps before one stop only the newest, unless the bus is there already. */
export function due(items: SaidLine[], last: number, at: number) {
  const fresh = items.filter(e => e.id > last && at - Date.parse(e.at) < 180_000).sort((a, b) => a.id - b.id)
  return fresh.filter((e, i) => !STEPS.includes(e.kind) || !fresh.slice(i + 1).some(x => x.trip === e.trip && x.students.join() === e.students.join() && (STEPS.includes(x.kind) || x.kind === 'stop_reached')))
}
