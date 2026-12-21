import {
  grindstone,
  scaffoldRay,
  sweepsSnow,
  traceBlocks,
  type Box,
} from './projectile-collision.ts'
import { exposure } from './impact.ts'
import { containsWater, crossedSource, powder } from './gravity.ts'
import { BlastRandom, defaultSeed } from './random.ts'
import type { MicroLog } from './micro.ts'
import { conducts, type Cell } from './circuit.ts'
import { ChunkSchedule } from './placement.ts'
import { simple, type Part, type Vec, type Item } from './litematic.ts'
import { validItem } from './transport.ts'
import { collision, pistonHead } from './collision-shapes.ts'
import { delta, directions, shift } from './pistons.ts'
import { elevation, rise, track, railAngles } from './rails.ts'
import { capacity } from './inspection.ts'
import { BodyCandidates, MovingShapes, nearSweep } from './movement-index.ts'
import { applyCurrent, bubbleContact, intersectsWater, waterHeight } from './entity-water.ts'
import { burned, lavaDepth, touchesLava } from './item-lava.ts'
import { mechanics, type Mechanics } from './vanilla.ts'

// Multiple cart unloaders can briefly scatter hundreds of separate stacks.
export const entityLimit = 1024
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
export const pearlTrailLimit = 128
export type PearlFlight = {
  trail?: Vec[]
  origin: Vec
  boosts: number
  lastBoost?: number
  beforeBoost?: Vec
  afterBoost?: Vec
  hitTick?: number
  incoming?: Vec
  exitVelocity?: Vec
  hitBlock?: Vec
  hitEntity?: number
}
export type BodyUpdate = {
  pearl?: PearlFlight
  block?: string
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
  health?: number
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
  enteringPortal?: boolean
  touchedLava?: boolean
  fireTicks?: number
  snowPending?: boolean
  pearl?: PearlFlight
  wetThrow?: boolean
  falling?: number
  boat?: boolean
  yaw?: number
  damage?: number
  travelY?: number
  cartGrounded?: boolean
  web?: boolean
  carrier?: Item
  ticked?: boolean
  age?: number
  escapeRandom?: number | BlastRandom
  railAngles?: [number, number]
  state: BodyState
  radius: number
  height: number
  projectile: boolean
  cart: boolean
  fuse?: number
}
export type Cart = Body & { cargo: Item[] }
type VehicleTarget = {
  id: string
  pos: Vec
  boat: boolean
  yaw: number
  size: number
}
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
// Entity.move drops a tiny residual after clipping a larger request.
// Free motion of the same magnitude is still real movement.
const discardMove = (requestedSq: number, actualSq: number) =>
  actualSq <= epsilon && requestedSq - actualSq >= epsilon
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
      ...(vehicle.test(id) && Number.isFinite(n.Rotation?.[0])
        ? { cartYaw: n.Rotation[0] }
        : {}),
      ...(cargo ? { cargo } : {}),
      ...(id === 'hopper_minecart' ? { enabled: Boolean(n.Enabled ?? n.enabled ?? true) } : {}),
      ...(item && validItem(item) ? { item } : {}),
      ...(item && Number.isFinite(n.Health) ? { health: Number(n.Health) } : {}),
      ...(item &&
      (n.Owner ||
        n.Thrower ||
        n.owner ||
        n.thrower ||
        n.PickupDelay === 32767 ||
        n.Age === -32768)
        ? { noMerge: true }
        : {}),
    })
  }
  return bodies
}

export class MotionWorld {
  micro?: MicroLog
  private bodies = new Map<number, Body>()
  private pushCandidates?: BodyCandidates<Body>
  private movingShapes?: MovingShapes
  private projectileTargets = new Set<Body>()
  private nextGenerated = -1
  // Keep just the carts taking part in this tick. Their positions change
  // as each vehicle takes its turn, in insertion order.
  private movingCarts: Body[] = []
  private cartCandidates?: BodyCandidates<Body>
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
  private readonly scalePistonPush: boolean
  private hasSnow = false
  private hasPortal = false
  private hasTallShapes = false
  private hasLava = false
  private hasWater = false
  private hasBubbles = false
  private readonly table: Mechanics
  private blockAt = (p: Vec) => this.cells[this.at(p)]
  private tick = 0
  gravity?: {
    drag: number
    land: (source: number, pos: Vec, wet: boolean) => void
    moving: (index: number) => boolean
  }
  tnt?: { random: BlastRandom; drag: number; explode?: (center: Vec) => void }
  merge?: (index: number, pos: Vec, stack: Item) => void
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
    projectileVersion = 0,
    dataVersion = 0,
    itemSeed = defaultSeed,
  ) {
    this.escapeSeed = itemSeed
    this.table = mechanics(dataVersion)
    this.scalePistonPush = projectileVersion > 0 && projectileVersion < 4671
    this.itemVerticalDrag = itemVerticalDrag
    this.legacyThrow = legacyThrow
    this.fixedHitMargin = fixedHitMargin
    this.chunks = chunks
    this.cells = cells
    this.offsets = offsets
    this.at = at
    let min = Infinity
    for (const c of cells) {
      min = Math.min(min, c.pos[1])
      if (c.id === 'powder_snow') this.hasSnow = true
      if (c.id === 'nether_portal') this.hasPortal = true
      if (c.id.endsWith('_wall') || c.id.endsWith('_fence') || c.id.endsWith('_fence_gate'))
        this.hasTallShapes = true
      if (c.id === 'lava' || c.id === 'dispenser') this.hasLava = true
      if (containsWater(c) || c.id === 'dispenser') this.hasWater = true
      if (c.id === 'bubble_column') this.hasBubbles = true
    }
    for (const s of specs.slice(0, entityLimit)) {
      if (s.pos.some((v) => !Number.isFinite(v) || Math.abs(v) > 30000000)) continue
      const cart = vehicle.test(s.id),
        stand = s.id === 'armor_stand',
        scale = s.small ? 0.5 : 1
      min = Math.min(min, s.pos[1])
      this.register({
        ...s,
        ...(s.id === 'ender_pearl' ? { pearl: { origin: [...s.pos] as Vec, boosts: 0 } } : {}),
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
    this.floor = Number.isFinite(min) ? min - 4 : -4
  }
  private register(b: Body) {
    // ItemEntity keeps its own random sequence. Allocate an RNG only if
    // this particular item actually needs to escape a solid shape.
    if (b.item) b.escapeRandom = this.escapeSeed = (this.escapeSeed + 0x9e3779b9) >>> 0
    this.bodies.set(b.index, b)
    if (b.cart || b.boat || b.id === 'armor_stand') this.projectileTargets.add(b)
    this.pushCandidates?.add(b)
  }
  private nextSlot() {
    let index = this.nextGenerated
    while (this.bodies.has(index)) index--
    this.nextGenerated = index - 1
    this.removed.delete(index)
    this.dirty.add(index)
    return index
  }
  throwPearl({ pos, velocity, seed }: { pos: Vec; velocity: Vec; seed: number }) {
    if (this.freeSlots() <= 0) throw RangeError('实体容量不足，无法投珠')
    const index = this.nextSlot()
    const b: Body = {
      id: 'ender_pearl',
      index,
      pos,
      velocity,
      gravity: true,
      small: false,
      cart: false,
      projectile: true,
      state: 'air',
      radius: 0.125,
      height: 0.25,
      pearl: { origin: [...pos], boosts: 0 },
    }
    this.register(b)
    this.micro?.entity(b, '玩家投掷末影珍珠 · 种子 ' + seed)
    return index
  }
  launch(index: number, v: Vec) {
    const b = this.bodies.get(index)
    if (!b || b.state === 'portal') return
    b.velocity = speed(v)
    if (b.state === 'hit' || b.state === 'outside') b.snowPending = false
    if (b.pearl) b.pearl = { origin: [...b.pos], boosts: 0 }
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
      else if (!front && track(below))
        pos[1] += d !== 5 && rise(below) !== undefined ? -0.4 : -0.9
      else return
    }
    return { id, pos, boat, yaw, size }
  }
  get active() {
    return this.bodies.size > 0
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
      ...(b.pearl ? { pearl: structuredClone(b.pearl) } : {}),
      ...(b.item ? { item: stack(b.item) } : {}),
      ...(b.cargo ? { cargo: b.cargo.map(stack) } : {}),
      ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
      ...(b.falling !== undefined ? { block: this.cells[b.falling].id } : {}),
      ...(b.fuse !== undefined ? { fuse: b.fuse } : {}),
    }))
  }
  deploy({ id, pos, boat, yaw, size }: VehicleTarget, cargo: Item[], carrier: Item) {
    if (this.freeSlots() <= 0) return false
    const index = this.nextSlot()
    this.register({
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
    return true
  }
  prime([x, y, z]: Vec, chain = false) {
    if (this.primed >= primedLimit) return false
    const rng = this.tnt?.random
    const angle = rng
      ? rng.double() * Math.fround(Math.PI * 2)
      : (x * 31 + y * 17 + z) * 2.39996
    return this.create(
      [x + 0.5, y, z + 0.5],
      [-0.02 * Math.sin(angle), rng ? Math.fround(0.2) : 0.2, -0.02 * Math.cos(angle)],
      undefined,
      chain && rng ? 10 + rng.int(20) : 80,
    )
  }
  fall(source: number) {
    const [x, y, z] = this.cells[source].pos
    return this.create([x + 0.5, y, z + 0.5], [0, 0, 0], undefined, 0, source)
  }
  private create(pos: Vec, velocity: Vec, item?: Item, fuse = 80, falling?: number) {
    const primed = !item && falling === undefined
    if (primed ? this.primed >= primedLimit : this.freeSlots() <= 0) return false
    if (primed) this.primed++
    const index = this.nextSlot()
    this.register({
      index,
      id: item ? 'item' : primed ? 'tnt' : 'falling_block',
      ...(item ? { item } : primed ? { fuse } : { falling }),
      pos,
      velocity,
      gravity: true,
      small: false,
      cart: false,
      projectile: false,
      state: 'air',
      radius: item ? 0.125 : this.tnt || !primed ? Math.fround(0.49) : 0.49,
      height: item ? 0.25 : this.tnt || !primed ? Math.fround(0.98) : 0.98,
    })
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
      this.projectileTargets.delete(b)
      this.pushCandidates = undefined
      // Keep the same slot choices on replay, including out-of-order removals.
      if (index < 0) this.nextGenerated = Math.max(this.nextGenerated, index)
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
    const parts = pistonHead({
      ...h,
      state: { ...h.state, short: String(progress >= 0.5) },
    })
    for (const box of parts) {
      box[axis] += sign * (1 - progress)
      box[axis + 3] += sign * (1 - progress)
    }
    this.retracting.set(base, [foot, ...parts])
  }
  private nearMoving(first: number[], last: number[]) {
    const n = this.offsets.size + this.retracting.size
    if (!n) return false
    if (this.movingShapes) return this.movingShapes.overlaps(first, last)
    // Geometry can change between individual piston pushes. Only reuse the
    // spatial index in the entity phase and keep half-steps conservative.
    if (n > 24) return true
    for (const i of this.offsets.keys())
      if (nearSweep(this.cells[i].pos, first, last)) return true
    for (const i of this.retracting.keys())
      if (nearSweep(this.cells[i].pos, first, last)) return true
    return false
  }
  private cartsNear(pos: Vec, step = 0) {
    if (!this.cartCandidates || Math.abs(step) > 0.5) return this.movingCarts
    return this.cartCandidates.near(pos) ?? []
  }
  private clip(b: Body, axis: number, amount: number, ignore?: Set<number>, base?: number) {
    if (!amount) return ''
    const [x, y, z] = b.pos,
      r = b.radius
    const lo = [x - r, y, z - r],
      hi = [x + r, y + b.height, z + r]
    const first = [0, 0, 0],
      last = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      first[k] = Math.floor(lo[k] + (k === axis && amount < 0 ? amount : 0) + epsilon)
      last[k] = Math.floor(hi[k] + (k === axis && amount > 0 ? amount : 0) - epsilon)
    }
    let distance = amount,
      hit = ''
    if (b.cart)
      for (const other of this.cartsNear(b.pos, amount)) {
        if (other === b || other.state === 'outside') continue
        const reach = r + other.radius
        if (
          (axis !== 0 && Math.abs(other.pos[0] - x) >= reach - epsilon) ||
          (axis !== 2 && Math.abs(other.pos[2] - z) >= reach - epsilon) ||
          (axis !== 1 &&
            (y + b.height <= other.pos[1] + epsilon ||
              y >= other.pos[1] + other.height - epsilon))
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
    const margin = this.nearMoving(first, last) ? 1 : 0
    const bottom = first[1] - (this.hasTallShapes || margin ? 1 : 0) - margin
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3
    for (let a = first[0] - margin; a <= last[0] + margin; a++)
      for (let h = bottom; h <= last[1] + margin; h++)
        for (let c = first[2] - margin; c <= last[2] + margin; c++) {
          const cell: Vec = [a, h, c],
            i = this.at(cell)
          if (i < 0 || ignore?.has(i)) continue
          const offset = margin ? this.offsets.get(i) : undefined
          const retreat = margin ? this.retracting.get(i) : undefined
          if (
            !offset &&
            !retreat &&
            (a < first[0] || a > last[0] || c < first[2] || c > last[2] || h > last[1])
          )
            continue
          const block = this.cells[i]
          if (block.id === 'powder_snow' && throwable.test(b.id)) continue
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
          const boxes = retreat
            ? i === base
              ? [retreat[0]]
              : retreat
            : block.id === 'grindstone'
              ? grindstone(block, axis)
              : collision(block)
          for (const box of boxes) {
            if (
              hi[u] <= cell[u] + box[u] + epsilon ||
              lo[u] >= cell[u] + box[u + 3] - epsilon ||
              hi[v] <= cell[v] + box[v] + epsilon ||
              lo[v] >= cell[v] + box[v + 3] - epsilon
            )
              continue
            const gap =
              amount > 0
                ? cell[axis] + box[axis] - hi[axis]
                : cell[axis] + box[axis + 3] - lo[axis]
            if (
              amount > 0 ? gap >= -epsilon && gap < distance : gap <= epsilon && gap > distance
            ) {
              distance = gap
              hit = block.id
            }
          }
        }
    b.pos[axis] += distance
    // Horizontal contact uses Mth.equal, while vertical contact compares
    // the exact distances. The position gets clipped in either case.
    if (hit && axis !== 1 && !b.projectile && Math.abs(amount - distance) < Math.fround(1e-5))
      return ''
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
    if (this.bodies.size >= 8) this.pushCandidates ??= new BodyCandidates(this.bodies.values())
    const candidates = this.pushCandidates ? this.pushCandidates.near(p) : this.bodies.values()
    if (!candidates) return
    const boxes = retreat ? retreat.slice(1) : collision(c)
    if (!boxes.length) return
    for (const b of candidates) {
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
        let distance = used[axis] - prior
        if (Math.abs(distance) <= 1e-5) return ''
        // Entity.move consumes the multiplier after the piston displacement
        // limit. Old cores also scale this push. Both clear all velocity.
        if (b.snowPending) {
          b.snowPending = false
          if (this.scalePistonPush) distance *= axis === 1 ? 1.5 : Math.fround(0.9)
          b.velocity.fill(0)
          this.micro?.entity(b, '细雪 · 活塞推移清除速度', c.pos)
        }
        const start = b.pos[axis]
        const stop = this.clip(b, axis, distance, ignore, retreat ? index : undefined)
        if (discardMove(distance * distance, (b.pos[axis] - start) ** 2)) b.pos[axis] = start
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
      if (this.pushCandidates && !this.pushCandidates.coversMove(b, moved))
        this.pushCandidates = undefined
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
  private intersectsWater(b: Body) {
    return this.hasWater && intersectsWater(b, this.blockAt)
  }
  private bubbleContact(b: Body) {
    if (this.hasBubbles) bubbleContact(b, this.blockAt)
  }
  // Default (non-experimental) minecart physics projects onto the chord
  // joining the two exits before movement. A curve changes heading on exit.
  private ride(b: Body, c: Cell) {
    const wet = this.intersectsWater(b)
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
    const travel = (axis: number) =>
      Math.max(-limit, Math.min(limit, (sign * axis * speed) / len))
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
  private current(b: Body) {
    if (!this.hasWater) return 0
    const depth = applyCurrent(b, this.blockAt, this.table.version)
    if (depth && b.item) {
      b.velocity[0] = clamp(b.velocity[0])
      b.velocity[2] = clamp(b.velocity[2])
    }
    return depth
  }
  // A drop may begin inside a collision shape (e.g. a cart broken under
  // a waterlogged chest). Java pushes it towards a nearby open face and
  // ignores clipping for this move only. Use a reproducible random impulse.
  private escapeSeed: number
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
                (base, k) =>
                  hi[k] > base + box[k] + epsilon && lo[k] < base + box[k + 3] - epsilon,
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
    // Entity.moveTowardsClosestSpace breaks ties north, south, west, east, up.
    for (const d of [3, 2, 1, 0, 4]) {
      const axis = d < 2 ? 0 : d < 4 ? 2 : 1
      const distance = delta[d][axis] < 0 ? center[axis] - p[axis] : 1 - center[axis] + p[axis]
      if (distance >= best) continue
      const other = this.cells[this.at(shift(p, d))]
      if (other && collision(other).some((box) => box.every((v, k) => v === (k < 3 ? 0 : 1))))
        continue
      dir = d
      best = distance
    }
    if (typeof b.escapeRandom !== 'object')
      b.escapeRandom = new BlastRandom(b.escapeRandom ?? defaultSeed)
    const f = Math.fround
    const impulse = f(f(0.1) + f(f(0.2) * b.escapeRandom.float()))
    for (let a = 0; a < 3; a++) {
      b.velocity[a] = delta[dir][a] ? impulse * delta[dir][a] : b.velocity[a] * 0.75
      b.pos[a] += b.velocity[a]
    }
    return true
  }
  private rayShape(i: number, y: number, cache?: Map<number, Box[]>) {
    const c = this.cells[i]
    // ClipContext uses the target's feet, even for a sample ray starting
    // higher up its body. Only cache shapes independent of that context.
    if (c.id === 'scaffolding') return scaffoldRay(c, y)
    const saved = cache?.get(i)
    if (saved) return saved
    const boxes = this.retracting.get(i) ?? collision(c, true)
    cache?.set(i, boxes)
    return boxes
  }
  // Trace the thrown item's position along the whole segment. Expanding the
  // block by the body's radius makes glancing impacts happen a tick early.
  private throwSegment(body: Body) {
    const { pos, velocity: v } = body
    const block = traceBlocks(pos, v, this.at, this.offsets, (i) => this.rayShape(i, pos[1]))
    let nearest = block?.t ?? Infinity
    const hitBlock = block?.cell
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
    for (const target of this.projectileTargets) {
      if (target.state === 'outside' || target.state === 'portal') continue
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
    // Projectile flight uses setPos. The multiplier persists after leaving
    // snow until a move (e.g. a piston push) consumes it.
    if (this.hasSnow && !this.legacyThrow && nearest === Infinity && !body.snowPending)
      body.snowPending = sweepsSnow(pos, v, (p) => this.cells[this.at(p)]?.id === 'powder_snow')
    for (let i = 0; i < 3; i++) pos[i] += v[i] * Math.min(1, nearest)
    const trail = body.pearl?.trail
    if (trail) {
      if (trail.length >= pearlTrailLimit) trail.shift()
      trail.push([...pos])
    }
    if (body.pearl && nearest !== Infinity) {
      body.pearl.hitTick = this.tick
      if (hitBody) body.pearl.hitEntity = hitBody.index
      else body.pearl.hitBlock = hitBlock
    }
    if (hitBody)
      this.micro?.entity(body, '命中 ' + hitBody.id + ' #' + hitBody.index, hitBody.pos)
    return nearest !== Infinity
  }
  // Compute all exposure against the pre-blast terrain. The source has
  // already been removed. Chain charges and fresh drops do not exist yet.
  impact(center: Vec) {
    let pushed = 0,
      lost = 0
    const shapes = new Map<number, Box[]>()
    // A cannon often stacks many charges at exactly the same point. Share
    // their exposure only during this explosion, before terrain changes.
    let last: Body | undefined
    let visible = 0
    for (const b of this.bodies.values()) {
      // A projectile retained at its contact point is only a viewer marker.
      if (b.state === 'hit' && b.projectile) continue
      if (b.state === 'outside' || b.state === 'portal' || !this.chunks.entities(b.pos))
        continue
      const dx = b.pos[0] - center[0],
        dy = b.pos[1] - center[1],
        dz = b.pos[2] - center[2]
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (distance > 8) continue
      if (
        !last ||
        last.height !== b.height ||
        last.radius !== b.radius ||
        last.pos[0] !== b.pos[0] ||
        last.pos[1] !== b.pos[1] ||
        last.pos[2] !== b.pos[2]
      ) {
        visible = exposure(center, b.pos, b.radius, b.height, this.at, this.offsets, (i) =>
          this.rayShape(i, b.pos[1], shapes),
        )
        last = b
      }
      const amount = (1 - distance / 8) * visible
      if (b.item && b.item.id !== 'minecraft:nether_star') {
        const damage = Math.fround((amount * amount + amount) * 28 + 1)
        b.health = Math.trunc((b.health ?? 5) - damage)
        if (b.health <= 0) {
          this.micro?.entity(b, '爆炸摧毁掉落物', center)
          this.replace(b.index)
          lost++
          continue
        }
      }
      const y =
        dy + (b.fuse !== undefined ? 0 : Math.fround(Math.fround(0.85) * Math.fround(b.height)))
      const norm = Math.sqrt(dx * dx + y * y + dz * dz)
      if (norm < 1e-4 || !amount) continue
      // Keep the velocity on both sides of the latest tick's impulses.
      // The previous tick's final reading predates this tick's drag and gravity.
      if (b.pearl && b.pearl.lastBoost !== this.tick) b.pearl.beforeBoost = [...b.velocity]
      b.velocity[0] += (dx / norm) * amount
      b.velocity[1] += (y / norm) * amount
      b.velocity[2] += (dz / norm) * amount
      if (b.pearl) {
        if (!b.pearl.boosts) {
          b.pearl.origin = [...b.pos]
          b.pearl.trail = [b.pearl.origin]
        }
        b.pearl.boosts++
        b.pearl.lastBoost = this.tick
        b.pearl.afterBoost = [...b.velocity]
      }
      this.micro?.entity(b, '爆炸冲击', center)
      this.dirty.add(b.index)
      pushed++
    }
    return { pushed, lost }
  }
  // TNT resolves the vertical sweep first and the longer horizontal axis
  // next. A tiny clipped displacement keeps decaying without moving the box.
  private advanceHeavy(b: Body, drag: number) {
    const v = b.velocity,
      before: Vec = [...b.pos]
    v[1] -= 0.04
    const requested = v[0] ** 2 + v[1] ** 2 + v[2] ** 2
    const falling = v[1] < 0
    const floor = this.clip(b, 1, v[1])
    if (floor) v[1] = floor === 'slime_block' && falling ? -v[1] * 0.8 : 0
    const first = Math.abs(v[0]) < Math.abs(v[2]) ? 2 : 0
    for (const axis of [first, first ^ 2]) if (this.clip(b, axis, v[axis])) v[axis] = 0
    const actual =
      (b.pos[0] - before[0]) ** 2 + (b.pos[1] - before[1]) ** 2 + (b.pos[2] - before[2]) ** 2
    if (discardMove(requested, actual)) b.pos = before
    for (let i = 0; i < 3; i++) v[i] *= drag
    if (floor && falling && b.falling === undefined) {
      v[0] *= 0.7
      v[1] *= -0.5
      v[2] *= 0.7
    }
    const id = this.cells[this.at(b.pos.map(Math.floor) as Vec)]?.id
    b.state =
      id === 'water' || id === 'bubble_column' ? 'water' : floor && falling ? 'ground' : 'air'
    return !!floor && falling
  }
  private advanceFalling(b: Body, before: Vec) {
    const source = b.falling!,
      gravity = this.gravity!
    const landed = this.advanceHeavy(b, gravity.drag)
    let pos = b.pos.map(Math.floor) as Vec
    let wet = false
    if (powder(this.cells[source].id)) {
      const [x, y, z] = b.velocity
      // Java checks speed > 1 before drag. advanceHeavy already applied it.
      if (x * x + y * y + z * z > gravity.drag * gravity.drag)
        pos =
          crossedSource(before, b.pos, this.cells, this.at, this.offsets, (i) =>
            this.rayShape(i, before[1]),
          ) ?? pos
      wet = containsWater(this.cells[this.at(pos)])
    }
    if ((landed || wet) && !gravity.moving(this.at(pos))) {
      this.micro?.entity(b, '下落方块着地', before)
      this.replace(b.index)
      gravity.land(source, pos, wet)
      return true
    }
    b.age = (b.age ?? 0) + 1
    if (b.pos[1] < this.floor || b.age > 600) b.state = 'outside'
    return false
  }
  private advance(b: Body, onPlate?: (i: number) => void) {
    if (this.tnt && b.fuse !== undefined) {
      this.advanceHeavy(b, this.tnt.drag)
      if (b.fuse > 1 && this.current(b)) b.state = 'water'
      return
    }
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
    const lava = item && this.hasLava ? lavaDepth(b.pos, this.blockAt) : 0
    const water = item
      ? depth > 0
      : b.cart
        ? this.intersectsWater(b)
        : c?.id === 'water' || c?.id === 'bubble_column'
    const thrown = b.projectile && throwable.test(b.id)
    const modernThrow = thrown && !this.legacyThrow
    // Java samples water after the sweep for the following tick. A newly
    // created pearl already in water still starts with air drag.
    const throwDrag = Math.fround((modernThrow ? b.wetThrow : water) ? 0.8 : 0.99)
    if (b.boat && waterHeight(c)) {
      // Unoccupied hulls float near the local surface. No passenger input.
      const surface = Math.floor(y + 0.001) + waterHeight(c)
      v[1] = Math.min(0.2, (surface - 0.1 - y) * 0.25 + v[1] * 0.5)
    } else if (modernThrow) {
      if (b.wetThrow === undefined) this.bubbleContact(b)
    } else if (!item && !b.cart && c?.id === 'bubble_column') {
      v[1] = c.state.drag === 'true' ? Math.max(-0.3, v[1] - 0.03) : Math.min(0.7, v[1] + 0.06)
    } else if (item && Math.max(depth, lava) > Math.fround(0.1)) {
      const drag = Math.fround(depth > Math.fround(0.1) ? 0.99 : 0.95)
      v[0] *= drag
      v[2] *= drag
      if (v[1] < Math.fround(0.06)) v[1] += Math.fround(0.0005)
    } else if (!b.projectile && !stand && b.gravity)
      v[1] = Math.max(-4, v[1] - (b.cart && water ? 0.005 : 0.04))
    // Thrown items apply gravity and drag before their sweep in Java 26.4.
    // Arrows and tridents update their velocity after moving.
    if (modernThrow) {
      if (b.gravity) v[1] -= 0.03
      for (let i = 0; i < 3; i++) v[i] *= throwDrag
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
      // Modern ThrowableProjectile applies block effects at the clipped
      // endpoint before onHit removes it. The retained marker has no weight.
      if (modernThrow) this.bubbleContact(b)
      if (b.pearl) b.pearl.incoming = [...v]
      if (modernThrow && onPlate)
        this.collectContacts(b, new Map(), true, undefined, onPlate, true)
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
      if (b.pearl) b.pearl.exitVelocity = [...v]
      b.velocity = [0, 0, 0]
      return
    }
    if (thrown && this.legacyThrow) {
      for (let i = 0; i < 3; i++) v[i] *= throwDrag
      if (b.gravity) v[1] -= this.legacyThrow === '1.20.1' ? Math.fround(0.03) : 0.03
    } else if (!thrown) {
      let drag =
        water && !item
          ? b.projectile
            ? 0.6
            : 0.8
          : b.projectile
            ? 0.99
            : grounded
              ? 0.588
              : 0.98
      if (b.cart) {
        b.cartGrounded = grounded
        drag = grounded ? 1 : Math.fround(0.95)
        this.bubbleContact(b)
        const [a, h, c] = b.pos
        const floor =
          this.cells[this.at([Math.floor(a), Math.floor(h - 0.500001), Math.floor(c)])]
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
        drag = grounded
          ? Math.fround(Math.fround(friction) * Math.fround(0.98))
          : Math.fround(0.98)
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
        this.cells[this.at([Math.floor(a), Math.floor(h + 0.249), Math.floor(c)])]?.id ===
          'cobweb'
    }
    if (modernThrow) {
      this.bubbleContact(b)
      b.wetThrow = this.intersectsWater(b)
      const at = this.cells[this.at(b.pos.map(Math.floor) as Vec)]
      b.state = at?.id === 'bubble_column' ? 'bubble' : b.wetThrow ? 'water' : 'air'
      return
    }
    // Java samples water at the start of an item tick and again after drag.
    const immersed = item ? this.current(b) > 0 : water
    b.state =
      c?.id === 'bubble_column' ? 'bubble' : immersed ? 'water' : grounded ? 'ground' : 'air'
    // Manual launch inputs are bounded separately. Do not truncate the
    // velocity accumulated by multiple explosions or round away slow drift.
    if (!thrown)
      for (let i = 0; i < 3; i++)
        v[i] = Math.abs(v[i]) < (item ? 1e-10 : 0.0001) ? 0 : clamp(v[i])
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
    for (const other of this.cartsNear(b.pos)) {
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
      if (Math.abs(dx * Math.cos(yaw) + dz * Math.sin(yaw)) < Math.fround(0.8) * distance)
        continue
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
    for (const cart of this.cartsNear(b.pos)) {
      if (cart.id !== 'minecart' || cart.state === 'outside') continue
      const dx = b.pos[0] - cart.pos[0],
        dy = b.pos[1] - cart.pos[1],
        dz = b.pos[2] - cart.pos[2]
      const d2 = dx * dx + dz * dz
      if (
        d2 + dy * dy > 0.2 ||
        d2 < Math.fround(0.0001) ||
        dy >= cart.height ||
        dy <= -b.height
      )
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
    onBoundary?: (kind: 'outside' | 'portal' | 'itemPortal', body: Body) => void,
    tick = this.tick + 1,
  ) {
    this.tick = tick
    this.pistonDeltas.clear()
    this.pushCandidates = undefined
    if (this.bodies.size >= 8 && this.offsets.size + this.retracting.size > 0) {
      this.movingShapes = new MovingShapes()
      for (const i of this.offsets.keys()) this.movingShapes.add(this.cells[i].pos)
      for (const i of this.retracting.keys()) this.movingShapes.add(this.cells[i].pos)
    }
    const contacts = new Map<number, number>()
    this.detected.clear()
    for (const b of this.bodies.values()) {
      b.ticked = this.chunks.entities(b.pos)
      if (b.ticked && b.cart && b.state !== 'outside') this.movingCarts.push(b)
    }
    if (this.movingCarts.length >= 32)
      this.cartCandidates = new BodyCandidates(this.movingCarts)
    for (const b of this.bodies.values()) {
      // Test at the start of movement. Crossing the boundary does not undo
      // this tick, but the next tick uses the new chunk.
      if (!b.ticked) {
        this.collectContacts(b, contacts, true)
        continue
      }
      // Block contact is recorded after movement. Java processes an item's
      // portal at its next base tick, before it moves or can merge again.
      if (b.enteringPortal) {
        this.micro?.entity(b, '掉落物离开当前维度', b.pos)
        onBoundary?.('itemPortal', b)
        this.replace(b.index)
        continue
      }
      if (b.fuse !== undefined && !this.tnt) {
        if (--b.fuse === 0) {
          this.micro?.entity(b, 'TNT 引信到期 · 移除实体')
          this.replace(b.index)
          continue
        }
        this.dirty.add(b.index)
      }
      if (b.state === 'hit' || b.state === 'outside' || b.state === 'portal') continue
      const pos: Vec = [...b.pos],
        velocity: Vec = [...b.velocity],
        state = b.state
      if (b.falling !== undefined) {
        if (this.advanceFalling(b, pos)) continue
      } else this.advance(b, onPlate)
      if (
        b.item &&
        this.hasLava &&
        burned(
          b,
          touchesLava(pos, b.pos, this.blockAt, this.table),
          b.state === 'water' || b.state === 'bubble',
          this.table,
        )
      ) {
        this.micro?.entity(b, '熔岩烧毁掉落物', b.pos)
        this.replace(b.index)
        continue
      }
      if (b.fuse !== undefined && this.tnt) {
        this.dirty.add(b.index)
        if (--b.fuse === 0) {
          const center: Vec = [b.pos[0], b.pos[1] + b.height * 0.0625, b.pos[2]]
          this.micro?.entity(b, this.tnt.explode ? 'TNT 爆炸' : 'TNT 引信到期 · 移除实体')
          this.replace(b.index)
          this.tnt.explode?.(center)
          continue
        }
      }
      if (this.hasPortal && (b.boat || b.item) && this.touchesPortal(b)) {
        if (b.item) b.enteringPortal = true
        else {
          b.state = 'portal'
          b.velocity = [0, 0, 0]
        }
      }
      if ((b.state as BodyState) === 'outside') onBoundary?.('outside', b)
      else if (b.state === 'portal') onBoundary?.('portal', b)
      if (this.micro && (this.micro.deep || b.state !== state))
        this.micro.entity(b, '实体运动 · ' + motionNames[b.state], pos)
      if (b.cart) {
        // A falling cart or a snap onto a different rail can exceed the
        // index padding. Use the full ordered list for the rest of the tick.
        if (this.cartCandidates && pos.some((p, k) => Math.abs(p - b.pos[k]) >= 1))
          this.cartCandidates = undefined
        this.pushCarts(b, pos)
      }
      this.collectContacts(b, contacts, true, onDetector, onPlate)
      if (b.id === 'armor_stand') this.pushStand(b)
      // MinecartHopper sucks during its own entity tick. Later item entities
      // have not moved yet, and a second cart cannot take the same stack.
      if (b.cart && b.cargo && (b.state as BodyState) !== 'outside') onCart?.(b as Cart)
      if (this.merge && b.item && !b.noMerge && b.age) {
        const crossed = pos.some((v, k) => Math.floor(v) !== Math.floor(b.pos[k]))
        if (b.age % (crossed ? 2 : 40) === 0) this.merge(b.index, b.pos, b.item)
      }
      if (!xy(pos, b.pos) || !xy(velocity, b.velocity) || state !== b.state)
        this.dirty.add(b.index)
    }
    this.movingCarts.length = 0
    this.cartCandidates = undefined
    this.movingShapes = undefined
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
    // A descending pearl can straddle the bottom of a plate's cell.
    const bottom = Math.floor(y + epsilon)
    const top =
      b.projectile && throwable.test(b.id) ? Math.floor(y + b.height - epsilon) : bottom
    for (let h = bottom; h <= top; h++)
      for (let a = Math.floor(x - r); a <= Math.floor(x + r); a++)
        for (let c = Math.floor(z - r); c <= Math.floor(z + r); c++) {
          const i = this.at([a, h, c])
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
          if (this.micro?.deep)
            this.micro.block(i, 'entity', '接触 ' + b.id + ' #' + b.index, b.pos)
          if (detector && !contacts.has(i))
            onDetector?.(i, cargoSignal(this.detected.get(i) ?? b))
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
          ...(b.pearl ? { pearl: structuredClone(b.pearl) } : {}),
          ...(b.item ? { item: b.item } : {}),
          ...(b.falling !== undefined ? { block: this.cells[b.falling].id } : {}),
          ...(b.fuse !== undefined ? { fuse: b.fuse } : {}),
        })
    }
    this.dirty.clear()
    this.removed.clear()
    return updates
  }
}
