'use client'
import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'

type Item = { title: string; text: string; image?: string | null }
/** Capabilities next to one window: the picture and the colour of the band follow the text you are reading. */
export function Story({ items }: { items: Item[] }) {
  const [at, setAt] = useState(0); const refs = useRef<(HTMLLIElement | null)[]>([])
  useEffect(() => {
    const o = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setAt(Number((e.target as HTMLElement).dataset.i)) }), { rootMargin: '-45% 0px -45% 0px' })
    refs.current.forEach((r) => r && o.observe(r)); return () => o.disconnect()
  }, [])
  const pic = (x: Item, sizes: string) => x.image && <Image className="shot" src={x.image} alt="" width={1440} height={900} sizes={sizes} />
  return <div className={`story s${at % 4}`}><div className="wrap"><ol>{items.map((x, i) => <li key={x.title} data-i={i} ref={(r) => { refs.current[i] = r }}><h3>{x.title}</h3><p>{x.text}</p><div className="story-inline">{pic(x, '100vw')}</div></li>)}</ol>
    <div className="story-stage" aria-hidden="true">{items.map((x, i) => <div key={x.title} className={i === at ? 'on' : ''}>{pic(x, '760px')}</div>)}</div></div></div>
}
