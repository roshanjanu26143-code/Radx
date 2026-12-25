import { useEffect, useRef, useState } from 'react'
import { ImageUp } from 'lucide-react'

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
type DetectorClass = { new(o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> }

/** Reads a QR code with the browser's own reader, or with a small bundled one where the browser has none (iPhone). */
async function makeReader(): Promise<(source: HTMLVideoElement | ImageBitmap, w: number, h: number) => Promise<string | null>> {
  const Native = (window as { BarcodeDetector?: DetectorClass }).BarcodeDetector
  if (Native && (await Native.getSupportedFormats().catch(() => [] as string[])).includes('qr_code')) { const d = new Native({ formats: ['qr_code'] }); return async (s: CanvasImageSource) => (await d.detect(s))[0]?.rawValue || null }
  const { default: jsQR } = await import('jsqr'), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true })!
  return async (s, w, h) => { const k = Math.min(1, 900 / Math.max(w, h)); canvas.width = w * k; canvas.height = h * k; ctx.drawImage(s, 0, 0, canvas.width, canvas.height); const i = ctx.getImageData(0, 0, canvas.width, canvas.height); return jsQR(i.data, i.width, i.height)?.data || null }
}

/** `onRead` returns a message when the code is not the expected one, so that scanning goes on. `say` translates the words of this part. */
export default function Scanner({ onRead, say = s => s }: { onRead: (text: string) => string | void; say?: (text: string) => string }) {
  const video = useRef<HTMLVideoElement>(null), read = useRef(onRead), [problem, setProblem] = useState(''), [wrong, setWrong] = useState('')
  read.current = onRead
  useEffect(() => {
    let live = true, stream: MediaStream | null = null, timer = 0
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('none')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } })
        const v = video.current
        if (!live || !v) { stream.getTracks().forEach(t => t.stop()); return }
        v.srcObject = stream; await v.play()
        const reader = await makeReader()
        const look = async () => {
          if (!live) return
          const text = v.videoWidth ? await reader(v, v.videoWidth, v.videoHeight).catch(() => null) : null
          if (text && live) { const no = read.current(text); if (!no) return; setWrong(no) }
          timer = window.setTimeout(look, 180)
        }
        void look()
      } catch (e) { if (live) setProblem((e as Error).name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this site in the browser settings, or choose a picture of the code.' : 'No camera can be used here. Choose a picture of the code.') }
    })()
    return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [])
  const file = async (f?: File) => {
    if (!f) return
    try { const b = await createImageBitmap(f), text = await (await makeReader())(b, b.width, b.height); setWrong(text ? read.current(text) || '' : 'No QR code was found in this picture.') } catch { setWrong('This picture cannot be read.') }
  }
  return <div className="stack-s">
    <div className="scan">{problem ? <p>{say(problem)}</p> : <><video ref={video} muted playsInline aria-label={say('Camera view')}/><span className="frame" aria-hidden/></>}</div>
    <p className="small" role="status" style={{ color: wrong ? 'var(--bad)' : 'var(--soft)' }}>{say(wrong) || (problem ? '' : say('Hold the phone so that the code fills the frame.'))}</p>
    <label className="text-btn row" style={{ cursor: 'pointer' }}><ImageUp size={20} aria-hidden/>{say('Choose a picture instead')}<input className="sr" type="file" accept="image/*" onChange={e => { void file(e.target.files?.[0]); e.target.value = '' }}/></label>
  </div>
}
