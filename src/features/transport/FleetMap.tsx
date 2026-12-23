import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Point, Route } from './shared'

export type Marker = { id: string; label: string; lat: number; lng: number; colour: string; note: string; faded: boolean; heading: number | null }
const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The street map with the buses, one route and one track. `onPlace` lets the user click a position. */
export default function FleetMap({ markers, selected, onSelect, route, track, onPlace, watermark }: { markers: Marker[]; selected?: string; onSelect?: (id: string) => void; route?: Route; track?: Point[]; onPlace?: (lat: number, lng: number) => void; watermark?: string }) {
  const host = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), layers = useRef<{ buses: L.LayerGroup; line: L.LayerGroup } | null>(null), fitted = useRef(''), pick = useRef(onSelect), place = useRef(onPlace), [tilesFailed, setTilesFailed] = useState(false)
  pick.current = onSelect; place.current = onPlace
  useEffect(() => {
    const m = L.map(host.current!, { center: [20.6, 78.9], zoom: 4, attributionControl: true }), tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' })
    let failed = 0
    tiles.on('tileerror', () => { if (++failed > 3) setTilesFailed(true) }); tiles.on('tileload', () => { failed = 0; setTilesFailed(false) }); tiles.addTo(m)
    m.on('click', e => place.current?.(Math.round(e.latlng.lat * 1e6) / 1e6, Math.round(L.Util.wrapNum(e.latlng.lng, [-180, 180], true) * 1e6) / 1e6))
    layers.current = { line: L.layerGroup().addTo(m), buses: L.layerGroup().addTo(m) }; map.current = m
    const size = new ResizeObserver(() => m.invalidateSize()); size.observe(host.current!)
    return () => { size.disconnect(); m.remove(); map.current = null }
  }, [])
  useEffect(() => {
    const g = layers.current!.buses; g.clearLayers()
    for (const b of markers) L.marker([b.lat, b.lng], { title: b.label + ', ' + b.note, alt: b.label, zIndexOffset: b.id === selected ? 1000 : 0, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="tm-pin${b.faded ? ' is-faded' : ''}${b.id === selected ? ' is-on' : ''}" style="--c:${b.colour}">${b.heading !== null && !b.faded ? `<i style="transform:rotate(${b.heading}deg)"></i>` : '<i class="is-dot"></i>'}<b>${escape(b.label)}</b></div>` }) }).on('click', () => pick.current?.(b.id)).addTo(g)
  }, [markers, selected])
  useEffect(() => {
    const g = layers.current!.line; g.clearLayers()
    const stops = (route?.stops || []).filter(s => s.lat !== null && s.lng !== null)
    if (stops.length > 1 && !track?.length) L.polyline(stops.map(s => [s.lat!, s.lng!]), { color: '#6b7280', weight: 3, dashArray: '4 8' }).addTo(g)
    if (track?.length) { L.polyline(track.map(p => [p[0], p[1]]), { color: '#257de0', weight: 4 }).addTo(g); for (const [p, text] of [[track[0], 'Start'], [track[track.length - 1], 'End']] as const) L.circleMarker([p[0], p[1]], { radius: 6, color: '#257de0', fillColor: '#fff', fillOpacity: 1 }).bindTooltip(text, { permanent: true, direction: 'top' }).addTo(g) }
    stops.forEach((s, i) => L.circleMarker([s.lat!, s.lng!], { radius: 6, color: '#b45309', fillColor: '#fff', fillOpacity: 1, weight: 3 }).bindTooltip(i + 1 + '. ' + escape(s.name)).addTo(g))
  }, [route, track])
  // Move the view when another bus, route or track is chosen, not on every new position.
  const key = (selected || 'all') + '|' + (route?.id || '') + '|' + (track?.length ? track[0][3] : '') + '|' + (markers.length > 0)
  useEffect(() => {
    if (fitted.current === key) return
    const chosen = markers.find(m => m.id === selected), points: [number, number][] = track?.length ? track.map(p => [p[0], p[1]]) : chosen ? [[chosen.lat, chosen.lng], ...(route?.stops || []).filter(s => s.lat !== null).map(s => [s.lat!, s.lng!] as [number, number])] : selected && route?.stops.some(s => s.lat !== null) ? route.stops.filter(s => s.lat !== null).map(s => [s.lat!, s.lng!]) : markers.map(m => [m.lat, m.lng])
    if (!points.length) return
    fitted.current = key; map.current!.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 16 })
  }, [key, markers, selected, route, track])
  return <div className={'tm-map' + (onPlace ? ' is-placing' : '')}><div ref={host} className="tm-host" role="region" aria-label="Bus map"/>{watermark && <div className="tm-mark" aria-hidden="true">{watermark}</div>}{tilesFailed && <p className="tm-tiles" role="status">The street map could not be loaded. Bus positions are still shown.</p>}</div>
}
