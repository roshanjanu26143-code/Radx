import { useCallback, useEffect, useRef, useState } from 'react'
import { spoken, type Language, type Texts } from '../../supabase/functions/_shared/parent/messages.ts'
import { store } from '../transport2/shared/api'
import { serverNow } from '../transport2/shared/ui'
import { ask, type Home, type Said, type SaidLine } from './data'
import { languageNow } from './i18n'
import { due, region, voiceFor } from './voice-rules'
import { clipsFor, hasClips } from './clip-rules'
import { allowClips, clipsWork, hushClips, playClips, type Gender } from './clips'

// English is spoken by the text-to-speech engine of the phone. For Tamil and Telugu many phones and most computers have no voice, or list one that
// stays silent, so those are played from clips that come with the portal (clips.ts). A parent whose phone has such a voice may choose it instead: it
// also says the names of the stop and the child. No sound is made or bought for an announcement. It works while the portal is open.

const engine = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? speechSynthesis : null
export const voiceWorks = () => !!engine() || (hasClips(languageNow()) && clipsWork())
const LAST = 'parent-voice-last', OWN = 'parent-voice-phone'
/** The voice the school has chosen comes with every answer about announcements and is kept for the next sentence. */
const WHO = 'parent-voice-who', who = (): Gender => store.get<string>(WHO) === 'male' ? 'male' : 'female'
export const keepVoice = (r: Said) => { if (r.voice && r.voice !== who()) store.set(WHO, r.voice) }
export const phoneVoice = () => store.get<boolean>(OWN) === true
export const setPhoneVoice = (v: boolean) => store.set(OWN, v)

let list: SpeechSynthesisVoice[] = []
/** Phones hand over the list of voices a moment after the first question. */
export const voices = () => new Promise<SpeechSynthesisVoice[]>(yes => {
  const e = engine(); if (!e) { yes([]); return }
  const look = () => { list = e.getVoices(); return list.length > 0 }
  if (look()) { yes(list); return }
  const done = () => { clearTimeout(wait); e.removeEventListener?.('voiceschanged', done); look(); yes(list) }, wait = setTimeout(done, 1500)
  e.addEventListener?.('voiceschanged', done)
})
/** The language this phone can really speak: the chosen one, or English while its voice is missing. */
export async function voiceLanguage(l: Language): Promise<Language | null> {
  if (hasClips(l) && clipsWork()) return l
  const all = await voices()
  // some phones speak a language without listing any voice, so an empty list is no reason to stay silent
  return !engine() ? null : !all.length || voiceFor(l, all) ? l : voiceFor('en', all) ? 'en' : null
}

/** Whether this phone itself has a voice for the language, so that the parent can choose between the two. */
export const hasPhoneVoice = async (l: Language) => !!voiceFor(l, await voices())

let now: SpeechSynthesisUtterance | null = null     // kept, because browsers lose the end of a sentence that nobody holds
/** Resolves when the sentence is over. "blocked": the browser wants a tap first. */
function speak(text: string, l: Language) {
  return new Promise<'said' | 'blocked' | 'failed'>(yes => {
    const e = engine(); if (!e) { yes('failed'); return }
    const u = new SpeechSynthesisUtterance(text), v = voiceFor(l, list), over = (r: 'said' | 'blocked' | 'failed') => { clearTimeout(wait); if (now === u) now = null; yes(r) }
    // a phone that never answers must not hold back the next announcement
    const wait = setTimeout(() => { e.cancel(); over('failed') }, 20_000)
    u.lang = v?.lang ?? region[l]; if (v) u.voice = v; u.rate = .95; u.volume = 1; now = u
    u.onend = () => over('said'); u.onerror = x => over(x.error === 'not-allowed' ? 'blocked' : 'failed')
    e.resume(); e.speak(u)
  })
}
export const hush = () => { engine()?.cancel(); hushClips() }
/** Says `text`, or in Tamil and Telugu the clips with the same meaning. What fails in one way is tried in the other. */
export async function tell(text: string, l: Language, clips: string[] | null) {
  if (!hasClips(l)) return speak(text, l)
  // Tamil or Telugu text in the hands of an English voice is noise or silence
  if (!clips) return await hasPhoneVoice(l) ? speak(text, l) : 'failed' as const
  const own = phoneVoice() && await hasPhoneVoice(l), first = own ? await speak(text, l) : await playClips(l, who(), clips)
  return first !== 'failed' ? first : own ? playClips(l, who(), clips) : await hasPhoneVoice(l) ? speak(text, l) : first
}
/** An iPhone allows speech only after one that began in a tap. This one is empty. */
const unlock = () => { allowClips(); const e = engine(); if (e && !e.speaking) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; e.speak(u) } }

/** The sentence of one announcement as it was true at `at`, in a language this phone can speak. */
export function sentence(e: SaidLine, texts: Texts, l: Language, at: number, home: Home) {
  const names = home.children.length > 1 ? home.children.filter(c => e.students.includes(c.id)).map(c => c.name).join(', ') : ''
  return spoken(l, e.kind, e.data, at, l === languageNow() ? texts : {}, names)
}

/**
 * Speaks new announcements while the portal is open. It asks only while the voice is on and a bus of one of the children is on its way, every
 * 10 seconds, and at once when a notification arrives. What was spoken is remembered on the phone, so nothing is said twice.
 */
export function useVoice(home: Home | null, watching: boolean) {
  const on = !!home?.notify.voice && voiceWorks(), running = !!home?.children.some(c => c.bus?.running), [waiting, setWaiting] = useState<{ text: string; line: SaidLine } | null>(null), busy = useRef(false), family = useRef(home); family.current = home
  const look = useCallback(async () => {
    if (busy.current || document.hidden || !family.current) return
    busy.current = true
    try {
      const r = await ask<Said>('portal_said'); keepVoice(r); const last = store.get<number>(LAST) ?? 0, top = Math.max(0, ...r.items.map(e => e.id)), l = await voiceLanguage(languageNow())
      if (!l) return
      for (const e of due(r.items, last, serverNow())) {
        const text = family.current && sentence(e, r.language === languageNow() ? r.texts : {}, l, serverNow(), family.current); if (!text) continue
        // written down before it is spoken: a second window of the portal then stays quiet
        if ((store.get<number>(LAST) ?? 0) >= e.id) continue
        store.set(LAST, e.id)
        setWaiting(await tell(text, l, clipsFor(e.kind, e.data, serverNow())) === 'blocked' ? { text, line: e } : null)     // while the browser waits for a tap, the newest one is offered
      }
      if (top > (store.get<number>(LAST) ?? 0)) store.set(LAST, top)
    } catch { /* offline: the next round asks again */ } finally { busy.current = false }
  }, [])
  // a message can also come just before the first position of a trip, so the end of a trip is still heard after "running" is over
  const [until, setUntil] = useState(0); useEffect(() => { if (running) return () => setUntil(Date.now() + 120_000) }, [running])
  const active = on && (running || Date.now() < until)
  useEffect(() => {
    if (!active) return
    void look(); const t = setInterval(look, 10_000), seen = () => { if (!document.hidden) void look() }
    document.addEventListener('visibilitychange', seen)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen) }
  }, [active, look])
  useEffect(() => {
    if (!on) return
    const told = (e: MessageEvent) => { if (e.data?.said) void look() }
    navigator.serviceWorker?.addEventListener('message', told); addEventListener('pointerdown', unlock, { once: true })
    return () => { navigator.serviceWorker?.removeEventListener('message', told); removeEventListener('pointerdown', unlock); hush() }
  }, [on, look])
  // a phone that goes dark goes silent: on the Bus page the screen stays on while the bus is on its way
  useEffect(() => {
    if (!active || !watching) return
    let lock: WakeLockSentinel | null = null, live = true
    const hold = () => { if (!document.hidden) void navigator.wakeLock?.request('screen').then(x => { if (live) lock = x; else void x.release() }, () => undefined) }
    hold(); document.addEventListener('visibilitychange', hold)
    return () => { live = false; document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => undefined) }
  }, [active, watching])
  return { waiting: waiting?.text ?? '', play: () => { const w = waiting; setWaiting(null); allowClips(); if (w) void voiceLanguage(languageNow()).then(l => { if (l) void tell(w.text, l, clipsFor(w.line.kind, w.line.data, serverNow()) ?? clipsFor(w.line.kind, w.line.data, Date.parse(w.line.at))) }) }, drop: () => setWaiting(null) }
}
