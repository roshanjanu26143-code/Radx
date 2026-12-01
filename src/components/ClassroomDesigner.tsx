import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, Save, Trash2, Armchair, Grid3X3 } from 'lucide-react'
import { supabase } from '../lib/supabase'
type Bench={benchNumber:number;capacity:number}
type Room={id:string;room_name:string;room_type:string;capacity:number;is_active:boolean;layout_x:number;layout_y:number;layout_width:number;layout_height:number;bench_layout:Bench[]}
type Props={schoolId:string;notify:(message:string)=>void}
type Direction='UP'|'DOWN'|'LEFT'|'RIGHT'
const offsets:Record<Direction,[number,number]>={UP:[0,-1],DOWN:[0,1],LEFT:[-1,0],RIGHT:[1,0]}
export default function ClassroomDesigner({schoolId,notify}:Props){
 const [rooms,setRooms]=useState<Room[]>([]),[selected,setSelected]=useState(''),[name,setName]=useState(''),[benchCount,setBenchCount]=useState(10),[benchCapacity,setBenchCapacity]=useState(2),[direction,setDirection]=useState<Direction>('RIGHT'),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState('')
 const load=async()=>{setLoading(true);const {data,error}=await supabase.from('school_exam_rooms').select('id,room_name,room_type,capacity,is_active,layout_x,layout_y,layout_width,layout_height,bench_layout').eq('school_id',schoolId).order('room_name');if(error){setError(error.message);setLoading(false);return}const rows=(data||[]).map((r:any)=>({...r,layout_x:r.layout_x??0,layout_y:r.layout_y??0,layout_width:r.layout_width??1,layout_height:r.layout_height??1,bench_layout:Array.isArray(r.bench_layout)?r.bench_layout:[]})) as Room[];setRooms(rows);setSelected(current=>rows.some(r=>r.id===current)?current:rows[0]?.id||'');setLoading(false)}
 useEffect(()=>{void load()},[schoolId])
 const anchor=rooms.find(r=>r.id===selected)
 const grid=useMemo(()=>{const minX=Math.min(0,...rooms.map(r=>r.layout_x)),minY=Math.min(0,...rooms.map(r=>r.layout_y)),maxX=Math.max(3,...rooms.map(r=>r.layout_x+r.layout_width-1)),maxY=Math.max(3,...rooms.map(r=>r.layout_y+r.layout_height-1));return {minX,minY,cols:maxX-minX+1,rows:maxY-minY+1}},[rooms])
 const makeBenches=()=>Array.from({length:Math.max(1,Math.min(100,benchCount))},(_,i)=>({benchNumber:i+1,capacity:Math.max(1,Math.min(6,benchCapacity))}))
 const saveNew=async(x:number,y:number)=>{const benches=makeBenches(),roomName=name.trim()||'Room '+(rooms.length+1);setSaving(true);const {data,error}=await supabase.from('school_exam_rooms').insert({school_id:schoolId,room_name:roomName,room_type:'classroom',capacity:benches.reduce((n,b)=>n+b.capacity,0),is_active:true,layout_x:x,layout_y:y,layout_width:1,layout_height:1,bench_layout:benches}).select('id').single();setSaving(false);if(error){notify('Room not saved: '+error.message);return}setName('');await load();if(data?.id)setSelected(data.id);notify(roomName+' added to the floor plan.')}
 const addRoom=async()=>{if(!anchor){notify('Create or select an anchor room first.');return}const [dx,dy]=offsets[direction],x=anchor.layout_x+dx,y=anchor.layout_y+dy;const collision=rooms.find(r=>x>=r.layout_x&&x<r.layout_x+r.layout_width&&y>=r.layout_y&&y<r.layout_y+r.layout_height);if(collision){notify('Cell already occupied by '+collision.room_name+'. Choose another direction.');return}await saveNew(x,y)}
 const updateSelected=async()=>{if(!anchor)return;const benches=makeBenches();setSaving(true);const {error}=await supabase.from('school_exam_rooms').update({room_name:name.trim()||anchor.room_name,capacity:benches.reduce((n,b)=>n+b.capacity,0),bench_layout:benches}).eq('school_id',schoolId).eq('id',anchor.id);setSaving(false);if(error){notify('Room update failed: '+error.message);return}notify('Room and bench layout saved. Seat Allotment will use its updated capacity.');await load()}
 const remove=async()=>{if(!anchor)return;const {error}=await supabase.from('school_exam_rooms').delete().eq('school_id',schoolId).eq('id',anchor.id);if(error){notify('Room could not be deleted: '+error.message);return}setSelected('');notify('Room removed.');await load()}
 return <section className="workspace-panel classroom-designer">
  <div className="workspace-heading"><div><span className="section-eyebrow">ADMINISTRATION · SPACE PLANNING</span><h2>Classroom Designer</h2><p>Arrange rooms on a floor grid, configure benches and capacities for exam seating.</p></div><span className="count-pill">{rooms.length} rooms</span></div>
  {error&&<div className="qr-error">{error}</div>}
  <div className="classroom-designer-layout">
   <aside className="classroom-controls"><h3><Grid3X3 size={17}/> Room layout</h3>
    {anchor?<div className="classroom-selected"><b>{anchor.room_name}</b><span>Grid position ({anchor.layout_x},{anchor.layout_y}) · Capacity {anchor.capacity}</span></div>:<p className="field-hint">Create your first room to start the floor plan.</p>}
    <label>Room name<input value={name} onChange={e=>setName(e.target.value)} placeholder={anchor?.room_name||'e.g. Classroom 1'}/></label>
    <label>Number of benches<input type="number" min="1" max="100" value={benchCount} onChange={e=>setBenchCount(Number(e.target.value))}/></label>
    <label>Seats per bench<input type="number" min="1" max="6" value={benchCapacity} onChange={e=>setBenchCapacity(Number(e.target.value))}/></label>
    <div className="classroom-capacity-preview"><Armchair size={18}/><span>Room capacity</span><b>{Math.max(1,benchCount)*Math.max(1,benchCapacity)} seats</b></div>
    {!rooms.length?<button className="primary-action" type="button" disabled={saving} onClick={()=>void saveNew(0,0)}><Plus size={15}/> Create first room</button>:<>
     <b className="classroom-direction-title">Add room around selected room</b>
     <div className="classroom-direction-grid">{([{v:'UP',icon:<ArrowUp/>},{v:'LEFT',icon:<ArrowLeft/>},{v:'RIGHT',icon:<ArrowRight/>},{v:'DOWN',icon:<ArrowDown/>}] as const).map(d=><button type="button" key={d.v} onClick={()=>setDirection(d.v)} className={direction===d.v?'chosen':''} aria-label={d.v}>{d.icon}</button>)}</div>
     <button className="primary-action" type="button" disabled={saving||!anchor} onClick={()=>void addRoom()}><Plus size={15}/> Add {direction.toLowerCase()} of selected</button>
     <button className="secondary-action" type="button" disabled={saving||!anchor} onClick={()=>void updateSelected()}><Save size={15}/> Save selected room</button>
     <button className="secondary-action classroom-delete" type="button" disabled={saving||!anchor} onClick={()=>void remove()}><Trash2 size={15}/> Delete selected room</button>
    </>}
    <p className="field-hint">A room cannot overlap an occupied grid cell. Saved room capacity is available to Exam → Seat Allotment.</p>
   </aside>
   <div className="classroom-floorplan"><div className="classroom-floorplan-head"><div><b>School floor plan</b><span>Top-to-bottom · left-to-right room order</span></div><button type="button" className="secondary-action" onClick={()=>void load()}>Refresh</button></div>
    {loading?<p>Loading rooms…</p>:!rooms.length?<div className="empty-module">No rooms designed yet. Create your first room.</div>:<div className="classroom-grid" style={{gridTemplateColumns:'repeat('+grid.cols+',minmax(110px,1fr))'}}>{Array.from({length:grid.rows*grid.cols},(_,i)=>{const x=grid.minX+i%grid.cols,y=grid.minY+Math.floor(i/grid.cols),room=rooms.find(r=>x>=r.layout_x&&x<r.layout_x+r.layout_width&&y>=r.layout_y&&y<r.layout_y+r.layout_height);return <button type="button" key={x+','+y} className={'classroom-grid-cell '+(room?'occupied':'empty')+(room?.id===selected?' selected':'')} onClick={()=>{if(room){setSelected(room.id);setName(room.room_name);setBenchCount(room.bench_layout?.length||10);setBenchCapacity(room.bench_layout?.[0]?.capacity||2)}}} disabled={!room}><span>{room?.room_name||'—'}</span>{room&&<><small>{room.bench_layout?.length||0} benches</small><b>{room.capacity} seats</b></>}</button>})}</div>}
    {anchor&&<div className="classroom-bench-preview"><div><b>{anchor.room_name} · Bench arrangement</b><span>{anchor.bench_layout?.length||0} benches · {anchor.capacity} seats</span></div><div className="classroom-benches">{(anchor.bench_layout||[]).map(bench=><div className="classroom-bench" key={bench.benchNumber}><b>Bench {bench.benchNumber}</b><span>{Array.from({length:bench.capacity},(_,i)=><i key={i}>{i+1}</i>)}</span></div>)}</div></div>}
   </div>
  </div>
 </section>
}
