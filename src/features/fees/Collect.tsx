import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, Search, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts } from '../common/DetailView'
import { className, day, isoDate } from '../exams/shared'
import { contactsOf, parentName, parentsOf, phoneDigits, primaryPhone, type Parent, type Person } from '../peoples/types'
import SignaturePad from './SignaturePad'
import { admissionNo, cents, METHODS, money, standardOf, type Due, type FeeData, type Receipt } from './shared'

/** Step 1: the parent's mobile number finds the family and all its children. */
export function FindFamily({ data, dues, onPick }: { data: FeeData; dues: Due[]; onPick: (student: string) => void }) {
  const [text, setText] = useState(''), parents = useMemo(() => parentsOf(data.students), [data.students])
  const pending = useMemo(() => { const m = new Map<string, number>(); for (const d of dues) m.set(d.student.id, (m.get(d.student.id) || 0) + cents(d.due)); return m }, [dues])
  const digits = phoneDigits(text), q = text.trim().toLowerCase(), byPhone = /^[\d+\s-]+$/.test(q) && digits.length >= 4
  const found = !q || (q.length < 3 && !byPhone) ? [] : parents.filter(f => byPhone && [f.father_phone, f.mother_phone, f.guardian_phone].some(p => phoneDigits(p).includes(digits)) || f.children.some(c => admissionNo(c).toLowerCase().includes(q) || c.id.toLowerCase().includes(q)) || (!byPhone && [f.father_name, f.mother_name, f.guardian_name, ...f.children.map(c => c.name)].some(v => v.toLowerCase().includes(q))))
  return <><label className="fee-search"><Search size={18}/><input autoFocus type="search" inputMode="search" aria-label="Parent mobile number" value={text} onChange={e => setText(e.target.value)} placeholder="Parent or guardian mobile number"/></label>
    <p className="fee-hint">{!q ? 'A student name or admission number also works.' : !found.length ? (q.length < 3 && !byPhone ? 'Type at least 4 digits.' : 'No family matches. Check the number in Parent Book.') : found.length === 1 ? '1 family' : found.length + ' families' + (found.length > 20 ? ', the first 20 are shown' : '')}</p>
    <div className="fee-families">{found.slice(0, 20).map(f => <article key={f.key}><header><Users size={16}/><div><b>{parentName(f)}</b><small>{contactsOf(f).map(([r, , p]) => p && r + ' ' + p).filter(Boolean).join(' · ') || 'No mobile number'}</small></div></header>
      {f.children.map(c => { const due = (pending.get(c.id) || 0) / 100; return <button key={c.id} type="button" onClick={() => onPick(c.id)}><span><b>{c.name}</b><small>{admissionNo(c)} · {className(standardOf(c), c.details.section || '') || 'No standard'}</small></span>{due > 0 ? <Badge tone="amber">{money(due)} pending</Badge> : <Badge tone="green">Nothing pending</Badge>}<ChevronRight size={16}/></button> })}</article>)}</div></>
}

type Entered = { on: boolean; pay: string; discount: string }
const blank = () => ({ key: crypto.randomUUID(), method: 'Cash', reference: '', date: isoDate(new Date()), notes: '', reason: '', recommender: '' })
let lastCashier = ''

/** Step 2: everything about the student is filled in; the cashier enters what is paid, an optional discount, and signs. */
export function CollectForm({ schoolId, academicYear, data, dues, student, onStudent, onBack, onSaved }: { schoolId: string; academicYear: string; data: FeeData; dues: Due[]; student: Person; onStudent: (id: string) => void; onBack: () => void; onSaved: (r: Receipt) => void }) {
  const family = useMemo(() => parentsOf(data.students).find(f => f.children.some(c => c.id === student.id)) as Parent, [data.students, student.id])
  const mine = dues.filter(d => d.student.id === student.id), years = [...new Set(mine.map(d => d.fee.academic_year))].sort().reverse()
  const [year, setYear] = useState(() => mine.find(d => d.due > 0 && d.fee.academic_year === academicYear)?.fee.academic_year || [...years].reverse().find(y => mine.some(d => d.due > 0 && d.fee.academic_year === y)) || years[0] || academicYear)
  const [entered, setEntered] = useState<Record<string, Entered>>({}), [form, setForm] = useState(blank), [discounting, setDiscounting] = useState(false), [cashier, setCashier] = useState(lastCashier), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const signature = useRef<string | null>(null), staffSignature = useRef<string | null>(null)
  const contact = contactsOf(family).find(([r]) => r.startsWith(family.primary_contact)) || contactsOf(family)[0]
  const rows = mine.filter(d => d.fee.academic_year === year).sort((a, b) => (a.fee.due_date || '9').localeCompare(b.fee.due_date || '9')), open = rows.filter(d => d.due > 0)
  const lines = open.map(d => { const e = entered[d.fee.id] || { on: true, pay: '', discount: '' }, off = discounting && e.on ? cents(e.discount) : 0, payable = cents(d.due) - off, pay = !e.on ? 0 : e.pay === '' ? Math.max(0, payable) : cents(e.pay); return { ...d, e, off, payable, pay, wrong: e.on && (off < 0 || payable < 0 || pay < 0 || pay > payable || !Number.isFinite(pay) || !Number.isFinite(off)) } })
  const active = lines.filter(l => l.e.on), sum = (f: (l: typeof lines[0]) => number) => active.reduce((n, l) => n + f(l), 0) / 100, original = sum(l => cents(l.due)), off = sum(l => l.off), pay = sum(l => l.pay)
  const change = (id: string, v: Partial<Entered>) => setEntered(m => ({ ...m, [id]: { ...(m[id] || { on: true, pay: '', discount: '' }), ...v } }))
  const late = (d: Due) => d.fee.due_date && d.fee.due_date < isoDate(new Date())

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    const say = (m: string) => { setError(m); return }
    if (!active.length || pay + off <= 0) return say('Enter the amount that is paid.')
    if (lines.some(l => l.wrong)) return say('An amount is more than what is pending.')
    if (discounting && off <= 0) return say('Enter the discount amount, or switch the discount off.')
    if (discounting && form.reason.trim().length < 5) return say('Give the reason for the discount.')
    if (discounting && !form.recommender) return say('Choose the staff member who recommended the discount.')
    if (discounting && !staffSignature.current) return say('The recommending staff member has to sign.')
    if (cashier.trim().length < 2) return say('Enter the cashier\'s name.')
    if (!signature.current) return say('The cashier has to sign.')
    if (form.method !== 'Cash' && !form.reference.trim()) return say('Enter the reference number of the ' + form.method + ' payment.')
    setBusy(true)
    const { data: saved, error: failed } = await supabase.rpc('collect_school_fee', { p_school_id: schoolId, p: {
      request_key: form.key, student_person_id: student.id, payment_method: form.method, transaction_reference: form.reference, paid_on: form.date, notes: form.notes, cashier_name: cashier.trim(), cashier_signature: signature.current,
      lines: active.filter(l => l.pay + l.off > 0).map(l => ({ fee_structure_id: l.fee.id, amount: l.pay / 100, discount: l.off / 100 })),
      parent: contact ? { name: contact[1], phone: contact[2], relationship: contact[0] } : { name: '', phone: primaryPhone(family), relationship: '' },
      ...(discounting ? { discount: { reason: form.reason.trim(), recommended_by: form.recommender, signature: staffSignature.current } } : {}),
    } })
    setBusy(false)
    if (failed) { setError(failed.message.includes('fetch') ? 'No connection. Press Save again; the payment is never recorded twice.' : failed.message); return }
    lastCashier = cashier.trim(); onSaved(saved as Receipt)
  }

  return <DetailView title={student.name} subtitle={admissionNo(student) + ' · ' + (className(standardOf(student), student.details.section || '') || 'No standard')} back="Find another family" onBack={onBack}>
    {family.children.length > 1 && <div className="pg-chips fee-siblings" role="group" aria-label="Children of this family">{family.children.map(c => <button key={c.id} type="button" aria-pressed={c.id === student.id} onClick={() => onStudent(c.id)}>{c.name}, {className(standardOf(c), c.details.section || '')}</button>)}</div>}
    <Facts items={[['Parent or guardian', contact ? (contact[1] || 'Name not entered') + ' (' + contact[0] + ')' : 'Not entered'], ['Contact number', contact?.[2]], ['Admission number', admissionNo(student)], ['Standard and section', className(standardOf(student), student.details.section || '')], ['Academic year', years.length > 1 ? <select key="y" className="pg-input" aria-label="Academic year" value={year} onChange={e => { setYear(e.target.value); setEntered({}) }}>{years.map(y => <option key={y}>{y}</option>)}</select> : year], ['Pending this year', money(rows.reduce((n, d) => n + cents(d.due), 0) / 100)]]}/>
    {!rows.length ? <div className="pg-empty"><b>No fees for {standardOf(student) || 'this student'}</b>Add them in Fee structure first.</div> : <form noValidate onSubmit={submit}>
      <div className="pg-table fee-lines"><table><thead><tr><th>Fee</th><th className="num">Amount</th><th className="num">Paid before</th><th className="num">Pending</th>{discounting && <><th className="num">Discount</th><th className="num">Payable</th></>}<th className="num">Pay now</th></tr></thead>
        <tbody>{rows.map(d => { const l = lines.find(x => x.fee.id === d.fee.id); return <tr key={d.fee.id}><td>{l ? <label className="pg-check"><input type="checkbox" checked={l.e.on} onChange={e => change(d.fee.id, { on: e.target.checked })}/><b>{d.fee.fee_name}</b></label> : <b>{d.fee.fee_name}</b>}<small>{d.fee.due_date ? (late(d) && d.due > 0 ? 'Overdue since ' : 'Due ') + day(d.fee.due_date) : ''}</small></td>
          <td className="num">{money(d.fee.amount)}</td><td className="num">{money(d.paid)}{d.discount > 0 && <small>{money(d.discount)} discount</small>}</td><td className="num">{l ? <b>{money(d.due)}</b> : <Badge tone="green">Paid</Badge>}</td>
          {discounting && <><td className="num">{l && <input className="pg-input" type="number" min="0" max={d.due} step="0.01" inputMode="decimal" aria-label={'Discount for ' + d.fee.fee_name} disabled={!l.e.on} value={l.e.discount} onChange={e => change(d.fee.id, { discount: e.target.value })} placeholder="0"/>}</td><td className="num">{l && money(l.payable / 100)}</td></>}
          <td className="num">{l && <input className="pg-input" type="number" min="0" max={l.payable / 100} step="0.01" inputMode="decimal" aria-label={'Pay now for ' + d.fee.fee_name} aria-invalid={l.wrong} disabled={!l.e.on} value={l.e.on ? l.e.pay === '' ? String(l.pay / 100) : l.e.pay : ''} onChange={e => change(d.fee.id, { pay: e.target.value || '0' })} onFocus={e => e.target.select()}/>}</td></tr> })}</tbody></table></div>
      {open.length > 0 && <>
        <label className="pg-check fee-switch"><input type="checkbox" checked={discounting} onChange={e => { setDiscounting(e.target.checked); if (!e.target.checked) staffSignature.current = null }}/> Give a discount</label>
        {discounting && <fieldset className="fee-box"><legend>Discount approval</legend><div className="pg-form"><label>Reason<input value={form.reason} maxLength={300} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="Sibling concession"/></label>
          <label>Recommended by<select value={form.recommender} onChange={e => { setForm({ ...form, recommender: e.target.value }); staffSignature.current = null }}><option value="">Choose a staff member</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}, {s.type} ({s.id})</option>)}</select></label></div>
          <SignaturePad key={form.recommender} label={'Signature of ' + (data.staff.find(s => s.id === form.recommender)?.name || 'the recommending staff member')} onChange={v => { staffSignature.current = v }}/></fieldset>}
        <div className="pg-form"><label>Payment mode<select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
          {form.method !== 'Cash' && <label>{form.method === 'Cheque' ? 'Cheque number' : 'Reference number'}<input value={form.reference} maxLength={80} onChange={e => setForm({ ...form, reference: e.target.value })}/></label>}
          <label>Collection date<input type="date" value={form.date} max={isoDate(new Date())} onChange={e => setForm({ ...form, date: e.target.value })} required/></label>
          <label>Notes<input value={form.notes} maxLength={300} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Optional"/></label>
          <label>Cashier name<input value={cashier} maxLength={120} autoComplete="name" onChange={e => setCashier(e.target.value)}/></label></div>
        <SignaturePad label="Cashier signature" onChange={v => { signature.current = v }}/>
        <dl className="fee-total"><div><dt>Pending</dt><dd>{money(original)}</dd></div>{discounting && <><div><dt>Discount</dt><dd>{off ? '− ' : ''}{money(off)}</dd></div><div><dt>Final payable</dt><dd>{money(original - off)}</dd></div></>}<div><dt>Balance after this</dt><dd>{money(original - off - pay)}</dd></div><div className="is-main"><dt>Paying now</dt><dd>{money(pay)}</dd></div></dl>
        {error && <p className="pg-note is-error" role="alert">{error}</p>}
        <div className="pg-actions"><button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Collect ' + money(pay)}</button></div></>}
    </form>}
  </DetailView>
}
