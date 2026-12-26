import { supabase } from '../../lib/supabase'
import type { Entitlements } from './entitlements'
import type { Invoice } from './invoice'

export type Price = { interval: string; months: number; list_paise: number; net_paise: number; negotiated: boolean; discount_label: string | null }
export type Plan = { code: string; name: string; description: string; icon: string; labels: string[]; highlights: string[]; category: string; recommended: boolean; version: number; currency: string; gst_rate_bp: number; trial_days: number | null; prices: Price[]; features: Record<string, boolean>; limits: Record<string, number | null> }
export type Addon = { code: string; name: string; description: string; monthly_price_paise: number | null; max_quantity: number; eligible_plan_codes: string[]; allowed_intervals: string[]; currency: string }
export type LimitInfo = { key: string; name: string; unit: string; planned: boolean }
export type Catalog = { plans: Plan[]; trial: { enabled: boolean; plan: Plan } | null; modules: { key: string; name: string; features: { key: string; name: string; description: string; planned: boolean }[] }[]; limits: LimitInfo[]; addons: Addon[]; gst_enabled: boolean; payment_methods?: PaymentMethods | null }
/** What RADX has switched on. Missing on a database without the switches, where both ways work. */
export type PaymentMethods = { gateway: boolean; manual: boolean; details: string }
export type UsageItem = { name: string; unit: string; used: number | null; limit: number | null; unlimited: boolean; configured: boolean; percent: number | null }
export type Payment = { id: string; reference: string; provider: string; amount_paise: number; refunded_paise: number; currency: string; status: string; method: string | null; failure_reason: string | null; needs_review: boolean; created_at: string; invoice_no: string | null }
export type Profile = { legal_name: string; gstin: string | null; address: string; state: string; pincode: string | null; email: string | null; phone: string | null }
export type SchoolSubscription = {
  entitlements: Entitlements & { addons: { code: string; name: string; quantity: number; monthly_price_paise: number; ends_at: string | null; basis: string }[] }
  usage: Record<string, UsageItem>
  subscription: { status: string; interval: string | null; months: number | null; price_paise: number; currency: string; basis: string; trial_started_at: string | null; trial_ends_at: string | null; period_start: string | null; period_end: string | null; cancel_requested_at: string | null; next_paid: boolean; renewal_opens_at: string | null; plan_highlights: string[]; renewal_price_paise: number | null; pending: { plan_code: string; plan_name: string; interval: string; not_before: string | null; source: string } | null }
  billing_profile: Profile | null; default_profile: Profile; payments: Payment[]; invoices: (Invoice & { id: string })[]
  changes: { type: string; to: string | null; at: string }[]; notifications: { id: number; kind: string; severity: string; title: string; body: string; created_at: string; read: boolean }[]
}
export type Quote = { kind: string; plan_code: string; plan_name: string; interval: string; months: number; currency: string; lines: { name: string; quantity: number; months: number; amount_paise: number; prorated?: boolean }[]; subtotal_paise: number; discount_paise: number; discount_label: string | null; credit_paise: number; taxable_paise: number; tax: { rate_bp: number; tax_paise: number; note: string }; total_paise: number; period_start: string; period_end: string; warnings: { limit_key: string; name: string; unit: string; used: number; limit: number }[] }
export type AddonPick = { code: string; quantity: number }

export class NotReady extends Error {}
export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) { if (/schema cache|Could not find the function/i.test(error.message)) throw new NotReady('Subscription & Billing is not switched on for this database yet.'); throw new Error(error.message) }
  return data as T
}
export async function checkout<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('subscription-checkout', { body: { action, ...body } })
  if (error) { let message = ''; try { message = (await (error as { context?: Response }).context?.json())?.error ?? '' } catch { /* no readable body */ } throw new Error(message || 'The payment service did not respond. Check your connection and try again.') }
  return data as T
}

const INTERVAL: Record<string, string> = { monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-yearly', yearly: 'Yearly', custom: 'Agreed period' }
export const intervalLabel = (v: string | null) => INTERVAL[v ?? ''] ?? '—'
export const perLabel = (v: string | null, months: number | null) => ({ monthly: 'a month', quarterly: 'for 3 months', half_yearly: 'for 6 months', yearly: 'a year' } as Record<string, string>)[v ?? ''] ?? (months ? `for ${months} months` : '')
export const money = (paise: number | null | undefined, currency = 'INR') => (paise === null || paise === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100))
export const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—')
export const daysLeft = (s: string | null | undefined) => (s ? Math.ceil((new Date(s).getTime() - Date.now()) / 86400000) : null)
const bytes = (n: number) => { let v = n, i = 0; while (v >= 1024 && i < 4) { v /= 1024; i++ } return `${v.toFixed(v >= 10 || i === 0 || v % 1 === 0 ? 0 : 1)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}` }
export const amount = (unit: string, v: number | null | undefined) => (v === null || v === undefined ? 'Unlimited' : unit === 'bytes' ? bytes(v) : v.toLocaleString('en-IN'))
export const monthly = (p: Price) => p.net_paise / p.months

type RazorpayResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }
type RazorpayWindow = Window & { Razorpay?: new (o: Record<string, unknown>) => { open: () => void; on: (e: string, fn: (r: { error?: { description?: string } }) => void) => void } }
let script: Promise<void> | null = null
const loadRazorpay = () => (script ??= new Promise<void>((resolve, reject) => {
  if ((window as RazorpayWindow).Razorpay) return resolve()
  const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true
  s.onload = () => resolve(); s.onerror = () => { script = null; s.remove(); reject(new Error('The payment window could not load. Check your connection and try again.')) }
  document.head.appendChild(s)
}))
export type PayResult = { status: 'activated' | 'pending' | 'review' | 'closed'; message?: string }
/** Opens Razorpay for a server-made order. The result shown is the server's answer, never Razorpay's word in this browser. */
export async function pay(schoolId: string, choice: { plan_code?: string; interval?: string; addons?: AddonPick[]; kind?: 'addon' }, prefill: { email?: string | null; contact?: string | null }, onVerifying: () => void): Promise<PayResult> {
  await loadRazorpay()
  const order = await checkout<{ order_id: string; key_id: string; amount_paise: number; currency: string; quote: Quote }>('create', { school_id: schoolId, ...choice })
  const Razorpay = (window as RazorpayWindow).Razorpay!
  return new Promise((resolve, reject) => {
    let failed = ''
    const rzp = new Razorpay({
      key: order.key_id, order_id: order.order_id, amount: order.amount_paise, currency: order.currency, name: 'Acadamix by RADX', description: order.quote.kind === 'addon' ? 'Add-on' : `${order.quote.plan_name} plan`,
      prefill: { email: prefill.email ?? undefined, contact: prefill.contact ?? undefined }, theme: { color: '#CC5803' },
      handler: (r: RazorpayResult) => { onVerifying(); checkout<PayResult>('verify', { order_id: r.razorpay_order_id, payment_id: r.razorpay_payment_id, signature: r.razorpay_signature }).then(resolve, () => resolve({ status: 'pending', message: 'We are confirming the payment. Do not pay again.' })) },
      modal: { ondismiss: () => (failed ? reject(new Error(failed)) : resolve({ status: 'closed' })) },
    })
    rzp.on('payment.failed', r => { failed = r.error?.description || 'The payment did not go through.' })
    rzp.open()
  })
}
