import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText, Loader2, RefreshCw, Trash2, Upload } from 'lucide-react'
import { friendlyError } from './api'
import { ACCEPT, DOCUMENT_CATEGORIES, deleteDocument, listDocuments, reindexDocument, uploadKnowledgeDocument, type KnowledgeDocument } from './documentsApi'

const fmtBytes = (b: number) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB')
const STATUS: Record<KnowledgeDocument['status'], string> = { uploaded: 'Uploaded', processing: 'Indexing…', indexed: 'Ready', failed: 'Failed' }

export default function DocumentsManager({ schoolId, onError, onSuccess }: { schoolId: string; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [docs, setDocs] = useState<KnowledgeDocument[] | null>(null)
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('policy')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try { setDocs(await listDocuments(schoolId)) } catch (e) { onError(friendlyError(e).message); setDocs([]) }
  }, [schoolId, onError])
  useEffect(() => { void load() }, [load])
  // Poll while anything is indexing (processing happens asynchronously on the server).
  useEffect(() => {
    if (!docs?.some(d => d.status === 'processing' || d.status === 'uploaded')) return
    const t = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(t)
  }, [docs, load])

  const upload = async () => {
    if (!file) return
    setBusy(true)
    try {
      await uploadKnowledgeDocument(schoolId, file, title || file.name.replace(/\.[^.]+$/, ''), category)
      onSuccess(`“${title || file.name}” uploaded. Indexing runs in the background.`)
      setFile(null); setTitle(''); if (fileRef.current) fileRef.current.value = ''
    } catch (e) { onError(friendlyError(e).message) }
    setBusy(false); void load()
  }

  const remove = async (d: KnowledgeDocument) => {
    if (!window.confirm(`Delete “${d.title}”? The AI will stop using it immediately.`)) return
    try { await deleteDocument(schoolId, d.id); onSuccess(`“${d.title}” deleted and removed from AI search.`) } catch (e) { onError(friendlyError(e).message) }
    void load()
  }
  const reindex = async (d: KnowledgeDocument) => {
    try { await reindexDocument(schoolId, d.id); onSuccess(`Re-indexing “${d.title}”.`) } catch (e) { onError(friendlyError(e).message) }
    void load()
  }

  return <div className="ax-stack">
    <div className="ax-card">
      <div className="ax-card-head"><div><h3>Add a knowledge document</h3><p className="ax-muted">Policies, handbooks, exam rules, fee policies and circulars. PDF, DOCX, TXT, MD or CSV up to 10 MB. Files stay private to this school.</p></div></div>
      <div className="ax-form-grid">
        <label>File<input ref={fileRef} type="file" accept={ACCEPT} onChange={e => setFile(e.target.files?.[0] || null)} /></label>
        <label>Category<select value={category} onChange={e => setCategory(e.target.value)}>{DOCUMENT_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label className="ax-span-2">Title<input value={title} maxLength={160} onChange={e => setTitle(e.target.value)} placeholder={file ? file.name.replace(/\.[^.]+$/, '') : 'e.g. Fee Policy 2026-27'} /></label>
      </div>
      <div className="ax-form-footer"><button type="button" className="primary-action" disabled={!file || busy} onClick={() => void upload()}>{busy ? <Loader2 className="ai-spin" size={14} /> : <Upload size={14} />} Upload and index</button></div>
    </div>
    <div className="ax-card">
      <div className="ax-card-head"><div><h3>School knowledge base</h3><p className="ax-muted">{docs ? `${docs.length} document${docs.length === 1 ? '' : 's'}` : 'Loading…'}</p></div><button type="button" className="secondary-action" onClick={() => void load()}><RefreshCw size={14} /> Refresh</button></div>
      {docs && !docs.length && <div className="ax-empty-state"><FileText size={18} /><div><b>No documents yet</b><p>The assistant still answers from live school records. Documents are optional.</p></div></div>}
      {docs && !!docs.length && <div className="ai-table-wrap"><table className="ai-table">
        <thead><tr><th>Document</th><th>Category</th><th>Size</th><th>Status</th><th>Added</th><th /></tr></thead>
        <tbody>{docs.map(d => <tr key={d.id}>
          <td><b>{d.title}</b><small className="ax-block ax-muted">{d.file_name}</small></td>
          <td>{DOCUMENT_CATEGORIES.find(c => c.value === d.category)?.label || d.category}</td>
          <td>{fmtBytes(d.size_bytes)}</td>
          <td><span className={`ai-pill ai-pill-${d.status}`}>{STATUS[d.status]}</span>{d.status === 'indexed' && <small className="ax-block ax-muted">{d.chunk_count} sections</small>}{d.error_message && <small className="ax-block ax-danger-text">{d.error_message}</small>}</td>
          <td>{new Date(d.created_at).toLocaleDateString('en-IN')}</td>
          <td className="ai-row-actions">
            <button type="button" className="secondary-action" onClick={() => void reindex(d)} disabled={d.status === 'processing'} title="Re-index"><RefreshCw size={13} /></button>
            <button type="button" className="ax-danger-button" onClick={() => void remove(d)} title="Delete"><Trash2 size={13} /></button>
          </td>
        </tr>)}</tbody></table></div>}
    </div>
  </div>
}
