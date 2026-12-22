import { getSite } from '@/lib/content'
import { PageHead, Preparing } from './ui'

/** Pages made of titled paragraphs: About and Privacy. */
export async function TextPage({ name }: { name: string }) {
  const c = (await getSite()).pages[name]?.content; if (!c) return <Preparing />
  return <><PageHead title={c.title} lead={c.lead} /><div className="wrap">{c.sections.map((x: { title: string; body: string }) => <section key={x.title} className="section split"><h2>{x.title}</h2><div className="prose">{x.body.split(/\n{2,}/).map((t, i) => <p key={i}>{t}</p>)}</div></section>)}</div></>
}
