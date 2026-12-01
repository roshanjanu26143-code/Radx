import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, Clock3, Printer, Save, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
const AITimetableScheduler = lazy(() => import('./AITimetableScheduler'))

type Standard={name:string;sections:string[];groups?:string[];groupSections?:Record<string,string[]>}
type Teacher={id:string;name:string}
type Period={id:string;period_number:number;period_label:string;start_time:string;end_time:string;is_break:boolean;is_active:boolean}
type Subject={id:string;standard_name:string;subject_name:string;subject_type:string;group_name:string|null}
type Assignment={teacher_person_id:string;standard_name:string;section_name:string;subject_name:string|null;is_active:boolean}
type Entry={id:string;standard_name:string;section_name:string;day_of_week:number;period_number:number;start_time:string;end_time:string;subject_id:string;teacher_person_id:string|null;room_label:string|null}
type DraftCell={subject_id:string;teacher_person_id:string}
type Props={schoolId:string;academicYear:string;standards:Standard[];teachers:Teacher[];notify:(message:string)=>void;canManage:boolean}
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const yearParts=(value:string):[number,number]=>{const matches=value.match(/(20\d{2})\D+(20\d{2})/);if(matches)return [Number(matches[1]),Number(matches[2])];const y=Number(value.match(/20\d{2}/)?.[0])||new Date().getFullYear();return [y,y+1]}
const schoolMonths=(year:string)=>{const [start,end]=yearParts(year);return 'June '+start+' – April '+end}
const hhmm=(value:string)=>value?.slice(0,5)||'—'
const toMinutes=(value:string)=>{const [h,m]=value.split(':').map(Number);return h*60+m}
const fromMinutes=(value:number)=>String(Math.floor(value/60)%24).padStart(2,'0')+':'+String(value%60).padStart(2,'0')
const cellKey=(day:number,period:number)=>day+'_'+period
export default function TimetableWorkflow({schoolId,academicYear,standards,teachers,notify,canManage}:Props){
 const [step,setStep]=useState(1),[standard,setStandard]=useState(standards[0]?.name||''),[group,setGroup]=useState(''),[section,setSection]=useState('')
 const [periods,setPeriods]=useState<Period[]>([]),[subjects,setSubjects]=useState<Subject[]>([]),[assignments,setAssignments]=useState<Assignment[]>([]),[entries,setEntries]=useState<Entry[]>([])
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[draft,setDraft]=useState<Record<string,DraftCell>>({}),[printAll,setPrintAll]=useState(false),[showAiScheduler,setShowAiScheduler]=useState(false)
 const [gridConfig,setGridConfig]=useState({start:'09:00',periodMinutes:45,morningPeriods:4,afternoonPeriods:4,breakMinutes:10,lunchMinutes:40})
 const higher=standard==='Standard 11'||standard==='Standard 12'
 const selectedStandard=standards.find(x=>x.name===standard)
 const groups=higher?(selectedStandard?.groups||[]):[]
 const sections=useMemo(()=>higher?(selectedStandard?.groupSections?.[group]||[]):(selectedStandard?.sections||[]),[higher,selectedStandard,group])
 const activePeriods=periods.filter(p=>p.is_active).sort((a,b)=>a.period_number-b.period_number)
 const teachingPeriods=activePeriods.filter(p=>!p.is_break)
 const activeSubjects=subjects.filter(s=>s.standard_name===standard&&(!s.group_name||s.group_name===group))
 const visibleEntries=entries.filter(x=>x.standard_name===standard&&x.section_name===section)
 const load=async()=>{
  setLoading(true);setError('')
  const results=await Promise.all([
   supabase.from('school_timetable_periods').select('id,period_number,period_label,start_time,end_time,is_break,is_active').eq('school_id',schoolId).eq('academic_year',academicYear).order('period_number'),
   supabase.from('school_academic_subjects').select('id,standard_name,subject_name,subject_type,group_name').eq('school_id',schoolId).eq('academic_year',academicYear).eq('is_active',true).order('subject_name'),
   supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id',schoolId).eq('is_active',true),
   supabase.from('school_academic_timetable').select('id,standard_name,section_name,day_of_week,period_number,start_time,end_time,subject_id,teacher_person_id,room_label').eq('school_id',schoolId).eq('academic_year',academicYear).order('day_of_week').order('period_number')
  ])
  const failed=results.find(x=>x.error);if(failed?.error){setError(failed.error.message);setLoading(false);return}
  setPeriods((results[0].data||[]) as Period[]);setSubjects((results[1].data||[]) as Subject[]);setAssignments((results[2].data||[]) as Assignment[]);setEntries((results[3].data||[]) as Entry[]);setLoading(false)
 }
 useEffect(()=>{void load()},[schoolId,academicYear])
 useEffect(()=>{if(higher&&!groups.includes(group))setGroup(groups[0]||'');if(!higher&&group)setGroup('')},[standard,groups.join('|')])
 useEffect(()=>{if(!sections.includes(section))setSection(sections[0]||'')},[sections,section])
 useEffect(()=>{const next:Record<string,DraftCell>={};entries.filter(x=>x.standard_name===standard&&x.section_name===section).forEach(x=>{next[cellKey(x.day_of_week,x.period_number)]={subject_id:x.subject_id,teacher_person_id:x.teacher_person_id||''}});setDraft(next)},[entries,standard,section])
 const buildGrid=()=>{
  const slots:{period_number:number;period_label:string;start_time:string;end_time:string;is_break:boolean;is_active:boolean}[]=[]
  let cursor=toMinutes(gridConfig.start),number=1
  const add=(label:string,duration:number,isBreak:boolean)=>{const end=cursor+duration;slots.push({period_number:number++,period_label:label,start_time:fromMinutes(cursor),end_time:fromMinutes(end),is_break:isBreak,is_active:true});cursor=end}
  for(let i=1;i<=gridConfig.morningPeriods;i++){add('Period '+i,gridConfig.periodMinutes,false);if(i%2===0&&i<gridConfig.morningPeriods)add('Morning Break',gridConfig.breakMinutes,true)}
  add('Lunch Break',gridConfig.lunchMinutes,true)
  for(let i=1;i<=gridConfig.afternoonPeriods;i++){const n=gridConfig.morningPeriods+i;add('Period '+n,gridConfig.periodMinutes,false);if(i%2===0&&i<gridConfig.afternoonPeriods)add('Afternoon Break',gridConfig.breakMinutes,true)}
  return slots
 }
 const generateGrid=async()=>{
  if(!canManage){notify('Only staff with timetable management permission can configure school time.');return}
  const generated=buildGrid()
  const totalMinutes=gridConfig.morningPeriods*gridConfig.periodMinutes+gridConfig.afternoonPeriods*gridConfig.periodMinutes+Math.floor(Math.max(0,gridConfig.morningPeriods-1)/2)*gridConfig.breakMinutes+Math.floor(Math.max(0,gridConfig.afternoonPeriods-1)/2)*gridConfig.breakMinutes+gridConfig.lunchMinutes
  if(!gridConfig.start||!Number.isInteger(gridConfig.periodMinutes)||!Number.isInteger(gridConfig.morningPeriods)||!Number.isInteger(gridConfig.afternoonPeriods)||gridConfig.morningPeriods<1||gridConfig.afternoonPeriods<1||toMinutes(gridConfig.start)+totalMinutes>=1440){notify('Check the school start time and durations. The generated school day must finish before midnight.');return}
  if(entries.length){const same=generated.length===activePeriods.length&&generated.every(p=>{const old=activePeriods.find(x=>x.period_number===p.period_number);return old&&old.start_time.slice(0,5)===p.start_time&&old.end_time.slice(0,5)===p.end_time&&old.is_break===p.is_break});if(!same){notify('This academic year already has scheduled lessons. To protect them, the time grid cannot be re-numbered. Keep the current grid or clear the existing timetable before regenerating.');return}}
  setSaving(true)
  const {error}=await supabase.from('school_timetable_periods').upsert(generated.map(p=>({school_id:schoolId,academic_year:academicYear,...p})),{onConflict:'school_id,academic_year,period_number'})
  if(error){setSaving(false);notify('Could not generate school time grid: '+error.message);return}
  const used=generated.map(p=>p.period_number)
  if(used.length)await supabase.from('school_timetable_periods').update({is_active:false}).eq('school_id',schoolId).eq('academic_year',academicYear).not('period_number','in','('+used.join(',')+')')
  setSaving(false);notify('Monday–Saturday school time grid generated with breaks after every two periods and lunch.');await load()
 }
 const teacherOptions=(subjectId:string)=>{
  const subject=activeSubjects.find(s=>s.id===subjectId)
  const assigned=assignments.filter(a=>a.standard_name===standard&&a.section_name===section&&(!a.subject_name||a.subject_name===subject?.subject_name))
  const ids=new Set(assigned.map(a=>a.teacher_person_id))
  const fallback=assignments.filter(a=>a.standard_name===standard&&a.section_name===section).map(a=>a.teacher_person_id)
  const permitted=ids.size?ids:new Set(fallback)
  return permitted.size?teachers.filter(t=>permitted.has(t.id)):teachers
 }
 const changeCell=(day:number,period:number,field:keyof DraftCell,value:string)=>{
  const key=cellKey(day,period);setDraft(old=>({...old,[key]:{subject_id:old[key]?.subject_id||'',teacher_person_id:old[key]?.teacher_person_id||'', [field]:value}}))
 }
 const saveSectionSchedule=async()=>{
  if(!canManage){notify('You do not have permission to edit this timetable.');return}
  if(!section){notify('Choose a section before saving.');return}
  const user=await supabase.auth.getUser()
  const rows=Object.entries(draft).flatMap(([key,value])=>{if(!value.subject_id)return[];const [day,period]=key.split('_').map(Number),time=teachingPeriods.find(p=>p.period_number===period);if(!time)return[];return [{school_id:schoolId,academic_year:academicYear,standard_name:standard,section_name:section,day_of_week:day,period_number:period,start_time:time.start_time,end_time:time.end_time,subject_id:value.subject_id,teacher_person_id:value.teacher_person_id||null,room_type:'classroom',created_by:user.data.user?.id||null}]})
  if(rows.some(r=>!activeSubjects.some(s=>s.id===r.subject_id))){notify('One or more selected subjects do not belong to this Standard/group.');return}
  for(const row of rows){if(!row.teacher_person_id)continue;const clash=entries.find(e=>e.teacher_person_id===row.teacher_person_id&&e.day_of_week===row.day_of_week&&e.period_number===row.period_number&&!(e.standard_name===standard&&e.section_name===section));if(clash){const teacher=teachers.find(t=>t.id===row.teacher_person_id)?.name||'Selected teacher';notify(teacher+' is already scheduled for '+clash.standard_name+' '+clash.section_name+' at '+days[row.day_of_week-1]+' '+row.start_time+'.');return}}
  const existing=entries.filter(e=>e.standard_name===standard&&e.section_name===section)
  const retained=new Set(rows.map(r=>cellKey(r.day_of_week,r.period_number)))
  const removeIds=existing.filter(e=>!retained.has(cellKey(e.day_of_week,e.period_number))).map(e=>e.id)
  setSaving(true)
  if(rows.length){const {error}=await supabase.from('school_academic_timetable').upsert(rows,{onConflict:'school_id,academic_year,standard_name,section_name,day_of_week,period_number'});if(error){setSaving(false);notify('Timetable save failed: '+error.message);return}}
  if(removeIds.length){const {error}=await supabase.from('school_academic_timetable').delete().eq('school_id',schoolId).in('id',removeIds);if(error){setSaving(false);notify('Some cleared timetable cells could not be removed: '+error.message);return}}
  setSaving(false);notify('Saved '+rows.length+' subject slots for '+standard+' '+section+'.');await load()
 }
 const subjectName=(id:string)=>subjects.find(s=>s.id===id)?.subject_name||'—'
 const teacherName=(id:string|null)=>teachers.find(t=>t.id===id)?.name||'—'
 if(showAiScheduler)return <Suspense fallback={<section className="workspace-panel"><p>Loading AI timetable engine…</p></section>}><AITimetableScheduler schoolId={schoolId} academicYear={academicYear} standards={standards} teachers={teachers} notify={notify} canManage={canManage} onClose={()=>{setShowAiScheduler(false);void load()}}/></Suspense>
 const matrix=(sectionName:string,printMode=false)=>{
  const rows=entries.filter(x=>x.standard_name===standard&&x.section_name===sectionName)
  return <div className={'timetable-print-section '+(printMode?'timetable-all-print':'')} key={sectionName}><div className="timetable-print-head"><div><span>AI ACADAMIX · POWERED BY RADX</span><h2>{standard} · {sectionName}</h2><b>Academic Year {academicYear} · {schoolMonths(academicYear)}</b></div></div><div className="timetable-matrix-wrap"><table className="timetable-matrix"><thead><tr><th>Time</th><th>Period</th>{days.map(d=><th key={d}>{d}</th>)}</tr></thead><tbody>{activePeriods.map(p=><tr className={p.is_break?'break-row':''} key={p.id}><th>{hhmm(p.start_time)}–{hhmm(p.end_time)}</th><th>{p.period_label}</th>{p.is_break?<td colSpan={6}><b>{p.period_label}</b></td>:days.map((d,i)=>{const row=rows.find(x=>x.day_of_week===i+1&&x.period_number===p.period_number);return <td key={d}>{row?<><b>{subjectName(row.subject_id)}</b><small>{teacherName(row.teacher_person_id)}</small></>:'—'}</td>})}</tr>)}</tbody></table></div></div>
 }
 const printSelected=()=>window.print()
 const printAllSections=()=>{setPrintAll(true);window.setTimeout(()=>{window.print();setPrintAll(false)},250)}
 return <div className={'timetable-workflow '+(printAll?'print-all-mode':'')}>
  <section className="workspace-panel">
   <div className="workspace-heading"><div><span className="section-eyebrow">ACADEMIC · TIMETABLE</span><h2>Weekly Timetable Builder</h2><p>Choose a Standard, generate the school day, schedule each section and print weekly matrices.</p></div><div className="academic-form-actions"><span className="count-pill">{academicYear}</span>{canManage&&<button type="button" className="primary-action" onClick={()=>setShowAiScheduler(true)}><Sparkles size={15}/> AI Generate Timetable</button>}</div></div>
   <div className="timetable-steps"><div className={step===1?'active':''}><b>01</b><span>School time grid</span></div><div className={step===2?'active':''}><b>02</b><span>Section subjects</span></div><div className={step===3?'active':''}><b>03</b><span>Print matrix</span></div></div>
   {error&&<div className="qr-error">{error}</div>}
   {step===1&&<div className="timetable-step-panel">
    <div className="timetable-period-banner"><CalendarDays/><div><b>Academic year · {academicYear}</b><span>School year: {schoolMonths(academicYear)} · Automatically derived from the academic-year start and end years.</span></div></div>
    <h3>Select Standard</h3><div className="timetable-class-row">{standards.map(s=><button type="button" key={s.name} className={standard===s.name?'selected':''} onClick={()=>{setStandard(s.name);setGroup('');setSection('')}}>{s.name}</button>)}</div>
    {higher&&<label className="timetable-field">Higher Secondary group<select value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}
    <h3>Generate Monday–Saturday time matrix</h3><p className="field-hint">The builder places a short break after every two teaching periods, adds lunch between morning and afternoon, then continues the afternoon periods.</p>
    <div className="timetable-grid-config">
     <label>School start time<input type="time" value={gridConfig.start} onChange={e=>setGridConfig(v=>({...v,start:e.target.value}))}/></label>
     <label>Class duration (minutes)<input type="number" min="20" max="120" value={gridConfig.periodMinutes} onChange={e=>setGridConfig(v=>({...v,periodMinutes:Number(e.target.value)}))}/></label>
     <label>Morning periods<input type="number" min="1" max="8" value={gridConfig.morningPeriods} onChange={e=>setGridConfig(v=>({...v,morningPeriods:Number(e.target.value)}))}/></label>
     <label>Afternoon periods<input type="number" min="1" max="8" value={gridConfig.afternoonPeriods} onChange={e=>setGridConfig(v=>({...v,afternoonPeriods:Number(e.target.value)}))}/></label>
     <label>Short break (minutes)<input type="number" min="5" max="45" value={gridConfig.breakMinutes} onChange={e=>setGridConfig(v=>({...v,breakMinutes:Number(e.target.value)}))}/></label>
     <label>Lunch break (minutes)<input type="number" min="20" max="120" value={gridConfig.lunchMinutes} onChange={e=>setGridConfig(v=>({...v,lunchMinutes:Number(e.target.value)}))}/></label>
    </div>
    <div className="timetable-period-list">{activePeriods.map(p=><div className={p.is_break?'break':'lesson'} key={p.id}><span>{String(p.period_number).padStart(2,'0')}</span><b>{p.period_label}</b><small>{hhmm(p.start_time)} – {hhmm(p.end_time)}</small><em>{p.is_break?'Break':'Class'}</em></div>)}{!activePeriods.length&&!loading&&<p>No time grid generated yet.</p>}</div>
    {canManage&&<button type="button" className="primary-action" disabled={saving} onClick={()=>void generateGrid()}><Sparkles size={15}/>{saving?'Generating…':'Generate school time grid'}</button>}
    <div className="academic-form-actions"><button className="primary-action" disabled={!teachingPeriods.length||!sections.length} onClick={()=>setStep(2)}>Continue to section subject scheduling <ArrowRight size={15}/></button></div>
   </div>}
   {step===2&&<div className="timetable-step-panel">
    <div className="academic-filter-row"><label>Standard<select value={standard} onChange={e=>{setStandard(e.target.value);setGroup('');setSection('')}}>{standards.map(s=><option key={s.name}>{s.name}</option>)}</select></label>{higher&&<label>Group<select value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}<label>Section<select value={section} onChange={e=>setSection(e.target.value)}>{sections.map(s=><option key={s}>{s}</option>)}</select></label><span className="count-pill">{visibleEntries.length} saved lessons</span></div>
    {!sections.length&&<div className="empty-module">Create sections for this Standard before scheduling subjects.</div>}
    {!activeSubjects.length&&<div className="empty-module">Create and assign subjects to this Standard/group before building its timetable.</div>}
    <div className="timetable-grid-scroll"><table className="timetable-edit-matrix"><thead><tr><th>Period / Time</th>{days.map(d=><th key={d}>{d}</th>)}</tr></thead><tbody>{activePeriods.map(p=>p.is_break?<tr className="break-row" key={p.id}><th>{p.period_label}<small>{hhmm(p.start_time)}–{hhmm(p.end_time)}</small></th><td colSpan={6}>School break · {p.period_label}</td></tr>:<tr key={p.id}><th>{p.period_label}<small>{hhmm(p.start_time)}–{hhmm(p.end_time)}</small></th>{days.map((d,i)=>{const cell=draft[cellKey(i+1,p.period_number)]||{subject_id:'',teacher_person_id:''};return <td key={d}><select aria-label={d+' '+p.period_label+' subject'} value={cell.subject_id} onChange={e=>changeCell(i+1,p.period_number,'subject_id',e.target.value)} disabled={!canManage}><option value="">— Subject —</option>{activeSubjects.map(s=><option key={s.id} value={s.id}>{s.subject_name}</option>)}</select><select aria-label={d+' '+p.period_label+' teacher'} value={cell.teacher_person_id} onChange={e=>changeCell(i+1,p.period_number,'teacher_person_id',e.target.value)} disabled={!canManage||!cell.subject_id}><option value="">— Teacher —</option>{teacherOptions(cell.subject_id).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></td>})}</tr>)}</tbody></table></div>
    <div className="academic-form-actions"><button type="button" className="secondary-action" onClick={()=>setStep(1)}><ArrowLeft size={15}/> Back to school time</button><button type="button" className="primary-action" disabled={saving||!canManage||!sections.length||!activeSubjects.length} onClick={()=>void saveSectionSchedule()}><Save size={15}/>{saving?'Saving…':'Save '+section+' weekly timetable'}</button><button type="button" className="secondary-action" onClick={()=>setStep(3)}>Preview section matrices <ArrowRight size={15}/></button></div>
   </div>}
   {step===3&&<div className="timetable-step-panel">
    <div className="academic-filter-row"><label>Standard<select value={standard} onChange={e=>{setStandard(e.target.value);setGroup('');setSection('')}}>{standards.map(s=><option key={s.name}>{s.name}</option>)}</select></label>{higher&&<label>Group<select value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}<label>Section<select value={section} onChange={e=>setSection(e.target.value)}>{sections.map(s=><option key={s}>{s}</option>)}</select></label></div>
    {matrix(section)}
    <div className="academic-form-actions no-print"><button className="secondary-action" onClick={()=>setStep(2)}><ArrowLeft size={15}/> Back to section scheduling</button><button className="primary-action" onClick={printSelected}><Printer size={15}/> Print selected section</button><button className="secondary-action" onClick={printAllSections}><Printer size={15}/> Print all sections</button></div>
    {printAll&&<div className="timetable-all-print-container">{sections.map(s=>matrix(s,true))}</div>}
   </div>}
   <div className="academic-footer"><span>{loading?'Loading timetable records…':<><Clock3 size={13}/> {activePeriods.length} time slots · {entries.length} scheduled lessons · Monday–Saturday</>}</span></div>
  </section>
 </div>
}
