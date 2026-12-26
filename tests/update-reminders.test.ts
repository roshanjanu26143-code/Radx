// When a phone asks for an update, and when it keeps quiet.  npm run test:updates
import { later, never, notice, overdue, rest, type Offer } from '../src/transport2/shared/reminders'

let bad = 0
const ok = (v: boolean, what: string) => { console.log(v ? 'ok' : 'FAIL', what); if (!v) bad++ }
const H = 3600_000, now = Date.parse('2027-01-10T04:00:00Z'), at = (h: number) => new Date(now + h * H).toISOString()
const offer = (o: Partial<Offer> = {}): Offer => ({ version: '2.1.0', title: '', summary: '', notes: [], type: 'recommended', required_by: null, replace: false, size: 1, ...o })
const quietFor = (o: Offer) => { const m = later(o, now); let h = 0; while (notice(o, m, now + h * H) === 'none') h++; return h }

ok(notice(null, null, now) === 'none', 'nothing without a newer version'); ok(notice(offer(), null, now) === 'ask', 'a newer version is told once it is offered')
ok(quietFor(offer({ type: 'optional' })) === 72 && quietFor(offer()) === 24, 'later: 3 days for optional, 1 day for recommended')
const critical = offer({ type: 'critical', required_by: at(48) })
ok(quietFor(critical) === 4, 'later: 4 hours for a critical update'); ok(quietFor(offer({ type: 'critical', required_by: at(2) })) === 2, 'but never past its deadline')
ok(notice(offer(), never(offer()), now + 9999 * H) === 'none', 'a dismissed notice does not come back')
ok(notice(offer({ version: '2.2.0' }), never(offer()), now) === 'ask', 'unless there is another version'); ok(notice(critical, never(offer()), now) === 'ask', 'or the same version becomes critical')
ok(notice(offer({ type: 'critical', required_by: at(24) }), later(critical, now), now + H) === 'ask', 'or its deadline changes')
ok(!overdue(critical, now) && notice(critical, null, now + 49 * H) === 'must', 'after the deadline only the update is left'); ok(overdue(offer({ type: 'critical', required_by: at(0) }), now), 'a critical update without a date is due at once')
ok(notice(critical, later(critical, now + 47 * H), now + 48 * H) === 'must', 'a reminder set before the deadline ends with it')
ok(notice(critical, rest(critical, now + 50 * H), now + 50.5 * H) === 'none' && notice(critical, rest(critical, now + 50 * H), now + 51 * H) === 'must', 'after a failed try the app stays usable for an hour')
ok(notice(offer({ replace: true }), null, now) === 'none', 'a version that was taken back is changed without a question')
console.log(bad ? `${bad} problems` : 'REMINDERS RIGHT'); process.exit(bad ? 1 : 0)
