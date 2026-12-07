export type Floor = { id:string; name:string; level:number }
export type BenchType = 'TWO'|'THREE'
export type Room = { id:string; name:string; floorId:string; x:number; z:number; width:number; depth:number; benchType:BenchType; standardId:string; aisleGap:number; rowGap:number }
export type SeatAllocation = { seatId:string; studentRollNo:string; studentName:string; standard:string; subjectCode:string; locked?:boolean }
export type ExamSchedule = { id:string; date:string; session:'Morning'|'Afternoon'; subjectCode:string; standard:string; students:{rollNumber:string;name:string;standard:string}[] }
export type SelectedEntity = {type:'ROOM'|'BENCH';id:string}|null
export type Bench = {id:string;roomId:string;row:number;col:number;localX:number;localZ:number;seats:{slotIndex:number;position:'LEFT'|'MIDDLE'|'RIGHT'}[]}
