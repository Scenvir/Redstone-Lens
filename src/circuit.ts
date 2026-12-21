import { mechanics } from './vanilla.ts'
import { sameBlock } from './overlap.ts'
import { simple, type Item, type Part, type Props, type Scene, type Vec } from './litematic.ts'
import { measure, type Network } from './inspection.ts'
import { isStorage } from './models.ts'
import type { PearlThrow } from './player-throw.ts'
import type { BodySpec, BodyUpdate, LegacyThrow } from './motion.ts'
import type { ChunkPlan } from './placement.ts'
import { prepareStock, type Stock, type InventoryDelta, type FlowTotals } from './transport.ts'
export type SimulationOptions = {
  dataVersion?: number
  transport?: boolean
  physics?: boolean
  legacyThrow?: LegacyThrow
  projectileVersion?: number
  fixedHitMargin?: boolean
  legacyItemDrag?: boolean
  daylight?: boolean
  explosions?: boolean
  noDrops?: boolean
  seed?: number
  waterFlow?: { min: Vec; max: Vec }
  origin?: Vec
  chunks?: ChunkPlan
  refreshOnLoad?: boolean
}

export type Cell = {
  pos: Vec
  id: string
  state: Props
  analog?: number
  saved?: number
  head?: number
  // In an imported projection, an absent head can be outside the selection.
  explicitHeads?: boolean
  boxSlot?: number
  waterSlot?: boolean
  // Item shell of a breakable box. Live contents always come from stock.
  deployed?: Item
  hidden?: boolean
  fixed?: boolean
  storage?: boolean
  stock?: Stock
}
export type PistonStatus = {
  action: 'extend' | 'retract' | 'drop' | 'blocked' | 'queued'
  reason?: string
  until: number
  count: number
}
export type Change = {
  index: number
  boxId?: string
  fluidId?: string
  hardened?: string
  state: Props
  level: number
  pos?: Vec
  hidden?: boolean
  offset?: Vec
  piston?: PistonStatus
  bud?: BudState
}
export type BudState = { signal: number; waiting: boolean }
export type Control = 'toggle' | 'pulse' | 'level' | 'cycle' | 'update' | 'neighbors'
export type Trigger = 'off' | 'change' | 'rise' | 'fall' | 'equal'
export type Probe = {
  index: number
  slot: number
  trigger: Trigger
  target: number
}
export const probeName = (p: Probe) => String.fromCharCode(65 + p.slot)
export type Transition = {
  phase?: import('./micro.ts').Phase
  index: number
  before: number
  after: number
  detail: string
  pos?: Vec
}
export type Sample = {
  tick: number
  previousEvent: number
  values: Record<number, number>
  transitions: Record<number, number>
  updates: Transition[]
  total: number
}
export type Hit = Transition & { tick: number; order: number }
export const maxProbes = 8,
  historyLimit = 256,
  updateLimit = 96,
  stepBatch = 20,
  eventLookahead = 1200
export type Action =
  | { type: 'throwPearl'; player: PearlThrow }
  | { type: 'launch'; index: number; velocity: Vec }
  | { type: 'chunks'; chunks: ChunkPlan }
  | { type: 'input'; index: number; control: Control; value: number }
export type ActionAt = Action & { tick: number }
export type Request =
  | Action
  | {
      type: 'load'
      cells: Cell[]
      probes: Probe[]
      bodies?: BodySpec[]
      options?: SimulationOptions
      replay?: {
        tick: number
        actions: ActionAt[]
        hitOrder?: number
        nextEvent?: boolean
      }
    }
  | { type: 'watch'; probes: Probe[] }
  | { type: 'next'; actions: ActionAt[] }
  | { type: 'step'; count: number; actions?: ActionAt[] }
  | { type: 'reset'; probes?: Probe[]; origin?: Vec; chunks?: ChunkPlan }
// A seek reuses only the worker's immutable projection. The paused
// simulation remains available until the viewer accepts the new frame.
export type LoadRequest = Extract<Request, { type: 'load' }>
export type SeekRequest = Omit<LoadRequest, 'type' | 'cells' | 'bodies'> & {
  type: 'seek'
  seekId: number
}
export type SeekResult = { type: 'finishSeek'; seekId: number; accept: boolean }
export type ReviewKind =
  | 'outside'
  | 'portal'
  | 'itemPortal'
  | 'stock'
  | 'special'
  | 'physics'
  | 'transport'
  | 'box'
  | 'flowLimit'
  | 'blastMoving'
  | 'blastUnknown'
  | 'blastInventory'
  | 'dropUnknown'
  | 'dropLimit'
  | 'gravityLimit'
export type Review = {
  kind: ReviewKind
  count: number
  tick: number
  index: number
  pos: Vec
  id: string
}
export type BlastStats = {
  count: number
  destroyed: number
  chains: number
  pushed: number
  lost: number
  last: { tick: number; center: Vec; destroyed: number }
}
export type Frame = {
  seekId?: number
  blasts?: BlastStats
  tick: number
  reviews?: Review[]
  initialChecks?: { rewired: number; unpowered: number[] }
  pending: number
  changes: Change[]
  entities?: BodyUpdate[]
  inventories?: InventoryDelta[]
  totals?: FlowTotals
  capacity?: {
    moving: number
    primed: number
    failedPrime?: { count: number; tick: number; pos: Vec }
  }
  reset: boolean
  samples?: Sample[]
  hit?: Hit
  eventSearch?: 'preview' | 'idle' | 'miss'
  error?: string
}

export const solid =
  /^(?:stone|dirt|grass_block|.*_stone|.*stone_bricks|.*concrete|.*wool|.*planks|.*log|.*wood|.*bricks|.*terracotta|.*copper|.*ore|cobblestone|deepslate|obsidian|bedrock|sand|red_sand|.*_concrete_powder|soul_sand|soul_soil|basalt|packed_ice|blue_ice|gravel|netherrack|sandstone|quartz_block|smooth_quartz|polished_.*|iron_block|gold_block|emerald_block|diamond_block|coal_block|netherite_block|lapis_block|slime_block|note_block|redstone_lamp|barrel|dropper|dispenser|target|furnace|blast_furnace|smoker|jukebox|beehive|bee_nest|crafter|smooth_stone)$/
export function conducts(cell: Cell) {
  return solid.test(cell.id) || cell.state.type === 'double'
}
export function component(id: string) {
  switch (id) {
    case 'piston':
    case 'sticky_piston':
      return 'piston'
    case 'rail':
      return 'track'
    case 'powered_rail':
    case 'activator_rail':
      return 'rail'
    case 'detector_rail':
      return 'detector'
    case 'hopper':
      return 'hopper'
    case 'composter':
      return 'composter'
    case 'jukebox':
      return 'jukebox'
    case 'blast_furnace':
    case 'smoker':
    case 'furnace':
      return 'furnace'
    case 'crafter':
      return 'crafter'
    case 'tnt':
      return 'tnt'
    case 'dropper':
    case 'dispenser':
      return 'dispenser'
    case 'redstone_wire':
      return 'wire'
    case 'lever':
      return 'lever'
    case 'repeater':
      return 'repeater'
    case 'comparator':
      return 'comparator'
    case 'redstone_block':
      return 'source'
    case 'redstone_torch':
    case 'redstone_wall_torch':
      return 'torch'
    case 'redstone_lamp':
      return 'lamp'
    case 'observer':
      return 'observer'
    case 'daylight_detector':
    case 'target':
    case 'light_weighted_pressure_plate':
    case 'heavy_weighted_pressure_plate':
      return 'analog'
    case 'scaffolding':
      return 'scaffold'
    case 'bell':
      return 'bell'
    case 'note_block':
      return 'note'
    default:
      if (id.endsWith('_leaves') && mechanics().leaves.has(id)) return 'leaves'
      if (id.endsWith('_fence_gate')) return 'gate'
      if (id.endsWith('_button')) return 'button'
      if (id.endsWith('_pressure_plate')) return 'plate'
      if (id.endsWith('_trapdoor')) return 'hatch'
      if (id.endsWith('copper_bulb')) return 'bulb'
      return 'passive'
  }
}
export const isPulseInput = (kind: string) =>
  ['lever', 'button', 'plate', 'analog'].includes(kind)
export const isInput = (kind: string, id?: string) =>
  isPulseInput(kind) ||
  ['observer', 'note', 'gate'].includes(kind) ||
  (kind === 'hatch' && !!id && id !== 'iron_trapdoor' && !id.includes(':'))
export function readLevel(id: string, state: Props) {
  const k = component(id)
  if (k === 'leaves' || k === 'scaffold') return Number(state.distance ?? 7)
  if (k === 'gate') return state.open === 'true' ? 15 : 0
  if (k === 'piston') return state.extended === 'true' ? 15 : 0
  if (k === 'dispenser' || k === 'crafter') return state.triggered === 'true' ? 15 : 0
  if (k === 'hopper') return state.enabled === 'false' ? 15 : 0
  if (k === 'composter') return Number(state.level) || 0
  if (k === 'wire' || k === 'analog') return Number(state.power) || 0
  if (k === 'source') return 15
  if (k === 'torch' || k === 'lamp' || k === 'bulb' || k === 'furnace')
    return state.lit === 'true' ? 15 : 0
  return state.powered === 'true' ? 15 : 0
}
export function staticBlock(id: string) {
  return (
    id.includes(':') ||
    /^(?:moving_piston|.*sculk_sensor|tripwire.*|.*_door|.*command_block|.*portal|.*_sensor)$/.test(
      id,
    )
  )
}
export function simulationParts(scene: Scene) {
  if (scene.regions < 2) return scene.parts
  const seen = new Map<string, Part>()
  return scene.parts.filter((p) => {
    if (p.kind !== 'block') return true
    const key = p.pos.join()
    const previous = seen.get(key)
    if (!previous) {
      seen.set(key, p)
      return true
    }
    if (previous.region === p.region || !sameBlock(previous, p))
      throw Error(
        '区域重叠，坐标 (' +
          key +
          ') 的方块或数据冲突，请在「编辑 → 投影分区」选择保留的来源。',
      )
    return false
  })
}
export function describeCircuit(parts: Part[], net: Network, version = 0) {
  const unsupported = new Map<string, number>()
  const cells: Cell[] = []
  let unknown = 0
  for (const p of parts) {
    const id = simple(p.id)
    if (p.kind === 'entity') continue
    const cell: Cell = { id, pos: p.pos, state: p.state }
    if (component(id) === 'piston' && p.state.extended === 'true') cell.explicitHeads = true
    if (p.nbt || !p.id.startsWith('minecraft:')) cell.fixed = true
    if (isStorage(p)) {
      cell.storage = true
      cell.fixed = true
      cell.analog = measure(p, net.pairs.get(p), version || p.dataVersion).signal
      if (cell.analog === undefined) unknown++
    }
    if (['composter', 'water_cauldron', 'powder_snow_cauldron'].includes(id))
      cell.analog = Number(p.state.level) || 0
    if (id === 'cauldron') cell.analog = 0
    if (id === 'lava_cauldron') cell.analog = 3
    if (id === 'beehive' || id === 'bee_nest') cell.analog = Number(p.state.honey_level) || 0
    if (id === 'respawn_anchor')
      cell.analog = Math.floor((15 * Number(p.state.charges ?? 0)) / 4)
    if (id === 'cake') cell.analog = 14 - 2 * Number(p.state.bites ?? 0)
    if (id === 'candle_cake' || id.endsWith('_candle_cake')) cell.analog = 14
    if (id === 'end_portal_frame') cell.analog = p.state.eye === 'true' ? 15 : 0
    if (id === 'comparator') cell.saved = Number(p.nbt?.OutputSignal) || 0
    if (id.endsWith('copper_bulb')) cell.analog = p.state.lit === 'true' ? 15 : 0
    if (staticBlock(id)) unsupported.set(id, (unsupported.get(id) || 0) + 1)
    cells.push(cell)
  }
  const excluded = prepareStock(parts, cells, net, version)
  return {
    cells,
    unknown,
    excluded,
    unsupported: [...unsupported].sort((a, b) => b[1] - a[1]),
  }
}
