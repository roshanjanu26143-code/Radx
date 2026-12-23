import { ImageResponse } from 'next/og'
import { getSite } from '@/lib/content'

export const revalidate = 60
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'RADX. Intelligent Technology. Simplified Management.'
export default async function Image() {
  const s = await getSite()
  return new ImageResponse(<div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#ffb627', color: '#1f0e00' }}>
    <div style={{ display: 'flex', flexDirection: 'column', padding: '84px 80px 0', flexGrow: 1 }}><div style={{ fontSize: 150, fontWeight: 700, letterSpacing: -6 }}>{s.settings.company_name}</div><div style={{ fontSize: 46, color: '#1f0e00' }}>{s.settings.tagline}</div></div>
    {['#ffc971', '#ff9505', '#e2711d', '#cc5803'].map((c, i) => { const r = 460 - i * 110; return <div key={c} style={{ position: 'absolute', left: 860 - r, top: 630 - r, width: r * 2, height: r * 2, borderRadius: r, background: c }} /> })}</div>, size)
}
