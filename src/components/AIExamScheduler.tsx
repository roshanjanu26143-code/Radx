import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Plus, RefreshCw, Sparkles, Users, DoorOpen, CheckCircle2, AlertTriangle, Send } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Exam = { id:string; academic_year:string; exam_name:string; standard_name:string; section_name:string; subject_name:string; exam_date:string; start_time:string|null; end_time:string|null; duration_minutes:number; is_ai_locked:boolean; is_published:boolean }
type Room = { id:string; room_name:string; room_type:'classroom'|'lab'|'computer_lab'; capacity:number; is_active:boolean }
type Teacher = { person_id:string; full_name:string }
type Assignment = { teacher_person_id:string; standard_name:string; section_name:string; subject_name:string|null }
type ResourceBlock = { id:string; resource_type:'room'|'teacher'; resource_id:string; blocked_date:string; start_time:string; end_time:string; reason:string|null }
type Slot = { date:string; start:string; end:string }
type Allocation = { exam_schedule_id:string; exam_name:string; standard_name:string; section_name:string; subject_name:string; exam_date:string; start_time:string; end_time:string; room_id:string; room_name:string; invigilator_person_id:string; invigilator_name:string }
type Props = { schoolId:string; academicYear:string; notify:(message:string)=>void }

const asMinutes=(value:string)=>{const [h,m]=value.slice(0,5).split(':').map(Number);return h*60+m}
const asTime=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0')
const dateList=(from:string,to:string)=>{const out:string[]=[];const d=new Date(from+'T12:00:00');const last=new Date(to+'T12:00:00');while(d<=last&&out.length<90){out.push(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'));d.setDate(d.getDate()+1)}return out}
const overlaps=(a:{start_time:string;end_time:string},b:{start_time:string;end_time:string})=>asMinutes(a.start_time)<asMinutes(b.end_time)&&asMinutes(a.end_time)>asMinutes(b.start_time)

export default function AIExamScheduler({schoolId,academicYear,notify}:Props){
 const [exams,setExams]=useState<Exam[]>([])
 const [rooms,setRooms]=useState<Room[]>([])
 const [teachers,setTeachers]=useState<Teacher[]>([])
 const [assignments,setAssignments]=useState<Assignment[]>([])
 const [blocks,setBlocks]=useState<ResourceBlock[]>([])
 const [blockForm,setBlockForm]=useState({resource_type:'room' as 'room'|'teacher',resource_id:'',blocked_date:new Date().toISOString().slice(0,10),start_time:'09:00',end_time:'12:00',reason:''})
 const [allocations,setAllocations]=useState<Allocation[]>([])
 const [runId,setRunId]=useState('')
 const [runStatus,setRunStatus]=useState('')
 const [loading,setLoading]=useState(true)
 const [generating,setGenerating]=useState(false)
 const [publishing,setPublishing]=useState(false)
 const [error,setError]=useState('')
 const [examName,setExamName]=useState('')
 const [standardFilter,setStandardFilter]=useState('All')
 const [fromDate,setFromDate]=useState(new Date().toISOString().slice(0,10))
 const [toDate,setToDate]=useState(new Date(Date.now()+14*86400000).toISOString().slice(0,10))
 const [dayStart,setDayStart]=useState('09:00')
 const [duration,setDuration]=useState('180')
 const [breakMinutes,setBreakMinutes]=useState('30')
 const [slotsPerDay,setSlotsPerDay]=useState('2')
 const [roomForm,setRoomForm]=useState({room_name:'',room_type:'classroom' as Room['room_type'],capacity:'40'})
 const [showRooms,setShowRooms]=useState(false)

 const load=async()=>{
  setLoading(true);setError('')
  const [examRes,roomRes,teacherRes,assignRes,runRes,blockRes]=await Promise.all([
   supabase.from('school_exam_schedules').select('id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time,duration_minutes,is_ai_locked,is_published').eq('school_id',schoolId).eq('academic_year',academicYear).order('exam_date'),
   supabase.from('school_exam_rooms').select('id,room_name,room_type,capacity,is_active').eq('school_id',schoolId).order('capacity'),
   supabase.from('school_people').select('person_id,full_name').eq('school_id',schoolId).eq('record_type','Teacher').order('full_name'),
   supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,subject_name').eq('school_id',schoolId).eq('is_active',true),
   supabase.from('school_exam_plan_runs').select('id,exam_name,status').eq('school_id',schoolId).eq('academic_year',academicYear).order('created_at',{ascending:false}).limit(1),
   supabase.from('school_exam_resource_blocks').select('id,resource_type,resource_id,blocked_date,start_time,end_time,reason').eq('school_id',schoolId).order('blocked_date')
  ])
  const failed=[examRes,roomRes,teacherRes,assignRes,runRes,blockRes].find(x=>x.error)
  if(failed?.error){setError(failed.error.message);setLoading(false);return}
  const e=(examRes.data||[]) as Exam[],r=(roomRes.data||[]) as Room[]
  setExams(e);setRooms(r);setTeachers((teacherRes.data||[]) as Teacher[]);setAssignments((assignRes.data||[]) as Assignment[]);setBlocks((blockRes.data||[]) as ResourceBlock[])
  const names=[...new Set(e.map(x=>x.exam_name))]
  setExamName(current=>names.includes(current)?current:(names[0]||''))
  const latest=(runRes.data||[])[0]
  if(latest){
   setRunId(latest.id);setRunStatus(latest.status)
   const {data:rows,error:allocationError}=await supabase.from('school_exam_plan_allocations').select('exam_schedule_id,exam_date,start_time,end_time,room_id,invigilator_person_id,school_exam_schedules(exam_name,standard_name,section_name,subject_name),school_exam_rooms(room_name)').eq('school_id',schoolId).eq('plan_run_id',latest.id)
   if(!allocationError&&rows){
    setAllocations(rows.map((row:any)=>({exam_schedule_id:row.exam_schedule_id,exam_name:row.school_exam_schedules?.exam_name||'',standard_name:row.school_exam_schedules?.standard_name||'',section_name:row.school_exam_schedules?.section_name||'',subject_name:row.school_exam_schedules?.subject_name||'',exam_date:row.exam_date,start_time:row.start_time,end_time:row.end_time,room_id:row.room_id,room_name:row.school_exam_rooms?.room_name||'Room',invigilator_person_id:row.invigilator_person_id,invigilator_name:(teacherRes.data||[]).find((t:any)=>t.person_id===row.invigilator_person_id)?.full_name||row.invigilator_person_id})))
   }else setAllocations([])
  }else{setRunId('');setRunStatus('');setAllocations([])}
  setLoading(false)
 }
 useEffect(()=>{void load()},[schoolId,academicYear])

 const availableStandards=useMemo(()=>[...new Set(exams.filter(e=>e.exam_name===examName).map(e=>e.standard_name))].sort((a,b)=>a.localeCompare(b)),[exams,examName])
 const selectedExams=useMemo(()=>exams.filter(e=>e.exam_name===examName&&(standardFilter==='All'||e.standard_name===standardFilter)),[exams,examName,standardFilter])
 const addRoom=async()=>{
  const capacity=Number(roomForm.capacity)
  if(!roomForm.room_name.trim()||!Number.isInteger(capacity)||capacity<1){notify('Enter a room name and a valid capacity.');return}
  const {error}=await supabase.from('school_exam_rooms').insert({school_id:schoolId,room_name:roomForm.room_name.trim(),room_type:roomForm.room_type,capacity})
  if(error){notify('Could not save room: '+error.message);return}
  setRoomForm({room_name:'',room_type:'classroom',capacity:'40'});notify('Exam room saved.');await load()
 }
 const toggleRoom=async(room:Room)=>{
  const {error}=await supabase.from('school_exam_rooms').update({is_active:!room.is_active,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',room.id)
  if(error){notify('Could not update room: '+error.message);return}await load()
 }

 const addResourceBlock=async()=>{
  if(!blockForm.resource_id){notify('Choose the room or teacher to block.');return}
  if(blockForm.end_time<=blockForm.start_time){notify('Availability block end time must be after its start time.');return}
  const {error}=await supabase.from('school_exam_resource_blocks').insert({school_id:schoolId,...blockForm,reason:blockForm.reason.trim()||null})
  if(error){notify('Could not save resource availability: '+error.message);return}
  notify('Resource availability block saved.');await load()
 }
 const removeResourceBlock=async(block:ResourceBlock)=>{
  const {error}=await supabase.from('school_exam_resource_blocks').delete().eq('school_id',schoolId).eq('id',block.id)
  if(error){notify('Could not remove availability block: '+error.message);return}
  notify('Availability block removed.');await load()
 }
 const generate=async()=>{
  if(!examName||!selectedExams.length){notify('Create subject exam schedules first.');return}
  const activeRooms=rooms.filter(r=>r.is_active)
  if(!activeRooms.length){notify('Add at least one active exam room before generating.');setShowRooms(true);return}
  if(!teachers.length){notify('Add teacher profiles before assigning invigilators.');return}
  if(toDate<fromDate){notify('End date must be on or after the start date.');return}
  const days=dateList(fromDate,toDate)
  if(!days.length){notify('Choose a date range within 90 days.');return}
  const defaultDuration=Math.max(30,Math.min(360,Number(duration)||180))
  const maxExamDuration=Math.max(defaultDuration,...selectedExams.map(e=>Number(e.duration_minutes)||defaultDuration))
  const gap=Math.max(0,Math.min(180,Number(breakMinutes)||0))
  const countSlots=Math.max(1,Math.min(6,Number(slotsPerDay)||1))
  const startMins=asMinutes(dayStart)
  const slots:Slot[]=[]
  for(const date of days)for(let i=0;i<countSlots;i++){const start=startMins+i*(maxExamDuration+gap);if(start+maxExamDuration<=18*60)slots.push({date,start:asTime(start),end:asTime(start+maxExamDuration)})}
  if(!slots.length){notify('The selected time window does not fit an exam slot before 6:00 PM.');return}
  setGenerating(true);setError('')
  try{
   const cohort=(e:Exam)=>e.standard_name+'::'+e.section_name
   const studentCount=new Map<string,number>()
   const cohortKeys=[...new Set(selectedExams.map(cohort))]
   const studentRows=await supabase.from('school_people').select('person_id,details').eq('school_id',schoolId).eq('record_type','Student')
   if(studentRows.error)throw studentRows.error
   for(const key of cohortKeys){const [standard,section]=key.split('::');studentCount.set(key,(studentRows.data||[]).filter((p:any)=>p.details?.joining_standard===standard&&(p.details?.section||'')===section).length)}
   const adjacency=(e:Exam)=>selectedExams.filter(other=>other.id!==e.id&&cohort(other)===cohort(e))
   const unassigned=new Set(selectedExams.map(e=>e.id))
   const slotByExam=new Map<string,Slot>()
   const teacherLoad=new Map(teachers.map(t=>[t.person_id,0]))
   const chosen:Allocation[]=[]
   const roomOptions=(e:Exam,slot:Slot)=>{
    const needed=studentCount.get(cohort(e))||0
    const catalog=awaitSubjectType.get(e.id)||''
    const lab=/lab|practical/i.test(catalog)
    const available=activeRooms.filter(r=>!chosen.some(a=>a.room_id===r.id&&a.exam_date===slot.date&&overlaps({start_time:slot.start,end_time:slot.end},a))&&!blocks.some(b=>b.resource_type==='room'&&b.resource_id===r.id&&b.blocked_date===slot.date&&overlaps({start_time:slot.start,end_time:slot.end},b))&&(!lab||r.room_type==='lab'||r.room_type==='computer_lab')).sort((a,b)=>a.capacity-b.capacity)
    const single=available.filter(r=>r.capacity>=needed).sort((a,b)=>a.capacity-b.capacity)[0]
    if(single)return [single]
    const selected:Room[]=[];let capacity=0
    for(const room of [...available].sort((a,b)=>b.capacity-a.capacity)){selected.push(room);capacity+=room.capacity;if(capacity>=needed)break}
    return capacity>=needed?selected:[]
   }
   const teacherOptions=(e:Exam,slot:Slot,roomList:Room[])=>{
    const subjectTeachers=new Set(assignments.filter(a=>a.standard_name===e.standard_name&&a.section_name===e.section_name&&a.subject_name===e.subject_name).map(a=>a.teacher_person_id))
    const available=teachers.filter(t=>!subjectTeachers.has(t.person_id)&&!chosen.some(a=>a.invigilator_person_id===t.person_id&&a.exam_date===slot.date&&overlaps({start_time:slot.start,end_time:slot.end},a))&&!blocks.some(b=>b.resource_type==='teacher'&&b.resource_id===t.person_id&&b.blocked_date===slot.date&&overlaps({start_time:slot.start,end_time:slot.end},b))).sort((a,b)=>(teacherLoad.get(a.person_id)||0)-(teacherLoad.get(b.person_id)||0))
    if(available.length<roomList.length)return []
    return available.slice(0,roomList.length)
   }
   const awaitSubjectType=new Map<string,string>()
   const subjectRes=await supabase.from('school_academic_subjects').select('standard_name,subject_name,subject_type').eq('school_id',schoolId).eq('academic_year',academicYear)
   if(subjectRes.error)throw subjectRes.error
   for(const e of selectedExams){const s=(subjectRes.data||[]).find(x=>x.standard_name===e.standard_name&&x.subject_name===e.subject_name);awaitSubjectType.set(e.id,s?.subject_type||'')}
   const pending=[...selectedExams]
   while(unassigned.size){
    const candidates=pending.filter(e=>unassigned.has(e.id)).sort((a,b)=>{
     const sat=(e:Exam)=>new Set(adjacency(e).map(n=>slotByExam.get(n.id)).filter(Boolean).map(s=>s!.date+'|'+s!.start)).size
     return sat(b)-sat(a)||adjacency(b).length-adjacency(a).length||(studentCount.get(cohort(b))||0)-(studentCount.get(cohort(a))||0)
    })
    const exam=candidates[0]
    if(!exam)throw new Error('The scheduler could not order the remaining exams.')
    const feasible:{slot:Slot;rooms:Room[];invigilators:Teacher[];penalty:number}[]=[]
    if((exam.is_ai_locked||exam.is_published)&&(!exam.start_time||!exam.end_time||!days.includes(exam.exam_date)))throw new Error('Locked exam '+exam.subject_name+' must have a date and time inside the selected planning range.')
    const candidateSlots=(exam.is_ai_locked||exam.is_published)?[{date:exam.exam_date,start:exam.start_time!.slice(0,5),end:exam.end_time!.slice(0,5)}]:slots
    for(const slot of candidateSlots){
     const examSlot=(exam.is_ai_locked||exam.is_published)?slot:{...slot,end:asTime(asMinutes(slot.start)+(Number(exam.duration_minutes)||defaultDuration))}
     if(asMinutes(examSlot.end)>18*60)continue
     const cohortConflict=adjacency(exam).some(other=>chosen.filter(a=>a.exam_schedule_id===other.id).some(a=>a.exam_date===examSlot.date&&overlaps({start_time:examSlot.start,end_time:examSlot.end},a)))
     if(cohortConflict)continue
     const roomsForSlot=roomOptions(exam,examSlot)
     if(!roomsForSlot.length)continue
     const invigilators=teacherOptions(exam,examSlot,roomsForSlot)
     if(!invigilators.length)continue
     const related=adjacency(exam).flatMap(other=>chosen.filter(a=>a.exam_schedule_id===other.id))
     let penalty=(roomsForSlot.length-1)*12
     for(const prior of related){
      const gapDays=Math.abs((new Date(examSlot.date+'T12:00:00').getTime()-new Date(prior.exam_date+'T12:00:00').getTime())/86400000)
      if(gapDays===0)penalty+=70
      else if(gapDays===1)penalty+=35
      const heavy=(name:string)=>/math|mathematics|science|physics|chemistry|biology|accountancy/i.test(name)
      if(gapDays<=2&&heavy(exam.subject_name)&&heavy(prior.subject_name))penalty+=25
     }
     feasible.push({slot:examSlot,rooms:roomsForSlot,invigilators,penalty})
    }
    feasible.sort((a,b)=>a.penalty-b.penalty||a.slot.date.localeCompare(b.slot.date)||a.slot.start.localeCompare(b.slot.start))
    const best=feasible[0]
    if(!best)throw new Error('Unable to allocate '+exam.standard_name+' '+exam.section_name+' · '+exam.subject_name+'. Add rooms / capacity / teachers or extend the exam date range.')
    best.rooms.forEach((room,index)=>{
     const invigilator=best.invigilators[index]
     teacherLoad.set(invigilator.person_id,(teacherLoad.get(invigilator.person_id)||0)+1)
     chosen.push({exam_schedule_id:exam.id,exam_name:exam.exam_name,standard_name:exam.standard_name,section_name:exam.section_name,subject_name:exam.subject_name,exam_date:best.slot.date,start_time:best.slot.start,end_time:best.slot.end,room_id:room.id,room_name:room.room_name,invigilator_person_id:invigilator.person_id,invigilator_name:invigilator.full_name})
    })
    slotByExam.set(exam.id,best.slot);unassigned.delete(exam.id)
   }
   const payload=chosen.map(a=>({exam_schedule_id:a.exam_schedule_id,exam_date:a.exam_date,start_time:a.start_time,end_time:a.end_time,room_id:a.room_id,invigilator_person_id:a.invigilator_person_id}))
   const roomSplitCount=new Set(chosen.filter(a=>chosen.filter(b=>b.exam_schedule_id===a.exam_schedule_id).length>1).map(a=>a.exam_schedule_id)).size
   const loads=[...teacherLoad.values()]
   const score={hard_violations:0,exam_count:selectedExams.length,room_assignments:chosen.length,room_splits:roomSplitCount,invigilator_load_min:Math.min(...loads),invigilator_load_max:Math.max(...loads),method:'DSATUR cohort-conflict ordering + greedy slot search + capacity-aware room packing'}
   const {data:newRun,error:saveError}=await supabase.rpc('save_school_ai_exam_plan',{p_school_id:schoolId,p_academic_year:academicYear,p_exam_name:examName,p_allocations:payload,p_score:score})
   if(saveError)throw saveError
   setRunId(newRun as string);setRunStatus('draft');setAllocations(chosen);notify('AI exam plan generated and saved as a draft. Review it before publishing.')
  }catch(err){const message=err instanceof Error?err.message:'Could not generate the AI exam plan.';setError(message);notify(message)}
  finally{setGenerating(false)}
 }

 const publish=async()=>{
  if(!runId||runStatus!=='draft')return
  if(!window.confirm('Publish this exam plan? This updates the exam dates and times in the academic timetable.'))return
  setPublishing(true)
  const {error}=await supabase.rpc('publish_school_ai_exam_plan',{p_school_id:schoolId,p_plan_run_id:runId})
  setPublishing(false)
  if(error){notify('Plan could not be published: '+error.message);return}
  notify('Exam timetable published. Existing marks/result publication status is unchanged.')
  await load()
 }
 const splits=new Set(allocations.filter(a=>allocations.filter(b=>b.exam_schedule_id===a.exam_schedule_id).length>1).map(a=>a.exam_schedule_id)).size
 return <section className="workspace-panel ai-exam-scheduler">
  <style>{`
   .ai-exam-scheduler .ai-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.ai-exam-scheduler label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--ax-muted)}.ai-exam-scheduler input,.ai-exam-scheduler select{border:1px solid var(--ax-border);border-radius:9px;padding:10px;background:var(--ax-surface);color:var(--ax-text);min-height:40px;min-width:0}.ai-exam-scheduler .ai-card{border:1px solid var(--ax-border);border-radius:14px;padding:16px;background:var(--ax-surface);margin-top:14px}.ai-exam-scheduler .ai-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:16px 0}.ai-exam-scheduler .ai-stat{border:1px solid var(--ax-border);border-radius:12px;padding:13px}.ai-exam-scheduler .ai-stat span{display:block;color:var(--ax-muted);font-size:11px;font-weight:700}.ai-exam-scheduler .ai-stat b{display:block;color:var(--ax-text);font-size:22px;margin-top:5px}.ai-exam-scheduler .ai-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.ai-exam-scheduler .ai-btn{border:0;border-radius:9px;background:var(--ax-primary);color:var(--ax-on-primary);padding:10px 13px;font-weight:750;display:inline-flex;align-items:center;gap:7px;cursor:pointer}.ai-exam-scheduler .ai-btn.secondary{background:var(--ax-surface);color:var(--ax-text);border:1px solid var(--ax-border)}.ai-exam-scheduler .ai-btn:disabled{opacity:.5;cursor:not-allowed}.ai-exam-scheduler .ai-table{overflow:auto;border:1px solid var(--ax-border);border-radius:12px;margin-top:12px}.ai-exam-scheduler table{width:100%;border-collapse:collapse;min-width:780px}.ai-exam-scheduler th,.ai-exam-scheduler td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--ax-border);font-size:12px}.ai-exam-scheduler th{background:var(--ax-surface-soft);color:var(--ax-muted);text-transform:uppercase;font-size:10px}.ai-exam-scheduler .ai-warning{padding:12px;border-radius:10px;background:color-mix(in srgb,var(--ax-warning) 13%,transparent);color:var(--ax-warning);margin-top:12px}.ai-exam-scheduler .ai-error{padding:12px;border-radius:10px;background:color-mix(in srgb,var(--ax-danger) 13%,transparent);color:var(--ax-danger);margin-top:12px}.ai-exam-scheduler .ai-muted{color:var(--ax-muted)}.ai-exam-scheduler .ai-room-row{display:flex;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--ax-border)}.ai-exam-scheduler .ai-room-row span{color:var(--ax-muted);font-size:12px}.ai-exam-scheduler .ai-room-form{display:grid;grid-template-columns:2fr 1fr 1fr auto;gap:9px;align-items:end;margin-top:12px}.ai-exam-scheduler .ai-resource-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;align-items:end;margin-top:12px}
   @media(max-width:760px){.ai-exam-scheduler .ai-grid{grid-template-columns:1fr 1fr}.ai-exam-scheduler .ai-stats{grid-template-columns:1fr 1fr}.ai-exam-scheduler .ai-room-form,.ai-exam-scheduler .ai-resource-form{grid-template-columns:1fr 1fr}}@media(max-width:480px){.ai-exam-scheduler .ai-grid{grid-template-columns:1fr}.ai-exam-scheduler .ai-room-form,.ai-exam-scheduler .ai-resource-form{grid-template-columns:1fr}}
  `}</style>
  <div className="workspace-heading"><div><span className="section-eyebrow">CONSTRAINT-BASED OPTIMIZATION</span><h2><Sparkles size={18}/> AI Exam Scheduler</h2><p>Generate a clash-free timetable, allocate rooms by capacity and balance invigilator loads.</p></div><button className="ai-btn secondary" onClick={()=>void load()} disabled={loading}><RefreshCw size={14}/> Refresh</button></div>
  {error&&<div className="ai-error" role="alert">{error}</div>}
  <div className="ai-stats"><div className="ai-stat"><span>Subject exams</span><b>{selectedExams.length}</b></div><div className="ai-stat"><span>Active rooms</span><b>{rooms.filter(r=>r.is_active).length}</b></div><div className="ai-stat"><span>Invigilators</span><b>{teachers.length}</b></div><div className="ai-stat"><span>Room splits</span><b>{splits}</b></div></div>
  <div className="ai-card"><h3><CalendarClock size={17}/> Schedule generation</h3><div className="ai-grid">
   <label>Examination<select value={examName} onChange={e=>{setExamName(e.target.value);setStandardFilter('All')}}><option value="">Choose exam</option>{[...new Set(exams.map(e=>e.exam_name))].map(name=><option key={name}>{name}</option>)}</select></label>
   <label>Standard<select value={standardFilter} onChange={e=>setStandardFilter(e.target.value)}><option value="All">All standards</option>{availableStandards.map(name=><option key={name}>{name}</option>)}</select></label>
   <label>Available from<input type="date" value={fromDate} onChange={e=>setFromDate(e.target.value)}/></label>
   <label>Available until<input type="date" value={toDate} min={fromDate} onChange={e=>setToDate(e.target.value)}/></label>
   <label>First daily slot<input type="time" value={dayStart} onChange={e=>setDayStart(e.target.value)}/></label>
   <label>Exam duration (minutes)<input type="number" min="30" max="360" step="15" value={duration} onChange={e=>setDuration(e.target.value)}/></label>
   <label>Break between slots (minutes)<input type="number" min="0" max="180" step="5" value={breakMinutes} onChange={e=>setBreakMinutes(e.target.value)}/></label>
   <label>Slots per day<input type="number" min="1" max="6" value={slotsPerDay} onChange={e=>setSlotsPerDay(e.target.value)}/></label>
  </div><div className="ai-actions"><button className="ai-btn" onClick={()=>void generate()} disabled={loading||generating||!selectedExams.length}><Sparkles size={15}/>{generating?'Optimizing constraints…':'Generate AI timetable'}</button><button className="ai-btn secondary" onClick={()=>setShowRooms(v=>!v)}><DoorOpen size={15}/> {showRooms?'Hide':'Manage'} rooms</button></div><p className="ai-muted">Hard constraints: no same-class exam overlap, no room or invigilator double-booking, sufficient room capacity, and lab-room matching for practical subjects. Soft objectives: fewer room splits and balanced invigilator loads.</p></div>
  {showRooms&&<div className="ai-card"><h3><DoorOpen size={17}/> Exam rooms & labs</h3><form className="ai-room-form" onSubmit={e=>{e.preventDefault();void addRoom()}}><label>Room name<input value={roomForm.room_name} onChange={e=>setRoomForm(v=>({...v,room_name:e.target.value}))} placeholder="Room 101" required/></label><label>Room type<select value={roomForm.room_type} onChange={e=>setRoomForm(v=>({...v,room_type:e.target.value as Room['room_type']}))}><option value="classroom">Classroom</option><option value="lab">Science lab</option><option value="computer_lab">Computer lab</option></select></label><label>Capacity<input type="number" min="1" value={roomForm.capacity} onChange={e=>setRoomForm(v=>({...v,capacity:e.target.value}))} required/></label><button className="ai-btn" type="submit"><Plus size={14}/> Add room</button></form>{rooms.map(room=><div className="ai-room-row" key={room.id}><div><b>{room.room_name}</b><span> · {room.room_type.replace('_',' ')} · {room.capacity} seats</span></div><button className="ai-btn secondary" onClick={()=>void toggleRoom(room)}>{room.is_active?'Deactivate':'Activate'}</button></div>)}{!rooms.length&&<p className="ai-muted">No rooms configured. Add classrooms and labs before generating.</p>}</div>}
  <div className="ai-card"><h3><CalendarClock size={17}/> Resource availability</h3><p className="ai-muted">Block a room or teacher for a date and time. The scheduler will not allocate unavailable resources.</p><form className="ai-resource-form" onSubmit={e=>{e.preventDefault();void addResourceBlock()}}>
   <label>Resource type<select value={blockForm.resource_type} onChange={e=>setBlockForm(v=>({...v,resource_type:e.target.value as 'room'|'teacher',resource_id:''}))}><option value="room">Room / lab</option><option value="teacher">Teacher</option></select></label>
   <label>Resource<select value={blockForm.resource_id} onChange={e=>setBlockForm(v=>({...v,resource_id:e.target.value}))} required><option value="">Choose resource</option>{(blockForm.resource_type==='room'?rooms.filter(r=>r.is_active).map(r=>({id:r.id,name:r.room_name})):teachers.map(t=>({id:t.person_id,name:t.full_name+' · '+t.person_id}))).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
   <label>Date<input type="date" value={blockForm.blocked_date} onChange={e=>setBlockForm(v=>({...v,blocked_date:e.target.value}))} required/></label>
   <label>Unavailable from<input type="time" value={blockForm.start_time} onChange={e=>setBlockForm(v=>({...v,start_time:e.target.value}))} required/></label>
   <label>Unavailable until<input type="time" value={blockForm.end_time} onChange={e=>setBlockForm(v=>({...v,end_time:e.target.value}))} required/></label>
   <label>Reason<input value={blockForm.reason} onChange={e=>setBlockForm(v=>({...v,reason:e.target.value}))} placeholder="Optional"/></label>
   <button className="ai-btn" type="submit"><Plus size={14}/> Add block</button>
  </form>
  {blocks.map(block=><div className="ai-room-row" key={block.id}><div><b>{block.resource_type==='room'?rooms.find(r=>r.id===block.resource_id)?.room_name:teachers.find(t=>t.person_id===block.resource_id)?.full_name||block.resource_id}</b><span> · {block.blocked_date} · {block.start_time.slice(0,5)}–{block.end_time.slice(0,5)}{block.reason?' · '+block.reason:''}</span></div><button className="ai-btn secondary" onClick={()=>void removeResourceBlock(block)}>Remove</button></div>)}
  {!blocks.length&&<p className="ai-muted">No room or teacher unavailability is registered.</p>}</div>
  <div className="ai-card"><div className="workspace-heading"><div><h3><CheckCircle2 size={17}/> Generated plan review</h3><p>{runStatus?('Latest plan · '+runStatus.toUpperCase()):'Generate a plan to review the proposed dates, rooms and invigilators.'}</p></div>{runStatus==='draft'&&<button className="ai-btn" onClick={()=>void publish()} disabled={publishing||!allocations.length}><Send size={14}/>{publishing?'Publishing…':'Publish timetable'}</button>}</div>
   {allocations.length?<div className="ai-table"><table><thead><tr><th>Date</th><th>Time</th><th>Class</th><th>Subject</th><th>Room</th><th>Invigilator</th></tr></thead><tbody>{allocations.map((a,i)=><tr key={a.exam_schedule_id+'-'+a.room_id+'-'+i}><td>{a.exam_date}</td><td>{a.start_time.slice(0,5)} – {a.end_time.slice(0,5)}</td><td>{a.standard_name} · {a.section_name}</td><td>{a.exam_name} · {a.subject_name}</td><td>{a.room_name}</td><td>{a.invigilator_name}</td></tr>)}</tbody></table></div>:<div className="ai-warning"><AlertTriangle size={16}/> {loading?'Loading saved plan…':'No AI plan saved for this academic year yet.'}</div>}
   {runStatus==='published'&&<p className="ai-muted">Published plan is locked. Generate a new draft to propose changes; published plans remain in the audit history.</p>}
  </div>
  <p className="ai-muted"><Users size={14}/> Current student-conflict model treats each standard + section as a cohort, since the school database currently does not store individual subject-enrolment records. Add subject-wise student enrolments later for finer-grained clash graphs.</p>
 </section>
}
