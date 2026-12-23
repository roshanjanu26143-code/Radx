import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ConfirmDialog } from '../../components/AppUI'
import CameraDialog from '../common/Camera'

const BUCKET = 'school-person-photos', LIFE = 55 * 60_000
const links = new Map<string, { url: string; at: number }>()
let queue = new Map<string, ((url: string | null) => void)[]>(), timer = 0
/** Photos are private: each view uses a link that stops working after an hour. Requests made together are sent together. */
export function photoLink(path: string): Promise<string | null> {
  const known = links.get(path)
  if (known && Date.now() - known.at < LIFE) return Promise.resolve(known.url)
  return new Promise(done => {
    queue.set(path, [...(queue.get(path) || []), done])
    window.clearTimeout(timer)
    timer = window.setTimeout(async () => {
      const waiting = queue; queue = new Map()
      const { data } = await supabase.storage.from(BUCKET).createSignedUrls([...waiting.keys()], 3600).catch(() => ({ data: null }))
      for (const [p, all] of waiting) { const url = data?.find(d => d.path === p)?.signedUrl || null; if (url) links.set(p, { url, at: Date.now() }); all.forEach(f => f(url)) }
    }, 25)
  })
}
export function PersonPhoto({ name, path, size = 36 }: { name: string; path?: string | null; size?: number }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { let live = true; setUrl(null); if (path) void photoLink(path).then(u => { if (live) setUrl(u) }); return () => { live = false } }, [path])
  return <span className="pp" style={{ width: size, height: size, fontSize: Math.round(size * .4) }}>{url ? <img src={url} alt={'Photo of ' + name} loading="lazy" onError={() => setUrl(null)}/> : <span aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || '?'}</span>}</span>
}

/** Square, small and re-encoded, which also drops hidden details such as where the picture was taken. */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image(); img.src = url
    try { await img.decode() } catch { throw new Error('This file is not a picture that can be read. Use JPG, PNG or WebP.') }
    if (Math.min(img.naturalWidth, img.naturalHeight) < 120) throw new Error('This picture is too small. Use one at least 120 pixels wide.')
    const side = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(600, side), canvas = document.createElement('canvas')
    canvas.width = canvas.height = out
    const c = canvas.getContext('2d')!; c.fillStyle = '#fff'; c.fillRect(0, 0, out, out)
    c.drawImage(img, (img.naturalWidth - side) / 2, Math.max(0, (img.naturalHeight - side) * .35), side, side, 0, 0, out, out)
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .86))
    if (!blob) throw new Error('The picture could not be prepared.')
    return blob
  } finally { URL.revokeObjectURL(url) }
}
export async function savePhoto(schoolId: string, personId: string, photo: Blob | null): Promise<string | null> {
  const store = supabase.storage.from(BUCKET)
  let path: string | null = null
  if (photo) {
    path = schoolId + '/' + personId + '/' + crypto.randomUUID() + '.jpg'
    const { error } = await store.upload(path, photo, { contentType: 'image/jpeg', upsert: false })
    if (error) throw new Error('The photo could not be uploaded: ' + error.message)
  }
  const { data: old, error } = await supabase.rpc('set_person_photo', { p_school_id: schoolId, p_person_id: personId, p_path: path })
  if (error) { if (path) await store.remove([path]); throw new Error('The photo could not be saved: ' + error.message) }
  if (old && old !== path) { links.delete(old as string); await store.remove([old as string]) }
  return path
}

/** Pick or take a photo. Nothing is saved here; the caller decides when. */
export function PhotoPicker({ value, onChange, name, onError }: { value: Blob | null; onChange: (photo: Blob | null) => void; name: string; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null), [camera, setCamera] = useState(false), [url, setUrl] = useState('')
  useEffect(() => { if (!value) { setUrl(''); return } const u = URL.createObjectURL(value); setUrl(u); return () => URL.revokeObjectURL(u) }, [value])
  const use = (file?: Blob) => { setCamera(false); if (file) preparePhoto(file).then(onChange).catch(e => onError(e.message)) }
  return <div className="pp-edit">
    <span className="pp" style={{ width: 84, height: 84, fontSize: 30 }}>{url ? <img src={url} alt="Photo preview"/> : <span aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || <ImagePlus size={26}/>}</span>}</span>
    <div><p>{value ? 'Preview. The photo is saved together with the record.' : 'Add a clear photo of the face.'}</p><div className="pg-actions">
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={e => { use(e.target.files?.[0]); e.target.value = '' }}/>
      <button type="button" className="secondary-action" onClick={() => input.current?.click()}><ImagePlus size={15}/> {value ? 'Replace' : 'Upload photo'}</button>
      <button type="button" className="secondary-action" onClick={() => setCamera(true)}><Camera size={15}/> Use camera</button>
      {value && <button type="button" className="pg-view is-danger" onClick={() => onChange(null)}>Remove</button>}
    </div></div>
    {camera && <CameraDialog title="Take a photo" onClose={() => setCamera(false)} onCapture={use}/>}
  </div>
}
/** Photo of an existing person: preview before saving, replace, and remove after a confirmation. */
export function PhotoEditor({ schoolId, person, onSaved, notify }: { schoolId: string; person: { id: string; name: string; photo?: string | null }; onSaved: (path: string | null) => void; notify: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null), [camera, setCamera] = useState(false), [next, setNext] = useState<{ blob: Blob; url: string } | null>(null), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false)
  useEffect(() => () => { if (next) URL.revokeObjectURL(next.url) }, [next])
  const use = (file?: Blob) => { setCamera(false); if (file) preparePhoto(file).then(blob => setNext({ blob, url: URL.createObjectURL(blob) })).catch(e => notify('Photo not saved: ' + e.message)) }
  const store = async (blob: Blob | null) => {
    setBusy(true)
    try { onSaved(await savePhoto(schoolId, person.id, blob)); setNext(null); notify(blob ? 'Photo saved.' : 'Photo removed.') } catch (e) { notify(e instanceof Error ? e.message : 'The photo could not be saved.') } finally { setBusy(false); setAsking(false) }
  }
  return <div className="pp-edit">
    {next ? <span className="pp" style={{ width: 96, height: 96 }}><img src={next.url} alt="New photo preview"/></span> : <PersonPhoto name={person.name} path={person.photo} size={96}/>}
    <div>{next && <p>Preview. This photo is not saved yet.</p>}<div className="pg-actions">
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={e => { use(e.target.files?.[0]); e.target.value = '' }}/>
      {next ? <><button type="button" className="primary-action" disabled={busy} onClick={() => void store(next.blob)}>{busy ? 'Saving…' : 'Save photo'}</button><button type="button" className="secondary-action" disabled={busy} onClick={() => setNext(null)}>Cancel</button></>
        : <><button type="button" className="secondary-action" onClick={() => input.current?.click()}><ImagePlus size={15}/> {person.photo ? 'Replace photo' : 'Upload photo'}</button><button type="button" className="secondary-action" onClick={() => setCamera(true)}><Camera size={15}/> Use camera</button>
          {person.photo && <button type="button" className="pg-view is-danger" onClick={() => setAsking(true)}><Trash2 size={13}/> Remove</button>}</>}
    </div></div>
    {camera && <CameraDialog title={'Photo of ' + person.name} onClose={() => setCamera(false)} onCapture={use}/>}
    {asking && createPortal(<ConfirmDialog open title="Remove this photo?" message={'The photo of ' + person.name + ' will be deleted. The rest of the record stays.'} confirmLabel="Remove photo" onCancel={() => setAsking(false)} onConfirm={() => store(null)}/>, document.body)}
  </div>
}
