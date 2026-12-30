import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Features } from '@/components/Features'
import { Pricing } from '@/components/Pricing'
import { ProductNav } from '@/components/Products'
import { DownloadButton, InstallButton, InstallCard, ReleaseCard } from '@/components/Release'
import { Story } from '@/components/Story'
import { Arrow, Rings } from '@/components/ui'
import { findProduct, getSite, offerOf, pageMeta, pricesOf } from '@/lib/content'

type Props = { params: Promise<{ product: string }> }
export const generateStaticParams = async () => (await getSite()).products.map((p) => ({ product: p.slug }))
export async function generateMetadata({ params }: Props) { const { product } = await params; const p = findProduct(await getSite(), product); return p ? pageMeta(p.slug, `/${p.slug}`, `${p.name} | RADX`, { fallbackDescription: p.summary }) : {} }
/** A product without its own published texts still has a complete page, made from its summary and features. */
export default async function ProductPage({ params }: Props) {
  const s = await getSite(); const p = findProduct(s, (await params).product); if (!p) notFound()
  const c = s.pages[p.slug]?.content ?? {}; const prices = pricesOf(s, p.slug); const offer = offerOf(p); const empty = s.pages.download?.content.no_stable
  return <>
    <section className="product-hero g3"><Rings on={3} /><div className="wrap"><p className="hero-by">A product of <Link href="/">{s.settings.company_name}</Link></p><h1>{c.hero?.title || p.name}</h1><p className="lead">{c.hero?.lead || p.summary}</p><div className="actions">{p.features.length > 0 && <a className="btn" href="#features">See every feature<Arrow /></a>}{p.install ? <InstallButton p={p}>Install the app</InstallButton> : offer ? <DownloadButton product={p.slug} id={offer.id}>Download {offer.channel === 'stable' ? '' : 'Beta '}for Windows</DownloadButton> : null}</div></div></section>
    <ProductNav product={p} at="" />
    {c.overview?.title && <section className="wrap section"><h2 className="big"><b>{c.overview.title}.</b> {c.overview.body}</h2></section>}
    {!!c.capabilities?.length && <section><h2 className="sr">What {p.name} does</h2><Story items={c.capabilities} /></section>}
    {p.features.length > 0 && <section id="features" className="wrap section"><div className="split"><h2>{c.explorer?.title || 'What it does'}</h2><p className="lead">{c.explorer?.body}</p></div><Features features={p.features} name={p.name} /></section>}
    {prices && <section id="pricing" className="prices"><div className="wrap section"><div className="split"><h2>{c.subscription?.title || 'Prices'}</h2><p className="lead">{c.subscription?.body}</p></div><Pricing list={prices} compare={`/${p.slug}/pricing`} /></div></section>}
    {!!c.benefits?.length && <section className="wrap section"><h2>Why use {p.name}</h2><dl className="reasons">{c.benefits.map((b: any) => <div key={b.title}><dt>{b.title}</dt><dd>{b.text}</dd></div>)}</dl></section>}
    {c.security?.title && <section className="g1-band"><div className="wrap section split"><div><h2>{c.security.title}</h2><p className="lead">{c.security.body}</p></div><ul className="ticks">{(c.security.points ?? []).map((x: string) => <li key={x}>{x}</li>)}</ul></div></section>}
    <section className="wrap section">{p.install ? <InstallCard product={p} /> : offer ? <><h2>Latest release</h2><ReleaseCard r={offer} product={p} /></> : <div className="split"><h2>{empty?.title}</h2><div><p className="lead">{empty?.body}</p><p><Link className="more" href={`/${p.slug}/download`}>{p.name} downloads<Arrow /></Link></p></div></div>}</section>
  </>
}
