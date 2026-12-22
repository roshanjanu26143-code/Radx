import { ImageResponse } from 'next/og'
import { getSite } from '@/lib/content'

export const revalidate = 60
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'RADX. Intelligent Technology. Simplified Management.'
export default async function Image() {
  const s = await getSite()
  return new ImageResponse(<div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#0e1217', color: '#fff' }}>
    <div style={{ display: 'flex', flexDirection: 'column', padding: '84px 80px 0', flexGrow: 1 }}><div style={{ fontSize: 150, fontWeight: 700, letterSpacing: -6 }}>{s.settings.company_name}</div><div style={{ fontSize: 46, color: '#c9d1db' }}>{s.settings.tagline}</div></div>
    {['#FFC971', '#FFB627', '#FF9505', '#E2711D', '#CC5803'].map((c, i) => <div key={c} style={{ height: 38, background: c, marginLeft: 560 - i * 140 }} />)}</div>, size)
}
