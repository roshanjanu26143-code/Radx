import { useEffect, useMemo, useState } from 'react'
import { useSchoolIdentity } from '../../documents/school'
import { loadSignatures } from '../documents'
import type { Entry, Signature, Structure } from '../shared'
import { receiptContent, sampleContent } from './content'
import { PaperPicker, ReceiptPreview, useReceiptLayout } from './parts'
import { DEFAULTS, FIELDS, loadReceiptSettings, saveReceiptSettings, type FieldId, type ReceiptSettings } from './settings'

/** The administrator's page: what the school's receipts show and which paper they start with. */
export default function ReceiptFormat({ schoolId, academicYear, entry, fee, notify }: { schoolId: string; academicYear: string; entry?: Entry; fee?: Structure; notify: (m: string) => void }) {
  const school = useSchoolIdentity(schoolId), [saved, setSaved] = useState<ReceiptSettings | null>(null), [draft, setDraft] = useState<ReceiptSettings | null>(null), [signatures, setSignatures] = useState<Signature[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { let live = true; void loadReceiptSettings(schoolId).then(s => { if (live) { setSaved(s); setDraft(s) } }); return () => { live = false } }, [schoolId])
  useEffect(() => { let live = true; if (entry?.receipt) loadSignatures(schoolId, entry.id).then(s => { if (live) setSignatures(s) }, () => undefined); return () => { live = false } }, [schoolId, entry])
  const content = useMemo(() => school && draft ? entry ? receiptContent(entry, signatures, fee, school, draft) : sampleContent(school, academicYear, draft) : null, [school, draft, entry, signatures, fee, academicYear])
  const { layout, error: failed } = useReceiptLayout(content, draft, draft?.paper || null)
  if (!draft) return <div className="pg-empty">Loading the receipt format…</div>
  const change = (v: Partial<ReceiptSettings>) => { setDraft({ ...draft, ...v }); setError('') }, same = JSON.stringify(saved) === JSON.stringify(draft)
  const save = async () => { setBusy(true); try { await saveReceiptSettings(schoolId, draft); setSaved(draft); notify('Receipt format saved.') } catch (e) { setError('The format was not saved: ' + (e as Error).message) } setBusy(false) }
  return <div className="rc">
    <ReceiptPreview layout={layout} error={failed} number={content?.number || ''}/>
    <div className="rc-side">
      <PaperPicker label="Paper size to start with" paper={draft.paper} onChange={paper => change({ paper })}/>
      <fieldset className="rc-fields"><legend>Show on the receipt</legend>{(Object.keys(FIELDS) as FieldId[]).map(f => <label key={f} className="pg-check"><input type="checkbox" checked={draft.show[f]} onChange={e => change({ show: { ...draft.show, [f]: e.target.checked } })}/>{FIELDS[f]}</label>)}</fieldset>
      <p className="pg-hint">The receipt number, date, student, fee names, discount and amount paid are always shown. The logo comes from Settings, School Information.</p>
      <div className="pg-form"><label className="is-wide">School name on receipts<input value={draft.schoolName} maxLength={120} placeholder={school?.name} onChange={e => change({ schoolName: e.target.value })}/></label>
        <label className="is-wide">Address on receipts<textarea rows={2} value={draft.address} maxLength={240} placeholder={school?.address} onChange={e => change({ address: e.target.value })}/></label>
        <label className="is-wide">Text at the bottom<textarea rows={2} value={draft.footer} maxLength={240} placeholder="Optional" onChange={e => change({ footer: e.target.value })}/></label></div>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      <div className="pg-actions"><button type="button" className="primary-action" disabled={busy || same} onClick={() => void save()}>{busy ? 'Saving…' : 'Save format'}</button><button type="button" className="secondary-action" disabled={busy} onClick={() => change(DEFAULTS)}>Use standard format</button></div>
    </div>
  </div>
}
