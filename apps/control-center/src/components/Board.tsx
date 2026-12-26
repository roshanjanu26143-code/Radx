import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

export type State = 'ok' | 'degraded' | 'down' | 'off'
export type Node = { id: string; name: string; note?: string; state: State; to?: string; value?: ReactNode; beat?: State[] }

/** The system at a glance: shared services on the left feed the products, and the products feed the people who use them. */
export function Board({ columns }: { columns: { title: string; nodes: Node[] }[] }) {
  const ref = useRef<HTMLElement>(null), [trunks, setTrunks] = useState<{ top: number; height: number }[]>([])
  const shape = columns.map((c) => c.nodes.map((n) => n.id).join()).join('|')
  // the wire between two columns reaches from the highest box to the lowest one
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const top = el.getBoundingClientRect().top, mid = (c: Element) => [...c.querySelectorAll('.node')].map((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2 - top })
      const cols = [...el.querySelectorAll('.board-col')].map(mid)
      setTrunks(cols.slice(1).map((c, i) => { const all = [...cols[i], ...c], from = Math.min(...all); return { top: from, height: Math.max(...all) - from } }))
    }
    const o = new ResizeObserver(measure); o.observe(el); measure()
    return () => o.disconnect()
  }, [shape])
  return (
    <section className="board" aria-label="System at a glance" ref={ref} style={{ position: 'relative' }}>
      {columns.flatMap((c, i) => [
        i > 0 && <div className="trunk" key={`w${i}`} aria-hidden>{trunks[i - 1] && <i style={{ top: trunks[i - 1].top - 22, height: trunks[i - 1].height }} />}</div>,
        <div className="board-col" key={c.title}><h2>{c.title}</h2><div className="board-rows">{c.nodes.map((n) => <Box key={n.id} n={n} />)}</div></div>,
      ])}
    </section>
  )
}

const WORD: Record<State, string> = { ok: 'working', degraded: 'slow or partly working', down: 'not working', off: 'not in use' }
function Box({ n }: { n: Node }) {
  const inside = <><span className={`lamp ${n.state}`} aria-hidden /><span><strong>{n.name}</strong><span className="sr">, {WORD[n.state]}</span>{n.note && <small>{n.note}</small>}</span>
    {n.value !== undefined ? <b>{n.value}</b> : n.beat ? <span className="beat" aria-hidden>{n.beat.map((b, i) => <i key={i} className={b === 'off' ? 'none' : b} />)}</span> : <span />}</>
  return n.to ? <Link className={`node ${n.state}`} to={n.to}>{inside}</Link> : <div className={`node ${n.state}`}>{inside}</div>
}
