import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Camera, FileText, ImagePlus, Lock, MapPin, Send, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ConfirmDialog } from '../../components/AppUI'
import CameraDialog from '../common/Camera'
import { readPhotoMeta } from '../common/imageMeta'
import { formatDate, readableError, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'

type Address = { address_line_1: string; address_line_2: string; city_town: string; state: string; pincode: string }
type Gps = { lat: number; lng: number; accuracy_m?: number; source: 'device' | 'photo_metadata' }
type Row = { id: string; request_token: string; current_address: Address; requested_address: Address; reason: string; status: string; reviewer_note: string | null; created_at: string; reviewed_at: string | null; proof: { name: string }[]; location_photo: { name: string; captured_at: string | null; gps: Gps | null } | null }
type Photo = { file: Blob; url: string; name: string; source: 'camera' | 'upload'; captured_at: string | null; gps: Gps | null; locating?: boolean }
const LABEL: Record<string, string> = { submitted: 'Pending', under_review: 'Under review', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' }
const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], MAX = 5 * 1024 * 1024
export const oneLine = (a: Partial<Address>) => [a.address_line_1, a.address_line_2, a.city_town, a.state].filter(Boolean).join(', ') + (a.pincode ? ' - ' + a.pincode : '')

/** The registered address is locked. A change goes to RADX with proof and is applied only when RADX approves it. */
export default function AddressChange({ schoolId, tenant, reloadTenant, pushNotice }: { schoolId: string; tenant: Tenant; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }) {
  const [rows, setRows] = useState<Row[]>([]), [error, setError] = useState(''), [open, setOpen] = useState(false), [view, setView] = useState<string | null>(null), [withdrawing, setWithdrawing] = useState<Row | null>(null)
  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.from('school_address_change_requests').select('*').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(50)
    if (failed) { setError(readableError(failed)); return }
    setError(''); setRows((data || []) as Row[])
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  const pending = rows.find(r => r.status === 'submitted' || r.status === 'under_review')
  return <section className="ax-card">
    <div className="ax-card-head"><div><h3>Registered address</h3><p className="ax-muted"><Lock size={12}/> Locked after registration. RADX checks and approves every change.</p></div>
      <button type="button" className="secondary-action" disabled={!!pending || !!error} onClick={() => setOpen(true)}><Send size={15}/> Request address change</button></div>
    <p><MapPin size={14}/> <b>{oneLine({ address_line_1: tenant.address_line_1 || '', address_line_2: tenant.address_line_2 || '', city_town: tenant.city_town || '', state: tenant.state || '', pincode: tenant.pincode || '' })}</b></p>
    {pending && <p className="pg-note is-warn">Request {pending.request_token} is {LABEL[pending.status].toLowerCase()}. The registered address stays in use until RADX approves the new one.</p>}
    {error ? <p className="ax-error-text">{error}</p> : rows.length > 0 && <div className="pg-table"><table><thead><tr><th>Request ID</th><th>New address</th><th>Sent</th><th>Status</th><th/></tr></thead><tbody>{rows.map(r => [
      <tr key={r.id}><td className="ax-mono">{r.request_token}</td><td>{oneLine(r.requested_address)}</td><td>{formatDate(r.created_at)}</td><td><span className={'ax-status ax-status-' + r.status}>{LABEL[r.status] || r.status}</span></td><td className="num"><button type="button" className="pg-view" aria-expanded={view === r.id} onClick={() => setView(view === r.id ? null : r.id)}>{view === r.id ? 'Hide' : 'View'}</button></td></tr>,
      view === r.id && <tr key={r.id + 'd'}><td colSpan={5}><p><b>Old address:</b> {oneLine(r.current_address) || 'Not recorded'}</p><p><b>Reason:</b> {r.reason}</p><p><b>Proof:</b> {r.proof.map(p => p.name).join(', ')}</p>
        {r.location_photo && <p><b>Location photo:</b> {r.location_photo.name}{r.location_photo.captured_at && ', taken ' + formatDate(r.location_photo.captured_at, true)}{r.location_photo.gps ? `, position ${r.location_photo.gps.lat.toFixed(5)}, ${r.location_photo.gps.lng.toFixed(5)} (not verified)` : ', no position'}</p>}
        {r.reviewer_note && <p className={'pg-note' + (r.status === 'rejected' ? ' is-error' : '')}><b>{r.status === 'rejected' ? 'Reason for rejection' : 'Note from RADX'}:</b> {r.reviewer_note}</p>}{r.reviewed_at && <p className="ax-muted">Decided {formatDate(r.reviewed_at, true)}</p>}
        {(r.status === 'submitted' || r.status === 'under_review') && <button type="button" className="pg-view is-danger" onClick={() => setWithdrawing(r)}>Withdraw request</button>}</td></tr>])}</tbody></table></div>}
    {open && <RequestDialog schoolId={schoolId} tenant={tenant} onClose={() => setOpen(false)} onSent={async token => { setOpen(false); await load(); pushNotice({ tone: 'success', title: 'Address change request sent', body: `Request ID ${token}. The address changes only after RADX approves it.`, sticky: true }) }}/>}
    {withdrawing && createPortal(<ConfirmDialog open title="Withdraw this request?" message={'Request ' + withdrawing.request_token + ' will be closed. You can send a new one later.'} confirmLabel="Withdraw" onCancel={() => setWithdrawing(null)} onConfirm={async () => {
      const { error: failed } = await supabase.rpc('withdraw_address_change_request', { p_request_id: withdrawing.id }); setWithdrawing(null)
      if (failed) pushNotice({ tone: 'error', title: 'Request not withdrawn', body: readableError(failed) }); else { await Promise.all([load(), reloadTenant()]); pushNotice({ tone: 'info', title: 'Request withdrawn' }) }
    }}/>, document.body)}
  </section>
}

function RequestDialog({ schoolId, tenant, onClose, onSent }: { schoolId: string; tenant: Tenant; onClose: () => void; onSent: (token: string) => void }) {
  const [form, setForm] = useState<Address>({ address_line_1: '', address_line_2: '', city_town: '', state: tenant.state || '', pincode: '' }), [reason, setReason] = useState(''), [proof, setProof] = useState<File[]>([]), [photo, setPhoto] = useState<Photo | null>(null)
  const [camera, setCamera] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo?.url])
  const addProof = (list: FileList | null) => {
    const next = [...proof]; setError('')
    for (const f of list || []) { if (!TYPES.includes(f.type)) setError(f.name + ': use PDF, JPG, PNG or WebP.'); else if (f.size > MAX) setError(f.name + ': the limit is 5 MB.'); else if (next.length >= 5) setError('Attach up to 5 documents.'); else next.push(f) }
    setProof(next)
  }
  const upload = async (f?: File) => {
    if (!f) return
    if (!TYPES.slice(1).includes(f.type)) { setError('Use a JPG, PNG or WebP picture of the location.'); return }
    if (f.size > MAX) { setError('The location photo must be 5 MB or smaller.'); return }
    const meta = await readPhotoMeta(f); setError('')
    setPhoto({ file: f, url: URL.createObjectURL(f), name: f.name, source: 'upload', captured_at: meta.taken || null, gps: meta.lat !== undefined && meta.lng !== undefined ? { lat: meta.lat, lng: meta.lng, source: 'photo_metadata' } : null })
  }
  const captured = (blob: Blob) => {
    setCamera(false)
    const url = URL.createObjectURL(blob)
    setPhoto({ file: blob, url, name: 'location-photo.jpg', source: 'camera', captured_at: new Date().toISOString(), gps: null, locating: !!navigator.geolocation })
    const done = (gps: Gps | null) => setPhoto(p => p?.url === url ? { ...p, gps, locating: false } : p)
    navigator.geolocation?.getCurrentPosition(g => done({ lat: g.coords.latitude, lng: g.coords.longitude, accuracy_m: Math.round(g.coords.accuracy), source: 'device' }), () => done(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!proof.length) { setError('Attach at least one proof document.'); return }
    if (!photo) { setError('Add a photo of the new location.'); return }
    setBusy(true); setError('')
    const store = supabase.storage.from('school-admin-requests'), sent: string[] = []
    try {
      const put = async (file: Blob, name: string) => { const path = `${schoolId}/address/${crypto.randomUUID()}-${name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)}`; const { error: failed } = await store.upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false }); if (failed) throw failed; sent.push(path); return { path, name } }
      const files = []; for (const f of proof) files.push(await put(f, f.name))
      const place = await put(photo.file, photo.name)
      const { data, error: failed } = await supabase.rpc('submit_address_change_request', { p_school_id: schoolId, p_address: form, p_reason: reason, p_proof: files, p_photo: { ...place, source: photo.source, captured_at: photo.captured_at, gps: photo.gps } })
      if (failed) throw failed
      onSent((data as Row).request_token)
    } catch (e) { if (sent.length) await store.remove(sent); setError(readableError(e)) } finally { setBusy(false) }
  }
  const field = (key: keyof Address, label: string, extra: Record<string, unknown> = {}) => <label>{label}<input value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} {...extra}/></label>
  return createPortal(<div className="ax-modal-backdrop"><form className="ax-modal" role="dialog" aria-modal="true" aria-labelledby="ax-address-title" onSubmit={send}>
    <header><h3 id="ax-address-title">Request address change</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16}/></button></header>
    <p className="ax-muted"><b>Current address:</b> {oneLine(tenant as unknown as Address)}</p>
    <div className="ax-form-grid">
      {field('address_line_1', 'New address line 1', { required: true, minLength: 4, maxLength: 160 })}{field('address_line_2', 'Address line 2', { maxLength: 160 })}{field('city_town', 'City / Town', { required: true, maxLength: 80 })}{field('state', 'State', { required: true, maxLength: 80 })}
      {field('pincode', 'Pincode', { required: true, inputMode: 'numeric', maxLength: 6, pattern: '[1-9][0-9]{5}', title: '6-digit pincode' })}
      <label className="ax-span-2">Reason for the change<textarea rows={3} value={reason} required minLength={10} maxLength={2000} onChange={e => setReason(e.target.value)}/></label>
      <div className="ax-span-2 ax-attach"><label className="secondary-action ax-file-button"><FileText size={15}/> Attach proof<input type="file" hidden multiple accept={TYPES.join(',')} onChange={e => { addProof(e.target.files); e.target.value = '' }}/></label><small className="ax-muted">For example a rent agreement, property tax receipt or electricity bill. Up to 5 files, 5 MB each.</small>
        {proof.map((f, i) => <div key={f.name + i} className="ax-attach-item"><FileText size={14}/> {f.name}<button type="button" className="ax-icon-button" aria-label={'Remove ' + f.name} onClick={() => setProof(proof.filter((_, n) => n !== i))}><X size={13}/></button></div>)}</div>
      <div className="ax-span-2 ax-attach"><div className="ax-row-actions"><button type="button" className="secondary-action" onClick={() => setCamera(true)}><Camera size={15}/> Take location photo</button><label className="secondary-action ax-file-button"><ImagePlus size={15}/> Upload photo<input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }}/></label></div>
        {photo ? <div className="pg-row" style={{ alignItems: 'flex-start' }}><img src={photo.url} alt="Preview of the new location" style={{ width: 170, maxHeight: 130, objectFit: 'cover', borderRadius: 9 }}/><small className="ax-muted">{photo.source === 'camera' ? 'Taken now with the camera.' : photo.captured_at ? 'The file says it was taken ' + formatDate(photo.captured_at, true) + '.' : 'The file does not say when it was taken.'}<br/>{photo.locating ? 'Finding your position…' : photo.gps ? `Position ${photo.gps.lat.toFixed(5)}, ${photo.gps.lng.toFixed(5)} from ${photo.gps.source === 'device' ? 'this device' : 'the picture file'}. RADX still has to verify it.` : 'No position is attached. RADX will check the photo by hand.'}<br/><button type="button" className="ax-link-button" onClick={() => setPhoto(null)}>Remove photo</button></small></div>
          : <small className="ax-muted">Show the front of the building with the school name board if possible.</small>}</div>
    </div>
    {error && <p className="ax-error-text" role="alert">{error}</p>}
    <footer><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button className="primary-action" disabled={busy || photo?.locating}>{busy ? 'Sending…' : 'Send to RADX'}</button></footer>
    {camera && <CameraDialog title="Photo of the new location" facing="environment" onClose={() => setCamera(false)} onCapture={captured}/>}
  </form></div>, document.body)
}
