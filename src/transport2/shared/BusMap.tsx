import { useEffect, useRef, useState, type ReactNode } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { BusFront, Layers, MapPin, Maximize2, Minus, Plus, Route } from 'lucide-react'
import { KINDS, LAYERS, type Kind } from './layers'
import { store } from './store'
import './map.css'
import type { Position, TripStop } from './types'

const icon = (inner: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
const BUS = icon('<path d="M4 6 2 7M10 6h4M22 7l-2-1"/><rect width="16" height="16" x="4" y="3" rx="2"/><path d="M4 11h16M8 15h.01M16 15h.01M6 19v2M18 21v-2"/>')
const place = (kind: 'mine' | 'school', color: string, inner: string) => `<svg class="place ${kind}" viewBox="0 0 42 50" aria-hidden="true"><path d="M21 49C15 41 3 32 3 20a18 18 0 0 1 36 0c0 12-12 21-18 29z" fill="${color}" stroke="#fff" stroke-width="2.5"/><g transform="translate(10.5 9.5) scale(.875)" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`
const MINE = place('mine', '#1D4ED8', '<circle cx="12" cy="7" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>'), SCHOOL = place('school', '#14171A', '<path d="M12 3 2.5 8 12 13l9.5-5zM6 10.5V16c2 2 10 2 12 0v-5.5M21.5 8v6"/>')
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export type MapWords = Record<Kind, string> & { map: string; yours: string; kind: string; large: string; noPhoto: string; school: string; bus: string; route: string; show: string; closer: string; wider: string; failed: string }
type View = 'bus' | 'stop' | 'route'
type Spot = [number, number]

/**
 * The bus, the own stop and the school on a street map or on satellite pictures, each with its name. The road is only drawn when it was really driven before;
 * otherwise the stops are joined by a dotted line, which shows their order and not a road. `detail` stands next to the name of the bus.
 * The view "bus" keeps the bus and the own stop in sight until somebody moves the map. `top` is covered by other
 * things; the `children` stand at the foot of the map, below its buttons.
 */
export default function BusMap({ position, stops, path, mine, stale, label, detail, others, onPick, focus, credit, top, words, large, setLarge, children }: { position: Position | null; stops: TripStop[]; path: Spot[] | null; mine: string | null; stale: boolean; label: string; detail: string; others?: { key: string; line: Spot[] }[]; onPick?: (key: string) => void; focus?: Spot; credit?: string; top: number; words: MapWords; large?: boolean; setLarge?: (v: boolean) => void; children?: ReactNode }) {
  const host = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), foot = useRef<HTMLDivElement>(null), bus = useRef<L.Marker | null>(null), places = useRef<L.LayerGroup | null>(null), frame = useRef(0), [view, setView] = useState<View | null>('bus'), [failed, setFailed] = useState(false), [kind, setKind] = useState<Kind>(() => { const k = store.get<Kind>('map-kind'); return k && KINDS.includes(k) ? k : 'streets' }), [noPhoto, setNoPhoto] = useState(false), [asking, setAsking] = useState(false), fitted = useRef('')
  const placed = stops.filter(s => s.lat !== null && s.lng !== null), own = placed.find(s => s.key === mine), marks = placed.map(s => s.key + s.lat + s.lng + (s.arrived_at || s.passed ? 1 : 0)).join()
  // the name of the own stop steps aside when the bus stands right next to it
  const apart = useRef(() => {})
  apart.current = () => {
    const m = map.current, tag = host.current?.querySelector<HTMLElement>('.place.mine+.pin-tag'); if (!m || !tag || !own) return
    const gap = position && m.latLngToContainerPoint([own.lat!, own.lng!]).subtract(m.latLngToContainerPoint([position.lat, position.lng])), near = !!gap && Math.abs(gap.x) < 80 && Math.abs(gap.y) < 70
    tag.classList.toggle('right', near && gap.x >= 0); tag.classList.toggle('left', near && gap.x < 0)
  }
  useEffect(() => {
    const m = L.map(host.current!, { center: [20.6, 78.9], zoom: 4, zoomControl: false, zoomSnap: .5 })
    m.attributionControl.setPrefix(false)
    m.on('dragstart', () => setView(null)); m.on('zoomend', () => apart.current()); places.current = L.layerGroup().addTo(m); map.current = m
    const size = new ResizeObserver(() => m.invalidateSize({ pan: false })); size.observe(host.current!)
    // Leaflet ends a running zoom by a timer that it does not stop when the map is removed; the mark tells that timer to do nothing
    return () => { cancelAnimationFrame(frame.current); size.disconnect(); (m as unknown as { _animatingZoom: boolean })._animatingZoom = false; m.remove(); map.current = null; bus.current = null; fitted.current = '' }
  }, [])
  const picked = useRef(onPick); picked.current = onPick
  useEffect(() => { const c = map.current!.attributionControl; if (!credit) return; c.addAttribution(credit); return () => { c.removeAttribution(credit) } }, [credit])
  // the pictures under it all; when satellite pictures do not come, the streets do
  useEffect(() => {
    const m = map.current!; let bad = 0; setFailed(false)
    const shown = LAYERS[kind]!.map(x => L.tileLayer(x.url, x.options).addTo(m))
    shown[0].on('tileerror', () => { if (++bad <= 3) return; if (kind === 'streets') setFailed(true); else { setNoPhoto(true); setKind('streets') } }); shown[0].on('tileload', () => { bad = 0; setFailed(false) })
    return () => shown.forEach(x => { x.off(); x.remove() })
  }, [kind])
  useEffect(() => {
    const g = places.current!; g.clearLayers()
    for (const o of others || []) { L.polyline(o.line, { color: '#fff', weight: 10, opacity: .95, interactive: false }).addTo(g); L.polyline(o.line, { color: '#6B7480', weight: 6, interactive: false }).addTo(g); L.polyline(o.line, { weight: 34, opacity: 0 }).on('click', () => picked.current?.(o.key)).addTo(g) }
    if (path && path.length > 1) { L.polyline(path, { color: '#fff', weight: 11, opacity: .95, interactive: false }).addTo(g); L.polyline(path, { color: '#B45309', weight: 6, interactive: false }).addTo(g) }
    else if (placed.length > 1) L.polyline(placed.map(s => [s.lat!, s.lng!] as Spot), { color: '#B45309', weight: 5, dashArray: '1 11', interactive: false }).addTo(g)
    for (const s of placed) {
      const me = s.key === mine, school = s.key === 'school', tag = me ? words.yours : school ? words.school : ''
      const html = tag ? `<div class="pin">${me ? MINE : SCHOOL}<div class="pin-tag">${escape(tag)}</div></div>` : `<div class="stop-pin${s.arrived_at || s.passed ? ' done' : ''}"></div>`
      L.marker([s.lat!, s.lng!], { title: s.name, alt: s.name, keyboard: false, zIndexOffset: me ? 500 : school ? 400 : 0, icon: L.divIcon({ className: '', iconSize: [0, 0], html }) }).bindPopup(escape(s.name), { closeButton: false }).addTo(g)
    }
  }, [marks, path, others, mine, words.yours, words.school]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current; if (!m) return
    if (!position) { bus.current?.remove(); bus.current = null; return }
    const to = L.latLng(position.lat, position.lng)
    if (!bus.current) bus.current = L.marker(to, { zIndexOffset: 1000, title: label, alt: label, keyboard: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="pin"><div class="bus-pin"><i class="bus-way" hidden></i>${BUS}</div><div class="pin-tag bus-tag"></div></div>` }) }).addTo(m)
    const b = bus.current, el = b.getElement(), pin = el?.querySelector<HTMLElement>('.bus-pin'), way = el?.querySelector<HTMLElement>('.bus-way'), tag = el?.querySelector<HTMLElement>('.bus-tag')
    if (pin && way && tag) {
      for (const x of [pin, tag]) x.classList.toggle('stale', stale)
      pin.classList.toggle('on', !stale); way.hidden = stale || position.heading === null; if (position.heading !== null) way.style.rotate = position.heading + 'deg'
      tag.innerHTML = [label, detail].filter(Boolean).map(x => `<b>${escape(x)}</b>`).join('')
    }
    // glide between two reported places; never beyond the last one
    const from = b.getLatLng(), t0 = performance.now(), jump = from.distanceTo(to) > 3000 || matchMedia('(prefers-reduced-motion: reduce)').matches
    cancelAnimationFrame(frame.current)
    const step = (t: number) => { const k = jump ? 1 : Math.min(1, (t - t0) / 1200), e = 1 - (1 - k) ** 3; b.setLatLng([from.lat + (to.lat - from.lat) * e, from.lng + (to.lng - from.lng) * e]); if (k < 1) frame.current = requestAnimationFrame(step) }
    step(jump ? t0 + 1200 : t0)
  }, [position, stale, label, detail])

  // what the chosen view shows; without a bus the view "bus" shows the stops
  const waiting = own && !own.arrived_at && !own.passed ? own : null, all = placed.map(s => [s.lat!, s.lng!] as Spot), at: Spot | null = position && [position.lat, position.lng]
  const spots: Spot[] = view === 'stop' && own ? [[own.lat!, own.lng!]] : view === 'bus' && at ? [at, ...(focus ? [focus] : waiting ? [[waiting.lat!, waiting.lng!] as Spot] : [])] : [...(at ? [at] : []), ...all, ...(path || [])]
  const key = `${large ? 1 : 0}|${view}|${at ? 1 : 0}|${waiting?.key || ''}|${placed.length}`
  useEffect(() => {
    const m = map.current; if (!m || !view || !spots.length) return
    m.invalidateSize({ pan: false })
    // what lies over the lower part of the map: the buttons, and what the page puts below them
    // on a phone held sideways they stand at the left
    const f = foot.current!, beside = f.offsetWidth < m.getSize().x * .6, pad = beside ? 0 : Math.max(0, m.getSize().y - f.offsetTop), left = beside ? f.offsetLeft + f.offsetWidth : 0
    const box = L.latLngBounds(spots), first = !fitted.current, side = Math.min(86, m.getSize().x * .21), room = { paddingTopLeft: [left + side, top + 52] as L.PointTuple, paddingBottomRight: [side, pad + 36] as L.PointTuple, maxZoom: focus ? 17 : 16 }
    if (fitted.current === key) {
      // the same view: move only when something has left the free part of the map, or when the bus is so near that a closer look helps
      const size = m.getSize(), free = L.bounds([left + 30, top], [size.x - 30, size.y - pad]), inside = spots.every(s => free.contains(m.latLngToContainerPoint(s)))
      if (inside && m.getBoundsZoom(box, false, L.point(left + side * 2, top + pad + 88)) < m.getZoom() + 2) return
      if (inside && m.getZoom() >= (focus ? 17 : 16)) return
    }
    fitted.current = key; m.fitBounds(box, { ...room, animate: !first })
  })
  useEffect(() => apart.current())
  const VIEWS: [View, string, typeof Route, boolean][] = [['bus', words.bus, BusFront, !!at], ['stop', words.yours, MapPin, !!own], ['route', words.route, Route, placed.length > 1]]
  const choose = (v: View) => { fitted.current = fitted.current && 'again'; setView(null); requestAnimationFrame(() => setView(v)) }
  const pick = (k: Kind) => { setKind(k); setNoPhoto(false); setAsking(false); store.set('map-kind', k) }
  return <div className="map" data-kind={kind} style={{ height: '100%' }}><div ref={host} role="region" aria-label={words.map}/>
    <div className="map-tools">{setLarge && !large && <button aria-label={words.large} onClick={() => setLarge(true)}><Maximize2 size={22} aria-hidden/></button>}
      {KINDS.length > 1 && <button aria-label={words.kind} aria-expanded={asking} onClick={() => setAsking(!asking)}><Layers size={23} aria-hidden/></button>}</div>
    {asking && <div className="map-kinds" role="radiogroup" aria-label={words.kind}>{KINDS.map(k => <button key={k} role="radio" aria-checked={kind === k} onClick={() => pick(k)}><i className={k} aria-hidden/>{words[k]}</button>)}</div>}
    {(large || !setLarge) && <div className="map-zoom"><button aria-label={words.closer} onClick={() => { setView(null); map.current!.zoomIn() }}><Plus size={24} aria-hidden/></button><button aria-label={words.wider} onClick={() => { setView(null); map.current!.zoomOut() }}><Minus size={24} aria-hidden/></button></div>}
    <div className="map-foot" ref={foot}><div className="map-views" role="group" aria-label={words.show}>{VIEWS.filter(v => v[3]).map(([k, name, Icon]) => <button key={k} aria-pressed={view === k} onClick={() => choose(k)}><Icon size={20} aria-hidden/>{name}</button>)}</div>{children}</div>
    {(failed || noPhoto) && <p className="map-note" role="status">{failed ? words.failed : words.noPhoto}</p>}</div>
}
