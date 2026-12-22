import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bus, Check, ChevronRight, CircleAlert, Download, Eye, FileText, GraduationCap, LoaderCircle, Search, Trash2, Upload, Users, X } from 'lucide-react'
import { ConfirmDialog } from '../../components/AppUI'
import { ACCEPT, MAX_FILES, checkFile, documentLink, loadOverview, removeDocument, uploadDocument, type DocFile, type DocPerson, type Overview } from './api'
import { REQUIRED_DOCUMENTS, requiredFor, type PersonType } from './requirements'
import './AdmissionDocuments.css'

const TABS: { type: PersonType; label: string; icon: typeof Users }[] = [
  { type: 'Student', label: 'Students', icon: GraduationCap },
  { type: 'Teacher', label: 'Teachers', icon: Users },
  { type: 'Staff', label: 'Staff', icon: Users },
  { type: 'Driver & Cleaner', label: 'Drivers & Cleaners', icon: Bus },
]
const PAGE = 50
type Filter = 'all' | 'pending' | 'complete'
const sizeText = (bytes: number) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'
const placeOf = (person: DocPerson) => person.type === 'Student' ? [person.standard, person.section].filter(Boolean).join(' - ') : person.work_role || ''
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Please try again.'

export default function AdmissionDocuments({ schoolId, notify }: { schoolId: string; notify: (message: string) => void }) {
  const [data, setData] = useState<Overview | null>(null)
  const [loadError, setLoadError] = useState('')
  const [type, setType] = useState<PersonType>('Student')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)

  const load = async () => {
    setLoadError('')
    try { setData(await loadOverview(schoolId)) } catch (error) { setLoadError(messageOf(error)) }
  }
  useEffect(() => { setData(null); setOpenId(null); void load() }, [schoolId])
  useEffect(() => { setLimit(PAGE) }, [type, query, filter])

  const filesByPerson = useMemo(() => {
    const map = new Map<string, DocFile[]>()
    for (const file of data?.documents || []) map.set(file.person_id, [...(map.get(file.person_id) || []), file])
    return map
  }, [data])
  const rows = useMemo(() => (data?.people || []).map(person => {
    const files = filesByPerson.get(person.id) || []
    const required = requiredFor(person.type, person.work_role)
    const missing = required.filter(doc => !files.some(file => file.doc_type === doc.key))
    return { person, required, missing, done: required.length - missing.length }
  }), [data, filesByPerson])

  if (loadError) return <section className="workspace-panel ad-state"><CircleAlert size={24} /><b>Documentation could not be opened</b><span>{loadError}</span><button type="button" className="primary-action" onClick={() => void load()}>Try again</button></section>
  if (!data) return <section className="workspace-panel ad-state"><LoaderCircle size={24} className="radx-spin" /><span>Loading documents…</span></section>

  const inTab = rows.filter(row => row.person.type === type)
  const search = query.trim().toLowerCase()
  const shown = inTab.filter(row => (filter === 'all' || (filter === 'complete') === !row.missing.length)
    && (!search || [row.person.name, row.person.id, placeOf(row.person)].some(value => value.toLowerCase().includes(search))))
  const complete = inTab.filter(row => !row.missing.length).length
  const open = rows.find(row => row.person.id === openId)

  return <section className="workspace-panel ad-page">
    <div className="workspace-heading"><div><span className="section-eyebrow">ADMISSION DOCUMENTS</span><h2>Required documents</h2><p>Upload and check the required documents of each person. Files are private to your school.</p></div></div>

    <div className="ad-tabs" role="tablist" aria-label="People type">{TABS.map(tab => {
      const list = rows.filter(row => row.person.type === tab.type)
      return <button key={tab.type} type="button" role="tab" aria-selected={type === tab.type} className={type === tab.type ? 'on' : ''} onClick={() => setType(tab.type)}>
        <tab.icon size={18} /><span><b>{tab.label}</b><small>{list.filter(row => !row.missing.length).length} of {list.length} complete</small></span></button>
    })}</div>

    <div className="ad-required"><b>Required</b>{REQUIRED_DOCUMENTS[type].map(doc => <span key={doc.key}>{doc.label}{doc.key === 'driving_license' ? ' (drivers only)' : ''}</span>)}</div>

    <div className="ad-toolbar">
      <label className="ad-search"><Search size={16} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={type === 'Student' ? 'Search name, admission number or standard' : 'Search name or ID'} aria-label="Search people" /></label>
      <div className="ad-filter" role="group" aria-label="Filter by status">{([['all', `All ${inTab.length}`], ['pending', `Pending ${inTab.length - complete}`], ['complete', `Complete ${complete}`]] as [Filter, string][]).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={filter === key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>{label}</button>)}</div>
    </div>

    {shown.length ? <ul className="ad-list">{shown.slice(0, limit).map(row => <li key={row.person.id}><button type="button" onClick={() => setOpenId(row.person.id)}>
      <span className="ad-person"><b>{row.person.name}</b><small>{[row.person.id, placeOf(row.person)].filter(Boolean).join(' · ')}</small></span>
      <span className="ad-missing">{row.missing.length ? 'Missing: ' + row.missing.map(doc => doc.label).join(', ') : ''}</span>
      <span className={'ad-badge ' + (row.missing.length ? 'pending' : 'complete')}>{row.missing.length ? `${row.done} of ${row.required.length}` : <><Check size={13} />Complete</>}</span>
      <ChevronRight size={16} /></button></li>)}</ul>
      : <div className="empty-module"><FileText size={24} /><b>{inTab.length ? 'No one matches this search' : 'No one registered here yet'}</b><span>{inTab.length ? 'Change the search or the filter.' : 'Create the person from the other Admission tabs first.'}</span></div>}
    {shown.length > limit && <button type="button" className="ad-more" onClick={() => setLimit(limit + PAGE)}>Show more ({shown.length - limit} left)</button>}

    {open && <PersonDocuments key={open.person.id} schoolId={schoolId} person={open.person} files={filesByPerson.get(open.person.id) || []} notify={notify} onClose={() => setOpenId(null)}
      onAdded={file => setData(current => current && { ...current, documents: [...current.documents, file] })}
      onRemoved={id => setData(current => current && { ...current, documents: current.documents.filter(file => file.id !== id) })} />}
  </section>
}

function PersonDocuments({ schoolId, person, files, notify, onClose, onAdded, onRemoved }: {
  schoolId: string; person: DocPerson; files: DocFile[]; notify: (message: string) => void
  onClose: () => void; onAdded: (file: DocFile) => void; onRemoved: (id: string) => void
}) {
  const [uploading, setUploading] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [removing, setRemoving] = useState<DocFile | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const required = requiredFor(person.type, person.work_role)
  const done = required.filter(doc => files.some(file => file.doc_type === doc.key)).length

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    return () => previous?.focus()
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !removing && !uploading) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [removing, uploading, onClose])

  const upload = async (docType: string, label: string, picked: File[]) => {
    if (!picked.length || uploading) return
    const room = MAX_FILES - files.filter(file => file.doc_type === docType).length
    const problem = picked.length > room ? `You can keep up to ${MAX_FILES} files for each document.` : picked.map(checkFile).find(Boolean) || ''
    setErrors(current => ({ ...current, [docType]: problem }))
    if (problem) return
    setUploading(docType)
    try {
      for (const file of picked) onAdded(await uploadDocument(schoolId, person.id, docType, file))
      notify(`${label} uploaded for ${person.name}.`)
    } catch (error) {
      setErrors(current => ({ ...current, [docType]: 'Upload failed. ' + messageOf(error) }))
    } finally { setUploading(null) }
  }

  const view = async (file: DocFile) => {
    // Opened before the request, otherwise the browser blocks it as a pop-up.
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    try {
      const url = await documentLink(file)
      if (tab) tab.location.href = url
      else window.location.assign(url)
    } catch (error) { tab?.close(); notify('Could not open the file: ' + messageOf(error)) }
  }
  const download = async (file: DocFile) => {
    try {
      const link = document.createElement('a')
      link.href = await documentLink(file, true)
      link.click()
    } catch (error) { notify('Could not download the file: ' + messageOf(error)) }
  }
  const remove = async () => {
    if (!removing) return
    try { await removeDocument(removing); onRemoved(removing.id); notify('File removed.') }
    catch (error) { notify('Could not remove the file: ' + messageOf(error)) }
    finally { setRemoving(null) }
  }

  // Rendered at the page root: the 3D card styles would otherwise trap a fixed panel inside the card.
  return createPortal(<div className="ad-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !uploading) onClose() }}>
    <section className="ad-panel" role="dialog" aria-modal="true" aria-labelledby="ad-panel-title">
      <header><div><span className="section-eyebrow">{(person.type === 'Driver & Cleaner' ? person.work_role || person.type : person.type).toUpperCase()}</span><h2 id="ad-panel-title">{person.name}</h2><p>{[person.id, person.type === 'Student' ? placeOf(person) : ''].filter(Boolean).join(' · ')}</p></div>
        <button ref={closeRef} type="button" className="ad-close" onClick={onClose} disabled={!!uploading} aria-label="Close"><X size={18} /></button></header>
      <div className="ad-progress"><div><i style={{ width: `${done / required.length * 100}%` }} /></div><span>{done} of {required.length} documents</span></div>

      <ul className="ad-docs">{required.map(doc => {
        const own = files.filter(file => file.doc_type === doc.key)
        const busy = uploading === doc.key
        return <li key={doc.key}
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); void upload(doc.key, doc.label, Array.from(event.dataTransfer.files)) }}>
          <div className="ad-doc-head"><span className={'ad-dot ' + (own.length ? 'done' : '')}>{own.length ? <Check size={13} /> : null}</span>
            <div><b>{doc.label}</b>{doc.hint && <small>{doc.hint}</small>}</div>
            {own.length < MAX_FILES && <label className={'ad-upload ' + (own.length ? 'more' : '') + (uploading ? ' disabled' : '')}>
              {busy ? <LoaderCircle size={15} className="radx-spin" /> : <Upload size={15} />}{busy ? 'Uploading…' : own.length ? 'Add file' : 'Upload'}
              <input type="file" accept={ACCEPT} multiple disabled={!!uploading} aria-label={`Upload ${doc.label}`} onChange={event => { const picked = Array.from(event.target.files || []); event.target.value = ''; void upload(doc.key, doc.label, picked) }} /></label>}</div>
          {errors[doc.key] && <p className="ad-error" role="alert">{errors[doc.key]}</p>}
          {own.map(file => <div className="ad-file" key={file.id}><FileText size={16} /><span><b title={file.file_name}>{file.file_name}</b><small>{sizeText(file.size_bytes)} · {new Date(file.uploaded_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
            <button type="button" onClick={() => void view(file)} aria-label={`View ${file.file_name}`} title="View"><Eye size={16} /></button>
            <button type="button" onClick={() => void download(file)} aria-label={`Download ${file.file_name}`} title="Download"><Download size={16} /></button>
            {file.can_remove && <button type="button" className="danger" disabled={!!uploading} onClick={() => setRemoving(file)} aria-label={`Remove ${file.file_name}`} title="Remove"><Trash2 size={16} /></button>}</div>)}
        </li>
      })}</ul>
      <p className="ad-note">PDF, JPG, PNG or WebP, up to 10 MB each. You can also drop a file on a document.</p>
    </section>
    <ConfirmDialog open={!!removing} title="Remove this file?" message={`"${removing?.file_name || ''}" will be deleted permanently.`} confirmLabel="Yes, remove" onConfirm={remove} onCancel={() => setRemoving(null)} />
  </div>, document.body)
}
