import {useEffect,useMemo,useState} from 'react'
import {Canvas} from '@react-three/fiber'
import {OrbitControls,Text} from '@react-three/drei'
import {CalendarDays,RefreshCw,Users,Armchair} from 'lucide-react'
import {supabase} from '../lib/supabase'
type Exam={id:string;academic_year:string;exam_name:string;standard_name:string;section_name:string;subject_name:string;exam_date:string;start_time:string|null;end_time:string|null}
type Room={id:string;room_name:string;capacity:number;bench_layout:any[];layout_x:number;layout_y:number;layout_width:number;layout_height:number;floor_number:number}
type Assignment={exam_schedule_id:string;student_person_id:string;room_id:string;bench_number:number;seat_number:number}
type Student={person_id:string;full_name:string}
type SeatView=Assignment&{student_name:string;room_name:string;bench:any}
function ExamRoom({room,seats}:{room:Room;seats:SeatView[]}){
 const benches=room.bench_layout||[],x=room.layout_x*5,z=room.layout_y*5,y=(room.floor_number-1)*3
 return <group position={[x,y,z]}>
  <mesh position={[0,.02,0]} receiveShadow><boxGeometry args={[Math.max(2,room.layout_width),.12,Math.max(2,room.layout_height)]}/><meshStandardMaterial color="#e9e2d5"/></mesh>
  <mesh position={[0,.1,-room.layout_height/2+.18]}><boxGeometry args={[Math.max(1,room.layout_width*.72),.55,.12]}/><meshStandardMaterial color="#315f53"/></mesh>
  <Text position={[0,.35,-room.layout_height/2+.32]} fontSize={.22} color="#26352e" anchorX="center">{room.room_name}</Text>
  {benches.map((b:any,i)=>{const bx=(Number(b.x)||0)/50-room.layout_width/2+.45,bz=(Number(b.y)||0)/50-room.layout_height/2+.65,assigned=seats.filter(s=>s.bench_number===Number(b.benchNumber??i+1));return <group key={i} position={[bx,.18,bz]}>
   <mesh castShadow><boxGeometry args={[.78,.16,.34]}/><meshStandardMaterial color="#a8794c"/></mesh>
   {assigned.map((s,n)=>{const count=Math.max(1,Number(b.capacity)||2),sx=(n-(count-1)/2)*.25;return <group key={s.student_person_id} position={[sx,.27,.27]}>
    <mesh castShadow><sphereGeometry args={[.105,12,10]}/><meshStandardMaterial color="#ed8a35"/></mesh>
    <Text position={[0,.22,0]} fontSize={.105} color="#1e2a24" anchorX="center" maxWidth={1.2}>{s.student_name}</Text>
    <Text position={[0,-.04,.02]} fontSize={.085} color="#315f53" anchorX="center">{String(s.seat_number)}</Text>
   </group>})}
  </group>})}
 </group>
}
export default function ExamSeatingSimulation({schoolId}:{schoolId:string}){
 const [exams,setExams]=useState<Exam[]>([]),[rooms,setRooms]=useState<Room[]>([]),[assignments,setAssignments]=useState<Assignment[]>([]),[students,setStudents]=useState<Student[]>([])
 const [selected,setSelected]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('')
 const load=async()=>{if(!schoolId)return;setLoading(true);setError('')
  const [e,r,a,p]=await Promise.all([
   supabase.from('school_exam_schedules').select('id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time').eq('school_id',schoolId).order('exam_date'),
   supabase.from('school_exam_rooms').select('id,room_name,capacity,bench_layout,layout_x,layout_y,layout_width,layout_height,floor_number').eq('school_id',schoolId).eq('is_active',true),
   supabase.from('school_exam_seat_assignments').select('exam_schedule_id,student_person_id,room_id,bench_number,seat_number').eq('school_id',schoolId),
   supabase.from('school_people').select('person_id,full_name').eq('school_id',schoolId).eq('record_type','Student')
  ])
  const failed=[e,r,a,p].find(x=>x.error);if(failed?.error){setError(failed.error.message);setLoading(false);return}
  const rows=(e.data||[]) as Exam[];setExams(rows);setRooms((r.data||[]) as Room[]);setAssignments((a.data||[]) as Assignment[]);setStudents((p.data||[]) as Student[])
  setSelected(current=>rows.some(row=>row.id===current)?current:(rows[0]?.id||''));setLoading(false)
 }
 useEffect(()=>{void load()},[schoolId])
 const activeExam=exams.find(e=>e.id===selected)
 const activeSeats=useMemo<SeatView[]>(()=>assignments.filter(a=>a.exam_schedule_id===selected).map(a=>{const room=rooms.find(r=>r.id===a.room_id);const bench=(room?.bench_layout||[]).find((b:any,i:number)=>Number(b.benchNumber??i+1)===a.bench_number);return {...a,student_name:students.find(s=>s.person_id===a.student_person_id)?.full_name||a.student_person_id,room_name:room?.room_name||'Room',bench}}),[assignments,rooms,students,selected])
 const activeRooms=rooms.filter(r=>activeSeats.some(s=>s.room_id===r.id))
 return <section style={{margin:'14px 0',border:'1px solid #d8dfda',borderRadius:14,background:'#fff',overflow:'hidden'}}>
  <div style={{padding:'12px 16px',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',borderBottom:'1px solid #e5e9e6'}}>
   <span style={{display:'inline-flex',alignItems:'center',gap:7,fontWeight:800,color:'#26352e'}}><Armchair size={17}/> Exam seating simulation</span><span style={{color:'#718078',fontSize:12}}>Academic schedule → saved seat allocations → 3D room view</span><span style={{flex:1}}/>
   <label style={{display:'flex',alignItems:'center',gap:7,fontSize:12}}><CalendarDays size={15}/> Exam<select value={selected} onChange={e=>setSelected(e.target.value)} style={{maxWidth:290,padding:'7px 9px',border:'1px solid #ccd5ce',borderRadius:8}}>
    <option value="">Select scheduled exam</option>{exams.map(e=><option key={e.id} value={e.id}>{e.exam_date+' · '+e.exam_name+' · '+e.standard_name+'-'+e.section_name+' · '+e.subject_name+(e.start_time?' ('+e.start_time.slice(0,5)+')':'')}</option>)}
   </select></label><button onClick={()=>void load()} disabled={loading} style={{display:'inline-flex',alignItems:'center',gap:6,padding:'7px 10px',border:'1px solid #ccd5ce',borderRadius:8,background:'#fff'}}><RefreshCw size={14}/> Refresh</button>
  </div>
  <div style={{padding:'10px 16px',display:'flex',gap:18,flexWrap:'wrap',fontSize:12,color:'#58675f'}}><span><b>{activeExam?.academic_year||'—'}</b> academic year</span><span><b>{activeExam?.exam_date||'—'}</b> exam date</span><span><b>{activeExam?.start_time?.slice(0,5)||'—'}–{activeExam?.end_time?.slice(0,5)||'—'}</b> session</span><span><Users size={13} style={{verticalAlign:'-2px'}}/> <b>{activeSeats.length}</b> allocated students</span><span><b>{activeRooms.length}</b> rooms in use</span></div>
  {error?<p style={{padding:16,color:'#b42318',fontSize:13}}>{error}</p>:!selected?<p style={{padding:18,color:'#718078',fontSize:13}}>Create an exam schedule and save its seat allotment to view students in the 3D simulation.</p>:!activeSeats.length?<p style={{padding:18,color:'#8a5a17',fontSize:13}}>No saved seat allocations found for this exam. Generate and save the seat allotment first.</p>:<div style={{height:440,background:'#e8efea'}}><Canvas shadows camera={{position:[13,13,17],fov:42}}><color attach="background" args={['#e8efea']}/><ambientLight intensity={1.1}/><directionalLight position={[8,14,8]} intensity={1.8} castShadow/><gridHelper args={[50,50,'#b9c7bd','#d0d9d2']}/>{activeRooms.map(room=><ExamRoom key={room.id} room={room} seats={activeSeats.filter(s=>s.room_id===room.id)}/>)}<OrbitControls makeDefault enableDamping/></Canvas></div>}
  <div style={{padding:'9px 16px',borderTop:'1px solid #e5e9e6',fontSize:11,color:'#75827a'}}>Orange markers = allocated students · Labels show student names and seat numbers. The simulation reads the saved exam seat plan; it does not create or change allocations.</div>
 </section>
}
