import type { CSSProperties } from 'react'
import { STACK } from './fonts'
import type { ReceiptLayout } from './layout'

/** One page of a receipt. Used for the preview, inside the printer animation and on the printed page. */
export default function ReceiptPaper({ layout, page = 0, label, style, className }: { layout: ReceiptLayout; page?: number; label?: string; style?: CSSProperties; className?: string }) {
  return <svg xmlns="http://www.w3.org/2000/svg" className={className} style={style} viewBox={`0 0 ${layout.w} ${layout.h}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} fontFamily={STACK} textRendering="geometricPrecision">
    <rect width={layout.w} height={layout.h} fill="#fff"/>
    {(layout.pages[page] || []).map((i, n) => i.k === 'text' ? <text key={n} x={i.x} y={i.y} fontSize={i.size} fontWeight={i.bold ? 700 : 400} fill={i.colour} textAnchor={i.align === 'left' ? 'start' : i.align === 'right' ? 'end' : 'middle'} style={{ fontKerning: 'none', whiteSpace: 'pre' }}>{i.text}</text>
      : i.k === 'rect' ? <rect key={n} x={i.x} y={i.y} width={i.w} height={i.h} fill={i.fill}/>
      : i.k === 'line' ? <line key={n} x1={i.x} x2={i.x + i.w} y1={i.y} y2={i.y} stroke={i.colour} strokeWidth={i.thick} strokeDasharray={i.dash ? '1 .8' : undefined}/>
      : <image key={n} href={i.src} x={i.x} y={i.y} width={i.w} height={i.h} preserveAspectRatio="xMidYMid meet"/>)}
  </svg>
}
