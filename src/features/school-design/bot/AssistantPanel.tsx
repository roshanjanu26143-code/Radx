import {Bot, Check, ChevronDown, Circle, CircleAlert, Eraser, Hand, History, Loader2, Minus, Pause, Play, Send, SkipForward, Sparkles, Square, Wand2, X} from 'lucide-react'
import {lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type PointerEvent as Drag} from 'react'
import {callAi, type AiStatus} from '../../ai-assistant/api'
import {useDesign} from '../store'
import {useSettledDesign} from '../ui/DesignLists'
import {openToolbox} from '../ui/shelf'
import {startWalk} from '../walkStore'
import {classrooms, inspectCampus} from './inspect'
import {doStage, dropStep, greet, pause, resume, send, setMode, startPlan, stop, useBot, type Offer} from './botStore'
import {benchesIn} from './ops'

const AiChat = lazy(() => import('../../ai-assistant/AiChat'))
const WIDTH = 'acadamix-campus-assistant-width', limit = (w: number) => Math.round(Math.max(290, Math.min(w, 620, window.innerWidth * 0.5)))
const time = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : 'not yet'

/** Opens the place in the editor where a step is done by hand. */
function openStage(id: string) {
  const st = useDesign.getState(), d = st.design
  if (id === 'building') st.set({dialog: {kind: 'building'}})
  else if (id === 'classrooms') st.set({dialog: d.buildings.length ? {kind: 'room', type: 'classroom'} : {kind: 'building'}})
  else if (id === 'benches') { const r = classrooms(d).find(x => !benchesIn(d, x.id).length); if (r) st.set({dialog: {kind: 'benches', roomId: r.id}}); else openToolbox('add', 'furniture') }
  else if (id === 'boundary') { openToolbox('add', 'exterior'); st.set({selection: [], campusPanel: true}) }
  else if (id === 'floors') { openToolbox('add', 'buildings'); if (d.buildings[0]) st.select({kind: 'building', id: d.buildings[0].id}) }
  else if (id === 'exterior') { openToolbox('add', 'exterior'); if (d.buildings[0]) st.select({kind: 'building', id: d.buildings[0].id}) }
  else if (id === 'furniture' || id === 'openings') openToolbox('add', id)
  else if (id === 'grounds') openToolbox('add', 'exterior')
  else if (id === 'inspection') openToolbox('checks')
  else if (id === 'walk') startWalk()
}
function press(o: Offer) {
  const [verb, id] = o.text.split('#')
  if (verb === 'open' && id) openStage(id); else if (verb === 'do' && id) doStage(id); else send(o.text)
}

/** What the campus has and what is missing, counted from the design itself. */
function Tracker() {
  const design = useSettledDesign(), saved = useDesign(s => s.lastSavedAt), p = useMemo(() => inspectCampus(design), [design]), [open, setOpen] = useState(false)
  const c = design.assistant, failed = c?.steps.filter(s => s.status === 'failed') ?? []
  return <section className="sd-bot-track" aria-label="Progress of the campus">
    <button type="button" className="sd-bot-track-head" aria-expanded={open} onClick={() => setOpen(!open)}><b>{p.percent}%</b><span className="sd-bot-bar"><i style={{width: p.percent + '%'}}/></span><span>{p.completed} of {p.total} done</span><ChevronDown size={14} className={open ? 'is-open' : ''}/></button>
    <p>{p.current ? <>Now: <b>{p.current.title}</b>{p.next && <> · Next: {p.next.title}</>}</> : <b>The campus is complete</b>}</p>
    {open && <>
      <dl><div><dt>Total</dt><dd>{p.total}</dd></div><div><dt>Completed</dt><dd>{p.completed}</dd></div><div><dt>Pending</dt><dd>{p.total - p.completed}</dd></div><div><dt>Failed</dt><dd>{failed.length}</dd></div><div><dt>Last saved</dt><dd>{time(saved)}</dd></div></dl>
      <ol>{p.stages.map(s => { const n = s.tasks.filter(t => t.done).length; return <li key={s.id} className={s.done ? 'is-done' : s === p.current ? 'is-now' : ''}><button type="button" title={s.how} onClick={() => openStage(s.id)}>{s.done ? <Check size={13}/> : <Circle size={13}/>}<span>{s.title}</span><small>{n}/{s.tasks.length}</small></button></li> })}</ol>
      {failed.length > 0 && <ul className="sd-bot-failed">{failed.map((s, i) => <li key={i}><CircleAlert size={13}/> {s.title}{s.note && ': ' + s.note}</li>)}</ul>}
    </>}
  </section>
}

/** The steps being carried out, with Pause, Resume and Stop. */
function Run() {
  const c = useDesign(s => s.design.assistant), working = useBot(s => s.working), waiting = useBot(s => !!s.consent), list = useRef<HTMLOListElement>(null)
  const steps = c?.steps ?? [], at = steps.findIndex(s => s.status === 'pending')
  useEffect(() => { list.current?.children[Math.max(0, at)]?.scrollIntoView({block: 'nearest'}) }, [at])
  if (at < 0 || c?.status === 'stopped') return null
  const done = steps.filter(s => s.status !== 'pending').length
  return <section className="sd-bot-run" aria-label="Current work">
    <div className="sd-bot-run-head">{working ? <Loader2 size={14} className="sd-spin"/> : <Pause size={14}/>}<b aria-live="polite">{working ? 'Working' : waiting ? 'Waiting for your answer' : 'Paused'}: {done} of {steps.length}</b><span className="sd-spacer"/>
      {working ? <button type="button" onClick={() => pause()}><Pause size={13}/> Pause</button> : !waiting && <button type="button" onClick={resume}><Play size={13}/> Resume</button>}<button type="button" onClick={stop}><Square size={12}/> Stop</button></div>
    <ol ref={list}>{steps.map((s, i) => <li key={i} className={'is-' + (i === at ? 'now' : s.status)} title={s.note}>{s.status === 'done' ? <Check size={13}/> : s.status === 'failed' ? <CircleAlert size={13}/> : s.status === 'skipped' ? <SkipForward size={13}/> : i === at && working ? <Loader2 size={13} className="sd-spin"/> : <Circle size={13}/>}<span>{s.title}</span></li>)}</ol>
  </section>
}

function Plan() {
  const plan = useBot(s => s.plan); if (!plan) return null
  return <div className="sd-bot-plan"><ol>{plan.steps.map((s, i) => <li key={i}><span>{s.title}</span>{s.op.k !== 'inspect' && <button type="button" aria-label={'Leave out: ' + s.title} title="Leave this step out" onClick={() => dropStep(i)}><X size={12}/></button>}</li>)}</ol>
    <div><button type="button" className="sd-btn is-primary" onClick={startPlan}><Play size={13}/> Start</button><button type="button" className="sd-btn" onClick={stop}>Not now</button></div></div>
}

function Design() {
  const messages = useBot(s => s.messages), mode = useBot(s => s.mode), plan = useBot(s => !!s.plan), working = useBot(s => s.working), [text, setText] = useState(''), end = useRef<HTMLDivElement>(null), [all, setAll] = useState(false)
  const past = useRef(-1), shown = all ? messages : messages.slice(-14)
  useEffect(() => { end.current?.scrollIntoView({block: 'end'}) }, [messages.length, plan])
  const submit = () => { if (!text.trim()) return; send(text); setText(''); past.current = -1 }
  const key = (e: Key<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); return }
    if (e.key === 'ArrowUp' && (!text || past.current >= 0)) { const mine = messages.filter(m => m.from === 'me').reverse(); if (mine[past.current + 1]) { e.preventDefault(); setText(mine[++past.current].text) } }
  }
  return <>
    <div className="sd-bot-mode" role="group" aria-label="How the assistant works"><button type="button" className={mode === 'act' ? 'is-active' : ''} aria-pressed={mode === 'act'} onClick={() => mode !== 'act' && setMode('act')} title="The assistant changes the design"><Wand2 size={13}/> Do it for me</button><button type="button" className={mode === 'guide' ? 'is-active' : ''} aria-pressed={mode === 'guide'} onClick={() => mode !== 'guide' && setMode('guide')} title="The assistant explains, you do it"><Hand size={13}/> Guide me</button></div>
    <Tracker/>
    <div className="sd-bot-log" role="log" aria-label="Conversation">
      {!all && messages.length > shown.length && <button type="button" className="sd-bot-older" onClick={() => setAll(true)}><History size={12}/> Show {messages.length - shown.length} earlier messages</button>}
      {shown.map((m, i) => <div key={m.id} className={'sd-bot-msg is-' + m.from}><p>{m.text}</p>{m.plan && plan && <Plan/>}{m.offer && i === shown.length - 1 && <div className="sd-bot-offers">{m.offer.map(o => <button key={o.label} type="button" onClick={() => press(o)}>{o.label}</button>)}</div>}</div>)}
      <div ref={end}/>
    </div>
    <Run/>
    {!working && !plan && <button type="button" className="sd-bot-continue" onClick={() => send('Continue my campus design')}><Sparkles size={14}/> Continue my campus design</button>}
    <form className="sd-bot-input" onSubmit={e => { e.preventDefault(); submit() }}><textarea rows={2} value={text} maxLength={1000} placeholder="Say what to build, for example “Create five classrooms”" aria-label="Message to the campus assistant" onChange={e => setText(e.target.value)} onKeyDown={key}/><button type="submit" className="sd-btn is-primary" aria-label="Send" disabled={!text.trim()}><Send size={14}/></button></form>
  </>
}

/** The Acadamix assistant inside the campus designer: a floating button, or a panel beside the 3D view that never covers it. */
export default function AssistantPanel({schoolId, schoolName}: {schoolId: string; schoolName: string}) {
  const open = useDesign(s => s.assistant), set = useDesign.getState().set, working = useBot(s => s.working), steps = useDesign(s => s.design.assistant?.steps), [tab, setTab] = useState<'design' | 'school'>('design')
  const [school, setSchool] = useState(false), [width, setWidth] = useState(() => limit(Number(localStorage.getItem(WIDTH)) || 350)), drag = useRef<{x: number; width: number} | null>(null)
  useEffect(() => { let off = false; callAi<AiStatus>('status', schoolId).then(s => { if (!off) setSchool(s.access.allowed) }).catch(() => {}); return () => { off = true } }, [schoolId])
  useEffect(() => { if (open) greet() }, [open])
  if (!open) { const left = steps?.filter(s => s.status === 'pending').length ?? 0
    return <button type="button" className={'sd-bot-fab' + (working ? ' is-working' : '')} onClick={() => set({assistant: true})}>{working ? <Loader2 size={16} className="sd-spin"/> : <Bot size={17}/>}<span>{working ? 'Working: ' + (steps!.length - left) + ' of ' + steps!.length : 'AI Acadamix'}</span></button> }
  const keep = (w: number) => { setWidth(w); try { localStorage.setItem(WIDTH, String(w)) } catch { /* private window */ } }
  const grip = {onPointerDown: (e: Drag<HTMLDivElement>) => { drag.current = {x: e.clientX, width}; e.currentTarget.setPointerCapture(e.pointerId) }, onPointerMove: (e: Drag<HTMLDivElement>) => { if (drag.current) setWidth(limit(drag.current.width + drag.current.x - e.clientX)) }, onPointerUp: () => { if (drag.current) keep(width); drag.current = null }, onPointerCancel: () => { drag.current = null }}
  return <aside className="sd-bot" style={{width}} aria-label="AI Acadamix">
    <div className="sd-bot-grip" role="separator" aria-orientation="vertical" aria-label="Width of the assistant" aria-valuenow={width} aria-valuemin={290} aria-valuemax={620} tabIndex={0} {...grip} onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); keep(limit(width + (e.key === 'ArrowLeft' ? 20 : -20))) } }}/>
    <header><Bot size={17}/><b>AI Acadamix</b><span className="sd-spacer"/>
      {tab === 'design' && <button type="button" title="Clear the conversation" aria-label="Clear the conversation" onClick={() => send('clear the conversation')}><Eraser size={15}/></button>}
      <button type="button" title="Minimise. The work goes on" aria-label="Minimise the assistant" onClick={() => set({assistant: false})}><Minus size={16}/></button>
      <button type="button" title="Close. The work is paused and kept" aria-label="Close the assistant" onClick={() => { pause('Paused, because you closed the assistant. Say “resume” to go on.'); set({assistant: false}) }}><X size={16}/></button></header>
    {school && <div className="sd-bot-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'design'} className={tab === 'design' ? 'is-active' : ''} onClick={() => setTab('design')}>Campus design</button><button type="button" role="tab" aria-selected={tab === 'school'} className={tab === 'school' ? 'is-active' : ''} onClick={() => setTab('school')}>School assistant</button></div>}
    {tab === 'design' ? <Design/> : <div className="sd-bot-school"><Suspense fallback={<div className="sd-loading"><Loader2 size={20} className="sd-spin"/></div>}><AiChat schoolId={schoolId} schoolName={schoolName} mode="panel" onMinimize={() => set({assistant: false})} onClose={() => setTab('design')}/></Suspense></div>}
  </aside>
}
