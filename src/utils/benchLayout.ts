import type {Bench,Room} from '../types/campus'
export function calculateRoomBenches(room:Pick<Room,'id'|'width'|'depth'|'benchType'|'aisleGap'|'rowGap'>):Bench[]{
 const benchWidth=room.benchType==='TWO'?1.2:1.65,benchDepth=0.55
 const usableW=Math.max(0,room.width-1.6),usableD=Math.max(0,room.depth-2.8)
 const cols=Math.floor(usableW/(benchWidth+room.aisleGap)),rows=Math.floor(usableD/(benchDepth+room.rowGap))
 if(cols<1||rows<1)return []
 const occupiedW=cols*benchWidth+(cols-1)*room.aisleGap,occupiedD=rows*benchDepth+(rows-1)*room.rowGap
 const startX=-occupiedW/2+benchWidth/2,startZ=-room.depth/2+2.0+0.8+benchDepth/2
 return Array.from({length:rows*cols},(_,i)=>{const row=Math.floor(i/cols),col=i%cols;return{id:room.id+'-r'+row+'-c'+col,roomId:room.id,row,col,localX:startX+col*(benchWidth+room.aisleGap),localZ:startZ+row*(benchDepth+room.rowGap),seats:(room.benchType==='TWO'?[{slotIndex:0,position:'LEFT' as const},{slotIndex:1,position:'RIGHT' as const}]:[{slotIndex:0,position:'LEFT' as const},{slotIndex:1,position:'MIDDLE' as const},{slotIndex:2,position:'RIGHT' as const}])}})
}
