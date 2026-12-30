import {create} from 'zustand'
import {floorElevation, levelOf} from '../geometry'
import {useDesign} from '../store'
import type {AssistantCheckpoint, SchoolDesign, Selection} from '../types'
import {startWalk, stopWalk} from '../walkStore'
import {read, report, type Reply} from './commands'
import {inspectCampus, planRest, type PlannedStep} from './inspect'
import {alreadyDone, execute, needsConsent, titleOf, type Op} from './ops'

export interface Offer { label: string; text: string }
export interface Message { id: number; from: 'me' | 'bot'; text: string; at: string; offer?: Offer[]; /** a plan waiting for the person's start */ plan?: string[] }
interface BotState {
  schoolId: string
  messages: Message[]
  /** the bot carries out steps itself, or explains them */
  mode: 'act' | 'guide'
  ask: string | null
  /** planned steps the person has not started yet */
  plan: {steps: PlannedStep[]; instruction: string; wanted?: number} | null
  /** the steps that wait for a yes; steps of the same kind are asked once */
  consent: {steps: number[]; text: string} | null
  working: boolean
  guiding: string | null
}
const KEEP = 60, keyOf = (school: string) => 'acadamix-campus-assistant:' + school
export const useBot = create<BotState>(() => ({schoolId: '', messages: [], mode: 'act', ask: null, plan: null, consent: null, working: false, guiding: null}))
const store = () => { const {schoolId, messages, mode} = useBot.getState(); if (!schoolId) return; try { localStorage.setItem(keyOf(schoolId), JSON.stringify({messages: messages.slice(-KEEP), mode})) } catch { /* private window */ } }
let nextId = Date.now()
const add = (from: 'me' | 'bot', text: string, more: Partial<Message> = {}) => { useBot.setState(s => ({messages: [...s.messages.map(m => m.offer && from === 'me' ? {...m, offer: undefined} : m), {id: nextId++, from, text, at: new Date().toISOString(), ...more}].slice(-KEEP * 2)})); store() }
export const say = (text: string, more?: Partial<Message>) => add('bot', text, more)
const CONTINUE: Offer = {label: 'Continue my campus design', text: 'Continue my campus design'}

/** Opens the conversation of one school. Conversations and designs of other schools are never read. */
export function openSchool(schoolId: string) {
  if (useBot.getState().schoolId === schoolId) return
  halt()
  let kept: {messages?: Message[]; mode?: 'act' | 'guide'} = {}
  try { kept = JSON.parse(localStorage.getItem(keyOf(schoolId)) ?? '{}') as typeof kept } catch { /* damaged: start again */ }
  useBot.setState({schoolId, messages: Array.isArray(kept.messages) ? kept.messages.map(m => ({...m, offer: undefined, plan: undefined})) : [], mode: kept.mode === 'guide' ? 'guide' : 'act', ask: null, plan: null, consent: null, working: false, guiding: null})
}
/** The editor closes: the open steps stay in the design and wait. */
export function leave() { if (useBot.getState().working) { halt(); patch(c => { c.status = 'paused' }) } useBot.setState({schoolId: '', plan: null, consent: null, ask: null}) }
/** First words in an opened panel, from the real state of the design. */
export function greet() {
  const d = useDesign.getState().design, c = d.assistant, left = c?.steps.filter(s => s.status === 'pending').length ?? 0
  if (left && c && c.status !== 'stopped' && !useBot.getState().working && !useBot.getState().messages.slice(-1)[0]?.offer?.some(o => o.text === 'resume' || o.text === 'yes')) { say('Welcome back. I stopped after ' + (c.steps.length - left) + ' of ' + c.steps.length + ' steps. Shall I go on with “' + c.steps.find(s => s.status === 'pending')!.title + '”?', {offer: [{label: 'Resume', text: 'resume'}, {label: 'Stop here', text: 'stop'}]}); return }
  if (!useBot.getState().messages.length && !useBot.getState().working) say('Hello! I help you design this campus. Tell me what to build, or let me continue the work that is left.', {offer: [CONTINUE, {label: 'What is left to do?', text: 'What is left to do?'}, {label: 'What can you do?', text: 'help'}]})
}

const patch = (fn: (c: AssistantCheckpoint, d: SchoolDesign) => void) => useDesign.getState().change(d => { d.assistant ??= {status: 'idle', instruction: '', steps: [], updatedAt: ''}; fn(d.assistant, d); d.assistant.updatedAt = new Date().toISOString() }, {history: false})
const noteWalk = () => { if (useDesign.getState().mode === 'design') patch(c => { c.walked = new Date().toISOString() }) }

// ---------- carrying out steps ----------

let run = 0
/** Ends the loop; the checkpoint stays in the design. */
function halt() { run++; if (useBot.getState().working) useBot.setState({working: false}) }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
class Impossible extends Error {}

/** `steps` become the open work, saved inside the design together with every result. */
function begin(steps: PlannedStep[], instruction: string, wanted?: number) {
  patch(c => { c.status = 'running'; c.instruction = instruction; c.steps = steps.map(s => ({op: s.op, title: s.title, status: 'pending' as const})); if (wanted) c.classrooms = wanted })
  useBot.setState({plan: null, consent: null})
  void work()
}
async function work(agreed: number[] = []) {
  const me = ++run; useBot.setState({working: true, consent: null})
  const st = useDesign.getState(); if (st.walk) stopWalk()
  const started = useDesign.getState().design.assistant?.steps.filter(s => s.status !== 'pending').length ?? 0
  while (me === run) {
    const d = useDesign.getState().design, steps = d.assistant?.steps ?? [], i = steps.findIndex(s => s.status === 'pending'); if (i < 0) break
    if (useDesign.getState().dragging) { await wait(200); continue }
    const op = steps[i].op as Op, reason = agreed.includes(i) || alreadyDone(d, op) ? null : needsConsent(d, op)
    if (reason) {
      const group = [i]
      for (let k = i + 1; k < steps.length && steps[k].status === 'pending' && (steps[k].op as Op).k === op.k; k++) if (!alreadyDone(d, steps[k].op as Op) && needsConsent(d, steps[k].op as Op)) group.push(k)
      const text = group.length === 1 ? reason : 'These ' + group.length + ' steps replace or remove something that is already there:\n' + group.slice(0, 6).map(k => '• ' + steps[k].title).join('\n') + (group.length > 6 ? '\n• and ' + (group.length - 6) + ' more' : '') + '\n'
      patch(c => { c.status = 'waiting' }); useBot.setState({consent: {steps: group, text}, working: false}); run++
      say(text + (group.length === 1 ? ' ' : '') + 'Shall I do it? You can undo it afterwards.', {offer: [{label: 'Yes, do it', text: 'yes'}, {label: 'No, skip it', text: 'no'}]}); return
    }
    if (op.k === 'inspect') { settle(i, 'done'); continue }
    let note: string | undefined, look: Selection | undefined, campus = false
    try {
      // the change and its tick are one step, so neither can be saved or undone without the other
      useDesign.getState().change(x => {
        const s = x.assistant!.steps[i]
        if (alreadyDone(x, op)) { s.status = 'done'; s.note = 'was already there'; return }
        const res = execute(x, op); if (typeof res === 'string') throw new Impossible(res)
        s.status = 'done'; s.note = res.note; note = res.note; look = res.look; campus = !!res.campus
      })
    } catch (e) { settle(i, 'failed', e instanceof Impossible ? e.message : 'Something went wrong with this step.'); if (!(e instanceof Impossible)) console.error(e); continue }
    void note; follow(look, campus)
    await wait(steps.length > 40 ? 160 : steps.length > 3 ? 320 : 60)
  }
  if (me !== run) return
  useBot.setState({working: false}); finish(started)
}
const settle = (i: number, status: 'done' | 'failed' | 'skipped', note?: string) => patch(c => { c.steps[i].status = status; c.steps[i].note = note })
/** Shows the place that just changed. */
function follow(s: Selection | undefined, campus: boolean) {
  const st = useDesign.getState(), d = st.design
  const x = s && (s.kind === 'room' ? d.rooms.find(r => r.id === s.id) : s.kind === 'building' ? d.buildings.find(b => b.id === s.id) : d.objects.find(o => o.id === s.id))
  if (campus || !x) { if (campus && st.level >= 0) st.set({level: -1, selection: [], presetNonce: Date.now()}); return }
  if (s!.kind === 'building') { st.set({level: -1}); return }
  const b = d.buildings.find(k => 'buildingId' in x && k.id === x.buildingId), level = levelOf(d, x as {buildingId?: string; floorId?: string}); if (!b) return
  st.set({level, selection: []}); st.focusOn(b.x, b.z, floorElevation(b, (x as {floorId?: string}).floorId), Math.max(b.width, b.depth) * 0.9)
}
function finish(from: number) {
  const c = useDesign.getState().design.assistant!, mine = c.steps.slice(from), done = mine.filter(s => s.status === 'done'), bad = mine.filter(s => s.status === 'failed'), skipped = mine.filter(s => s.status === 'skipped')
  patch(x => { x.status = 'idle' })
  const whole = c.instruction === CONTINUE.text, once = (l: string[]) => [...new Set(l)].map(x => { const n = l.filter(y => y === x).length; return n > 1 ? x + ' (' + n + ' times)' : x })
  if (!done.length && !bad.length && !whole && (skipped.length || !mine.length)) return
  const line = (s: AssistantCheckpoint['steps'][number]) => s.title + (s.note ? ': ' + s.note : '')
  const list = mine.length <= 6 ? done.map(s => '✓ ' + line(s)).join('\n') : done.length + ' of ' + mine.length + ' steps are done.', p = inspectCampus(useDesign.getState().design), open = p.stages.filter(s => !s.done)
  say([list, bad.length ? 'Not possible:\n' + once(bad.map(s => '• ' + line(s))).join('\n') : '', skipped.length ? 'Left out: ' + skipped.map(s => s.title.toLowerCase()).join(', ') + '.' : '', whole ? open.length === 1 && open[0].id === 'walk' ? 'I checked the campus: no warnings and nothing overlaps. The last step is a walk through your school.' : open.length ? 'Still open: ' + open.map(s => s.title.toLowerCase()).join(', ') + '.' : 'The campus is complete.' : ''].filter(Boolean).join('\n\n') || 'Nothing had to be changed.',
    {offer: whole && open.some(s => s.id === 'walk') ? [{label: 'Start Walk Mode', text: 'Take me inside the school using Walk Mode'}] : [{label: 'Undo the last change', text: 'undo'}]})
}

export function pause(why = 'Paused. Everything done so far stays. Say “resume” when you want me to go on.') {
  if (!useBot.getState().working) return
  halt(); patch(c => { c.status = 'paused' }); say(why, {offer: [{label: 'Resume', text: 'resume'}, {label: 'Stop', text: 'stop'}]})
}
export function resume() {
  const c = useDesign.getState().design.assistant
  if (useBot.getState().plan) { startPlan(); return }
  if (!c?.steps.some(s => s.status === 'pending')) { say('There is no paused work. Say “Continue my campus design” and I look at what is left.', {offer: [CONTINUE]}); return }
  patch(x => { x.status = 'running' }); void work()
}
export function stop() {
  const c = useDesign.getState().design.assistant, left = c?.steps.filter(s => s.status === 'pending').length ?? 0, planned = useBot.getState().plan
  halt(); useBot.setState({plan: null, consent: null, ask: null, guiding: null})
  if (left) patch(x => { x.status = 'stopped'; x.steps.forEach(s => { if (s.status === 'pending') s.status = 'skipped' }) })
  say(left ? 'Stopped. ' + left + ' open step(s) are cancelled, and everything already built stays. You can go on by hand or give me a new instruction.' : planned ? 'The plan is dropped. Nothing was changed.' : 'Nothing is running.')
}
export function startPlan() {
  const p = useBot.getState().plan; if (!p) return
  useBot.setState(s => ({messages: s.messages.map(m => m.plan ? {...m, plan: undefined, offer: undefined} : m)}))
  begin(p.steps, p.instruction, p.wanted)
}
/** Leaves one step out of a plan that has not started. */
export function dropStep(i: number) { useBot.setState(s => s.plan ? {plan: {...s.plan, steps: s.plan.steps.filter((_, k) => k !== i)}} : {}) }
/** A walk through the school is the last piece of work of a campus. */
useDesign.subscribe((s, b) => { if (s.walk && !b.walk && !s.design.assistant?.walked) window.setTimeout(noteWalk, 0) })
/** Someone took a finished step back while the bot was working: stop and let the person look. */
useDesign.subscribe((s, b) => { if (!useBot.getState().working || s.design === b.design || s.past.length >= b.past.length) return; window.setTimeout(() => pause('You pressed Undo, so I paused. Say “resume” to go on.'), 0) })

// ---------- conversation ----------

export function send(text: string) {
  const words = text.trim().slice(0, 1000); if (!words) return
  add('me', /^show#/.test(words) ? 'Show it' : words)
  const st = useDesign.getState(), bot = useBot.getState(), c = {selection: st.selection, level: st.level}
  if (st.mode !== 'design') st.set({mode: 'design', selection: [], tool: 'select', placing: null, benchEdit: false})
  let reply: Reply
  try {
    reply = read(words, st.design, c)
    // an answer to my question completes the sentence it belongs to
    if (bot.ask && (reply.kind === 'say' && !reply.offer?.some(o => o.text === CONTINUE.text) || reply.kind === 'ops' || reply.kind === 'ask') && words.split(/\s+/).length <= 8) { const whole = read(bot.ask.replace('{}', words.replace(/[.!?]+$/, '')), st.design, c); if (whole.kind !== 'say') reply = whole }
  } catch (e) { console.error(e); say('I could not read that. Please say it in a different way.'); return }
  if (reply.kind !== 'ask') useBot.setState({ask: null})
  answer(reply, words)
}
function answer(r: Reply, words: string) {
  const st = useDesign.getState(), bot = useBot.getState()
  if (r.kind === 'say') { say(r.text, {offer: r.offer}); return }
  if (r.kind === 'ask') { useBot.setState({ask: r.retry}); say(r.text, {offer: r.choices?.map(x => ({label: x, text: x}))}); return }
  if (r.kind === 'walk') { const room = st.design.rooms.find(x => x.id === r.roomId); pause('I paused the work while you walk.'); if (!st.design.buildings.length) { say('There is no building to walk through yet.'); return }
    if (room) st.set({level: levelOf(st.design, room), selection: [{kind: 'room', id: room.id}]}); else st.set({level: 0, selection: []})
    say('You are ' + (room ? 'in ' + room.name : 'at the main entrance') + '. Walk with the arrow keys and look around with the mouse. “Exit Walk Mode” brings you back here.'); startWalk(); return }
  if (r.kind === 'show') {
    if (r.target) { const t = r.target, x = t.kind === 'room' ? st.design.rooms.find(k => k.id === t.id) : t.kind === 'building' ? st.design.buildings.find(k => k.id === t.id) : st.design.objects.find(k => k.id === t.id); if (!x) { say('It is not in the design any more.'); return }
      const item = x as {x: number; z: number; width: number; depth: number; buildingId?: string; floorId?: string}, b = st.design.buildings.find(k => k.id === item.buildingId); st.set({level: b ? levelOf(st.design, item) : -1}); st.select(t); st.focusOn(item.x, item.z, floorElevation(b, item.floorId), Math.max(6, item.width, item.depth) * 1.5) } else if (r.level !== undefined) st.set({level: r.level, selection: [], presetNonce: Date.now()})
    say(r.say); return
  }
  if (r.kind === 'control') { control(r.action, r.wanted); return }
  // ----- editor steps -----
  if (bot.working) pause('I paused the current work for your new instruction.')
  const sim = structuredClone(st.design), steps = r.ops.map(op => { const title = titleOf(sim, op); execute(sim, op); return {op, title} })
  if (bot.mode === 'guide') { say('You are in Guide mode, so I do not change the design. These would be the steps:\n' + steps.map(s => '• ' + s.title).join('\n'), {offer: [{label: 'Do it for me', text: 'do it for me'}]}); useBot.setState({plan: {steps, instruction: words}}); return }
  if (r.say) say(r.say)
  if (bot.consent) { const l = bot.consent.steps; say('I leave this out for now: ' + st.design.assistant!.steps[l[0]].title + (l.length > 1 ? ' and ' + (l.length - 1) + ' more' : '') + '.'); l.forEach(i => settle(i, 'skipped', 'not answered')); useBot.setState({consent: null}) }
  const waiting = useDesign.getState().design.assistant?.steps.filter(s => s.status === 'pending') ?? []
  // open work is kept behind the new instruction
  if (waiting.length && st.design.assistant?.status !== 'stopped') { const all = [...steps, ...waiting.map(s => ({op: s.op as Op, title: s.title}))]; begin(all, st.design.assistant!.instruction); return }
  begin(steps, words)
}
function control(action: Extract<Reply, {kind: 'control'}>['action'], wanted?: number) {
  const st = useDesign.getState(), bot = useBot.getState()
  switch (action) {
    case 'yes': if (bot.consent) { const l = bot.consent.steps; patch(c => { c.status = 'running' }); void work(l) } else if (bot.plan) startPlan(); else resume(); return
    case 'no': if (bot.consent) { bot.consent.steps.forEach(i => settle(i, 'skipped')); patch(c => { c.status = 'running' }); say('All right, I leave it as it is.'); void work() } else if (bot.plan || bot.working) stop(); else say('All right.'); return
    case 'pause': if (bot.working) pause(); else say('Nothing is running at the moment.'); return
    case 'resume': resume(); return
    case 'stop': stop(); return
    case 'undo': if (st.past.length) { st.undo(); if (!bot.working) say('The last change is undone.', {offer: [{label: 'Redo', text: 'redo'}]}) } else say('There is nothing to undo.'); return
    case 'redo': if (st.future.length) { st.redo(); say('Done again.') } else say('There is nothing to redo.'); return
    case 'save': window.dispatchEvent(new Event('sd-save')); say('Saving the design now. You see the time at the top when it is saved.'); return
    case 'edit': stopWalk(); say('You are back in Edit Mode.'); return
    case 'clear': useBot.setState({messages: []}); store(); greet(); return
    case 'guide': setMode('guide'); return
    case 'act': { const p = bot.plan; setMode('act', !!p); if (p) startPlan(); return }
    case 'continue': proceed(wanted)
  }
}
export function setMode(mode: 'act' | 'guide', quiet = false) {
  if (mode === 'guide') pause('Paused, because you want to do the next steps yourself.')
  useBot.setState({mode, guiding: null}); store()
  if (quiet) return
  if (mode === 'guide') { say('Guide mode is on. I explain each step and you do it. I watch the design and tell you what comes next.'); guide() } else say('I do the work for you now. I ask first before anything large is deleted or replaced.')
}

/** "Continue my campus design": look at the saved design, show the plan, then carry it out. */
function proceed(wanted?: number) {
  const d = useDesign.getState().design, bot = useBot.getState(), c = d.assistant
  if (bot.working) { say('I am already working on it. The steps are shown above.'); return }
  if (bot.mode === 'guide') { guide(); return }
  if (bot.consent) { say('I am waiting for your answer. ' + bot.consent.text, {offer: [{label: 'Yes, do it', text: 'yes'}, {label: 'No, skip it', text: 'no'}]}); return }
  const need = wanted ?? c?.classrooms
  if (!need && !d.rooms.some(r => r.type === 'classroom')) { useBot.setState({ask: 'continue my campus design with {} classrooms'}); say('No problem! I’ll continue from your last saved progress. The design has no classrooms yet, so I need one answer first: how many classrooms does your school need?', {offer: ['4', '8', '12', '20'].map(x => ({label: x, text: x}))}); return }
  const p = inspectCampus(d, need), finished = p.stages.filter(s => s.done).map(s => s.title.toLowerCase()), {steps, blocked} = planRest(d, need)
  const seen = 'No problem! I’ll continue from your last saved progress. I inspected the campus: ' + p.completed + ' of ' + p.total + ' pieces of work are done.' + (finished.length ? '\nFinished, and I leave it as it is: ' + finished.join(', ') + '.' : '')
  const problems = blocked.length ? '\nThis needs you:\n' + blocked.slice(0, 5).map(x => '• ' + x).join('\n') : ''
  if (!steps.length) { const r = report(d), walk = p.stages.every(s => s.done || s.id === 'walk'); say(walk ? seen + problems + (p.stages.every(s => s.done) ? '\n\nThe campus is complete.' : '\n\nOnly the walk through the school is left.') : seen + problems + '\n\n' + r.text, {offer: walk ? [{label: 'Start Walk Mode', text: 'Take me inside the school using Walk Mode'}] : undefined}); if (need && need !== c?.classrooms) patch(x => { x.classrooms = need }); return }
  const plan = [...steps, {op: {k: 'inspect'} as Op, title: 'Check the whole campus'}]
  useBot.setState({plan: {steps: plan, instruction: CONTINUE.text, wanted: need}})
  say(seen + problems + '\n\nNext: ' + plan[0].title + '. These ' + plan.length + ' steps are left. Take out what you do not want, then start.', {plan: ['open']})
}

/** Guide mode: explains the first open piece of work. */
export function guide() {
  const p = inspectCampus(useDesign.getState().design), s = p.current
  if (!s) { useBot.setState({guiding: null}); say('Every step is finished. Well done!'); return }
  useBot.setState({guiding: s.id})
  const open = s.tasks.filter(t => !t.done)
  say('Step ' + (p.stages.indexOf(s) + 1) + ' of ' + p.stages.length + ': ' + s.title + '\n' + s.how + '\nStill open: ' + open.slice(0, 4).map(t => t.title).join(', ') + (open.length > 4 ? ' and ' + (open.length - 4) + ' more' : '') + '.', {offer: [{label: 'Open it for me', text: 'open#' + s.id}, {label: 'Do it for me', text: 'do#' + s.id}]})
}
/** Does only the shown step, on request. */
export function doStage(id: string) {
  const d = useDesign.getState().design, {steps, blocked} = planRest(d, d.assistant?.classrooms, [id])
  if (!steps.length) { say(blocked.length ? blocked[0] : id === 'building' || id === 'classrooms' ? 'Tell me how many classrooms you need, for example “create 6 classrooms”.' : 'This step needs you. ' + (inspectCampus(d).stages.find(s => s.id === id)?.how ?? '')); return }
  begin(steps, 'One step: ' + id)
}
