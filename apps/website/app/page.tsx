import Link from 'next/link'
import { Fragment } from 'react'
import { ReleaseCard } from '@/components/Release'
import { Story } from '@/components/Story'
import { AppWindow, Arrow, Preparing, Strata, Windows } from '@/components/ui'
import { acadamix, getSite, pageMeta } from '@/lib/content'
import { rupees } from '@/lib/format'

export const generateMetadata = () => pageMeta('home', '/', 'RADX')
export default async function Home() {
  const s = await getSite(); const c = s.pages.home?.content; const p = acadamix(s); if (!c) return <Preparing />
  const plans = s.plans?.plans.filter((x) => x.prices.some((y) => y.interval === 'monthly')) ?? []
  return <>
    <section className="hero"><div className="wrap hero-text"><p className="hero-name">RADX</p><h1>{String(c.hero.title).split(' ').map((w, i) => <Fragment key={i}>{i > 0 && ' '}<span>{w}</span></Fragment>)}</h1><p className="lead">{c.hero.lead}</p>
      <div className="actions"><Link className="btn" href="/acadamix">Explore RADX Acadamix<Arrow /></Link><Link className="btn btn-quiet" href="/download"><Windows />Download for Windows</Link></div></div>
      <div className="hero-stage"><Strata />{c.hero.image && <div className="wrap"><AppWindow src={c.hero.image} dark={c.hero.image === '/screens/dashboard.webp' ? '/screens/dashboard-dark.webp' : undefined} alt={c.hero.image_alt ?? ''} priority /><p className="caption">RADX Acadamix with sample data</p></div>}</div></section>
    <section className="wrap section split"><h2>{c.overview.title}</h2><p className="lead">{c.overview.body}</p></section>
    <section className="wrap section"><h2 className="sr">What Acadamix does</h2><Story items={c.capabilities} /><p className="after"><Link className="more" href="/acadamix">See every area of Acadamix<Arrow /></Link></p></section>
    <section className="band"><div className="wrap section"><h2>Why schools use it</h2><dl className="benefits">{c.benefits.map((b: any) => <div key={b.title}><dt>{b.title}</dt><dd>{b.text}</dd></div>)}</dl></div></section>
    <section className="wrap section split"><div><h2>{c.security.title}</h2><p>{c.security.body}</p></div><ul className="ticks">{c.security.points.map((x: string) => <li key={x}>{x}</li>)}</ul></section>
    {plans.length > 0 && <section className="wrap section"><div className="split"><h2>{c.subscription.title}</h2><p className="lead">{c.subscription.body}</p></div>
      <div className="plans">{plans.map((x) => { const m = x.prices.find((y) => y.interval === 'monthly')!; return <article key={x.code} className={x.recommended ? 'pick' : ''}><h3>{x.name}{x.recommended && <small>Recommended</small>}</h3><p className="price">{rupees(m.net_paise)}<span> a month</span></p><p>{x.description}</p>{!!x.highlights?.length && <ul className="ticks">{x.highlights.slice(0, 4).map((h) => <li key={h}>{h}</li>)}</ul>}</article> })}</div></section>}
    <section className="wrap section">{p?.latest ? <><h2>Latest release</h2><ReleaseCard r={p.latest} name={p.name} /></> : <div className="split"><h2>{s.pages.download?.content.no_stable?.title}</h2><div><p className="lead">{s.pages.download?.content.no_stable?.body}</p><Link className="more" href="/download">Download centre<Arrow /></Link></div></div>}</section>
    <section className="closing"><Strata /><div className="wrap"><h2>{c.support.title}</h2><p className="lead">{c.support.body}</p><Link className="btn btn-ink" href="/support#contact">Contact support<Arrow /></Link></div></section>
  </>
}
