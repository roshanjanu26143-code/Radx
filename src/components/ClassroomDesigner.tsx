import { useEffect, useMemo, useState } from 'react'
import { Armchair, ArrowLeft, ArrowRight, Building2, Check, ChevronRight, DoorOpen, Layers3, Map, Plus, Save, Sparkles, Trash2, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import './ClassroomDesigner.css'
import FloorPlanner from './FloorPlanner'

type Bench = { benchNumber:number; capacity:number; row:number; column:number; x:number; y:number }
type Room = { id:string; room_name:string; room_type:string; capacity:number; is_active:boolean; layout_x:number; layout_y:number; layout_width:number; layout_height:number; bench_layout:Bench[]; wing_side:string; floor_number:number; side_order:number; allotted_standard:string|null; allotted_section:string|null; seats_per_bench:number; bench_mode:'auto'|'manual' }
type Standard = { name:string; sections:string[]; groups?:string[]; groupSections?:Record<string,string[]> }
type Student = { person_id:string; full_name:string; details:Record<string,string> }
type ExamSchedule = { id:string; exam_name:string; standard_name:string; section_name:string; subject_name:string; exam_date:string; start_time:string|null; end_time:string|null }
type Props = { schoolId:string; notify:(message:string)=>void; standards:Standard[] }
const sides = ['North Side','South Side','East Side','West Side']
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,Math.floor(Number(n)||min)))
const sidePosition=(side:string,index:number)=>side==='North Side'?[index,0]:side==='South Side'?[index,8]:side==='East Side'?[8,index]:[0,index]
const normalize=(value:string)=>value.trim().toLowerCase()

export default function ClassroomDesigner({schoolId,notify,standards}:Props){
 const [rooms,setRooms]=useState<Room[]>([])
 const [students,setStudents]=useState<Student[]>([])
 const [schedules,setSchedules]=useState<ExamSchedule[]>([])
 const [selected,setSelected]=useState('')
 const [wing,setWing]=useState('North Side')
 const [floor,setFloor]=useState(1)
 const [roomCount,setRoomCount]=useState(4)
 const [roomPrefix,setRoomPrefix]=useState('')
 const [benchMode,setBenchMode]=useState<'auto'|'manual'>('auto')
 const [standardName,setStandardName]=useState(standards[0]?.name||'')
 const [sectionName,setSectionName]=useState('')
 const [seatsPerBench,setSeatsPerBench]=useState(2)
 const [manualBenchCount,setManualBenchCount]=useState(20)
 const [loading,setLoading]=useState(true)
 const [saving,setSaving]=useState(false)
 const [step,setStep]=useState(1)
 const [examScheduleId,setExamScheduleId]=useState('')
 const [allotting,setAllotting]=useState(false)
 const [error,setError]=useState('')
 const [strengths,setStrengths]=useState<Record<string,number>>({})
 const [simulationView,setSimulationView]=useState<'2d'|'3d'>('3d')

 const selectedStandard=standards.find(item=>item.name===standardName)
 const isHigher=standardName==='Standard 11'||standardName==='Standard 12'
 const sectionOptions=isHigher?Object.values(selectedStandard?.groupSections||{}).flat():selectedStandard?.sections||[]
 const sectionKey=(standard:string,section:string)=>standard+'::'+section
 const currentStrength=strengths[sectionKey(standardName,sectionName)] ?? students.filter(s=>s.details.joining_standard===standardName && (s.details.section===sectionName || (s.details.section||'').split('-').slice(-1)[0]===sectionName.split('-').slice(-1)[0])).length
 const activeRoom=rooms.find(room=>room.id===selected)||null
 const calculatedBenchCount=benchMode==='auto'?Math.ceil(Math.max(0,currentStrength)/Math.max(1,seatsPerBench)):clamp(manualBenchCount,1,150)
 const benchCapacity=benchMode==='auto'?seatsPerBench:seatsPerBench
 const makeBenches=(count:number,capacity:number):Bench[]=>Array.from({length:count},(_,i)=>({benchNumber:i+1,capacity,row:Math.floor(i/5)+1,column:i%5+1,x:(i%5)*76+24,y:Math.floor(i/5)*58+30}))
 const previewBenches=useMemo(()=>makeBenches(calculatedBenchCount,benchCapacity),[calculatedBenchCount,benchCapacity])
 const selectedSchedule=schedules.find(item=>item.id===examScheduleId)

 const load=async()=>{
  setLoading(true);setError('')
  const [roomResult,studentResult,strengthResult,scheduleResult]=await Promise.all([
   supabase.from('school_exam_rooms').select('id,room_name,room_type,capacity,is_active,layout_x,layout_y,layout_width,layout_height,bench_layout,wing_side,floor_number,side_order,allotted_standard,allotted_section,seats_per_bench,bench_mode,is_master_template').eq('school_id',schoolId).order('floor_number').order('wing_side').order('side_order'),
   supabase.from('school_people').select('person_id,full_name,details').eq('school_id',schoolId).eq('record_type','Student'),
   supabase.from('school_section_strengths').select('standard_name,section_name,student_count').eq('school_id',schoolId),
   supabase.from('school_exam_schedules').select('id,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time').eq('school_id',schoolId).order('exam_date').order('start_time')
  ])
  if(roomResult.error){setError(roomResult.error.message);setLoading(false);return}
  if(studentResult.error){setError(studentResult.error.message);setLoading(false);return}
  if(scheduleResult.error){setError(scheduleResult.error.message);setLoading(false);return}
  const visibleRooms=(roomResult.data||[]).filter((r:any)=>!r.is_master_template)
  setRooms(visibleRooms.map((r:any)=>({...r,wing_side:r.wing_side||'North Side',floor_number:r.floor_number??1,side_order:r.side_order??1,allotted_standard:r.allotted_standard||null,allotted_section:r.allotted_section||null,seats_per_bench:r.seats_per_bench??2,bench_mode:r.bench_mode||'manual',bench_layout:Array.isArray(r.bench_layout)?r.bench_layout:[]})) as Room[])
  setStudents((studentResult.data||[]) as Student[])
  setStrengths(Object.fromEntries((strengthResult.data||[]).map((row:any)=>[sectionKey(row.standard_name,row.section_name),Number(row.student_count)||0])))
  setSchedules((scheduleResult.data||[]) as ExamSchedule[])
  setSelected(current=>current&&visibleRooms.some((r:any)=>r.id===current)?current:visibleRooms[0]?.id||'')
  setLoading(false)
 }
 useEffect(()=>{void load()},[schoolId])
 useEffect(()=>{if(!sectionOptions.includes(sectionName))setSectionName(sectionOptions[0]||'')},[standardName,standards,sectionName])

 const saveRoom=async(room:Partial<Room>&{room_name:string;layout_x:number;layout_y:number;side_order:number;bench_layout:Bench[]})=>{
  const payload={school_id:schoolId,room_name:room.room_name,room_type:'classroom',capacity:room.bench_layout.reduce((n,b)=>n+b.capacity,0),is_active:true,layout_x:room.layout_x,layout_y:room.layout_y,layout_width:1,layout_height:1,bench_layout:room.bench_layout,wing_side:wing,floor_number:floor,side_order:room.side_order,updated_at:new Date().toISOString()}
  const {data,error}=await supabase.from('school_exam_rooms').insert(payload).select('id').single()
  if(error)throw error
  return data.id as string
 }
 const autoAddRooms=async()=>{
  const amount=clamp(roomCount,1,40)
  const existing=rooms.filter(r=>r.floor_number===floor&&r.wing_side===wing)
  const used=new Set(existing.map(r=>r.side_order))
  let next=1
  while(used.has(next))next++
  const benches=makeBenches(Math.max(1,calculatedBenchCount),seatsPerBench)
  setSaving(true)
  try{
   const created:string[]=[]
   for(let i=0;i<amount;i++){
    while(used.has(next))next++
    const sequence=next++
    used.add(sequence)
    const [x,y]=sidePosition(wing,sequence-1)
    const number=floor*100+sequence
    const roomName=roomPrefix.trim()?roomPrefix.trim()+' '+number:String(number)
    const id=await saveRoom({room_name:roomName,layout_x:x,layout_y:y,side_order:sequence,bench_layout:benches})
    created.push(id)
   }
   await load();if(created[0])setSelected(created[0])
   notify(amount+' classrooms added to '+wing+' · Floor '+floor+'.')
  }catch(e){notify('Room generation stopped: '+(e instanceof Error?e.message:'Unknown error'))}
  finally{setSaving(false)}
 }
 const saveSelected=async()=>{
  if(!activeRoom)return
  const benches=makeBenches(calculatedBenchCount,benchCapacity)
  setSaving(true)
  const {error}=await supabase.from('school_exam_rooms').update({room_name:activeRoom.room_name,capacity:benches.reduce((n,b)=>n+b.capacity,0),bench_layout:benches,wing_side:activeRoom.wing_side,floor_number:activeRoom.floor_number,allotted_standard:benchMode==='auto'?standardName:null,allotted_section:benchMode==='auto'?sectionName:null,seats_per_bench:seatsPerBench,bench_mode:benchMode,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',activeRoom.id)
  setSaving(false)
  if(error){notify('Room update failed: '+error.message);return}
  notify('Bench layout and capacity saved for '+activeRoom.room_name+'.');await load()
 }
 const selectRoom=(room:Room)=>{
  setSelected(room.id);setWing(room.wing_side);setFloor(room.floor_number)
  setBenchMode(room.bench_mode||'manual');setStandardName(room.allotted_standard||standards[0]?.name||'');setSectionName(room.allotted_section||'');setManualBenchCount(Math.max(1,room.bench_layout?.length||10));setSeatsPerBench(room.seats_per_bench||room.bench_layout?.[0]?.capacity||2)
 }
 const deleteRoom=async()=>{
  if(!activeRoom)return
  if(!window.confirm('Delete '+activeRoom.room_name+'? Rooms with existing exam seat assignments cannot be deleted.'))return
  const {error}=await supabase.from('school_exam_rooms').delete().eq('school_id',schoolId).eq('id',activeRoom.id)
  if(error){notify('Room could not be deleted: '+error.message);return}
  setSelected('');notify('Classroom deleted.');await load()
 }
 const allocateSeats=async()=>{
  if(!selectedSchedule){notify('Choose an exam schedule first.');return}
  const usableRooms=rooms.filter(r=>r.is_active&&r.bench_layout.length>0)
  if(!usableRooms.length){notify('Save at least one room with benches before allotting seats.');return}
  setAllotting(true)
  try{
   const groupSchedules=schedules.filter(s=>s.exam_name===selectedSchedule.exam_name&&s.exam_date===selectedSchedule.exam_date&&s.start_time===selectedSchedule.start_time&&s.end_time===selectedSchedule.end_time)
   const scheduleIds=groupSchedules.map(s=>s.id)
   const {data:existing,error:existingError}=await supabase.from('school_exam_seat_assignments').select('id').eq('school_id',schoolId).in('exam_schedule_id',scheduleIds).limit(1)
   if(existingError)throw existingError
   if(existing?.length){throw new Error('Seat allotments already exist for this exam session. Remove the existing allotment before generating a new one.')}
   const classGroups=groupSchedules.map(schedule=>({schedule,students:students.filter(student=>student.details.joining_standard===schedule.standard_name&&(student.details.section===schedule.section_name || normalize(student.details.section||'')===normalize(schedule.section_name)))})).filter(group=>group.students.length)
   if(!classGroups.length)throw new Error('No student records match the selected exam schedule sections.')
   const queues=classGroups.map(group=>({...group,students:[...group.students].sort((a,b)=>a.full_name.localeCompare(b.full_name))}))
   const seatAssignments:{schedule:ExamSchedule;student:Student;room:Room;bench:Bench;seat:number}[]=[]
   const sortedRooms=[...usableRooms].sort((a,b)=>b.capacity-a.capacity||a.room_name.localeCompare(b.room_name))
   let rowOffset=0
   for(const room of sortedRooms){
    const benches=[...room.bench_layout].sort((a,b)=>a.row-b.row||a.column-b.column||a.benchNumber-b.benchNumber)
    for(const bench of benches){
     const row=bench.row+rowOffset
     let seatOrder:number[]
     if(bench.capacity>=3&&queues.length>=3)seatOrder=row%2===0?[0,2,1]:[1,2,0]
     else if(bench.capacity>=3&&queues.length===2)seatOrder=[0,2]
     else if(bench.capacity===2&&queues.length>=2)seatOrder=row%2===0?[0,1]:[1,0]
     else seatOrder=Array.from({length:bench.capacity},(_,index)=>index)
     for(const [orderPosition,seatIndex] of seatOrder.entries()){
      let preferred=queues.length===1?0:(bench.capacity>=3&&queues.length===2?orderPosition:seatIndex%queues.length)
      if(row%2===1&&queues.length>1)preferred=(preferred+1)%queues.length
      const group=queues[preferred]?.students.length ? queues[preferred] : queues.find(item=>item.students.length)
      if(!group)continue
      const student=group.students.shift()
      if(student)seatAssignments.push({schedule:group.schedule,student,room,bench,seat:seatIndex+1})
     }
    }
    rowOffset+=benches.reduce((max,bench)=>Math.max(max,bench.row),0)
   }
   const remaining=queues.reduce((sum,group)=>sum+group.students.length,0)
   if(remaining>0)throw new Error('Not enough configured anti-cheating seats. Unassigned students: '+remaining+'. Increase room benches or add exam rooms.')
   const user=await supabase.auth.getUser()
   const rows=seatAssignments.map(entry=>({school_id:schoolId,exam_schedule_id:entry.schedule.id,student_person_id:entry.student.person_id,room_id:entry.room.id,exam_date:entry.schedule.exam_date,start_time:entry.schedule.start_time||'09:00',end_time:entry.schedule.end_time||'12:00',bench_number:entry.bench.benchNumber,seat_number:entry.seat,created_by:user.data.user?.id||null}))
   const {error:insertError}=await supabase.from('school_exam_seat_assignments').insert(rows)
   if(insertError)throw insertError
   notify('Seat allotment generated for '+rows.length+' students. Bench positions alternate exam queues with row staggering.')
  }catch(e){notify('Seat allotment failed: '+(e instanceof Error?e.message:'Unknown error'))}
  finally{setAllotting(false)}
 }

 const floorRooms=rooms.filter(r=>r.floor_number===floor)
 const mapRooms=floorRooms.filter(r=>r.wing_side===wing)
 return <section className="workspace-panel classroom-designer classroom-blueprint">
  <div className="workspace-heading"><div><span className="section-eyebrow">ADMINISTRATION · SPACE PLANNING</span><h2>School Blueprint & Auto-Bench Designer</h2><p>Design campus wings, configure classroom seating and prepare exam seat allotments.</p></div><span className="count-pill">{rooms.length} rooms</span></div>
  <FloorPlanner schoolId={schoolId} notify={notify}/>
  <div className="blueprint-steps">{[{n:1,label:'Campus blueprint',sub:'Wings & classrooms'},{n:2,label:'Bench designer',sub:'Class strength & seating'},{n:3,label:'Save & exam allotment',sub:'Exam-ready layout'}].map(item=><button type="button" key={item.n} className={'blueprint-step '+(step===item.n?'active':step>item.n?'complete':'')} onClick={()=>setStep(item.n)}><span>{step>item.n?<Check size={16}/>:item.n}</span><div><b>{item.label}</b><small>{item.sub}</small></div><ChevronRight size={15}/></button>)}</div>
  {error&&<div className="qr-error">{error}</div>}
  {step===1&&<div className="blueprint-workspace">
   <aside className="blueprint-panel"><h3><Map size={17}/> Campus layout setup</h3><label>Building wing / side<select value={wing} onChange={e=>setWing(e.target.value)}>{sides.map(side=><option key={side}>{side}</option>)}</select></label><label>Floor<select value={floor} onChange={e=>setFloor(Number(e.target.value))}>{Array.from({length:8},(_,i)=>i).map(value=><option key={value} value={value}>{value===0?'Ground floor':'Floor '+value}</option>)}</select></label><label>Number of classrooms on this side<input type="number" min="1" max="40" value={roomCount} onChange={e=>setRoomCount(clamp(Number(e.target.value),1,40))}/></label><label>Room number prefix (optional)<input value={roomPrefix} onChange={e=>setRoomPrefix(e.target.value)} placeholder="e.g. Block A"/></label><button type="button" className="primary-action" disabled={saving} onClick={()=>void autoAddRooms()}><Plus size={15}/>{saving?'Generating rooms…':'Auto-Add Rooms'}</button><p className="field-hint">Room numbers follow floor numbering: Floor 1 → 101, 102, 103. Existing numbers are skipped.</p><div className="blueprint-side-list">{sides.map(side=><button type="button" key={side} className={wing===side?'selected':''} onClick={()=>setWing(side)}><span className={'side-dot '+side.split(' ')[0].toLowerCase()}/>{side}<b>{rooms.filter(r=>r.floor_number===floor&&r.wing_side===side).length}</b></button>)}</div></aside>
   <div className="blueprint-canvas-wrap"><div className="blueprint-canvas-heading"><div><b>2D School Campus Blueprint</b><span>{wing} · {floor===0?'Ground floor':'Floor '+floor}</span></div><span className="blueprint-canvas-legend"><i/> Selected wing <i className="room-legend"/> Classroom</span></div><div className="blueprint-canvas"><div className="blueprint-campus-label">SCHOOL CAMPUS</div><div className={'blueprint-wing '+wing.split(' ')[0].toLowerCase()}><span>{wing.toUpperCase()}</span></div><div className="blueprint-room-track">{mapRooms.length?mapRooms.sort((a,b)=>a.side_order-b.side_order).map(room=><button type="button" key={room.id} className={'blueprint-room '+(selected===room.id?'selected':'')} onClick={()=>{selectRoom(room);setStep(2)}}><DoorOpen size={18}/><b>{room.room_name}</b><small>{room.capacity} seats</small></button>):<div className="blueprint-empty">No rooms on this side yet. Use Auto-Add Rooms to start.</div>}</div><div className="blueprint-ground-line"/></div><div className="blueprint-floor-summary"><span><Building2 size={15}/> {floorRooms.length} rooms on this floor</span><span><Users size={15}/> {floorRooms.reduce((n,r)=>n+r.capacity,0)} total seats</span><button type="button" className="secondary-action" onClick={()=>void load()}>Refresh blueprint</button></div></div>
  </div>}
  {step===2&&<div className="bench-designer-layout">
   <aside className="blueprint-panel"><h3><Layers3 size={17}/> Room inspector</h3><label>Floor<select value={floor} onChange={e=>setFloor(Number(e.target.value))}>{Array.from({length:8},(_,i)=>i).map(v=><option key={v} value={v}>{v===0?'Ground floor':'Floor '+v}</option>)}</select></label><label>Wing<select value={wing} onChange={e=>setWing(e.target.value)}>{sides.map(v=><option key={v}>{v}</option>)}</select></label><label>Classroom<select value={selected} onChange={e=>{const room=rooms.find(r=>r.id===e.target.value);if(room)selectRoom(room)}}><option value="">Choose classroom</option>{rooms.filter(r=>r.floor_number===floor&&r.wing_side===wing).map(room=><option key={room.id} value={room.id}>{room.room_name}</option>)}</select></label>{activeRoom&&<><div className="inspector-room-card"><b>{activeRoom.room_name}</b><span>{activeRoom.wing_side} · Floor {activeRoom.floor_number}</span><strong>{activeRoom.capacity} seats saved</strong></div><div className="bench-mode-tabs"><button type="button" className={benchMode==='auto'?'active':''} onClick={()=>setBenchMode('auto')}>Auto from Standard</button><button type="button" className={benchMode==='manual'?'active':''} onClick={()=>setBenchMode('manual')}>Manual benches</button></div>{benchMode==='auto'?<><label>Standard<select value={standardName} onChange={e=>setStandardName(e.target.value)}>{standards.map(s=><option key={s.name}>{s.name}</option>)}</select></label><label>Section / Group section<select value={sectionName} onChange={e=>setSectionName(e.target.value)}><option value="">Select section</option>{sectionOptions.map(s=><option key={s}>{s}</option>)}</select></label><div className="strength-preview"><Users size={17}/><span>Enrolled students</span><b>{currentStrength}</b></div></>:<label>Number of benches<input type="number" min="1" max="150" value={manualBenchCount} onChange={e=>setManualBenchCount(clamp(Number(e.target.value),1,150))}/></label>}<label>Seats per bench<select value={seatsPerBench} onChange={e=>setSeatsPerBench(Number(e.target.value))}><option value={2}>2 seats</option><option value={3}>3 seats</option></select></label><div className="bench-capacity-card"><span>Required benches</span><b>{calculatedBenchCount}</b><span>Seat capacity</span><b>{calculatedBenchCount*seatsPerBench}</b></div><button type="button" className="primary-action" disabled={saving||!activeRoom||!calculatedBenchCount} onClick={()=>void saveSelected()}><Save size={15}/>{saving?'Saving…':'Save bench layout'}</button><button type="button" className="secondary-action classroom-delete" onClick={()=>void deleteRoom()}><Trash2 size={15}/> Delete room</button></>}{!activeRoom&&<p className="field-hint">Choose a room from the campus blueprint or the classroom list above.</p>}<button type="button" className="secondary-action" onClick={()=>setStep(1)}><ArrowLeft size={15}/> Back to blueprint</button></aside>
   <div className="bench-canvas-panel"><div className="blueprint-canvas-heading"><div><b>{activeRoom?.room_name||'Select a classroom'} · Bench layout</b><span>3D classroom model · Change view to inspect the room layout</span></div><div className="simulation-controls"><button type="button" className={simulationView==='2d'?'active':''} onClick={()=>setSimulationView('2d')}>2D</button><button type="button" className={simulationView==='3d'?'active':''} onClick={()=>setSimulationView('3d')}>3D View</button><span className="count-pill">{calculatedBenchCount} benches</span></div></div>{simulationView==='3d'?<div className="classroom-3d-stage"><div className="classroom-3d-model"><div className="room-back-wall"><div className="wall-window left-window"></div><div className="wall-blackboard">BLACKBOARD</div><div className="wall-window right-window"></div></div><div className="room-left-wall"><span>CLASSROOM</span></div><div className="room-right-wall"><span>CLASSROOM</span></div><div className="room-floor"><div className="floor-teacher-desk"><span>TEACHER DESK</span></div><div className="floor-bench-grid">{previewBenches.map((bench,benchIndex)=><div className="bench-3d" key={bench.benchNumber}><span className="bench-3d-number">{bench.benchNumber}</span><div className="bench-3d-top"></div><div className="bench-3d-seats">{Array.from({length:bench.capacity},(_,i)=><i className={benchIndex*seatsPerBench+i<currentStrength&&benchMode==='auto'?'occupied':''} key={i}>{i+1}</i>)}</div></div>)}</div><div className="floor-door"><DoorOpen size={16}/> DOOR</div></div></div><div className="simulation-legend"><span><i className="legend-occupied"/> Student seat</span><span><i className="legend-empty"/> Empty seat</span><span>Drag-free 3D preview · Layout is saved with bench positions</span></div></div>:<div className="classroom-simulation"><div className="classroom-top-wall"><span className="sim-window">WINDOW</span><div className="sim-board">BLACKBOARD</div><span className="sim-window">WINDOW</span></div><div className="classroom-room-body"><div className="sim-teacher-zone"><div className="sim-teacher-desk"><Armchair size={17}/> TEACHER DESK</div><span className="sim-front-label">FRONT OF CLASSROOM</span></div><div className="sim-aisle-label">CENTRAL WALKWAY</div><div className="bench-grid-preview">{previewBenches.map((bench,benchIndex)=><div className="bench-unit" key={bench.benchNumber}><span>BENCH {bench.benchNumber}</span><div>{Array.from({length:bench.capacity},(_,i)=><i className={benchIndex*seatsPerBench+i<currentStrength&&benchMode==='auto'?'occupied':'empty'} key={i}>{i+1}</i>)}</div></div>)}</div><div className="sim-back-zone"><span>BACK WALL</span><span className="sim-door"><DoorOpen size={15}/> DOOR</span></div></div></div>}<div className="bench-preview-footer"><span><Armchair size={15}/> {calculatedBenchCount} benches</span><span>{calculatedBenchCount*seatsPerBench} seats</span><span>{benchMode==='auto'?'Orange seats: enrolled students ('+currentStrength+')':'Manual layout preview'}</span></div></div>
  </div>}
  {step===3&&<div className="exam-allotment-layout"><div className="exam-allotment-summary"><div className="allotment-stat"><span>Saved rooms</span><b>{rooms.length}</b></div><div className="allotment-stat"><span>Total capacity</span><b>{rooms.reduce((n,r)=>n+r.capacity,0)}</b></div><div className="allotment-stat"><span>Bench positions</span><b>{rooms.reduce((n,r)=>n+r.bench_layout.length,0)}</b></div></div><div className="exam-allotment-card"><div><span className="section-eyebrow">EXAM SEAT ALLOTMENT</span><h3>Generate anti-cheating seat plan</h3><p>Select an exam sitting. Students from the same session's sections are interleaved across room benches to reduce neighbouring classmates.</p></div><label>Exam schedule<select value={examScheduleId} onChange={e=>setExamScheduleId(e.target.value)}><option value="">Choose exam schedule</option>{schedules.map(schedule=><option key={schedule.id} value={schedule.id}>{schedule.exam_name} · {schedule.standard_name} / {schedule.section_name} · {schedule.exam_date} · {schedule.subject_name}</option>)}</select></label>{selectedSchedule&&<div className="selected-exam-info"><b>{selectedSchedule.exam_name}</b><span>{selectedSchedule.exam_date} · {selectedSchedule.start_time||'Time pending'}–{selectedSchedule.end_time||'Time pending'}</span><span>Related sections in the same date/time session will be included automatically.</span></div>}<button type="button" className="primary-action" disabled={allotting||!selectedSchedule||!rooms.some(r=>r.bench_layout.length)} onClick={()=>void allocateSeats()}><Sparkles size={16}/>{allotting?'Generating seats…':'Generate exam seat allotment'}</button><p className="field-hint">This uses the existing Supabase exam schedule and seat-assignment tables. It is a rule-based anti-cheating allocator, not an external AI model or an HTTP /api/exam/auto-allot endpoint.</p></div><div className="saved-room-list"><div className="blueprint-canvas-heading"><div><b>Saved classrooms</b><span>Exact bench coordinates are stored in each room's bench_layout JSON.</span></div><button type="button" className="secondary-action" onClick={()=>void load()}>Refresh</button></div>{rooms.map(room=><button type="button" key={room.id} className="saved-room-row" onClick={()=>{selectRoom(room);setStep(2)}}><span><DoorOpen size={17}/></span><b>{room.room_name}</b><small>{room.wing_side} · Floor {room.floor_number}</small><strong>{room.bench_layout.length} benches · {room.capacity} seats</strong><ChevronRight size={16}/></button>)}</div><div className="exam-step-actions"><button type="button" className="secondary-action" onClick={()=>setStep(2)}><ArrowLeft size={15}/> Back to bench designer</button><button type="button" className="primary-action" onClick={()=>setStep(1)}>Back to blueprint <ArrowRight size={15}/></button></div></div>}
 </section>
}
