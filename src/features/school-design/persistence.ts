import {supabase} from '../../lib/supabase'
import {DESIGN_SCHEMA, fromLegacyWorld, mergeExamRooms, newDesign, type ExamRoomRow} from './defaults'
import type {SchoolDesign} from './types'

/**
 * Designs are saved in public.school_design_projects (one row per school) with snapshots in
 * public.school_design_versions. Every save is also mirrored to localStorage so work survives a
 * lost connection, and so the editor still works if the tables are not deployed yet.
 */
const localKey = (schoolId: string) => 'acadamix-school-design:' + schoolId
const localVersionsKey = (schoolId: string) => 'acadamix-school-design-versions:' + schoolId
const LEGACY_KEY = 'acadamix-school-world'

export interface VersionEntry { id: string; label: string; createdAt: string; source: 'cloud' | 'device'; design?: SchoolDesign }

let cloudAvailable: boolean | null = null
const missingTable = (e: {code?: string; message?: string} | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /school_design_projects|school_design_versions/.test(e.message ?? '') && /not find|does not exist/i.test(e.message ?? ''))

export function isValidDesign(d: unknown): d is SchoolDesign {
  const v = d as SchoolDesign
  return !!v && typeof v === 'object' && v.schemaVersion === DESIGN_SCHEMA && Array.isArray(v.buildings) && Array.isArray(v.rooms) && Array.isArray(v.objects) && !!v.campus
}

/** Fill in fields added after a design was saved so older saves keep opening. */
export function normalizeDesign(d: SchoolDesign): SchoolDesign {
  return {...newDesign(d.name), ...d, templates: Array.isArray(d.templates) ? d.templates : [],
    buildings: d.buildings.map(b => Object.assign({entranceSide: 'south', entranceOffset: 0.5, wallThickness: 0.25, color: '#EAD9BB', roofColor: '#B3AA9C'}, b)),
    rooms: d.rooms.map(r => Object.assign({doorSide: 'none', doorOffset: 0.85, windowSide: 'north', floorMaterial: 'tiles', wallColor: '#F3E8D2', standard: '', section: '', examAvailable: true}, r)),
    objects: d.objects.map(o => Object.assign({y: 0, rotation: 0}, o))}
}

function readLocal(schoolId: string): SchoolDesign | null {
  try {
    const raw = localStorage.getItem(localKey(schoolId))
    const parsed = raw ? JSON.parse(raw) : null
    return isValidDesign(parsed) ? normalizeDesign(parsed) : null
  } catch { return null }
}

export function writeLocal(schoolId: string, design: SchoolDesign) {
  try { localStorage.setItem(localKey(schoolId), JSON.stringify(design)) } catch { /* storage full: cloud copy still saves */ }
}

export interface LoadResult { design: SchoolDesign; source: 'cloud' | 'device' | 'migrated' | 'new'; message: string; cloud: boolean }

export async function loadDesign(schoolId: string, schoolName: string): Promise<LoadResult> {
  let cloudDesign: SchoolDesign | null = null
  if (schoolId) {
    const {data, error} = await supabase.from('school_design_projects').select('design,updated_at').eq('school_id', schoolId).maybeSingle()
    if (error) cloudAvailable = missingTable(error) ? false : cloudAvailable
    else { cloudAvailable = true; if (isValidDesign(data?.design)) cloudDesign = normalizeDesign(data!.design as SchoolDesign) }
  }
  const local = readLocal(schoolId)
  // the newer of cloud and device wins, so offline edits are not lost
  let design: SchoolDesign | null = cloudDesign
  let source: LoadResult['source'] = 'cloud'
  if (local && (!cloudDesign || local.updatedAt > cloudDesign.updatedAt)) { design = local; source = 'device' }
  let message = ''
  if (!design) {
    let legacy: unknown = null
    try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null') } catch { legacy = null }
    design = fromLegacyWorld(legacy, schoolName || 'School campus')
    source = design ? 'migrated' : 'new'
    if (design) message = 'Your previous Classroom Designer layout was converted to School Design. The old copy is kept on this device.'
    design = design ?? newDesign(schoolName || 'School campus')
  }
  // link or import rooms that Seat Allotment already uses
  if (schoolId) {
    const {data: rows, error} = await supabase.from('school_exam_rooms')
      .select('id,room_name,room_type,capacity,is_active,bench_layout,floor_number,allotted_standard,allotted_section,room_width_ft,room_length_ft,wing_side')
      .eq('school_id', schoolId).order('room_name')
    if (!error && rows?.length) {
      const merged = mergeExamRooms(design, rows as ExamRoomRow[])
      design = merged.design
      if (merged.imported || merged.linked) message = [message, (merged.imported ? merged.imported + ' existing exam room(s) imported into "Existing exam rooms". ' : '') + (merged.linked ? merged.linked + ' room(s) linked to exam records.' : '')].filter(Boolean).join(' ')
    }
  }
  return {design, source, message: message.trim(), cloud: cloudAvailable === true}
}

export async function saveDesign(schoolId: string, design: SchoolDesign, opts: {snapshot?: string} = {}): Promise<{cloud: boolean; error?: string}> {
  writeLocal(schoolId, design)
  if (opts.snapshot) pushLocalVersion(schoolId, design, opts.snapshot)
  if (!schoolId || cloudAvailable === false) return {cloud: false}
  const {data: existing} = await supabase.from('school_design_projects').select('revision').eq('school_id', schoolId).maybeSingle()
  const revision = (existing?.revision ?? 0) + 1
  const {error} = await supabase.from('school_design_projects').upsert({school_id: schoolId, name: design.name, design, revision, updated_at: new Date().toISOString()})
  if (error) {
    if (missingTable(error)) { cloudAvailable = false; return {cloud: false} }
    return {cloud: false, error: error.message}
  }
  cloudAvailable = true
  if (opts.snapshot) {
    const {error: vErr} = await supabase.from('school_design_versions').insert({school_id: schoolId, revision, label: opts.snapshot, design})
    if (vErr) return {cloud: true, error: 'Saved, but the version snapshot failed: ' + vErr.message}
  }
  return {cloud: true}
}

function pushLocalVersion(schoolId: string, design: SchoolDesign, label: string) {
  try {
    const list = JSON.parse(localStorage.getItem(localVersionsKey(schoolId)) || '[]') as VersionEntry[]
    list.unshift({id: 'local-' + Date.now(), label, createdAt: new Date().toISOString(), source: 'device', design})
    localStorage.setItem(localVersionsKey(schoolId), JSON.stringify(list.slice(0, 12)))
  } catch { /* ignore quota errors */ }
}

export async function listVersions(schoolId: string): Promise<VersionEntry[]> {
  let local: VersionEntry[] = []
  try { local = JSON.parse(localStorage.getItem(localVersionsKey(schoolId)) || '[]') } catch { local = [] }
  if (!schoolId || cloudAvailable === false) return local
  const {data, error} = await supabase.from('school_design_versions').select('id,label,created_at').eq('school_id', schoolId).order('created_at', {ascending: false}).limit(30)
  if (error) return local
  const cloud: VersionEntry[] = (data ?? []).map(v => ({id: v.id, label: v.label, createdAt: v.created_at, source: 'cloud'}))
  return [...cloud, ...local].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function loadVersion(schoolId: string, v: VersionEntry): Promise<SchoolDesign | null> {
  if (v.source === 'device') return v.design && isValidDesign(v.design) ? normalizeDesign(v.design) : null
  const {data} = await supabase.from('school_design_versions').select('design').eq('school_id', schoolId).eq('id', v.id).maybeSingle()
  return isValidDesign(data?.design) ? normalizeDesign(data!.design as SchoolDesign) : null
}

export const cloudSaveAvailable = () => cloudAvailable === true
