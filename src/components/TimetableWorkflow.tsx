import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, Printer, Save, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Standard={name:string;sections:string[];groups?:string[];groupSections?:Record<string,string[]>}
type Teacher={id:string;name:string}
type Period={id:string;period_number:number;period_label:string;start_time:string;end_time:string;is_break:boolean;is_active:boolean}
type Subject={id:string;standard_name:string;subject_name:string;subject_type:string;group_name:string}
type Assignment={teacher_person_id:string;standard_name:string;section_name:string;subject_name:string|null;is_active:boolean}
type Entry={id:string;standard_name:string;section_name:string;day_of_week:number;period_number:number;start_time:string;end_time:string;subject_id:string;teacher_person_id:string|null;room_label:string|null}
type Props={schoolId:string;academicYear:string;standards:Standard[];teachers:Teacher[];notify:(message:string)=>void;canManage:boolean}
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December']
const yearParts=(value:string)=>{const matches=value.match(/(20\d{2})\D+(20\d{2})/);if(matches)return [Number(matches[1]),Number(matches[2])];const y=Number(value.match(/20\d{2}/)?.[0])||new Date().getFullYear();return [y,y+1]}
const schoolMonths=(year:string)=>{const [startYear,endYear]=yearParts(year);return 'June '+startYear+' – April '+endYear}
const hhmm=(value:string)=>value?.slice(0,5)||'—'
export default function TimetableWorkflow({schoolId,academicYear,standards,teachers,notify,canManage}:Props){
 const [step,setStep]=useState(1),[standard,setStandard]=useState(standards[0]?.name||''),[group,setGroup]=useState(''),[section,setSection]=useState('')
 const [periods,setPeriods]=useState<Period[]>([]),[subjects,setSubjects]=useState<Subject[]>([]),[assignments,setAssignments]=useState<Assignment[]>([]),[entries,setEntries]=useState<Entry[]>([])
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState('')
 const [periodForm,setPeriodForm]=useState({period_label:'Period 1',start_time:'09:00',end_time:'09:45',is_break:false})
 const [slot,setSlot]=useState({day:'1',period:'',subject:'',teacher:''})
 const higher=standard==='Standard 11'||standard==='Standard 12'
 const selectedStandard=standards.find(x=>x.name===standard)
 const groups=higher?(selectedStandard?.groups||[]):[]
 const sections=useMemo(()=>higher?(selectedStandard?.groupSections?.[group]||[]):(selectedStandard?.sections||[]),[higher,selectedStandard,group])
 const teachingPeriods=periods.filter(p=>p.is_active&&!p.is_break).sort((a,b)=>a.period_number-b.period_number)
 const activeSubjects=subjects.filter(s=>s.standard_name===standard&&(!s.group_name||s.group_name===group))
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
 useEffect(()=>{if(!teachingPeriods.some(p=>String(p.period_number)===slot.period))setSlot(v=>({...v,period:teachingPeriods[0]?String(teachingPeriods[0].period_number):''}))},[teachingPeriods.map(p=>p.period_number).join(','),slot.period])
 const savePeriod=async(e:FormEvent)=>{
  e.preventDefault();if(!periodForm.period_label.trim()||periodForm.end_time<=periodForm.start_time){notify('Enter a valid period name and time range.');return}
  const ordered=[...periods].sort((a,b)=>a.period_number-b.period_number)
  const number=(ordered.length?ordered[ordered.length-1].period_number:0)+1
  if(ordered.some(p=>periodForm.start_time<p.end_time.slice(0,5)&&periodForm.end_time>p.start_time.slice(0,5))){notify('This time overlaps an existing period or break.');return}
  setSaving(true);const {error}=await supabase.from('school_timetable_periods').upsert({school_id:schoolId,academic_year:academicYear,period_number:number,period_label:periodForm.period_label.trim(),start_time:periodForm.start_time,end_time:periodForm.end_time,is_break:periodForm.is_break,is_active:true},{onConflict:'school_id,academic_year,period_number'});setSaving(false)
  if(error){notify('Could not save time slot: '+error.message);return}
  setPeriodForm({period_label:'Period '+(number+1),start_time:periodForm.end_time,end_time:'15:45',is_break:false});notify('Time slot added.');await load()
 }
 const saveSlot=async(e:FormEvent)=>{
  e.preventDefault();const period=teachingPeriods.find(p=>p.period_number===Number(slot.period));if(!period||!section||!slot.subject){notify('Choose a section, period and subject.');return}
  const subject=activeSubjects.find(s=>s.id===slot.subject);if(!subject){notify('Choose a subject for this standard/group.');return}
  const clash=entries.find(x=>x.standard_name===standard&&x.section_name===section&&x.day_of_week===Number(slot.day)&&x.period_number===period.period_number)
  if(clash){notify('This section already has a subject in that day and period. Edit or remove it first.');return}
  const teacherClash=slot.teacher&&entries.find(x=>x.teacher_person_id===slot.teacher&&x.day_of_week===Number(slot.day)&&x.period_number===period.period_number)
  if(teacherClash){notify('That teacher is already scheduled in another class at this time.');return}
  setSaving(true);const user=await supabase.auth.getUser()
  const {error}=await supabase.from('school_academic_timetable').insert({school_id:schoolId,academic_year:academicYear,standard_name:standard,section_name:section,day_of_week:Number(slot.day),period_number:period.period_number,start_time:period.start_time,end_time:period.end_time,subject_id:subject.id,teacher_person_id:slot.teacher||null,room_type:'classroom',created_by:user.data.user?.id})
  setSaving(false);if(error){notify('Could not save lesson: '+error.message);return}
  notify('Subject scheduled for '+section+' · '+days[Number(slot.day)-1]+'.');await load()
 }
 const removeEntry=async(row:Entry)=>{const {error}=await supabase.from('school_academic_timetable').delete().eq('school_id',schoolId).eq('id',row.id);if(error){notify('Could not remove lesson: '+error.message);return}notify('Lesson removed.');await load()}
 const subjectName=(id:string)=>subjects.find(s=>s.id===id)?.subject_name||'—'
 const teacherName=(id:string|null)=>teachers.find(t=>t.id===id)?.name||'—'
 const visibleEntries=entries.filter(x=>x.standard_name===standard&&x.section_name===section)
 const print=()=>window.print()
 return <div className="timetable-workflow">
  <section className="workspace-panel">
   <div className="workspace-heading"><div><span className="section-eyebrow">ACADEMIC · TIMETABLE</span><h2>Weekly Timetable Builder</h2><p>Configure the school day, schedule every section, then print its weekly matrix.</p></div><span className="count-pill">{academicYear}</span></div>
   <div className="timetable-steps"><div className={step===1?'active':''}><b>01</b><span>School time grid</span></div><div className={step===2?'active':''}><b>02</b><span>Section subjects</span></div><div className={step===3?'active':''}><b>03</b><span>Print matrix</span></div></div>
   {error&&<div className="qr-error">{error}</div>}
   {step===1&&<div className="timetable-step-panel">
    <div className="timetable-period-banner"><CalendarDays/><div><b>Academic year · {academicYear}</b><span>School months are calculated automatically: {schoolMonths(academicYear)}</span></div></div>
    <h3>Select Standard</h3><div className="timetable-class-row">{standards.map(s=><button type="button" key={s.name} className={standard===s.name?'selected':''} onClick={()=>{setStandard(s.name);setGroup('');setSection('')}}>{s.name}</button>)}</div>
    {higher&&<label className="timetable-field">Higher Secondary group<select value={group} onChange={e=>setGroup(e.target.value)}><option value="">Select group</option>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}
    <h3>Set Monday–Saturday school time</h3><p className="field-hint">Add teaching periods and breaks in the order they occur. Add a lunch break between morning and afternoon slots.</p>
    <div className="timetable-period-list">{periods.map(p=><div className={p.is_break?'break':'lesson'} key={p.id}><span>{String(p.period_number).padStart(2,'0')}</span><b>{p.period_label}</b><small>{hhmm(p.start_time)} – {hhmm(p.end_time)}</small><em>{p.is_break?'Break':'Class'}</em></div>)}{!periods.length&&!loading&&<p>No time slots configured yet.</p>}</div>
    {canManage&&<form className="timetable-period-form" onSubmit={savePeriod}><label>Slot name<input value={periodForm.period_label} onChange={e=>setPeriodForm(v=>({...v,period_label:e.target.value}))} placeholder="Period 1 / Morning Break / Lunch" required/></label><label>Start<input type="time" value={periodForm.start_time} onChange={e=>setPeriodForm(v=>({...v,start_time:e.target.value}))} required/></label><label>End<input type="time" value={periodForm.end_time} onChange={e=>setPeriodForm(v=>({...v,end_time:e.target.value}))} required/></label><label className="timetable-check"><input type="checkbox" checked={periodForm.is_break} onChange={e=>setPeriodForm(v=>({...v,is_break:e.target.checked}))}/> Break / Lunch</label><button className="primary-action" disabled={saving}><Save size={15}/>{saving?'Saving…':'Add time slot'}</button></form>}
    <div className="academic-form-actions"><button className="primary-action" disabled={!periods.length} onClick={()=>setStep(2)}>Continue to section scheduling <ArrowRight size={15}/></button></div>
   </div>}
   {step===2&&<div className="timetable-step-panel">
    <div className="academic-filter-row"><label>Standard<select value={standard} onChange={e=>{setStandard(e.target.value);setGroup('');setSection('')}}>{standards.map(s=><option key={s.name}>{s.name}</option>)}</select></label>{higher&&<label>Group<select value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}<label>Section<select value={section} onChange={e=>setSection(e.target.value)}>{sections.map(s=><option key={s}>{s}</option>)}</select></label><span className="count-pill">{visibleEntries.length} lessons</span></div>
    {!sections.length&&<div className="empty-module">Create sections for this standard before scheduling subjects.</div>}
    <form className="timetable-subject-form" onSubmit={saveSlot}><label>Day<select value={slot.day} onChange={e=>setSlot(v=>({...v,day:e.target.value}))}>{days.map((d,i)=><option value={i+1} key={d}>{d}</option>)}</select></label><label>Time slot<select value={slot.period} onChange={e=>setSlot(v=>({...v,period:e.target.value}))}>{teachingPeriods.map(p=><option value={p.period_number} key={p.id}>{p.period_label} · {hhmm(p.start_time)}–{hhmm(p.end_time)}</option>)}</select></label><label>Subject<select value={slot.subject} onChange={e=>setSlot(v=>({...v,subject:e.target.value}))} required><option value="">Select subject</option>{activeSubjects.map(s=><option value={s.id} key={s.id}>{s.subject_name}</option>)}</select></label><label>Teacher<select value={slot.teacher} onChange={e=>setSlot(v=>({...v,teacher:e.target.value}))}><option value="">Select teacher (optional)</option>{teachers.filter(t=>assignments.some(a=>a.teacher_person_id===t.id&&a.standard_name===standard&&a.section_name===section&&(!a.subject_name||a.subject_name===activeSubjects.find(s=>s.id===slot.subject)?.subject_name))).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button className="primary-action" disabled={saving||!canManage||!sections.length||!teachingPeriods.length}><Save size={15}/>{saving?'Saving…':'Schedule subject'}</button></form>
    <div className="timetable-day-cards">{days.map((day,i)=><div className="timetable-day-card" key={day}><h4>{day}</h4>{periods.filter(p=>p.is_active).map(p=>{const row=visibleEntries.find(x=>x.day_of_week===i+1&&x.period_number===p.period_number);return <div className={p.is_break?'break':'lesson'} key={p.id}><span>{p.period_label} · {hhmm(p.start_time)}–{hhmm(p.end_time)}</span><b>{p.is_break?p.period_label:row?subjectName(row.subject_id):'—'}</b>{row&&<small>{teacherName(row.teacher_person_id)} {canManage&&<button type="button" onClick={()=>void removeEntry(row)}>Remove</button>}</small>}</div>})}</div>)}</div>
    <div className="academic-form-actions"><button type="button" className="secondary-action" onClick={()=>setStep(1)}><ArrowLeft size={15}/> Back</button><button type="button" className="primary-action" onClick={()=>setStep(3)}>Preview printable timetable <ArrowRight size={15}/></button></div>
   </div>}
   {step===3&&<div className="timetable-step-panel">
    <div className="academic-filter-row"><label>Standard<select value={standard} onChange={e=>{setStandard(e.target.value);setGroup('');setSection('')}}>{standards.map(s=><option key={s.name}>{s.name}</option>)}</select></label>{higher&&<label>Group<select value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}<label>Section<select value={section} onChange={e=>setSection(e.target.value)}>{sections.map(s=><option key={s}>{s}</option>)}</select></label></div>
    <div className="timetable-print-head"><div><span>AI ACADAMIX · POWERED BY RADX</span><h2>{standard} {section?'· '+section:''}</h2><b>Academic Year {academicYear} · {schoolMonths(academicYear)}</b></div><button className="primary-action no-print" onClick={print}><Printer size={16}/> Print timetable</button></div>
    <div className="timetable-matrix-wrap"><table className="timetable-matrix"><thead><tr><th>Time</th><th>Period</th>{days.map(d=><th key={d}>{d}</th>)}</tr></thead><tbody>{periods.filter(p=>p.is_active).map(p=><tr className={p.is_break?'break-row':''} key={p.id}><th>{hhmm(p.start_time)}–{hhmm(p.end_time)}</th><th>{p.period_label}</th>{days.map((d,i)=>{const row=visibleEntries.find(x=>x.day_of_week===i+1&&x.period_number===p.period_number);return <td key={d}>{p.is_break?<b>{p.period_label}</b>:row?<><b>{subjectName(row.subject_id)}</b><small>{teacherName(row.teacher_person_id)}</small></>:'—'}</td>})}</tr>)}</tbody></table></div>
    <div className="academic-form-actions no-print"><button className="secondary-action" onClick={()=>setStep(2)}><ArrowLeft size={15}/> Back to scheduling</button></div>
   </div>}
   <div className="academic-footer"><span>{loading?'Loading timetable records…':<><Clock3 size={13}/> {periods.length} time slots · {entries.length} scheduled lessons · Monday–Saturday</>}</span></div>
  </section>
 </div>
}
