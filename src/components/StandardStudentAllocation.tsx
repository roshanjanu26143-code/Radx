import { useEffect, useMemo, useState } from 'react'
import { Users, UserCheck, DoorOpen, AlertTriangle, CheckCircle2, ChevronRight, ChevronLeft, QrCode, Sparkles, Shuffle, Check, Search } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../lib/supabase'

type Person={id:string;type:string;name:string;details:Record<string,string>}
type Standard={name:string;sections:string[];groups?:string[];groupSections?:Record<string,string[]>;sectionRooms?:Record<string,string>}
type Room={id:string;room_code:string;room_name:string;capacity:number;is_active:boolean}
type TeacherAssignment={id:string;teacher_person_id:string;standard_name:string;section_name:string;subject_name:string|null;is_active:boolean}
type Teacher={id:string;name:string;range:string}
const numberOf=(s:string)=>Number((s.match(/\d+/)||[])[0]||0)
const eligible=(range:string,standard:string)=>{
 const normalized=range.trim().toUpperCase().replace(/[–—]/g,'-').replace(/\s+/g,' ')
 if(!normalized)return true
 if(/^(KG|LKG)\s*-\s*UKG$/.test(normalized)||/^KG\s+TO\s+UKG$/.test(normalized))return /kg|lkg|ukg/i.test(standard)
 const bounds=normalized.match(/(\d+)\s*-\s*(\d+)/)
 const n=numberOf(standard)
 if(bounds)return n>=Number(bounds[1])&&n<=Number(bounds[2])
 const single=normalized.match(/^\d+$/)
 return single? n===Number(single[0]):false
}
export default function StandardStudentAllocation({schoolId,standard,standards,records,onAssign,onSectionRoomChange}:{schoolId:string;standard:string;standards:Standard[];records:Person[];onAssign:(id:string,section:string,group?:string)=>Promise<void>;onSectionRoomChange:(section:string,roomId:string)=>void}){
 const [rooms,setRooms]=useState<Room[]>([])
 const [teachers,setTeachers]=useState<Teacher[]>([])
 const [assignments,setAssignments]=useState<TeacherAssignment[]>([])
 const [selectedSection,setSelectedSection]=useState('')
 const [selectedGroup,setSelectedGroup]=useState('')
 const [genderMode,setGenderMode]=useState('mixed')
 const [selectedIds,setSelectedIds]=useState<string[]>([])
 const [selectedRoom,setSelectedRoom]=useState('')
 const [teacherIds,setTeacherIds]=useState<string[]>([])
 const [teacherSubject,setTeacherSubject]=useState('')
 const [subjects,setSubjects]=useState<string[]>([])
 const [loading,setLoading]=useState(true)
 const [saving,setSaving]=useState(false)
 const [message,setMessage]=useState('')
 const [capacityDraft,setCapacityDraft]=useState('')
 const [wizardStep,setWizardStep]=useState(1),[scope,setScope]=useState('all'),[search,setSearch]=useState(''),[genderFilter,setGenderFilter]=useState('all'),[manualMode,setManualMode]=useState(false),[teacherCategory,setTeacherCategory]=useState(''),[sectionTeacherIds,setSectionTeacherIds]=useState<Record<string,string[]>>({}),[headTeacherId,setHeadTeacherId]=useState(''),[qrToken,setQrToken]=useState(''),[qrLoading,setQrLoading]=useState(false),[scheduleBusy,setScheduleBusy]=useState(false),[scheduled,setScheduled]=useState(false)
 const standardRow=standards.find(s=>s.name===standard)
 const groups=standard==='Standard 11'||standard==='Standard 12'?(standardRow?.groups?.length?standardRow.groups:standards.find(s=>s.name==='Standard 11')?.groups||[]):[]
 const sections=groups.length?(standardRow?.groupSections?.[selectedGroup]||[]):(standardRow?.sections||[])
 const students=useMemo(()=>records.filter(p=>p.type==='Student'&&p.details.joining_standard===standard&&(!groups.length||!selectedGroup||p.details.academic_group===selectedGroup||!p.details.academic_group)),[records,standard,selectedGroup,groups.join('|')])
 const pool=useMemo(()=>students.filter(p=>!groups.length||p.details.academic_group===selectedGroup||!p.details.academic_group),[students,selectedGroup,groups.join('|')])
 const sectionStudents=students.filter(p=>p.details.section===selectedSection&&(!groups.length||p.details.academic_group===selectedGroup))
 const room=rooms.find(r=>r.id===selectedRoom)
 const roomCapacity=room?.capacity||0
 const mappedRoomSections=room?standards.flatMap(row=>Object.entries(row.sectionRooms||{}).filter(([,roomId])=>roomId===room.id).map(([sectionName])=>({standardName:row.name,sectionName}))):[]
 if(room&&selectedSection&&!mappedRoomSections.some(x=>x.standardName===standard&&x.sectionName===selectedSection))mappedRoomSections.push({standardName:standard,sectionName:selectedSection})
 const roomStudentIds=new Set(records.filter(p=>p.type==='Student'&&mappedRoomSections.some(x=>p.details.joining_standard===x.standardName&&p.details.section===x.sectionName)).map(p=>p.id))
 const roomOccupancy=roomStudentIds.size
 const available=pool.filter(p=>!p.details.section||p.details.section===selectedSection||!!groups.length&&!p.details.academic_group)
 const genderMatches=(p:Person)=>genderMode==='boys'?p.details.gender==='Male':genderMode==='girls'?p.details.gender==='Female':true
 const filtered=available.filter(genderMatches)
 const visibleStudents=students
 const selected=filtered.filter(p=>selectedIds.includes(p.id))
 const totalAfter=roomOccupancy+selected.filter(p=>p.details.section!==selectedSection||p.details.academic_group!==selectedGroup).length
 const activeTeachers=assignments.filter(a=>a.is_active&&a.standard_name===standard&&a.section_name===selectedSection)
 useEffect(()=>{let live=true;setQrLoading(true);supabase.from('school_classroom_qr').select('qr_token,is_active').eq('school_id',schoolId).eq('standard_name',standard).eq('is_active',true).maybeSingle().then(({data,error})=>{if(!live)return;setQrToken(!error&&data?.qr_token?data.qr_token:'');setQrLoading(false)});return()=>{live=false}},[schoolId,standard])
 useEffect(()=>{const firstGroup=groups[0]||'';setSelectedGroup(firstGroup);setSelectedSection('');setSelectedIds([])},[standard,groups.join('|')])
 useEffect(()=>{setSelectedSection(sections[0]||'');setSelectedIds([])},[selectedGroup,sections.join('|')])
 useEffect(()=>{setSelectedRoom(standardRow?.sectionRooms?.[selectedSection]||'');setCapacityDraft('');setSelectedIds([])},[selectedSection,standardRow?.sectionRooms])
 useEffect(()=>{
  let live=true
  const load=async()=>{
   setLoading(true);setMessage('')
   const [roomResult,teacherResult,assignmentResult,subjectResult]=await Promise.all([
    supabase.from('school_timetable_rooms').select('id,room_code,room_name,capacity,is_active').eq('school_id',schoolId).eq('is_active',true).order('room_name'),
    supabase.from('school_people').select('person_id,full_name,details').eq('school_id',schoolId).eq('record_type','Teacher'),
    supabase.from('school_teacher_class_assignments').select('id,teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id',schoolId),
    supabase.from('school_academic_subjects').select('subject_name,group_name').eq('school_id',schoolId).eq('standard_name',standard).eq('is_active',true).order('subject_name')
   ])
   if(!live)return
   if(roomResult.error||teacherResult.error||assignmentResult.error||subjectResult.error){setMessage(roomResult.error?.message||teacherResult.error?.message||assignmentResult.error?.message||subjectResult.error?.message||'Could not load allotment data.')}
   setRooms((roomResult.data||[]) as Room[])
   setTeachers((teacherResult.data||[]).map((p:any)=>({id:p.person_id,name:p.full_name,range:String(p.details?.teaching_range||'')})))
   setAssignments((assignmentResult.data||[]) as TeacherAssignment[])
   setSubjects([...new Set((subjectResult.data||[]).filter((s:any)=>!s.group_name||s.group_name===selectedGroup).map((s:any)=>s.subject_name as string))])
   setLoading(false)
  }
  void load()
  return()=>{live=false}
 },[schoolId,standard,selectedGroup])
 const toggleStudent=(id:string)=>setSelectedIds(items=>items.includes(id)?items.filter(x=>x!==id):[...items,id])
 const autoSelect=()=>{
  const male=filtered.filter(p=>p.details.gender==='Male'),female=filtered.filter(p=>p.details.gender==='Female'),other=filtered.filter(p=>!['Male','Female'].includes(p.details.gender||''))
  const ordered:string[]=[]
  if(genderMode==='mixed'){
   let i=0;while(i<male.length||i<female.length){if(i<male.length)ordered.push(male[i].id);if(i<female.length)ordered.push(female[i].id);i++}
   ordered.push(...other.map(p=>p.id))
  }else ordered.push(...filtered.map(p=>p.id))
  const remaining=roomCapacity?Math.max(0,roomCapacity-roomOccupancy):ordered.length
  setSelectedIds(ordered.slice(0,remaining))
 }
 const saveStudents=async()=>{
  if(groups.length&&!selectedGroup){setMessage('Select an academic group first.');return}
  if(!selectedSection){setMessage('Create or select a section in the selected group first.');return}
  if(!selectedRoom||!room){setMessage('Select a classroom with a configured capacity before allotting students.');return}
  if(totalAfter>roomCapacity){setMessage('Classroom capacity exceeded across all sections using this room. Increase its verified physical capacity or assign another room.');return}
  if(!selected.length){setMessage('Select at least one student.');return}
  setSaving(true);setMessage('')
  try{for(const p of selected){await onAssign(p.id,selectedSection,selectedGroup||undefined)}
   setSelectedIds([]);setMessage(selected.length+' student(s) allotted to '+standard+' · '+(selectedGroup?selectedGroup+' · ':'')+selectedSection+'.')
  }catch(error){setMessage(error instanceof Error?error.message:'Student allotment failed. Please retry.')}
  finally{setSaving(false)}
 }
 const saveTeachers=async()=>{
  if(!selectedSection||!teacherIds.length){setMessage('Choose a section and at least one eligible teacher.');return}
  setSaving(true);setMessage('')
  for(const id of teacherIds){
   const existing=assignments.find(a=>a.teacher_person_id===id&&a.standard_name===standard&&a.section_name===selectedSection&&(a.subject_name||'')===(teacherSubject||''))
   const result=existing?await supabase.from('school_teacher_class_assignments').update({is_active:true,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',existing.id):await supabase.from('school_teacher_class_assignments').insert({school_id:schoolId,teacher_person_id:id,standard_name:standard,section_name:selectedSection,subject_name:teacherSubject||null})
   if(result.error){setMessage(result.error.message);setSaving(false);return}
  }
  const {data}=await supabase.from('school_teacher_class_assignments').select('id,teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id',schoolId)
  setAssignments((data||[]) as TeacherAssignment[]);setTeacherIds([]);setSaving(false);setMessage('Teacher assignment saved.')
 }
 const removeTeacher=async(row:TeacherAssignment)=>{
  const {error}=await supabase.from('school_teacher_class_assignments').update({is_active:false,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',row.id)
  if(error)setMessage(error.message);else setAssignments(items=>items.map(a=>a.id===row.id?{...a,is_active:false}:a))
 }
 const workflowSections=scope==='section'&&selectedSection?[selectedSection]:sections
 return <div className="standard-progress-wizard">
  <div className="standard-wizard-heading"><div><span className="section-eyebrow">STANDARD SETUP</span><h3>{standard} · Class arrangement</h3><p>Choose students, arrange sections, assign teachers and review permanent attendance access.</p></div><span className="count-pill">{students.length} students</span></div>
  <div className="standard-stepper">{[{n:1,t:'Students'},{n:2,t:'Teacher allotment'},{n:3,t:'Standard overview'}].map(x=><div className={'standard-step '+(wizardStep===x.n?'active':wizardStep>x.n?'complete':'')} key={x.n}><span>{wizardStep>x.n?<Check size={14}/>:x.n}</span><b>{x.t}</b></div>)}</div>
  {message&&<div className="qr-error" role="status">{message}</div>}
  {wizardStep===1&&<div className="standard-wizard-card">
   <div className="standard-wizard-section-head"><div><b>1. Select student scope</b><span>Choose all sections to arrange the full standard, or work with one section.</span></div></div>
   <div className="standard-scope-options"><label className={scope==='all'?'active':''}><input type="radio" checked={scope==='all'} onChange={()=>{setScope('all');setSelectedSection('')}}/> <span><b>All sections</b><small>Arrange every eligible student in {standard}</small></span></label><label className={scope==='section'?'active':''}><input type="radio" checked={scope==='section'} onChange={()=>{setScope('section');setSelectedSection(sections[0]||'')}}/> <span><b>One section</b><small>View or update a selected section only</small></span></label></div>
   {groups.length>0&&<label className="standard-filter-field">Academic group<select value={selectedGroup} onChange={e=>{setSelectedGroup(e.target.value);setSelectedSection('')}}>{groups.map(g=><option key={g}>{g}</option>)}</select></label>}
   {scope==='section'&&<label className="standard-filter-field">Section<select value={selectedSection} onChange={e=>setSelectedSection(e.target.value)}><option value="">Choose section</option>{sections.map(s=><option key={s}>{s}</option>)}</select></label>}
   <div className="standard-student-toolbar"><div><b>Student register</b><span>{scope==='all'?'All students belonging to this standard and its sections':'Students in '+(selectedSection||'selected section')}</span></div><div className="standard-student-filters"><label><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search student"/></label><select value={genderFilter} onChange={e=>setGenderFilter(e.target.value)}><option value="all">Girls & boys</option><option value="boys">Boys only</option><option value="girls">Girls only</option></select></div></div>
   <div className="standard-student-table-wrap"><table className="standard-student-table"><thead><tr><th><input type="checkbox" aria-label="Select all visible students" checked={!!(students.filter(p=>(scope==='all'||p.details.section===selectedSection)&&(!search||p.name.toLowerCase().includes(search.toLowerCase())||p.id.toLowerCase().includes(search.toLowerCase()))&&(genderFilter==='all'||(genderFilter==='boys'?p.details.gender==='Male':p.details.gender==='Female'))).length)&&students.filter(p=>(scope==='all'||p.details.section===selectedSection)&&(!search||p.name.toLowerCase().includes(search.toLowerCase())||p.id.toLowerCase().includes(search.toLowerCase()))&&(genderFilter==='all'||(genderFilter==='boys'?p.details.gender==='Male':p.details.gender==='Female'))).every(p=>selectedIds.includes(p.id))} onChange={e=>{const visible=students.filter(p=>(scope==='all'||p.details.section===selectedSection)&&(!search||p.name.toLowerCase().includes(search.toLowerCase())||p.id.toLowerCase().includes(search.toLowerCase()))&&(genderFilter==='all'||(genderFilter==='boys'?p.details.gender==='Male':p.details.gender==='Female')));setSelectedIds(ids=>e.target.checked?[...new Set([...ids,...visible.map(p=>p.id)])]:ids.filter(id=>!visible.some(p=>p.id===id)))}}/></th><th>Student name</th><th>Admission / ID</th><th>Gender</th><th>Current section</th></tr></thead><tbody>{students.filter(p=>(scope==='all'||p.details.section===selectedSection)&&(!search||p.name.toLowerCase().includes(search.toLowerCase())||p.id.toLowerCase().includes(search.toLowerCase()))&&(genderFilter==='all'||(genderFilter==='boys'?p.details.gender==='Male':p.details.gender==='Female'))).map(p=><tr key={p.id}><td><input type="checkbox" checked={selectedIds.includes(p.id)} onChange={()=>toggleStudent(p.id)}/></td><td><b>{p.name}</b></td><td>{p.details.admission_number||p.id}</td><td>{p.details.gender||'Not set'}</td><td>{p.details.section||'Unassigned'}</td></tr>)}{!students.length&&<tr><td colSpan={5}>No students are registered in this standard.</td></tr>}</tbody></table></div>
   <div className="standard-selection-footer"><span>{selectedIds.length} selected · {students.length} students in standard</span><button type="button" className="secondary-action" onClick={()=>setSelectedIds([])}>Clear selection</button></div>
   <div className="standard-wizard-actions"><span className="standard-ai-note"><Sparkles size={15}/> AI scheduling is available when All sections is selected.</span><button type="button" className="primary-action" disabled={!students.length||!sections.length||scope!=='all'} onClick={()=>{setManualMode(false);setWizardStep(2);setTeacherCategory(numberOf(standard)<=5?'primary':numberOf(standard)<=8?'elementary':'highersecondary')}}><Sparkles size={15}/> AI Schedule</button><button type="button" className="secondary-action" disabled={!selectedSection&&scope==='section'||!sections.length} onClick={()=>{setManualMode(true);setWizardStep(2);setTeacherCategory(numberOf(standard)<=5?'primary':numberOf(standard)<=8?'elementary':'highersecondary')}}>Manual Schedule <ChevronRight size={15}/></button></div>
  </div>}
  {wizardStep===2&&<div className="standard-wizard-card">
   <div className="standard-wizard-section-head"><div><b>2. Allot teachers to sections</b><span>{manualMode?'Manual teacher selection':'AI-assisted teacher selection'} · eligible teachers are filtered by teaching range.</span></div><span className="count-pill">{workflowSections.length} sections</span></div>
   <div className="standard-teacher-category"><button className={teacherCategory==='primary'?'active':''} onClick={()=>setTeacherCategory('primary')}>Primary <small>KG–5</small></button><button className={teacherCategory==='elementary'?'active':''} onClick={()=>setTeacherCategory('elementary')}>Elementary <small>6–8</small></button><button className={teacherCategory==='highersecondary'?'active':''} onClick={()=>setTeacherCategory('highersecondary')}>Higher Secondary <small>9–12</small></button></div>
   <div className="standard-head-select"><label>Head of Standard<select value={headTeacherId} onChange={e=>setHeadTeacherId(e.target.value)}><option value="">Select one teacher as Head of Standard</option>{teachers.filter(t=>eligible(t.range,standard)).map(t=><option key={t.id} value={t.id}>{t.name} · {t.id}</option>)}</select></label><small>The selected teacher will be marked as the academic lead for this standard in this setup.</small></div>
   <div className="standard-section-teacher-grid">{workflowSections.map(section=>{const assigned=sectionTeacherIds[section]||[];return <div className="standard-section-teacher-card" key={section}><div><b>{section}</b><span>{assigned.length} teachers selected</span></div><select multiple value={assigned} onChange={e=>setSectionTeacherIds(old=>({...old,[section]:Array.from(e.target.selectedOptions).map(o=>o.value)}))}>{teachers.filter(t=>eligible(t.range,standard)&&((teacherCategory==='primary'&&numberOf(standard)<=5)||(teacherCategory==='elementary'&&numberOf(standard)>=6&&numberOf(standard)<=8)||(teacherCategory==='highersecondary'&&numberOf(standard)>=9)||!teacherCategory)).map(t=><option key={t.id} value={t.id}>{t.name} · {t.id}</option>)}</select><small>Select the teachers needed for this section.</small></div>})}</div>
   <div className="standard-wizard-actions"><button className="secondary-action" type="button" onClick={()=>setWizardStep(1)}><ChevronLeft size={15}/> Back</button><button className="primary-action" type="button" disabled={scheduleBusy||!headTeacherId||!workflowSections.length||workflowSections.some(s=>!(sectionTeacherIds[s]||[]).length)} onClick={()=>void (async()=>{setScheduleBusy(true);setMessage('');try{for(const section of workflowSections){for(const id of sectionTeacherIds[section]||[]){const existing=assignments.find(a=>a.teacher_person_id===id&&a.standard_name===standard&&a.section_name===section&&!a.subject_name);const res=existing?await supabase.from('school_teacher_class_assignments').update({is_active:true,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',existing.id):await supabase.from('school_teacher_class_assignments').insert({school_id:schoolId,teacher_person_id:id,standard_name:standard,section_name:section,subject_name:null});if(res.error)throw res.error}}const {data,error}=await supabase.from('school_teacher_class_assignments').select('id,teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id',schoolId);if(error)throw error;setAssignments((data||[]) as TeacherAssignment[]);const {data:headRow,error:headError}=await supabase.from('school_people').select('person_id,details').eq('school_id',schoolId).eq('person_id',headTeacherId).single();if(headError)throw headError;const headDetails={...(headRow.details||{}),head_of_standards:[...new Set([...(Array.isArray(headRow.details?.head_of_standards)?headRow.details.head_of_standards:[]),standard])]};const {error:headSaveError}=await supabase.from('school_people').update({details:headDetails,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('person_id',headTeacherId);if(headSaveError)throw headSaveError;if(!manualMode){const eligibleStudents=students.filter(p=>selectedIds.length?selectedIds.includes(p.id):true);const shuffled=[...eligibleStudents].sort(()=>Math.random()-.5);for(let i=0;i<shuffled.length;i++){const section=workflowSections[i%workflowSections.length];if(shuffled[i].details.section!==section)await onAssign(shuffled[i].id,section,selectedGroup||undefined)}}else{for(const p of students.filter(p=>selectedIds.includes(p.id))){if(p.details.section!==workflowSections[0])await onAssign(p.id,workflowSections[0],selectedGroup||undefined)}}setScheduled(true);setWizardStep(3);setMessage('Teacher allotment saved'+(manualMode?'.':' and students distributed across sections using a randomised, balanced assignment.')+'')}catch(e){setMessage(e instanceof Error?e.message:'Could not complete standard scheduling.')}finally{setScheduleBusy(false)}})()}>{scheduleBusy?'Saving schedule…':manualMode?'Save manual schedule':'Schedule by AI'} <ChevronRight size={15}/></button></div>
  </div>}
  {wizardStep===3&&<div className="standard-wizard-card">
   <div className="standard-final-heading"><div className="standard-final-icon"><Check size={22}/></div><div><span className="section-eyebrow">STANDARD READY</span><h3>{standard}</h3><p>Section-wise student and teacher overview. The permanent attendance QR stays linked to this standard.</p></div></div>
   <div className="standard-final-qr"><div><QrCode size={22}/><b>QR Attendance</b><span>Permanent standard QR · updates its linked class roster when sections change.</span></div><div>{qrLoading?'Loading QR…':qrToken?<QRCodeSVG value={'https://radx-os.vercel.app/qr-attendance?token='+encodeURIComponent(qrToken)} size={116}/>:<span>QR not available</span>}</div></div>
   <div className="standard-final-sections">{sections.map(section=>{const roster=students.filter(p=>p.details.section===section&&(!groups.length||p.details.academic_group===selectedGroup));const assigned=assignments.filter(a=>a.standard_name===standard&&a.section_name===section&&a.is_active);return <div className="standard-final-section" key={section}><div className="standard-final-section-head"><b>{section}</b><span>{roster.length} students · {assigned.length} teachers</span></div><div className="standard-final-columns"><div><b>Students</b>{roster.length?roster.map(p=><span key={p.id}>{p.details.roll_number||'—'} · {p.name}</span>):<small>No students assigned</small>}</div><div><b>Teachers</b>{assigned.length?assigned.map(a=><span key={a.id}>{teachers.find(t=>t.id===a.teacher_person_id)?.name||a.teacher_person_id}{a.teacher_person_id===headTeacherId?' · Head of Standard':''}</span>):<small>No teachers assigned</small>}</div></div></div>})}</div>
   <div className="standard-wizard-actions"><button type="button" className="secondary-action" onClick={()=>setWizardStep(2)}><ChevronLeft size={15}/> Edit teacher allotment</button><button type="button" className="primary-action" onClick={()=>{setWizardStep(1);setScheduled(false);setSelectedIds([])}}>Finish</button></div>
  </div>}
  {loading&&<div className="empty-table">Loading teacher, room and section data…</div>}
 </div>
}
