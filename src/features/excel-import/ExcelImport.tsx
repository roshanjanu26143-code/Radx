import { useEffect, useRef, useState } from 'react'
import { FileDown, FileSpreadsheet, FileUp } from 'lucide-react'
import { readSheet } from '../../utils/readSheet'
import { save as download } from '../documents'
import { buildTemplate, readRows, saveRows, type Cells, type Column, type Outcome, type Result, type Row } from './sheet'
import './excel-import.css'

export type ImportSpec<T> = {
  /** "Students" names the sheet and the file; `words` is one and many of what is created */
  title: string; words: [string, string]; columns: Column[]; nameKey: string
  /** Called for every uploaded file, so that it can read the newest records. The function it returns sees the rows from top to bottom. */
  open: () => Promise<(cells: Cells) => Result<T>> | ((cells: Cells) => Result<T>)
  /** Saves all of the values or none of them, and throws the reason. */
  save: (values: T[]) => Promise<void>; size?: number
  /** Something people must know first. With a text, the rows are created only after a click. */
  warn?: () => Promise<string>
  /** Runs once after saving, also when only a part was saved. */
  after?: () => Promise<void>
  /** Shown under the result */
  next?: string
}
type State = { step: 'idle' } | { step: 'reading' } | { step: 'review'; rows: Row<unknown>[]; warning: string } | { step: 'saving'; done: number; total: number } | { step: 'done'; outcome: Outcome; skipped: number; left: number; afterFailed: string }

/** Download the template, fill it in Excel, upload it: the records are created on the page where they are normally added one by one. */
export default function ExcelImport<T>({ spec, notify }: { spec: ImportSpec<T>; notify?: (message: string) => void }) {
  const [state, setState] = useState<State>({ step: 'idle' }), [error, setError] = useState(''), [file, setFile] = useState(''), input = useRef<HTMLInputElement>(null)
  const count = (n: number) => n + ' ' + spec.words[n === 1 ? 0 : 1], busy = state.step === 'reading' || state.step === 'saving'
  useEffect(() => { if (state.step !== 'saving') return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stay); return () => window.removeEventListener('beforeunload', stay) }, [state.step])

  const create = async (rows: Row<unknown>[]) => {
    const ready = rows.filter(r => 'value' in r.result) as Row<T>[], skipped = rows.filter(r => 'skip' in r.result).length
    setState({ step: 'saving', done: 0, total: ready.length })
    const outcome = await saveRows(ready, spec.size ?? 50, spec.save, done => setState({ step: 'saving', done, total: ready.length }))
    let afterFailed = ''; try { await spec.after?.() } catch (e) { afterFailed = (e as Error).message }
    setState({ step: 'done', outcome, skipped, left: ready.length - outcome.created - outcome.failed.length, afterFailed })
    if (outcome.created) notify?.(count(outcome.created) + ' created from Excel.')
  }
  const upload = async (chosen: File) => {
    setError(''); setFile(chosen.name); setState({ step: 'reading' })
    try {
      const sheet = await readSheet(chosen), rows = readRows<T>(sheet, spec.columns, spec.nameKey, await spec.open())
      const ready = rows.some(r => 'value' in r.result), warning = ready && spec.warn ? await spec.warn() : ''
      if (ready && !warning && !rows.some(r => 'problem' in r.result)) await create(rows)
      else setState({ step: 'review', rows, warning })
    } catch (e) { setState({ step: 'idle' }); setError((e as Error).message) }
  }
  const template = () => { setError(''); try { download(buildTemplate(spec.title, spec.columns), spec.title + ' template.xlsx') } catch (e) { setError((e as Error).message) } }
  const problems = (list: { row: number; name: string; problem: string }[]) => list.length > 0 && <div className="pg-table xi-problems"><table><thead><tr><th>Row</th><th>Name</th><th>What to correct</th></tr></thead><tbody>{list.slice(0, 200).map(p => <tr key={p.row}><td>{p.row}</td><td>{p.name || '—'}</td><td>{p.problem}</td></tr>)}</tbody></table></div>

  const review = () => {
    if (state.step !== 'review') return null
    const ready = state.rows.filter(r => 'value' in r.result).length, skipped = state.rows.filter(r => 'skip' in r.result), wrong = state.rows.flatMap(r => 'problem' in r.result ? [{ row: r.row, name: r.name, problem: r.result.problem }] : [])
    return <div className="xi-result" role="status">
      <p className={'pg-note' + (wrong.length || state.warning ? ' is-warn' : '')}><b>{wrong.length ? wrong.length + (wrong.length === 1 ? ' row needs' : ' rows need') + ' a correction. Nothing is saved yet.' : ready ? count(ready) + ' ready to create.' : 'Nothing new in this file.'}</b>
        {wrong.length > 0 && ' Correct them in Excel and upload the file again' + (ready ? ', or create the ' + ready + ' correct ' + (ready === 1 ? 'row' : 'rows') + ' now.' : '.')}{skipped.length > 0 && ' ' + count(skipped.length) + ' already saved, so skipped.'}{state.warning && ' ' + state.warning}</p>
      {problems(wrong)}
      <div className="pg-actions">{ready > 0 && <button type="button" className="primary-action" onClick={() => void create(state.rows)}>Create {count(ready)}</button>}<button type="button" className="secondary-action" onClick={() => setState({ step: 'idle' })}>{ready ? 'Cancel' : 'Close'}</button></div>
    </div>
  }
  const done = () => {
    if (state.step !== 'done') return null
    const { outcome, skipped, left, afterFailed } = state, good = !outcome.failed.length && !outcome.stopped && !afterFailed
    return <div className="xi-result" role="status">
      <p className={'pg-note' + (good ? '' : ' is-warn')}><b>{count(outcome.created)} created.</b>{skipped > 0 && ' ' + count(skipped) + ' already saved, so skipped.'}{outcome.failed.length > 0 && ' ' + outcome.failed.length + ' could not be saved.'}{outcome.stopped && ' ' + (left ? left + ' not created. ' : '') + outcome.stopped}{afterFailed && ' ' + afterFailed}{outcome.created > 0 && spec.next && ' ' + spec.next}</p>
      {problems(outcome.failed)}
      <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => setState({ step: 'idle' })}>Close</button></div>
    </div>
  }
  return <section className="xi" aria-label={'Import ' + spec.words[1] + ' from Excel'}>
    <div className="xi-bar"><FileSpreadsheet size={22}/><div><b>Add many {spec.words[1]} from Excel</b><p>Download the template, fill it in, and upload it here. The {spec.words[1]} are created automatically.</p></div>
      <div className="xi-buttons"><button type="button" className="secondary-action" disabled={busy} onClick={template}><FileDown size={15}/> Download template</button>
        <button type="button" className="primary-action" disabled={busy} onClick={() => input.current?.click()}><FileUp size={15}/> Upload filled Excel</button>
        <input ref={input} type="file" hidden aria-label={'Filled Excel file of ' + spec.words[1]} accept=".xlsx,.csv" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }}/></div></div>
    {error && <p className="pg-note is-error" role="alert">{file}: {error}</p>}
    {state.step === 'reading' && <p className="pg-note" role="status">Reading {file}…</p>}
    {state.step === 'saving' && <div className="xi-result" role="status"><p className="pg-note">{state.done < state.total ? 'Creating ' + count(state.total) + ': ' + state.done + ' done. Keep this page open.' : 'Finishing…'}</p><progress max={state.total} value={state.done}/></div>}
    {review()}{done()}
  </section>
}
