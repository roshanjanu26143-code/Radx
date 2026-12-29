import {useDesign} from '../src/features/school-design/store'
import assert from 'node:assert/strict'
import {newDesign} from '../src/features/school-design/defaults'
import {read, type Reply} from '../src/features/school-design/bot/commands'
import {alreadyDone, benchesIn, execute, needsConsent, overlaps, type Op} from '../src/features/school-design/bot/ops'
import {inspectCampus, planRest} from '../src/features/school-design/bot/inspect'
import {validateDesign} from '../src/features/school-design/validation'
import type {SchoolDesign} from '../src/features/school-design/types'

let passed = 0, failed = 0
const test = (name: string, fn: () => void) => { try { fn(); passed++; console.log('ok ' + name) } catch (e) { failed++; console.log('FAILED ' + name + '\n   ' + String((e as Error).stack).split('\n').slice(0, 5).join('\n   ')) } }
const ctx = {selection: [], level: 0}
const ops = (r: Reply): Op[] => { assert.equal(r.kind, 'ops', JSON.stringify(r).slice(0, 300)); return (r as {ops: Op[]}).ops }
const say = (d: SchoolDesign, text: string) => { const list = ops(read(text, d, ctx)); for (const o of list) { const r = execute(d, o); assert.equal(typeof r, 'object', text + ' -> ' + String(r)) } return list }
const clean = (d: SchoolDesign) => validateDesign(d).filter(w => w.level !== 'info').map(w => w.message)
const school = () => { const d = newDesign('Test'); say(d, 'Create a building with 2 floors 60 by 20'); return d }
const started = performance.now()

test('every example command of the brief is understood and changes the real design', () => {
  const d = school()
  say(d, 'Create five classrooms.'); assert.equal(d.rooms.length, 5)
  say(d, 'Add 20 wooden benches to Room 101.'); const r = d.rooms.find(x => x.number === '101')!
  assert.equal(benchesIn(d, r.id).length, 20); assert.equal(benchesIn(d, r.id).reduce((n, b) => n + b.seats!, 0), 40); assert.equal(benchesIn(d, r.id)[0].asset, 'bench_wood')
  say(d, 'Arrange four students per bench.'); assert.ok(benchesIn(d, r.id).length > 5); assert.ok(benchesIn(d, r.id).every(b => b.seats === 4))
  say(d, 'Make the building exterior modern.'); assert.equal(d.buildings[0].windows?.model, 'ribbon')
  say(d, 'Change the building colour to white and orange.'); assert.equal(d.buildings[0].color, '#F7F6F1'); assert.equal(d.buildings[0].base?.color, '#EE8434')
  assert.equal(read('Continue the remaining campus work.', d, ctx).kind, 'control')
  assert.match((read('Check whether any classroom is missing furniture.', d, ctx) as {text: string}).text, /4 of 5|5 of 5/)
  assert.match((read('Inspect the campus for overlapping objects.', d, ctx) as {text: string}).text, /Nothing overlaps/)
  assert.equal(read('Take me inside the school using Walk Mode.', d, ctx).kind, 'walk')
  assert.deepEqual(clean(d), [])
})
test('windows go to the first-floor classrooms only', () => {
  const d = school(); say(d, 'create 2 classrooms on the first floor and create a library on the ground floor')
  d.objects = d.objects.filter(o => !o.asset.startsWith('window'))
  const list = say(d, 'Add windows to the first-floor classrooms.'); assert.equal(list.length, 2)
  assert.ok(d.objects.filter(o => o.asset === 'window').every(o => d.rooms.find(r => r.id === o.roomId)!.type === 'classroom'))
})
test('the long sentence of the brief starts the remaining work', () => {
  const r = read("I'm tired. Please continue building my school campus from where I stopped and complete the remaining work.", school(), ctx)
  assert.deepEqual(r, {kind: 'control', action: 'continue', wanted: undefined})
})
test('one clear question when something essential is missing, and the answer completes the sentence', () => {
  const d = school(); say(d, 'create 3 classrooms')
  const q = read('Add benches', d, ctx); assert.equal(q.kind, 'ask')
  const a = read((q as {retry: string}).retry.replace('{}', 'Classroom 102'), d, ctx); assert.equal(a.kind, 'ask'); assert.match((a as {text: string}).text, /How many/)
  const b = say(d, (a as {retry: string}).retry.replace('{}', '15')); assert.equal(b.length, 1); assert.equal(benchesIn(d, d.rooms.find(r => r.number === '102')!.id).length, 15)
})
test('several instructions in one message build on each other', () => {
  const d = newDesign('T'); const r = say(d, 'Create a U-shaped building with 2 floors. Create four classrooms and then add 12 modern benches to each')
  assert.equal(d.buildings[0].shape, 'U'); assert.equal(d.rooms.length, 4); assert.ok(d.rooms.every(x => benchesIn(d, x.id).length === 12)); assert.ok(r.length >= 9)
})
test('mixed rooms, furniture, trees, sizes, names', () => {
  const d = school(); say(d, 'Add a library, a computer lab and two washrooms'); assert.deepEqual(d.rooms.map(r => r.type).sort(), ['computer_lab', 'library', 'washroom', 'washroom'])
  say(d, 'add a staff room and a sports court'); assert.ok(d.rooms.some(r => r.type === 'staff_room')); say(d, 'create a classroom'); const c = d.rooms.find(r => r.type === 'classroom')!
  say(d, 'put 2 cupboards in ' + c.name); assert.equal(d.objects.filter(o => o.asset === 'cupboard' && o.roomId === c.id).length, 2)
  say(d, 'Plant 3 trees'); assert.equal(d.objects.filter(o => o.asset === 'tree').length, 3)
  say(d, 'rename ' + c.name + ' to Class 5 A'); assert.equal(c.name, 'Class 5 A')
  say(d, 'add a playground, parking and a garden'); for (const a of ['playground', 'parking', 'garden']) assert.ok(d.objects.some(o => o.asset === a), a)
  say(d, 'give the building a sloped roof'); assert.equal(d.buildings[0].roofType, 'gable')
  say(d, 'Make the land 200 by 150'); assert.equal(d.campus.width, 200)
  assert.deepEqual(overlaps(d).map(x => x.text), [])
})
test('large changes need consent, routine ones do not', () => {
  const d = school(); say(d, 'create 2 classrooms'); say(d, 'add 10 benches to room 101')
  for (const text of ['delete the building', 'delete room 101', 'remove the benches from room 101', 'remove the first floor', 'make the building L-shaped', 'add 12 benches to room 101']) assert.ok(needsConsent(d, ops(read(text, d, ctx))[0]), text)
  for (const text of ['create a library', 'add 12 benches to room 102', 'add a playground']) assert.equal(needsConsent(d, ops(read(text, d, ctx))[0]), null, text)
})
test('what cannot work says why and leaves the design as it was', () => {
  const d = school(); say(d, 'create a classroom'); const before = JSON.stringify(d)
  const r = execute(d, ops(read('add 60 wooden benches to room 101', d, ctx))[0]); assert.match(String(r), /Only \d+ of 60 benches fit/); assert.equal(JSON.stringify(d), before)
  assert.match((read('add benches to room 999', d, ctx) as {text: string}).text, /no room 999/)
  assert.match((read('what is the weather in paris', d, ctx) as {text: string}).text, /did not understand/)
})
test('continue: an empty campus is finished from the boundary to the lights, without warnings', () => {
  const d = newDesign('T'), {steps, blocked} = planRest(d, 8); assert.deepEqual(blocked, []); assert.ok(steps.length > 30)
  for (const s of steps) { const r = execute(d, s.op); assert.equal(typeof r, 'object', s.title + ' -> ' + String(r)) }
  const p = inspectCampus(d, 8); assert.deepEqual(p.stages.filter(s => !s.done).map(s => s.id), ['walk'], JSON.stringify(p.stages.filter(s => !s.done).map(s => s.tasks.filter(t => !t.done).map(t => t.title))) + clean(d).join() + overlaps(d).map(x => x.text).join())
  assert.equal(d.rooms.filter(r => r.type === 'classroom').length, 8)
  assert.ok(d.rooms.filter(r => r.type === 'classroom').every(r => benchesIn(d, r.id).length === 20))
  assert.equal(planRest(d, 8).steps.length, 0)
})
test('continue: finished work is kept and only the missing part is planned', () => {
  const d = school(); say(d, 'create 3 classrooms'); say(d, 'add 15 modern benches to room 101'); const mine = JSON.stringify(d.objects.filter(o => o.roomId === d.rooms[0].id)), rooms = d.rooms.map(r => r.id)
  const {steps} = planRest(d); assert.ok(!steps.some(s => s.op.k === 'building')); assert.ok(!steps.some(s => s.op.k === 'room' && s.op.type === 'classroom')); assert.ok(!steps.some(s => s.op.k === 'benches' && s.op.id === d.rooms[0].id))
  assert.ok(steps.filter(s => s.op.k === 'benches').every(s => (s.op as {model: string}).model === 'modern'), 'new rooms match the benches in use')
  for (const s of steps) execute(d, s.op)
  assert.ok(rooms.every(id => d.rooms.some(r => r.id === id))); const after = d.objects.filter(o => o.roomId === rooms[0]); assert.ok(JSON.parse(mine).every((o: {id: string}) => after.some(x => x.id === o.id)))
})
test('a step that was done before is recognised', () => {
  const d = newDesign('T'), {steps} = planRest(d, 2); for (const s of steps) execute(d, s.op)
  for (const s of steps) if (['building', 'room', 'benches', 'boundary'].includes(s.op.k)) assert.ok(alreadyDone(d, s.op), s.title)
})
test('a small campus and a large school', () => {
  const small = newDesign('S'); small.campus.width = 60; small.campus.depth = 50; const a = planRest(small, 4); for (const s of a.steps) execute(small, s.op); assert.equal(small.rooms.filter(r => r.type === 'classroom').length, 4); assert.deepEqual(clean(small), [])
  const big = newDesign('B'); big.campus.width = 300; big.campus.depth = 240; const b = planRest(big, 40); for (const s of b.steps) execute(big, s.op); assert.equal(big.rooms.filter(r => r.type === 'classroom').length, 40, b.blocked.join('; ')); assert.deepEqual(clean(big), [])
})
test('rooms bring what they need: a building, more floors, and one measure is enough to resize', () => {
  const empty = newDesign('E'); say(empty, 'Create five classrooms.'); assert.equal(empty.buildings.length, 1); assert.equal(empty.rooms.length, 5)
  const w = newDesign('W'); say(w, 'create a building with 2 floors and 8 classrooms and a library'); assert.equal(w.buildings.length, 1); assert.equal(w.buildings[0].floors.length, 2); assert.equal(w.rooms.length, 9); assert.deepEqual(clean(w), [])
  const u = newDesign('U'); say(u, 'Create a U-shaped building 60 by 44 with 2 floors and 10 classrooms and a library'); assert.deepEqual([u.buildings.length, u.buildings[0].shape, u.buildings[0].width, u.buildings[0].floors.length, u.rooms.length], [1, 'U', 60, 2, 11])
  const f = newDesign('F'); say(f, 'create a building'); const r = read('create 14 classrooms', f, ctx) as {ops: Op[]; say?: string}; assert.ok(r.ops.some(o => o.k === 'addFloor')); assert.match(r.say!, /add a floor/); for (const o of r.ops) execute(f, o); assert.equal(f.rooms.length, 14); assert.deepEqual(clean(f), [])
  const o = ops(read('make the building 60 m long', f, ctx))[0] as {k: string; width: number; depth: number}; assert.deepEqual([o.k, o.width, o.depth], ['resizeBuilding', 60, f.buildings[0].depth])
  assert.equal(read('make the building bigger', f, ctx).kind, 'ask')
  assert.match((read('show me the marks of the students', f, ctx) as {text: string}).text, /only work with the campus/)
})
test('undo takes a step back for good and never reopens it', () => {
  const st = useDesign.getState, d = newDesign('U'); st().load(d)
  st().change(x => { x.assistant = {status: 'running', instruction: 'a', steps: [{op: {k: 'road'}, title: 'one', status: 'pending'}, {op: {k: 'road'}, title: 'two', status: 'pending'}], updatedAt: ''} }, {history: false})
  for (const i of [0, 1]) st().change(x => { x.assistant!.steps[i].status = 'done'; x.campus.width += 10 })
  const wide = st().design.campus.width; st().undo(); assert.equal(st().design.campus.width, wide - 10); assert.deepEqual(st().design.assistant!.steps.map(s => s.status), ['done', 'skipped'])
  st().redo(); assert.equal(st().design.campus.width, wide); assert.deepEqual(st().design.assistant!.steps.map(s => s.status), ['done', 'done'])
})
console.log(passed + ' tests passed' + (failed ? ', ' + failed + ' failed' : '') + ' in ' + Math.round(performance.now() - started) + ' ms'); if (failed) process.exit(1)
