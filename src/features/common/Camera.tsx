import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, RotateCcw, SwitchCamera, X } from 'lucide-react'
import './common.css'

/** Takes one picture with the device camera. The camera is only on while this dialog is open. */
export default function CameraDialog({ title, facing = 'user', onCapture, onClose }: { title: string; facing?: 'user' | 'environment'; onCapture: (photo: Blob) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), [side, setSide] = useState(facing), [error, setError] = useState(''), [ready, setReady] = useState(false), [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    let stream: MediaStream | null = null, live = true
    setReady(false); setError('')
    if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot use the camera. Choose a picture instead.'); return }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: side, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false }).then(s => {
      if (!live) { s.getTracks().forEach(t => t.stop()); return }
      stream = s
      if (video.current) { video.current.srcObject = s; void video.current.play().catch(() => undefined) }
    }).catch((e: DOMException) => { if (live) setError(e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera for this site in your browser, then try again.' : e.name === 'NotFoundError' ? 'No camera was found on this device.' : 'The camera could not be started. Another app may be using it.') })
    return () => { live = false; stream?.getTracks().forEach(t => t.stop()) }
  }, [side])
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url) }, [shot])
  const close = useCallback(() => onClose(), [onClose])
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close() } }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key) }, [close])
  const take = () => {
    const v = video.current; if (!v?.videoWidth) return
    const canvas = document.createElement('canvas'); canvas.width = v.videoWidth; canvas.height = v.videoHeight
    canvas.getContext('2d')!.drawImage(v, 0, 0)
    canvas.toBlob(blob => { if (blob) setShot({ blob, url: URL.createObjectURL(blob) }) }, 'image/jpeg', .9)
  }
  return createPortal(<div className="cam-back" onMouseDown={e => { if (e.target === e.currentTarget) close() }}><section className="cam" role="dialog" aria-modal="true" aria-label={title}>
    <header><b>{title}</b><button type="button" className="fp-close" aria-label="Close camera" onClick={close}><X size={18}/></button></header>
    <div className="cam-view">{error ? <p role="alert">{error}</p> : <><video ref={video} muted playsInline onLoadedData={() => setReady(true)} hidden={!!shot}/>{shot && <img src={shot.url} alt="Picture just taken"/>}</>}</div>
    <footer>{shot ? <><button type="button" className="secondary-action" onClick={() => setShot(null)}><RotateCcw size={15}/> Take again</button><button type="button" className="primary-action" onClick={() => onCapture(shot.blob)}>Use this picture</button></>
      : <><button type="button" className="secondary-action" onClick={() => setSide(s => s === 'user' ? 'environment' : 'user')}><SwitchCamera size={15}/> Switch camera</button><button type="button" className="primary-action" disabled={!ready || !!error} onClick={take}><Camera size={15}/> Take picture</button></>}</footer>
  </section></div>, document.body)
}
