import { Fragment } from 'react'
import { notFound } from 'next/navigation'
import { Pricing } from '@/components/Pricing'
import { ProductNav } from '@/components/Products'
import { PageHead } from '@/components/ui'
import { findProduct, getSite, pageMeta, pricesOf } from '@/lib/content'
import { amount, rupees } from '@/lib/format'

type Props = { params: Promise<{ product: string }> }
export const generateStaticParams = async () => { const s = await getSite(); return s.products.filter((p) => pricesOf(s, p.slug)).map((p) => ({ product: p.slug })) }
export async function generateMetadata({ params }: Props) { const p = findProduct(await getSite(), (await params).product); return p ? pageMeta('', `/${p.slug}/pricing`, `${p.name} prices | RADX`, { fallbackDescription: `Plans and prices of ${p.name}, and what is in each plan.` }) : {} }
const Tick = () => <><svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" strokeWidth="2.800" aria-hidden="true"><path d="M1 7l5.500 5.500L17 1" /></svg><span className="sr">Included</span></>

/** All plans side by side: prices, limits and every feature. */
export default async function Prices({ params }: Props) {
  const s = await getSite(); const p = findProduct(s, (await params).product); const list = p && pricesOf(s, p.slug); if (!p || !list) notFound()
  const c = s.pages[p.slug]?.content.subscription; const plans = list.plans
  // A feature that no plan has yet is not for sale, so it is left out.
  const modules = list.modules.map((m) => ({ ...m, features: m.features.filter((f) => plans.some((x) => x.features?.[f.key])) })).filter((m) => m.features.length)
  return <><PageHead title={c?.title || `${p.name} prices`} lead={`What ${p.name} costs and what is in each plan.`} /><ProductNav product={p} at="pricing" />
    <section className="prices"><div className="wrap section"><h2>Plans</h2><Pricing list={list} /></div></section>
    <section className="wrap section"><h2>Compare every feature</h2><div className="matrix-wrap" tabIndex={0} role="region" aria-label="Comparison of all plans"><table className="matrix" style={{ '--plans': plans.length } as React.CSSProperties}><thead><tr><th scope="col"><span className="sr">Feature</span></th>{plans.map((x) => <th key={x.code} scope="col" className={x.recommended ? 'pick' : ''}>{x.name}</th>)}</tr></thead><tbody>
      <tr className="group"><th scope="rowgroup" colSpan={plans.length + 1}>Limits</th></tr>{list.limits.filter((l) => !l.planned && l.key !== 'ai_tokens_month' && plans.some((x) => l.key in (x.limits ?? {}))).map((l) => <tr key={l.key}><th scope="row">{l.name}</th>{plans.map((x) => <td key={x.code} className={x.recommended ? 'pick' : ''}>{x.prices.length ? amount(l.unit, x.limits?.[l.key]) : 'Agreed with you'}</td>)}</tr>)}
      {modules.map((m) => <Fragment key={m.key}><tr className="group"><th scope="rowgroup" colSpan={plans.length + 1}>{m.name}</th></tr>{m.features.map((f) => <tr key={f.key}><th scope="row">{f.name}<small>{f.planned ? `Planned, not in the app yet. ${f.description}` : f.description}</small></th>{plans.map((x) => <td key={x.code} className={x.recommended ? 'pick' : ''}>{!x.features?.[f.key] ? <span className="no">Not included</span> : f.planned ? 'Planned' : <Tick />}</td>)}</tr>)}</Fragment>)}</tbody></table></div></section>
    {list.addons.length > 0 && <section className="wrap section"><h2>Add more when you need it</h2><div className="extras">{list.addons.map((a) => <div key={a.code}><h3>{a.name}</h3><p>{a.description}</p>{!!a.eligible_plan_codes?.length && <p className="fine">For {plans.filter((x) => a.eligible_plan_codes.includes(x.code)).map((x) => x.name).join(', ')}</p>}<b>{rupees(a.monthly_price_paise)} a month</b></div>)}</div></section>}
  </>
}
