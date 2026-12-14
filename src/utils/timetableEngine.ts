// Deterministic timetable engine.
// The LLM may propose where lessons should go, but every lesson that is saved
// passes through this solver and validator, which enforce the hard rules.

export type EnginePeriod = { period_number: number; period_label: string; start_time: string; end_time: string; is_break: boolean; is_active: boolean }
export type EngineSubject = { id: string; standard_name: string; subject_name: string; subject_type: string; group_name: string | null }
export type EngineRequirement = { standard_name: string; section_name: string; subject_id: string; weekly_periods: number; double_periods: number; room_type: string; combined_group_key?: string | null }
export type EngineAssignment = { teacher_person_id: string; standard_name: string; section_name: string; subject_name: string | null; is_active: boolean }
export type EngineWorkload = { teacher_person_id: string; max_daily_periods: number; max_weekly_periods: number }
export type EngineFixedBlock = { standard_name: string | null; section_name: string | null; day_of_week: number; period_number: number; label: string; teacher_person_id: string | null; room_id: string | null }
export type EngineRoom = { id: string; room_name: string; room_type: string; capacity: number; is_active: boolean }
export type EngineSection = { standard_name: string; section_name: string; group_name: string; student_count: number }
export type EngineRow = {
  standard_name: string; section_name: string; day_of_week: number; period_number: number
  start_time: string; end_time: string; subject_id: string; teacher_person_id: string | null
  room_id: string | null; room_type: string; is_double_period: boolean; double_group_id: string | null; combined_group_key?: string | null
}
/** Map of sectionKey -> "day|period" -> subject_id, as proposed by the LLM. */
export type Proposal = Record<string, Record<string, string>>

export type EngineInput = {
  days: number[]
  periods: EnginePeriod[]
  sections: EngineSection[]
  subjects: EngineSubject[]
  requirements: EngineRequirement[]
  assignments: EngineAssignment[]
  teachers: { id: string; name: string }[]
  workloads: EngineWorkload[]
  fixedBlocks: EngineFixedBlock[]
  rooms: EngineRoom[]
  /** Rows that stay as they are: locked rows anywhere, and any rows of sections that are not being regenerated. */
  fixedRows: EngineRow[]
  proposal?: Proposal
  nodeLimit?: number
}

export type Gap = { severity: 'blocking' | 'warning'; scope: string; message: string; fix: string; kind?: 'teacher' | 'quota' | 'timing' | 'workload' | 'room' | 'combined' | 'other'; assign?: { standard_name: string; section_name: string; subject_id: string; subject_name: string } }
export type Violation = { severity: 'hard' | 'soft'; rule: string; message: string }
export type Unplaced = { sectionKey: string; subject_id: string; subject_name: string; count: number; reason: string }
export type EngineResult = {
  rows: EngineRow[]
  unplaced: Unplaced[]
  violations: Violation[]
  proposalKept: number
  proposalTotal: number
  complete: boolean
  nodes: number
  teacherLoad: Record<string, number>
}

export const DEFAULT_WORKLOAD = { max_daily_periods: 6, max_weekly_periods: 30 }
export const DAY_LABELS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const sectionKey = (standard: string, section: string) => standard + ' · ' + section
const slot = (day: number, period: number) => day + '|' + period

export const teachingPeriods = (periods: EnginePeriod[]) =>
  periods.filter(p => p.is_active && !p.is_break).sort((a, b) => a.period_number - b.period_number)

export const subjectsForSection = (subjects: EngineSubject[], section: EngineSection) =>
  subjects.filter(s => s.standard_name === section.standard_name && (!s.group_name || s.group_name === section.group_name))

/**
 * Teachers the administrator has explicitly allotted to this subject in this section.
 * A section allotment without a subject (class teacher) is NOT treated as a subject assignment:
 * the scheduler never picks a teacher on its own. Those teachers are returned in `general` only as suggestions.
 */
export const eligibleTeachers = (input: Pick<EngineInput, 'assignments' | 'teachers'>, standard: string, section: string, subjectName: string) => {
  const rows = input.assignments.filter(a => a.is_active && a.standard_name === standard && a.section_name === section)
  const known = new Set(input.teachers.map(t => t.id))
  const ids = [...new Set(rows.filter(a => a.subject_name && sameSubject(a.subject_name, subjectName)).map(a => a.teacher_person_id))].filter(id => known.has(id))
  const general = [...new Set(rows.filter(a => !a.subject_name).map(a => a.teacher_person_id))].filter(id => known.has(id) && !ids.includes(id))
  return { ids, specific: new Set(ids), general }
}

const SUBJECT_ALIASES: Record<string, string> = { maths: 'mathematics', math: 'mathematics', evs: 'environmentalstudies', cs: 'computerscience', pe: 'physicaleducation', pet: 'physicaleducation', socialscience: 'social', socialstudies: 'social' }
const normSubject = (v: string) => { const k = v.toLowerCase().replace(/[^a-z]/g, ''); return SUBJECT_ALIASES[k] || k }
export const sameSubject = (a: string, b: string) => normSubject(a) === normSubject(b)
/** Loose match used to suggest qualified teachers from their recorded subject (e.g. "Maths" ~ "Business Mathematics & Statistics"). */
export const subjectMatches = (recorded: string, subject: string) => {
  const a = normSubject(recorded), b = normSubject(subject)
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a))
}
/** Teaching range such as "6 - 10" or "KG - UKG". An empty range means no restriction is recorded. */
export const rangeCovers = (range: string | undefined, standard: string) => {
  if (!range?.trim()) return true
  if (/kg/i.test(range)) return /kg|kindergarten|pre/i.test(standard)
  const [min, max] = range.split('-').map(v => Number(v.trim()))
  const n = Number(standard.match(/\d+/)?.[0] || NaN)
  return Number.isFinite(min) && Number.isFinite(max) && n >= min && n <= max
}

export type TeacherCandidate = {
  id: string; name: string; status: 'eligible' | 'alternative' | 'blocked'
  qualified: boolean; inRange: boolean; alreadyInSection: boolean
  committed: number; limit: number; afterAssign: number; blockedPeriods: number; conflicts: number; reasons: string[]
}
/**
 * Deterministic suggestions for the Assign Teacher dialog. Nothing is assigned here; the administrator decides.
 * eligible = qualified for the subject, covers the standard, within workload, no clash with saved lessons.
 */
export function rankTeacherCandidates(
  input: Pick<EngineInput, 'assignments' | 'teachers' | 'workloads' | 'fixedBlocks' | 'requirements' | 'subjects' | 'fixedRows'>,
  teachers: { id: string; name: string; range?: string; subject?: string }[],
  target: { standard_name: string; section_name: string; subject_id: string; subject_name: string },
): TeacherCandidate[] {
  const req = input.requirements.find(r => r.standard_name === target.standard_name && r.section_name === target.section_name && r.subject_id === target.subject_id)
  const adds = req?.weekly_periods || 0
  const sectionSlots = input.fixedRows.filter(r => r.standard_name === target.standard_name && r.section_name === target.section_name && r.subject_id === target.subject_id)
  return teachers.map(t => {
    const mine = input.assignments.filter(a => a.is_active && a.teacher_person_id === t.id)
    const teachesSubjectElsewhere = mine.some(a => a.subject_name && sameSubject(a.subject_name, target.subject_name))
    const qualified = subjectMatches(t.subject || '', target.subject_name) || teachesSubjectElsewhere
    const inRange = rangeCovers(t.range, target.standard_name)
    const alreadyInSection = mine.some(a => a.standard_name === target.standard_name && a.section_name === target.section_name)
    let committed = 0
    for (const a of mine) {
      if (!a.subject_name) continue
      const r = input.requirements.find(q => q.standard_name === a.standard_name && q.section_name === a.section_name && input.subjects.some(s => s.id === q.subject_id && sameSubject(s.subject_name, a.subject_name!)))
      if (r) committed += r.weekly_periods
    }
    const limit = (input.workloads.find(w => w.teacher_person_id === t.id) || DEFAULT_WORKLOAD).max_weekly_periods
    const blockedPeriods = input.fixedBlocks.filter(b => b.teacher_person_id === t.id).length
    const conflicts = sectionSlots.filter(r => input.fixedRows.some(o => o.teacher_person_id === t.id && o.day_of_week === r.day_of_week && o.period_number === r.period_number && !(o.standard_name === r.standard_name && o.section_name === r.section_name))).length
    const reasons: string[] = []
    if (!qualified) reasons.push('Subject on record is ' + (t.subject || 'not recorded'))
    if (!inRange) reasons.push('Teaches ' + (t.range || '—') + ', not ' + target.standard_name)
    if (committed + adds > limit) reasons.push('Would reach ' + (committed + adds) + ' of ' + limit + ' weekly periods')
    if (conflicts) reasons.push(conflicts + ' clash(es) with saved lessons')
    const blocked = !inRange || committed + adds > limit || conflicts > 0
    const status: TeacherCandidate['status'] = blocked ? 'blocked' : qualified ? 'eligible' : 'alternative'
    return { id: t.id, name: t.name, status, qualified, inRange, alreadyInSection, committed, limit, afterAssign: committed + adds, blockedPeriods, conflicts, reasons }
  }).sort((a, b) => ['eligible', 'alternative', 'blocked'].indexOf(a.status) - ['eligible', 'alternative', 'blocked'].indexOf(b.status) || Number(b.alreadyInSection) - Number(a.alreadyInSection) || a.afterAssign - b.afterAssign || a.name.localeCompare(b.name))
}

const workloadFor = (input: Pick<EngineInput, 'workloads'>, teacherId: string) =>
  input.workloads.find(w => w.teacher_person_id === teacherId) || DEFAULT_WORKLOAD

const fixedBlockAt = (input: Pick<EngineInput, 'fixedBlocks'>, standard: string, section: string, day: number, period: number, teacherId?: string | null, roomId?: string | null) =>
  input.fixedBlocks.find(b => b.day_of_week === day && b.period_number === period && (
    (b.standard_name && b.standard_name === standard && (!b.section_name || b.section_name === section)) ||
    (!b.standard_name && !b.teacher_person_id && !b.room_id) ||
    (!!teacherId && b.teacher_person_id === teacherId) ||
    (!!roomId && b.room_id === roomId)
  ))

/** Checks that the data needed to schedule the selected sections exists. Nothing is invented: missing data is reported. */
export function analyseReadiness(input: EngineInput): Gap[] {
  const gaps: Gap[] = []
  const periods = teachingPeriods(input.periods)
  if (!periods.length) gaps.push({ severity: 'blocking', kind: 'timing', scope: 'School timings', message: 'No period grid is set for this academic year.', fix: 'Set the school day in Scheduling setup → Time grid.' })
  if (!input.days.length) gaps.push({ severity: 'blocking', scope: 'Working days', message: 'No working days are selected.', fix: 'Choose at least one working day.' })
  if (!input.sections.length) gaps.push({ severity: 'blocking', scope: 'Selection', message: 'No sections are selected.', fix: 'Select standards and sections in Step 1.' })
  const capacity = periods.length * input.days.length
  for (const section of input.sections) {
    const key = sectionKey(section.standard_name, section.section_name)
    const subjects = subjectsForSection(input.subjects, section)
    if (!subjects.length) {
      gaps.push({ severity: 'blocking', scope: key, message: 'No active subjects are assigned to this standard' + (section.group_name ? ' / ' + section.group_name : '') + '.', fix: 'Add subjects on the Subjects page.' })
      continue
    }
    const reqs = input.requirements.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name && subjects.some(s => s.id === r.subject_id))
    const missing = subjects.filter(s => !reqs.some(r => r.subject_id === s.id))
    if (missing.length) gaps.push({ severity: 'blocking', kind: 'quota', scope: key, message: 'Weekly periods are not set for ' + missing.map(s => s.subject_name).join(', ') + '.', fix: 'Set weekly periods in Scheduling setup → Subject quotas.' })
    const total = reqs.reduce((sum, r) => sum + r.weekly_periods, 0)
    const blocked = new Set(input.fixedBlocks.filter(b => input.days.includes(b.day_of_week) && ((!b.standard_name && !b.teacher_person_id && !b.room_id) || (b.standard_name === section.standard_name && (!b.section_name || b.section_name === section.section_name)))).map(b => slot(b.day_of_week, b.period_number))).size
    const freeSlots = capacity - blocked
    if (periods.length && total > freeSlots) gaps.push({ severity: 'blocking', scope: key, message: 'Needs ' + total + ' periods a week but only ' + freeSlots + ' teaching slots exist on the selected days.', fix: 'Reduce weekly periods or add working days / periods.' })
    for (const req of reqs) {
      const subject = subjects.find(s => s.id === req.subject_id)!
      const teachers = eligibleTeachers(input, section.standard_name, section.section_name, subject.subject_name)
      if (!teachers.ids.length) gaps.push({ severity: 'blocking', kind: 'teacher', scope: key, message: 'Teacher assignment missing for ' + subject.subject_name + '.', fix: 'Click Assign teacher. The scheduler never assigns a teacher on its own.', assign: { standard_name: section.standard_name, section_name: section.section_name, subject_id: subject.id, subject_name: subject.subject_name } })
      if (req.combined_group_key) {
        const partners = input.requirements.filter(r => r.combined_group_key === req.combined_group_key && r.subject_id === req.subject_id && !(r.standard_name === req.standard_name && r.section_name === req.section_name))
        const missingPartners = partners.filter(r => !input.sections.some(s => s.standard_name === r.standard_name && s.section_name === r.section_name))
        if (missingPartners.length) gaps.push({ severity: 'blocking', kind: 'combined', scope: key, message: subject.subject_name + ' is a combined class with ' + missingPartners.map(r => sectionKey(r.standard_name, r.section_name)).join(', ') + ', which is not selected.', fix: 'Select every section of the combined class.' })
        if (partners.some(r => r.weekly_periods !== req.weekly_periods)) gaps.push({ severity: 'blocking', kind: 'combined', scope: key, message: 'Combined class ' + subject.subject_name + ' has different weekly periods across its sections.', fix: 'Make the weekly periods equal in Scheduling setup → Subject quotas.' })
      }
      if (req.double_periods * 2 > req.weekly_periods) gaps.push({ severity: 'blocking', scope: key, message: subject.subject_name + ' has more double periods than its weekly total.', fix: 'Fix the quota in Scheduling setup.' })
      const roomsOfType = input.rooms.filter(r => r.is_active && r.room_type === req.room_type && r.capacity >= section.student_count)
      if (!roomsOfType.length) gaps.push({ severity: 'warning', kind: 'room', scope: key, message: 'No registered ' + req.room_type.replace(/_/g, ' ') + ' fits ' + subject.subject_name + ' (' + section.student_count + ' students). Lessons are scheduled without a room and cannot be published until one is added.', fix: 'Add rooms in Scheduling setup → Rooms.' })
    }
  }
  // Teacher demand against workload limits (only when a teacher is the sole option).
  const demand: Record<string, number> = {}
  const seenCombined = new Set<string>()
  for (const section of input.sections) {
    for (const req of input.requirements.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name)) {
      const subject = input.subjects.find(s => s.id === req.subject_id); if (!subject) continue
      const ids = eligibleTeachers(input, section.standard_name, section.section_name, subject.subject_name).ids
      if (req.combined_group_key) { const ck = req.combined_group_key + '|' + req.subject_id; if (seenCombined.has(ck)) continue; seenCombined.add(ck) }
      if (ids.length === 1) demand[ids[0]] = (demand[ids[0]] || 0) + req.weekly_periods
    }
  }
  for (const [teacherId, need] of Object.entries(demand)) {
    const existing = input.fixedRows.filter(r => r.teacher_person_id === teacherId).length
    const limit = workloadFor(input, teacherId).max_weekly_periods
    if (need + existing > limit) {
      const name = input.teachers.find(t => t.id === teacherId)?.name || teacherId
      gaps.push({ severity: 'blocking', kind: 'workload', scope: 'Teacher workload', message: name + ' would need ' + (need + existing) + ' periods a week (limit ' + limit + ').', fix: 'Allot another teacher or raise the limit in Scheduling setup → Workload.' })
    }
  }
  if (input.sections.length) gaps.push({ severity: 'warning', scope: 'Teacher availability', message: 'The app has no teacher availability records. Teachers are treated as available in every period except fixed blocks assigned to them.', fix: 'Add teacher-specific fixed blocks in Scheduling setup to mark unavailable periods.' })
  return gaps
}

type Lesson = { id: string; section: EngineSection; key: string; subject: EngineSubject; req: EngineRequirement; length: 1 | 2; doubleGroup: string | null; teachers: string[]; specific: Set<string>; members: EngineSection[]; keys: string[]; combinedKey: string | null; students: number }
type Candidate = { day: number; periods: EnginePeriod[]; teacher: string }

const uuid = () => (globalThis.crypto && 'randomUUID' in globalThis.crypto ? globalThis.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16) }))

const uuid5 = (base: string, salt: string) => { let h = 0; for (const ch of salt) h = (h * 31 + ch.charCodeAt(0)) >>> 0; const hex = h.toString(16).padStart(8, '0'); return hex + base.slice(8) }

/** Builds a clash-free timetable for the selected sections. Uses the LLM proposal as a preference only. */
export function solveTimetable(input: EngineInput): EngineResult {
  const periods = teachingPeriods(input.periods)
  const days = [...input.days].sort()
  const nodeLimit = input.nodeLimit ?? 120000

  // Occupancy from rows that stay unchanged.
  const sectionBusy = new Set<string>(), teacherBusy = new Set<string>(), roomBusy = new Set<string>()
  const teacherDay: Record<string, number> = {}, teacherWeek: Record<string, number> = {}
  const addLoad = (teacher: string, day: number, n: number) => { teacherDay[teacher + '|' + day] = (teacherDay[teacher + '|' + day] || 0) + n; teacherWeek[teacher] = (teacherWeek[teacher] || 0) + n }
  for (const r of input.fixedRows) {
    sectionBusy.add(sectionKey(r.standard_name, r.section_name) + '|' + slot(r.day_of_week, r.period_number))
    if (r.teacher_person_id && !teacherBusy.has(r.teacher_person_id + '|' + slot(r.day_of_week, r.period_number))) { teacherBusy.add(r.teacher_person_id + '|' + slot(r.day_of_week, r.period_number)); addLoad(r.teacher_person_id, r.day_of_week, 1) }
    if (r.room_id) roomBusy.add(r.room_id + '|' + slot(r.day_of_week, r.period_number))
  }

  // Lessons still to place (locked rows count toward the weekly quota).
  const lessons: Lesson[] = []
  const unplaced: Unplaced[] = []
  const handled = new Set<string>()
  for (const section of input.sections) {
    const key = sectionKey(section.standard_name, section.section_name)
    for (const req of input.requirements.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name)) {
      const subject = subjectsForSection(input.subjects, section).find(s => s.id === req.subject_id); if (!subject) continue
      if (handled.has(key + '|' + subject.id)) continue
      // Combined class: every selected section sharing the combined key and subject is taught together.
      const members = req.combined_group_key
        ? input.sections.filter(s => input.requirements.some(r => r.standard_name === s.standard_name && r.section_name === s.section_name && r.subject_id === req.subject_id && r.combined_group_key === req.combined_group_key))
        : [section]
      members.forEach(m => handled.add(sectionKey(m.standard_name, m.section_name) + '|' + subject.id))
      const keys = members.map(m => sectionKey(m.standard_name, m.section_name))
      const prior = input.fixedRows.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name && r.subject_id === subject.id)
      const priorDoubles = new Set(prior.filter(r => r.double_group_id).map(r => r.double_group_id)).size
      const remaining = Math.max(0, req.weekly_periods - prior.length)
      const doubles = Math.min(Math.max(0, req.double_periods - priorDoubles), Math.floor(remaining / 2))
      const perMember = members.map(m => eligibleTeachers(input, m.standard_name, m.section_name, subject.subject_name).ids)
      const teachers = perMember[0].filter(id => perMember.every(list => list.includes(id)))
      const specific = new Set(teachers)
      const label = keys.join(' + ')
      if (!teachers.length) {
        if (remaining) unplaced.push({ sectionKey: label, subject_id: subject.id, subject_name: subject.subject_name, count: remaining, reason: members.length > 1 ? 'No single teacher is assigned to this subject in every section of the combined class.' : 'No teacher is assigned to this subject. Assign one before generating.' })
        continue
      }
      const students = members.reduce((sum, m) => sum + m.student_count, 0)
      const base = { section, key, subject, req, teachers, specific, members, keys, combinedKey: members.length > 1 ? req.combined_group_key || null : null, students }
      for (let i = 0; i < doubles; i++) lessons.push({ ...base, id: label + subject.id + 'D' + i, length: 2, doubleGroup: uuid() })
      for (let i = 0; i < remaining - doubles * 2; i++) lessons.push({ ...base, id: label + subject.id + 'S' + i, length: 1, doubleGroup: null })
    }
  }

  const blockFor = (p: EnginePeriod, length: 1 | 2) => {
    if (length === 1) return [p]
    const next = periods.find(x => x.period_number > p.period_number)
    const between = input.periods.some(x => x.is_active && x.is_break && x.period_number > p.period_number && next && x.period_number < next.period_number)
    return next && !between && next.start_time.slice(0, 5) === p.end_time.slice(0, 5) ? [p, next] : null
  }

  // Domains: every (day, block, teacher) not blocked by fixed events.
  const domains = lessons.map(lesson => {
    const cands: Candidate[] = []
    for (const day of days) for (const p of periods) {
      const block = blockFor(p, lesson.length); if (!block) continue
      for (const teacher of lesson.teachers) {
        if (block.some(b => lesson.members.some(m => fixedBlockAt(input, m.standard_name, m.section_name, day, b.period_number, teacher)))) continue
        cands.push({ day, periods: block, teacher })
      }
    }
    return { lesson, cands }
  })

  const placed: { lesson: Lesson; c: Candidate }[] = []
  const subjectDay: Record<string, number> = {}
  const sectionDay: Record<string, number> = {}
  const sectionSubjectTeacher: Record<string, string> = {}
  const proposalFor = (lesson: Lesson) => input.proposal?.[lesson.key] || {}
  const tally = (lesson: Lesson, c: Candidate, sign: 1 | -1) => {
    for (const p of c.periods) {
      const s = slot(c.day, p.period_number)
      for (const k of lesson.keys) { if (sign > 0) sectionBusy.add(k + '|' + s); else sectionBusy.delete(k + '|' + s) }
      if (sign > 0) teacherBusy.add(c.teacher + '|' + s); else teacherBusy.delete(c.teacher + '|' + s)
    }
    addLoad(c.teacher, c.day, sign * lesson.length)
    for (const k of lesson.keys) {
      const sd = k + '|' + lesson.subject.id + '|' + c.day
      subjectDay[sd] = (subjectDay[sd] || 0) + sign * lesson.length
      sectionDay[k + '|' + c.day] = (sectionDay[k + '|' + c.day] || 0) + sign * lesson.length
    }
  }
  const feasible = (lesson: Lesson, c: Candidate) => {
    const lim = workloadFor(input, c.teacher)
    if ((teacherDay[c.teacher + '|' + c.day] || 0) + lesson.length > lim.max_daily_periods) return false
    if ((teacherWeek[c.teacher] || 0) + lesson.length > lim.max_weekly_periods) return false
    return c.periods.every(p => lesson.keys.every(k => !sectionBusy.has(k + '|' + slot(c.day, p.period_number))) && !teacherBusy.has(c.teacher + '|' + slot(c.day, p.period_number)))
  }
  const subjectAt = (key: string, day: number, period: number) => {
    const hit = placed.find(x => x.lesson.key === key && x.c.day === day && x.c.periods.some(p => p.period_number === period))
    if (hit) return hit.lesson.subject.id
    return input.fixedRows.find(r => sectionKey(r.standard_name, r.section_name) === key && r.day_of_week === day && r.period_number === period)?.subject_id
  }
  const cost = (lesson: Lesson, c: Candidate) => {
    let score = 0
    const proposal = proposalFor(lesson)
    if (c.periods.every(p => proposal[slot(c.day, p.period_number)] === lesson.subject.id)) score -= 30
    const sameDay = subjectDay[lesson.key + '|' + lesson.subject.id + '|' + c.day] || 0
    score += sameDay * 18 // spread across the week
    const idx = periods.findIndex(p => p.period_number === c.periods[0].period_number)
    const last = periods.findIndex(p => p.period_number === c.periods[c.periods.length - 1].period_number)
    const before = idx > 0 ? subjectAt(lesson.key, c.day, periods[idx - 1].period_number) : undefined
    const after = last < periods.length - 1 ? subjectAt(lesson.key, c.day, periods[last + 1].period_number) : undefined
    if (before === lesson.subject.id || after === lesson.subject.id) score += 25 // avoid back-to-back repeats
    const tKey = lesson.key + '|' + lesson.subject.id
    if (sectionSubjectTeacher[tKey] && sectionSubjectTeacher[tKey] !== c.teacher) score += 40 // keep one teacher per subject per section
    if (lesson.specific.size && !lesson.specific.has(c.teacher)) score += 45 // prefer the subject teacher over a general class allotment
    if (/math|physics|chemistry|accountancy/i.test(lesson.subject.subject_name) && idx >= Math.ceil(periods.length / 2)) score += 3
    score += (teacherDay[c.teacher + '|' + c.day] || 0) * 2 // balance teacher's daily load
    score += (sectionDay[lesson.key + '|' + c.day] || 0) * 3 // balance the section's days
    return score
  }

  let nodes = 0
  domains.sort((a, b) => a.cands.length - b.cands.length || b.lesson.length - a.lesson.length)
  const recurse = (i: number): boolean => {
    if (i >= domains.length) return true
    if (++nodes > nodeLimit) return false
    const { lesson, cands } = domains[i]
    const options = cands.filter(c => feasible(lesson, c)).map(c => ({ c, s: cost(lesson, c) })).sort((a, b) => a.s - b.s)
    for (const { c } of options.slice(0, 24)) {
      const tKey = lesson.key + '|' + lesson.subject.id
      const prevTeacher = sectionSubjectTeacher[tKey]
      tally(lesson, c, 1); placed.push({ lesson, c }); if (!prevTeacher) sectionSubjectTeacher[tKey] = c.teacher
      if (recurse(i + 1)) return true
      placed.pop(); tally(lesson, c, -1); if (!prevTeacher) delete sectionSubjectTeacher[tKey]
      if (nodes > nodeLimit) return false
    }
    return false
  }
  let complete = recurse(0)

  if (!complete) {
    // Greedy pass so the administrator still sees a partial plan and an exact list of what could not be placed.
    while (placed.length) { const x = placed.pop()!; tally(x.lesson, x.c, -1) }
    for (const k of Object.keys(sectionSubjectTeacher)) delete sectionSubjectTeacher[k]
    const missed: Record<string, { lesson: Lesson; count: number; reason: string }> = {}
    for (const { lesson, cands } of domains) {
      const best = cands.filter(c => feasible(lesson, c)).map(c => ({ c, s: cost(lesson, c) })).sort((a, b) => a.s - b.s)[0]
      if (best) { tally(lesson, best.c, 1); placed.push({ lesson, c: best.c }); const tKey = lesson.key + '|' + lesson.subject.id; sectionSubjectTeacher[tKey] ||= best.c.teacher; continue }
      const id = lesson.key + '|' + lesson.subject.id
      const reason = !cands.length && lesson.length === 2 ? 'No two back-to-back teaching periods are free of breaks and fixed events for a double period.' : !cands.length ? 'Every period is blocked by fixed events for the allotted teacher(s).'
        : cands.every(c => lesson.teachers.every(t => (teacherWeek[t] || 0) + lesson.length > workloadFor(input, t).max_weekly_periods)) ? 'The allotted teacher(s) reached their weekly workload limit.'
          : 'No period is free for both the section and an allotted teacher' + (lesson.length === 2 ? ' (double period needs two adjacent periods).' : '.')
      missed[id] = { lesson, count: (missed[id]?.count || 0) + lesson.length, reason }
    }
    for (const m of Object.values(missed)) unplaced.push({ sectionKey: m.lesson.key, subject_id: m.lesson.subject.id, subject_name: m.lesson.subject.subject_name, count: m.count, reason: m.reason })
    complete = false
  }

  // Rooms: assign a free registered room of the right type and size. Missing rooms are reported, never invented.
  const rows: EngineRow[] = []
  const homeRoom: Record<string, string> = {}
  for (const { lesson, c } of placed.sort((a, b) => a.c.day - b.c.day || a.c.periods[0].period_number - b.c.periods[0].period_number)) {
    const home = homeRoom[lesson.key]
    const room = input.rooms
      .filter(r => r.is_active && r.room_type === lesson.req.room_type && r.capacity >= lesson.students)
      .sort((a, b) => Number(b.id === home) - Number(a.id === home) || a.capacity - b.capacity)
      .find(r => c.periods.every(p => !roomBusy.has(r.id + '|' + slot(c.day, p.period_number)) && !fixedBlockAt(input, '', '', c.day, p.period_number, null, r.id)))
    c.periods.forEach((p, i) => {
      if (room) { roomBusy.add(room.id + '|' + slot(c.day, p.period_number)); if (lesson.req.room_type === 'classroom' && lesson.members.length === 1) homeRoom[lesson.key] ||= room.id }
      for (const m of lesson.members) rows.push({
        standard_name: m.standard_name, section_name: m.section_name, day_of_week: c.day, period_number: p.period_number,
        start_time: p.start_time, end_time: p.end_time, subject_id: lesson.subject.id, teacher_person_id: c.teacher, room_id: room?.id || null,
        room_type: lesson.req.room_type, is_double_period: lesson.length === 2 && i === 0,
        double_group_id: lesson.doubleGroup && lesson.members.length > 1 ? (m === lesson.members[0] ? lesson.doubleGroup : uuid5(lesson.doubleGroup, m.section_name)) : lesson.doubleGroup,
        combined_group_key: lesson.combinedKey,
      })
    })
  }

  let proposalTotal = 0, proposalKept = 0
  if (input.proposal) for (const [key, cells] of Object.entries(input.proposal)) for (const [s, subjectId] of Object.entries(cells)) {
    if (!input.sections.some(x => sectionKey(x.standard_name, x.section_name) === key)) continue
    proposalTotal++
    const [d, p] = s.split('|').map(Number)
    if (rows.some(r => sectionKey(r.standard_name, r.section_name) === key && r.day_of_week === d && r.period_number === p && r.subject_id === subjectId)) proposalKept++
  }

  const violations = validateTimetable(input, rows)
  const teacherLoad: Record<string, number> = {}
  const counted = new Set<string>()
  for (const r of [...input.fixedRows, ...rows]) {
    if (!r.teacher_person_id) continue
    const k = r.teacher_person_id + '|' + r.day_of_week + '|' + r.period_number
    if (counted.has(k)) continue
    counted.add(k); teacherLoad[r.teacher_person_id] = (teacherLoad[r.teacher_person_id] || 0) + 1
  }
  return { rows, unplaced, violations, proposalKept, proposalTotal, complete: complete && !unplaced.length, nodes, teacherLoad }
}

/** Independent validator. Re-checks every hard rule on the final rows (generated or manually edited). */
export function validateTimetable(input: EngineInput, rows: EngineRow[]): Violation[] {
  const v: Violation[] = []
  const periods = input.periods.filter(p => p.is_active)
  const all = [...input.fixedRows, ...rows]
  const name = (id: string | null) => input.teachers.find(t => t.id === id)?.name || id || 'Unassigned'
  const subj = (id: string) => input.subjects.find(s => s.id === id)?.subject_name || 'Unknown subject'
  const seenSection = new Map<string, EngineRow>(), seenTeacher = new Map<string, EngineRow>(), seenRoom = new Map<string, EngineRow>()
  const daily: Record<string, number> = {}, weekly: Record<string, number> = {}
  for (const r of all) {
    const key = sectionKey(r.standard_name, r.section_name)
    const where = key + ', ' + DAY_LABELS[r.day_of_week] + ' P' + r.period_number
    const s = slot(r.day_of_week, r.period_number)
    const sk = key + '|' + s
    if (seenSection.has(sk)) v.push({ severity: 'hard', rule: 'Section clash', message: where + ' has two subjects (' + subj(seenSection.get(sk)!.subject_id) + ' and ' + subj(r.subject_id) + ').' })
    seenSection.set(sk, r)
    if (r.teacher_person_id) {
      const tk = r.teacher_person_id + '|' + s
      const other = seenTeacher.get(tk)
      const combined = other && r.combined_group_key && other.combined_group_key === r.combined_group_key && other.subject_id === r.subject_id
      if (other && !combined) v.push({ severity: 'hard', rule: 'Teacher clash', message: name(r.teacher_person_id) + ' is in ' + sectionKey(other.standard_name, other.section_name) + ' and ' + key + ' on ' + DAY_LABELS[r.day_of_week] + ' P' + r.period_number + '.' })
      seenTeacher.set(tk, r)
      if (!combined) {
        daily[r.teacher_person_id + '|' + r.day_of_week] = (daily[r.teacher_person_id + '|' + r.day_of_week] || 0) + 1
        weekly[r.teacher_person_id] = (weekly[r.teacher_person_id] || 0) + 1
      }
    }
    if (r.room_id) {
      const rk = r.room_id + '|' + s
      const otherRoom = seenRoom.get(rk)
      if (otherRoom && !(r.combined_group_key && otherRoom.combined_group_key === r.combined_group_key && otherRoom.subject_id === r.subject_id)) v.push({ severity: 'hard', rule: 'Room clash', message: 'Room ' + (input.rooms.find(x => x.id === r.room_id)?.room_name || r.room_id) + ' is double-booked on ' + DAY_LABELS[r.day_of_week] + ' P' + r.period_number + '.' })
      seenRoom.set(rk, r)
    }
  }
  for (const r of rows) {
    const key = sectionKey(r.standard_name, r.section_name)
    const where = key + ', ' + DAY_LABELS[r.day_of_week] + ' P' + r.period_number
    const period = periods.find(p => p.period_number === r.period_number)
    if (!period) v.push({ severity: 'hard', rule: 'School timings', message: where + ' is outside the period grid.' })
    else if (period.is_break) v.push({ severity: 'hard', rule: 'Breaks', message: where + ' falls in ' + period.period_label + '.' })
    if (!input.days.includes(r.day_of_week)) v.push({ severity: 'hard', rule: 'Working days', message: where + ' is not a working day.' })
    const block = fixedBlockAt(input, r.standard_name, r.section_name, r.day_of_week, r.period_number, r.teacher_person_id, r.room_id)
    if (block) v.push({ severity: 'hard', rule: 'Fixed event', message: where + ' overlaps ' + block.label + '.' })
    const section = input.sections.find(s => s.standard_name === r.standard_name && s.section_name === r.section_name)
    const subject = input.subjects.find(s => s.id === r.subject_id)
    if (!r.teacher_person_id) v.push({ severity: 'hard', rule: 'Teacher eligibility', message: where + ' (' + subj(r.subject_id) + ') has no teacher.' })
    else if (subject && section && !eligibleTeachers(input, r.standard_name, r.section_name, subject.subject_name).ids.includes(r.teacher_person_id)) v.push({ severity: 'hard', rule: 'Teacher eligibility', message: name(r.teacher_person_id) + ' is not allotted to teach ' + subject.subject_name + ' in ' + key + '.' })
  }
  for (const [k, n] of Object.entries(daily)) {
    const [teacher, day] = k.split('|')
    const lim = workloadFor(input, teacher)
    if (n > lim.max_daily_periods) v.push({ severity: 'hard', rule: 'Workload', message: name(teacher) + ' has ' + n + ' periods on ' + DAY_LABELS[Number(day)] + ' (limit ' + lim.max_daily_periods + ').' })
  }
  for (const [teacher, n] of Object.entries(weekly)) {
    const lim = workloadFor(input, teacher)
    if (n > lim.max_weekly_periods) v.push({ severity: 'hard', rule: 'Workload', message: name(teacher) + ' has ' + n + ' periods this week (limit ' + lim.max_weekly_periods + ').' })
  }
  // Weekly quota and distribution.
  const tp = teachingPeriods(input.periods)
  for (const section of input.sections) {
    const key = sectionKey(section.standard_name, section.section_name)
    const mine = all.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name)
    for (const req of input.requirements.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name)) {
      if (!subjectsForSection(input.subjects, section).some(s => s.id === req.subject_id)) continue
      const count = mine.filter(r => r.subject_id === req.subject_id).length
      if (count !== req.weekly_periods) v.push({ severity: 'hard', rule: 'Weekly periods', message: key + ': ' + subj(req.subject_id) + ' has ' + count + ' of ' + req.weekly_periods + ' weekly periods.' })
    }
    for (const day of input.days) {
      const ordered = tp.map(p => mine.find(r => r.day_of_week === day && r.period_number === p.period_number))
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1], b = ordered[i]
        if (a && b && a.subject_id === b.subject_id && !(a.double_group_id && a.double_group_id === b.double_group_id)) v.push({ severity: 'soft', rule: 'Back-to-back', message: key + ': ' + subj(a.subject_id) + ' runs twice in a row on ' + DAY_LABELS[day] + '.' })
      }
      const perSubject: Record<string, number> = {}
      mine.filter(r => r.day_of_week === day).forEach(r => { perSubject[r.subject_id] = (perSubject[r.subject_id] || 0) + 1 })
      for (const [id, n] of Object.entries(perSubject)) if (n > 2) v.push({ severity: 'soft', rule: 'Distribution', message: key + ': ' + subj(id) + ' appears ' + n + ' times on ' + DAY_LABELS[day] + '.' })
    }
  }
  for (const r of rows) if (!r.room_id) { v.push({ severity: 'soft', rule: 'Rooms', message: 'Some lessons have no registered room. Add rooms before publishing.' }); break }
  return v
}

/** Compact, id-light summary of the scheduling problem for the LLM. No personal data beyond teacher names and ids. */
export function buildLlmBrief(input: EngineInput) {
  const periods = teachingPeriods(input.periods)
  return {
    working_days: input.days.map(d => ({ day: d, name: DAY_LABELS[d] })),
    teaching_periods: periods.map(p => ({ period: p.period_number, label: p.period_label, start: p.start_time.slice(0, 5), end: p.end_time.slice(0, 5) })),
    breaks: input.periods.filter(p => p.is_active && p.is_break).map(p => ({ after_period: p.period_number - 1, label: p.period_label, start: p.start_time.slice(0, 5), end: p.end_time.slice(0, 5) })),
    sections: input.sections.map(section => {
      const key = sectionKey(section.standard_name, section.section_name)
      return {
        section_key: key,
        group: section.group_name || null,
        students: section.student_count,
        locked_slots: input.fixedRows.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name).map(r => ({ day: r.day_of_week, period: r.period_number, subject_id: r.subject_id })),
        blocked_slots: input.fixedBlocks.filter(b => (!b.standard_name && !b.teacher_person_id && !b.room_id) || (b.standard_name === section.standard_name && (!b.section_name || b.section_name === section.section_name))).map(b => ({ day: b.day_of_week, period: b.period_number, label: b.label })),
        subjects: input.requirements.filter(r => r.standard_name === section.standard_name && r.section_name === section.section_name).flatMap(req => {
          const subject = subjectsForSection(input.subjects, section).find(s => s.id === req.subject_id); if (!subject) return []
          return [{ subject_id: subject.id, name: subject.subject_name, category: subject.subject_type, weekly_periods: req.weekly_periods, double_periods: req.double_periods, assigned_teachers: eligibleTeachers(input, section.standard_name, section.section_name, subject.subject_name).ids, combined_class: req.combined_group_key || null }]
        }),
      }
    }),
    teachers: [...new Set(input.sections.flatMap(section => input.assignments.filter(a => a.is_active && a.standard_name === section.standard_name && a.section_name === section.section_name).map(a => a.teacher_person_id)))].map(id => {
      const lim = workloadFor(input, id)
      return { teacher_id: id, name: input.teachers.find(t => t.id === id)?.name || id, max_daily: lim.max_daily_periods, max_weekly: lim.max_weekly_periods, already_booked: input.fixedRows.filter(r => r.teacher_person_id === id).map(r => ({ day: r.day_of_week, period: r.period_number })) }
    }),
  }
}
