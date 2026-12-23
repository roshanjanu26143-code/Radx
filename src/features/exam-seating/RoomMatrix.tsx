// The room as rows and columns of benches, the same matrix that is printed for the invigilator. Front of the room at the top.
import { benchGrid, seatsAcross } from './documents'
import type { SeatingRoom } from './model'

export interface Occupant { name: string; roll: string; tone: number }
export const seatKey = (benchNumber: number, seat: number) => benchNumber + '#' + seat

export default function RoomMatrix({ room, occupants, selected, onSeat }: { room: SeatingRoom; occupants: Map<string, Occupant>; selected?: string; onSeat?: (benchNumber: number, seat: number) => void }) {
  const grid = benchGrid(room)
  return <div className="xs-room" role="group" aria-label={'Benches of ' + room.name}>
    <div className="xs-front">Front of the room</div>
    <div className="xs-grid" style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(132px, 1fr))` }}>
      {room.benches.map(b => { const at = grid.at.get(b.benchNumber)!; return <div key={b.benchNumber} className="xs-bench" style={{ gridRow: at.row + 1, gridColumn: at.col + 1 }}>
        <b>Bench {b.label}</b>
        {seatsAcross(room, b).map(s => { const key = seatKey(b.benchNumber, s.seat), who = occupants.get(key), off = !b.available || !s.available
          return <button key={s.seat} type="button" disabled={off || !onSeat} className={who ? '' : 'is-free'} aria-pressed={selected === key} title={who ? who.name + ', roll ' + who.roll : undefined} aria-label={'Bench ' + b.label + ', seat ' + s.label + ', ' + (off ? 'not in use' : who ? who.name + ', roll ' + who.roll : 'empty')} onClick={() => onSeat?.(b.benchNumber, s.seat)}>
            <em className={who ? 'xs-tone-' + who.tone % 8 : ''}/><span>{off ? 'Not in use' : who ? who.name : 'Empty'}</span>{who && <small>{who.roll}</small>}</button> })}
      </div> })}
    </div>
  </div>
}
