// School Design data model.
// All positions are world metres on the campus ground plane: x = east, z = south.
// Buildings, rooms and objects store their CENTRE point. Elevation comes from the floor they sit on.

export type Side = 'north' | 'south' | 'east' | 'west'
export type WingSide = 'North Side' | 'South Side' | 'East Side' | 'West Side'

export type RoomType =
  | 'classroom' | 'laboratory' | 'computer_lab' | 'library' | 'staff_room'
  | 'principal_room' | 'office' | 'exam_hall' | 'auditorium' | 'storage' | 'meeting_room' | 'washroom'

export interface Campus {
  id: string
  name: string
  width: number
  depth: number
  groundColor: string
}

export interface Floor {
  id: string
  /** 0 = ground floor, 1 = first floor ... */
  level: number
  name: string
  /** floor-to-floor height in metres */
  height: number
}

/** One rectangular part of a building that is not a plain rectangle, as fractions (0..1) of its width and depth. */
export interface FootprintBlock { x0: number; z0: number; x1: number; z1: number }
export type BuildingShape = 'rect' | 'L' | 'U' | 'T' | 'H' | 'court' | 'linked' | 'custom'
export type WallFinish = 'brick' | 'plaster' | 'tiles' | 'concrete' | 'stone' | 'wood' | 'glass'
export type WindowModel = 'grid' | 'plain' | 'sliding' | 'tall' | 'ribbon'
export type RoofType = 'flat' | 'gable' | 'hip' | 'shed'
/** Automatic windows in the outside walls. Everything is optional: missing values keep the look older designs were saved with. */
export interface WindowStyle { model?: WindowModel; width?: number; height?: number; sill?: number; spacing?: number; frame?: string; glass?: string; /** 0 = clear, 1 = solid */ tint?: number }

export interface Building {
  id: string
  name: string
  /** short code used in room IDs, e.g. BLK-A */
  code: string
  wing: WingSide
  x: number
  z: number
  width: number
  depth: number
  wallThickness: number
  color: string
  roofColor: string
  floors: Floor[]
  entranceSide: Side
  /** 0..1 along the entrance side */
  entranceOffset: number
  /** outline follows the rooms: set on buildings started by drawing a room */
  fitRooms?: boolean
  /** no automatic entrance and facade windows; doors and windows are placed by hand */
  plainWalls?: boolean
  /** outline; missing = a plain rectangle */
  shape?: BuildingShape
  /** parts whose union is the outline (only for shapes other than a rectangle) */
  blocks?: FootprintBlock[]
  /** outside wall material (brick when unset) */
  wallFinish?: WallFinish
  /** different material on single sides */
  sideFinish?: Partial<Record<Side, {finish: WallFinish; color: string}>>
  /** band of a second material along the foot of the walls */
  base?: {finish: WallFinish; color: string; height: number}
  windows?: WindowStyle
  /** flat when unset */
  roofType?: RoofType
  /** rise of a sloped roof in metres */
  roofRise?: number
  roofFinish?: 'roof' | 'concrete' | 'metal' | 'tiles'
  /** canopy over the main entrance; shown unless false */
  canopy?: boolean
}

export interface Room {
  id: string
  buildingId: string
  floorId: string
  /** room number, e.g. 101 */
  number: string
  name: string
  type: RoomType
  x: number
  z: number
  width: number
  depth: number
  /** built-in door; 'none' when the room uses door objects */
  doorSide: Side | 'none'
  /** wall thickness in metres (0.14 when unset) */
  wallThickness?: number
  doorOffset: number
  windowSide: Side | 'none'
  floorMaterial: 'tiles' | 'wood' | 'concrete' | 'marble' | 'carpet'
  /** clear height in metres; the floor height when unset */
  ceilingHeight?: number
  wallColor: string
  standard: string
  section: string
  /** room can be used for exams (is_active on the exam room row) */
  examAvailable: boolean
  /** capacity used when the room has no benches placed */
  manualCapacity?: number
  /** id of the linked public.school_exam_rooms row */
  examRoomId?: string
  /** keep an existing exam room name instead of the generated room ID */
  codeOverride?: string
  templateId?: string
  templateVersion?: number
  /** true once the room's furniture was edited after a template was applied */
  customized?: boolean
}

export interface DesignObject {
  id: string
  asset: string
  name: string
  x: number
  z: number
  /** height above the floor it stands on */
  y: number
  /** degrees around the vertical axis */
  rotation: number
  width: number
  depth: number
  height: number
  color?: string
  buildingId?: string
  floorId?: string
  roomId?: string
  /** seats on a bench (1 to 6); read by Seat Allotment through bench_layout */
  seats?: number
  /** bench number written to bench_layout on the last exam sync; kept stable when benches move */
  benchNumber?: number
  /** bench identifier shown on seating charts and slips (defaults to the bench number) */
  benchLabel?: string
  /** bench cannot be used for exams (broken, reserved, removed from use) */
  unavailable?: boolean
  /** seat numbers (1-based, along the bench) that cannot be used for exams */
  unavailableSeats?: number[]
  /** seat numbers held back: automatic seating leaves them free, a person can still be placed by hand */
  reservedSeats?: number[]
  groupId?: string
  /** locked objects cannot be moved, resized, rotated or deleted */
  locked?: boolean
  /** hidden objects are kept in the design but not drawn */
  hidden?: boolean
  /** overrides the asset's surface finish for its main parts */
  finish?: 'matte' | 'wood' | 'metal' | 'glass' | 'fabric' | 'plastic'
  /** optional texture on the main parts */
  texture?: 'wood' | 'concrete' | 'brick' | 'tiles' | 'plaster' | 'paving' | 'grass' | 'roof'
  /** glass of windows and glass doors: colour and how solid it is (0 clear .. 1 solid) */
  glass?: string
  glassTint?: number
  /** words on boards and signs */
  text?: string
  /** picture on a logo board (small data URL) */
  image?: string
  /** made by a generator, such as the compound wall, so it can be made again */
  role?: 'boundary' | 'entrance'
}

/** A 3D model the school added (a small .glb), kept inside the design. */
export interface CustomModel { id: string; name: string; /** base64 .glb */ data: string; width: number; depth: number; height: number; /** students per bench when it is used as classroom seating */ seats?: number }

export type AssistantStatus = 'idle' | 'running' | 'paused' | 'stopped' | 'waiting'
/** What the design assistant still has to do, so it can go on after the editor was closed. */
export interface AssistantCheckpoint {
  status: AssistantStatus
  /** the person's instruction the steps come from */
  instruction: string
  steps: {op: unknown; title: string; status: 'pending' | 'done' | 'failed' | 'skipped'; note?: string}[]
  /** how many classrooms the person wants */
  classrooms?: number
  /** when somebody last walked through the school */
  walked?: string
  updatedAt: string
}

export type TemplateObject = Omit<DesignObject, 'id' | 'buildingId' | 'floorId' | 'roomId' | 'benchNumber' | 'x' | 'z'> & {
  /** position as a fraction of room width / depth from the room centre (-0.5..0.5) */
  fx: number
  fz: number
}

export interface RoomTemplate {
  id: string
  name: string
  version: number
  width: number
  depth: number
  objects: TemplateObject[]
  updatedAt: string
}

/** One student's everyday seat in the classroom allotted to their section. Only ids: names stay in the student records. */
export interface ClassSeat { studentId: string; benchId: string; seat: number }

export interface SchoolDesign {
  schemaVersion: 1
  name: string
  campus: Campus
  buildings: Building[]
  rooms: Room[]
  objects: DesignObject[]
  templates: RoomTemplate[]
  /** exam rooms the admin removed from the design; they are not imported again */
  ignoredExamRoomIds?: string[]
  /** classroom seating per student (see classAllotment.ts) */
  classSeats?: ClassSeat[]
  models?: CustomModel[]
  assistant?: AssistantCheckpoint
  updatedAt: string
}

export type EntityKind = 'building' | 'room' | 'object'
export interface Selection { kind: EntityKind; id: string }

export type Tool = 'select' | 'room' | 'wall' | 'place' | 'pan' | 'measure'
export type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale'
export type ViewPreset = 'perspective' | 'top' | 'front' | 'back' | 'left' | 'right' | 'side'
