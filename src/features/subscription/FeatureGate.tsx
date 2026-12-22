import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CalendarClock, Lock, X } from 'lucide-react'
import { day, daysLeft, money, monthly, rpc, type Catalog } from './api'
import { useEntitlements, type Entitlements } from './entitlements'
import './subscription.css'

let publicCatalog: Promise<Catalog> | null = null
export const loadPublicCatalog = () => (publicCatalog ??= rpc<Catalog>('get_published_plans', { p_school_id: null }).catch(e => { publicCatalog = null; throw e }))

/** What a locked feature is and which published plans include it. Prices are read from the database. */
function LockedBody({ feature, planName, isAdmin, onPlans }: { feature: string; planName: string; isAdmin: boolean; onPlans: () => void }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  useEffect(() => { let on = true; loadPublicCatalog().then(c => { if (on) setCatalog(c) }).catch(() => {}); return () => { on = false } }, [])
  const info = catalog?.modules.flatMap(m => m.features).find(f => f.key === feature)
  const plans = catalog?.plans.filter(p => p.features[feature]) ?? []
  return <>
    <span className="sb-lock-icon"><Lock size={22}/></span>
    <h2>{info?.name ?? 'This page'} is not in your plan</h2>
    <p>{info?.description && info.description + '. '}Your school is on the {planName} plan.{feature.startsWith('school_design') && ' Designs you saved earlier are kept safely.'}</p>
    {plans.length > 0 && <ul className="sb-lock-plans">{plans.map(p => { const best = p.prices.length ? Math.min(...p.prices.map(monthly)) : null; return <li key={p.code}><b>{p.name}</b><span>{best === null ? 'Price from RADX' : `from ${money(Math.round(best / 100) * 100, p.currency)} a month`}</span></li> })}</ul>}
    {isAdmin ? <button type="button" className="primary-action" onClick={onPlans}>See plans</button> : <p className="sb-muted">Ask your school Admin if you need it.</p>}
  </>
}
export function LockedFeature(props: { feature: string; planName: string; isAdmin: boolean; onPlans: () => void }) {
  return <section className="workspace-panel sb sb-locked"><LockedBody {...props}/></section>
}
/** One dialog for locked buttons inside a page. It opens only when someone presses such a button. */
export function LockedDialog({ planName, isAdmin, onPlans }: { planName: string; isAdmin: boolean; onPlans: () => void }) {
  const [feature, setFeature] = useState('')
  useEffect(() => { const h = (e: Event) => setFeature((e as CustomEvent<string>).detail); window.addEventListener('acadamix:locked-feature', h); return () => window.removeEventListener('acadamix:locked-feature', h) }, [])
  useEffect(() => { if (!feature) return; const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setFeature('') }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [feature])
  if (!feature) return null
  return createPortal(<div className="sb sb-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setFeature('') }}><div className="sb-dialog sb-locked" role="dialog" aria-modal="true" aria-label="Not in your plan">
    <button type="button" className="sb-close" aria-label="Close" autoFocus onClick={() => setFeature('')}><X size={17}/></button><LockedBody feature={feature} planName={planName} isAdmin={isAdmin} onPlans={() => { setFeature(''); onPlans() }}/></div></div>, document.body)
}

/** One quiet line at the top of the app, only when the school has to do something. */
export function SubscriptionNotice({ e, isAdmin, onOpen }: { e: Entitlements | null; isAdmin: boolean; onOpen: () => void }) {
  if (!e || e.enforcement === 'monitor' || e.status === 'none') return null
  const act = (label: string) => isAdmin && <button type="button" className="sb-link" onClick={onOpen}>{label}</button>
  if (!e.can_write) return <div className="sb-notice inline-notice notice-error" role="alert"><AlertTriangle size={16}/><div><b>{e.status === 'suspended' ? 'Your subscription is paused by RADX' : e.trial_ends_at && !e.current_period_end ? 'Your free trial has ended' : 'Your subscription has ended'}</b><p>You can see all school data. Adding and changing records is paused. Nothing has been deleted. {isAdmin ? act('Choose a plan') : 'Your school Admin can renew it.'}</p></div></div>
  if (!isAdmin) return null
  const left = daysLeft(e.status === 'trial' ? e.trial_ends_at : e.current_period_end)
  if (e.status === 'grace_period' || e.status === 'past_due') return <div className="sb-notice inline-notice notice-warning" role="status"><CalendarClock size={16}/><div><b>Your plan needs renewal</b><p>Everything keeps working until {day(e.grace_ends_at)}. {act('Renew')}</p></div></div>
  if (e.status === 'trial' && left !== null && left <= 3) return <div className="sb-notice inline-notice notice-warning" role="status"><CalendarClock size={16}/><div><b>Your free trial ends on {day(e.trial_ends_at)}</b><p>{act('Choose a plan')}</p></div></div>
  return null
}
export { useEntitlements }
