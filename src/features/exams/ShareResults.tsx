import { useCallback, useEffect, useState } from 'react'
import { Share2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Exam, Paper } from './shared'

type Release = { remarks: boolean; report_card: boolean; released_at: string }
/** Parents see the submitted marks of a standard only after the school shares them here. */
export default function ShareResults({ schoolId, exam, standard, papers }: { schoolId: string; exam: Exam; standard: string; papers: Paper[] }) {
  const [now, setNow] = useState<Release | null | undefined>(undefined), [open, setOpen] = useState(false), [remarks, setRemarks] = useState(false), [card, setCard] = useState(true), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(async () => { const { data, error: e } = await supabase.from('school_exam_releases').select('remarks,report_card,released_at').eq('school_id', schoolId).eq('exam_id', exam.id).eq('standard_name', standard).maybeSingle(); if (e) { setError(e.message); return } setNow(data as Release | null); setRemarks(!!data?.remarks); setCard(data?.report_card ?? true) }, [schoolId, exam.id, standard])
  useEffect(() => { setNow(undefined); setOpen(false); setError(''); void load() }, [load])
  const left = papers.filter(p => !p.is_published).length
  const share = async (on: boolean) => { setBusy(true); const { error: e } = await supabase.rpc('share_exam_results', { p_school_id: schoolId, p_exam_id: exam.id, p_standard: standard, p_on: on, p_remarks: remarks, p_report_card: card }); setBusy(false); setError(e?.message || ''); if (!e) { setOpen(false); await load() } }
  if (now === undefined && !error) return null
  return <div className="pg-note">{error && <p role="alert">{error}</p>}
    {!open ? <div className="pg-actions"><span>{now ? `Parents of ${standard} see these results since ${new Date(now.released_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.` : `Parents of ${standard} do not see these results yet.`}</span><button type="button" className="secondary-action" disabled={left === papers.length} onClick={() => setOpen(true)}><Share2 size={14}/> {now ? 'Change' : 'Share with parents'}</button></div>
      : <><p>{now ? 'What parents see of ' : 'Share with the parents of '}<b>{standard}</b>, {exam.exam_name}. Each parent sees only the marks of their own child.{left > 0 && ` ${left} ${left === 1 ? 'paper is' : 'papers are'} not submitted yet. They stay hidden until then, and no grade or report card is shown before every mark is there.`}</p>
        <label style={{ display: "inline-flex", gap: 8, marginRight: 18 }}><input type="checkbox" checked={card} onChange={e => setCard(e.target.checked)}/> Report card as PDF</label> <label style={{ display: "inline-flex", gap: 8, marginRight: 18 }}><input type="checkbox" checked={remarks} onChange={e => setRemarks(e.target.checked)}/> Remarks of the teachers</label>
        <div className="pg-actions"><button type="button" className="primary-action" disabled={busy} onClick={() => void share(true)}>{now ? 'Save' : 'Share now'}</button>{now && <button type="button" className="pg-view is-danger" disabled={busy} onClick={() => void share(false)}>Take the results back</button>}<button type="button" className="secondary-action" onClick={() => setOpen(false)}>Cancel</button></div></>}</div>
}
