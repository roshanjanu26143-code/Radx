import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Explorer } from '@/components/Explorer'
import { ProductNav } from '@/components/Products'
import { ReleaseCard } from '@/components/Release'
import { Story } from '@/components/Story'
import { Arrow, Strata, Windows } from '@/components/ui'
import { findProduct, getSite, pageMeta, plansOf } from '@/lib/content'
import { rupees } from '@/lib/format'

type Props = { params: Promise<{ product: string }> }
export const generateStaticParams = async () => (await getSite()).products.map((p) => ({ product: p.slug }))
export async function generateMetadata({ params }: Props) { const { product } = await params; const p = findProduct(await getSite(), product); return p ? pageMeta(p.slug, `/${p.slug}`, `${p.name} | RADX`, { fallbackDescription: p.summary }) : {} }
/** A product without its own published texts still has a complete page, made from its summary and features. */
export default async function ProductPage({ params }: Props) {
  const s = await getSite(); const p = findProduct(s, (await params).product); if (!p) notFound()
  const c = s.pages[p.slug]?.content ?? {}; const plans = plansOf(s, p.slug); const empty = s.pages.download?.content.no_stable
  return <>
    <section className="hero hero-product"><div className="wrap hero-text"><p className="hero-by">A product of <Link href="/">{s.settings.company_name}</Link></p><h1>{c.hero?.title || p.name}</h1><p className="lead">{c.hero?.lead || p.summary}</p><div className="actions">{p.features.length > 0 && <a className="btn" href="#explore">See what it does<Arrow /></a>}<Link className="btn btn-quiet" href={`/${p.slug}/download`}><Windows />Download for Windows</Link></div></div><Strata /></section>
    <ProductNav product={p} at="" />
    {c.overview?.title && <section className="wrap section split"><h2>{c.overview.title}</h2><p className="lead">{c.overview.body}</p></section>}
    {!!c.capabilities?.length && <section className="wrap section"><h2 className="sr">What {p.name} does</h2><Story items={c.capabilities} /></section>}
    {p.features.length > 0 && <section id="explore" className="wrap section"><div className="split"><h2>{c.explorer?.title || 'What it does'}</h2><p className="lead">{c.explorer?.body}</p></div><Explorer features={p.features} name={p.name} /></section>}
    {!!c.benefits?.length && <section className="band"><div className="wrap section"><h2>Why use {p.name}</h2><dl className="benefits">{c.benefits.map((b: any) => <div key={b.title}><dt>{b.title}</dt><dd>{b.text}</dd></div>)}</dl></div></section>}
    {c.security?.title && <section className="wrap section split"><div><h2>{c.security.title}</h2><p>{c.security.body}</p></div><ul className="ticks">{(c.security.points ?? []).map((x: string) => <li key={x}>{x}</li>)}</ul></section>}
    {plans.length > 0 && <section className="wrap section"><div className="split"><h2>{c.subscription?.title || 'Plans'}</h2><p className="lead">{c.subscription?.body}</p></div>
      <div className="plans">{plans.map((x) => { const m = x.prices.find((y) => y.interval === 'monthly')!; return <article key={x.code} className={x.recommended ? 'pick' : ''}><h3>{x.name}{x.recommended && <small>Recommended</small>}</h3><p className="price">{rupees(m.net_paise)}<span> a month</span></p><p>{x.description}</p>{!!x.highlights?.length && <ul className="ticks">{x.highlights.slice(0, 4).map((h) => <li key={h}>{h}</li>)}</ul>}</article> })}</div></section>}
    <section className="wrap section">{p.latest ? <><h2>Latest release</h2><ReleaseCard r={p.latest} product={p} /></> : <div className="split"><h2>{empty?.title}</h2><div><p className="lead">{empty?.body}</p><Link className="more" href={`/${p.slug}/download`}>{p.name} downloads<Arrow /></Link></div></div>}</section>
  </>
}
