import { useEffect, useMemo, useRef, useState } from 'react'
import type { Road } from '../../../supabase/functions/_shared/transport/road'
import { api, ApiError, isOffline, store } from '../shared/api'
import { far, measure, wayOn } from './road'
import type { Fix } from './tracker'

type Kept = { key: string; roads: Road[]; pick: Road['kind'] }
const KEEP = 'transport-device-road'
/** Far enough beside the road, for several positions in a row, while the bus moves: it goes another way. */
const LEFT = 60, IN_A_ROW = 3, PAUSE = 30_000

/** The roads of this trip, kept on the phone so that they still show without internet. A new one is asked for only when the bus has left the old one. */
export function useRoads(token: string, key: string, direction: string, fix: Fix | null, online: boolean) {
  const [kept, setKept] = useState<Kept | null>(() => { const k = store.get<Kept>(KEEP); return k?.key === key ? k : null }), [on, setOn] = useState(true), [busy, setBusy] = useState(false), [problem, setProblem] = useState(false)
  const asked = useRef(0), wait = useRef(PAUSE), beside = useRef(0), last = useRef<{ road: unknown; along: number } | null>(null), alive = useRef(true), running = useRef(false)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const mine = kept?.key === key ? kept : null, road = useMemo(() => { const r = mine?.roads.find(x => x.kind === mine.pick) || mine?.roads[0]; return r ? measure(r) : null }, [mine])
  const ask = async (all: boolean) => {
    if (running.current) return
    running.current = true; asked.current = Date.now(); setBusy(true)
    try {
      const at = fix && Date.now() - fix.at < 120_000 ? { lat: fix.lat, lng: fix.lng } : null, r = await api<{ on: boolean; roads: Road[] }>('device_road', { at, all, direction }, token)
      if (!alive.current) return
      setOn(r.on); setProblem(false); wait.current = PAUSE; beside.current = 0
      const pick = mine?.pick || 'best', next = { key, roads: r.roads, pick: r.roads.some(x => x.kind === pick) ? pick : r.roads[0]?.kind || 'best' }
      setKept(next); store.set(KEEP, r.roads.length ? next : null)
    } catch (e) { if (alive.current) { setProblem(!isOffline(e)); wait.current = e instanceof ApiError && e.status === 429 ? 15 * 60_000 : Math.min(wait.current * 2, 10 * 60_000) } }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  const way = useMemo(() => {
    if (!road || !fix) return null
    const w = wayOn(road, [fix.lat, fix.lng], last.current?.road === road.line ? last.current.along : null)
    if (w.off < LEFT) last.current = { road: road.line, along: w.along }
    return w
  }, [road, fix])
  const left = !!way && !!fix && way.off > Math.max(LEFT, (fix.accuracy || 0) * 1.5)
  const before = useRef<Fix | null>(null)
  useEffect(() => {
    // some phones give no speed; then the way since the last position tells whether the bus moves
    const moves = !!fix && (fix.speed !== null ? fix.speed >= 5 : !!before.current && far([before.current.lat, before.current.lng], [fix.lat, fix.lng]) > 15)
    if (!left) beside.current = 0; else if (moves) beside.current++
    before.current = fix
  }, [fix, left])
  // looked at with every new position: the first road, and another one after leaving it
  useEffect(() => {
    if (!on || !online) return
    if (!mine ? Date.now() - asked.current > (asked.current ? wait.current : 0) : beside.current >= IN_A_ROW && Date.now() - asked.current > wait.current) void ask(!mine || mine.pick !== 'best')
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (kind: Road['kind']) => { if (!mine) return; const next = { ...mine, pick: kind }; setKept(next); store.set(KEEP, next); beside.current = 0 }
  return { on, busy, problem, roads: mine?.roads || [], road, way, left, pick, more: () => void ask(true) }
}
