import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Eraser } from 'lucide-react'

/** A signature drawn by hand with a finger, pen or mouse. A typed name is never accepted in its place. */
export default function SignaturePad({ label, onChange }: { label: string; onChange: (png: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), last = useRef<{ x: number; y: number } | null>(null), drawn = useRef(0), [signed, setSigned] = useState(false)
  useEffect(() => { const c = canvas.current!, r = c.getBoundingClientRect(); c.width = Math.max(300, Math.round(r.width * 2)); c.height = Math.max(120, Math.round(r.height * 2)) }, [])
  const at = (e: PointerEvent<HTMLCanvasElement>) => { const c = canvas.current!, r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height } }
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return
    const p = at(e), g = canvas.current!.getContext('2d')!
    g.strokeStyle = '#111827'; g.lineWidth = 4.5; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke()
    drawn.current += Math.hypot(p.x - last.current.x, p.y - last.current.y); last.current = p
  }
  const stop = () => { if (!last.current) return; last.current = null; if (drawn.current > 80) { setSigned(true); onChange(picture(canvas.current!)) } }
  const clear = () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); drawn.current = 0; setSigned(false); onChange(null) }
  return <div className="fee-sign"><div><span>{label}</span>{signed && <button type="button" className="fp-link" onClick={clear}><Eraser size={13}/> Clear</button>}</div>
    <canvas ref={canvas} role="img" aria-label={label + (signed ? ', signed' : ', not signed yet')} onPointerDown={e => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* not every pointer can be captured */ } last.current = at(e) }} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}/>
    {!signed && <small>Sign here with a finger, pen or mouse</small>}</div>
}
/** The drawing cut to its ink, on white, always in the 3:1 shape that receipts print. */
function picture(source: HTMLCanvasElement) {
  const { width, height } = source, data = source.getContext('2d')!.getImageData(0, 0, width, height).data
  let x0 = width, y0 = height, x1 = 0, y1 = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const out = document.createElement('canvas'); out.width = 480; out.height = 160
  const g = out.getContext('2d')!, w = x1 - x0 + 12, h = y1 - y0 + 12, k = Math.min(480 / w, 160 / h)
  g.fillStyle = '#fff'; g.fillRect(0, 0, 480, 160); g.drawImage(source, x0 - 6, y0 - 6, w, h, 0, (160 - h * k) / 2, w * k, h * k)
  return out.toDataURL('image/png')
}
