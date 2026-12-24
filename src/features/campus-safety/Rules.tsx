import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText, PRIORITY, rpc, type Camera, type Priority, type Rule, type RuleSet, type Zone } from './api'
import { useFrames } from './Live'
import { Note } from './ui'

const GROUPS = { movement: 'People and movement', incident: 'Physical incidents', security: 'Security' }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
type Cat = RuleSet['categories'][number]

/** Detection rules for the whole school, or for one camera when it is given. */
export default function Rules({ schoolId, camera }: { schoolId: string; camera?: Camera }) {
  const [d, setD] = useState<RuleSet | null>(null), [error, setError] = useState(''), [open, setOpen] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(async () => { try { setD(await rpc<RuleSet>('safety_rules', { p_school_id: schoolId, p_camera_id: camera?.id ?? null })) } catch (e) { setError(errorText(e)) } }, [schoolId, camera?.id])
  useEffect(() => { void load() }, [load])
  const save = async (c: Cat, rule: Partial<Rule> | null) => { setBusy(true); setError(''); try { await rpc('safety_save_rule', { p_school_id: schoolId, p_camera_id: camera?.id ?? null, p_category: c.key, p_rule: rule }); await load(); return true } catch (e) { setError(errorText(e)); return false } finally { setBusy(false) } }
  if (!d) return <div className="cs-empty" role="status">{error || 'Loading…'}</div>
  return <div className="cs-stack">{error && <Note tone="bad">{error}</Note>}
    {camera && <Zones schoolId={schoolId} camera={camera} zones={d.zones} onSaved={load}/>}
    {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map(g => <section key={g}><h3>{GROUPS[g]}</h3>{d.categories.filter(c => c.group === g).map(c => <div className="cs-rule" key={c.key}>
      <div className="cs-spread"><label className="cs-check"><input type="checkbox" checked={c.rule.is_enabled && c.in_plan} disabled={busy || !c.in_plan} onChange={e => void save(c, { is_enabled: e.target.checked })}/><span>{c.name}<small>{c.description}</small></span></label>
        <div className="cs-row" style={{ justifyContent: 'flex-end' }}>{!c.in_plan ? <span className="cs-tag">Not in your plan</span> : c.maturity === 'needs_model' ? <span className="cs-tag warn">Needs a separate model</span> : c.maturity === 'experimental' && <span className="cs-tag warn">Early version</span>}{camera && c.rule.source === 'camera' && <span className="cs-tag">Own setting</span>}{c.in_plan && <button type="button" className="cs-btn" aria-expanded={open === c.key} onClick={() => setOpen(open === c.key ? '' : c.key)}>Settings</button>}</div></div>
      {!c.supported && c.in_plan && c.rule.is_enabled && <p className="cs-small cs-muted" style={{ margin: 0 }}>Your gateway does not have a model for this yet, so no alerts will come from it.</p>}
      {open === c.key && <RuleForm key={JSON.stringify(c.rule)} c={c} groups={d.groups} busy={busy} onSave={async r => { if (await save(c, r)) setOpen('') }} onReset={c.rule.source === (camera ? 'camera' : 'school') ? () => void save(c, null) : undefined}/>}
    </div>)}</section>)}
    <Note>“Early version” detections are estimates. They miss some incidents and raise false alerts, so try them with your own cameras before you rely on them. Smoke and fire detection never replaces a fire alarm.</Note>
  </div>
}

function RuleForm({ c, groups, busy, onSave, onReset }: { c: Cat; groups: { id: string; name: string }[]; busy: boolean; onSave: (r: Partial<Rule>) => void; onReset?: () => void }) {
  const [r, setR] = useState(c.rule), set = (p: Partial<Rule>) => setR({ ...r, ...p })
  const num = (label: string, key: 'persist_seconds' | 'cooldown_seconds' | 'threshold', max: number, hint: string) => <label className="cs-field">{label}<input type="number" min={key === 'threshold' ? 1 : 0} max={max} value={r[key] ?? ''} onChange={e => set({ [key]: Number(e.target.value) })}/><small>{hint}</small></label>
  return <form onSubmit={e => { e.preventDefault(); onSave({ priority: r.priority, min_confidence: r.min_confidence, persist_seconds: r.persist_seconds, cooldown_seconds: r.cooldown_seconds, threshold: r.threshold, active_from: r.active_from, active_until: r.active_until, active_days: r.active_days, group_id: r.group_id }) }}><div className="cs-form">
    <label className="cs-field">Priority<select value={r.priority} onChange={e => set({ priority: e.target.value as Priority })}>{(Object.keys(PRIORITY) as Priority[]).map(p => <option key={p} value={p}>{PRIORITY[p]}</option>)}</select></label>
    <label className="cs-field">Only alert when at least {Math.round(r.min_confidence * 100)}% sure<input type="range" min={0.3} max={0.95} step={0.05} value={r.min_confidence} onChange={e => set({ min_confidence: Number(e.target.value) })}/><small>Lower finds more, with more false alerts.</small></label>
    {num('Must last (seconds)', 'persist_seconds', 3600, 'Shorter events are ignored.')}{num('Quiet time after an alert (seconds)', 'cooldown_seconds', 86400, 'The same thing on the same camera is added to the open incident.')}
    {c.uses_threshold && num('Number of people', 'threshold', 1000, 'Alert from this many.')}
    <label className="cs-field">Also alert this group<select value={r.group_id ?? ''} onChange={e => set({ group_id: e.target.value || null })}><option value="">Only the usual groups</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
    <label className="cs-field">Active from<input type="time" value={r.active_from?.slice(0, 5) ?? ''} onChange={e => set({ active_from: e.target.value || null })}/><small>Leave both empty for the whole day.</small></label><label className="cs-field">Active until<input type="time" value={r.active_until?.slice(0, 5) ?? ''} onChange={e => set({ active_until: e.target.value || null })}/><small>Can go past midnight.</small></label>
    <fieldset className="cs-field cs-wide" style={{ border: 0, padding: 0, margin: 0 }}><legend>Days</legend><div className="cs-row">{DAYS.map((d, n) => <label key={d} className="cs-check"><input type="checkbox" checked={r.active_days.includes(n)} onChange={e => set({ active_days: e.target.checked ? [...r.active_days, n].sort() : r.active_days.filter(x => x !== n) })}/><span>{d}</span></label>)}</div></fieldset>
  </div><div className="cs-row" style={{ marginTop: 12 }}><button className="cs-btn is-solid" disabled={busy || !r.active_days.length}>Save</button>{onReset && <button type="button" className="cs-btn" disabled={busy} onClick={onReset}>Use the {c.rule.source === 'camera' ? 'school setting' : 'standard setting'}</button>}</div></form>
}

function Zones({ schoolId, camera, zones, onSaved }: { schoolId: string; camera: Camera; zones: Zone[]; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<Zone | null>(null), [error, setError] = useState(''), box = useRef<HTMLDivElement>(null)
  const { frames } = useFrames(schoolId, camera.can_view && camera.status === 'online' ? [camera.id] : []), picture = frames[camera.id]?.src
  const save = async (z: Zone & { remove?: boolean }) => { setError(''); try { await rpc('safety_save_zone', { p_school_id: schoolId, p_camera_id: camera.id, p_zone: z }); setDraft(null); await onSaved() } catch (e) { setError(errorText(e)) } }
  const add = (e: React.PointerEvent) => { if (!draft || !box.current) return; const r = box.current.getBoundingClientRect(), c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000; setDraft({ ...draft, polygon: [...draft.polygon, [c((e.clientX - r.left) / r.width), c((e.clientY - r.top) / r.height)]] }) }
  const shape = (z: Zone, key: string) => <polygon key={key} points={z.polygon.map(p => p.join()).join(' ')} fill={z.kind === 'restricted' ? '#DC2626' : '#94A3B8'} fillOpacity={0.28} stroke={z.kind === 'restricted' ? '#EF4444' : '#CBD5E1'} strokeWidth={2} vectorEffect="non-scaling-stroke"/>
  return <section><h3>Zones in the picture</h3><p className="cs-muted">Draw a restricted zone where nobody should stand, or a zone to ignore, such as a road outside the gate.</p>
    <div className="cs-zone" ref={box} onPointerDown={add} style={draft ? undefined : { cursor: 'default' }}>{picture ? <img src={picture} alt="Current camera picture" draggable={false}/> : <div className="cs-feed-msg" style={{ position: 'absolute', inset: 0, placeContent: 'center' }}>No live picture. You can still draw on the empty frame.</div>}
      <svg viewBox="0 0 1 1" preserveAspectRatio="none">{zones.filter(z => z.id !== draft?.id).map((z, i) => shape(z, z.id ?? String(i)))}{draft && (draft.polygon.length > 2 ? shape(draft, 'draft') : <polyline points={draft.polygon.map(p => p.join()).join(' ')} fill="none" stroke="#FF9505" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}</svg></div>
    {draft ? <div className="cs-stack" style={{ marginTop: 10 }}><p style={{ margin: 0 }} role="status">Click the corners in the picture ({draft.polygon.length} so far, at least 3).</p><div className="cs-form"><label className="cs-field">Name<input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} maxLength={60}/></label><label className="cs-field">Kind<select value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value as Zone['kind'] })}><option value="restricted">Restricted area</option><option value="ignore">Ignore this area</option></select></label></div>
      <div className="cs-row"><button type="button" className="cs-btn is-solid" disabled={draft.polygon.length < 3 || !draft.name.trim()} onClick={() => void save(draft)}>Save zone</button><button type="button" className="cs-btn" disabled={!draft.polygon.length} onClick={() => setDraft({ ...draft, polygon: draft.polygon.slice(0, -1) })}>Remove last corner</button><button type="button" className="cs-btn" onClick={() => setDraft(null)}>Cancel</button></div></div>
      : <div className="cs-row" style={{ marginTop: 10 }}><button type="button" className="cs-btn" onClick={() => setDraft({ name: '', kind: 'restricted', polygon: [] })}>Draw a zone</button>{zones.map(z => <span key={z.id} className="cs-tag">{z.name} ({z.kind === 'restricted' ? 'restricted' : 'ignored'}) <button type="button" className="cs-link" onClick={() => void save({ ...z, remove: true })}>Remove</button></span>)}</div>}
    {error && <Note tone="bad">{error}</Note>}</section>
}
