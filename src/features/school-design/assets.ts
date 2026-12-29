import type {CustomModel, RoomType} from './types'

/**
 * Asset library.
 * Every asset is procedural: a list of primitive parts expressed as fractions of the object's
 * width (x), height (y) and depth (z). x/z run -0.5..0.5 from the centre, y runs 0..1 from the floor.
 * Because parts are normalised, one InstancedMesh per part can draw every copy of an asset.
 *
 * To add a licensed glTF model later, give the asset a `gltf` URL (a file under /public/assets/school).
 * The scene loads it lazily and falls back to the procedural parts while it loads or if it fails.
 */
export type Shape = 'box' | 'cyl' | 'sphere' | 'cone'
export type Finish = 'plastic' | 'matte' | 'wood' | 'metal' | 'glass' | 'emissive' | 'fabric'
export interface Part {
  shape: Shape
  p: [number, number, number]
  s: [number, number, number]
  /** 'main' uses the object's colour; otherwise a hex colour */
  c: string
  f?: Finish
  r?: [number, number, number]
}
export type Category = 'Blocks' | 'Campus' | 'Buildings' | 'Structure' | 'Rooms' | 'Doors & Windows' | 'Stairs' | 'Furniture' | 'Vehicles' | 'Landscape' | 'Decorations'
export const CATEGORIES: Category[] = ['Campus', 'Buildings', 'Structure', 'Rooms', 'Doors & Windows', 'Stairs', 'Furniture', 'Vehicles', 'Landscape', 'Decorations']

export interface AssetDef {
  key: string
  label: string
  category: Category
  w: number
  d: number
  h: number
  /** default height above the floor */
  y?: number
  color: string
  keywords?: string
  parts: Part[]
  /** flat surface drawn with a repeating texture instead of instancing */
  surface?: 'grass' | 'asphalt' | 'paving' | 'court' | 'track' | 'soil'
  seats?: number
  /** special library entries that create a building or a room instead of an object */
  special?: 'building' | 'room'
  roomType?: RoomType
  /** fit height to the floor height when placed (walls, stairs, pillars) */
  fullHeight?: boolean
  gltf?: string
  /** texture put on the main parts when placed (building blocks) */
  texture?: import('./textures').TextureKind
}

const box = (p: Part['p'], s: Part['s'], c = 'main', f?: Finish, r?: Part['r']): Part => ({shape: 'box', p, s, c, f, r})
const cyl = (p: Part['p'], s: Part['s'], c = 'main', f?: Finish, r?: Part['r']): Part => ({shape: 'cyl', p, s, c, f, r})
const sph = (p: Part['p'], s: Part['s'], c = 'main', f?: Finish): Part => ({shape: 'sphere', p, s, c, f})
const cone = (p: Part['p'], s: Part['s'], c = 'main', f?: Finish): Part => ({shape: 'cone', p, s, c, f})
const legs = (y: number, h: number, c: string, size = 0.06, inset = 0.42): Part[] =>
  [[-inset, -inset], [inset, -inset], [-inset, inset], [inset, inset]].map(([x, z]) => box([x, y, z], [size, h, size], c, 'metal'))

/** Round steel tube legs at the four corners, from the floor up to height y (fractions of the object). */
const tubeLegs = (y: number, ix: number, iz: number): Part[] => [[-ix, -iz], [ix, -iz], [-ix, iz], [ix, iz]].map(([x, z]) => ({shape: 'cyl', p: [x, 0, z], s: [0.05, y, 0.06], c: '#59626B', f: 'metal'}))
const STEEL = '#59626B', WOOD_DARK = '#6B4A2F', GLASS = '#9CCFE3', TYRE = '#22272B', LEAF = '#4F8A45', TRUNK = '#6E4B31', WHITE = '#F2F1EA'

const surface = (key: string, label: string, w: number, d: number, color: string, surfaceKind: AssetDef['surface'], keywords = ''): AssetDef =>
  ({key, label, category: 'Campus', w, d, h: 0.06, color, surface: surfaceKind, keywords, parts: [box([0, 0, 0], [1, 1, 1])]})

const stairsParts = (): Part[] => {
  const n = 12, parts: Part[] = []
  for (let i = 0; i < n; i++) parts.push(box([0, i / n, -0.5 + (i + 0.5) / n], [0.86, 1 / n, 1 / n]))
  parts.push(box([-0.47, 0.55, 0], [0.04, 0.9, 1], '#8C8577', 'metal'), box([0.47, 0.55, 0], [0.04, 0.9, 1], '#8C8577', 'metal'))
  return parts
}

/** Brick, plaster and roof textures are light patterns tinted by the colour; the others carry their own colour. */
export const tintedTexture = (t?: string) => t === 'brick' || t === 'plaster' || t === 'roof'

export const ASSETS: AssetDef[] = [
  // ---- Building blocks: 1 m cubes that snap to a 1 m grid and stack on any face ----
  ...([
    ['block_brick', 'Brick block', '#B5654A', 'brick', 'matte', 'red brick wall'],
    ['block_concrete', 'Concrete block', '#B8B4AC', 'concrete', 'matte', 'cement grey'],
    ['block_plaster', 'Painted wall block', '#F1ECE1', 'plaster', 'matte', 'white paint wall'],
    ['block_wood', 'Wood plank block', '#B98A5A', 'wood', 'wood', 'timber plank'],
    ['block_tiles', 'Floor tile block', '#ECE4D4', 'tiles', 'matte', 'floor tile'],
    ['block_stone', 'Paving stone block', '#A8A196', 'paving', 'matte', 'stone path'],
    ['block_grass', 'Grass block', '#7FAF5C', 'grass', 'fabric', 'lawn earth'],
    ['block_roof', 'Roof block', '#9C5B45', 'roof', 'matte', 'roof tile'],
  ] as const).map(([key, label, color, tex, f, kw]): AssetDef => ({key, label, category: 'Blocks', w: 1, d: 1, h: 1, color, texture: tex, keywords: 'block cube ' + kw, parts: [box([0, 0, 0], [1, 1, 1], 'main', f)]})),
  {key: 'block_glass', label: 'Glass block', category: 'Blocks', w: 1, d: 1, h: 1, color: '#BFE3EF', keywords: 'block cube window glass', parts: [box([0, 0, 0], [1, 1, 1], 'main', 'glass'), box([0, 0, 0], [1, 0.04, 1], '#E8EEF0', 'metal'), box([0, 0.96, 0], [1, 0.04, 1], '#E8EEF0', 'metal')]},
  {key: 'block_slab', label: 'Half slab', category: 'Blocks', w: 1, d: 1, h: 0.5, color: '#C9C2B4', texture: 'concrete', keywords: 'block half step slab', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'block_light', label: 'Light block', category: 'Blocks', w: 1, d: 1, h: 1, color: '#FFE9A8', keywords: 'block lamp glow light', parts: [box([0, 0, 0], [1, 1, 1], 'main', 'emissive')]},

  // ---- Campus ----
  surface('road', 'Internal road', 20, 6, '#4F575B', 'asphalt', 'street driveway'),
  surface('walkway', 'Walkway', 12, 2, '#C9C2B2', 'paving', 'path footpath'),
  surface('parking', 'Parking area', 14, 10, '#6A7174', 'asphalt', 'car park'),
  surface('bus_parking', 'Bus parking bay', 24, 8, '#5D6467', 'asphalt', 'bus stand'),
  surface('playground', 'Playground', 30, 20, '#7FAF62', 'grass', 'field ground'),
  surface('sports_court', 'Basketball court', 28, 15, '#B5673E', 'court', 'sports court basketball'),
  surface('running_track', 'Running track', 36, 20, '#B85C45', 'track', 'athletics sports'),
  surface('garden', 'Garden lawn', 10, 8, '#6FA557', 'grass', 'lawn green'),
  surface('open_space', 'Open space', 16, 12, '#D7D1BF', 'paving', 'assembly plaza courtyard'),
  surface('entrance_plaza', 'Main entrance plaza', 12, 8, '#CFC6B3', 'paving', 'entrance'),
  {key: 'boundary_wall', label: 'Boundary wall', category: 'Campus', w: 20, d: 0.25, h: 2.2, color: '#C9BFAE', keywords: 'compound fence',
    parts: [box([0, 0, 0], [1, 0.92, 1]), box([0, 0.92, 0], [1.0, 0.08, 1.4], '#9A8F7D')]},
  {key: 'gate', label: 'Main gate', category: 'Campus', w: 6, d: 0.4, h: 2.6, color: '#3F4C52', keywords: 'entrance gate',
    parts: [box([-0.47, 0, 0], [0.06, 1, 1], '#B9AC92'), box([0.47, 0, 0], [0.06, 1, 1], '#B9AC92'), box([0, 0.94, 0], [1, 0.06, 0.8], '#B9AC92'),
      ...Array.from({length: 13}, (_, i) => box([-0.42 + i * 0.07, 0.05, 0], [0.012, 0.8, 0.25], 'main', 'metal')),
      box([0, 0.12, 0], [0.86, 0.04, 0.3], 'main', 'metal'), box([0, 0.78, 0], [0.86, 0.04, 0.3], 'main', 'metal')]},
  {key: 'side_gate', label: 'Side gate', category: 'Campus', w: 2.5, d: 0.3, h: 2.2, color: '#3F4C52', keywords: 'wicket gate',
    parts: [box([-0.47, 0, 0], [0.08, 1, 1], '#B9AC92'), box([0.47, 0, 0], [0.08, 1, 1], '#B9AC92'),
      ...Array.from({length: 7}, (_, i) => box([-0.36 + i * 0.12, 0.05, 0], [0.02, 0.85, 0.3], 'main', 'metal'))]},
  {key: 'custom_gate', label: 'Custom gate (adjustable)', category: 'Campus', w: 4, d: 0.3, h: 2, color: '#2F3C45', keywords: 'sliding gate grill fence entrance',
    parts: [box([-0.49, 0, 0], [0.03, 1.05, 1.4], '#B9AC92'), box([0.49, 0, 0], [0.03, 1.05, 1.4], '#B9AC92'), box([0, 0.06, 0], [0.94, 0.05, 0.5], 'main', 'metal'), box([0, 0.9, 0], [0.94, 0.05, 0.5], 'main', 'metal'),
      ...Array.from({length: 15}, (_, i) => box([-0.44 + i * 0.063, 0.06, 0], [0.012, 0.86, 0.25], 'main', 'metal'))]},
  {key: 'outdoor_bench', label: 'Outdoor seating', category: 'Campus', w: 1.8, d: 0.6, h: 0.85, color: '#9C6B43', keywords: 'bench seat park',
    parts: [box([0, 0.48, 0.05], [1, 0.06, 0.7], 'main', 'wood'), box([0, 0.7, -0.4], [1, 0.25, 0.08], 'main', 'wood'),
      box([-0.42, 0, 0], [0.05, 0.5, 0.8], STEEL, 'metal'), box([0.42, 0, 0], [0.05, 0.5, 0.8], STEEL, 'metal')]},

  // ---- Buildings ----
  {key: 'building', label: 'Building block', category: 'Buildings', w: 30, d: 14, h: 3.4, color: '#E9D9BD', special: 'building', keywords: 'block wing academic', parts: []},
  {key: 'building_small', label: 'Small block', category: 'Buildings', w: 16, d: 10, h: 3.4, color: '#E7DCC7', special: 'building', keywords: 'admin office block', parts: []},
  {key: 'building_long', label: 'Long academic wing', category: 'Buildings', w: 48, d: 12, h: 3.4, color: '#EBD8B7', special: 'building', keywords: 'wing classrooms', parts: []},

  // ---- Structure ----
  {key: 'wall', label: 'Wall', category: 'Structure', w: 4, d: 0.2, h: 3.2, color: '#EFE7D8', fullHeight: true, keywords: 'partition', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'pillar', label: 'Pillar', category: 'Structure', w: 0.45, d: 0.45, h: 3.2, color: '#D9CFBD', fullHeight: true, keywords: 'column', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'round_pillar', label: 'Round pillar', category: 'Structure', w: 0.5, d: 0.5, h: 3.2, color: '#E2D8C6', fullHeight: true, keywords: 'column', parts: [cyl([0, 0, 0], [1, 1, 1])]},
  {key: 'corridor', label: 'Corridor floor', category: 'Structure', w: 20, d: 2.4, h: 0.04, color: '#D4CDBE', keywords: 'passage verandah', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'ramp', label: 'Ramp', category: 'Structure', w: 1.5, d: 6, h: 0.6, color: '#C9C2B4', keywords: 'wheelchair access slope',
    parts: [...Array.from({length: 16}, (_, i) => box([0, 0, -0.5 + (i + 0.5) / 16], [1, (i + 1) / 16, 1 / 16])),
      box([-0.5, 0.2, 0], [0.03, 1.6, 1], STEEL, 'metal'), box([0.5, 0.2, 0], [0.03, 1.6, 1], STEEL, 'metal')]},
  {key: 'floor_slab', label: 'Floor slab', category: 'Structure', w: 6, d: 6, h: 0.15, color: '#D9D3C7', keywords: 'floor platform deck', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'ceiling_panel', label: 'Ceiling', category: 'Structure', w: 6, d: 6, h: 0.06, y: 3.1, color: '#F1EFE9', keywords: 'false ceiling roof inside', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'balcony', label: 'Balcony', category: 'Structure', w: 6, d: 1.5, h: 1.1, color: '#D8CFBE', keywords: 'verandah railing',
    parts: [box([0, 0, 0], [1, 0.12, 1]), box([0, 0.12, 0.47], [1, 0.08, 0.06], '#8A8377', 'metal'), box([0, 0.9, 0.47], [1, 0.06, 0.06], '#8A8377', 'metal'),
      ...Array.from({length: 11}, (_, i) => box([-0.45 + i * 0.09, 0.12, 0.47], [0.012, 0.8, 0.03], '#8A8377', 'metal'))]},
  {key: 'roof_slab', label: 'Roof slab / canopy', category: 'Structure', w: 6, d: 4, h: 0.2, y: 3, color: '#B7AFA2', keywords: 'shade canopy', parts: [box([0, 0, 0], [1, 1, 1])]},

  // ---- Rooms ----
  ...([['classroom', 'Classroom', 10, 8], ['laboratory', 'Laboratory', 10, 7], ['computer_lab', 'Computer Lab', 10, 7], ['library', 'Library', 12, 8],
    ['staff_room', 'Staff Room', 8, 6], ['principal_room', 'Principal Room', 6, 5], ['office', 'Office', 6, 5], ['exam_hall', 'Examination Hall', 14, 10],
    ['auditorium', 'Auditorium', 18, 12], ['storage', 'Storage Room', 4, 4], ['meeting_room', 'Meeting Room', 7, 5], ['washroom', 'Washroom', 5, 5]] as [RoomType, string, number, number][])
    .map(([roomType, label, w, d]): AssetDef => ({key: 'room_' + roomType, label, category: 'Rooms', w, d, h: 3, color: '#F3E8D2', special: 'room', roomType, parts: [], keywords: 'room ' + roomType})),

  // ---- Doors & windows ----
  {key: 'door', label: 'Door', category: 'Doors & Windows', w: 1, d: 0.26, h: 2.1, color: '#8A5E3B', keywords: 'entry',
    parts: [box([0, 0, 0], [1, 1, 0.3], 'main', 'wood'), box([-0.5, 0, 0], [0.08, 1.02, 1], '#5E4129', 'wood'), box([0.5, 0, 0], [0.08, 1.02, 1], '#5E4129', 'wood'),
      box([0, 0.98, 0], [1.08, 0.05, 1], '#5E4129', 'wood'), sph([0.36, 0.48, 0.3], [0.06, 0.03, 0.2], '#D6B56B', 'metal')]},
  {key: 'double_door', label: 'Double door', category: 'Doors & Windows', w: 1.8, d: 0.26, h: 2.3, color: '#8A5E3B', keywords: 'main entry',
    parts: [box([-0.25, 0, 0], [0.48, 1, 0.3], 'main', 'wood'), box([0.25, 0, 0], [0.48, 1, 0.3], 'main', 'wood'), box([0, 0.98, 0], [1.04, 0.05, 1], '#5E4129', 'wood'),
      box([-0.15, 0.6, 0.15], [0.18, 0.25, 0.2], GLASS, 'glass'), box([0.15, 0.6, 0.15], [0.18, 0.25, 0.2], GLASS, 'glass')]},
  {key: 'sliding_door', label: 'Sliding door', category: 'Doors & Windows', w: 2, d: 0.2, h: 2.2, color: '#6F7A82', keywords: 'glass slide entry',
    parts: [box([-0.24, 0, -0.15], [0.5, 1, 0.3], GLASS, 'glass'), box([0.24, 0, 0.15], [0.5, 1, 0.3], GLASS, 'glass'), box([0, 0.97, 0], [1, 0.03, 1], 'main', 'metal'),
      box([-0.49, 0, -0.15], [0.02, 1, 0.3], 'main', 'metal'), box([0.49, 0, 0.15], [0.02, 1, 0.3], 'main', 'metal'), box([0, 0, 0], [1, 0.015, 1], 'main', 'metal')]},
  {key: 'window', label: 'Window', category: 'Doors & Windows', w: 1.5, d: 0.26, h: 1.2, y: 0.9, color: '#F2F1EA', keywords: 'glass',
    parts: [box([0, 0.04, 0], [0.96, 0.92, 0.3], GLASS, 'glass'), box([0, 0, 0], [1, 0.06, 1]), box([0, 0.94, 0], [1, 0.06, 1]), box([-0.48, 0, 0], [0.04, 1, 1]),
      box([0.48, 0, 0], [0.04, 1, 1]), box([0, 0, 0], [0.03, 1, 1]), box([0, 0.48, 0], [1, 0.03, 1])]},
  {key: 'ventilator', label: 'Ventilator', category: 'Doors & Windows', w: 0.9, d: 0.26, h: 0.45, y: 2.3, color: '#F2F1EA',
    parts: [box([0, 0, 0], [1, 1, 0.4], GLASS, 'glass'), box([0, 0, 0], [1, 0.1, 1]), box([0, 0.9, 0], [1, 0.1, 1])]},

  // ---- Stairs ----
  {key: 'stairs', label: 'Staircase', category: 'Stairs', w: 2.4, d: 5, h: 3.4, color: '#CFC8BA', fullHeight: true, keywords: 'steps climb', parts: stairsParts()},
  {key: 'elevator', label: 'Elevator', category: 'Stairs', w: 2.2, d: 2.2, h: 3.2, color: '#B8BEC4', fullHeight: true, keywords: 'lift',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'metal'), box([0, 0.02, 0.5], [0.5, 0.7, 0.04], '#D9DEE2', 'metal'), box([0, 0.02, 0.5], [0.01, 0.7, 0.06], '#8D949B', 'metal')]},

  // ---- Furniture ----
  {key: 'desk_single', label: 'Single student desk', category: 'Furniture', w: 0.7, d: 0.55, h: 0.76, color: '#B98552', seats: 1, keywords: 'desk student exam',
    parts: [box([0, 0.92, 0], [1, 0.08, 1], 'main', 'wood'), box([0, 0.9, 0.44], [0.98, 0.02, 0.1], WOOD_DARK, 'wood'),
      box([0, 0.5, -0.47], [0.96, 0.4, 0.03], 'main', 'wood'), box([0, 0.66, 0], [0.94, 0.03, 0.9], WOOD_DARK, 'wood'),
      ...tubeLegs(0.92, 0.45, 0.44), box([0, 0.12, -0.44], [0.9, 0.04, 0.05], STEEL, 'metal'), box([0, 0.12, 0.44], [0.9, 0.04, 0.05], STEEL, 'metal')]},
  {key: 'bench2', label: 'Two-seat bench', category: 'Furniture', w: 1.2, d: 0.75, h: 0.76, color: '#B07A47', seats: 2, keywords: 'bench desk student exam 2',
    parts: [
      // inclined desk top with a pencil groove, book shelf and a front modesty panel
      box([0, 0.92, -0.22], [1, 0.08, 0.52], 'main', 'wood', [0.06, 0, 0]), box([0, 0.985, -0.46], [0.99, 0.02, 0.06], WOOD_DARK, 'wood'),
      box([0, 0.66, -0.22], [0.97, 0.03, 0.46], WOOD_DARK, 'wood'), box([0, 0.4, -0.47], [0.98, 0.5, 0.03], 'main', 'wood'),
      // seat and backrest
      box([0, 0.55, 0.28], [1, 0.07, 0.36], 'main', 'wood'), box([0, 0.7, 0.47], [1, 0.2, 0.04], 'main', 'wood', [-0.12, 0, 0]),
      // tubular steel frame
      ...[-0.47, 0.47].flatMap(x => [cyl([x, 0, -0.42], [0.03, 0.92, 0.04], STEEL, 'metal'), cyl([x, 0, 0.45], [0.03, 0.72, 0.04], STEEL, 'metal'),
        box([x, 0, 0.02], [0.035, 0.04, 0.92], STEEL, 'metal'), box([x, 0.5, 0.02], [0.03, 0.04, 0.9], STEEL, 'metal')])]},
  {key: 'bench3', label: 'Three-seat bench', category: 'Furniture', w: 1.65, d: 0.75, h: 0.76, color: '#A87444', seats: 3, keywords: 'bench desk student exam 3',
    parts: [
      // inclined desk top with a pencil groove, book shelf and a front modesty panel
      box([0, 0.92, -0.22], [1, 0.08, 0.52], 'main', 'wood', [0.06, 0, 0]), box([0, 0.985, -0.46], [0.99, 0.02, 0.06], WOOD_DARK, 'wood'),
      box([0, 0.66, -0.22], [0.97, 0.03, 0.46], WOOD_DARK, 'wood'), box([0, 0.4, -0.47], [0.98, 0.5, 0.03], 'main', 'wood'),
      // seat and backrest
      box([0, 0.55, 0.28], [1, 0.07, 0.36], 'main', 'wood'), box([0, 0.7, 0.47], [1, 0.2, 0.04], 'main', 'wood', [-0.12, 0, 0]),
      // tubular steel frame
      ...[-0.47, 0.47].flatMap(x => [cyl([x, 0, -0.42], [0.03, 0.92, 0.04], STEEL, 'metal'), cyl([x, 0, 0.45], [0.03, 0.72, 0.04], STEEL, 'metal'),
        box([x, 0, 0.02], [0.035, 0.04, 0.92], STEEL, 'metal'), box([x, 0.5, 0.02], [0.03, 0.04, 0.9], STEEL, 'metal')]),
      cyl([0, 0, 0.45], [0.022, 0.55, 0.04], STEEL, 'metal'), cyl([0, 0, -0.42], [0.022, 0.92, 0.04], STEEL, 'metal')]},
  {key: 'chair', label: 'Student chair', category: 'Furniture', w: 0.45, d: 0.45, h: 0.85, color: '#3E6E8E', seats: 1, keywords: 'seat plastic',
    parts: [box([0, 0.52, 0.02], [0.96, 0.06, 0.92], 'main', 'plastic'), box([0, 0.6, -0.44], [0.94, 0.4, 0.07], 'main', 'plastic', [-0.14, 0, 0]),
      ...tubeLegs(0.52, 0.42, 0.42), box([0, 0.3, -0.42], [0.85, 0.03, 0.04], STEEL, 'metal')]},
  {key: 'exam_chair_desk', label: 'Exam chair with writing pad', category: 'Furniture', w: 0.62, d: 0.7, h: 0.9, color: '#3D5A6C', seats: 1, keywords: 'exam desk chair tablet arm seat student',
    parts: [box([-0.08, 0.48, 0.05], [0.72, 0.06, 0.62], 'main', 'plastic'), box([-0.08, 0.56, 0.42], [0.7, 0.4, 0.06], 'main', 'plastic', [0.14, 0, 0]),
      box([0.22, 0.8, -0.2], [0.55, 0.04, 0.55], '#C9A27A', 'wood'), cyl([0.38, 0.5, 0.05], [0.03, 0.3, 0.03], STEEL, 'metal'), box([0.38, 0.5, -0.08], [0.03, 0.03, 0.3], STEEL, 'metal'),
      ...[[-0.4, -0.22], [0.24, -0.22], [-0.4, 0.32], [0.24, 0.32]].map(([x, z]) => cyl([x, 0, z], [0.035, 0.48, 0.03], STEEL, 'metal'))]},
  {key: 'auditorium_seat', label: 'Auditorium seat', category: 'Furniture', w: 0.56, d: 0.62, h: 1.0, color: '#7A2E35', keywords: 'theatre hall chair seating upholstered',
    parts: [box([0, 0.42, 0.04], [0.8, 0.1, 0.72], 'main', 'fabric'), box([0, 0.48, -0.38], [0.8, 0.52, 0.12], 'main', 'fabric', [-0.12, 0, 0]),
      ...[-0.45, 0.45].flatMap(x => [box([x, 0, -0.05], [0.08, 0.62, 0.8], '#2E3338', 'metal'), box([x, 0.62, 0.02], [0.1, 0.04, 0.7], '#5A3E2B', 'wood')])]},
  {key: 'podium', label: 'Podium / lectern', category: 'Furniture', w: 0.7, d: 0.5, h: 1.15, color: '#7B5234', keywords: 'lectern stage speech',
    parts: [box([0, 0, 0.02], [0.9, 0.92, 0.9], 'main', 'wood'), box([0, 0.9, 0], [1, 0.08, 1], WOOD_DARK, 'wood', [0.22, 0, 0]),
      box([0, 0, 0], [1, 0.04, 1], WOOD_DARK, 'wood'), box([0, 0.45, 0.47], [0.5, 0.18, 0.02], '#D6B56B', 'metal')]},
  {key: 'stage', label: 'Stage platform', category: 'Structure', w: 6, d: 3, h: 0.6, color: '#8A5E3B', keywords: 'auditorium dais platform',
    parts: [box([0, 0, 0], [1, 0.92, 1], '#4A4F55', 'matte'), box([0, 0.92, 0], [1.005, 0.08, 1.01], 'main', 'wood'), box([0, 0, 0.5], [0.3, 0.45, 0.2], '#4A4F55', 'matte')]},
  {key: 'teacher_table', label: 'Teacher table', category: 'Furniture', w: 1.4, d: 0.75, h: 0.78, color: '#8B5E3A', keywords: 'desk staff',
    parts: [box([0, 0.94, 0], [1, 0.06, 1], 'main', 'wood'), box([-0.36, 0, 0], [0.26, 0.94, 0.95], 'main', 'wood'), box([0.46, 0, 0], [0.06, 0.94, 0.95], 'main', 'wood'),
      box([-0.36, 0.6, 0.48], [0.22, 0.02, 0.02], '#D6B56B', 'metal')]},
  {key: 'teacher_chair', label: 'Teacher chair', category: 'Furniture', w: 0.55, d: 0.55, h: 1.05, color: '#2F3C45', keywords: 'office chair',
    parts: [box([0, 0.44, 0], [1, 0.08, 1], 'main', 'fabric'), box([0, 0.52, -0.44], [0.9, 0.48, 0.1], 'main', 'fabric'), cyl([0, 0.1, 0], [0.1, 0.34, 0.1], STEEL, 'metal'), cyl([0, 0, 0], [0.8, 0.06, 0.8], STEEL, 'metal')]},
  {key: 'blackboard', label: 'Blackboard', category: 'Furniture', w: 3.6, d: 0.08, h: 1.2, y: 0.9, color: '#26473D', keywords: 'chalk board',
    parts: [box([0, 0.04, 0], [0.98, 0.92, 0.6]), box([0, 0, 0], [1, 0.04, 1], '#8A6A48', 'wood'), box([0, 0.96, 0], [1, 0.04, 1], '#8A6A48', 'wood'), box([0, -0.02, 0.9], [0.9, 0.03, 2.5], '#8A6A48', 'wood')]},
  {key: 'whiteboard', label: 'Whiteboard', category: 'Furniture', w: 2.4, d: 0.06, h: 1.2, y: 0.9, color: '#F7F8F6', keywords: 'marker board',
    parts: [box([0, 0.03, 0], [0.98, 0.94, 0.5]), box([0, 0, 0], [1, 0.03, 1], '#B5BBC0', 'metal'), box([0, 0.97, 0], [1, 0.03, 1], '#B5BBC0', 'metal'), box([0, -0.02, 1], [0.6, 0.03, 2], '#B5BBC0', 'metal')]},
  {key: 'smartboard', label: 'Smart board', category: 'Furniture', w: 2.2, d: 0.1, h: 1.3, y: 0.85, color: '#111418', keywords: 'interactive display tv',
    parts: [box([0, 0, 0], [1, 1, 1]), box([0, 0.06, 0.55], [0.94, 0.88, 0.1], '#2B6CB0', 'emissive')]},
  {key: 'bookshelf', label: 'Bookshelf', category: 'Furniture', w: 1.2, d: 0.35, h: 2, color: '#8E6440', keywords: 'books rack library',
    parts: [box([-0.48, 0, 0], [0.04, 1, 1], 'main', 'wood'), box([0.48, 0, 0], [0.04, 1, 1], 'main', 'wood'), box([0, 0, -0.48], [1, 1, 0.04], 'main', 'wood'),
      ...[0, 0.25, 0.5, 0.75, 0.98].map(y => box([0, y, 0], [1, 0.02, 1], 'main', 'wood')),
      ...[0.03, 0.28, 0.53, 0.78].flatMap((y, row) => [-0.3, -0.05, 0.22].map((x, i) => box([x, y, 0.05], [0.18, 0.18, 0.75], ['#B5473A', '#3F6E9E', '#C89B3C', '#4D8B5B'][(row + i) % 4], 'matte')))]},
  {key: 'cupboard', label: 'Cupboard', category: 'Furniture', w: 1, d: 0.5, h: 1.9, color: '#7D8A92', keywords: 'almirah steel storage',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'metal'), box([0, 0.02, 0.5], [0.005, 0.96, 0.04], '#4C565C', 'metal'), box([-0.06, 0.5, 0.52], [0.03, 0.06, 0.06], '#D6D9DB', 'metal'), box([0.06, 0.5, 0.52], [0.03, 0.06, 0.06], '#D6D9DB', 'metal')]},
  {key: 'ceiling_fan', label: 'Ceiling fan', category: 'Furniture', w: 1.2, d: 1.2, h: 0.4, y: 2.6, color: '#D8DCDF', keywords: 'fan',
    parts: [cyl([0, 0.35, 0], [0.03, 0.65, 0.03], STEEL, 'metal'), cyl([0, 0.2, 0], [0.18, 0.2, 0.18], 'main', 'metal'),
      box([0.25, 0.25, 0], [0.5, 0.04, 0.1]), box([-0.25, 0.25, 0], [0.5, 0.04, 0.1]), box([0, 0.25, 0.25], [0.1, 0.04, 0.5])]},
  {key: 'wall_fan', label: 'Wall fan', category: 'Furniture', w: 0.45, d: 0.35, h: 0.45, y: 2.1, color: '#E3E6E8', keywords: 'fan',
    parts: [box([0, 0.3, -0.42], [0.3, 0.4, 0.16], STEEL, 'metal'), cyl([0, 0.12, 0.1], [0.95, 0.85, 0.25], 'main', 'metal', [Math.PI / 2, 0, 0])]},
  {key: 'tube_light', label: 'Tube light', category: 'Furniture', w: 1.25, d: 0.1, h: 0.06, y: 2.85, color: '#FFF6D8', keywords: 'light lamp',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'emissive')]},
  {key: 'ceiling_light', label: 'Panel light', category: 'Furniture', w: 0.6, d: 0.6, h: 0.05, y: 2.9, color: '#FFF6D8', keywords: 'light lamp',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'emissive')]},
  {key: 'dustbin', label: 'Dustbin', category: 'Furniture', w: 0.4, d: 0.4, h: 0.55, color: '#3C8C5A', keywords: 'bin waste',
    parts: [cyl([0, 0, 0], [1, 0.95, 1]), cyl([0, 0.95, 0], [1.05, 0.05, 1.05], '#2C6A44')]},
  {key: 'lab_table', label: 'Lab table', category: 'Furniture', w: 2.4, d: 0.9, h: 0.9, color: '#E8E4DC', seats: 4, keywords: 'science bench',
    parts: [box([0, 0.94, 0], [1, 0.06, 1], '#2E3338'), box([0, 0, 0], [0.98, 0.94, 0.96]), cyl([0.35, 1, 0], [0.03, 0.25, 0.06], STEEL, 'metal')]},
  {key: 'computer_desk', label: 'Computer desk', category: 'Furniture', w: 1.2, d: 0.7, h: 0.76, color: '#C9A274', seats: 1, keywords: 'pc monitor',
    parts: [box([0, 0.94, 0], [1, 0.06, 1], 'main', 'wood'), ...legs(0, 0.94, STEEL, 0.04, 0.45), box([0, 1, -0.2], [0.45, 0.5, 0.05], '#1C2126'), box([0, 1.02, -0.17], [0.42, 0.44, 0.02], '#3E7CB1', 'emissive'), box([0, 1, 0.15], [0.4, 0.02, 0.2], '#2B3036')]},

  // ---- Vehicles ----
  {key: 'school_bus', label: 'School bus', category: 'Vehicles', w: 10, d: 2.5, h: 3, color: '#E9B021', keywords: 'bus transport',
    parts: [box([0, 0.12, 0], [1, 0.8, 1], 'main', 'metal'), box([0, 0.5, 0], [0.92, 0.26, 1.01], GLASS, 'glass'), box([0.497, 0.45, 0], [0.01, 0.3, 0.9], GLASS, 'glass'),
      box([0, 0.3, 0], [1.005, 0.04, 1.005], '#1F2326'),
      ...[-0.36, 0.32].flatMap(x => [-0.45, 0.45].map(z => cyl([x, 0, z], [0.1, 0.12, 0.4], TYRE, 'matte', [Math.PI / 2, 0, 0])))]},
  {key: 'car', label: 'Car', category: 'Vehicles', w: 4.4, d: 1.8, h: 1.5, color: '#C9473B', keywords: 'staff car',
    parts: [box([0, 0.18, 0], [1, 0.38, 1], 'main', 'metal'), box([-0.05, 0.56, 0], [0.55, 0.36, 0.9], GLASS, 'glass'), box([-0.05, 0.9, 0], [0.5, 0.04, 0.88], 'main', 'metal'),
      ...[-0.32, 0.32].flatMap(x => [-0.45, 0.45].map(z => cyl([x, 0, z], [0.15, 0.22, 0.4], TYRE, 'matte', [Math.PI / 2, 0, 0])))]},
  {key: 'van', label: 'Loading van', category: 'Vehicles', w: 5, d: 2, h: 2.2, color: '#F2F2EE', keywords: 'transport van delivery goods',
    parts: [box([0, 0.14, 0], [1, 0.78, 1], 'main', 'metal'), box([0.4, 0.5, 0], [0.2, 0.3, 1.01], GLASS, 'glass'), box([-0.1, 0.55, 0], [0.5, 0.2, 1.01], GLASS, 'glass'),
      ...[-0.3, 0.3].flatMap(x => [-0.45, 0.45].map(z => cyl([x, 0, z], [0.14, 0.15, 0.4], TYRE, 'matte', [Math.PI / 2, 0, 0])))]},
  {key: 'mini_truck', label: 'Transport truck', category: 'Vehicles', w: 6, d: 2.2, h: 2.6, color: '#3B6EA5', keywords: 'truck lorry',
    parts: [box([0.36, 0.14, 0], [0.28, 0.66, 1], 'main', 'metal'), box([0.43, 0.48, 0], [0.12, 0.25, 1.01], GLASS, 'glass'), box([-0.14, 0.18, 0], [0.7, 0.8, 1], '#D9D7CF', 'metal'),
      ...[-0.36, 0.3].flatMap(x => [-0.45, 0.45].map(z => cyl([x, 0, z], [0.13, 0.17, 0.4], TYRE, 'matte', [Math.PI / 2, 0, 0])))]},

  // ---- Landscape ----
  {key: 'tree', label: 'Shade tree', category: 'Landscape', w: 4, d: 4, h: 6, color: LEAF, keywords: 'neem banyan',
    parts: [cyl([0, 0, 0], [0.08, 0.5, 0.08], TRUNK, 'wood'), sph([0, 0.6, 0], [1, 0.55, 1]), sph([0.2, 0.78, 0.1], [0.6, 0.35, 0.6], '#6A9F4D')]},
  {key: 'conifer', label: 'Ashoka tree', category: 'Landscape', w: 1.6, d: 1.6, h: 6, color: '#3F7A43', keywords: 'pine tall tree',
    parts: [cyl([0, 0, 0], [0.12, 0.2, 0.12], TRUNK, 'wood'), cone([0, 0.15, 0], [1, 0.85, 1])]},
  {key: 'palm', label: 'Palm tree', category: 'Landscape', w: 3, d: 3, h: 6, color: '#5E9A3F', keywords: 'coconut',
    parts: [cyl([0, 0, 0], [0.07, 0.9, 0.07], '#8D6E4E', 'wood'), ...[0, 1, 2, 3, 4].map(i => box([Math.cos(i * 1.26) * 0.25, 0.86, Math.sin(i * 1.26) * 0.25], [0.5, 0.03, 0.12], 'main', 'matte', [0, -i * 1.26, -0.35]))]},
  {key: 'shrub', label: 'Plant / shrub', category: 'Landscape', w: 1.2, d: 1.2, h: 1, color: '#4D8A3F', keywords: 'bush',
    parts: [sph([0, 0, 0], [1, 1, 1]), sph([0.25, 0.25, 0.1], [0.6, 0.6, 0.6], '#68A24F')]},
  {key: 'flower_bed', label: 'Flower bed', category: 'Landscape', w: 3, d: 1.2, h: 0.5, color: '#7A5A3C', keywords: 'flowers garden',
    parts: [box([0, 0, 0], [1, 0.5, 1]), ...Array.from({length: 10}, (_, i) => sph([-0.42 + i * 0.094, 0.5, (i % 2 ? 0.18 : -0.18)], [0.1, 0.5, 0.3], ['#E2574C', '#F2C14E', '#E77FB3', '#F4F1E8'][i % 4]))]},
  {key: 'grass_patch', label: 'Grass patch', category: 'Landscape', w: 6, d: 6, h: 0.05, color: '#6FAA55', surface: 'grass', keywords: 'lawn', parts: [box([0, 0, 0], [1, 1, 1])]},
  {key: 'potted_plant', label: 'Potted plant', category: 'Landscape', w: 0.5, d: 0.5, h: 1.1, color: '#4F8A45', keywords: 'pot indoor plant',
    parts: [cyl([0, 0, 0], [0.7, 0.35, 0.7], '#B5653F'), sph([0, 0.35, 0], [1, 0.65, 1])]},
  {key: 'swing', label: 'Swing set', category: 'Landscape', w: 4, d: 2, h: 2.6, color: '#C8463B', keywords: 'playground equipment',
    parts: [box([-0.48, 0, 0], [0.03, 1, 0.06], 'main', 'metal', [0.35, 0, 0]), box([-0.48, 0, 0], [0.03, 1, 0.06], 'main', 'metal', [-0.35, 0, 0]),
      box([0.48, 0, 0], [0.03, 1, 0.06], 'main', 'metal', [0.35, 0, 0]), box([0.48, 0, 0], [0.03, 1, 0.06], 'main', 'metal', [-0.35, 0, 0]),
      box([0, 0.96, 0], [1, 0.03, 0.05], 'main', 'metal'), ...[-0.22, 0.22].flatMap(x => [box([x, 0.18, 0], [0.12, 0.02, 0.2], '#2F3C45'), box([x - 0.05, 0.2, 0], [0.004, 0.76, 0.01], STEEL, 'metal'), box([x + 0.05, 0.2, 0], [0.004, 0.76, 0.01], STEEL, 'metal')])]},
  {key: 'slide', label: 'Slide', category: 'Landscape', w: 1, d: 4, h: 2.2, color: '#2E7FC0', keywords: 'playground equipment',
    parts: [box([0, 0, -0.38], [0.9, 0.8, 0.2], '#E3B23C'), box([0, 0.3, 0.1], [0.7, 0.04, 0.9], 'main', 'matte', [0.45, 0, 0])]},
  {key: 'seesaw', label: 'Seesaw', category: 'Landscape', w: 3.2, d: 0.5, h: 0.9, color: '#E3B23C', keywords: 'playground equipment teeter',
    parts: [box([0, 0, 0], [0.08, 0.55, 0.6], '#C8463B', 'metal'), box([0, 0.5, 0], [1, 0.06, 0.5], 'main', 'wood', [0, 0, 0.12]), box([-0.44, 0.55, 0], [0.02, 0.3, 0.6], STEEL, 'metal'), box([0.44, 0.4, 0], [0.02, 0.3, 0.6], STEEL, 'metal')]},
  {key: 'merry_go_round', label: 'Merry-go-round', category: 'Landscape', w: 2.6, d: 2.6, h: 1, color: '#2E7FC0', keywords: 'playground equipment roundabout',
    parts: [cyl([0, 0, 0], [1, 0.18, 1], 'main', 'metal'), cyl([0, 0, 0], [0.08, 1, 0.08], STEEL, 'metal'), box([0, 0.85, 0], [0.9, 0.04, 0.04], '#E3B23C', 'metal'), box([0, 0.85, 0], [0.04, 0.04, 0.9], '#E3B23C', 'metal')]},
  {key: 'street_light', label: 'Street light', category: 'Landscape', w: 0.6, d: 1.4, h: 6, color: '#4A5359', keywords: 'lamp post pole',
    parts: [cyl([0, 0, 0], [0.2, 1, 0.08], 'main', 'metal'), box([0, 0.97, 0.2], [0.15, 0.03, 0.5], 'main', 'metal'), box([0, 0.95, 0.42], [0.5, 0.03, 0.15], '#FFF3C4', 'emissive')]},
  {key: 'flag_pole', label: 'Flag pole', category: 'Decorations', w: 2, d: 2, h: 8, color: '#D9DADB', keywords: 'flag assembly',
    parts: [box([0, 0, 0], [1, 0.05, 1], '#C9C2B2'), cyl([0, 0.05, 0], [0.04, 0.95, 0.04], 'main', 'metal'), box([0.22, 0.82, 0], [0.4, 0.04, 0.01], '#FF9933'), box([0.22, 0.78, 0], [0.4, 0.04, 0.01], '#FFFFFF'), box([0.22, 0.74, 0], [0.4, 0.04, 0.01], '#138808')]},

  // ---- Decorations ----
  {key: 'notice_board', label: 'Notice board', category: 'Decorations', w: 1.2, d: 0.05, h: 0.9, y: 1.1, color: '#B8875A', keywords: 'bulletin cork',
    parts: [box([0, 0, 0], [1, 1, 1], '#6B4A2F', 'wood'), box([0, 0.05, 0.4], [0.92, 0.9, 0.4]), box([-0.2, 0.5, 0.8], [0.2, 0.25, 0.2], WHITE), box([0.2, 0.3, 0.8], [0.25, 0.3, 0.2], '#F4E07A')]},
  {key: 'wall_clock', label: 'Wall clock', category: 'Decorations', w: 0.35, d: 0.05, h: 0.35, y: 2.2, color: '#F7F6F2', keywords: 'time',
    parts: [cyl([0, 0, 0], [1, 1, 1], 'main', 'matte', [Math.PI / 2, 0, 0]), cyl([0, 0, 0.3], [0.9, 0.9, 0.4], '#2B3036', 'matte', [Math.PI / 2, 0, 0])]},
  {key: 'chart_poster', label: 'Chart / poster', category: 'Decorations', w: 0.8, d: 0.02, h: 1, y: 1.3, color: '#F3E7C9', keywords: 'decoration classroom',
    parts: [box([0, 0, 0], [1, 1, 1]), box([0, 0.6, 0.6], [0.7, 0.25, 0.5], '#D97706'), box([0, 0.2, 0.6], [0.7, 0.25, 0.5], '#2E7FC0')]},
  {key: 'globe', label: 'Globe', category: 'Decorations', w: 0.4, d: 0.4, h: 0.55, color: '#3F7CB1', keywords: 'geography',
    parts: [cyl([0, 0, 0], [0.6, 0.06, 0.6], '#6B4A2F', 'wood'), cyl([0, 0.06, 0], [0.06, 0.3, 0.06], '#C9A55A', 'metal'), sph([0, 0.32, 0], [1, 0.68, 1])]},
  {key: 'water_cooler', label: 'Water cooler', category: 'Decorations', w: 0.6, d: 0.5, h: 1.4, color: '#D8DEE2', keywords: 'drinking water',
    parts: [box([0, 0, 0], [1, 0.75, 1], 'main', 'metal'), cyl([0, 0.75, 0], [0.6, 0.25, 0.6], '#9CCFE3', 'glass')]},
  {key: 'planter_box', label: 'Planter box', category: 'Decorations', w: 1.5, d: 0.5, h: 0.8, color: '#B9AC92', keywords: 'plants corridor',
    parts: [box([0, 0, 0], [1, 0.55, 1]), sph([-0.25, 0.55, 0], [0.45, 0.6, 0.9], LEAF), sph([0.25, 0.55, 0], [0.45, 0.55, 0.9], '#6A9F4D')]},
  // ---- Classroom benches in other models. The number of seats is set on each bench. ----
  {key: 'bench_wood', label: 'Traditional wooden bench', category: 'Furniture', w: 1.2, d: 0.85, h: 0.76, color: '#8A5A34', seats: 2, keywords: 'bench desk student classic teak old',
    parts: [box([0, 0.9, -0.24], [1, 0.1, 0.48], 'main', 'wood', [0.05, 0, 0]), box([0, 0.52, -0.24], [0.94, 0.04, 0.42], WOOD_DARK, 'wood'), box([0, 0.54, 0.32], [1, 0.08, 0.34], 'main', 'wood'),
      ...[-0.46, 0.46].flatMap(x => [box([x, 0, -0.4], [0.07, 0.9, 0.09], 'main', 'wood'), box([x, 0, -0.08], [0.07, 0.9, 0.09], 'main', 'wood'), box([x, 0, 0.21], [0.07, 0.54, 0.08], 'main', 'wood'), box([x, 0, 0.44], [0.07, 0.54, 0.08], 'main', 'wood'), box([x, 0.12, 0.02], [0.05, 0.07, 0.86], WOOD_DARK, 'wood')]),
      box([0, 0.14, -0.08], [0.9, 0.06, 0.05], WOOD_DARK, 'wood')]},
  ...([2, 3, 4] as const).map((n): AssetDef => ({key: n === 2 ? 'bench_modern' : 'bench_modern' + n, label: 'Modern student desk, ' + n + ' seats', category: 'Furniture', w: n * 0.6, d: 0.95, h: 0.76, color: '#E9DFCB', seats: n, keywords: 'bench desk student modern plastic chair',
    parts: [box([0, 0.94, -0.24], [1, 0.05, 0.5], 'main', 'plastic'), box([0, 0.72, -0.24], [0.96, 0.03, 0.42], '#8E99A3', 'metal'), box([0, 0.42, -0.47], [0.96, 0.4, 0.02], '#4B7BA6', 'plastic'),
      ...[-0.47, 0.47].flatMap(x => [box([x, 0, -0.24], [0.025, 0.94, 0.05], '#8E99A3', 'metal'), box([x, 0, -0.24], [0.03, 0.04, 0.5], '#8E99A3', 'metal')]),
      ...Array.from({length: n}, (_, i) => (i + 0.5) / n - 0.5).flatMap(x => [box([x, 0.54, 0.22], [0.62 / n, 0.05, 0.38], '#3E74A3', 'plastic'), box([x, 0.62, 0.44], [0.6 / n, 0.44, 0.04], '#3E74A3', 'plastic', [0.12, 0, 0]),
        ...[-0.26, 0.26].flatMap(k => [box([x + k / n, 0, 0.08], [0.05 / n, 0.54, 0.03], '#8E99A3', 'metal'), box([x + k / n, 0, 0.4], [0.05 / n, 0.54, 0.03], '#8E99A3', 'metal')])])]})),

  // ---- More furniture ----
  {key: 'round_table', label: 'Round table', category: 'Furniture', w: 1.2, d: 1.2, h: 0.75, color: '#B98552', keywords: 'table library staff',
    parts: [cyl([0, 0.94, 0], [1, 0.06, 1], 'main', 'wood'), cyl([0, 0.05, 0], [0.1, 0.9, 0.1], STEEL, 'metal'), cyl([0, 0, 0], [0.55, 0.05, 0.55], STEEL, 'metal')]},
  {key: 'meeting_table', label: 'Meeting table', category: 'Furniture', w: 3, d: 1.2, h: 0.76, color: '#8B5E3A', keywords: 'conference table board room',
    parts: [box([0, 0.93, 0], [1, 0.07, 1], 'main', 'wood'), box([-0.34, 0, 0], [0.05, 0.93, 0.6], WOOD_DARK, 'wood'), box([0.34, 0, 0], [0.05, 0.93, 0.6], WOOD_DARK, 'wood'), box([0, 0.3, 0], [0.64, 0.08, 0.05], WOOD_DARK, 'wood')]},
  {key: 'office_desk', label: 'Office desk', category: 'Furniture', w: 1.6, d: 0.8, h: 0.76, color: '#A9805A', keywords: 'table principal office computer',
    parts: [box([0, 0.94, 0], [1, 0.06, 1], 'main', 'wood'), box([-0.47, 0, 0], [0.04, 0.94, 0.94], 'main', 'wood'), box([0.34, 0, 0], [0.28, 0.94, 0.94], 'main', 'wood'), box([0, 0.3, -0.44], [0.9, 0.62, 0.03], WOOD_DARK, 'wood'),
      box([0.05, 1, -0.2], [0.34, 0.5, 0.04], '#1C2126'), box([0.05, 1.02, -0.17], [0.32, 0.44, 0.01], '#3E7CB1', 'emissive')]},
  {key: 'reception_desk', label: 'Reception desk', category: 'Furniture', w: 2.6, d: 0.9, h: 1.1, color: '#9C7048', keywords: 'counter entrance front office',
    parts: [box([0, 0, -0.32], [1, 0.95, 0.3], 'main', 'wood'), box([0, 0.95, -0.3], [1.02, 0.05, 0.45], '#ECE7DD'), box([0, 0.66, 0.2], [0.96, 0.05, 0.6], '#ECE7DD'), box([-0.46, 0, 0.2], [0.05, 0.66, 0.6], 'main', 'wood'), box([0.46, 0, 0.2], [0.05, 0.66, 0.6], 'main', 'wood'), box([0, 0.35, -0.48], [0.9, 0.06, 0.02], '#D6B56B', 'metal')]},
  {key: 'sofa', label: 'Sofa', category: 'Furniture', w: 1.8, d: 0.8, h: 0.8, color: '#5E7A8C', keywords: 'couch waiting seat staff',
    parts: [box([0, 0.15, 0.05], [0.98, 0.4, 0.85], 'main', 'fabric'), box([0, 0.35, -0.4], [0.98, 0.65, 0.2], 'main', 'fabric'), box([-0.45, 0.15, 0.03], [0.1, 0.6, 0.9], 'main', 'fabric'), box([0.45, 0.15, 0.03], [0.1, 0.6, 0.9], 'main', 'fabric'), box([0, 0, 0.05], [0.9, 0.15, 0.7], '#2E3338')]},
  {key: 'open_shelf', label: 'Open shelf', category: 'Furniture', w: 1.2, d: 0.4, h: 1.6, color: '#C9A274', keywords: 'shelf rack storage bag',
    parts: [box([-0.48, 0, 0], [0.04, 1, 1], 'main', 'wood'), box([0.48, 0, 0], [0.04, 1, 1], 'main', 'wood'), ...[0, 0.24, 0.48, 0.72, 0.97].map(y => box([0, y, 0], [1, 0.03, 1], 'main', 'wood'))]},
  {key: 'storage_rack', label: 'Steel storage rack', category: 'Furniture', w: 1.5, d: 0.5, h: 2, color: '#8E99A3', keywords: 'shelf storage unit steel',
    parts: [...[-0.48, 0.48].flatMap(x => [-0.45, 0.45].map(z => box([x, 0, z], [0.03, 1, 0.07], 'main', 'metal'))), ...[0.08, 0.36, 0.64, 0.95].map(y => box([0, y, 0], [1, 0.02, 1], 'main', 'metal')), box([-0.2, 0.1, 0], [0.35, 0.2, 0.8], '#B98A5E'), box([0.22, 0.38, 0], [0.3, 0.17, 0.8], '#C8A36F'), box([-0.1, 0.66, 0], [0.5, 0.2, 0.8], '#A9805A')]},
  {key: 'filing_cabinet', label: 'Filing cabinet', category: 'Furniture', w: 0.5, d: 0.6, h: 1.3, color: '#6F7A82', keywords: 'storage unit drawer file',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'metal'), ...[0.02, 0.27, 0.52, 0.77].flatMap(y => [box([0, y, 0.5], [0.94, 0.22, 0.02], '#87929A', 'metal'), box([0, y + 0.12, 0.53], [0.3, 0.02, 0.04], '#D6D9DB', 'metal')])]},
  {key: 'locker', label: 'Student lockers', category: 'Furniture', w: 1.2, d: 0.45, h: 1.8, color: '#4B7BA6', keywords: 'storage unit cupboard',
    parts: [box([0, 0, 0], [1, 1, 1], 'main', 'metal'), ...[0, 1, 2, 3].flatMap(i => [0, 1].map(j => box([-0.375 + i * 0.25, 0.03 + j * 0.49, 0.5], [0.23, 0.45, 0.03], '#5F8DB6', 'metal')))]},
  {key: 'student_table', label: 'Study table', category: 'Furniture', w: 1.8, d: 0.9, h: 0.75, color: '#C39A6B', keywords: 'table library reading',
    parts: [box([0, 0.94, 0], [1, 0.06, 1], 'main', 'wood'), ...legs(0, 0.94, STEEL, 0.04, 0.44)]},
  {key: 'wash_basin', label: 'Wash basin', category: 'Furniture', w: 0.6, d: 0.5, h: 0.9, color: '#F4F6F7', keywords: 'washroom sink toilet',
    parts: [box([0, 0.72, 0], [1, 0.2, 0.9], 'main', 'plastic'), box([0, 0.9, 0.05], [0.7, 0.02, 0.55], '#C9D8DF', 'plastic'), cyl([0, 0, -0.1], [0.3, 0.74, 0.3], 'main', 'plastic'), box([0, 0.92, -0.34], [0.08, 0.16, 0.08], '#A9B2B8', 'metal')]},
  {key: 'toilet_stall', label: 'Toilet stall', category: 'Furniture', w: 1, d: 1.5, h: 2, color: '#C9D8DF', keywords: 'washroom wc cubicle',
    parts: [box([-0.49, 0.06, 0], [0.03, 0.94, 1], 'main', 'plastic'), box([0.49, 0.06, 0], [0.03, 0.94, 1], 'main', 'plastic'), box([-0.12, 0.08, 0.49], [0.72, 0.88, 0.02], '#8FB3C2', 'plastic'), box([0, 0, -0.28], [0.36, 0.2, 0.34], '#F8F9F9', 'plastic'), box([0, 0.2, -0.43], [0.38, 0.2, 0.1], '#F8F9F9', 'plastic')]},
  {key: 'urinal', label: 'Urinal', category: 'Furniture', w: 0.4, d: 0.35, h: 0.7, y: 0.45, color: '#F8F9F9', keywords: 'washroom', parts: [box([0, 0, -0.1], [1, 1, 0.8], 'main', 'plastic'), box([0, 0.12, 0.3], [0.7, 0.5, 0.2], '#DCE6EA', 'plastic')]},

  // ---- More doors and windows ----
  {key: 'glass_door', label: 'Glass entrance', category: 'Doors & Windows', w: 2.4, d: 0.2, h: 2.4, color: '#3A4148', keywords: 'main entry glass modern double reception',
    parts: [box([-0.24, 0.02, 0], [0.47, 0.95, 0.2], GLASS, 'glass'), box([0.24, 0.02, 0], [0.47, 0.95, 0.2], GLASS, 'glass'), box([0, 0.96, 0], [1, 0.04, 1], 'main', 'metal'), box([-0.49, 0, 0], [0.025, 1, 1], 'main', 'metal'), box([0.49, 0, 0], [0.025, 1, 1], 'main', 'metal'),
      box([0, 0, 0], [0.012, 0.96, 0.5], 'main', 'metal'), box([-0.04, 0.35, 0.3], [0.012, 0.25, 0.4], '#D9DEE2', 'metal'), box([0.04, 0.35, 0.3], [0.012, 0.25, 0.4], '#D9DEE2', 'metal')]},
  {key: 'window_plain', label: 'Fixed picture window', category: 'Doors & Windows', w: 1.8, d: 0.26, h: 1.3, y: 0.85, color: '#3A4148', keywords: 'glass fixed modern',
    parts: [box([0, 0.03, 0], [0.97, 0.94, 0.2], GLASS, 'glass'), box([0, 0, 0], [1, 0.05, 1]), box([0, 0.95, 0], [1, 0.05, 1]), box([-0.485, 0, 0], [0.03, 1, 1]), box([0.485, 0, 0], [0.03, 1, 1])]},
  {key: 'window_sliding', label: 'Sliding window', category: 'Doors & Windows', w: 1.8, d: 0.26, h: 1.2, y: 0.9, color: '#C9CFD4', keywords: 'glass aluminium',
    parts: [box([-0.23, 0.05, -0.12], [0.5, 0.9, 0.12], GLASS, 'glass'), box([0.23, 0.05, 0.12], [0.5, 0.9, 0.12], GLASS, 'glass'), box([0, 0, 0], [1, 0.05, 1], 'main', 'metal'), box([0, 0.95, 0], [1, 0.05, 1], 'main', 'metal'),
      ...[[-0.48, 0], [0.48, 0], [0.02, -0.12], [-0.02, 0.12]].map(([x, z]) => box([x, 0, z], [0.03, 1, z ? 0.2 : 1], 'main', 'metal'))]},
  {key: 'window_tall', label: 'Full-height window', category: 'Doors & Windows', w: 1.2, d: 0.26, h: 2.4, y: 0.2, color: '#3A4148', keywords: 'glass floor to ceiling',
    parts: [box([0, 0.02, 0], [0.96, 0.96, 0.2], GLASS, 'glass'), box([0, 0, 0], [1, 0.03, 1]), box([0, 0.97, 0], [1, 0.03, 1]), box([-0.48, 0, 0], [0.04, 1, 1]), box([0.48, 0, 0], [0.04, 1, 1]), box([0, 0.66, 0], [1, 0.02, 1])]},
  {key: 'window_louvre', label: 'Louvre window', category: 'Doors & Windows', w: 1, d: 0.26, h: 1.1, y: 1, color: '#E8ECEE', keywords: 'glass slats washroom ventilator',
    parts: [...Array.from({length: 7}, (_, i) => box([0, 0.08 + i * 0.125, 0], [0.94, 0.09, 0.2], GLASS, 'glass', [0.5, 0, 0])), box([0, 0, 0], [1, 0.05, 1]), box([0, 0.95, 0], [1, 0.05, 1]), box([-0.48, 0, 0], [0.05, 1, 1]), box([0.48, 0, 0], [0.05, 1, 1])]},

  {key: 'railing', label: 'Railing', category: 'Structure', w: 3, d: 0.06, h: 1.05, color: '#8C8577', keywords: 'handrail guard safety stairs balcony',
    parts: [box([0, 0.95, 0], [1, 0.05, 1], 'main', 'metal'), box([0, 0.5, 0], [1, 0.03, 0.5], 'main', 'metal'), ...Array.from({length: 7}, (_, i) => box([-0.49 + i * 0.98 / 6, 0, 0], [0.015, 0.95, 0.7], 'main', 'metal'))]},
  // ---- Entrance and signs ----
  {key: 'entrance_steps', label: 'Entrance steps', category: 'Structure', w: 4, d: 1.5, h: 0.45, color: '#CFC8BA', keywords: 'steps stairs entrance plinth',
    parts: [box([0, 0, 0], [1, 1 / 3, 1], 'main', 'matte'), box([0, 1 / 3, -1 / 6], [1, 1 / 3, 2 / 3], 'main', 'matte'), box([0, 2 / 3, -1 / 3], [1, 1 / 3, 1 / 3], 'main', 'matte')]},
  {key: 'school_name_board', label: 'School name board', category: 'Decorations', w: 6, d: 0.16, h: 0.9, y: 3, color: '#1F3A5F', keywords: 'sign signage name school entrance', parts: [box([0, 0, 0], [1, 1, 1], 'main', 'matte')]},
  {key: 'logo_board', label: 'School logo', category: 'Decorations', w: 1.2, d: 0.12, h: 1.2, y: 3, color: '#FFFFFF', keywords: 'sign signage logo emblem crest', parts: [box([0, 0, 0], [1, 1, 1], 'main', 'matte')]},
  {key: 'direction_sign', label: 'Direction sign', category: 'Decorations', w: 1.4, d: 0.1, h: 2.2, color: '#1F5F43', keywords: 'signage board sign post', parts: [box([-0.44, 0, 0], [0.05, 1, 0.6], STEEL, 'metal'), box([0.44, 0, 0], [0.05, 1, 0.6], STEEL, 'metal'), box([0, 0.62, 0], [1, 0.38, 1], 'main', 'matte')]},

  // ---- Lights ----
  {key: 'wall_light', label: 'Wall light', category: 'Decorations', w: 0.25, d: 0.18, h: 0.35, y: 2, color: '#FFF0C9', keywords: 'lamp sconce lighting', parts: [box([0, 0.1, -0.35], [0.5, 0.8, 0.3], STEEL, 'metal'), cyl([0, 0.1, 0.05], [0.9, 0.8, 0.8], 'main', 'emissive')]},
  {key: 'pendant_light', label: 'Hanging light', category: 'Decorations', w: 0.45, d: 0.45, h: 0.8, y: 2.3, color: '#FFF0C9', keywords: 'lamp ceiling pendant lighting', parts: [cyl([0, 0.35, 0], [0.03, 0.65, 0.03], STEEL, 'metal'), cone([0, 0.1, 0], [1, 0.4, 1], '#3A4148', 'metal'), sph([0, 0, 0], [0.5, 0.25, 0.5], 'main', 'emissive')]},
  {key: 'garden_light', label: 'Garden light', category: 'Landscape', w: 0.25, d: 0.25, h: 1, color: '#3A4148', keywords: 'lamp outdoor lighting bollard path', parts: [cyl([0, 0, 0], [0.5, 0.75, 0.5], 'main', 'metal'), cyl([0, 0.75, 0], [0.8, 0.18, 0.8], '#FFF0C9', 'emissive'), cyl([0, 0.93, 0], [1, 0.07, 1], 'main', 'metal')]},
  {key: 'flood_light', label: 'Playground floodlight', category: 'Landscape', w: 1.4, d: 0.5, h: 9, color: '#59626B', keywords: 'lamp outdoor lighting sports pole', parts: [cyl([0, 0, 0], [0.12, 0.95, 0.35], 'main', 'metal'), box([0, 0.94, 0], [1, 0.02, 0.3], 'main', 'metal'), ...[-0.35, 0, 0.35].map(x => box([x, 0.95, 0.1], [0.25, 0.04, 0.6], '#FFF6DE', 'emissive'))]},

  // ---- More outside objects ----
  {key: 'hedge', label: 'Hedge', category: 'Landscape', w: 4, d: 0.6, h: 1, color: '#4B7F3E', keywords: 'plant bush garden green fence', parts: [box([0, 0, 0], [1, 0.95, 1], 'main', 'fabric'), ...[-0.4, -0.2, 0, 0.2, 0.4].map(x => sph([x, 0.75, 0], [0.24, 0.3, 1.05], '#5C934B'))]},
  {key: 'cycle_stand', label: 'Cycle stand', category: 'Campus', w: 4, d: 1.8, h: 1, color: '#59626B', keywords: 'bicycle parking', parts: [box([0, 0, 0], [1, 0.03, 1], '#B9B3A6'), ...Array.from({length: 7}, (_, i) => box([-0.45 + i * 0.15, 0.03, 0], [0.012, 0.8, 0.35], 'main', 'metal')), box([0, 0.8, 0], [0.95, 0.05, 0.03], 'main', 'metal')]},
  {key: 'basketball_hoop', label: 'Basketball hoop', category: 'Campus', w: 1.8, d: 1.4, h: 3.8, color: '#F2F2EE', keywords: 'sports playground', parts: [cyl([0, 0, -0.42], [0.08, 0.85, 0.1], STEEL, 'metal'), box([0, 0.72, 0], [1, 0.28, 0.04]), box([0, 0.78, 0.04], [0.32, 0.12, 0.02], '#C8463B'), cyl([0, 0.79, 0.22], [0.26, 0.012, 0.33], '#E0642F', 'metal'), box([0, 0.8, -0.2], [0.06, 0.03, 0.4], STEEL, 'metal')]},
  {key: 'water_tank', label: 'Water tank', category: 'Campus', w: 1.6, d: 1.6, h: 1.8, color: '#22272B', keywords: 'roof overhead', parts: [cyl([0, 0, 0], [1, 0.88, 1], 'main', 'plastic'), cyl([0, 0.88, 0], [0.35, 0.12, 0.35], 'main', 'plastic')]},
  {key: 'fountain', label: 'Fountain', category: 'Landscape', w: 3, d: 3, h: 1.6, color: '#C9C2B4', keywords: 'water garden', parts: [cyl([0, 0, 0], [1, 0.28, 1]), cyl([0, 0.24, 0], [0.9, 0.05, 0.9], '#7FB9D4', 'glass'), cyl([0, 0, 0], [0.14, 0.75, 0.14]), cyl([0, 0.7, 0], [0.4, 0.08, 0.4]), sph([0, 0.76, 0], [0.12, 0.24, 0.12], '#BFE3EF', 'glass')]},
]

export const ASSET_MAP: Record<string, AssetDef> = Object.fromEntries(ASSETS.map(a => [a.key, a]))
/** Models added by the school. `mbench:` ones are classroom seating, `model:` ones anything else. */
export const isCustomModel = (key: string) => key.startsWith('model:') || key.startsWith('mbench:')
export const customModelId = (key: string) => key.slice(key.indexOf(':') + 1)
const customDefs = new Map<string, AssetDef>()
/** Makes the design's own models known to the library. Safe to call on every change. */
export function registerModels(models: CustomModel[] = []) {
  for (const m of models) for (const key of [(m.seats ? 'mbench:' : 'model:') + m.id]) {
    const old = customDefs.get(key)
    if (old?.label === m.name && old.w === m.width && old.d === m.depth && old.h === m.height && old.seats === m.seats) continue
    customDefs.set(key, {key, label: m.name, category: 'Furniture', w: m.width, d: m.depth, h: m.height, color: '#C9B79A', seats: m.seats, keywords: 'custom model imported', parts: [box([0, 0, 0], [1, 1, 1])]})
  }
}
const UNKNOWN_MODEL: AssetDef = {key: 'model:', label: 'Custom model', category: 'Furniture', w: 1, d: 1, h: 1, color: '#C9B79A', parts: [box([0, 0, 0], [1, 1, 1])]}
export const assetOf = (key: string): AssetDef => ASSET_MAP[key] ?? (isCustomModel(key) ? customDefs.get(key) ?? UNKNOWN_MODEL : ASSET_MAP.wall)
/** Benches and desks students sit at. Exam seating and classroom allotment count these. */
export const isSeatingBench = (key: string) => key === 'bench2' || key === 'bench3' || key === 'desk_single' || key === 'exam_chair_desk' || key === 'bench_wood' || key.startsWith('bench_modern') || key.startsWith('mbench:')
export const isBench = (key: string) => isSeatingBench(key) || key === 'chair' || key === 'lab_table' || key === 'computer_desk'

export function searchAssets(query: string, category: Category | 'All') {
  const q = query.trim().toLowerCase()
  return ASSETS.filter(a => (category === 'All' || a.category === category) &&
    (!q || (a.label + ' ' + (a.keywords ?? '') + ' ' + a.category).toLowerCase().includes(q)))
}
