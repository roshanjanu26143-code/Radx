import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileSpreadsheet, FileText, FileType2, ListFilter, LoaderCircle, Printer, RotateCcw, Sheet, X } from 'lucide-react'
import { deliver, type Format, type SchoolDoc } from '../documents'
import './common.css'

export type FilterField = {
  key: string; label: string; value: string; onChange: (value: string) => void
  type?: 'select' | 'search' | 'date' | 'month'
  /** select choices; the first one is the "everything" choice unless `required` */
  options?: (string | { value: string; label: string })[]
  /** always has a value, so it never counts as an active filter and Reset leaves it */
  required?: boolean; placeholder?: string
}
export type PanelDocument = {
  id: string; label: string
  /** `filtered` uses the filters on screen, `all` ignores them. Return a sentence to explain why nothing can be made. */
  build: (scope: 'filtered' | 'all') => SchoolDoc | string | Promise<SchoolDoc | string>
  formats?: Format[]; scopes?: ('filtered' | 'all')[]
}
const FORMATS: { id: Format; label: string; icon: typeof Printer }[] = [
  { id: 'print', label: 'Print', icon: Printer }, { id: 'pdf', label: 'PDF', icon: FileText }, { id: 'xlsx', label: 'Excel', icon: FileSpreadsheet }, { id: 'docx', label: 'Word', icon: FileType2 }, { id: 'csv', label: 'CSV', icon: Sheet },
]
export const isActive = (f: FilterField) => !f.required && f.type !== undefined && f.type !== 'select' ? !!f.value : !f.required && !!f.options?.length && f.value !== optionValue(f.options[0])
const optionValue = (o: string | { value: string }) => typeof o === 'string' ? o : o.value
const optionLabel = (o: string | { label: string }) => typeof o === 'string' ? o : o.label
/** "Standard: Standard 5 · Section: A", printed under the document title. */
export const describeFilters = (fields: FilterField[]) => fields.filter(isActive).map(f => f.label + ': ' + (f.options ? optionLabel(f.options.find(o => optionValue(o) === f.value) || f.value) : f.value)).join(' · ')

/** The one filter button of a page. Filters, print and downloads live in its panel. */
export default function FilterPanel({ schoolId, fields = [], documents = [], onError }: { schoolId: string; fields?: FilterField[]; documents?: PanelDocument[]; onError?: (message: string) => void }) {
  const [open, setOpen] = useState(false), [docId, setDocId] = useState(''), [scope, setScope] = useState<'filtered' | 'all'>('filtered'), [busy, setBusy] = useState<Format | null>(null), [error, setError] = useState('')
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), [place, setPlace] = useState({ top: 0, left: 0, maxHeight: 500 })
  const active = fields.filter(isActive), doc = documents.find(d => d.id === docId) || documents[0], scopes = doc?.scopes || ['filtered', 'all']
  const currentScope = scopes.includes(scope) ? scope : scopes[0]
  useLayoutEffect(() => {
    if (!open) return
    const move = () => {
      const r = button.current?.getBoundingClientRect(); if (!r) return
      const width = Math.min(360, window.innerWidth - 16), below = window.innerHeight - r.bottom - 14, up = below < 320 && r.top > below
      const maxHeight = Math.max(220, up ? r.top - 14 : below)
      setPlace({ top: up ? Math.max(8, r.top - 6 - Math.min(maxHeight, panel.current?.scrollHeight || maxHeight)) : r.bottom + 6, left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)), maxHeight })
    }
    move(); window.addEventListener('resize', move); window.addEventListener('scroll', move, true)
    return () => { window.removeEventListener('resize', move); window.removeEventListener('scroll', move, true) }
  }, [open, fields.length, documents.length])
  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>('select,input,button')?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); button.current?.focus() } }
    const outside = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false) }
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', outside)
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside) }
  }, [open])
  const reset = () => fields.forEach(f => { if (isActive(f)) f.onChange(f.options?.length ? optionValue(f.options[0]) : '') })
  const run = async (format: Format) => {
    if (!doc) return
    setBusy(format); setError('')
    try {
      const made = await doc.build(currentScope)
      if (typeof made === 'string') setError(made)
      else await deliver(made, format, schoolId)
    } catch (e) { const message = 'The document could not be made: ' + (e instanceof Error ? e.message : String(e)); setError(message); onError?.(message) } finally { setBusy(null) }
  }
  return <>
    <button ref={button} type="button" className={'fp-button' + (active.length ? ' is-active' : '')} aria-haspopup="dialog" aria-expanded={open} aria-label={'Filter, print and download' + (active.length ? ', ' + active.length + ' active' : '')} title="Filter, print and download" onClick={() => { setOpen(v => !v); setError('') }}><ListFilter size={17}/>{active.length > 0 && <b>{active.length}</b>}</button>
    {open && createPortal(<div ref={panel} className="fp-panel" role="dialog" aria-label="Filter, print and download" style={{ top: place.top, left: place.left, maxHeight: place.maxHeight }}>
      <div className="fp-head"><b>{fields.length ? 'Filter' : 'Print and download'}</b>{active.length > 0 && <button type="button" className="fp-link" onClick={reset}><RotateCcw size={13}/> Reset</button>}<button type="button" className="fp-close" aria-label="Close" onClick={() => setOpen(false)}><X size={16}/></button></div>
      {fields.length > 0 && <div className="fp-fields">{fields.map(f => <label key={f.key}><span>{f.label}</span>
        {!f.type || f.type === 'select' ? <select value={f.value} onChange={e => f.onChange(e.target.value)}>{(f.options || []).map(o => <option key={optionValue(o)} value={optionValue(o)}>{optionLabel(o)}</option>)}</select>
          : <input type={f.type} value={f.value} placeholder={f.placeholder} onChange={e => f.onChange(e.target.value)}/>}
      </label>)}</div>}
      {doc && <div className="fp-export">
        {documents.length > 1 && <label><span>Document</span><select value={doc.id} onChange={e => { setDocId(e.target.value); setError('') }}>{documents.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
        {documents.length === 1 && fields.length > 0 && <b className="fp-doc">{doc.label}</b>}
        {scopes.length > 1 && fields.length > 0 && <div className="fp-scope" role="radiogroup" aria-label="What to include">{(['filtered', 'all'] as const).map(s => <label key={s} className={currentScope === s ? 'is-on' : ''}><input type="radio" name="fp-scope" checked={currentScope === s} onChange={() => setScope(s)}/>{s === 'filtered' ? 'As filtered' : 'Everything'}</label>)}</div>}
        <div className="fp-formats">{FORMATS.filter(f => doc.formats ? doc.formats.includes(f.id) : f.id !== 'csv').map(f => <button key={f.id} type="button" disabled={!!busy} onClick={() => void run(f.id)}>{busy === f.id ? <LoaderCircle size={17} className="fp-spin"/> : <f.icon size={17}/>}<span>{f.label}</span></button>)}</div>
        {error && <p className="fp-error" role="alert">{error}</p>}
      </div>}
    </div>, document.body)}
  </>
}
