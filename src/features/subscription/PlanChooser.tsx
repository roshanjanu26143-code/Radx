import { useEffect, useState } from 'react'
import { loadPublicCatalog } from './FeatureGate'
import { amount, intervalLabel, money, perLabel, type Catalog } from './api'

/** Registration step 3: the free trial starts by itself; published plans are shown so the school knows what comes after. */
export default function PlanChooser({ onTrial }: { onTrial: (days: number | null) => void }) {
  const [c, setC] = useState<Catalog | null>(null), [failed, setFailed] = useState(false)
  useEffect(() => { loadPublicCatalog().then(x => { setC(x); onTrial(x.trial?.enabled ? x.trial.plan.trial_days : null) }).catch(() => setFailed(true)) }, [])
  if (failed) return <p className="plan-payment-note">Plans could not be loaded. You can finish now and see them later in Settings, Subscription &amp; Billing.</p>
  if (!c) return <p className="plan-payment-note" role="status">Loading plans…</p>
  const limits = (l: Record<string, number | null>) => c.limits.filter(x => ['students', 'storage_bytes'].includes(x.key) && x.key in l).map(x => `${amount(x.unit, l[x.key])} ${x.key === 'students' ? 'students' : 'storage'}`).join(', ')
  const trial = c.trial?.enabled ? c.trial.plan : null
  return <>
    <div className="plan-selection-grid">
      {trial && <div className="plan-option basic-plan chosen"><span className="plan-tag">{trial.trial_days} DAYS FREE</span><b>{trial.name}</b><strong>Starts today</strong><span>{trial.description} {limits(trial.limits)}.</span></div>}
      {c.plans.map(p => { const x = p.prices[0]; return <div key={p.code} className="plan-option">{p.recommended && <span className="plan-tag">RECOMMENDED</span>}<b>{p.name}</b><strong>{x ? `${money(x.net_paise, p.currency)} ${perLabel(x.interval, x.months) || intervalLabel(x.interval)}` : 'Price from RADX'}</strong><span>{p.description} {limits(p.limits)}.</span></div> })}
    </div>
    <p className="plan-payment-note">{trial ? 'No payment is needed now. Choose a paid plan any time in Settings, Subscription & Billing. Nothing is charged automatically.' : 'After you log in, choose a plan in Settings, Subscription & Billing.'}{c.gst_enabled ? ' Prices are before GST.' : ''}</p>
  </>
}
