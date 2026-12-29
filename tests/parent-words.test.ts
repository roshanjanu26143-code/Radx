// Every sentence of the parent portal must exist in Tamil and Telugu, messages of the server included.  npm run test:parent
import { readdirSync, readFileSync } from 'node:fs'
import { ta } from '../src/parent/ta'
import { te } from '../src/parent/te'
import { say, SPOKEN, spoken, STANDARD, type Language } from '../supabase/functions/_shared/parent/messages'
import { due, voiceFor } from '../src/parent/voice-rules'
import { busClips, clipsFor } from '../src/parent/clip-rules'
import { summary, type Exam, type Paper } from '../src/parent/results'

let bad = 0
const ok = (v: boolean, what: string) => { if (!v) { bad++; console.log('FAIL', what) } }
const read = (f: string) => readFileSync(f, 'utf8'), all = (s: string, r: RegExp) => [...s.matchAll(r)].map(m => m[1] ?? m[2])
const words = new Set<string>()
for (const f of readdirSync('src/parent')) if (/\.tsx?$/.test(f) && !/^t[ae]\.ts$/.test(f)) {
  const s = read('src/parent/' + f)
  for (const x of all(s, /\bt\((?:[^()'"]*\? )?'((?:[^'\\]|\\.)+)'/g)) words.add(x.replace(/\\'/g, "'"))
  for (const x of all(s, /\bt\([^()'"]*\? '[^']+' : '([^']+)'/g)) words.add(x)
  for (const x of all(s, /(?:setProblem|new Error)\([^'()]*'([^']+\.)'/g)) words.add(x)
  for (const x of all(s, /new Error\([^'()]*\([^'()]*\) \? '[^']+' : '([^']+)'/g)) words.add(x)
}
// the update notice, shared with the bus phone, which shows it in English
const notice = read('src/transport2/shared/UpdateNotice.tsx')
for (const x of all(notice, /\bt\((?:[^()'"]*\? )?'((?:[^'\\]|\\.)+)'/g)) words.add(x)
for (const x of all(notice, /\bt\([^()'"]*\? '[^']+' : '([^']+)'/g)) words.add(x)
for (const x of all(notice, /\w+: '([A-Z][^']+)'/g)) words.add(x)
words.add("What's New"); words.delete('offline'); words.delete('Asia/Kolkata')
for (const x of ['Home', 'Bus', 'Report', 'Account', 'Pass', 'Fail', 'So far', 'Active', 'Male', 'Female', 'Morning', 'Afternoon', 'Special morning class', 'Special evening class', 'This is not the parent portal code of a school.', 'It was not confirmed on the phone, so nothing has changed.']) words.add(x)
for (const x of all(read('src/transport2/shared/Scanner.tsx'), /'([A-Z][^']+\.)'/g)) words.add(x)
for (const x of ['Camera view', 'Choose a picture instead', 'Hold the phone so that the code fills the frame.']) words.add(x)
for (const x of all(read('src/transport2/shared/api.ts'), /'([A-Z][^']+\.)'/g)) words.add(x)
// what the server says to parents: in the migration of the portal, and in the parent part of the edge function
for (const x of all(read('supabase/migrations/20270103090000_parent_portal_2.sql'), /tp_fail\(\d+, '([^']+)'\)|"?error"?'?[:,] ?["']([^"']+)["']/g)) words.add(x)
// the group selection: what the database answers when a choice cannot be taken
for (const x of all(read('supabase/migrations/20270107090100_academic_year_promotion.sql'), /tp_fail\(\d+, '([^']+)'\)/g)) words.add(x)
for (const x of ['This group cannot be chosen', 'The group is approved already. Ask the school office for a change.']) words.add(x)
// without the road for the bus driver: that page is in English, and no parent gets its messages
const edge = read('supabase/functions/transport-api/index.ts').replace(/case "device_road"[^]*?(?=case "parent_home")/, ''); for (const x of all(edge, /new Refused\(\d+, "([^"]+)"\)|error: "([^"]+)"/g)) if (!/Forbidden|Unknown action|Method not|too large|cannot be read/.test(x)) words.add(x)

const holes = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join()
for (const [name, dict] of Object.entries({ ta, te })) {
  for (const w of words) { ok(!!dict[w], `${name} is missing: ${w}`); if (dict[w]) ok(holes(dict[w]) === holes(w), `${name} has other places to fill: ${w}`) }
  for (const w of Object.keys(dict)) ok(words.has(w), `${name} has a sentence nobody uses: ${w}`)
}
const facts = { bus: 'Bus 7', at: '2027-01-04T02:16:00Z', stop: 'Gandhi Nagar', eta: '2027-01-04T02:20:00Z', minutes: 12, exam: 'Half Yearly', names: 'Asha' }
for (const l of ['en', 'ta', 'te'] as Language[]) for (const direction of ['morning', 'evening'] as const) for (const k of ['trip_started', 'near', 'very_near', 'one_minute', 'held_up', 'departed', 'stop_reached', 'delayed', 'trip_completed', 'results']) { const m = say(l, k, { ...facts, direction }); ok(!!m && !/undefined|null/.test(m.title + m.body), `${l} ${k}`) }
ok(say('en', 'near', { bus: 'Bus 7', at: facts.at }) === null, 'nothing is said without the facts')

// the voice: whole sentences in every language, minutes from the arrival time, and nothing without the facts
const at = Date.parse(facts.at)
for (const l of ['en', 'ta', 'te'] as Language[]) for (const k of SPOKEN) { const m = spoken(l, k, facts, at); ok(!!m && !/[{}]|undefined|null/.test(m) && /7/.test(m), `voice ${l} ${k}: ${m}`); ok(/\{bus\}/.test(STANDARD[l][k]), `voice ${l} ${k} names the bus`) }
ok(spoken('en', 'near', facts, at) === 'Bus 7 will reach Gandhi Nagar in about 4 minutes.', 'the true minutes are said, not the name of the step')
ok(spoken('en', 'one_minute', facts, at + 200_000) === 'Bus 7 will reach Gandhi Nagar in about 1 minute.', 'one minute')
ok(spoken('en', 'near', facts, at + 400_000) === null && spoken('en', 'near', { ...facts, eta: undefined }, at) === null, 'nothing is said without an arrival time, or after it')
ok(spoken('en', 'stop_reached', { ...facts, stop: undefined }, at) === null, 'nor without the stop')
ok(spoken('en', 'stop_reached', facts, at, {}, 'Asha') === 'Asha. Bus 7 has arrived at Gandhi Nagar.', 'the child is named first')
ok(spoken('en', 'stop_reached', facts, at, { stop_reached: '{child}: {bus} is here' }, 'Asha') === 'Asha: Bus 7 is here', 'the wording of the school')
ok(spoken('en', 'near', facts, at, { near: '{bus} at {child}, {nothing}' }) === 'Bus 7 will reach Gandhi Nagar in about 4 minutes.', 'a wording that cannot be filled is not used')
const line = (id: number, kind: string, ago = 5, trip = 'a') => ({ id, trip, kind, title: '', body: '', data: facts, at: new Date(at - ago * 1000).toISOString(), students: ['1'] }), ids = (x: { id: number }[]) => x.map(e => e.id).join()
ok(ids(due([line(3, 'one_minute'), line(2, 'very_near'), line(1, 'near')], 0, at)) === '3', 'only the newest step is said')
ok(ids(due([line(3, 'departed'), line(2, 'stop_reached'), line(1, 'near')], 0, at)) === '2,3', 'no step after the bus has arrived')
ok(ids(due([line(2, 'near', 5, 'b'), line(1, 'near')], 0, at)) === '1,2', 'two children on two buses are both heard')
ok(ids(due([line(2, 'near'), line(1, 'delayed', 400)], 0, at)) === '2' && ids(due([line(2, 'near')], 2, at)) === '', 'nothing old and nothing twice')
const v = (lang: string, localService: boolean) => ({ lang, localService, name: lang + localService }) as SpeechSynthesisVoice, some = [v('en-US', true), v('ta-IN', false), v('ta_IN', true), v('en-IN', true)]
ok(voiceFor('ta', some) === some[2] && voiceFor('en', some) === some[3] && !voiceFor('te', some), 'the installed Indian voice comes first')

// results
const paper = (o: Partial<Paper>): Paper => ({ id: 'x', subject: 'Maths', date: '', max: 100, pass: 35, ready: true, mark: 80, absent: false, missing: false, remark: null, ...o }), exam = (papers: Paper[]) => summary({ papers } as Exam)
let s = exam([paper({}), paper({ mark: 61 })]); ok(s.complete && s.got === 141 && s.percent === 70.5 && s.grade === 'B1' && s.status === 'Pass', 'a complete result')
s = exam([paper({}), paper({ mark: 34 })]); ok(s.status === 'Fail' && s.grade !== '', 'one paper below the pass mark')
s = exam([paper({}), paper({ mark: null, absent: true })]); ok(s.percent === 40 && s.status === 'Fail', 'absent counts as 0 of the maximum')
s = exam([paper({}), paper({ mark: null, missing: true })]); ok(s.status === 'Incomplete' && s.grade === '' && s.max === 100, 'a missing mark is not invented')
s = exam([paper({}), paper({ mark: null, ready: false })]); ok(s.status === 'Incomplete' && s.max === 100 && s.open === 1, 'nor one that is not published')
// ---- the ready-made Tamil and Telugu clips ----
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), T0 = Date.parse('2027-01-11T02:30:00Z'), eta = (min: number) => new Date(T0 + min * 60_000).toISOString()
ok(same(busClips('Bus 7'), ['b7']) && same(busClips('Bus 07'), ['b7']) && same(busClips('TN 01 AB 4079'), ['bus', 'd4', 'd0', 'd7', 'd9']) && same(busClips('Bus 7B'), ['bus', 'd7', 'lB']) && same(busClips('Bus Lotus'), ['school-bus']) && same(busClips('Bus 0'), ['bus', 'd0']) && same(busClips('Bus 101'), ['bus', 'd1', 'd0', 'd1']), 'the number of a bus in clips')
ok(same(clipsFor('near', { bus: 'Bus 7', eta: eta(4.8) }, T0), ['b7', 'n5']) && same(clipsFor('held_up', { bus: 'Bus 7', eta: eta(90) }, T0), ['b7', 'held-up', 'n-hour']) && same(clipsFor('delayed', { bus: 'Bus 7', minutes: 12 }, T0), ['b7', 't12']) && same(clipsFor('near', { bus: 'Bus 7', eta: eta(22) }, T0), ['b7', 'n25']) && same(clipsFor('delayed', { bus: 'Bus 7', minutes: 43 }, T0), ['b7', 't45']), 'the minutes are the real ones, to the next five above 20')
ok(clipsFor('near', { bus: 'Bus 7' }, T0) === null && clipsFor('one_minute', { bus: 'Bus 7', eta: eta(-1) }, T0) === null && clipsFor('delayed', { bus: 'Bus 7' }, T0) === null && clipsFor('near', { eta: eta(3) }, T0) === null && clipsFor('results', { bus: 'Bus 7' }, T0) === null, 'nothing is said that is not known')
const need = new Set(['example', 'started', 'at-school', 'finished'])
ok(same(clipsFor('trip_started', { bus: 'Bus 7' }, T0), ['b7', 'started']) && same(clipsFor('trip_completed', { bus: 'Bus 7', direction: 'evening' }, T0), ['b7', 'finished']) && same(clipsFor('trip_completed', { bus: 'Bus 7', direction: 'morning' }, T0), ['b7', 'at-school']), 'the start and the end of a trip')
for (let n = 1; n <= 100; n++) need.add(`b${n}`)
for (const c of '0123456789') need.add('d' + c); for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') need.add('l' + c)
for (const kind of SPOKEN) for (let n = 1; n <= 61; n++) for (const bus of ['Bus 7', 'KA 05 1234', 'Bus Lotus']) for (const c of clipsFor(kind, { bus, minutes: n, eta: eta(n) }, T0) ?? []) need.add(c)
for (const l of ['ta-female', 'ta-male', 'te-female', 'te-male']) { const there = new Set(readdirSync(`public/transport/voice/${l}`).map(f => f.replace('.mp3', ''))); ok([...need].every(c => there.has(c)) && [...there].every(c => need.has(c)), `every clip exists in ${l}, and none too many: ` + [...need].filter(c => !there.has(c)) + ' / ' + [...there].filter(c => !need.has(c))) }

console.log(bad ? `${bad} problems` : `${words.size} sentences in Tamil and Telugu, results right`); process.exit(bad ? 1 : 0)
