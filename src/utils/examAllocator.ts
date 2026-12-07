import type {Bench,ExamSchedule,Room,SeatAllocation} from '../types/campus'
export function generateExamSeating(rooms:Room[],benchesByRoom:Record<string,Bench[]>,schedules:ExamSchedule[],date:string,session:'Morning'|'Afternoon'){
 const active=schedules.filter(s=>s.date===date&&s.session===session).sort((a,b)=>a.subjectCode.localeCompare(b.subjectCode))
 const queues=active.map(s=>({subject:s.subjectCode,standard:s.standard,items:[...s.students].sort((a,b)=>a.rollNumber.localeCompare(b.rollNumber))}))
 const map:Record<string,SeatAllocation>={}
 const subjects=queues.length
 const take=(index:number,seatId:string)=>{const q=queues[index];const student=q?.items.shift();if(student)map[seatId]={seatId,studentRollNo:student.rollNumber,studentName:student.name,standard:student.standard,subjectCode:q.subject}}
 const ordered=[...rooms].sort((a,b)=>a.floorId.localeCompare(b.floorId)||a.name.localeCompare(b.name))
 for(const room of ordered){const benches=[...(benchesByRoom[room.id]||[])].sort((a,b)=>a.row-b.row||a.col-b.col);for(const bench of benches){const flip=bench.row%2===1;const a=flip?1:0,b=flip?0:1;if(room.benchType==='TWO'){take(a,bench.id+'-0');take(b,bench.id+'-1')}else{take(a,bench.id+'-0');if(subjects>=3)take(2,bench.id+'-1');take(b,bench.id+'-2')}}}
 const conflicts:string[]=[]
 const byRoom:Record<string,Bench[]>={}
 for(const room of ordered)byRoom[room.id]=benchesByRoom[room.id]||[]
 const compare=(a:string,b:string)=>{const x=map[a],y=map[b];if(x&&y&&x.subjectCode===y.subjectCode){conflicts.push(a,b)}}
 for(const benches of Object.values(byRoom)){for(const bench of benches){compare(bench.id+'-0',bench.id+'-1');compare(bench.id+'-1',bench.id+'-2');const next=benches.find(x=>x.row===bench.row+1&&x.col===bench.col);if(next)for(let i=0;i<3;i++)compare(bench.id+'-'+i,next.id+'-'+i)}}
 return {allocationsMap:map,conflictSeatIds:[...new Set(conflicts)]}
}
