import type { Language } from '../../supabase/functions/_shared/parent/messages.ts'
import { ta } from './ta'
import { te } from './te'

export type { Language }
export const LANGUAGES: [Language, string][] = [['en', 'English'], ['ta', 'தமிழ்'], ['te', 'తెలుగు']]
const words: Record<Language, Record<string, string>> = { en: {}, ta, te }
const locales: Record<Language, string> = { en: 'en-IN', ta: 'ta-IN', te: 'te-IN' }
let language: Language = 'en'
export const languageNow = () => language
export const setLanguage = (l: Language) => { language = l; document.documentElement.lang = l }

/** The English sentence is the key. Messages of the server go through it too; one that is not listed stays in English. */
export function t(text: string, values?: Record<string, string | number>) {
  const s = words[language][text] ?? text
  return values ? s.replace(/\{(\w+)\}/g, (m, k: string) => k in values ? String(values[k]) : m) : s
}
export const standardName = (s: string | null) => (s || '').replace(/^Standard (?=\S)/, () => t('Standard') + ' ')
export const classOf = (c: { standard: string | null; section: string | null }) => [standardName(c.standard), c.section].filter(Boolean).join(' · ')

const zone = 'Asia/Kolkata', key = (d: number) => new Date(d).toLocaleDateString('en-CA', { timeZone: zone })
export const clock = (at: string | number) => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone }).toLowerCase()
/** "07:30:00" of the timetable */
export const planned = (v: string) => { const [h, m] = v.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` }
/** a date such as "2027-01-04", or a moment */
export const day = (v: string) => new Date(v.length === 10 ? v + 'T12:00:00+05:30' : v).toLocaleDateString(locales[language], { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone })
export function when(at: string, now: number) {
  const k = key(Date.parse(at)), d = k === key(now) ? t('Today') : k === key(now - 864e5) ? t('Yesterday') : k === key(now + 864e5) ? t('Tomorrow') : new Date(at).toLocaleDateString(locales[language], { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone })
  return `${d}, ${clock(at)}`
}
export function ago(at: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000))
  return s < 10 ? t('just now') : s < 60 ? t('{n} s ago', { n: s }) : s < 3600 ? t('{n} min ago', { n: Math.floor(s / 60) }) : when(at, now)
}
export const metres = (m: number) => m < 950 ? t('{n} m', { n: Math.max(10, Math.round(m / 10) * 10) }) : t('{n} km', { n: (m / 1000).toFixed(1) })
