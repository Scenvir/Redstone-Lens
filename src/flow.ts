import type { Cell, SimulationOptions } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { washed } from './fragile.ts'
import registry from './piston-data.json' with { type: 'json' }
import { shift, wetPayload } from './pistons.ts'
import { positionKey } from './spatial.ts'
import { BlastRandom } from './random.ts'

type Bounds = NonNullable<SimulationOptions['waterFlow']>
const solid = new Set(registry.solid)
const sides = [3, 2, 1, 0] // Direction enum order when committing an EnumMap
const contacts = [4, 3, 2, 1, 0] // LiquidBlock checks up, north, south, west, east
export type Fluid = 'water' | 'lava'
export type Product = 'stone' | 'cobblestone' | 'obsidian' | 'basalt' | 'brittle_ice'
export const waterLimit = 8192

// -1 denotes a dry cell. Falling water has a full fluid amount, but is not a source.
export function waterLevel(c?: Cell) {
  if (!c || c.hidden) return -1
  if (c.id === 'water') return Math.min(8, Number(c.state.level ?? 0))
  return c.id === 'bubble_column' || c.state.waterlogged === 'true' ? 0 : -1
}

export function fluidDelay(c: Cell) {
  return c.hidden ? 0 : c.id === 'lava' ? 30 : waterLevel(c) >= 0 ? 5 : 0
}

// Assign stable indices lazily by coordinate. No dense allocation across the
// empty space between distant regions, and no changes to existing probe IDs.
export function waterLayout(cells: Cell[], bounds?: Bounds): Cell[] {
  if (
    !bounds ||
    cells.some((c) => c.waterSlot) ||
    !cells.some((c) => fluidDelay(c) || c.id === 'dispenser')
  )
    return cells
  const volume = bounds.max.reduce((n, x, d) => n * (x - bounds.min[d] + 1), 1)
  const out = cells.slice()
  for (let k = 0; k < Math.min(waterLimit, volume); k++)
    out.push({ id: 'water', pos: bounds.min, hidden: true, waterSlot: true, state: { level: '0' } })
  return out
}

type Port = {
  cells: Cell[]
  at: (pos: Vec) => number
  moving: Set<number>
  closed: (index: number, face: number) => boolean
  change: (i: number, pos: Vec, level: number, fluid: Fluid, slow?: boolean) => void
  form: (i: number, product: Product, target: number) => void
  wash: (index: number, fluid: Fluid) => void
  overflow: (from: number, pos: Vec, fluid: Fluid) => void
}

export class WaterFlow {
  private slots = new Map<number | string, number>()
  private free: number[] = []
  private next: number
  private port: Port
  private bounds: Bounds
  private freeze: boolean
  private random: BlastRandom
  constructor(port: Port, bounds: Bounds, seed: number, version: number) {
    this.port = port
    this.bounds = bounds
    this.random = new BlastRandom(seed)
    this.freeze = version >= 5136 && port.cells.some((c) => c.id === 'blue_ice')
    this.next = port.cells.findIndex((c) => c.waterSlot)
    port.cells.forEach((c, i) => {
      if ((c.id === 'water' || c.id === 'lava') && !c.hidden)
        this.slots.set(positionKey(...c.pos), i)
    })
  }
  private inside(pos: Vec) {
    return pos.every((x, d) => x >= this.bounds.min[d] && x <= this.bounds.max[d])
  }
  private level(i: number, fluid: Fluid) {
    if (i < 0 || this.port.moving.has(i)) return -1
    const cell = this.port.cells[i]
    if (fluid === 'water') return waterLevel(cell)
    return cell.id === 'lava' && !cell.hidden ? Math.min(8, Number(cell.state.level ?? 0)) : -1
  }
  // A product can be pushed out of the generator. Leave its original
  // coordinate free for another fluid without moving a live block twice.
  private form(i: number, product: Product) {
    const cell = this.port.cells[i]
    const key = positionKey(...cell.pos)
    // A dispenser owns a fixed slot for placing buckets and boxes. Its
    // stone must move independently, leaving that slot available to refill.
    const target = cell.fixed ? this.allocate(key) : i
    if (target < 0) {
      this.port.overflow(i, cell.pos, cell.id === 'lava' ? 'lava' : 'water')
      return
    }
    if (this.slots.get(key) === target) this.slots.delete(key)
    this.port.form(i, product, target)
  }
  recycle(i: number) {
    this.free.push(i)
  }
  initialize() {
    // All six links and the event queues must exist before a placement
    // reaction can emit shape updates.
    for (const i of this.slots.values()) this.react(i)
  }
  // Immediate neighbor reactions. Water *under* lava is handled separately
  // by the scheduled downward spread, producing stone in the water's place.
  react(i: number) {
    const { cells, at, moving } = this.port
    const c = cells[i]
    if (c.id === 'lava') {
      const below = at(shift(c.pos, 5))
      const soul = cells[below]?.id === 'soul_soil' && !moving.has(below)
      for (const d of contacts) {
        const j = at(shift(c.pos, d))
        if (j < 0 || moving.has(j)) continue
        if (waterLevel(cells[j]) >= 0) {
          this.form(i, Number(c.state.level) ? 'cobblestone' : 'obsidian')
          return true
        }
        if (soul && cells[j].id === 'blue_ice') {
          this.form(i, 'basalt')
          return true
        }
      }
    } else if (this.freeze && c.id === 'water') {
      for (const d of sides) {
        const j = at(shift(c.pos, d))
        if (cells[j]?.id === 'blue_ice' && !moving.has(j)) {
          this.form(i, 'brittle_ice')
          return true
        }
      }
    }
    return false
  }
  private open(i: number, d: number, j: number) {
    return !(i >= 0 && this.port.closed(i, d)) && !(j >= 0 && this.port.closed(j, d ^ 1))
  }
  private incoming(p: Vec, i: number, fluid: Fluid) {
    let sources = 0,
      best = 8
    for (const d of sides) {
      const j = this.port.at(shift(p, d)),
        level = this.level(j, fluid)
      if (level < 0 || !this.open(i, d, j)) continue
      if (!level) sources++
      best = Math.min(best, level === 8 ? 0 : level)
    }
    const below = this.port.at(shift(p, 5))
    if (
      fluid === 'water' &&
      sources >= 2 &&
      (p[1] === this.bounds.min[1] ||
        this.level(below, fluid) === 0 ||
        (below >= 0 && solid.has(this.port.cells[below].id)))
    )
      return 0
    const above = this.port.at(shift(p, 4))
    if (this.level(above, fluid) >= 0 && this.open(i, 4, above)) return 8
    const next = best + (fluid === 'lava' ? 2 : 1)
    return next >= 8 ? -1 : next
  }
  private replaceable(i: number) {
    return i < 0 || (!this.port.moving.has(i) && washed(this.port.cells[i].id))
  }
  private hole(p: Vec, i: number, fluid: Fluid) {
    if (p[1] <= this.bounds.min[1]) return false
    const j = this.port.at(shift(p, 5))
    const water = fluid === 'lava' && this.port.cells[j]?.id === 'water'
    return (water || this.replaceable(j) || this.level(j, fluid) >= 0) && this.open(i, 5, j)
  }
  // Search up to four more steps for water and two for Overworld lava.
  // Existing flows only change level during their own scheduled tick.
  private distance(p: Vec, i: number, from: Vec, fluid: Fluid) {
    if (p[1] === this.bounds.min[1]) return Infinity
    const queue: [Vec, number, number][] = [[p, i, 0]]
    const seen = new Set([positionKey(...from), positionKey(...p)])
    for (let n = 0; n < queue.length; n++) {
      const [q, k, steps] = queue[n]
      if (this.hole(q, k, fluid)) return steps
      if (steps === (fluid === 'lava' ? 2 : 4)) continue
      for (const d of sides) {
        const next = shift(q, d),
          key = positionKey(...next)
        if (!this.inside(next) || seen.has(key)) continue
        const j = this.port.at(next)
        if ((!this.replaceable(j) && this.level(j, fluid) <= 0) || !this.open(k, d, j)) continue
        seen.add(key)
        queue.push([next, j, steps + 1])
      }
    }
    return Infinity
  }
  private allocate(key: number | string) {
    return (
      this.slots.get(key) ??
      this.free.pop() ??
      (this.port.cells[this.next]?.waterSlot ? this.next++ : -1)
    )
  }
  private put(from: number, pos: Vec, level: number, fluid: Fluid) {
    const target = this.port.at(pos)
    let j = target
    if (this.replaceable(target)) {
      const key = positionKey(...pos)
      j = this.allocate(key)
      if (j < 0) {
        this.port.overflow(from, pos, fluid)
        return
      }
      this.slots.set(key, j)
    } else if (fluid !== 'water' || this.port.cells[j].state.waterlogged !== 'false') return
    if (target >= 0 && j !== target) this.port.wash(target, fluid)
    this.port.change(j, pos, level, fluid)
  }
  releaseSource(i: number) {
    const pos = this.port.cells[i].pos
    if (this.inside(pos) && this.port.at(pos) < 0) this.put(i, pos, 0, 'water')
  }
  tick(i: number) {
    const { cells, at, moving, change } = this.port
    const p = cells[i].pos
    const lava = cells[i].id === 'lava'
    const fluid = lava ? 'lava' : 'water'
    let level = this.level(i, fluid)
    if (level < 0 || !this.inside(p)) return
    if (level !== 0) {
      const next = this.incoming(p, i, fluid)
      if (level !== next) {
        const slow = lava && level < 8 && next > 0 && next < level && this.random.int(4) !== 0
        change(i, p, next, fluid, slow)
      }
      if (next < 0) return
      level = next
    }
    if (this.hole(p, i, fluid)) {
      const down = shift(p, 5)
      const j = at(down)
      if (this.replaceable(j) || (lava && cells[j].id === 'water')) {
        if (j >= 0 && cells[j].id === 'water') this.form(j, 'stone')
        else this.put(i, down, this.incoming(down, -1, fluid), fluid)
        if (sides.filter((d) => this.level(at(shift(p, d)), fluid) === 0).length < 3) return
      } else if (level !== 0) return
    }
    if (level !== 8 && level >= (lava ? 6 : 7)) return
    let best = Infinity
    const choices: [Vec, number][] = []
    for (const d of sides) {
      const q = shift(p, d)
      if (!this.inside(q)) continue
      const j = at(q)
      if (moving.has(j) || !this.open(i, d, j)) continue
      const wet = this.level(j, fluid)
      if (
        wet === 0 ||
        (!this.replaceable(j) &&
          wet < 0 &&
          !(!lava && cells[j].state.waterlogged === 'false' && wetPayload(cells[j].id)))
      )
        continue
      const next = this.incoming(q, j, fluid)
      if (next < 0 || (!this.replaceable(j) && wet < 0 && next !== 0)) continue
      const distance = this.distance(q, j, p, fluid)
      if (distance < best) choices.length = 0
      best = Math.min(best, distance)
      if (distance === best && wet < 0) choices.push([q, next])
    }
    for (const [q, next] of choices) this.put(i, q, next, fluid)
  }
}
