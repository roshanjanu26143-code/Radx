// School Design data model.
// All positions are world metres on the campus ground plane: x = east, z = south.
// Buildings, rooms and objects store their CENTRE point. Elevation comes from the floor they sit on.

export type Side = 'north' | 'south' | 'east' | 'west'
export type WingSide = 'North Side' | 'South Side' | 'East Side' | 'West Side'

export type RoomType =
  | 'classroom' | 'laboratory' | 'computer_lab' | 'library' | 'staff_room'
  | 'principal_room' | 'office' | 'exam_hall' | 'auditorium' | 'storage'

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
  floorMaterial: 'tiles' | 'wood' | 'concrete'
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
  updatedAt: string
}

export type EntityKind = 'building' | 'room' | 'object'
export interface Selection { kind: EntityKind; id: string }

export type Tool = 'select' | 'room' | 'wall' | 'place' | 'pan' | 'measure'
export type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale'
export type ViewPreset = 'perspective' | 'top' | 'front' | 'back' | 'left' | 'right' | 'side'
