import { useEffect, useMemo, useState } from 'react'
import { Download, Printer, Save, Share2 } from 'lucide-react'
import { useSchoolIdentity } from '../../documents/school'
import { allowFeature } from '../../subscription/entitlements'
import type { Entry, Signature, Structure } from '../shared'
import { receiptContent } from './content'
import { downloadReceipt, printReceipt, saveReceipt, shareReceipt } from './output'
import { PaperPicker, ReceiptPreview, useReceiptLayout } from './parts'
import PrinterDialog from './PrinterDialog'
import { counterPaper, keepCounterPaper, loadReceiptSettings, logOutput, type OutputAction, type Paper, type ReceiptSettings } from './settings'

/** Live preview of one saved receipt with its paper size, printing and downloads. */
export default function ReceiptDesk({ schoolId, entry, signatures, fee, onFormat }: { schoolId: string; entry: Entry; signatures: Signature[] | null; fee?: Structure; onFormat?: () => void }) {
  const school = useSchoolIdentity(schoolId), [settings, setSettings] = useState<ReceiptSettings | null>(null), [paper, setPaper] = useState<Paper | null>(null)
  const [printing, setPrinting] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [said, setSaid] = useState('')
  useEffect(() => { let live = true; void loadReceiptSettings(schoolId).then(s => { if (live) { setSettings(s); setPaper(counterPaper(schoolId, s.paper)) } }); return () => { live = false } }, [schoolId])
  const content = useMemo(() => school && settings && signatures ? receiptContent(entry, signatures, fee, school, settings) : null, [entry, signatures, fee, school, settings])
  const { layout, error: failed } = useReceiptLayout(content, settings, paper), number = entry.number
  const log = (action: OutputAction) => { void logOutput(schoolId, entry.id, action, paper!) }
  const run = async (action: Exclude<OutputAction, 'print'>, work: () => Promise<string | null | void>) => {
    if (!allowFeature('reports.exports')) return
    setBusy(true); setError(''); setSaid('')
    try { const text = await work(); if (text !== null) { log(action); setSaid(text || 'Receipt downloaded.') } } catch { setError('This did not work. Try again, or print the receipt instead.') }
    setBusy(false)
  }
  const off = !layout || busy
  return <div className="rc">
    <ReceiptPreview layout={layout} error={failed} number={number}/>
    <div className="rc-side">
      {paper && settings && <PaperPicker paper={paper} onChange={p => { setPaper(p); keepCounterPaper(schoolId, settings.paper, p) }}/>}
      <div className="rc-buttons"><button type="button" className="primary-action" disabled={off} onClick={() => { setError(''); setSaid(''); setPrinting(true) }}><Printer size={16}/> Print receipt</button>
        <button type="button" className="secondary-action" disabled={off} onClick={() => void run('pdf', () => downloadReceipt(layout!, number))}><Download size={15}/> Download PDF</button>
        <button type="button" className="secondary-action" disabled={off} onClick={() => void run('share', () => shareReceipt(layout!, number))}><Share2 size={15}/> Share</button>
        <button type="button" className="secondary-action" disabled={off} onClick={() => void run('save', () => saveReceipt(layout!, number))}><Save size={15}/> Save as…</button></div>
      <p className="pg-hint" role="status">{said || 'In the print window, choose the same paper size and no margins.'}</p>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      {onFormat && <button type="button" className="fp-link" onClick={onFormat}>Change the school's receipt format</button>}
    </div>
    {printing && layout && <PrinterDialog layout={layout} number={number} onPrint={async () => { await printReceipt(layout, number); log('print') }} onDownload={async () => { if (allowFeature('reports.exports')) { await downloadReceipt(layout, number); log('pdf') } }} onClose={() => setPrinting(false)}/>}
  </div>
}
