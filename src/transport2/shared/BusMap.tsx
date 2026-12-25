import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { LocateFixed } from 'lucide-react'
import type { Position, TripStop } from './types'

const BUS = '<svg viewBox="0 0 34 64" width="34" height="64" aria-hidden="true"><rect x="0" y="9" width="4" height="9" rx="2" fill="#26150a"/><rect x="30" y="9" width="4" height="9" rx="2" fill="#26150a"/><rect x="3" y="1" width="28" height="62" rx="7" fill="#FFB627" stroke="#26150a" stroke-width="2"/><path d="M7 13q10-6 20 0v6H7z" fill="#26150a"/><path d="M7 55h20v4H7z" fill="#26150a"/><path d="M8 24h18v26H8z" fill="#FFC971"/><path d="M13 24h2v26h-2zM19 24h2v26h-2z" fill="#E2711D"/></svg>'
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const WORDS = { map: 'Map with the bus', yours: 'Your stop', follow: 'Follow the bus', failed: 'The street map could not be loaded. The bus and the stops are still shown.' }

/**
 * The bus, its stops and the road it usually takes. The road is only drawn when it was really driven before; with `order` the
 * stops are otherwise joined by a dotted line, which shows their order and not a road. `radius` draws the area in which a stop counts as reached.
 */
export default function BusMap({ position, stops, path, mine, stale, still, label, pad = 60, top = 60, radius, order, words = WORDS }: { position: Position | null; stops: TripStop[]; path: [number, number][] | null; mine?: string | null; stale: boolean; still?: boolean; label: string; pad?: number; top?: number; radius?: number; order?: boolean; words?: typeof WORDS }) {
  const host = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), bus = useRef<L.Marker | null>(null), places = useRef<L.LayerGroup | null>(null), frame = useRef(0), [follow, setFollow] = useState(true), [failed, setFailed] = useState(false), fitted = useRef('')
  useEffect(() => {
    const m = L.map(host.current!, { center: [20.6, 78.9], zoom: 4, zoomControl: false, ...(still ? { dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false } : {}) })
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' })
    let bad = 0; tiles.on('tileerror', () => { if (++bad > 3) setFailed(true) }); tiles.on('tileload', () => { bad = 0; setFailed(false) }); tiles.addTo(m); m.attributionControl.setPrefix(false)
    m.on('dragstart', () => setFollow(false)); places.current = L.layerGroup().addTo(m); map.current = m
    const size = new ResizeObserver(() => m.invalidateSize({ pan: false })); size.observe(host.current!)
    return () => { cancelAnimationFrame(frame.current); size.disconnect(); m.remove(); map.current = null; bus.current = null; fitted.current = '' }
  }, [still])
  const placed = stops.filter(s => s.lat !== null && s.lng !== null), marks = placed.map(s => s.key + (s.arrived_at || s.passed ? 1 : 0)).join()
  useEffect(() => {
    const g = places.current!; g.clearLayers()
    if (path && path.length > 1) { L.polyline(path, { color: '#fff', weight: 10, opacity: .9, interactive: false }).addTo(g); L.polyline(path, { color: '#CC5803', weight: 5, interactive: false }).addTo(g) }
    else if (order && placed.length > 1) L.polyline(placed.map(s => [s.lat!, s.lng!] as [number, number]), { color: '#E2711D', weight: 4, dashArray: '1 10', interactive: false }).addTo(g)
    for (const s of placed) {
      const own = s.key === mine
      if (radius) L.circle([s.lat!, s.lng!], { radius, interactive: false, color: own ? '#CC5803' : '#8a7768', weight: own ? 2 : 1, fillColor: own ? '#FF9505' : '#8a7768', fillOpacity: own ? .22 : .1 }).addTo(g)
      L.marker([s.lat!, s.lng!], { title: s.name, alt: s.name, keyboard: false, zIndexOffset: own ? 500 : 0, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="stop-pin${s.arrived_at || s.passed ? ' done' : ''}${s.key === 'school' ? ' school' : ''}"></div>${own ? `<div class="stop-mine">${escape(words.yours)}</div>` : ''}` }) }).bindPopup(escape(s.name), { closeButton: false }).addTo(g)
    }
  }, [marks, path, mine, still, radius, order, words.yours]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current; if (!m) return
    if (!position) { bus.current?.remove(); bus.current = null; return }
    const to = L.latLng(position.lat, position.lng)
    if (!bus.current) bus.current = L.marker(to, { zIndexOffset: 1000, title: label, alt: label, keyboard: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="bus-pin">${BUS}</div>` }) }).addTo(m)
    const b = bus.current, pin = b.getElement()?.querySelector<HTMLElement>('.bus-pin')
    if (pin) { pin.classList.toggle('stale', stale); if (position.heading !== null) pin.style.rotate = position.heading + 'deg' }
    // glide between two reported places; never beyond the last one
    const from = b.getLatLng(), t0 = performance.now(), jump = from.distanceTo(to) > 3000 || matchMedia('(prefers-reduced-motion: reduce)').matches
    cancelAnimationFrame(frame.current)
    const step = (t: number) => { const k = jump ? 1 : Math.min(1, (t - t0) / 1200), e = 1 - (1 - k) ** 3; b.setLatLng([from.lat + (to.lat - from.lat) * e, from.lng + (to.lng - from.lng) * e]); if (k < 1) frame.current = requestAnimationFrame(step) }
    step(jump ? t0 + 1200 : t0)
    if (follow && fitted.current && !m.getBounds().pad(-.25).contains(to)) m.panTo(to)
  }, [position, stale, label, follow, still])
  const key = `${position ? 1 : 0}|${mine || ''}|${placed.length}`
  useEffect(() => {
    if (fitted.current === key || !follow) return
    const own = placed.find(s => s.key === mine && !s.arrived_at && !s.passed), all: [number, number][] = position ? [[position.lat, position.lng], ...(own ? [own] : placed.slice(0, 40)).map(s => [s.lat!, s.lng!] as [number, number])] : placed.map(s => [s.lat!, s.lng!])
    if (!all.length) return
    fitted.current = key; map.current!.fitBounds(L.latLngBounds(all), { paddingTopLeft: [40, top], paddingBottomRight: [40, pad], maxZoom: 16, animate: false })
  })
  return <div className="map" style={{ height: '100%' }}><div ref={host} role="region" aria-label={words.map}/>
    {!still && !follow && position && <button className="icon-btn" style={{ position: 'absolute', zIndex: 600, right: 14, bottom: pad + 14, boxShadow: 'var(--shade)' }} aria-label={words.follow} onClick={() => { setFollow(true); map.current!.setView([position.lat, position.lng], Math.max(15, map.current!.getZoom())) }}><LocateFixed size={22}/></button>}
    {failed && <p className="map-note" role="status">{words.failed}</p>}</div>
}
