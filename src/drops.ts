import { dropRules } from './drop-rules.ts'
import type { Cell, ReviewKind } from './circuit.ts'
import type { Item, Vec } from './litematic.ts'
import type { MotionWorld } from './motion.ts'
import { BlastRandom } from './random.ts'
import { packedBox, scatterInventory, withCount } from './transport.ts'
import { capacity } from './inspection.ts'

type Stack = { item: Item; pos: Vec; index: number }
export class BlockDrops {
  private random: BlastRandom
  private table: Map<string, string>
  private world: MotionWorld
  private warn: (kind: ReviewKind, index: number) => void
  private stacks?: Stack[]
  private partial = new Map<string, Stack>()
  constructor(
    world: MotionWorld,
    seed: number,
    version: number,
    warn: (kind: ReviewKind, index: number) => void,
  ) {
    this.world = world
    this.random = new BlastRandom(seed)
    this.table = dropRules(version)
    this.warn = warn
  }
  beginBlast() {
    this.stacks = []
  }
  finishBlast() {
    for (const stack of this.stacks!) this.spawn(stack)
    this.stacks = undefined
    this.partial.clear()
  }
  private spawn({ item, pos, index }: Stack) {
    const x = () => this.random.double() - 0.5
    const point = pos.map((n, d) => n + (d === 1 ? 0.375 : 0.5) + x() * 0.5) as Vec
    if (!this.world.spawn(point, [x() * 0.2, 0.2, x() * 0.2], item)) this.warn('dropLimit', index)
  }
  break(c: Cell, index: number, blast = false) {
    const { id, pos, stock } = c
    if (c.storage && !stock) this.warn('blastInventory', index)
    if (id.endsWith('shulker_box')) {
      if (stock && c.deployed) this.spawn({ item: packedBox(c.deployed, stock.items), pos, index })
      else if (stock) this.warn('blastInventory', index)
      return
    }
    if (stock && !scatterInventory(this.world, pos, stock.items, () => this.random.double()))
      this.warn('dropLimit', index)
    const rule = this.table.get(id)
    if (rule === undefined) {
      this.warn('dropUnknown', index)
      return
    }
    if (!rule) return
    const [name, min, max] = rule.split(':')
    const flint = min === 'flint'
    let count = flint
      ? 1
      : min === 'slab'
        ? c.state.type === 'double'
          ? 2
          : 1
        : min
          ? Number(min)
          : 1
    if (max && !flint) count += this.random.int(Number(max) - count + 1)
    const key =
      'minecraft:' + (flint && this.random.float() < Math.fround(Number(max)) ? 'flint' : name)
    const item: Item = { id: key, count, slot: 0, data: { id: key, count, Slot: 0 } }
    if (!blast || !this.stacks) return this.spawn({ item, pos, index })
    // ServerExplosion merges ordinary drops before spawning them. Each
    // pile stays at the first contributing block. Inventory scatter is separate.
    const limit = Math.min(16, capacity(item))
    const prev = this.partial.get(key)
    if (prev) {
      const n = Math.min(limit - prev.item.count, count)
      prev.item = withCount(prev.item, prev.item.count + n)
      count -= n
      if (prev.item.count === limit) this.partial.delete(key)
    }
    while (count > 0) {
      const n = Math.min(limit, count)
      const stack = { item: withCount(item, n), pos, index }
      this.stacks.push(stack)
      if (n < limit) this.partial.set(key, stack)
      count -= n
    }
  }
}
