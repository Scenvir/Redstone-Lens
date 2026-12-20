import type { MicroLog } from './micro.ts'
import { conducts, type Cell } from './circuit.ts'
import { ChunkSchedule } from './placement.ts'
import { simple, type Part, type Vec, type Item } from './litematic.ts'
import { validItem } from './transport.ts'
import { delta, directions, shift } from './pistons.ts'
import { elevation, rise, track, railAngles } from './rails.ts'
import { capacity } from './inspection.ts'

// Multiple cart unloaders can briefly scatter hundreds of separate stacks.
export const entityLimit = 512
// Primed TNT has a bounded lifetime. Reserve separate capacity so a
// sustained volley cannot starve item ejection or existing minecarts.
export const primedLimit = 512
export type BodyState =
  | 'still'
  | 'air'
  | 'ground'
  | 'water'
  | 'bubble'
  | 'rail'
  | 'hit'
  | 'outside'
  | 'portal'
const motionNames: Record<BodyState, string> = {
  still: '静止',
  air: '空中',
  ground: '落地',
  water: '水中',
  bubble: '气泡柱',
  rail: '在轨',
  hit: '命中',
  outside: '越界',
  portal: '触门',
}
export type BodyUpdate = {
  vehicle?: string
  yaw?: number
  cargo?: Item[]
  enabled?: boolean
  railAngles?: [number, number]
  index: number
  pos: Vec
  velocity: Vec
  state: BodyState
  item?: Item
  fuse?: number
  removed?: boolean
}
export type BodySpec = {
  noMerge?: boolean
  cartYaw?: number
  cargo?: Item[]
  enabled?: boolean
  index: number
  id: string
  pos: Vec
  velocity: Vec
  gravity: boolean
  small: boolean
  item?: Item
}
type Body = BodySpec & {
  boat?: boolean
  yaw?: number
  damage?: number
  travelY?: number
  cartGrounded?: boolean
  web?: boolean
  carrier?: Item
  ticked?: boolean
  age?: number
  mergeDue?: boolean
  railAngles?: [number, number]
  state: BodyState
  radius: number
  height: number
  projectile: boolean
  cart: boolean
  fuse?: number
}
export type Cart = Body & { cargo: Item[] }
type VehicleTarget = { id: string; pos: Vec; boat: boolean; yaw: number; size: number }
function cargoSignal(b: Body) {
  const fill = b.cargo?.reduce((n, it) => n + it.count / capacity(it), 0) ?? 0
  return fill ? 1 + Math.floor((14 * fill) / (b.id === 'hopper_minecart' ? 5 : 27) + 1e-10) : 0
}
export type LegacyThrow = '1.20.1' | '1.21.1'
export const throwable = /^(?:ender_pearl|snowball|egg)$/
const projectile = /^(?:ender_pearl|snowball|egg|arrow|spectral_arrow|trident)$/
const vehicle = /^(?:(?:hopper|chest|tnt|furnace|command_block|spawner)_)?minecart$/
const hull =
  /^(?:(?:oak|dark_oak|pale_oak|acacia|birch|cherry|jungle|mangrove|spruce)_(?:chest_)?boat|bamboo_(?:chest_)?raft)$/
const clamp = (v: number) => (Number.isFinite(v) ? Math.max(-4, Math.min(4, v)) : 0)
// Overlapping carts can exchange momentum many times before their next
// movement. Limit displacement in ride/advance, while allowing the impulses
// to accumulate. Keep a finite safety bound for pathological stacks.
// Keep room for the squared length. Even 24 carts can exceed 1e66 before
// separating, and clipping both components creates a false tie at a turnout.
const maxMomentum = Math.sqrt(Number.MAX_VALUE) / 4
const momentum = (v: number) => Math.max(-maxMomentum, Math.min(maxMomentum, v))
const speed = (v: Vec): Vec => [clamp(v[0]), clamp(v[1]), clamp(v[2])]
const epsilon = 1e-7
function waterHeight(c?: Cell) {
  if (!c) return 0
  if (c.id === 'bubble_column' || c.state.waterlogged === 'true') return 8 / 9
  if (c.id !== 'water') return 0
  const n = Number(c.state.level)
  return (n > 0 && n < 8 ? 8 - n : 8) / 9
}
const empty =
  /^(?:water|lava|bubble_column|air|fire|redstone_wire|redstone_torch|redstone_wall_torch|torch|wall_torch|lever|tripwire|tripwire_hook|short_grass|tall_grass|.*_button|.*_pressure_plate|.*rail|.*_sign|.*_banner)$/
const xy = (a: Vec, b: Vec) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

export function motionEligible(p: Part) {
  const id = simple(p.id)
  return (
    p.kind === 'entity' &&
    p.id.startsWith('minecraft:') &&
    !p.nbt?.Marker &&
    !p.pos.some((v) => !Number.isFinite(v) || Math.abs(v) > 30000000) &&
    (projectile.test(id) || vehicle.test(id) || id === 'armor_stand' || id === 'item')
  )
}
export function bodySpecs(parts: Part[]) {
  const bodies: BodySpec[] = []
  for (let index = 0; index < parts.length && bodies.length < entityLimit; index++) {
    const p = parts[index],
      id = simple(p.id),
      n = p.nbt ?? {}
    if (!motionEligible(p)) continue
    const velocity = speed(Array.isArray(n.Motion) ? n.Motion : [0, 0, 0])
    const item =
      id === 'item' && n.Item
        ? {
            id: n.Item.id,
            count: Number(n.Item.count ?? n.Item.Count ?? 1),
            slot: 0,
            data: structuredClone(n.Item),
          }
        : undefined
    const list = n.Items ?? n.items
    const size = id === 'hopper_minecart' ? 5 : id === 'chest_minecart' ? 27 : 0
    const cargo =
      size &&
      Array.isArray(list) &&
      !n.LootTable &&
      !n.loot_table &&
      p.items?.length === list.length &&
      new Set(p.items.map((it) => it.slot)).size === list.length &&
      p.items.every(
        (it) => Number.isInteger(it.slot) && it.slot >= 0 && it.slot < size && validItem(it),
      )
        ? p.items.slice().sort((a, b) => a.slot - b.slot)
        : undefined
    bodies.push({
      index,
      id,
      pos: p.pos,
      velocity,
      gravity: !n.NoGravity,
      small: !!n.Small,
      ...(vehicle.test(id) && Number.isFinite(n.Rotation?.[0]) ? { cartYaw: n.Rotation[0] } : {}),
      ...(cargo ? { cargo } : {}),
      ...(id === 'hopper_minecart' ? { enabled: Boolean(n.Enabled ?? n.enabled ?? true) } : {}),
      ...(item && validItem(item) ? { item } : {}),
      ...(item &&
      (n.Owner || n.Thrower || n.owner || n.thrower || n.PickupDelay === 32767 || n.Age === -32768)
        ? { noMerge: true }
        : {}),
    })
  }
  return bodies
}

function shape(c: Cell) {
  const id = c.id,
    s = c.state
  if (empty.test(id) || (id.endsWith('_trapdoor') && s.open === 'true')) return
  if (id.endsWith('_slab') && s.type !== 'double') return s.type === 'top' ? [0.5, 1] : [0, 0.5]
  if (id.endsWith('_trapdoor')) return s.half === 'top' ? [0.8125, 1] : [0, 0.1875]
  if (id.endsWith('_carpet')) return [0, 0.0625]
  if (id === 'scaffolding') return [14 / 16, 1]
  if (id === 'repeater' || id === 'comparator') return [0, 0.125]
  if (id === 'daylight_detector') return [0, 0.375]
  if (id === 'mud' || id === 'soul_sand') return [0, 14 / 16]
  if (id === 'snow') return [0, Math.max(0, Math.min(1, ((Number(s.layers) || 1) - 1) / 8))]
  return [0, 1]
}

type Box = [number, number, number, number, number, number]
const fenceArms: Record<string, Box> = {
  north: [0.375, 0, 0, 0.625, 1.5, 0.375],
  south: [0.375, 0, 0.625, 0.625, 1.5, 1],
  west: [0, 0, 0.375, 0.375, 1.5, 0.625],
  east: [0.625, 0, 0.375, 1, 1.5, 0.625],
}
const hopperBoxes: Box[] = [
  [0, 0, 0, 1, 0.625, 1],
  [0, 0.625, 0, 0.125, 1, 1],
  [0.875, 0.625, 0, 1, 1, 1],
  [0.125, 0.625, 0, 0.875, 1, 0.125],
  [0.125, 0.625, 0.875, 0.875, 1, 1],
]
// Hollow from y=4/16 and open between the four feet. The complete rim
// still blocks movement but the block must not seal a hopper below it.
const cauldronBoxes: Box[] = [
  [0, 3 / 16, 0, 1, 4 / 16, 1],
  [0, 4 / 16, 0, 2 / 16, 1, 1],
  [14 / 16, 4 / 16, 0, 1, 1, 1],
  [2 / 16, 4 / 16, 0, 14 / 16, 1, 2 / 16],
  [2 / 16, 4 / 16, 14 / 16, 14 / 16, 1, 1],
]
for (const x of [0, 12])
  for (const z of [0, 12]) {
    const edgeX = x === 0 ? 0 : 14,
      edgeZ = z === 0 ? 0 : 14
    cauldronBoxes.push(
      [edgeX / 16, 0, z / 16, (edgeX + 2) / 16, 3 / 16, (z + 4) / 16],
      [(x === 0 ? 2 : 12) / 16, 0, edgeZ / 16, (x === 0 ? 4 : 14) / 16, 3 / 16, (edgeZ + 2) / 16],
    )
  }
// Stairs have a solid half and one to three quarters in the other half.
// Left and right are relative to the direction of ascent, even upside down.
function stairBoxes(c: Cell): Box[] {
  const top = c.state.half === 'top'
  const boxes: Box[] = [top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]]
  const [dx, , dz] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
  const corner = c.state.shape ?? 'straight'
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const front = x * dx + z * dz > 0
      const side = x * dz - z * dx > 0 === corner.endsWith('left')
      if (
        corner.startsWith('outer') ? front && side : front || (corner.startsWith('inner') && side)
      )
        boxes.push([
          x > 0 ? 0.5 : 0,
          top ? 0 : 0.5,
          z > 0 ? 0.5 : 0,
          x > 0 ? 1 : 0.5,
          top ? 0.5 : 1,
          z > 0 ? 1 : 0.5,
        ])
    }
  return boxes
}
// The plate fills only the front quarter. The narrow rod behind it does
// not seal a hopper under a newly broken box, even during extension.
function pistonHead(c: Cell): Box[] {
  const dir = directions.indexOf(c.state.facing)
  const axis = dir < 2 ? 0 : dir < 4 ? 2 : 1
  const plate: Box = [0, 0, 0, 1, 1, 1]
  const rod: Box = [6 / 16, 6 / 16, 6 / 16, 10 / 16, 10 / 16, 10 / 16]
  const extra = c.state.short === 'true' ? 0 : 4 / 16
  if (dir & 1) {
    plate[axis + 3] = rod[axis] = 4 / 16
    rod[axis + 3] = 1 + extra
  } else {
    plate[axis] = rod[axis + 3] = 12 / 16
    rod[axis] = -extra
  }
  return [plate, rod]
}
function collision(c: Cell): Box[] {
  if (c.id === 'soul_fire' || c.id === 'cobweb' || c.id === 'nether_portal') return []
  if (c.id === 'piston_head') return pistonHead(c)
  if (c.id === 'honey_block') return [[1 / 16, 0, 1 / 16, 15 / 16, 15 / 16, 15 / 16]]
  if (c.id === 'cauldron' || c.id.endsWith('_cauldron')) return cauldronBoxes
  if (c.id.endsWith('_stairs')) return stairBoxes(c)
  if (c.id.endsWith('glass_pane') || c.id === 'iron_bars') {
    const { north, south, east, west } = c.state
    return [
      [west === 'true' ? 0 : 7 / 16, 0, 7 / 16, east === 'true' ? 1 : 9 / 16, 1, 9 / 16],
      [7 / 16, 0, north === 'true' ? 0 : 7 / 16, 9 / 16, 1, south === 'true' ? 1 : 9 / 16],
    ]
  }
  if (c.id.endsWith('_wall')) {
    const boxes: Box[] = []
    if (c.state.up !== 'false') boxes.push([0.25, 0, 0.25, 0.75, 1.5, 0.75])
    for (const side of directions.slice(0, 4)) {
      if (!['low', 'tall'].includes(c.state[side])) continue
      boxes.push([
        side === 'west' ? 0 : 5 / 16,
        0,
        side === 'north' ? 0 : 5 / 16,
        side === 'east' ? 1 : 11 / 16,
        1.5,
        side === 'south' ? 1 : 11 / 16,
      ])
    }
    return boxes
  }
  if (c.id === 'chest' || c.id === 'trapped_chest' || c.id === 'ender_chest') {
    const [x, , z] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
    const sign = c.state.type === 'right' ? 1 : c.state.type === 'left' ? -1 : 0
    const dx = z * sign,
      dz = -x * sign
    return [
      [
        dx < 0 ? 0 : 1 / 16,
        0,
        dz < 0 ? 0 : 1 / 16,
        dx > 0 ? 1 : 15 / 16,
        14 / 16,
        dz > 0 ? 1 : 15 / 16,
      ],
    ]
  }
  if (c.id.endsWith('_trapdoor') && c.state.open === 'true') {
    const [dx, , dz] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
    return [
      [dx < 0 ? 13 / 16 : 0, 0, dz < 0 ? 13 / 16 : 0, dx > 0 ? 3 / 16 : 1, 1, dz > 0 ? 3 / 16 : 1],
    ]
  }
  if (c.id.endsWith('_fence_gate')) {
    if (c.state.open === 'true') return []
    return ['east', 'west'].includes(c.state.facing)
      ? [[0.375, 0, 0, 0.625, 1.5, 1]]
      : [[0, 0, 0.375, 1, 1.5, 0.625]]
  }
  if (c.id.endsWith('_coral_wall_fan')) return []
  if (c.id.endsWith('_fence')) {
    const boxes: Box[] = [[0.375, 0, 0.375, 0.625, 1.5, 0.625]]
    for (const arm in fenceArms) if (c.state[arm] === 'true') boxes.push(fenceArms[arm])
    return boxes
  }
  if (c.id === 'hopper') return hopperBoxes
  const span = shape(c)
  return !span || span[1] <= span[0] ? [] : [[0, span[0], 0, 1, span[1], 1]]
}
export class MotionWorld {
  micro?: MicroLog
  private bodies = new Map<number, Body>()
  // Keep just the carts taking part in this tick. Their positions change
  // as each vehicle takes its turn, in insertion order.
  private movingCarts: Body[] = []
  private primed = 0
  private dirty = new Set<number>()
  private removed = new Map<number, BodyUpdate>()
  private detected = new Map<number, Body>()
  private cells: Cell[]
  private offsets: Map<number, Vec>
  private at: (p: Vec) => number
  private floor = 0
  private chunks: ChunkSchedule
  private legacyThrow?: LegacyThrow
  private fixedHitMargin: boolean
  private itemVerticalDrag: number
  private retracting = new Map<number, Box[]>()
  constructor(
    specs: BodySpec[],
    cells: Cell[],
    at: (p: Vec) => number,
    offsets = new Map<number, Vec>(),
    chunks = new ChunkSchedule([0, 0, 0]),
    legacyThrow?: LegacyThrow,
    fixedHitMargin = false,
    itemVerticalDrag = 0.98,
  ) {
    this.itemVerticalDrag = itemVerticalDrag
    this.legacyThrow = legacyThrow
    this.fixedHitMargin = fixedHitMargin
    this.chunks = chunks
    this.cells = cells
    this.offsets = offsets
    this.at = at
    let min = Infinity
    for (const c of cells) min = Math.min(min, c.pos[1])
    for (const s of specs.slice(0, entityLimit)) {
      if (s.pos.some((v) => !Number.isFinite(v) || Math.abs(v) > 30000000)) continue
      const cart = vehicle.test(s.id),
        stand = s.id === 'armor_stand',
        scale = s.small ? 0.5 : 1
      min = Math.min(min, s.pos[1])
      this.bodies.set(s.index, {
        ...s,
        ...(s.cargo ? { cargo: s.cargo.slice() } : {}),
        pos: [...s.pos],
        velocity: speed(s.velocity),
        state: 'still',
        cart,
        projectile: projectile.test(s.id),
        radius: cart ? Math.fround(0.98) / 2 : stand ? 0.25 * scale : 0.125,
        height: cart ? 0.7 : stand ? 1.975 * scale : 0.25,
      })
      const initialRail = cart && this.railAt(s.pos)
      if (initialRail) this.bodies.get(s.index)!.railAngles = railAngles(initialRail)
      this.dirty.add(s.index)
    }
    this.floor = min - 4
  }
  launch(index: number, v: Vec) {
    const b = this.bodies.get(index)
    if (!b || b.state === 'portal') return
    b.velocity = speed(v)
    this.micro?.entity(b, '设置速度 ' + v.join(', '))
    if (b.projectile) b.age = 0
    b.state = 'air'
    this.dirty.add(index)
  }
  spawn(pos: Vec, velocity: Vec, item: Item) {
    return this.create(pos, velocity, item)
  }
  vehicleTarget(base: Vec, d: number, id: string): VehicleTarget | undefined {
    const boat = hull.test(id)
    if (!boat && !vehicle.test(id)) return
    const p = shift(base, d),
      front = this.cells[this.at(p)]
    const below = this.cells[this.at(shift(p, 5))]
    const yaw = [-90, 90, 0, 180, 0, 0][d]
    const size = id === 'hopper_minecart' ? 5 : id.includes('chest_') ? 27 : 0
    // Java adds half the hull width only to the horizontal offset.
    const pos = shift(
      [base[0] + 0.5, base[1] + 0.5, base[2] + 0.5],
      d,
      boat && d < 4 ? 1.25 : 1.125,
    )
    if (boat) {
      if (waterHeight(front)) pos[1] += 1
      else if (front || !waterHeight(below)) return
    } else {
      pos[1] = p[1]
      if (track(front)) pos[1] += rise(front) !== undefined ? 0.6 : 0.1
      else if (!front && track(below)) pos[1] += d !== 5 && rise(below) !== undefined ? -0.4 : -0.9
      else return
    }
    return { id, pos, boat, yaw, size }
  }
  freeSlots() {
    return entityLimit - this.bodies.size + this.primed
  }
  usage() {
    return { moving: this.bodies.size - this.primed, primed: this.primed }
  }
  // A full, non-consuming read. Never expose mutable bodies or private NBT.
  entityReadings() {
    const stack = ({ slot, id, count }: Item) => ({ slot, id, count })
    return Array.from(this.bodies.values(), (b) => ({
      index: b.index,
      id: b.id,
      state: b.state,
      pos: [...b.pos] as Vec,
      velocity: [...b.velocity] as Vec,
      ...(b.item ? { item: stack(b.item) } : {}),
      ...(b.cargo ? { cargo: b.cargo.map(stack) } : {}),
      ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
      ...(b.fuse !== undefined ? { fuse: b.fuse } : {}),
    }))
  }
  deploy({ id, pos, boat, yaw, size }: VehicleTarget, cargo: Item[], carrier: Item) {
    if (this.freeSlots() <= 0) return false
    let index = -1
    while (this.bodies.has(index)) index--
    this.bodies.set(index, {
      index,
      id,
      pos,
      boat,
      yaw,
      carrier,
      cart: !boat,
      gravity: true,
      small: false,
      velocity: [0, 0, 0],
      radius: boat ? 0.6875 : Math.fround(0.98) / 2,
      height: boat ? 0.5625 : 0.7,
      state: 'air',
      projectile: false,
      ...(size ? { cargo } : {}),
      ...(id === 'hopper_minecart' ? { enabled: true } : {}),
    })
    this.removed.delete(index)
    this.dirty.add(index)
    return true
  }
  prime([x, y, z]: Vec) {
    // A repeatable initial kick keeps reset/replay deterministic.
    const angle = (x * 31 + y * 17 + z) * 2.39996
    return this.create(
      [x + 0.5, y, z + 0.5],
      [-0.02 * Math.sin(angle), 0.2, -0.02 * Math.cos(angle)],
    )
  }
  private create(pos: Vec, velocity: Vec, item?: Item) {
    if (item ? this.freeSlots() <= 0 : this.primed >= primedLimit) return false
    if (!item) this.primed++
    let index = -1
    while (this.bodies.has(index)) index--
    this.bodies.set(index, {
      index,
      id: item ? 'item' : 'tnt',
      ...(item ? { item } : { fuse: 80 }),
      pos,
      velocity,
      gravity: true,
      small: false,
      cart: false,
      projectile: false,
      state: 'air',
      radius: item ? 0.125 : 0.49,
      height: item ? 0.25 : 0.98,
    })
    this.removed.delete(index)
    this.dirty.add(index)
    return true
  }
  *drops(): Generator<Body> {
    for (const b of this.bodies.values()) if (b.item && b.state !== 'outside') yield b
  }
  *carts(): Generator<Cart> {
    for (const b of this.bodies.values())
      if ((b.cart || b.boat) && b.cargo && b.state !== 'outside' && b.state !== 'portal')
        yield b as Cart
  }
  // The hull can touch a portal even if its centre is in the adjacent cell.
  // Retain the boat and cargo for inspection at the single-dimension boundary.
  private touchesPortal(b: Body) {
    const [x, y, z] = b.pos,
      r = b.radius
    for (let a = Math.floor(x - r + epsilon); a < x + r - epsilon; a++)
      for (let h = Math.floor(y + epsilon); h < y + b.height - epsilon; h++)
        for (let c = Math.floor(z - r + epsilon); c < z + r - epsilon; c++)
          if (this.cells[this.at([a, h, c])]?.id === 'nether_portal') return true
    return false
  }
  // Default minecarts check the blocks touched during movement and again
  // after snapping to rail height. The two heights differ on a slope.
  private contactDamage(cart: Cart, y: number) {
    const [x, , z] = cart.pos,
      r = cart.radius,
      h = Math.floor(y)
    let hit = 0
    for (let a = Math.floor(x - r + 0.001); a < x + r - 0.001; a++)
      for (let c = Math.floor(z - r + 0.001); c < z + r - 0.001; c++)
        for (let j = h; j < y + cart.height - 0.001; j++) {
          const id = this.cells[this.at([a, j, c])]?.id
          if (id === 'lava_cauldron' && y - j < 15 / 16 && y + cart.height > j + 0.25) hit = 40
          else if (id === 'soul_fire') hit = Math.max(20, hit)
          else if (id === 'fire') hit = Math.max(10, hit)
        }
    return hit
  }
  damaged(cart: Cart) {
    if (!cart.cart || !cart.ticked) return false
    const y = cart.pos[1]
    const first = this.contactDamage(cart, cart.travelY ?? y)
    const last =
      cart.travelY === undefined || cart.travelY === y ? first : this.contactDamage(cart, y)
    cart.damage = Math.max(0, (cart.damage ?? 0) - 1) + first + last
    return cart.damage > 40
  }
  cargoChanged(cart: Cart) {
    this.dirty.add(cart.index)
  }
  item(index: number) {
    return this.bodies.get(index)?.item
  }
  replace(index: number, item?: Item) {
    const b = this.bodies.get(index)
    if (!b) return
    if (item) b.item = item
    else {
      this.removed.set(index, {
        index,
        pos: [...b.pos],
        velocity: [0, 0, 0],
        state: b.state,
        removed: true,
      })
      if (b.fuse !== undefined) this.primed--
      this.bodies.delete(index)
    }
    this.dirty.add(index)
  }
  // A retracting piston retains its shortened base plus a moving head
  // through both half-steps. The head is hidden in the destination layout.
  retract(base: number, head: number, progress?: number) {
    if (progress === undefined) {
      this.retracting.delete(base)
      return
    }
    const h = this.cells[head],
      d = directions.indexOf(h.state.facing)
    const axis = d < 2 ? 0 : d < 4 ? 2 : 1
    const sign = delta[d][axis]
    const foot: Box = [0, 0, 0, 1, 1, 1]
    foot[axis + (sign > 0 ? 3 : 0)] -= sign * 0.25
    const parts = pistonHead({ ...h, state: { ...h.state, short: String(progress >= 0.5) } })
    for (const box of parts) {
      box[axis] += sign * (1 - progress)
      box[axis + 3] += sign * (1 - progress)
    }
    this.retracting.set(base, [foot, ...parts])
  }
  // Most active pistons in a sorter are far from its carts. Restrict the
  // extra layer of block checks to entities near a displaced shape. Large
  // assemblies use the conservative scan instead of a long per-body walk.
  private nearMoving(x: number, y: number, z: number) {
    const n = this.offsets.size + this.retracting.size
    if (!n) return false
    if (n > 24) return true
    const close = (i: number) => {
      const pos = this.cells[i].pos
      return Math.abs(pos[0] - x) <= 4 && Math.abs(pos[1] - y) <= 4 && Math.abs(pos[2] - z) <= 4
    }
    for (const i of this.offsets.keys()) if (close(i)) return true
    for (const i of this.retracting.keys()) if (close(i)) return true
    return false
  }
  private clip(b: Body, axis: number, amount: number, ignore?: Set<number>, base?: number) {
    if (!amount) return ''
    const [x, y, z] = b.pos,
      r = b.radius
    const lo = [x - r, y, z - r],
      hi = [x + r, y + b.height, z + r]
    const first = lo.map((v, k) => Math.floor(v + (k === axis ? Math.min(0, amount) : 0) + epsilon))
    const last = hi.map((v, k) => Math.floor(v + (k === axis ? Math.max(0, amount) : 0) - epsilon))
    let distance = amount,
      hit = ''
    if (b.cart)
      for (const other of this.movingCarts) {
        if (other === b || other.state === 'outside') continue
        const reach = r + other.radius
        if (
          (axis !== 0 && Math.abs(other.pos[0] - x) >= reach - epsilon) ||
          (axis !== 2 && Math.abs(other.pos[2] - z) >= reach - epsilon) ||
          (axis !== 1 &&
            (y + b.height <= other.pos[1] + epsilon || y >= other.pos[1] + other.height - epsilon))
        )
          continue
        const delta = other.pos[axis] - b.pos[axis]
        const gap =
          amount > 0
            ? delta - (axis === 1 ? b.height : reach)
            : delta + (axis === 1 ? other.height : reach)
        if (amount > 0 ? gap >= -epsilon && gap < distance : gap <= epsilon && gap > distance) {
          distance = gap
          hit = 'minecart'
        }
      }
    // A moving piston is indexed at its destination while its collision
    // shape can still be a full block away during the entity phase.
    const margin = this.nearMoving(x, y, z) ? 1 : 0
    for (let a = first[0] - margin; a <= last[0] + margin; a++)
      for (let h = first[1] - 1 - margin; h <= last[1] + margin; h++)
        for (let c = first[2] - margin; c <= last[2] + margin; c++) {
          const cell: Vec = [a, h, c],
            i = this.at(cell)
          if (i < 0 || ignore?.has(i)) continue
          const offset = this.offsets.get(i)
          const retreat = this.retracting.get(i)
          if (
            !offset &&
            !retreat &&
            (a < first[0] || a > last[0] || c < first[2] || c > last[2] || h > last[1])
          )
            continue
          const block = this.cells[i]
          if (block.id === 'scaffolding' && (axis !== 1 || amount > 0 || y < h + 1 - epsilon))
            continue
          if (
            !offset &&
            !retreat &&
            h < first[1] &&
            !block.id.endsWith('_fence') &&
            !block.id.endsWith('_fence_gate') &&
            !block.id.endsWith('_wall')
          )
            continue
          if (offset) for (let k = 0; k < 3; k++) cell[k] += offset[k]
          // During the head's own push only the shortened base can block it.
          for (const box of retreat && i === base ? [retreat[0]] : (retreat ?? collision(block))) {
            if (
              cell.some(
                (base, k) =>
                  k !== axis &&
                  (hi[k] <= base + box[k] + epsilon || lo[k] >= base + box[k + 3] - epsilon),
              )
            )
              continue
            const gap =
              amount > 0 ? cell[axis] + box[axis] - hi[axis] : cell[axis] + box[axis + 3] - lo[axis]
            if (amount > 0 ? gap >= -epsilon && gap < distance : gap <= epsilon && gap > distance) {
              distance = gap
              hit = block.id
            }
          }
        }
    b.pos[axis] += distance
    return hit
  }
  // Entity.limitPistonMovement bounds cumulative requested displacement
  // along each axis, even when several adjacent pistons touch one entity.
  private pistonDeltas = new Map<Body, Vec>()
  push(
    index: number,
    direction: number,
    first: boolean,
    ignore: Set<number>,
    onPlate?: (i: number) => void,
  ) {
    if (!this.bodies.size) return
    const axis = direction < 2 ? 0 : direction < 4 ? 2 : 1
    const sign = delta[direction][axis]
    const c = this.cells[index]
    // Retracting head boxes are already offset relative to the base. The
    // stationary foot is not swept, but still participates in clipping.
    const retreat = this.retracting.get(index)
    const p = retreat ? c.pos : shift(c.pos, direction, first ? -1 : -0.5)
    const boxes = retreat ? retreat.slice(1) : collision(c)
    if (!boxes.length) return
    for (const b of this.bodies.values()) {
      if (b.state === 'hit' || b.state === 'outside' || b.state === 'portal') continue
      const r = b.radius,
        [x, y, z] = b.pos
      if (
        x + r < p[0] - 0.75 ||
        x - r > p[0] + 1.75 ||
        y + b.height < p[1] - 0.75 ||
        y > p[1] + 2 ||
        z + r < p[2] - 0.75 ||
        z - r > p[2] + 1.75
      )
        continue
      if (!this.chunks.entities(b.pos)) continue
      const lo = [x - r, y, z - r],
        hi = [x + r, y + b.height, z + r]
      let amount = 0
      let launch = false
      for (const box of boxes) {
        if (p.some((v, k) => k !== axis && (lo[k] >= v + box[k + 3] || hi[k] <= v + box[k])))
          continue
        const edge = p[axis] + box[axis + (sign > 0 ? 3 : 0)]
        const gap = sign > 0 ? edge + 0.5 - lo[axis] : hi[axis] - edge + 0.5
        if (gap <= 0) continue
        if (c.id === 'slime_block' && (sign > 0 ? hi[axis] > p[axis] : lo[axis] < p[axis] + 1))
          launch = true
        if (sign > 0 ? hi[axis] <= edge : lo[axis] >= edge) continue
        amount = Math.max(amount, Math.min(0.5, gap) + 0.01)
      }
      if (launch) {
        b.velocity[axis] = sign
        this.dirty.add(b.index)
      }
      // Honey also carries grounded entities with their center over its
      // previous top face. Flying objects close to the top stay independent.
      const carry =
        axis !== 1 &&
        c.id === 'honey_block' &&
        b.state === 'ground' &&
        y >= p[1] + 15 / 16 - epsilon &&
        y < p[1] + 1.500001 &&
        x >= p[0] &&
        x <= p[0] + 1 &&
        z >= p[2] &&
        z <= p[2] + 1
      if (carry) amount = Math.max(amount, 0.5)
      if (!amount) continue
      let used = this.pistonDeltas.get(b)
      if (!used) this.pistonDeltas.set(b, (used = [0, 0, 0]))
      const before = b.pos[axis]
      const displace = (request: number) => {
        const prior = used[axis]
        used[axis] = Math.max(-0.51, Math.min(0.51, prior + request))
        const distance = used[axis] - prior
        if (Math.abs(distance) <= 1e-5) return ''
        const stop = this.clip(b, axis, distance, ignore, retreat ? index : undefined)
        if (stop) b.velocity[axis] = 0
        return stop
      }
      const stop = displace(sign * amount)
      if (retreat) {
        // PistonMovingBlockEntity.fixEntityWithinPistonBase pushes an entity
        // back out through the front unless it overlaps the rear face.
        const min = b.pos[axis] - (axis === 1 ? 0 : r)
        const max = b.pos[axis] + (axis === 1 ? b.height : r)
        const depth = sign > 0 ? max - p[axis] : p[axis] + 1 - min
        if (min < p[axis] + 1 && max > p[axis] && depth < 1.01)
          displace(-sign * (Math.min(depth + 0.01, 0.5) + 0.01))
      }
      const moved = b.pos[axis] - before
      if (Math.abs(moved) > epsilon) b.state = 'air'
      if (this.micro)
        this.micro.entity(
          b,
          (carry ? '蜂蜜块携带' : launch ? '黏液块弹射' : '活塞推挤') +
            ' · 向' +
            ['东', '西', '南', '北', '上', '下'][moved * sign < 0 ? direction ^ 1 : direction] +
            ' ' +
            Math.abs(+moved.toFixed(5)) +
            ' 格' +
            (stop ? ' · 受阻' : ''),
          c.pos,
        )
      this.dirty.add(b.index)
      if (onPlate && Math.abs(moved) > epsilon)
        this.collectContacts(b, new Map(), true, undefined, onPlate, true)
    }
  }
  private railAt([x, y, z]: Vec) {
    const pos: Vec = [Math.floor(x), Math.floor(y), Math.floor(z)]
    const below = this.cells[this.at(shift(pos, 5))]
    // The default cart checks the block below first. This also catches
    // flat rails beneath a short support such as soul sand.
    if (track(below)) return below
    const c = this.cells[this.at(pos)]
    return track(c) ? c : undefined
  }
  private wetCart(b: Body) {
    const [x, y, z] = b.pos,
      r = b.radius - 0.001
    for (let a = Math.floor(x - r); a < x + r; a++)
      for (let h = Math.floor(y + 0.001); h < y + b.height - 0.001; h++)
        for (let c = Math.floor(z - r); c < z + r; c++) {
          const depth = waterHeight(this.cells[this.at([a, h, c])])
          if (depth && h + depth > y + 0.001) return true
        }
    return false
  }
  private bubbleContact(b: Body) {
    const [x, y, z] = b.pos,
      r = b.radius - 0.001
    for (let a = Math.floor(x - r); a < x + r; a++)
      for (let h = Math.floor(y + 0.001); h < y + b.height - 0.001; h++)
        for (let c = Math.floor(z - r); c < z + r; c++) {
          const p: Vec = [a, h, c],
            cell = this.cells[this.at(p)]
          if (cell?.id !== 'bubble_column') continue
          const top = this.at(shift(p, 4)) < 0
          b.velocity[1] =
            cell.state.drag === 'true'
              ? Math.max(top ? -0.9 : -0.3, b.velocity[1] - 0.03)
              : Math.min(top ? 1.8 : 0.7, b.velocity[1] + (top ? 0.1 : 0.06))
        }
  }
  // Default (non-experimental) minecart physics projects onto the chord
  // joining the two exits before movement. A curve changes heading on exit.
  private ride(b: Body, c: Cell) {
    const wet = this.wetCart(b)
    const [a, d] = track(c)!,
      p = b.pos,
      v = b.velocity
    const slope = rise(c)
    const dx = (delta[d][0] - delta[a][0]) / 2,
      dz = (delta[d][2] - delta[a][2]) / 2
    const len = Math.hypot(dx, dz)
    const x = c.pos[0] + 0.5 + delta[a][0] / 2,
      z = c.pos[2] + 0.5 + delta[a][2] / 2
    const t = ((p[0] - x) * dx + (p[2] - z) * dz) / (dx * dx + dz * dz)
    p[0] = x + dx * t
    p[2] = z + dz * t
    const start = elevation(c, p)
    b.travelY = c.pos[1] + (slope === undefined ? 0 : 1)
    // Java clips horizontal travel at the upper level of a slope, then
    // snaps the result to the rail height. A solid support can be at its end.
    p[1] = slope === undefined ? start : c.pos[1] + 1
    if (slope !== undefined) {
      const g = wet ? 0.0015625 : 0.0078125
      v[0] -= dx * g
      v[2] -= dz * g
    }
    const sign = v[0] * dx + v[2] * dz < 0 ? -1 : 1
    const powered = c.state.powered === 'true'
    if (c.id === 'activator_rail' && b.id === 'hopper_minecart' && b.enabled !== !powered) {
      b.enabled = !powered
      this.dirty.add(b.index)
    }
    // The dot product chooses a direction, but even a perpendicular entry
    // onto a straight track redirects the full incoming horizontal speed.
    let speed = Math.min(2, Math.hypot(v[0], v[2]))
    if (c.id === 'powered_rail' && !powered) speed = speed < 0.03 ? 0 : speed * 0.5
    // Java limits each axis of the displacement separately. Powered rails
    // can accumulate more momentum than is used during a single tick.
    const limit = wet ? 0.2 : 0.4
    const travel = (axis: number) => Math.max(-limit, Math.min(limit, (sign * axis * speed) / len))
    const support = slope === undefined ? undefined : shift(c.pos, slope)
    const ignore =
      support && track(this.cells[this.at(shift(support, 4))])
        ? new Set([this.at(support)])
        : undefined
    const hitX = this.clip(b, 0, travel(dx), ignore)
    const hitZ = this.clip(b, 2, travel(dz), ignore)
    // A bend can graze a comparator or other low block on just one
    // axis. Preserve the unblocked component when entering the next rail.
    if (hitX || hitZ) speed *= Math.hypot(hitX ? 0 : dx, hitZ ? 0 : dz) / len
    if (slope !== undefined)
      p[1] = Math.max(c.pos[1] + 1 / 16, Math.min(c.pos[1] + 17 / 16, elevation(c, p)))
    const next = this.railAt(p)
    if (next) p[1] = elevation(next, p)
    else
      p[1] =
        c.pos[1] +
        (slope !== undefined && Math.floor(p[slope < 2 ? 0 : 2]) === support![slope < 2 ? 0 : 2]
          ? 1
          : 0)
    // Container carts use single-precision friction, including the intermediate product.
    const drag = b.cargo
      ? Math.fround(Math.fround(0.98) + Math.fround((15 - cargoSignal(b)) * Math.fround(0.001)))
      : 0.96
    speed = Math.max(0, speed * drag * (wet ? 0.95 : 1) + (next ? (start - p[1]) * 0.05 : 0))
    // Projecting onto a freshly changed curve can itself reach the next cell.
    const crossX = Math.floor(p[0]) - c.pos[0],
      crossZ = Math.floor(p[2]) - c.pos[2]
    const free = Math.hypot(hitX ? 0 : dx, hitZ ? 0 : dz) || 1
    v[0] = speed * (crossX || crossZ ? crossX : hitX ? 0 : (sign * dx) / free)
    v[2] = speed * (crossX || crossZ ? crossZ : hitZ ? 0 : (sign * dz) / free)
    v[1] = 0
    if (c.id === 'powered_rail' && powered) {
      if (speed > 0.01) {
        const boost = (speed + 0.06) / speed
        v[0] *= boost
        v[2] *= boost
      } else if (slope === undefined) {
        for (const dir of [a, d]) {
          const wall = this.cells[this.at(shift(c.pos, dir))]
          // A stopped cart checks redstone conduction, not collision height.
          // Glass and an open gate must not reverse a launch from the far wall.
          if (wall && conducts(wall)) {
            v[0] = -delta[dir][0] * 0.02
            v[2] = -delta[dir][2] * 0.02
            break
          }
        }
      }
    }
    for (const axis of [0, 2]) if (Math.abs(v[axis]) < 0.0001) v[axis] = 0
    b.railAngles = railAngles(next ?? c)
    b.state = 'rail'
  }
  // Sample the saved fluid field over the item bounding box. Normalize each
  // local gradient before combining it, including drops into a lower channel.
  private current(b: Body) {
    const [x, y, z] = b.pos
    let fx = 0,
      fz = 0,
      depth = 0
    for (let i = Math.floor(x - 0.124); i <= Math.floor(x + 0.124); i++)
      for (let j = Math.floor(z - 0.124); j <= Math.floor(z + 0.124); j++)
        for (let k = Math.floor(y + 0.001); k <= Math.floor(y + 0.249); k++) {
          const pos: Vec = [i, k, j],
            c = this.cells[this.at(pos)]
          const h = waterHeight(c)
          if (!h || k + h <= y + 0.001) continue
          depth = Math.max(depth, k + h - y)
          let vx = 0,
            vz = 0
          for (let d = 0; d < 4; d++) {
            const q = shift(pos, d),
              n = this.cells[this.at(q)]
            const other = waterHeight(n)
            let diff = 0
            if (other) diff = h - other
            else if (!n || !shape(n)) {
              const lower = waterHeight(this.cells[this.at(shift(q, 5))])
              if (lower) diff = h + 8 / 9 - lower
            }
            vx += delta[d][0] * diff
            vz += delta[d][2] * diff
          }
          const mag = Math.hypot(vx, vz)
          if (mag > 1e-8) {
            fx += vx / mag
            fz += vz / mag
          }
        }
    const norm = Math.hypot(fx, fz)
    if (norm > 1e-8) {
      b.velocity[0] = clamp(b.velocity[0] + (0.014 * fx) / norm)
      b.velocity[2] = clamp(b.velocity[2] + (0.014 * fz) / norm)
    }
    return depth
  }
  // A drop may begin inside a collision shape (e.g. a cart broken under
  // a waterlogged chest). Java pushes it towards a nearby open face and
  // ignores clipping for this move only. Use a reproducible random impulse.
  private escapeSeed = 0x4d4953
  private escape(b: Body) {
    const [x, y, z] = b.pos
    const lo = [x - 0.125, y, z - 0.125],
      hi = [x + 0.125, y + 0.25, z + 0.125]
    let inside = false
    scan: for (let a = Math.floor(lo[0] + epsilon); a < hi[0] - epsilon; a++)
      for (let h = Math.floor(y + epsilon); h < hi[1] - epsilon; h++)
        for (let c = Math.floor(lo[2] + epsilon); c < hi[2] - epsilon; c++) {
          const p: Vec = [a, h, c],
            i = this.at(p)
          if (i < 0 || this.offsets.has(i)) continue
          for (const box of collision(this.cells[i])) {
            if (
              p.every(
                (base, k) => hi[k] > base + box[k] + epsilon && lo[k] < base + box[k + 3] - epsilon,
              )
            ) {
              inside = true
              break scan
            }
          }
        }
    if (!inside) return false
    const center: Vec = [x, y + 0.125, z],
      p = center.map(Math.floor) as Vec
    let best = Infinity,
      dir = 4
    for (const d of [4, 3, 2, 1, 0]) {
      const axis = d < 2 ? 0 : d < 4 ? 2 : 1
      const distance = delta[d][axis] < 0 ? center[axis] - p[axis] : 1 - center[axis] + p[axis]
      if (distance >= best) continue
      const other = this.cells[this.at(shift(p, d))]
      if (other && collision(other).some((box) => box.every((v, k) => v === (k < 3 ? 0 : 1))))
        continue
      dir = d
      best = distance
    }
    this.escapeSeed = (Math.imul(this.escapeSeed, 1664525) + 1013904223) >>> 0
    const impulse = 0.1 + (0.2 * this.escapeSeed) / 4294967296
    for (let a = 0; a < 3; a++) {
      b.velocity[a] = delta[dir][a] ? impulse * delta[dir][a] : b.velocity[a] * 0.75
      b.pos[a] += b.velocity[a]
    }
    return true
  }
  // Trace the thrown item's position along the whole segment. Expanding the
  // block by the body's radius makes glancing impacts happen a tick early.
  private throwSegment(body: Body) {
    const { pos, velocity: v } = body
    const lo = pos.map((x, i) => Math.floor(x + Math.min(0, v[i])))
    const hi = pos.map((x, i) => Math.floor(x + Math.max(0, v[i])))
    const margin = this.offsets.size || this.retracting.size ? 1 : 0
    let nearest = Infinity
    for (let x = lo[0] - margin; x <= hi[0] + margin; x++)
      for (let y = lo[1] - 1 - margin; y <= hi[1] + margin; y++)
        for (let z = lo[2] - margin; z <= hi[2] + margin; z++) {
          const base: Vec = [x, y, z],
            index = this.at(base)
          if (index < 0) continue
          const offset = this.offsets.get(index)
          for (const box of this.retracting.get(index) ?? collision(this.cells[index])) {
            let enter = 0,
              exit = 1
            for (let k = 0; k < 3; k++) {
              const relative = base[k] + (offset?.[k] ?? 0) - pos[k]
              const a = relative + box[k],
                b = relative + box[k + 3]
              if (!v[k]) {
                if (a > 0 || b < 0) {
                  exit = -1
                  break
                }
              } else {
                enter = Math.max(enter, (v[k] > 0 ? a : b) / v[k])
                exit = Math.min(exit, (v[k] > 0 ? b : a) / v[k])
              }
            }
            if (enter < exit) nearest = Math.min(nearest, enter)
          }
        }
    // ThrowableProjectile uses a ray, clipped to the first block hit. In
    // 26.4 the entity hitbox margin grows with flight time (ProjectileUtil).
    // Only targets with known hitboxes and no simulated riding links qualify.
    body.age = (body.age ?? 0) + 1
    const pad = Math.fround(
      this.fixedHitMargin || this.legacyThrow
        ? 0.3
        : Math.min(0.3, Math.max(0, (body.age - 2) / 20)),
    )
    let hitBody: Body | undefined
    for (const target of this.bodies.values()) {
      if (
        !(target.id === 'armor_stand' || target.cart || target.boat) ||
        target.state === 'outside' ||
        target.state === 'portal'
      )
        continue
      let enter = 0,
        exit = Math.min(1, nearest)
      for (let k = 0; k < 3; k++) {
        const p = target.pos[k] - pos[k]
        const low = p - (k === 1 ? 0 : target.radius) - pad
        const high = p + (k === 1 ? target.height : target.radius) + pad
        if (v[k] === 0) {
          if (low >= 0 || high <= 0) {
            exit = -1
            break
          }
        } else {
          enter = Math.max(enter, (v[k] > 0 ? low : high) / v[k])
          exit = Math.min(exit, (v[k] > 0 ? high : low) / v[k])
        }
      }
      if (enter < exit) {
        nearest = enter
        hitBody = target
      }
    }
    for (let i = 0; i < 3; i++) pos[i] += v[i] * Math.min(1, nearest)
    if (hitBody) this.micro?.entity(body, '命中 ' + hitBody.id + ' #' + hitBody.index, hitBody.pos)
    return nearest !== Infinity
  }
  private advance(b: Body) {
    const [x, y, z] = b.pos
    const c = this.cells[this.at([Math.floor(x), Math.floor(y + 0.001), Math.floor(z)])],
      v = b.velocity
    const rail = b.cart ? this.railAt(b.pos) : undefined
    if (b.cart) b.travelY = undefined
    if (rail) {
      b.cartGrounded = false
      this.ride(b, rail)
      this.bubbleContact(b)
      return
    }
    b.railAngles = undefined
    const item = b.id === 'item'
    const stand = b.id === 'armor_stand'
    const wasGrounded = b.state === 'ground'
    if (stand) for (const a of [0, 1, 2]) if (Math.abs(v[a]) < 0.003) v[a] = 0
    const depth = item ? this.current(b) : 0
    const water = item
      ? depth > 0
      : b.cart
        ? this.wetCart(b)
        : c?.id === 'water' || c?.id === 'bubble_column'
    const thrown = b.projectile && throwable.test(b.id)
    const throwDrag = Math.fround(water ? 0.8 : 0.99)
    if (b.boat && waterHeight(c)) {
      // Unoccupied hulls float near the local surface. No passenger input.
      const surface = Math.floor(y + 0.001) + waterHeight(c)
      v[1] = Math.min(0.2, (surface - 0.1 - y) * 0.25 + v[1] * 0.5)
    } else if (!item && !b.cart && c?.id === 'bubble_column') {
      v[1] = c.state.drag === 'true' ? Math.max(-0.3, v[1] - 0.03) : Math.min(0.7, v[1] + 0.06)
    } else if (item && depth > Math.fround(0.1)) {
      v[0] *= Math.fround(0.99)
      v[2] *= Math.fround(0.99)
      if (v[1] < Math.fround(0.06)) v[1] += Math.fround(0.0005)
    } else if (!b.projectile && !stand && b.gravity)
      v[1] = Math.max(-4, v[1] - (b.cart && water ? 0.005 : 0.04))
    // Thrown items apply gravity and drag before their sweep in Java 26.4.
    // Arrows and tridents update their velocity after moving.
    if (thrown && !this.legacyThrow) {
      if (b.gravity) v[1] -= 0.03
      for (let i = 0; i < 3; i++) v[i] = clamp(v[i] * throwDrag)
    }
    if (item) {
      const horizontal = v[0] * v[0] + v[2] * v[2]
      b.age = (b.age ?? 0) + 1
      // Java staggers slow grounded items by runtime entity id. Schematics
      // lack those ids, so use a stable, one-based entity order as the phase.
      if (
        b.state === 'ground' &&
        !water &&
        horizontal <= Math.fround(1e-5) &&
        ((b.age + Math.abs(b.index) + 1) & 3) !== 0
      )
        return
    }
    if (b.cart) {
      // AbstractMinecart.comeOffTrack uses the previous ground contact for
      // braking, then applies air drag only if the cart is still airborne.
      const limit = water ? 0.2 : 0.4
      for (const axis of [0, 2]) v[axis] = Math.max(-limit, Math.min(limit, v[axis]))
      if (b.cartGrounded) for (let axis = 0; axis < 3; axis++) v[axis] *= 0.5
    }
    if (b.web) {
      v[0] *= 0.25
      v[1] *= 0.05
      v[2] *= 0.25
    }
    const horizontal = v[0] * v[0] + v[2] * v[2]
    if (thrown && this.throwSegment(b)) {
      b.state = 'hit'
      b.velocity = [0, 0, 0]
      return
    }
    const steps =
      thrown || (item && this.escape(b))
        ? 0
        : Math.max(1, Math.ceil(Math.max(...v.map(Math.abs)) / 0.24))
    let grounded = false
    let support = ''
    for (let n = 0; n < steps; n++) {
      for (const a of [1, 0, 2]) {
        if (grounded && a !== 1 && (item || b.cart) && horizontal <= 1e-7) continue
        const stop = this.clip(b, a, v[a] / steps)
        if (!stop) continue
        if (b.projectile) {
          b.state = 'hit'
          b.velocity = [0, 0, 0]
          return
        }
        if (a === 1 && v[a] < 0) {
          if (stop === 'slime_block' && v[a] < -0.1) {
            v[a] *= -0.8
            continue
          }
          grounded = true
          support = stop
        }
        v[a] = 0
      }
    }
    if (
      (b.pos[1] < this.floor && b.fuse === undefined) ||
      b.pos.some((p) => Math.abs(p) > 30000000)
    ) {
      b.state = 'outside'
      b.velocity = [0, 0, 0]
      return
    }
    if (thrown && this.legacyThrow) {
      for (let i = 0; i < 3; i++) v[i] *= throwDrag
      if (b.gravity) v[1] -= this.legacyThrow === '1.20.1' ? Math.fround(0.03) : 0.03
    } else if (!thrown) {
      let drag =
        water && !item ? (b.projectile ? 0.6 : 0.8) : b.projectile ? 0.99 : grounded ? 0.588 : 0.98
      if (b.cart) {
        b.cartGrounded = grounded
        drag = grounded ? 1 : Math.fround(0.95)
        this.bubbleContact(b)
        const [a, h, c] = b.pos
        const floor = this.cells[this.at([Math.floor(a), Math.floor(h - 0.500001), Math.floor(c)])]
        const atFeet = this.cells[this.at([Math.floor(a), Math.floor(h), Math.floor(c)])]
        if (
          atFeet?.id !== 'bubble_column' &&
          atFeet?.id !== 'water' &&
          (floor?.id === 'soul_sand' || floor?.id === 'honey_block')
        ) {
          v[0] *= Math.fround(0.4)
          v[2] *= Math.fround(0.4)
        }
      }
      if (item) {
        // ItemEntity applies block contacts after the sweep, before drag.
        // A box straddling two column cells receives both impulses.
        this.bubbleContact(b)
        // ItemEntity samples almost a full block below its feet. A lower
        // slab over packed ice therefore retains the ice's horizontal drag.
        const floor =
          this.cells[
            this.at([
              Math.floor(b.pos[0]),
              Math.floor(b.pos[1] - Math.fround(0.999999)),
              Math.floor(b.pos[2]),
            ])
          ]?.id ?? support
        const friction =
          floor === 'blue_ice'
            ? 0.989
            : floor === 'ice' || floor === 'packed_ice' || floor === 'frosted_ice'
              ? 0.98
              : 0.6
        drag = grounded ? Math.fround(Math.fround(friction) * Math.fround(0.98)) : Math.fround(0.98)
      }
      if (stand && !water) {
        // LivingEntity applies gravity after moving and uses the previous
        // ground contact for friction, including the first flight off slime.
        drag = Math.fround(Math.fround(0.91) * (wasGrounded ? Math.fround(0.6) : 1))
        if (b.gravity) v[1] = Math.max(-4, v[1] - 0.08)
      }
      v[0] *= drag
      v[2] *= drag
      v[1] *= item
        ? this.itemVerticalDrag
        : stand && !water
          ? Math.fround(0.98)
          : water || b.projectile || b.cart
            ? drag
            : 0.98
      if (b.cart) this.bubbleContact(b)
      if (b.projectile && b.gravity) v[1] -= 0.05
    }
    if (item) {
      if (b.web) v.fill(0)
      const [a, h, c] = b.pos
      b.web =
        this.cells[this.at([Math.floor(a), Math.floor(h), Math.floor(c)])]?.id === 'cobweb' ||
        this.cells[this.at([Math.floor(a), Math.floor(h + 0.249), Math.floor(c)])]?.id === 'cobweb'
    }
    // Java samples water at the start of an item tick and again after drag.
    const immersed = item ? this.current(b) > 0 : water
    b.state =
      c?.id === 'bubble_column' ? 'bubble' : immersed ? 'water' : grounded ? 'ground' : 'air'
    for (let i = 0; i < 3; i++) v[i] = Math.abs(v[i]) < (item ? 1e-10 : 0.0001) ? 0 : clamp(v[i])
  }
  blocksHopper(i: number) {
    const c = this.cells[i]
    if (!c || c.id === 'beehive' || c.id === 'bee_nest') return false
    const boxes = collision(c)
    return boxes.length === 1 && boxes[0].every((v, k) => v === (k < 3 ? 0 : 1))
  }
  private pushCarts(b: Body, previous: Vec) {
    if (b.state === 'outside') return
    const [x, y, z] = b.pos
    const mx = x - previous[0],
      mz = z - previous[2]
    if (mx * mx + mz * mz > 0.001) b.cartYaw = (Math.atan2(mz, mx) * 180) / Math.PI
    // OldMinecartBehavior checks a box expanded by 0.2 horizontally.
    // Each cart can call push on its neighbor in the same game tick.
    for (const other of this.movingCarts) {
      if (
        other === b ||
        other.state === 'outside' ||
        y >= other.pos[1] + other.height ||
        y + b.height <= other.pos[1]
      )
        continue
      const dx = other.pos[0] - x,
        dz = other.pos[2] - z,
        reach = b.radius + other.radius + 0.2
      if (Math.abs(dx) >= reach || Math.abs(dz) >= reach) continue
      const distance = Math.hypot(dx, dz)
      if (distance * distance < Math.fround(0.0001)) continue
      const yaw = ((other.cartYaw ?? 0) * Math.PI) / 180
      if (Math.abs(dx * Math.cos(yaw) + dz * Math.sin(yaw)) < Math.fround(0.8) * distance) continue
      const impulse = (Math.fround(0.1) * 0.5 * Math.min(1, 1 / distance)) / distance
      const furnace = b.id === 'furnace_minecart',
        adjacent = other.id === 'furnace_minecart'
      for (const k of [0, 2]) {
        const a = b.velocity[k],
          c = other.velocity[k],
          separation = (k === 0 ? dx : dz) * impulse
        if (furnace !== adjacent) {
          b.velocity[k] = momentum(furnace ? a * 0.95 : a * 0.2 + c - separation)
          other.velocity[k] = momentum(adjacent ? c * 0.95 : c * 0.2 + a + separation)
        } else {
          const mean = (a + c) * 0.5
          b.velocity[k] = momentum(a * 0.2 + mean - separation)
          other.velocity[k] = momentum(c * 0.2 + mean + separation)
        }
      }
      this.micro?.entity(b, '矿车间推挤 · #' + other.index, other.pos)
      this.dirty.add(other.index)
    }
  }
  // ArmorStand.pushEntities calls back into nearby rideable minecarts.
  // The cart receives the full impulse, the stand one quarter of it.
  private pushStand(b: Body) {
    for (const cart of this.movingCarts) {
      if (cart.id !== 'minecart' || cart.state === 'outside') continue
      const dx = b.pos[0] - cart.pos[0],
        dy = b.pos[1] - cart.pos[1],
        dz = b.pos[2] - cart.pos[2]
      const d2 = dx * dx + dz * dz
      if (d2 + dy * dy > 0.2 || d2 < Math.fround(0.0001) || dy >= cart.height || dy <= -b.height)
        continue
      const impulse = (Math.fround(0.1) * 0.5) / Math.sqrt(d2)
      for (const k of [0, 2]) {
        const change = impulse * (k === 0 ? dx : dz)
        cart.velocity[k] -= change
        b.velocity[k] += change / 4
      }
      this.dirty.add(cart.index)
      this.micro?.entity(b, '盔甲架与矿车推挤 · #' + cart.index, cart.pos)
    }
  }
  step(
    onDetector?: (i: number, signal: number) => void,
    onCart?: (cart: Cart) => void,
    onPlate?: (i: number) => void,
    onBoundary?: (kind: 'outside' | 'portal', body: Body) => void,
  ) {
    this.pistonDeltas.clear()
    const contacts = new Map<number, number>()
    this.detected.clear()
    for (const b of this.bodies.values()) {
      b.ticked = this.chunks.entities(b.pos)
      if (b.ticked && b.cart && b.state !== 'outside') this.movingCarts.push(b)
    }
    for (const b of this.bodies.values()) {
      // Test at the start of movement. Crossing the boundary does not undo
      // this tick, but the next tick uses the new chunk.
      if (!b.ticked) {
        this.collectContacts(b, contacts, true)
        continue
      }
      if (b.fuse !== undefined) {
        if (--b.fuse === 0) {
          this.replace(b.index)
          continue
        }
        this.dirty.add(b.index)
      }
      if (b.state === 'hit' || b.state === 'outside' || b.state === 'portal') continue
      const pos: Vec = [...b.pos],
        velocity: Vec = [...b.velocity],
        state = b.state
      this.advance(b)
      if (b.boat && this.touchesPortal(b)) {
        b.state = 'portal'
        b.velocity = [0, 0, 0]
      }
      if ((b.state as BodyState) === 'outside') onBoundary?.('outside', b)
      else if (b.state === 'portal') onBoundary?.('portal', b)
      if (this.micro && (this.micro.deep || b.state !== state))
        this.micro.entity(b, '实体运动 · ' + motionNames[b.state], pos)
      if (b.cart) this.pushCarts(b, pos)
      this.collectContacts(b, contacts, true, onDetector, onPlate)
      if (b.id === 'armor_stand') this.pushStand(b)
      // MinecartHopper sucks during its own entity tick. Later item entities
      // have not moved yet, and a second cart cannot take the same stack.
      if (b.cart && b.cargo && (b.state as BodyState) !== 'outside') onCart?.(b as Cart)
      if (b.item && b.age) {
        const crossed = pos.some((v, k) => Math.floor(v) !== Math.floor(b.pos[k]))
        b.mergeDue = b.age % (crossed ? 2 : 40) === 0
      }
      if (!xy(pos, b.pos) || !xy(velocity, b.velocity) || state !== b.state) this.dirty.add(b.index)
    }
    this.movingCarts.length = 0
    return contacts
  }
  detectorSignals() {
    const signals = new Map<number, number>()
    for (const [i, b] of this.detected) signals.set(i, cargoSignal(b))
    return signals
  }
  contacts(fromMovement = false) {
    this.detected.clear()
    const contacts = new Map<number, number>()
    for (const b of this.bodies.values()) this.collectContacts(b, contacts, fromMovement)
    return contacts
  }
  plateCount(i: number) {
    const {
      id,
      pos: [x, y, z],
    } = this.cells[i]
    let n = 0
    const living = id === 'stone_pressure_plate' || id === 'polished_blackstone_pressure_plate'
    for (const b of this.bodies.values()) {
      if (
        b.state === 'hit' ||
        b.state === 'outside' ||
        b.state === 'portal' ||
        (living && b.id !== 'armor_stand')
      )
        continue
      const [a, h, c] = b.pos
      if (
        a + b.radius > x + 0.0625 &&
        a - b.radius < x + 0.9375 &&
        h + b.height > y &&
        h < y + 0.25 &&
        c + b.radius > z + 0.0625 &&
        c - b.radius < z + 0.9375
      )
        n++
    }
    return n
  }
  private collectContacts(
    b: Body,
    contacts: Map<number, number>,
    fromMovement: boolean,
    onDetector?: (i: number, signal: number) => void,
    onPlate?: (i: number) => void,
    platesOnly = false,
  ) {
    if (b.state === 'hit' || b.state === 'outside' || b.state === 'portal') return
    const [x, y, z] = b.pos,
      r = b.radius
    for (let a = Math.floor(x - r); a <= Math.floor(x + r); a++)
      for (let c = Math.floor(z - r); c <= Math.floor(z + r); c++) {
        const i = this.at([a, Math.floor(y + epsilon), c])
        if (i < 0) continue
        const id = this.cells[i].id,
          detector = id === 'detector_rail'
        if (detector ? !b.cart || platesOnly : !id.endsWith('_pressure_plate')) continue
        if (
          (id === 'stone_pressure_plate' || id === 'polished_blackstone_pressure_plate') &&
          b.id !== 'armor_stand'
        )
          continue
        const inset = detector ? 0.2 : 0.0625
        if (
          y - this.cells[i].pos[1] >= (detector ? 0.8 : 0.25) ||
          x + r <= a + inset ||
          x - r >= a + 1 - inset ||
          z + r <= c + inset ||
          z - r >= c + 1 - inset
        )
          continue
        if (detector && b.cargo && !this.detected.has(i)) this.detected.set(i, b)
        if (fromMovement && !b.ticked) continue
        if (this.micro?.deep) this.micro.block(i, 'entity', '接触 ' + b.id + ' #' + b.index, b.pos)
        if (detector && !contacts.has(i)) onDetector?.(i, cargoSignal(this.detected.get(i) ?? b))
        if (!detector && !contacts.has(i)) onPlate?.(i)
        contacts.set(i, (contacts.get(i) ?? 0) + 1)
      }
  }
  changes() {
    const updates: BodyUpdate[] = []
    for (const i of this.dirty) {
      const b = this.bodies.get(i)
      if (!b) updates.push(this.removed.get(i)!)
      else
        updates.push({
          index: i,
          pos: [...b.pos],
          velocity: [...b.velocity],
          state: b.state,
          ...(i < 0 && (b.cart || b.boat) ? { vehicle: b.id, yaw: b.yaw } : {}),
          ...(b.cargo ? { cargo: b.cargo.slice() } : {}),
          ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
          ...(b.railAngles ? { railAngles: b.railAngles } : {}),
          ...(b.item ? { item: b.item } : {}),
          ...(b.fuse !== undefined ? { fuse: b.fuse } : {}),
        })
    }
    this.dirty.clear()
    this.removed.clear()
    return updates
  }
}
