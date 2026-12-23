import Image from 'next/image'
import type { Feature } from '@/lib/content'
import { Compare } from './Compare'

const STATUS: Record<string, string> = { beta: 'Beta', coming_soon: 'Coming soon' }
const Text = ({ f }: { f: Feature }) => <>{f.status !== 'available' && <p className="tag">{STATUS[f.status] ?? STATUS.coming_soon}</p>}<h3>{f.title}</h3><p>{f.description}</p>{!!f.points?.length && <ul className="ticks">{f.points.map((x) => <li key={x}>{x}</li>)}</ul>}</>
/** Every feature of a product, nothing hidden behind a click. The ones with a picture come first; one with a second, dark picture shows both themes of the app. */
export function Features({ features, name }: { features: Feature[]; name: string }) {
  const both = features.filter((f) => f.image && f.image_dark), pictured = features.filter((f) => f.image && !f.image_dark), rest = features.filter((f) => !f.image)
  return <>
    {pictured.length > 0 && <div className="tiles">{pictured.map((f) => <article key={f.key} id={f.key} className="tile"><div><Text f={f} /></div><Image className="shot" src={f.image!} alt={`${f.title} in ${name}`} width={1440} height={900} sizes="(max-width: 900px) 130vw, 800px" /></article>)}</div>}
    {both.map((f) => <article key={f.key} id={f.key} className="compare-tile"><div><Text f={f} /></div><Compare light={f.image!} dark={f.image_dark!} name={name} /></article>)}
    {rest.length > 0 && <ul className="rest">{rest.map((f) => <li key={f.key} id={f.key}><Text f={f} /></li>)}</ul>}
  </>
}
