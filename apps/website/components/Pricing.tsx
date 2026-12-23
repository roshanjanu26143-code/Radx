'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { PriceList } from '@/lib/content'
import { amount, rupees } from '@/lib/format'
import { Arrow } from './ui'

/** The published plans. All numbers come from Subscription Management in RADX Control Center. */
export function Pricing({ list, compare }: { list: PriceList; compare?: string }) {
  const yearly = list.plans.some((p) => p.prices.some((x) => x.interval === 'yearly')); const [by, setBy] = useState('monthly')
  const shown = list.limits.filter((l) => !l.planned && ['students', 'staff_accounts', 'storage_bytes', 'ai_requests_month'].includes(l.key)); const t = list.trial?.enabled ? list.trial.plan : null
  return <>
    {yearly && <div className="period" role="group" aria-label="Pay for">{[['monthly', 'Pay by month'], ['yearly', 'Pay by year']].map(([k, label]) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>{label}</button>)}</div>}
    <div className="plans">{list.plans.map((p) => {
      const month = p.prices.find((x) => x.interval === 'monthly'), x = p.prices.find((y) => y.interval === by) ?? month, saved = month && x && x.months > 1 ? month.net_paise * x.months - x.net_paise : 0
      return <article key={p.code} className={p.recommended ? 'pick' : ''}><h3>{p.name}{p.recommended && <small>Recommended</small>}</h3>
        <p className={x ? 'price' : 'price talk'}>{x ? rupees(x.net_paise) : 'Let’s talk'}</p><p className="per">{x ? <>{x.months === 12 ? 'a year' : 'a month'}{saved > 0 && <>, {rupees(saved)} less than paying by month</>}</> : 'Price agreed with your school'}</p><p className="about">{p.description}</p>
        {x && <ul className="limits">{shown.map((l) => <li key={l.key}><span>{l.name}</span><b>{amount(l.unit, p.limits?.[l.key])}</b></li>)}</ul>}
        <Link className="btn" href="/support?about=plans#contact">{x ? `Ask for ${p.name}` : 'Contact us'}</Link></article> })}</div>
    {t && <div className="trial"><div><h3>{t.trial_days ? `Try it free for ${t.trial_days} days` : 'Try it free'}</h3><p>{t.description}{t.limits?.students ? ` Up to ${amount('count', t.limits.students)} students.` : ''}</p></div><Link className="btn btn-quiet" href="/support?about=plans#contact">Ask for a trial</Link></div>}
    <div className="price-foot"><p>{list.gst_enabled ? 'Prices are before GST. ' : ''}You pay once for the period you choose. Nothing is charged automatically. SMS and WhatsApp provider fees are separate.</p>{compare && <p><Link className="more" href={compare}>Compare every feature<Arrow /></Link></p>}</div>
  </>
}
