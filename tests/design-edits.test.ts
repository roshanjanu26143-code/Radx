// Edits of a school design: unchanged parts keep their identity (so views redraw only what moved), and held arrow keys
// are applied once per frame as one undo step. Run with `npm run test:design`.
import assert from 'node:assert/strict'
import {furnishClassroom, makeBuilding, makeRoom, newDesign} from '../src/features/school-design/defaults'
import {roomFacts, seatsInRoom} from '../src/features/school-design/derived'
import {benchNumbersFor, roomCapacity} from '../src/features/school-design/examSync'
import {flushNudge, nudgeSelection} from '../src/features/school-design/nudge'
import {copyPlain, shareUnchanged} from '../src/features/school-design/share'
import {useDesign} from '../src/features/school-design/store'

const frames: (() => void)[] = []
Object.assign(globalThis, {requestAnimationFrame: (f: () => void) => frames.push(f), cancelAnimationFrame: () => {}})
const nextFrame = () => frames.splice(0).forEach(f => f())
let n = 0
const test = (name: string, fn: () => void) => { fn(); n++; console.log('ok', name) }
const store = () => useDesign.getState()
const reset = () => {
  const d = newDesign('T'), b = makeBuilding(d, 0, 0, 40, 14, 1); d.buildings.push(b)
  ;[-12, 0, 12].forEach((x, i) => { const r = makeRoom(d, b, b.floors[0].id, '10' + i, 'classroom', x, 0, 10, 9); d.rooms.push(r); d.objects.push(...furnishClassroom(r)) })
  store().load(d); store().set({level: 0}); frames.length = 0
  return d
}
const bench = () => store().design.objects.find(o => o.asset === 'bench2')!

test('share: equal data gives back the old object, inputs stay as they were', () => {
  const a = {list: [{id: 'x', v: [1, 2]}, {id: 'y', v: [3]}], gone: undefined as number | undefined}, b = copyPlain(a), text = JSON.stringify(a)
  assert.equal(shareUnchanged(a, b), a)
  b.list[1].v.push(4); const c = shareUnchanged(a, b)
  assert.notEqual(c, a); assert.equal(c.list[0], a.list[0]); assert.deepEqual(c, b); assert.equal(JSON.stringify(a), text)
})
test('share: a missing and an undefined key are different, removed keys are noticed', () => {
  assert.notEqual(shareUnchanged({a: 1, b: 2} as object, {a: 1}), undefined)
  assert.deepEqual(shareUnchanged({a: 1, b: 2} as object, {a: 1}), {a: 1})
  assert.ok('b' in shareUnchanged({a: 1, c: 1} as object, {a: 1, b: undefined}))
})
test('share: items keep their identity after a deletion and a reorder', () => {
  const a = [{id: 'a'}, {id: 'b'}, {id: 'c'}], c = shareUnchanged(a, [{id: 'c'}, {id: 'b'}])
  assert.equal(c[0], a[2]); assert.equal(c[1], a[1]); assert.equal(c.length, 2)
})
test('change: only the edited bench is a new object; an edit without effect is not an undo step', () => {
  const d = reset(), id = bench().id
  store().change(x => { x.objects.find(o => o.id === id)!.x += 1 })
  const now = store().design
  assert.equal(now.objects.filter((o, i) => o !== d.objects[i]).length, 1)
  assert.equal(now.rooms, d.rooms); assert.equal(now.buildings, d.buildings)
  const {revision, past} = store(); store().change(() => {}); assert.equal(store().revision, revision); assert.equal(store().past, past)
})
test('set: values that stay the same do not notify', () => {
  reset(); let calls = 0; const stop = useDesign.subscribe(() => { calls++ })
  store().set({tool: 'select', selection: []}); assert.equal(calls, 0)
  store().set({tool: 'pan'}); assert.equal(calls, 1); stop()
})
test('arrow keys: steps add up per frame, a held key is one undo step', () => {
  reset(); const x = bench().x, z = bench().z; store().select({kind: 'object', id: bench().id})
  let edits = 0; const stop = useDesign.subscribe((s, p) => { if (s.design !== p.design) edits++ })
  nudgeSelection(0.5, 0, false); nudgeSelection(0.5, 0, true); nudgeSelection(0.5, 0, true); assert.equal(edits, 0)
  nextFrame(); assert.equal(edits, 1); assert.equal(bench().x, x + 1.5)
  nudgeSelection(0.5, 0, true); nextFrame(); assert.equal(bench().x, x + 2); assert.equal(store().past.length, 1)
  nudgeSelection(0, 0.5, false); flushNudge(); assert.equal(bench().z, z + 0.5); assert.equal(store().past.length, 2)
  store().undo(); store().undo(); assert.equal(bench().x, x); assert.equal(bench().z, z); stop()
})
test('arrow keys: locked objects stay, rooms carry their furniture', () => {
  reset(); const id = bench().id; store().change(d => { d.objects.find(o => o.id === id)!.locked = true }); store().select({kind: 'object', id})
  const x = bench().x, room = store().design.rooms[0]; nudgeSelection(1, 0, false); flushNudge(); assert.equal(bench().x, x)
  store().select({kind: 'room', id: room.id}); nudgeSelection(1, 0, false); flushNudge(); assert.equal(store().design.rooms[0].x, room.x + 1); assert.equal(bench().x, x + 1)
})
test('room facts agree with the exam rules after edits', () => {
  reset()
  for (let i = 0; i < 4; i++) {
    store().change(d => { const b = d.objects.filter(o => o.asset === 'bench2')[i * 7]; if (i === 1) b.unavailable = true; else if (i === 2) d.objects.splice(d.objects.indexOf(b), 1); else b.z += 1.1 })
    const d = store().design
    d.rooms.forEach(r => { assert.equal(seatsInRoom(d, r), roomCapacity(d, r)); assert.deepEqual([...roomFacts(d, r.id).numbers], [...benchNumbersFor(d, r.id)]) })
  }
})
console.log(n + ' tests passed')
