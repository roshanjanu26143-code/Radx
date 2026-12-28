import type { TileLayerOptions } from 'leaflet'

// The pictures under the bus map. Streets come from OpenStreetMap and need no key. Satellite pictures come from a service that has to be
// named with a key when the website is built: VITE_ARCGIS_KEY (Esri) or VITE_MAPTILER_KEY. Such a key is public by design; its owner
// limits it to the addresses of this app. Without a key only the streets are offered.
export type Kind = 'streets' | 'satellite' | 'hybrid'
type Tiles = { url: string; options: TileLayerOptions }

const ESRI = String(import.meta.env.VITE_ARCGIS_KEY || ''), MAPTILER = String(import.meta.env.VITE_MAPTILER_KEY || '')
const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', streets: Tiles = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', options: { maxZoom: 19, attribution: OSM } }
// beyond the last picture that every place has, the picture is enlarged instead of left empty
const photo = { maxZoom: 19, maxNativeZoom: 18 }

function esri(): Partial<Record<Kind, Tiles[]>> {
  const by = 'Powered by <a href="https://www.esri.com">Esri</a> | Esri, Maxar, Earthstar Geographics', key = `?token=${ESRI}`
  const satellite = { url: 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' + key, options: { ...photo, attribution: by } }
  return { satellite: [satellite], hybrid: [satellite, { url: 'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/{z}/{y}/{x}' + key, options: { maxZoom: 19, tileSize: 512, zoomOffset: -1, attribution: OSM } }] }
}
function mapTiler(): Partial<Record<Kind, Tiles[]>> {
  const of = (id: string): Tiles[] => [{ url: `https://api.maptiler.com/maps/${id}/256/{z}/{x}/{y}{r}.jpg?key=${MAPTILER}`, options: { ...photo, attribution: `© <a href="https://www.maptiler.com/copyright/">MapTiler</a> ${OSM}` } }]
  return { satellite: of('satellite-v4'), hybrid: of('hybrid-v4') }
}
export const LAYERS: Partial<Record<Kind, Tiles[]>> = { streets: [streets], ...(ESRI ? esri() : MAPTILER ? mapTiler() : {}) }
export const KINDS = (['streets', 'satellite', 'hybrid'] as const).filter(k => LAYERS[k])
