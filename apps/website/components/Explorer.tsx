'use client'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import type { Feature } from '@/lib/content'

const STATUS: Record<string, string> = { available: 'Available', beta: 'Beta', coming_soon: 'Coming soon' }
/** Every area of the product. All texts are in the page, so it also works for search engines and with links like #timetable. */
export function Explorer({ features, name }: { features: Feature[]; name: string }) {
  const [at, setAt] = useState(features[0]?.key)
  useEffect(() => { const f = () => { const k = location.hash.slice(1); if (features.some((x) => x.key === k)) { setAt(k); document.getElementById('explore')?.scrollIntoView() } }; f(); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f) }, [features])
  const key = (e: React.KeyboardEvent) => {
    const i = features.findIndex((x) => x.key === at); const n = ['ArrowDown', 'ArrowRight'].includes(e.key) ? i + 1 : ['ArrowUp', 'ArrowLeft'].includes(e.key) ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? features.length - 1 : -9
    if (n === -9) return; e.preventDefault(); const f = features[(n + features.length) % features.length]; setAt(f.key); document.getElementById(`tab-${f.key}`)?.focus()
  }
  return <div className="explorer"><div role="tablist" aria-label={`Areas of ${name}`} aria-orientation="vertical" onKeyDown={key}>{features.map((f) => <button key={f.key} id={`tab-${f.key}`} role="tab" aria-selected={f.key === at} aria-controls={`panel-${f.key}`} tabIndex={f.key === at ? 0 : -1} onClick={() => { setAt(f.key); history.replaceState(null, '', `#${f.key}`) }}>{f.title}{f.status !== 'available' && <small>{STATUS[f.status] ?? STATUS.coming_soon}</small>}</button>)}</div>
    {features.map((f) => <section key={f.key} id={`panel-${f.key}`} role="tabpanel" aria-labelledby={`tab-${f.key}`} hidden={f.key !== at}>
      <p className={`tag tag-${f.status}`}>{STATUS[f.status] ?? STATUS.coming_soon}</p><h3>{f.title}</h3><p className="lead">{f.description}</p>{!!f.points?.length && <ul className="ticks">{f.points.map((p) => <li key={p}>{p}</li>)}</ul>}
      {f.image && <Image className="shot" src={f.image} alt={`${f.title} in ${name}`} width={1440} height={900} sizes="(max-width: 900px) 100vw, 760px" />}</section>)}</div>
}
