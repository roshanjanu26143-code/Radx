import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Volume2 } from 'lucide-react'
import { SPOKEN, spoken, STANDARD, type Facts, type Language, type Spoken, type Texts } from '../../../supabase/functions/_shared/parent/messages.ts'
import { supabase } from '../../lib/supabase'
import { region, voiceFor } from '../../parent/voice-rules'
import { clipsFor, hasClips } from '../../parent/clip-rules'
import { hushClips, playClips, type Gender } from '../../parent/clips'
import DetailView from '../common/DetailView'

type Data = { off: string[]; voice: Gender; near_minutes: number; very_near_minutes: number; texts: Record<Language, Texts>; voices: number; parents: number }
type Run = (fn: string, args: Record<string, unknown>, done?: string) => Promise<unknown>
const LANGUAGES: [Language, string][] = [['en', 'English'], ['ta', 'Tamil'], ['te', 'Telugu']]
const FACTS: Record<string, string> = { bus: 'bus', stop: 'stop', minutes: 'minutes left', time: 'time', child: 'child' }
/** The same rule as in the database: a sentence can only use what is known at that moment. */
const allowed = (k: Spoken) => k === 'delayed' ? ['bus', 'minutes', 'child'] : k === 'stop_reached' || k === 'departed' ? ['bus', 'stop', 'time', 'child'] : ['bus', 'stop', 'minutes', 'time', 'child']
const about = (d: Data): Record<Spoken, [string, string]> => ({
  near: ['Bus is approaching', `About ${d.near_minutes} minutes before the stop`], very_near: ['Bus is very near', `About ${d.very_near_minutes} minutes before the stop`], one_minute: ['1 minute away', 'Only when fresh GPS positions confirm it'],
  held_up: ['Held up on the way', 'When the arrival time moves back by more than 3 minutes'], stop_reached: ['Bus has arrived', 'At the stop of the child'], departed: ['Bus has left', 'When the bus leaves the stop of the child'], delayed: ['Late against the timetable', 'Needs planned times for the stops'],
})
const sample = (k: Spoken, d: Data): Facts => ({ bus: 'Bus 7', stop: 'Gandhi Nagar', at: new Date().toISOString(), names: 'Asha', minutes: 12, ...(['stop_reached', 'departed', 'delayed'].includes(k) ? {} : { eta: new Date(Date.now() + (k === 'near' ? d.near_minutes : k === 'very_near' ? d.very_near_minutes : k === 'one_minute' ? 1 : 9) * 60_000).toISOString() }) })

export default function BusAnnouncements({ schoolId, run, error, onBack }: { schoolId: string; run: Run; error: string; onBack: () => void }) {
  const [data, setData] = useState<Data | null>(null), [problem, setProblem] = useState(''), [l, setL] = useState<Language>('en'), [texts, setTexts] = useState<Data['texts'] | null>(null), [off, setOff] = useState<string[]>([]), [who, setWho] = useState<Gender>('female'), [busy, setBusy] = useState(false), [heard, setHeard] = useState('')
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('transport_announcements', { p_school_id: schoolId }); if (e) { setProblem(e.message); return } setData(d as Data); setTexts((d as Data).texts); setOff((d as Data).off); setWho((d as Data).voice); setProblem('') }, [schoolId])
  useEffect(() => { void load() }, [load])
  if (!data || !texts) return <DetailView title="Bus announcements" back="Bus devices" onBack={onBack}>{problem ? <p className="pg-note is-error" role="alert">{problem} <button type="button" className="pg-view" onClick={() => void load()}>Try again</button></p> : <div className="pg-empty">Loading…</div>}</DetailView>
  const info = about(data), set = (k: Spoken, v: string) => setTexts({ ...texts, [l]: { ...texts[l], [k]: v } })
  const wrong = (g: Language, k: Spoken) => {
    const v = texts[g][k]?.trim(); if (!v) return ''
    const bad = [...v.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]).find(x => !allowed(k).includes(x))
    return bad !== undefined ? `{${bad}} cannot be used here.` : !v.includes('{bus}') ? 'Name the bus with {bus}.' : v.length < 5 || v.length > 200 ? 'Use 5 to 200 characters.' : ''
  }
  const mistakes = LANGUAGES.flatMap(([g, name]) => SPOKEN.filter(k => wrong(g, k)).map(k => `${name}, ${info[k][0]}`))
  const listen = async (k: Spoken, text: string, voice = who) => {
    const e = window.speechSynthesis; e?.cancel(); hushClips(); setHeard('')
    // Tamil and Telugu: what most parents hear are the clips that come with the portal
    const clips = hasClips(l) && clipsFor(k, sample(k, data), Date.now())
    if (hasClips(l) && clips && await playClips(l, voice, clips) !== 'failed') { setHeard('This is the ready-made voice. It says “your stop” and keeps to the standard sentence. Your own wording is in the notification, and is spoken where a parent has chosen the voice of the phone.'); return }
    if (!e) { setHeard('This browser cannot speak.'); return }
    const v = voiceFor(l, e.getVoices()), u = new SpeechSynthesisUtterance(text); u.lang = v?.lang ?? region[l]; if (v) u.voice = v; u.rate = .95; e.speak(u)
    if (!v && l !== 'en') setHeard('This computer has no voice for this language.')
  }
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (mistakes.length) return; setBusy(true)
    const changed = Object.fromEntries(LANGUAGES.map(([g]) => [g, Object.fromEntries(SPOKEN.filter(k => (texts[g][k] ?? '') !== (data.texts[g][k] ?? '')).map(k => [k, texts[g][k]?.trim() === STANDARD[g][k] ? '' : texts[g][k] ?? '']))]))
    if (await run('transport_save_announcements', { p: { off, voice: who, texts: changed } }, 'Bus announcements saved.')) await load()
    setBusy(false)
  }
  return <DetailView title="Bus announcements" subtitle={`${data.voices} of ${data.parents} parents have the voice switched on`} back="Bus devices" onBack={onBack}>
    {(error || problem) && <p className="pg-note is-error" role="alert">{error || problem}</p>}
    <p className="pg-hint">Parents get these as notifications. Whoever switches the voice on in the parent portal also hears them, in their own language. Nothing is paid for each announcement.</p>
    <form onSubmit={save}><div className="pg-tabs" role="tablist" aria-label="Language">{LANGUAGES.map(([g, name]) => <button key={g} type="button" role="tab" aria-selected={l === g} onClick={() => setL(g)}>{name}</button>)}</div>
      {hasClips(l) && <fieldset className="td-say"><legend className="sr-only">Voice</legend><b>Voice for Tamil and Telugu</b><p className="pg-hint">All parents of your school hear this voice. English is spoken by the phone of each parent.</p>
        <div className="td-facts">{([['female', 'Female'], ['male', 'Male']] as const).map(([v, name]) => <label key={v} className="td-check"><input type="radio" name="voice" checked={who === v} onChange={() => { setWho(v); void listen('stop_reached', '', v) }}/> <span><b>{name}</b></span></label>)}</div></fieldset>}
      {heard && <p className="pg-hint" role="status">{heard}</p>}
      {SPOKEN.map(k => { const on = !off.includes(k), own = texts[l][k] ?? '', bad = wrong(l, k), text = spoken(l, k, sample(k, data), Date.now(), bad ? {} : { [k]: own || undefined }) ?? ''
        return <fieldset key={k} className={'td-say' + (on ? '' : ' is-off')}><legend className="sr-only">{info[k][0]}</legend>
          <label className="td-check"><input type="checkbox" checked={on} onChange={() => setOff(on ? [...off, k] : off.filter(x => x !== k))}/> <span><b>{info[k][0]}</b><small>{info[k][1]}</small></span></label>
          {on && <><label className="sr-only" htmlFor={'say-' + k}>Sentence</label><textarea id={'say-' + k} className="pg-input" rows={2} maxLength={200} lang={l} value={own || STANDARD[l][k]} aria-invalid={!!bad} onChange={e => set(k, e.target.value)}/>
            <div className="td-facts"><span>Add</span>{allowed(k).map(x => <button key={x} type="button" title={FACTS[x]} onClick={() => set(k, `${(own || STANDARD[l][k]).trimEnd()} {${x}}`)}>{`{${x}}`}</button>)}{own && own !== STANDARD[l][k] && <button type="button" className="pg-view" onClick={() => set(k, '')}>Standard text</button>}</div>
            {bad ? <p className="pg-hint td-bad" role="alert">{bad}</p> : <p className="td-heard"><button type="button" className="secondary-action" onClick={() => void listen(k, text)} aria-label={`Listen: ${info[k][0]}`}><Volume2 size={15}/> Listen</button><span lang={l}>{text}</span></p>}</>}</fieldset> })}
      {mistakes.length > 0 && <p className="pg-note is-warn">Please correct: {mistakes.join('; ')}.</p>}
      <div className="pg-actions"><button className="primary-action" disabled={busy || mistakes.length > 0}>Save</button><button type="button" className="secondary-action" onClick={onBack}>Cancel</button></div></form></DetailView>
}
