import { Suspense } from 'react'
import { ContactForm } from '@/components/ContactForm'
import { PageHead, Preparing } from '@/components/ui'
import { getSite, pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('support', '/support', 'Support | RADX')
const QA = ({ items }: { items: { q: string; a: string }[] }) => <div className="qa">{items.map((x) => <details key={x.q}><summary>{x.q}</summary><p>{x.a}</p></details>)}</div>
export default async function Support() {
  const s = await getSite(); const c = s.pages.support?.content; if (!c) return <Preparing />
  const st = s.settings
  return <><PageHead title={c.title} lead={c.lead}><nav className="jump" aria-label="On this page"><a href="#installation">Installation guide</a><a href="#requirements">System requirements</a><a href="#troubleshooting">Troubleshooting</a><a href="#faq">Questions</a><a href="#contact">Contact</a></nav></PageHead><div className="wrap">
    <section id="installation" className="section split"><h2>Installation guide</h2><ol className="steps">{c.installation.map((x: any) => <li key={x.title}><h3>{x.title}</h3><p>{x.text}</p></li>)}</ol></section>
    <section id="requirements" className="section split"><h2>System requirements</h2><dl className="specs">{c.requirements.map((x: any) => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}{s.products.map((p) => p.latest && <div key={p.slug}><dt>{p.name} {p.latest.version}</dt><dd>{p.latest.min_windows}{p.latest.tested_windows && `. Tested on ${p.latest.tested_windows}`}</dd></div>)}</dl></section>
    <section id="troubleshooting" className="section split"><h2>Troubleshooting</h2><QA items={c.troubleshooting} /></section>
    <section id="faq" className="section split"><h2>Common questions</h2><QA items={c.faq} /></section>
    <section id="contact" className="section split"><div><h2>{c.contact.title}</h2><p>{c.contact.body}</p>{st.support_email && <p><a href={`mailto:${st.support_email}`}>{st.support_email}</a></p>}{st.support_phone && <p>{st.support_phone}</p>}</div>{st.contact_enabled ? <Suspense><ContactForm products={s.products.map((p) => p.name)} /></Suspense> : <p>The contact form is closed at the moment.</p>}</section>
  </div></>
}
