import { useEffect, useMemo, useState } from 'react'
import { Copy, Grid3X3, Layers3, Users, DoorOpen, Eye, Zap, Lightbulb, Wind, Activity, Save, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import './FloorPlanner.css'

type Bench = { benchNumber:number; capacity:number; row:number; column:number; x:number; y:number }
type Room = { id:string; room_name:string; capacity:number; bench_layout:Bench[]; wing_side:string; floor_number:number; side_order:number; template_id:string|null; is_master_template:boolean; template_version:number; mirrored:boolean; grid_x:number; grid_y:number; room_width_ft:number; room_length_ft:number; utility_anchors:Record<string,string|number>; room_type:string }
type Props = { schoolId:string; notify:(message:string)=>void }
const seats = ['Aarav','Aadhya','Aditya','Ananya','Arjun','Diya','Ishaan','Kavya','Krishna','Meera','Nila','Pranav','Riya','Rohan','Saanvi','Vihaan','Yash','Zoya']
const makeBenches = (count:number, perBench:number, total=count*perBench):Bench[] => Array.from({length:count},(_,i)=>({benchNumber:i+1,capacity:Math.min(perBench,Math.max(1,total-i*perBench)),row:Math.floor(i/3)+1,column:i%3+1,x:(i%3)*100+30,y:Math.floor(i/3)*80+30}))

export default function FloorPlanner({schoolId,notify}:Props){
 const [rooms,setRooms]=useState<Room[]>([])
 const [master,setMaster]=useState<Room|null>(null)
 const [width,setWidth]=useState(20)
 const [length,setLength]=useState(25)
 const [benchSeats,setBenchSeats]=useState(2)
 const [maxCapacity,setMaxCapacity]=useState(45)
 const [aisle,setAisle]=useState(1.8)
 const [floor,setFloor]=useState(0)
 const [studentTotal,setStudentTotal]=useState(360)
 const [studentNames,setStudentNames]=useState<string[]>([])
 const [busy,setBusy]=useState(false)
 const [mirrorNext,setMirrorNext]=useState(false)
 const [selectedZone,setSelectedZone]=useState('classroom')
 const [corridorWidth,setCorridorWidth]=useState(2.4)
 const [noiseZone,setNoiseZone]=useState('quiet')
 const [showChecks,setShowChecks]=useState(false)
 const templateBenches=useMemo(()=>makeBenches(Math.ceil(maxCapacity/benchSeats),benchSeats,maxCapacity),[maxCapacity,benchSeats])
 const capacity=rooms.filter(r=>!r.is_master_template&&r.floor_number===floor).reduce((n,r)=>n+r.capacity,0)
 const activeRooms=rooms.filter(r=>!r.is_master_template&&r.floor_number===floor)
 const allocatedStudents=studentNames.length
 const overflow=Math.max(0,studentTotal-capacity)
 const requiredBenches=Math.ceil(studentTotal/benchSeats)
 const assignedByRoom=useMemo(()=>activeRooms.map((room,i)=>({room,count:studentNames.length?Math.floor(studentNames.length/Math.max(1,activeRooms.length))+(i<studentNames.length%Math.max(1,activeRooms.length)?1:0):0})),[activeRooms,studentNames])
 const linkedBenches=(mirrored:boolean)=>mirrored?templateBenches.map(b=>({...b,column:4-b.column,x:200-b.x})):templateBenches
 const linkedAnchors=(mirrored:boolean)=>{const base={power:'east',lighting:'ceiling',ventilation:'north',aisle_buffer_m:aisle};return mirrored?{...base,power:'west'}:base}
 const load=async()=>{
  const {data,error}=await supabase.from('school_exam_rooms').select('id,room_name,capacity,bench_layout,wing_side,floor_number,side_order,template_id,is_master_template,template_version,mirrored,grid_x,grid_y,room_width_ft,room_length_ft,utility_anchors,room_type').eq('school_id',schoolId).order('floor_number').order('side_order')
  if(error){notify('Floor planner could not load: '+error.message);return}
  const rows=(data||[]).map((r:any)=>({...r,bench_layout:Array.isArray(r.bench_layout)?r.bench_layout:[],template_id:r.template_id||null,is_master_template:!!r.is_master_template,template_version:Number(r.template_version)||1,mirrored:!!r.mirrored,grid_x:Number(r.grid_x)||0,grid_y:Number(r.grid_y)||0,room_width_ft:Number(r.room_width_ft)||20,room_length_ft:Number(r.room_length_ft)||25,utility_anchors:r.utility_anchors||{power:'east',lighting:'ceiling',ventilation:'north'}})) as Room[]
  setRooms(rows);const savedMaster=rows.find(r=>r.is_master_template)||null;setMaster(savedMaster);if(savedMaster){setWidth(savedMaster.room_width_ft);setLength(savedMaster.room_length_ft);setMaxCapacity(savedMaster.capacity);setBenchSeats(Number(savedMaster.bench_layout?.[0]?.capacity)||2)}
 }
 useEffect(()=>{void load()},[schoolId])
 const saveMaster=async()=>{
  setBusy(true)
  const payload={room_name:'MASTER CLASSROOM',room_type:'classroom',capacity:maxCapacity,is_active:true,layout_x:0,layout_y:0,layout_width:width,layout_height:length,bench_layout:templateBenches,wing_side:'North Side',floor_number:floor,side_order:0,is_master_template:true,template_version:(master?.template_version||0)+1,mirrored:false,grid_x:0,grid_y:0,room_width_ft:width,room_length_ft:length,utility_anchors:linkedAnchors(false),sightline_enabled:true,updated_at:new Date().toISOString()}
  try{
   if(master){
    const {error}=await supabase.from('school_exam_rooms').update(payload).eq('school_id',schoolId).eq('id',master.id)
    if(error)throw error
    const {data:linked,error:linkedError}=await supabase.from('school_exam_rooms').select('id,mirrored').eq('school_id',schoolId).eq('template_id',master.id)
    if(linkedError)throw linkedError
    for(const copy of linked||[]){
     const {error:copyError}=await supabase.from('school_exam_rooms').update({capacity:maxCapacity,bench_layout:linkedBenches(!!copy.mirrored),layout_width:width,layout_height:length,room_width_ft:width,room_length_ft:length,template_version:(master.template_version||0)+1,utility_anchors:linkedAnchors(!!copy.mirrored),sightline_enabled:true,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('id',copy.id)
     if(copyError)throw copyError
    }
   }else{
    const {error}=await supabase.from('school_exam_rooms').insert({school_id:schoolId,...payload})
    if(error)throw error
   }
   notify('Master classroom saved. Linked copies inherit its bench layout, room size and utility anchors.')
   await load()
  }catch(e){notify('Master template save failed: '+(e instanceof Error?e.message:'Unknown error'))}
  finally{setBusy(false)}
 }
 const cloneRoom=async()=>{
  if(!master){notify('Save the Master Classroom before cloning.');return}
  setBusy(true)
  try{
   const next=rooms.filter(r=>!r.is_master_template&&r.floor_number===floor).length+1
   const mirrored=mirrorNext
   const gridX=next-1
   const gridY=Math.floor((next-1)/5)+(mirrored?1:0)
   const payload={school_id:schoolId,room_name:'Room '+(100+next),room_type:selectedZone,capacity:master.capacity,is_active:true,layout_x:gridX*8,layout_y:gridY*8,layout_width:master.room_width_ft,layout_height:master.room_length_ft,bench_layout:linkedBenches(mirrored),wing_side:'North Side',floor_number:floor,side_order:next,template_id:master.id,is_master_template:false,template_version:master.template_version,mirrored,grid_x:gridX,grid_y:gridY,room_width_ft:master.room_width_ft,room_length_ft:master.room_length_ft,utility_anchors:linkedAnchors(mirrored),sightline_enabled:true,updated_at:new Date().toISOString()}
   const {error}=await supabase.from('school_exam_rooms').insert(payload)
   if(error)throw error
   notify('Linked classroom cloned on the 8m structural grid'+(mirrored?' · mirrored':'')+'.')
   await load()
  }catch(e){notify('Clone failed: '+(e instanceof Error?e.message:'Unknown error'))}
  finally{setBusy(false)}
 }
 const generateStudents=()=>{
  const names=Array.from({length:studentTotal},(_,i)=>seats[i%seats.length]+' '+(Math.floor(i/seats.length)+1).toString().padStart(2,'0'))
  setStudentNames(names);setShowChecks(true)
 }
 const updateZone=async(room:Room,zone:string)=>{
  const {error}=await supabase.from('school_exam_rooms').update({room_type:zone}).eq('school_id',schoolId).eq('id',room.id)
  if(error)notify('Zone update failed: '+error.message);else{setSelectedZone(zone);await load()}
 }
 const roomStudentNames=(room:Room)=>{const index=activeRooms.findIndex(item=>item.id===room.id);if(index<0||!studentNames.length)return [];const perRoom=Math.floor(studentNames.length/Math.max(1,activeRooms.length));const extra=studentNames.length%Math.max(1,activeRooms.length);const start=index*perRoom+Math.min(index,extra);const count=perRoom+(index<extra?1:0);return studentNames.slice(start,start+count)}
 const crowdEstimate=Math.ceil(studentTotal/Math.max(1,Math.floor(corridorWidth*18)))
 const evacuationEstimate=Math.ceil(studentTotal/Math.max(1,Math.floor(corridorWidth*22)))+2
 const quietConflicts=activeRooms.reduce((total,room)=>{const isQuiet=room.room_type==='library'||room.room_type==='exam_hall';const isNoisy=room.room_type==='music'||room.room_type==='cafeteria';if(noiseZone==='noisy'?!isNoisy:!isQuiet)return total;return total+activeRooms.filter(other=>other.id!==room.id&&Math.abs(Number(other.grid_x)-Number(room.grid_x))+Math.abs(Number(other.grid_y)-Number(room.grid_y))<=1&&(noiseZone==='noisy'?(other.room_type==='library'||other.room_type==='exam_hall'):(other.room_type==='music'||other.room_type==='cafeteria'))).length},0)
 return <section className="floor-planner">
  <div className="floor-planner-head"><div><span className="section-eyebrow">MASTER TEMPLATE · LINKED FLOOR ARRAY</span><h3>School Floor Planner</h3><p>Build one standard room, clone linked instances, and review student capacity and planning indicators.</p></div><div className="floor-tabs"><button className={floor===0?'active':''} onClick={()=>setFloor(0)}>Ground Floor</button><button className={floor===1?'active':''} onClick={()=>setFloor(1)}>First Floor</button></div></div>
  <div className="floor-planner-grid">
   <aside className="floor-tool-panel">
    <div className="floor-panel-title"><Layers3 size={16}/> Master Classroom</div>
    <label>Room width (ft)<input type="number" min="12" max="60" value={width} onChange={e=>setWidth(Math.max(12,Number(e.target.value)||12))}/></label>
    <label>Room length (ft)<input type="number" min="12" max="80" value={length} onChange={e=>setLength(Math.max(12,Number(e.target.value)||12))}/></label>
    <label>Bench type<select value={benchSeats} onChange={e=>setBenchSeats(Number(e.target.value))}><option value={2}>2-Seater</option><option value={3}>3-Seater</option></select></label>
    <label>Maximum students<input type="number" min="10" max="150" value={maxCapacity} onChange={e=>setMaxCapacity(Math.max(10,Number(e.target.value)||10))}/></label>
    <label>Row walking buffer (m)<input type="number" min="1.2" max="3" step=".1" value={aisle} onChange={e=>setAisle(Number(e.target.value))}/></label>
    <div className="master-anchor-list"><span><Zap size={13}/> Power · East wall</span><span><Lightbulb size={13}/> Lighting · Ceiling</span><span><Wind size={13}/> Ventilation · North wall</span><span>Row aisle · {aisle.toFixed(1)}m buffer</span><span><Eye size={13}/> Board sightline cone</span></div>
    <button className="floor-primary" disabled={busy} onClick={()=>void saveMaster()}><Save size={14}/>{busy?'Saving…':master?'Update Master & Linked Rooms':'Save Master Template'}</button>
    <p className="floor-help">{master?'Template v'+master.template_version+' · '+rooms.filter(r=>r.template_id===master.id).length+' linked copies':'One saved master becomes the source for every linked copy.'}</p>
    <div className="floor-panel-title"><Grid3X3 size={16}/> Quick-add elements</div>
    <div className="floor-element-grid">{[['corridor','Corridor'],['stair','Stairs'],['staff_room','Staff room'],['washroom','Washroom']].map(([v,l])=><button key={v} className={selectedZone===v?'active':''} onClick={()=>setSelectedZone(v)}>{l}</button>)}</div>
    <label>Next room zone<select value={selectedZone} onChange={e=>setSelectedZone(e.target.value)}><option value="classroom">Classroom</option><option value="library">Library / quiet</option><option value="exam_hall">Exam hall</option><option value="music">Music room</option><option value="cafeteria">Cafeteria</option></select></label>
   </aside>
   <main className="floor-canvas-panel">
    <div className="floor-panel-heading"><div><b>Snap-to-grid floor canvas</b><small>8m × 8m structural bays · grid positions persist to Supabase</small></div><div className="floor-canvas-actions"><label><input type="checkbox" checked={mirrorNext} onChange={e=>setMirrorNext(e.target.checked)}/> Mirror next clone</label><button disabled={busy||!master} onClick={()=>void cloneRoom()}><Copy size={14}/> Copy / Clone</button></div></div>
    <div className="floor-grid-canvas">
     <div className="floor-grid-corridor">HALLWAY / CORRIDOR · {aisle.toFixed(1)}m planning buffer</div>
     {activeRooms.map((room,i)=><button key={room.id} className={'floor-room-block '+(room.mirrored?'mirrored':'')} style={{left:(5+(room.grid_x%5)*18)+'%',top:(20+(room.grid_y%3)*22)+'%'}} onClick={()=>void updateZone(room,room.room_type==='classroom'?'library':'classroom')} title={room.room_name+' · '+room.capacity+' seats · click to toggle classroom/library zone'}><span className="floor-room-door"><DoorOpen size={12}/></span><span className="floor-utility-anchors"><i title="Power outlet">P</i><i title="Lighting zone">L</i><i title="Ventilation">V</i></span><b>{room.room_name}</b><small>{room.capacity} seats</small><span className="floor-mini-board">BOARD</span><span className="floor-sightline"/><span className="floor-mini-benches">{room.bench_layout.slice(0,9).map(b=><i key={b.benchNumber} title={'Bench '+b.benchNumber+': '+roomStudentNames(room).slice((b.benchNumber-1)*b.capacity,b.benchNumber*b.capacity).join(', ')}/>)}</span><span className="floor-room-mirror">{room.mirrored?'MIRRORED':''}</span></button>)}
     {!activeRooms.length&&<div className="floor-canvas-empty">Save a master classroom, then select Copy / Clone to place linked rooms here.</div>}
     <div className="floor-canvas-scale">Structural grid · 8m bays</div>
    </div>
    <div className="floor-clone-row"><span><b>{activeRooms.length}</b> placed rooms</span><span>{activeRooms.filter(r=>r.template_id===master?.id).length} linked instances</span><span>{activeRooms.filter(r=>r.mirrored).length} mirrored</span><button onClick={()=>void load()}><RefreshCw size={13}/> Refresh</button></div>
   </main>
   <aside className="floor-student-panel">
    <div className="floor-panel-title"><Users size={16}/> Student Generator</div>
    <label>Total students <b>{studentTotal}</b><input type="range" min="0" max="1200" step="10" value={studentTotal} onChange={e=>setStudentTotal(Number(e.target.value))}/></label>
    <div className="floor-student-meta"><span>Grades 1–10 · preview data</span><span>{studentNames.length?allocatedStudents+' generated':'Not generated yet'}</span></div>
    <button className="floor-primary" disabled={!activeRooms.length} onClick={generateStudents}>Generate Students</button>
    <div className="floor-live-stats"><div><span>Total classrooms</span><b>{activeRooms.length}</b></div><div><span>Required benches</span><b>{requiredBenches}</b></div><div><span>Room capacity</span><b>{capacity}</b></div></div>
    {overflow>0&&<div className="floor-warning">Overflow: {overflow} students · Add {Math.ceil(overflow/maxCapacity)} more rooms.</div>}
    {studentNames.length>0&&<div className="floor-distribution"><b>Generated distribution</b>{assignedByRoom.map(({room,count})=><div key={room.id}><span>{room.room_name}</span><b>{count} students</b><small>{Math.ceil(count/benchSeats)} benches</small></div>)}</div>}
    <button className="floor-secondary" onClick={()=>{setStudentNames([]);setShowChecks(false)}}>Clear generated students</button>
   </aside>
  </div>
  <div className="floor-simulation-panel">
   <div className="floor-panel-title"><Activity size={16}/> Planning simulations <small>Indicative estimates only</small></div>
   <div className="floor-simulation-grid">
    <div><b>Bell-schedule flow</b><p>{studentTotal} students · all rooms assumed to empty together</p><strong>{crowdEstimate} min</strong><small>Estimated corridor discharge time using selected width</small></div>
    <div><b>Emergency egress</b><p>Nearest exit assumed at corridor end</p><strong>{evacuationEstimate} min</strong><small>Screening estimate only; not a code-compliant evacuation model</small></div>
    <div><b>Acoustic adjacency</b><p>{noiseZone==='noisy'?'Noisy zones near quiet rooms':'Quiet rooms near noisy zones'}</p><strong>{quietConflicts} potential conflicts</strong><small>Based on room-zone tags, not measured sound transmission</small></div>
   </div>
   <div className="floor-simulation-controls"><label>Corridor clear width (m)<input type="number" min="1.2" max="8" step=".1" value={corridorWidth} onChange={e=>setCorridorWidth(Number(e.target.value))}/></label><label>Acoustic review<select value={noiseZone} onChange={e=>setNoiseZone(e.target.value)}><option value="quiet">Quiet rooms protected</option><option value="noisy">Review noisy-zone proximity</option></select></label><button onClick={()=>setShowChecks(true)}><Activity size={14}/> Run checks</button></div>
   {showChecks&&<div className="floor-check-note">Checks refreshed from current room count and student total. For real egress sign-off, verify corridor widths, travel distances, exits, stair capacity and local fire requirements with a qualified professional.</div>}
  </div>
 </section>
}
