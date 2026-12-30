import {ASSETS, assetOf, isSeatingBench} from '../assets'
import {modelOf, type BenchModel} from '../benches'
import {EXTERIOR_STYLES, type Facility} from '../campus'
import {floorName, levelOf, roomCode, ROOM_TYPES, roomTypeLabel, uid} from '../geometry'
import {seatsInRoom} from '../derived'
import type {BuildingShape, Room, RoomType, RoofType, SchoolDesign, Selection, WallFinish} from '../types'
import {validateDesign} from '../validation'
import {benchesIn, execute, overlaps, type Op} from './ops'
import {benchOp, buildingFor, classrooms, inspectCampus, unfurnished, usualBenches, windowless} from './inspect'

/**
 * Turns a sentence into editor steps. This is a fixed set of rules, not a language model: it runs in the browser, reads
 * only the open campus design, and says so when it does not understand.
 */
export type Reply =
  | {kind: 'ops'; ops: Op[]; say?: string}
  | {kind: 'say'; text: string; offer?: {label: string; text: string}[]}
  /** one missing fact; the next answer is put in the place of {} and the sentence is read again */
  | {kind: 'ask'; text: string; retry: string; choices?: string[]}
  | {kind: 'control'; action: 'continue' | 'pause' | 'resume' | 'stop' | 'undo' | 'redo' | 'save' | 'yes' | 'no' | 'guide' | 'act' | 'edit' | 'clear'; wanted?: number}
  | {kind: 'walk'; roomId?: string}
  | {kind: 'show'; target?: Selection; level?: number; say: string}
export interface Context { selection: Selection[]; level: number }

const WORDS: Record<string, number> = {a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, couple: 2, dozen: 12, another: 1, single: 1}
const NUM = '(\\d+(?:\\.\\d+)?|' + Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|') + ')'
const num = (s?: string) => s === undefined ? NaN : WORDS[s] ?? Number(s)
const ORD: Record<string, number> = {ground: 0, first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, sixth: 6, '6th': 6}
const ROOMS: [RegExp, RoomType][] = [[/class ?rooms?|\bclasses\b/, 'classroom'], [/computer (?:labs?|rooms?|laborator(?:y|ies))/, 'computer_lab'], [/(?:science |physics |chemistry |biology )?(?:labs?\b|laborator(?:y|ies))/, 'laboratory'], [/librar(?:y|ies)/, 'library'], [/staff ?rooms?|teachers'? rooms?/, 'staff_room'], [/principal(?:'s)?(?: ?rooms?| offices?)?|head ?(?:master|mistress|teacher)(?:'s)? ?(?:room|office)/, 'principal_room'], [/(?:admin(?:istration)? |school )?offices?\b/, 'office'], [/exam(?:ination)? halls?/, 'exam_hall'], [/auditoriums?|assembly halls?/, 'auditorium'], [/stor(?:e|age) ?rooms?/, 'storage'], [/meeting ?rooms?|conference rooms?/, 'meeting_room'], [/(?:wash|rest|bath) ?rooms?|toilets?\b(?! stall)/, 'washroom']]
export const COLORS: Record<string, string> = {white: '#F7F6F1', cream: '#F3E8D2', beige: '#E7D6B8', ivory: '#F6F0DF', yellow: '#F4CF6B', orange: '#EE8434', red: '#B83B34', maroon: '#7C2F35', terracotta: '#C2674A', pink: '#EFC6C0', purple: '#8566A8', 'sky blue': '#A9D0E6', 'light blue': '#A9D0E6', 'dark blue': '#23395B', navy: '#23395B', blue: '#2F6CA8', mint: '#BFE0CF', 'light green': '#BFE0CF', 'dark green': '#2F5E41', green: '#4F9462', 'light grey': '#CDD1D3', 'light gray': '#CDD1D3', 'dark grey': '#555C61', 'dark gray': '#555C61', grey: '#9EA4A8', gray: '#9EA4A8', brown: '#7A5236', black: '#2B2D2F', gold: '#C9A24B', sand: '#E3CDA4'}
const COLOR = new RegExp('\\b(' + Object.keys(COLORS).sort((a, b) => b.length - a.length).join('|') + ')\\b', 'g')
const colorsIn = (t: string) => [...t.matchAll(COLOR)].map(m => COLORS[m[1]])
const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)
const esc = (s: string) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Building named in the sentence, the selected one, or the only one. */
function buildingIn(t: string, d: SchoolDesign, c: Context, last?: string) {
  const named = [...d.buildings].sort((a, b) => b.name.length - a.name.length).find(b => new RegExp('\\b(?:' + esc(b.name) + '|' + esc(b.code) + ')\\b').test(t)); if (named) return named
  const ids = new Set(c.selection.map(s => s.id))
  return d.buildings.find(b => b.id === last) ?? d.buildings.find(b => ids.has(b.id) || d.rooms.some(r => ids.has(r.id) && r.buildingId === b.id)) ?? (d.buildings.length === 1 ? d.buildings[0] : undefined)
}
function levelIn(t: string, d: SchoolDesign): number | undefined {
  const m = t.match(/\b(ground|first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th)[ -]floor/); if (m) return ORD[m[1]]
  if (/\btop floor/.test(t)) return Math.max(0, ...d.buildings.flatMap(b => b.floors.map(f => f.level)))
  return undefined
}
/** Rooms the sentence speaks about; null when it names none, a text when the named one does not exist. */
function roomsIn(t: string, d: SchoolDesign, c: Context, last: string[]): Room[] | string | null {
  const level = levelIn(t, d), b = [...d.buildings].find(x => new RegExp('\\b' + esc(x.name) + '\\b').test(t)), within = (l: Room[]) => l.filter(r => (level === undefined || levelOf(d, r) === level) && (!b || r.buildingId === b.id))
  const exact = d.rooms.filter(r => new RegExp('\\b' + esc(r.name) + '\\b').test(t) || t.includes(roomCode(d, r).toLowerCase())); if (exact.length) return exact
  const no = [...t.matchAll(/\b(?:class ?room|room|lab|class)s?\s+(?:no\.?\s*|number\s*)?(\d+[a-z]?)\b(?!\s*(?:x|×|by|m\b|metres?|benches|students|floors))/g)].map(m => m[1])
  if (no.length) { const hit = d.rooms.filter(r => no.includes(r.number.toLowerCase())), some = within(hit); return some.length ? some : hit.length ? hit : 'There is no room ' + no.join(' or ') + ' in this campus.' + (d.rooms.length ? ' The rooms are: ' + d.rooms.slice(0, 8).map(r => r.name).join(', ') + (d.rooms.length > 8 ? ' and more' : '') + '.' : ' There are no rooms yet.') }
  if (/\b(?:them|those|these|each|it|that room|the new)\b/.test(t) && last.length && !/\beach bench|class ?rooms\b/.test(t)) { const l = d.rooms.filter(r => last.includes(r.id)); if (l.length) return l }
  if (/\b(?:this|selected|current) (?:class ?)?room\b|\bhere\b/.test(t)) { const ids = new Set(c.selection.map(s => s.id)), hit = d.rooms.filter(r => ids.has(r.id) || d.objects.some(o => ids.has(o.id) && o.roomId === r.id)); return hit.length ? hit : 'Select the room first, or tell me its name.' }
  if (/\b(?:all|every|each)\s+(?:of the |the )?rooms?\b/.test(t)) return within(d.rooms)
  for (const [re, type] of ROOMS) if (re.test(t)) { const l = within(d.rooms.filter(r => r.type === type)); return l.length ? l : 'There is no ' + roomTypeLabel(type).toLowerCase() + (level !== undefined ? ' on the ' + floorName(level) : '') + ' yet.' }
  if (level !== undefined && /\brooms\b/.test(t)) return within(d.rooms)
  return null
}
const benchModel = (t: string): BenchModel | undefined => /modern/.test(t) ? 'modern' : /metal|steel|iron/.test(t) ? 'metal' : /individual|single(?:-| )?(?:student|desk|seat)/.test(t) ? 'single' : /wood|traditional/.test(t) ? 'wood' : undefined
const FACILITY: [RegExp, Facility][] = [[/bus (?:parking|bay|stand)/, 'bus_parking'], [/parking|car park/, 'parking'], [/play ?ground|play area/, 'playground'], [/basket ?ball|sports? (?:court|area|ground)/, 'sports_court'], [/\bgardens?\b|\blawn\b/, 'garden'], [/trees (?:along|around)|\btrees\b/, 'trees'], [/(?:outdoor|street|campus|outside) (?:lights?|lighting|lamps?)/, 'lights']]
const SHAPE: [RegExp, BuildingShape][] = [[/\bl[- ]?shaped?\b/, 'L'], [/\bu[- ]?shaped?\b/, 'U'], [/\bt[- ]?shaped?\b/, 'T'], [/\bh[- ]?shaped?\b/, 'H'], [/courtyard/, 'court'], [/connected|multiple blocks|linked/, 'linked'], [/rectang|square/, 'rect']]
const CREATE = /\b(?:create|add|build|make|put|place|need|want|construct|set ?up|install|give|draw|lay|plant|insert|arrange|provide|generate)\b/

/** Reads one instruction. `last` are the rooms and the building made just before, for words like "them". */
export function interpret(text: string, d: SchoolDesign, c: Context, last: {rooms: string[]; building?: string} = {rooms: []}): Reply {
  const t = ' ' + text.toLowerCase().replace(/[“”"]/g, '').replace(/[’`]/g, "'").replace(/[!?]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim() + ' ', short = t.trim(), few = short.split(' ').length <= 5
  if (!short) return {kind: 'say', text: 'Type what you would like to change.'}

  // ----- controls -----
  if (/^(?:yes|yep|yeah|ok|okay|sure|go ahead|start|do it|confirm|please do)\b/.test(short) && few) return {kind: 'control', action: 'yes'}
  if (/^(?:no|nope|cancel|don't|do not)\b/.test(short) && few) return {kind: 'control', action: 'no'}
  if (/^(?:pause|wait|hold on)\b/.test(short) && few) return {kind: 'control', action: 'pause'}
  if (/^(?:stop|abort|end|quit)\b/.test(short) && few) return {kind: 'control', action: 'stop'}
  if (/^(?:resume|go on|carry on|proceed|unpause)\b/.test(short) && few) return {kind: 'control', action: 'resume'}
  if (/^undo\b/.test(short) && few) return {kind: 'control', action: 'undo'}
  if (/^redo\b/.test(short) && few) return {kind: 'control', action: 'redo'}
  if (/^save\b/.test(short) && few) return {kind: 'control', action: 'save'}
  if (/clear (?:the )?(?:chat|conversation|history)/.test(t)) return {kind: 'control', action: 'clear'}
  if (/\bguid(?:e|ance)\b|show me how|step by step|teach me/.test(t)) return {kind: 'control', action: 'guide'}
  if (/action mode|do it (?:for me|yourself)/.test(t)) return {kind: 'control', action: 'act'}
  if (/(?:leave|exit|stop) walk|edit mode/.test(t)) return {kind: 'control', action: 'edit'}
  if (/\b(?:walk mode|walk (?:through|around|inside|into|in)|take me (?:inside|in|through|to)|first[- ]person|tour|go inside)\b/.test(t)) { const r = roomsIn(t, d, c, last.rooms); return typeof r === 'string' ? {kind: 'say', text: r} : {kind: 'walk', roomId: r?.length && !/inside the school/.test(t) ? r[0].id : undefined} }
  if (/\b(?:continue|finish|complete|keep (?:going|building|working)|carry on)\b|\bi(?:'m| am) tired\b|\bremaining (?:campus )?work\b|\brest of the (?:campus|school|work)\b|\bbuild (?:the|my) (?:whole |entire |complete )?(?:campus|school)\b|\bbuild .*\bfor me\b/.test(t) && !/\b(?:how|what|which)\b/.test(short.split(' ').slice(0, 2).join(' '))) {
    const m = t.match(new RegExp(NUM + ' class ?rooms')); return {kind: 'control', action: 'continue', wanted: m ? num(m[1]) : undefined}
  }

  // ----- questions about the design -----
  if (/overlap|collid|collision|on top of each other|standing in/.test(t)) {
    const list = overlaps(d); return list.length ? {kind: 'say', text: 'I found ' + plural(list.length, 'overlap') + ':\n' + list.slice(0, 8).map(x => '• ' + x.text).join('\n') + (list.length > 8 ? '\n• and ' + (list.length - 8) + ' more' : '') + '\nMove or remove one of each pair. I do not delete them by myself.', offer: list.slice(0, 3).map(x => ({label: 'Show ' + x.text.split(' in ')[0], text: 'show#' + x.a.kind + '#' + x.a.id}))} : {kind: 'say', text: 'I compared all ' + d.objects.length + ' objects, ' + d.rooms.length + ' rooms and ' + d.buildings.length + ' buildings. Nothing overlaps.'}
  }
  if (/\b(?:missing|without|unfurnished|empty|lack)/.test(t) && /furniture|bench|unfurnished|empty|desk|board/.test(t) && !/^ (?:add|create|put)/.test(t)) {
    const only = /class ?room/.test(t), list = unfurnished(d).filter(x => !only || x.room.type === 'classroom'), n = only ? classrooms(d).length : d.rooms.length
    if (!n) return {kind: 'say', text: 'There are no ' + (only ? 'classrooms' : 'rooms') + ' in the design yet.'}
    return list.length ? {kind: 'say', text: list.length + ' of ' + plural(n, only ? 'classroom' : 'room') + ' ' + (list.length === 1 ? 'misses' : 'miss') + ' something:\n' + list.slice(0, 10).map(x => '• ' + x.room.name + ': ' + x.missing).join('\n') + (list.length > 10 ? '\n• and ' + (list.length - 10) + ' more' : ''), offer: [{label: 'Furnish them', text: 'furnish the unfurnished ' + (only ? 'classrooms' : 'rooms')}]} : {kind: 'say', text: 'No. All ' + plural(n, only ? 'classroom' : 'room') + ' have their furniture.'}
  }
  if (/\b(?:without|missing|no) (?:any )?windows?\b/.test(t) && !CREATE.test(t)) { const l = windowless(d); return {kind: 'say', text: l.length ? 'These rooms have an outside wall but no window: ' + l.map(r => r.name).join(', ') + '.' : 'Every room with an outside wall has a window.', offer: l.length ? [{label: 'Add the windows', text: 'add windows to the rooms without windows'}] : undefined} }
  if (/\bhow many\b/.test(t)) return count(t, d)
  if (/\b(?:progress|status|unfinished|what(?:'s| is) (?:left|missing|next|done|remaining)|what (?:should|do) (?:i|we) (?:do )?(?:next|now)|next (?:step|task)|to ?do)\b/.test(t)) return report(d)
  if (/\b(?:check|inspect|verify|review|validate|problems?|errors?|warnings?)\b/.test(t)) {
    const w = validateDesign(d).filter(x => x.level !== 'info'), o = overlaps(d), base = report(d)
    return {...base, text: (w.length + o.length ? 'I found ' + plural(w.length, 'warning') + ' and ' + plural(o.length, 'overlap') + '.\n' + [...w.map(x => x.message), ...o.map(x => 'Overlap: ' + x.text)].slice(0, 8).map(x => '• ' + x).join('\n') + '\n\n' : 'I found no warnings and nothing overlaps.\n\n') + base.text}
  }
  if (/\b(?:help|what can you do|commands?|examples?)\b/.test(t) && few) return {kind: 'say', text: HELP}
  if (/^(?:hi|hello|hey|good (?:morning|afternoon|evening)|namaste|vanakkam)\b/.test(short) && few) return {kind: 'say', text: 'Hello! Tell me what to build or change on your campus, or say “Continue my campus design” and I will look at what is left.', offer: [{label: 'Continue my campus design', text: 'Continue my campus design'}, {label: 'What can you do?', text: 'help'}]}

  // ----- looking at something -----
  if (PRIVATE.test(t) && !CREATE.test(t)) return NOT_MINE
  if (/^ (?:show|open|go to|zoom to|focus|find|select|where is)\b/.test(t)) {
    const r = roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    if (r?.length === 1) return {kind: 'show', target: {kind: 'room', id: r[0].id}, say: 'Here is ' + r[0].name + '.'}
    const l = levelIn(t, d); if (l !== undefined) return d.buildings.some(b => b.floors.some(f => f.level === l)) ? {kind: 'show', level: l, say: 'This is the ' + floorName(l) + '.'} : {kind: 'say', text: 'No building has a ' + floorName(l) + '.'}
    if (/campus|outside|whole/.test(t)) return {kind: 'show', level: -1, say: 'This is the whole campus.'}
    const b = buildingIn(t, d, c); if (b) return {kind: 'show', target: {kind: 'building', id: b.id}, say: 'Here is ' + b.name + '.'}
  }

  // ----- rename, delete, copy -----
  const ren = text.trim().match(/^(?:please\s+)?(?:rename|call|name)\s+(.+?)\s+(?:to|as|into)\s+["“']?(.+?)["”']?[.!]?$/i)
  if (ren) {
    const name = ren[2].trim(), of = ' ' + ren[1].toLowerCase() + ' ', r = roomsIn(of, d, c, last.rooms)
    if (Array.isArray(r) && r.length === 1) return {kind: 'ops', ops: [{k: 'rename', target: {kind: 'room', id: r[0].id}, name}]}
    const b = buildingIn(of, d, c); if (b && !Array.isArray(r) && /building|block|school/.test(of) || b && of.includes(b.name.toLowerCase())) return {kind: 'ops', ops: [{k: 'rename', target: {kind: 'building', id: b!.id}, name}]}
    return {kind: 'say', text: typeof r === 'string' ? r : 'Tell me which room or building to rename, for example “rename Classroom 101 to Class 5 A”.'}
  }
  if (/\b(?:delete|remove|demolish|take away|get rid of|clear)\b/.test(t)) return removal(t, d, c, last)
  if (/\b(?:duplicate|copy|clone)\b/.test(t)) {
    const l = levelIn(t, d); if (l !== undefined && !/room \d/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'copyFloor', id: b.id, level: l}]} : askBuilding(d, text) }
    const r = roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    if (r?.length) return {kind: 'ops', ops: r.slice(0, 20).map(x => ({k: 'copyRoom', id: x.id}))}
    return {kind: 'ask', text: 'Which room or floor should I copy?', retry: 'copy {}'}
  }

  // ----- sizes -----
  const size = t.match(/(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)?\s*(?:x|×|by|\*)\s*(\d+(?:\.\d+)?)/)
  if (size && /\b(?:land|campus|plot|ground|site)\b/.test(t) && !/building/.test(t)) return {kind: 'ops', ops: [{k: 'campus', width: Number(size[1]), depth: Number(size[2])}]}

  // ----- seats and benches -----
  const per = t.match(new RegExp(NUM + '[- ](?:students?|children|child|pupils?|kids|seats?|seater)(?: \\w+)? (?:per|on each|on every|in each|on a|to a|for each|each|a|sit)')) ?? (/bench|desk/.test(t) ? t.match(new RegExp(NUM + '[- ](?:students? each|seater|seat(?:er)? )')) : null), seats = per ? num(per[1]) : undefined
  const howMany = t.match(new RegExp(NUM + ' (?:(?:more|new|extra|traditional|wooden|wood|metal|steel|modern|individual|single|student|classroom|two-seat|2-seat|\\w+-seater|frame|framed) )*(?:benches|bench|desks|desk)\\b'))
  if (/\bbench(?:es)?\b|\b(?:student|school|individual|single|modern) desks?\b/.test(t) && !/garden bench|outdoor bench|park bench/.test(t) || seats !== undefined && /\bbench/.test(t)) {
    if (seats !== undefined && ![1, 2, 3, 4].includes(seats)) return {kind: 'say', text: 'A bench can seat 2, 3 or 4 students. An individual desk seats one.'}
    const r = roomsIn(t.replace(per?.[0] ?? '\0', ' ').replace(/classroom (?=bench|desk)/, ''), d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    let rooms = r ?? selectedRooms(d, c)
    const n = howMany ? num(howMany[1]) : undefined, model = benchModel(t), replace = !/\b(?:more|extra|another|additional)\b/.test(t)
    if (!rooms.length && n === undefined) rooms = classrooms(d).filter(x => benchesIn(d, x.id).length)   // "arrange four students per bench"
    if (!rooms.length) return classrooms(d).length ? classrooms(d).length === 1 ? interpret(text + ' in ' + classrooms(d)[0].name, d, c, last) : {kind: 'ask', text: 'Which classroom are the benches for?', retry: text.replace(/[.!?\s]+$/, '') + ' in {}', choices: [...classrooms(d).slice(0, 5).map(x => x.name), 'all classrooms']} : {kind: 'say', text: 'There is no classroom yet. Say “Create five classrooms” first.'}
    if (n === undefined && rooms.every(x => !benchesIn(d, x.id).length)) return {kind: 'ask', text: 'How many benches should ' + (rooms.length > 1 ? 'each classroom' : rooms[0].name) + ' get?', retry: /bench/.test(t) ? text.replace(/\bbench(?:es)?\b/i, '{} benches') : text + ' {} benches', choices: ['10', '15', '20', '25']}
    const ops = rooms.map((x): Op => {
      const have = benchesIn(d, x.id), now = have[0], want = usualBenches(d), m = model ?? (now ? modelOf(now.asset) : want.model), s = m === 'single' ? 1 : seats && seats > 1 ? seats : now && (now.seats ?? 1) > 1 ? now.seats! : want.seats > 1 ? want.seats : 2
      return {k: 'benches', id: x.id, count: n ?? (have.length && seats && now ? have.length : have.length || 20), seats: s, model: seats === 1 ? 'single' : m === 'single' && seats && seats > 1 ? 'wood' : m, customId: m === 'custom' ? now?.asset.slice(7) ?? want.customId : undefined, arrangement: /u[- ]shape|\bu shape/.test(t) ? 'u' : 'rows', replace: replace || !have.length}
    })
    // a different number of students on the same benches: as many of them as the room holds
    const fewer: string[] = []
    if (n === undefined) ops.forEach(o => { if (o.k === 'benches') { const fit = benchOp(d, d.rooms.find(x => x.id === o.id)!, {count: o.count, seats: o.seats, model: o.model as 'wood', customId: undefined}); if (o.model !== 'custom' && fit.k === 'benches') { if (fit.count < o.count) fewer.push((d.rooms.find(x => x.id === o.id)?.name ?? '') + ' ' + fit.count + ' instead of ' + o.count); o.count = fit.count } } })
    return {kind: 'ops', ops, ...(fewer.length ? {say: 'The larger benches need more space, so fewer of them fit: ' + fewer.slice(0, 6).join(', ') + (fewer.length > 6 ? ' and ' + (fewer.length - 6) + ' more rooms' : '') + '.'} : {})}
  }

  // ----- outside looks -----
  const outside = /\b(?:building|exterior|outside|facade|school|block|walls?)\b/.test(t), hue = colorsIn(t)
  const finish: WallFinish | undefined = /\bbricks?\b/.test(t) ? 'brick' : /\btil(?:es|ed)\b/.test(t) ? 'tiles' : /\bconcrete\b/.test(t) ? 'concrete' : /\bstone\b/.test(t) ? 'stone' : /\bwood(?:en)?\b/.test(t) ? 'wood' : /\bglass\b/.test(t) ? 'glass' : /\b(?:paint|plaster)/.test(t) ? 'plaster' : undefined
  if (/\broofs?\b/.test(t)) {
    const b = buildingIn(t, d, c, last.building); if (!b) return askBuilding(d, text)
    const type: RoofType | undefined = /\bflat\b/.test(t) ? 'flat' : /\bhip/.test(t) ? 'hip' : /one side|shed|lean/.test(t) ? 'shed' : /gable|slop|pitch|tiled/.test(t) ? 'gable' : undefined
    return type || hue.length ? {kind: 'ops', ops: [{k: 'roof', id: b.id, type, color: hue[0]}]} : {kind: 'ask', text: 'Which roof should ' + b.name + ' have?', retry: 'make the roof of ' + b.name + ' {}', choices: ['flat', 'gable', 'hip', 'sloped to one side']}
  }
  const style = EXTERIOR_STYLES.find(s => t.includes(s.label.toLowerCase())) ?? (/modern|contemporary/.test(t) ? EXTERIOR_STYLES[0] : /classic|traditional/.test(t) ? EXTERIOR_STYLES[1] : undefined)
  if (style && outside && !roomTypeIn(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'style', id: b.id, style: style.id}]} : askBuilding(d, text) }
  if (hue.length && /window/.test(t) && outside) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'windowStyle', id: b.id, ...(/glass/.test(t) ? {glass: hue[0]} : {frame: hue[0]})}]} : askBuilding(d, text) }
  if ((hue.length || finish && outside && /\b(?:change|make|use|cover|cladd?|paint|colou?r|wall|exterior)\b/.test(t)) && !/\badd\b.*\bwindows?\b/.test(t)) {
    const r = roomsIn(t, d, c, last.rooms)
    if (Array.isArray(r) && r.length && !/\b(?:building|exterior|outside)\b/.test(t)) {
      const targets = r.map(x => ({kind: 'room' as const, id: x.id})), floor = /\bfloor/.test(t.replace(/(?:ground|first|second|third|fourth|top)[ -]floor/g, ''))
      const look = floor ? /marble/.test(t) ? 'marble' : /wood/.test(t) ? 'wood-oak' : /carpet/.test(t) ? 'carpet' : /concrete/.test(t) ? 'concrete-light' : 'tiles-cream' : nearestPaint(hue[0])
      return look ? {kind: 'ops', ops: [{k: 'look', look, targets}]} : {kind: 'say', text: 'Tell me the colour for the walls.'}
    }
    const b = buildingIn(t, d, c, last.building)
    if (outside || /colou?r|paint/.test(t)) return b ? {kind: 'ops', ops: [{k: 'paint', id: b.id, colors: hue, finish}]} : askBuilding(d, text)
  }
  if (/\b(?:colou?r|paint)\b/.test(t) && !hue.length) return {kind: 'ask', text: 'Which colour would you like?', retry: text.replace(/[.!?\s]+$/, '') + ' to {}', choices: ['white', 'cream', 'orange', 'sky blue', 'white and orange']}

  // ----- floors and buildings -----
  const fl = t.match(new RegExp('\\b(?:add|create|build)\\b.*?\\b' + NUM + ' (?:(?:more|new|extra) )?(?:floors?|store?ys?|levels?)\\b'))
  const newBuilding = CREATE.test(t) && !(d.buildings.length && /\b(?:make|give|arrange) (?:the|this|my|our|it)\b/.test(t)) && !(/\bmake\b/.test(t) && d.buildings.some(b => t.includes(b.name.toLowerCase()))) && /\b(?:building|block|hostel)\b/.test(t) && !/\b(?:in|to|on|of|for|around|inside) (?:the |this |my |our )?(?:\w+ )?(?:building|block)\b/.test(t) && !(fl && !/floors? (?:building|block)|building with|block with|\b(?:an?|new|another|one) (?:[\w-]+ ){0,3}(?:building|block)\b/.test(t))
  if (/\bfloors?\b|\bstore?ys?\b/.test(t) && !newBuilding && !roomTypeIn(t) && (fl || /\b(?:add|build|create|another)\b.*\b(?:floor|store?y)\b/.test(t))) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: Array.from({length: Math.min(11, fl ? num(fl[1]) : 1)}, () => ({k: 'addFloor', id: b.id}))} : askBuilding(d, text) }
  if (/stair/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'stairs', id: b.id}]} : askBuilding(d, text) }
  if (/\belevators?\b|\blifts?\b/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'elevator', id: b.id}]} : askBuilding(d, text) }
  const shape = SHAPE.find(([re]) => re.test(t))?.[1]
  if (newBuilding) {
    const floors = t.match(new RegExp(NUM + '[- ](?:floors?|store?ys?|storied|storeyed|levels?)')), w = size ? Number(size[1]) : shape && shape !== 'rect' ? 50 : 40, dep = size ? Number(size[2]) : shape && !['rect', 'linked'].includes(shape) ? 40 : 20
    const called = text.match(/\b(?:called|named)\s+["“']?([\w .&-]+?)["”']?(?=\s+(?:with|of|that)\b|[,.!]|$)/i)?.[1], id = uid('bld'), n = floors ? num(floors[1]) : 1
    const ops: Op[] = [{k: 'building', id, name: called, shape: shape ?? 'rect', width: w, depth: dep, floors: n}]; if (n > 1) ops.push({k: 'stairs', id})
    const holds = text.match(/\b(?:with|having|containing|for)\b(.*)/i)?.[1].replace(new RegExp(NUM + '[- ](?:floors?|store?ys?)', 'gi'), ' ')
    if (holds && roomTypeIn(' ' + holds.toLowerCase() + ' ')) {
      const sim = structuredClone(d); execute(sim, ops[0])
      const r = interpret('create ' + holds.replace(/^\s*(?:and|,)\s*/, ''), sim, c); if (r.kind === 'ask') return {...r, retry: text.replace(/\bclass ?rooms\b/i, '{} classrooms')}
      const rooms = r.kind === 'ops' ? r.ops.filter(o => o.k === 'room') : []
      if (!size && !shape && rooms.length) { const fit = buildingFor(d, Math.ceil(rooms.length / n) * n); if (fit.width > w) Object.assign(ops[0], {width: Math.min(90, fit.width)}) }
      ops.push(...rooms.map(o => ({...o, buildingId: id})))
    }
    return {kind: 'ops', ops}
  }
  if ((shape || size) && /\b(?:building|block)\b/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'resizeBuilding', id: b.id, shape, ...(size ? {width: Number(size[1]), depth: Number(size[2])} : {})}]} : askBuilding(d, text) }

  // one measure only: "make the building 60 m long", "make Room 101 12 m wide"
  const one = !size && !CREATE_NEW.test(t) && t.match(/(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)?\s*(long|wide|deep|in length|in width)\b/), larger = /\b(?:bigger|larger|longer|wider|smaller)\b/.test(t) && !/window|door|garden|playground|road/.test(t)
  if (one || larger) {
    const long = one && /long|length/.test(one[2]), r = roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    if (r?.length) return one ? {kind: 'ops', ops: r.map(x => ({k: 'resizeRoom', id: x.id, width: long ? Number(one[1]) : x.width, depth: long ? x.depth : Number(one[1])}))} : {kind: 'ask', text: 'Which size should ' + r[0].name + ' have? It is ' + r[0].width + ' × ' + r[0].depth + ' m now.', retry: 'make ' + r[0].name + ' {}', choices: ['8 × 6', '10 × 8', '12 × 9']}
    if (/\b(?:building|block|school)\b/.test(t)) { const b = buildingIn(t, d, c, last.building); if (!b) return askBuilding(d, text)
      return one ? {kind: 'ops', ops: [{k: 'resizeBuilding', id: b.id, width: long ? Number(one[1]) : b.width, depth: long ? b.depth : Number(one[1])}]} : {kind: 'ask', text: 'Which size should ' + b.name + ' have? It is ' + b.width + ' × ' + b.depth + ' m now.', retry: 'make the building ' + b.name + ' {}', choices: [Math.round(b.width + 10) + ' × ' + b.depth, Math.round(b.width + 20) + ' × ' + b.depth]} }
  }

  // ----- doors and windows -----
  if (/\bwindows?\b|\bdoors?\b/.test(t) && CREATE.test(t)) {
    const door = /\bdoors?\b/.test(t) && !/\bwindows?\b/.test(t), r = /without windows/.test(t) ? windowless(d) : roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    const rooms = r ?? selectedRooms(d, c), want = door ? /glass/.test(t) ? 'glass_door' : /sliding/.test(t) ? 'sliding_door' : /double/.test(t) ? 'double_door' : undefined : /sliding/.test(t) ? 'window_sliding' : /tall|large|big/.test(t) ? 'window_tall' : /plain/.test(t) ? 'window_plain' : undefined
    if (!rooms.length) return d.rooms.length ? {kind: 'ask', text: 'Which rooms should get ' + (door ? 'the door' : 'windows') + '?', retry: text.replace(/[.!?\s]+$/, '') + ' to {}', choices: ['all rooms', ...d.rooms.slice(0, 3).map(x => x.name)]} : {kind: 'say', text: 'There are no rooms yet. Say “Create five classrooms” first.'}
    // "add windows" means where they are missing
    const need = door ? rooms : rooms.filter(x => windowless(d).some(k => k.id === x.id))
    if (!need.length) return {kind: 'say', text: 'These rooms already have windows, or have no outside wall: ' + rooms.slice(0, 8).map(x => x.name).join(', ') + '. To change a window, click it and choose another model on the right.'}
    return {kind: 'ops', ops: need.map(x => want ? {k: 'place', asset: want, count: 1, roomId: x.id} : {k: door ? 'door' : 'windows', id: x.id})}
  }

  // ----- outside places -----
  if (CREATE.test(t) || few) {
    if (/compound|boundary|fence|main gate|\bgate\b|campus wall/.test(t)) return {kind: 'ops', ops: [{k: 'boundary'}]}
    if (/name ?board|entrance|school (?:sign|logo)|\blogo\b|reception area/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'entrance', id: b.id}]} : askBuilding(d, text) }
    if (/\broads?\b|driveway|path ?way/.test(t)) return {kind: 'ops', ops: d.objects.some(o => o.asset === 'gate' && !o.buildingId) ? [{k: 'road'}] : [{k: 'boundary'}, {k: 'road'}]}
    const places = FACILITY.filter(([re]) => re.test(t)).filter(([, id], _, all) => id !== 'parking' || !all.some(x => x[1] === 'bus_parking')), some = t.match(new RegExp(NUM + ' trees?\\b'))
    if (places.length && !(some && places.length === 1)) {
      // "a library and a playground": the rooms are read on their own
      const rest = roomTypeIn(t) && !INTO.test(t) ? interpret(places.reduce((x, [re]) => x.replace(re, ' '), t), d, c, last) : null
      return {kind: 'ops', ops: [...(rest?.kind === 'ops' ? rest.ops : []), ...places.map(([, what]): Op => ({k: 'facility', what}))]}
    }
  }

  // ----- furniture for whole rooms -----
  if (/\bfurnish\b|\b(?:usual|all|the|missing) furniture\b|\bfurniture\b/.test(t)) {
    const bare = /unfurnished|missing/.test(t), cls = /class ?room/.test(t), r = bare ? unfurnished(d).filter(x => !cls || x.room.type === 'classroom').map(x => x.room) : roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    const rooms = r ?? selectedRooms(d, c); if (!rooms.length) return d.rooms.length ? {kind: 'ask', text: 'Which room should I furnish?', retry: 'furnish {}', choices: ['all rooms', ...d.rooms.slice(0, 4).map(x => x.name)]} : {kind: 'say', text: 'There are no rooms yet.'}
    return {kind: 'ops', ops: rooms.flatMap((x): Op[] => [{k: 'furnish', id: x.id}, ...(x.type === 'classroom' && !benchesIn(d, x.id).length ? [benchOp(d, x)] : [])])}
  }

  // ----- a room's size -----
  if (size && /\b(?:room|classroom|lab|library|office|hall)\b/.test(t) && !/\b(?:add|create|build)\b/.test(t)) {
    const r = roomsIn(t, d, c, last.rooms); if (typeof r === 'string') return {kind: 'say', text: r}
    if (r?.length) return {kind: 'ops', ops: r.map(x => ({k: 'resizeRoom', id: x.id, width: Number(size[1]), depth: Number(size[2])}))}
  }

  // ----- single things from the library -----
  const thing = libraryItem(t)
  const inside = roomsIn(t, d, c, last.rooms)
  if (thing && (CREATE.test(t) || few) && (!roomTypeIn(t) || INTO.test(t))) {
    if (typeof inside === 'string') return {kind: 'say', text: inside}
    const m = t.match(new RegExp(NUM + ' (?:[\\w-]+ ){0,2}?' + thing.word)), n = m ? num(m[1]) : 1, rooms = inside ?? selectedRooms(d, c), outdoor = ['Landscape', 'Vehicles', 'Campus'].includes(assetOf(thing.key).category) || ['flag_pole', 'direction_sign'].includes(thing.key)
    if (outdoor && !inside) return {kind: 'ops', ops: [{k: 'place', asset: thing.key, count: n}]}
    if (!rooms.length) return d.rooms.length ? {kind: 'ask', text: 'Which room is the ' + assetOf(thing.key).label.toLowerCase() + ' for?', retry: text.replace(/[.!?\s]+$/, '') + ' in {}', choices: d.rooms.slice(0, 5).map(x => x.name)} : {kind: 'say', text: 'There are no rooms yet.'}
    return {kind: 'ops', ops: rooms.map(x => ({k: 'place', asset: thing.key, count: n, roomId: x.id}))}
  }

  // ----- rooms -----
  if ((CREATE.test(t) || few) && roomTypeIn(t)) {
    const ops: Op[] = [], level = levelIn(t, d), named = d.buildings.find(b => new RegExp('\\b' + esc(b.name) + '\\b').test(t)) ?? (/\bthis (?:building|block)\b/.test(t) ? buildingIn(t, d, c, last.building) : undefined); let rest = t
    for (const [re, type] of ROOMS) {
      const m = rest.match(new RegExp('(?:' + NUM + ' (?:(?:more|new|extra|big|large|small|empty) )*)?(?:' + re.source + ')')); if (!m) continue
      rest = rest.replace(m[0], ' '); const n = m[1] === undefined ? /s\b/.test(m[0].trim()) && type === 'classroom' && /classrooms/.test(m[0]) ? NaN : 1 : num(m[1])
      if (Number.isNaN(n)) return {kind: 'ask', text: 'How many classrooms should I create?', retry: text.replace(/\bclass ?rooms\b/i, '{} classrooms'), choices: ['3', '5', '10']}
      if (n > 60) return {kind: 'say', text: 'I can create up to 60 rooms at a time.'}
      for (let i = 0; i < n; i++) ops.push({k: 'room', id: uid('room'), type, level, buildingId: named?.id, ...(size ? {width: Number(size[1]), depth: Number(size[2])} : {})})
    }
    if (level !== undefined && d.buildings.length && !d.buildings.some(b => (!named || b === named) && b.floors.some(f => f.level === level))) return {kind: 'say', text: 'There is no ' + floorName(level) + ' yet. Say “add a floor” first.'}
    if (ops.length) return {kind: 'ops', ops}
  }
  if (PRIVATE.test(t) || /\b(?:students?|parents?)\b/.test(t)) return NOT_MINE
  return {kind: 'say', text: 'I did not understand that as a campus design instruction. I follow a fixed set of commands. Some examples:\n' + HELP_SHORT, offer: [{label: 'All commands', text: 'help'}]}
}
const CREATE_NEW = /\b(?:add|create|build)\b/
/** The assistant has no access to any of this, and says so. */
const PRIVATE = /\b(?:student (?:records?|names?|data|details)|marks?|grades?|fees?|attendance|phone numbers?|salar(?:y|ies)|passwords?)\b/
const NOT_MINE: Reply = {kind: 'say', text: 'I only work with the campus design of this school. I cannot see student records or other school information.'}
const INTO = /\b(?:in|to|into|inside|for)\b/
const roomTypeIn = (t: string) => ROOMS.some(([re]) => re.test(t))
const selectedRooms = (d: SchoolDesign, c: Context) => { const ids = new Set(c.selection.map(s => s.id)); return d.rooms.filter(r => ids.has(r.id) || d.objects.some(o => ids.has(o.id) && o.roomId === r.id)) }
const askBuilding = (d: SchoolDesign, text: string): Reply => d.buildings.length ? {kind: 'ask', text: 'Which building do you mean?', retry: text.replace(/[.!?\s]+$/, '') + ' ({})', choices: d.buildings.slice(0, 6).map(b => b.name)} : {kind: 'say', text: 'There is no building yet. Say, for example, “Create an L-shaped building with 2 floors”.'}
const PAINT_IDS: Record<string, string> = {'#F7F6F1': 'white', '#F3E8D2': 'cream', '#E3CDA4': 'sand', '#F4CF6B': 'yellow', '#EE8434': 'orange', '#C2674A': 'brick', '#B83B34': 'red', '#EFC6C0': 'pink', '#A9D0E6': 'sky', '#2F6CA8': 'blue', '#23395B': 'navy', '#BFE0CF': 'mint', '#4F9462': 'green', '#CDD1D3': 'grey', '#555C61': 'dark', '#E7D6B8': 'cream', '#F6F0DF': 'cream', '#9EA4A8': 'grey', '#2F5E41': 'green'}
const nearestPaint = (hex?: string) => hex && PAINT_IDS[hex] ? 'paint-' + PAINT_IDS[hex] : ''

const NICK: [RegExp, string][] = [[/cupboards?|cabinets?|almirahs?|wardrobes?/, 'cupboard'], [/book ?shel(?:f|ves)/, 'bookshelf'], [/shel(?:f|ves)/, 'open_shelf'], [/smart ?boards?/, 'smartboard'], [/white ?boards?/, 'whiteboard'], [/(?:black|chalk|green) ?boards?/, 'blackboard'], [/ceiling fans?|\bfans?\b/, 'ceiling_fan'], [/tube ?lights?/, 'tube_light'], [/ceiling lights?|\blights?\b/, 'ceiling_light'], [/teacher'?s? (?:table|desk)s?/, 'teacher_table'], [/computers?(?: desks?| tables?)?/, 'computer_desk'], [/lab tables?/, 'lab_table'], [/round tables?/, 'round_table'], [/meeting tables?/, 'meeting_table'], [/office (?:table|desk)s?/, 'office_desk'], [/reception desks?/, 'reception_desk'], [/\btables?\b/, 'student_table'], [/sofas?|couch(?:es)?/, 'sofa'], [/chairs?/, 'chair'], [/lockers?/, 'locker'], [/dust ?bins?|bins?\b/, 'dustbin'], [/notice ?boards?/, 'notice_board'], [/clocks?/, 'wall_clock'], [/globes?/, 'globe'], [/water (?:cooler|dispenser)s?/, 'water_cooler'], [/(?:potted )?plants?/, 'potted_plant'], [/flower ?beds?|flowers/, 'flower_bed'], [/flag ?poles?|\bflags?\b/, 'flag_pole'], [/swings?/, 'swing'], [/slides?/, 'slide'], [/see ?saws?/, 'seesaw'], [/fountains?/, 'fountain'], [/school bus(?:es)?|\bbus(?:es)?\b/, 'school_bus'], [/\bcars?\b/, 'car'], [/(?:garden|outdoor|park) bench(?:es)?/, 'outdoor_bench'], [/\btrees?\b/, 'tree'], [/street lights?/, 'street_light'], [/hedges?/, 'hedge'], [/(?:cycle|bicycle|bike) stands?/, 'cycle_stand'], [/water tanks?/, 'water_tank'], [/podiums?/, 'podium'], [/\bstages?\b/, 'stage'], [/wash ?basins?|\bsinks?\b/, 'wash_basin'], [/toilet stalls?/, 'toilet_stall']]
function libraryItem(sentence: string): {key: string; word: string} | null {
  const t = sentence.replace(/^ (?:please )?plant /, ' ')
  const own = ASSETS.filter(a => !a.special && !isSeatingBench(a.key)).sort((a, b) => b.label.length - a.label.length).find(a => a.label.length > 4 && new RegExp('\\b' + esc(a.label.split(/[,/(]/)[0].trim()) + '(?:s|es)?\\b').test(t)); if (own) return {key: own.key, word: esc(own.label.split(/[,/(]/)[0].trim())}
  for (const [re, key] of NICK) { const m = t.match(re); if (m && ASSETS.some(a => a.key === key)) return {key, word: esc(m[0].trim())} }
  return null
}

function removal(t: string, d: SchoolDesign, c: Context, last: {rooms: string[]; building?: string}): Reply {
  const l = levelIn(t, d), r = roomsIn(t, d, c, last.rooms)
  if (/\b(?:benches|desks)\b/.test(t)) { if (typeof r === 'string') return {kind: 'say', text: r}; const list = (r ?? selectedRooms(d, c)).flatMap(x => benchesIn(d, x.id)); return list.length ? {kind: 'ops', ops: [{k: 'delete', targets: list.map(o => ({kind: 'object', id: o.id})), what: plural(list.length, 'bench', 'benches')}]} : {kind: 'say', text: 'I found no benches there. Say which room, for example “remove the benches from Room 101”.'} }
  if (l !== undefined && /\bfloor\b/.test(t) && !/\brooms?\b/.test(t)) { const b = buildingIn(t, d, c, last.building); return b ? {kind: 'ops', ops: [{k: 'removeFloor', id: b.id, level: l}]} : askBuilding(d, t.trim()) }
  if (/\b(?:selected|selection|this|these)\b/.test(t) && c.selection.length) return {kind: 'ops', ops: [{k: 'delete', targets: c.selection, what: plural(c.selection.length, 'selected thing')}]}
  const item = libraryItem(t)
  if (item && !(typeof r !== 'string' && r?.length && !/\bfrom\b|\bin\b/.test(t))) { const ids = Array.isArray(r) ? new Set(r.map(x => x.id)) : null, list = d.objects.filter(o => o.asset === item.key && (!ids || ids.has(o.roomId ?? ''))); return list.length ? {kind: 'ops', ops: [{k: 'delete', targets: list.map(o => ({kind: 'object', id: o.id})), what: list.length > 1 ? 'all ' + list.length + ' × ' + assetOf(item.key).label.toLowerCase() : list[0].name}]} : {kind: 'say', text: 'There is no ' + assetOf(item.key).label.toLowerCase() + ' there.'} }
  if (typeof r === 'string') return {kind: 'say', text: r}
  if (r?.length) return {kind: 'ops', ops: [{k: 'delete', targets: r.map(x => ({kind: 'room', id: x.id})), what: r.length === 1 ? r[0].name : r.length + ' rooms (' + r.slice(0, 4).map(x => x.name).join(', ') + (r.length > 4 ? '…' : '') + ')'}]}
  if (/\b(?:building|block)\b/.test(t)) { const b = buildingIn(t, d, c); return b ? {kind: 'ops', ops: [{k: 'delete', targets: [{kind: 'building', id: b.id}], what: b.name}]} : askBuilding(d, t.trim()) }
  return {kind: 'say', text: 'Tell me exactly what to delete, for example “delete Room 104”. I ask again before anything large is deleted.'}
}

function count(t: string, d: SchoolDesign): Reply {
  if (/seat|student/.test(t)) return {kind: 'say', text: 'The campus seats ' + d.rooms.reduce((n, r) => n + seatsInRoom(d, r), 0) + ' students on ' + d.objects.filter(o => isSeatingBench(o.asset)).length + ' benches in ' + plural(d.rooms.filter(r => benchesIn(d, r.id).length).length, 'room') + '.'}
  if (/bench/.test(t)) return {kind: 'say', text: 'There are ' + plural(d.objects.filter(o => isSeatingBench(o.asset)).length, 'bench', 'benches') + ' on the campus.'}
  if (/floor/.test(t)) return {kind: 'say', text: d.buildings.map(b => b.name + ': ' + plural(b.floors.length, 'floor')).join(', ') || 'There are no buildings yet.'}
  if (/building|block/.test(t)) return {kind: 'say', text: 'There ' + (d.buildings.length === 1 ? 'is ' : 'are ') + plural(d.buildings.length, 'building') + (d.buildings.length ? ': ' + d.buildings.map(b => b.name).join(', ') : '') + '.'}
  const type = ROOMS.find(([re]) => re.test(t))?.[1]; if (type) { const l = d.rooms.filter(r => r.type === type); return {kind: 'say', text: l.length ? l.length + ' × ' + roomTypeLabel(type).toLowerCase() + ': ' + l.slice(0, 12).map(r => r.name).join(', ') + '.' : 'There is no ' + roomTypeLabel(type).toLowerCase() + ' yet.'} }
  if (/room/.test(t)) return {kind: 'say', text: 'There are ' + plural(d.rooms.length, 'room') + '. ' + ROOM_TYPES.map(x => [x.label, d.rooms.filter(r => r.type === x.value).length] as const).filter(x => x[1]).map(x => x[0] + ': ' + x[1]).join(', ')}
  const item = libraryItem(t); if (item) return {kind: 'say', text: 'There are ' + d.objects.filter(o => o.asset === item.key).length + ' × ' + assetOf(item.key).label.toLowerCase() + ' on the campus.'}
  return report(d)
}
/** What is finished and what is not, read from the design. */
export function report(d: SchoolDesign): Extract<Reply, {kind: 'say'}> {
  const p = inspectCampus(d), done = p.stages.filter(s => s.done), left = p.stages.filter(s => !s.done)
  const text = p.completed + ' of ' + p.total + ' pieces of work are done.' + (done.length ? '\nFinished: ' + done.map(s => s.title.toLowerCase()).join(', ') + '.' : '') + (left.length ? '\nStill open:\n' + left.map(s => { const m = s.tasks.filter(x => !x.done); return '• ' + s.title + ': ' + m.slice(0, 3).map(x => x.title).join(', ') + (m.length > 3 ? ' and ' + (m.length - 3) + ' more' : '') }).join('\n') : '\nNothing is left to do.')
  return {kind: 'say', text, offer: left.length ? [{label: 'Continue my campus design', text: 'Continue my campus design'}] : undefined}
}

/** Reads several instructions, each on the result of the ones before. */
export function read(text: string, d: SchoolDesign, c: Context): Reply { const r = readWords(text, d, c); return r.kind === 'ops' ? withSpace(r, d) : r }

/** New rooms need a building, and one more floor when every floor is full. Both are added as steps of their own, so the person sees them. */
function withSpace(r: Extract<Reply, {kind: 'ops'}>, d: SchoolDesign): Reply {
  if (!r.ops.some(o => o.k === 'room')) return r
  const sim = structuredClone(d), ops: Op[] = [], said: string[] = r.say ? [r.say] : [], go = (o: Op) => { const res = execute(sim, o); if (typeof res !== 'string') ops.push(o); return typeof res !== 'string' }
  for (const o of r.ops) {
    if (o.k !== 'room') { execute(sim, o); ops.push(o); continue }
    if (!sim.buildings.length) { said.push('There is no building yet, so I create one first.'); go(buildingFor(sim, r.ops.filter(x => x.k === 'room').length)) }
    if (go(o)) continue
    const fits = o.level === undefined && [...sim.buildings].filter(b => (!o.buildingId || b.id === o.buildingId) && b.floors.length < 8).sort((p, q) => q.width * q.depth - p.width * p.depth)[0]
    if (fits) {
      const before = structuredClone(sim), at = ops.length
      go({k: 'addFloor', id: fits.id}); if (sim.buildings.find(b => b.id === fits.id)!.floors.length === 2) go({k: 'stairs', id: fits.id})
      if (go(o)) { if (!said.some(x => x.includes('floor'))) said.push('The rooms need more space than ' + fits.name + ' has, so I add a floor.'); continue }
      Object.assign(sim, before); ops.length = at
    }
    ops.push(o)   // reported as not possible, with the reason
  }
  return {...r, ops, say: said.join(' ') || undefined}
}
function readWords(text: string, d: SchoolDesign, c: Context): Reply {
  if (/^show#/.test(text)) { const [, kind, id] = text.split('#') as [string, Selection['kind'], string]; return {kind: 'show', target: {kind, id}, say: 'Here it is.'} }
  const parts = text.split(/\n+|(?<!\d)[.;!](?=\s|$)|,?\s+(?:and )?then\s+|,?\s+and\s+(?=(?:add|create|build|put|place|set ?up|paint|make|furnish|remove|delete|rename|plant)\b)/i).map(s => s.trim()).filter(Boolean)
  if (parts.length < 2) return interpret(text, d, c)
  const whole = interpret(text, d, c); if (whole.kind === 'control' || whole.kind === 'walk') return whole
  const sim = structuredClone(d), ops: Op[] = [], last: {rooms: string[]; building?: string} = {rooms: []}
  for (const p of parts) {
    const r = interpret(p, sim, c, last)
    if (r.kind === 'control' && r.action === 'yes') continue
    if (r.kind !== 'ops') { if (ops.length && r.kind === 'say') return {kind: 'ops', ops, say: 'I did not understand “' + p + '”, so I leave that part out.'}; return r.kind === 'ask' ? {...r, retry: text.replace(p, r.retry)} : r }
    const rooms: string[] = []
    for (const o of r.ops) { ops.push(o); execute(sim, o); if (o.k === 'room') rooms.push(o.id); if (o.k === 'building') last.building = o.id }
    if (rooms.length) last.rooms = rooms
  }
  return {kind: 'ops', ops}
}

const HELP_SHORT = '• Create five classrooms\n• Add 20 wooden benches to Room 101\n• Change the building colour to white and orange\n• Continue my campus design'
const HELP = 'I work on the real design with the same tools you use. You can say:\n• Continue my campus design\n• Create an L-shaped building with 3 floors\n• Create five classrooms on the first floor\n• Add 20 wooden benches to Room 101\n• Arrange four students per bench\n• Add windows to the first-floor classrooms\n• Make the building exterior modern\n• Change the building colour to white and orange\n• Add a playground, parking and a garden\n• Add 2 cupboards to Room 101\n• Make Room 101 12 by 9\n• Check whether any classroom is missing furniture\n• Inspect the campus for overlapping objects\n• Take me inside the school using Walk Mode\n• Pause, resume, stop, undo'
