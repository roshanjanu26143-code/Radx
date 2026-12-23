'use client'
import { useSearchParams } from 'next/navigation'
import { useActionState } from 'react'
import { sendMessage, type ContactState } from '@/app/support/actions'

export function ContactForm({ products }: { products: string[] }) {
  const [s, action, busy] = useActionState<ContactState, FormData>(sendMessage, {}); const v = s.values ?? {}; const plans = useSearchParams().get('about') === 'plans'
  if (s.ok) return <div className="empty" role="status"><h3>Your message was sent</h3><p>{s.reference ? <>Your reference is <strong>{s.reference}</strong>. We answer by email.</> : 'We answer by email.'}</p></div>
  return <form action={action} className="contact">
    <label>Name<input name="name" required minLength={2} maxLength={120} autoComplete="name" defaultValue={v.name} /></label><label>Email<input name="email" type="email" required maxLength={200} autoComplete="email" defaultValue={v.email} /></label>
    {products.length > 1 && <label>Product<select name="product" defaultValue={v.product}><option value="">RADX in general</option>{products.map((p) => <option key={p}>{p}</option>)}</select></label>}
    <label>What is it about?<select name="topic" defaultValue={v.topic || (plans ? 'Plans and prices' : 'Installing or updating')}><option>Installing or updating</option><option>A problem in the app</option><option>Plans and prices</option><option>Something else</option></select></label>
    <label>Message<textarea name="message" rows={6} required minLength={10} maxLength={4000} defaultValue={v.message} /></label>
    <div className="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
    {s.message && <p className="alert" role="alert">{s.message}</p>}<button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send message'}</button></form>
}
