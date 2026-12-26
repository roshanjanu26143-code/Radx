import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react'
import { BarList, Chart } from '../../components/Chart'
import { ActionDialog, Badge, Card, DataTable, DateRange, Empty, ErrorState, KV, Kpi, Loading, Modal, Note, PageHeader, PageLoading } from '../../components/ui'
import { api } from '../../lib/api'
import { fmtBytes, fmtDate, fmtNum, title, todayIST } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Field, toast, useAsk } from '../subscriptions/shared'
import { putFile } from './upload'

type Note_ = { category: string; body: string }
type Release = {
  id: string; product: string; product_id: string; version: string; channel: string; status: string; summary: string; min_windows: string; tested_windows: string; file_name: string | null; file_size: number | null; sha256: string | null; file_version: string | null
  file_verified_at: string | null; update_signature_ok: boolean; signature_status: string; signature_subject: string | null; signature_confirmed_at: string | null; confirmed_by_email: string | null; is_mandatory: boolean; mandatory_reason: string | null; is_unsafe: boolean; status_note: string
  scheduled_for: string | null; published_at: string | null; published_by_email: string | null; created_at: string; created_by_email: string | null; notes: Note_[]; blockers: string[]; is_latest: boolean; downloads: number
}
type Channel = { code: string; name: string; description: string; is_public: boolean }
type Data = { can_manage: boolean; products: { id: string; slug: string; name: string }[]; channels: Channel[]; testers: { id: string; label: string; channel: string; is_active: boolean; created_at: string }[]; releases: Release[]; history: { at: string; admin: string; action: string; version: string; reason: string; outcome: string }[] }

const act = (action: string, params: Record<string, unknown>, reason: string) => api('releases.action', { p_action: action, p_params: params, p_reason: reason })
export const CATEGORIES: [string, string][] = [['features', 'New Features'], ['improvements', 'Improvements'], ['fixes', 'Bug Fixes'], ['security', 'Security Updates'], ['performance', 'Performance Improvements'], ['breaking', 'Breaking Changes']]
const STATUS: Record<string, string> = { draft: 'disabled', testing: 'new', scheduled: 'pending', published: 'active', deprecated: 'high', withdrawn: 'failed' }
const StatusBadge = ({ r }: { r: Release }) => <Badge value={STATUS[r.status]} label={title(r.status)} />
const ChannelChip = ({ code }: { code: string }) => <span className={`chip ${code === 'stable' ? '' : 'chip-warn'}`}>{title(code)}</span>
function Signature({ r }: { r: Release }) {
  if (!r.file_name) return <span className="muted">No installer</span>
  if (r.signature_status === 'signed') return <Badge value={r.signature_confirmed_at ? 'active' : 'pending'} label={r.signature_confirmed_at ? 'Signed' : 'Signed, confirm it'} />
  return <Badge value={r.signature_status === 'invalid' ? 'failed' : 'high'} label={r.signature_status === 'invalid' ? 'Broken signature' : 'Unsigned'} />
}
const useReleases = () => useApi<Data>('releases.list')
const State = ({ q }: { q: ReturnType<typeof useReleases> }) => (q.error ? <ErrorState error={q.error} retry={q.reload} /> : <Loading />)
const OnlyOwner = ({ d }: { d: Data }) => (d.can_manage ? null : <Note>Only the RADX Super Admin can create, change or publish application versions. You can look at them.</Note>)

// ---- Version Management ---------------------------------------------------------------------------------------------
export function Versions() {
  const q = useReleases(); const [create, setCreate] = useState(false); const go = useNavigate(); const d = q.data
  if (!d) return <State q={q} />
  return <>
    <PageHeader title="Version Management" description="Every version of the Windows application, from first draft to withdrawn. A version number is used once and never changed." actions={d.can_manage && <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={15} />New version</button>} />
    <OnlyOwner d={d} />
    <Card><DataTable rows={d.releases} searchKeys={['version', 'channel', 'status']} exportName="releases" onRow={(r) => go(`/website/versions/${r.id}`)} empty="No versions yet. Create the first one, then upload its installer." columns={[
      { key: 'version', label: 'Version', render: (r) => <><Link to={`/website/versions/${r.id}`}><strong>{r.version}</strong></Link>{r.is_latest && <> <span className="chip">Latest {r.channel}</span></>}<div className="small muted">{r.product}</div></>, sort: (r) => -d.releases.indexOf(r) },
      { key: 'channel', label: 'Channel', render: (r) => <ChannelChip code={r.channel} /> }, { key: 'status', label: 'Status', render: (r) => <StatusBadge r={r} /> },
      { key: 'published_at', label: 'Released', render: (r) => (r.status === 'scheduled' ? `Planned for ${fmtDate(r.scheduled_for, true)}` : fmtDate(r.published_at)), sort: (r) => r.published_at ?? '' },
      { key: 'file_size', label: 'Installer', render: (r) => (r.file_size ? fmtBytes(r.file_size) : '—'), sort: (r) => r.file_size ?? 0 }, { key: 'signature_status', label: 'Windows signature', render: (r) => <Signature r={r} /> },
      { key: 'downloads', label: 'Downloads', align: 'right', render: (r) => fmtNum(r.downloads), sort: (r) => r.downloads }]} /></Card>
    {create && <CreateRelease d={d} onClose={() => setCreate(false)} onDone={(id) => go(`/website/versions/${id}`)} />}
  </>
}
function CreateRelease({ d, onClose, onDone }: { d: Data; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ product_id: d.products[0]?.id ?? '', channel: 'stable', version: '', summary: '' })
  const example = f.channel === 'stable' ? '1.2.3' : `1.2.3-${f.channel}.1`
  return <ActionDialog title="New version" description="This creates a draft. Nothing is public until you publish it." confirmLabel="Create draft" onClose={onClose} onConfirm={async (r) => { const x = await act('create', f, r) as { id: string }; toast('Draft created'); onDone(x.id) }}>
    {d.products.length > 1 && <Field label="Product"><select value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}>{d.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
    <Field label="Channel" hint="Stable is what every school gets. Beta and Alpha are for testing."><select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{d.channels.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
    <Field label="Version number" hint={`Like ${example}. It must match the version inside the installer.`}><input value={f.version} placeholder={example} onChange={(e) => setF({ ...f, version: e.target.value.trim() })} /></Field>
    <Field label="Summary" hint="One or two sentences shown on the website."><textarea rows={2} maxLength={600} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
  </ActionDialog>
}

export function ReleaseDetail() {
  const { id } = useParams(); const q = useReleases(); const [ask, dialog] = useAsk(); const go = useNavigate(); const [open, setOpen] = useState<'details' | 'notes' | 'schedule' | 'deprecate' | 'withdraw' | null>(null)
  const d = q.data; if (!d) return <State q={q} />
  const r = d.releases.find((x) => x.id === id); if (!r) return <Empty title="Version not found">It may have been deleted. <Link to="/website/versions">All versions</Link></Empty>
  const manage = d.can_manage, editable = r.status === 'draft' || r.status === 'testing'; const close = () => setOpen(null)
  const step = (action: string, text: { title: string; description?: string; confirmLabel: string; danger?: boolean; confirmText?: string }, done: string) => ask({ ...text, run: async (reason) => { await act(action, { id: r.id }, reason); toast(done); if (action === 'delete') go('/website/versions'); else await q.reload() } })
  const latest = d.releases.find((x) => x.channel === r.channel && x.is_latest)
  return <>
    <PageHeader title={`${r.product} ${r.version}`} description={r.summary || 'No summary yet.'} actions={manage && <>
      {r.status === 'draft' && <button className="btn btn-primary" onClick={() => step('testing', { title: `Move ${r.version} to Testing?`, description: 'It stays private. After testing you can publish or schedule it.', confirmLabel: 'Move to Testing' }, 'Moved to Testing')}>Move to Testing</button>}
      {r.status === 'testing' && <><button className="btn" onClick={() => setOpen('schedule')} disabled={r.blockers.length > 0}>Schedule</button>
        <button className="btn btn-primary" disabled={r.blockers.length > 0} onClick={() => step('publish', { title: `Publish ${r.version}?`, description: r.channel === 'stable' ? `The website and installed apps offer ${r.version} to every school straight away.` : `${title(r.channel)} is offered on that channel only, and is labelled as a test version.`, confirmLabel: 'Publish now', confirmText: r.version }, `${r.version} is published`)}>Publish</button></>}
      {r.status === 'scheduled' && <button className="btn" onClick={() => step('testing', { title: 'Cancel the planned release?', description: 'The version goes back to Testing.', confirmLabel: 'Cancel the plan' }, 'Back in Testing')}>Cancel the plan</button>}
      {r.status === 'published' && <button className="btn" onClick={() => setOpen('deprecate')}>Deprecate</button>}
      {(r.status === 'deprecated' || (r.status === 'withdrawn' && !r.is_unsafe)) && <button className="btn" disabled={r.blockers.length > 0} onClick={() => step('restore', { title: `Restore ${r.version}?`, description: 'It becomes a published version again.', confirmLabel: 'Restore' }, `${r.version} is restored`)}>Restore</button>}
      {['published', 'deprecated'].includes(r.status) && <button className="btn btn-danger-outline" onClick={() => setOpen('withdraw')}>Withdraw</button>}
      {r.status === 'testing' && <button className="btn" onClick={() => step('draft', { title: 'Move back to Draft?', confirmLabel: 'Move to Draft' }, 'Back in Draft')}>Back to Draft</button>}
      {editable && <button className="btn btn-danger-outline" onClick={() => step('delete', { title: `Delete ${r.version}?`, description: 'The draft and its notes are removed. The audit log keeps the record.', confirmLabel: 'Delete', danger: true }, 'Draft deleted')}>Delete</button>}</>} />
    <div className="chips"><Link to="/website/versions">All versions</Link><StatusBadge r={r} /><ChannelChip code={r.channel} />{r.is_latest && <span className="chip">Latest {r.channel}</span>}{r.is_mandatory && <span className="chip chip-warn">Required update: {r.mandatory_reason}</span>}</div>
    <OnlyOwner d={d} />
    {r.is_unsafe && <Note tone="warn">This version was withdrawn as unsafe. It can never be restored. {r.status_note}</Note>}
    {!r.is_unsafe && r.status_note && <Note tone="warn">{r.status_note}</Note>}
    {r.blockers.length > 0 && r.status !== 'withdrawn' && <Card title="Before this can be published"><ul className="findings">{r.blockers.map((b) => <li key={b}>{b}</li>)}</ul></Card>}
    {r.status === 'published' && !r.is_latest && latest && <Note>{latest.version} is newer, so the website offers that one. {r.version} is listed under previous versions.</Note>}
    <div className="grid-2">
      <Installer r={r} manage={manage && editable} onDone={q.reload} confirm={() => step('confirm_signature', { title: 'Confirm the publisher signature?', description: 'Only confirm after you opened the installer’s Properties, Digital Signatures on a Windows computer and it says “This digital signature is OK”.', confirmLabel: 'I checked it on Windows' }, 'Signature confirmed')} canConfirm={manage && r.signature_status === 'signed' && !r.signature_confirmed_at} />
      <Card title="Details" actions={manage && r.status !== 'withdrawn' && <button className="btn btn-sm" onClick={() => setOpen('details')}>Edit</button>}><KV items={[
        ['Minimum Windows version', r.min_windows || 'Not set'], ['Tested on', r.tested_windows || 'Not set'], ['Update', r.is_mandatory ? `Required (${r.mandatory_reason})` : 'Optional, the user decides'], ['Downloads', fmtNum(r.downloads)],
        ['Created', `${fmtDate(r.created_at, true)}${r.created_by_email ? ` by ${r.created_by_email}` : ''}`], ['Published', r.published_at ? `${fmtDate(r.published_at, true)}${r.published_by_email ? ` by ${r.published_by_email}` : ''}` : 'Not yet'], ...(r.status === 'scheduled' ? [['Planned for', fmtDate(r.scheduled_for, true)] as [string, string]] : [])]} /></Card>
    </div>
    <Card title="Release notes" actions={manage && r.status !== 'withdrawn' && <button className="btn btn-sm" onClick={() => setOpen('notes')}>{r.notes.length ? 'Edit' : 'Write notes'}</button>}><NotesView notes={r.notes} /></Card>
    {open === 'details' && <EditDetails r={r} onClose={close} onDone={q.reload} />}{open === 'notes' && <EditNotes r={r} onClose={close} onDone={q.reload} />}{open === 'schedule' && <Schedule r={r} onClose={close} onDone={q.reload} />}
    {(open === 'deprecate' || open === 'withdraw') && <TakeBack r={r} kind={open} onClose={close} onDone={q.reload} />}{dialog}
  </>
}
function Installer({ r, manage, onDone, confirm, canConfirm }: { r: Release; manage: boolean; onDone: () => void; confirm: () => void; canConfirm: boolean }) {
  const [open, setOpen] = useState(false)
  return <Card title="Windows installer" actions={<>{canConfirm && <button className="btn btn-sm" onClick={confirm}>Confirm signature</button>}{manage && <button className="btn btn-sm" onClick={() => setOpen(true)}><Upload size={14} />{r.file_name ? 'Replace' : 'Upload'}</button>}</>}>
    {!r.file_name ? <Empty title="No installer yet">Upload the .exe made by the “Windows app” build. The server reads it, works out its checksum and checks both signatures.</Empty> : <KV items={[
      ['File', r.file_name], ['Size', fmtBytes(r.file_size)], ['Version inside the file', r.file_version ?? 'None'], ['SHA-256', <code className="small" style={{ overflowWrap: 'anywhere' }}>{r.sha256}</code>],
      ['Update signature', <Badge value={r.update_signature_ok ? 'verified' : 'failed'} label={r.update_signature_ok ? 'Matches the RADX key' : 'Missing or wrong'} />], ['Windows signature', <><Signature r={r} />{r.signature_subject && <div className="small muted">{r.signature_subject}</div>}</>],
      ...(r.signature_confirmed_at ? [['Confirmed on Windows', `${fmtDate(r.signature_confirmed_at, true)}${r.confirmed_by_email ? ` by ${r.confirmed_by_email}` : ''}`] as [string, string]] : []), ['Checked by the server', fmtDate(r.file_verified_at, true)]]} />}
    {open && <UploadInstaller r={r} onClose={() => setOpen(false)} onDone={onDone} />}
  </Card>
}
function UploadInstaller({ r, onClose, onDone }: { r: Release; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null); const [sig, setSig] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState('')
  const go = async () => {
    setErr(''); if (!file) return setErr('Choose the .exe installer.'); if (!/\.exe$/i.test(file.name)) return setErr('Only a Windows .exe installer can be uploaded.'); if (file.size > 50 * 1048576) return setErr('The installer is larger than 50 MB, the storage limit.')
    try {
      setBusy('Preparing…'); const t = await api<{ path: string; url: string }>('releases.upload_url', { release_id: r.id })
      await putFile(t.url, file, 'application/vnd.microsoft.portable-executable', (p) => setBusy(p < 100 ? `Uploading ${p}%` : 'Checking the file…'))
      setBusy('Checking the file…'); await api('releases.verify', { release_id: r.id, path: t.path, update_signature: sig.trim() }); toast('Installer checked and saved'); onDone(); onClose()
    } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed.') } finally { setBusy('') }
  }
  return <Modal title={`Installer for ${r.version}`} onClose={() => !busy && onClose()}><div className="stack">
    <Field label="Installer (.exe)" hint="Up to 50 MB. The version inside the file must match."><input type="file" accept=".exe" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
    <Field label="Update signature (.sig)" hint="The small file next to the installer in the build result. Installed apps refuse an update without it."><input type="file" accept=".sig" onChange={async (e) => setSig((await e.target.files?.[0]?.text()) ?? '')} /></Field>
    {err && <div className="alert alert-error" role="alert">{err}</div>}
    <div className="row-end"><span className="muted" aria-live="polite">{busy}</span><button className="btn" disabled={!!busy} onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!!busy} onClick={go}>Upload and check</button></div></div></Modal>
}
function EditDetails({ r, onClose, onDone }: { r: Release; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ summary: r.summary, min_windows: r.min_windows, tested_windows: r.tested_windows, is_mandatory: r.is_mandatory, mandatory_reason: r.mandatory_reason ?? 'security' })
  return <ActionDialog title={`Details of ${r.version}`} confirmLabel="Save" onClose={onClose} onConfirm={async (reason) => { const { mandatory_reason, ...rest } = f; await act('update', { id: r.id, ...rest, ...(f.is_mandatory ? { mandatory_reason } : {}) }, reason); toast('Details saved'); onDone() }}>
    <Field label="Summary"><textarea rows={2} maxLength={600} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
    <Field label="Minimum Windows version" hint="For example: Windows 10, 64-bit"><input value={f.min_windows} maxLength={120} onChange={(e) => setF({ ...f, min_windows: e.target.value })} /></Field>
    <Field label="Tested on" hint="Only list versions it was really tested on."><input value={f.tested_windows} maxLength={300} onChange={(e) => setF({ ...f, tested_windows: e.target.value })} /></Field>
    <label className="check"><input type="checkbox" checked={f.is_mandatory} onChange={(e) => setF({ ...f, is_mandatory: e.target.checked })} /> Required update: older apps must install it to continue</label>
    {f.is_mandatory && <Field label="Why is it required?" hint="Only for a confirmed security or compatibility problem."><select value={f.mandatory_reason} onChange={(e) => setF({ ...f, mandatory_reason: e.target.value })}><option value="security">Security</option><option value="compatibility">Compatibility</option></select></Field>}
  </ActionDialog>
}
function Schedule({ r, onClose, onDone }: { r: Release; onClose: () => void; onDone: () => void }) {
  const [at, setAt] = useState('')
  return <ActionDialog title={`Schedule ${r.version}`} description="It is published by itself at this time, if every check still passes." confirmLabel="Schedule" onClose={onClose} onConfirm={async (reason) => { if (!at) throw new Error('Choose a date and time.'); await act('schedule', { id: r.id, scheduled_for: `${at}:00+05:30` }, reason); toast('Release scheduled'); onDone() }}>
    <Field label="Date and time (India)"><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field></ActionDialog>
}
function TakeBack({ r, kind, onClose, onDone }: { r: Release; kind: 'deprecate' | 'withdraw'; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(''); const [unsafe, setUnsafe] = useState(false); const w = kind === 'withdraw'
  return <ActionDialog title={w ? `Withdraw ${r.version}?` : `Deprecate ${r.version}?`} danger={w} confirmText={w ? r.version : undefined} confirmLabel={w ? 'Withdraw' : 'Deprecate'} onClose={onClose}
    description={w ? 'Nobody can download it any more. The website and the update check fall back to the newest remaining version. Apps that already have it are told.' : 'It stays downloadable under previous versions, but is no longer offered as the latest.'}
    onConfirm={async (reason) => { await act(kind, { id: r.id, status_note: note, ...(w ? { is_unsafe: unsafe } : {}) }, reason); toast(w ? `${r.version} is withdrawn` : `${r.version} is deprecated`); onDone() }}>
    <Field label="Message for users" hint="Shown publicly next to this version."><textarea rows={2} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    {w && <label className="check"><input type="checkbox" checked={unsafe} onChange={(e) => setUnsafe(e.target.checked)} /> This version is unsafe. It can never be restored.</label>}
  </ActionDialog>
}

// ---- Release Notes --------------------------------------------------------------------------------------------------
function NotesView({ notes }: { notes: Note_[] }) {
  if (!notes.length) return <p className="muted">No notes yet.</p>
  return <>{CATEGORIES.filter(([c]) => notes.some((n) => n.category === c)).map(([c, label]) => <div key={c}><h3>{label}</h3><ul>{notes.filter((n) => n.category === c).map((n, i) => <li key={i}>{n.body}</li>)}</ul></div>)}</>
}
function EditNotes({ r, onClose, onDone }: { r: Release; onClose: () => void; onDone: () => void }) {
  const [list, setList] = useState<Note_[]>(r.notes.length ? r.notes.map(({ category, body }) => ({ category, body })) : [{ category: 'features', body: '' }])
  const set = (i: number, n: Partial<Note_>) => setList(list.map((x, j) => (j === i ? { ...x, ...n } : x)))
  return <ActionDialog title={`Release notes for ${r.version}`} description="Write what changed for the person using the app." confirmLabel="Save notes" onClose={onClose} onConfirm={async (reason) => { await act('notes', { id: r.id, notes: list.filter((n) => n.body.trim()) }, reason); toast('Notes saved'); onDone() }}>
    {list.map((n, i) => <div className="note-row" key={i}><select aria-label="Category" value={n.category} onChange={(e) => set(i, { category: e.target.value })}>{CATEGORIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
      <textarea aria-label="Note" rows={2} maxLength={600} value={n.body} onChange={(e) => set(i, { body: e.target.value })} />
      <button type="button" className="icon-btn" aria-label="Move up" disabled={!i} onClick={() => { const c = [...list]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; setList(c) }}><ArrowUp size={15} /></button><button type="button" className="icon-btn" aria-label="Move down" disabled={i === list.length - 1} onClick={() => { const c = [...list]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; setList(c) }}><ArrowDown size={15} /></button>
      <button type="button" className="icon-btn" aria-label="Remove note" onClick={() => setList(list.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div>)}
    <button type="button" className="btn btn-sm" onClick={() => setList([...list, { category: list[list.length - 1]?.category ?? 'features', body: '' }])}><Plus size={14} />Add a note</button>
  </ActionDialog>
}
export function Notes() {
  const q = useReleases(); const [pick, setPick] = useState(''); const [edit, setEdit] = useState(false); const d = q.data; if (!d) return <State q={q} />
  const r = d.releases.find((x) => x.id === pick) ?? d.releases[0]
  return <><PageHeader title="Release Notes" description="What changed in each version. The website shows notes of public versions only." /><OnlyOwner d={d} />
    {!r ? <Empty title="No versions yet">Create a version first, then write its notes.</Empty> : <Card title={<span className="chips">{r.version}<StatusBadge r={r} /></span>} actions={<><select aria-label="Version" value={r.id} onChange={(e) => setPick(e.target.value)}>{d.releases.map((x) => <option key={x.id} value={x.id}>{x.version} ({x.status})</option>)}</select>{d.can_manage && r.status !== 'withdrawn' && <button className="btn btn-sm" onClick={() => setEdit(true)}>Edit</button>}</>}><NotesView notes={r.notes} /></Card>}
    {edit && r && <EditNotes r={r} onClose={() => setEdit(false)} onDone={q.reload} />}</>
}

// ---- Download Management --------------------------------------------------------------------------------------------
export function Downloads() {
  const q = useReleases(); const d = q.data; if (!d) return <State q={q} />
  const stable = d.releases.find((r) => r.channel === 'stable' && r.is_latest)
  return <><PageHeader title="Download Management" description="The installer files and what the public website hands out now. Files are private: every download goes through the server, which checks the version first." /><OnlyOwner d={d} />
    <Card title="Offered now">{d.channels.map((c) => { const r = d.releases.find((x) => x.channel === c.code && x.is_latest); return <div className="limit-row" key={c.code}><div><strong>{c.name}</strong><div className="small muted">{c.code === 'stable' ? 'The main download button' : c.is_public ? 'Listed on the website, marked as a test version' : 'Testers with a code only'}</div></div>
      <div>{r ? <Link to={`/website/versions/${r.id}`}>{r.version}, {fmtBytes(r.file_size)}</Link> : <span className="muted">{c.code === 'stable' ? 'Nothing. The website says the first official release is being prepared.' : 'Nothing published'}</span>}</div></div> })}</Card>
    {!stable && <Note tone="warn">There is no Stable download. A Stable release needs an installer signed with a Windows publisher certificate, and your confirmation that Windows accepts it.</Note>}
    <Card title="Installer files"><DataTable rows={d.releases} searchKeys={['version', 'file_name', 'sha256']} exportName="installers" empty="No versions yet." columns={[
      { key: 'version', label: 'Version', render: (r) => <Link to={`/website/versions/${r.id}`}>{r.version}</Link> }, { key: 'status', label: 'Status', render: (r) => <StatusBadge r={r} /> }, { key: 'file_name', label: 'File' }, { key: 'file_size', label: 'Size', render: (r) => fmtBytes(r.file_size), sort: (r) => r.file_size ?? 0 },
      { key: 'sha256', label: 'SHA-256', render: (r) => (r.sha256 ? <code title={r.sha256}>{r.sha256.slice(0, 16)}…</code> : '—') }, { key: 'update_signature_ok', label: 'Update signature', render: (r) => (r.file_name ? <Badge value={r.update_signature_ok ? 'verified' : 'failed'} label={r.update_signature_ok ? 'Good' : 'Missing or wrong'} /> : '—') },
      { key: 'signature_status', label: 'Windows signature', render: (r) => <Signature r={r} /> }, { key: 'downloads', label: 'Downloads', align: 'right', render: (r) => fmtNum(r.downloads), sort: (r) => r.downloads }]} /></Card></>
}

// ---- Release Channels ----------------------------------------------------------------------------------------------
export function Channels() {
  const q = useReleases(); const [ask, dialog] = useAsk(); const [edit, setEdit] = useState<Channel | null>(null); const [tester, setTester] = useState(false); const [code, setCode] = useState(''); const d = q.data; if (!d) return <State q={q} />
  return <><PageHeader title="Release Channels" description="Stable is the public default. Beta and Alpha never replace it." /><OnlyOwner d={d} />
    <Card title="Channels">{d.channels.map((c) => <div className="limit-row" key={c.code}><div style={{ flex: '1 1 300px' }}><strong>{c.name}</strong> <Badge value={c.is_public ? 'active' : 'disabled'} label={c.is_public ? 'On the website' : 'Testers only'} /><div className="small muted">{c.description}</div></div>{d.can_manage && <button className="btn btn-sm" onClick={() => setEdit(c)}>Edit</button>}</div>)}</Card>
    <Card title="Testers" subtitle="A tester enters the code in the app (on its About screen) to receive test versions. A code works for every RADX product." actions={d.can_manage && <button className="btn btn-sm" onClick={() => setTester(true)}><Plus size={14} />Add tester</button>}><DataTable rows={d.testers} empty="No testers yet." columns={[
      { key: 'label', label: 'Tester' }, { key: 'channel', label: 'Channel', render: (t) => <ChannelChip code={t.channel} /> }, { key: 'is_active', label: 'Access', render: (t) => <Badge value={t.is_active ? 'active' : 'disabled'} label={t.is_active ? 'On' : 'Off'} /> }, { key: 'created_at', label: 'Added', render: (t) => fmtDate(t.created_at) },
      { key: 'id', label: '', align: 'right', render: (t) => d.can_manage && <button className="btn btn-sm" onClick={() => ask({ title: `${t.is_active ? 'Stop' : 'Allow'} test versions for ${t.label}?`, confirmLabel: t.is_active ? 'Stop' : 'Allow', run: async (r) => { await act('tester_set', { id: t.id, is_active: !t.is_active }, r); toast('Tester updated'); q.reload() } })}>{t.is_active ? 'Stop' : 'Allow'}</button> }]} /></Card>
    {edit && <EditChannel c={edit} onClose={() => setEdit(null)} onDone={q.reload} />}{tester && <AddTester onClose={() => setTester(false)} onDone={(c) => { setCode(c); q.reload() }} />}
    {code && <Modal title="Tester code" onClose={() => setCode('')}><div className="stack"><p>Give this code to the tester. It is shown only now.</p><code className="secret">{code}</code><div className="row-end"><button className="btn btn-primary" onClick={() => setCode('')}>I saved it</button></div></div></Modal>}{dialog}</>
}
function EditChannel({ c, onClose, onDone }: { c: Channel; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ description: c.description, is_public: c.is_public })
  return <ActionDialog title={`${c.name} channel`} confirmLabel="Save" onClose={onClose} onConfirm={async (r) => { await act('channel', { code: c.code, ...f }, r); toast('Channel saved'); onDone() }}>
    <Field label="Description on the website"><textarea rows={3} maxLength={400} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    <label className="check"><input type="checkbox" disabled={c.code === 'stable'} checked={f.is_public} onChange={(e) => setF({ ...f, is_public: e.target.checked })} /> List this channel on the public website</label></ActionDialog>
}
function AddTester({ onClose, onDone }: { onClose: () => void; onDone: (code: string) => void }) {
  const [f, setF] = useState({ label: '', channel: 'beta' })
  return <ActionDialog title="Add tester" confirmLabel="Create code" onClose={onClose} onConfirm={async (r) => { const x = await act('tester_add', f, r) as { code: string }; onDone(x.code) }}>
    <Field label="Name" hint="A school or a person, so you know whose code it is."><input value={f.label} maxLength={80} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
    <Field label="Channel"><select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}><option value="beta">Beta</option><option value="alpha">Alpha</option></select></Field></ActionDialog>
}

// ---- Download Analytics ---------------------------------------------------------------------------------------------
const REASONS: Record<string, string> = { no_stable_release: 'No Stable version was published', not_found: 'Version not available', withdrawn: 'Withdrawn version', storage_error: 'Storage did not answer' }
export function Analytics() {
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() }); const { data: a, error, reload } = useApi<any>('releases.analytics', { p_from: range.from, p_to: range.to })
  if (error) return <ErrorState error={error} retry={reload} />
  if (!a) return <PageLoading />
  const top = a.by_version[0]; const versions: string[] = a.active_versions.slice(0, 3).map((v: any) => v.version)
  const days: string[] = [...new Set<string>(a.adoption.map((x: any) => x.day))]; const adoption = days.map((day) => ({ day, ...Object.fromEntries(versions.map((v) => [v, a.adoption.find((x: any) => x.day === day && x.version === v)?.installs ?? 0])) }))
  const installs = a.active_versions.reduce((n: number, v: any) => n + Number(v.installs), 0)
  return <><PageHeader title="Download Analytics" description="Daily totals only. No names, addresses or device details are stored." actions={<DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />} />
    <div className="kpis"><Kpi label="Downloads in this period" value={fmtNum(a.total)} hint={`${fmtNum(a.total_all_time)} since the start`} /><Kpi label="Most downloaded" value={top?.version ?? '—'} hint={top ? `${fmtNum(top.total)} downloads` : 'No downloads yet'} />
      <Kpi label="Failed requests" value={fmtNum(a.failed)} tone={a.failed > 0 ? 'warn' : undefined} /><Kpi label="Apps checking for updates" value={fmtNum(installs)} hint={a.active_day ? `On ${fmtDate(a.active_day)}` : 'No app has checked yet'} /></div>
    <Card title="Downloads by day"><Chart data={a.by_day} x="day" kind="bar" series={[{ key: 'website', label: 'Website' }, { key: 'app', label: 'In-app update' }]} emptyLabel="No downloads in this period." /></Card>
    <div className="grid-2"><Card title="By version"><BarList items={a.by_version.map((v: any) => ({ label: v.version, value: Number(v.total) }))} empty="No downloads yet." /></Card><Card title="By channel"><BarList items={a.by_channel.map((v: any) => ({ label: title(v.channel), value: Number(v.total) }))} empty="No downloads yet." /></Card></div>
    <Card title="Which versions schools use" subtitle="Counted once a day when an installed app checks for updates."><Chart data={adoption} x="day" series={versions.map((v) => ({ key: v, label: v }))} emptyLabel="No installed app has checked for updates in this period." /></Card>
    <Card title="Failed requests"><DataTable rows={a.failures} empty="None in this period." columns={[{ key: 'reason', label: 'Reason', render: (f) => REASONS[f.reason] ?? title(f.reason) }, { key: 'version', label: 'Version', render: (f) => f.version || '—' }, { key: 'total', label: 'Requests', align: 'right', render: (f) => fmtNum(f.total) }]} /></Card></>
}

// ---- Release History ------------------------------------------------------------------------------------------------
export function History() {
  const q = useReleases(); const d = q.data; if (!d) return <State q={q} />
  return <><PageHeader title="Release History" description="Every change to a version, channel or tester, from the audit log. It cannot be edited." />
    <Card><DataTable rows={d.history} searchKeys={['admin', 'action', 'version', 'reason']} exportName="release-history" empty="Nothing has happened yet." columns={[{ key: 'at', label: 'When', render: (h) => fmtDate(h.at, true) }, { key: 'action', label: 'Action', render: (h) => title(h.action.replace('release.', '')) }, { key: 'version', label: 'Version' }, { key: 'admin', label: 'By' }, { key: 'reason', label: 'Reason' }, { key: 'outcome', label: 'Result', render: (h) => <Badge value={h.outcome} /> }]} /></Card></>
}
