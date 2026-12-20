import { sameBlock } from './overlap.ts'
import { simple, type Item, type Part, type Props, type Scene, type Vec } from './litematic.ts'
import { measure, type Network } from './inspection.ts'
import { isStorage } from './models.ts'
import type { BodySpec, BodyUpdate, LegacyThrow } from './motion.ts'
import type { ChunkPlan } from './placement.ts'
import { prepareStock, type Stock, type InventoryDelta, type FlowTotals } from './transport.ts'
export type SimulationOptions = {
  transport?: boolean
  physics?: boolean
  legacyThrow?: LegacyThrow
  fixedHitMargin?: boolean
  legacyItemDrag?: boolean
  daylight?: boolean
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
export type Probe = { index: number; slot: number; trigger: Trigger; target: number }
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
  values: Record<number, number>
  transitions: Record<number, number>
  updates: Transition[]
  total: number
}
export type Hit = Transition & { tick: number; order: number }
export const maxProbes = 8,
  historyLimit = 256,
  updateLimit = 96
export type Action =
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
      replay?: { tick: number; actions: ActionAt[]; hitOrder?: number }
    }
  | { type: 'watch'; probes: Probe[] }
  | { type: 'step'; count: number; actions?: ActionAt[] }
  | { type: 'reset'; probes?: Probe[]; origin?: Vec; chunks?: ChunkPlan }
export type ReviewKind =
  | 'outside'
  | 'portal'
  | 'stock'
  | 'special'
  | 'physics'
  | 'transport'
  | 'box'
export type Review = {
  kind: ReviewKind
  count: number
  tick: number
  index: number
  pos: Vec
  id: string
}
export type Frame = {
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
  error?: string
}

export const solid =
  /^(?:stone|dirt|grass_block|.*_stone|.*stone_bricks|.*concrete|.*wool|.*planks|.*log|.*wood|.*bricks|.*terracotta|.*copper|.*ore|cobblestone|deepslate|obsidian|bedrock|sand|soul_sand|packed_ice|blue_ice|gravel|netherrack|sandstone|quartz_block|smooth_quartz|polished_.*|iron_block|gold_block|emerald_block|diamond_block|coal_block|netherite_block|lapis_block|slime_block|note_block|redstone_lamp|barrel|dropper|dispenser|target|furnace|crafter|smooth_stone)$/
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
    case 'note_block':
      return 'note'
    default:
      if (id.endsWith('_fence_gate')) return 'gate'
      if (id.endsWith('_button')) return 'button'
      if (id.endsWith('_pressure_plate')) return 'plate'
      if (id.endsWith('_trapdoor')) return 'hatch'
      if (id.endsWith('copper_bulb')) return 'bulb'
      return 'passive'
  }
}
export const isPulseInput = (kind: string) => ['lever', 'button', 'plate', 'analog'].includes(kind)
export const isInput = (kind: string, id?: string) =>
  isPulseInput(kind) ||
  ['observer', 'note', 'gate'].includes(kind) ||
  (kind === 'hatch' && !!id && id !== 'iron_trapdoor' && !id.includes(':'))
export function readLevel(id: string, state: Props) {
  const k = component(id)
  if (k === 'gate') return state.open === 'true' ? 15 : 0
  if (k === 'piston') return state.extended === 'true' ? 15 : 0
  if (k === 'dispenser' || k === 'crafter') return state.triggered === 'true' ? 15 : 0
  if (k === 'hopper') return state.enabled === 'false' ? 15 : 0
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
        '区域重叠，坐标 (' + key + ') 的方块或数据冲突，请在「编辑 → 投影分区」选择保留的来源。',
      )
    return false
  })
}
export function describeCircuit(parts: Part[], net: Network) {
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
      cell.analog = measure(p, net.pairs.get(p)).signal
      if (cell.analog === undefined) unknown++
    }
    if (id === 'composter') cell.analog = Number(p.state.level) || 0
    if (id === 'comparator') cell.saved = Number(p.nbt?.OutputSignal) || 0
    if (id.endsWith('copper_bulb')) cell.analog = p.state.lit === 'true' ? 15 : 0
    if (staticBlock(id)) unsupported.set(id, (unsupported.get(id) || 0) + 1)
    cells.push(cell)
  }
  const excluded = prepareStock(parts, cells, net)
  return { cells, unknown, excluded, unsupported: [...unsupported].sort((a, b) => b[1] - a[1]) }
}
