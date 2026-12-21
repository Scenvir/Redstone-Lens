// Java tick priorities, ordered from EXTREMELY_HIGH to EXTREMELY_LOW.
// Same-priority entries keep their global insertion order, independent of position.
export type Priority = -3 | -2 | -1 | 0 | 1 | 2 | 3
export type Action =
  | 'rise'
  | 'fall'
  | 'sample'
  | 'release'
  | 'wake'
  | 'dispense'
  | 'craft'
  | 'compost'
  | 'sensor'
  | 'refill'
  | 'flow'
  | 'gravity'
  | 'scaffold'
  | 'leaves'
export type Scheduled = {
  i: number
  action: Action
  priority: Priority
  order: number
  due: number
}
export class TickQueue {
  private buckets = new Map<number, Scheduled[]>()
  private pending = new Map<number, Scheduled>()
  private executing = new Set<number>()
  private held: Scheduled[] = []
  willTick(i: number) {
    return this.executing.has(i)
  }
  has(i: number) {
    return this.pending.has(i)
  }
  private sequence = 0
  get size() {
    return this.pending.size
  }
  runnable(through: number, eligible: (i: number) => boolean) {
    for (const e of this.pending.values()) if (e.due <= through && eligible(e.i)) return true
    return false
  }
  entries() {
    return Array.from(this.pending.values(), (e) => ({ ...e })).sort(
      (a, b) => a.due - b.due || a.priority - b.priority || a.order - b.order,
    )
  }
  add(when: number, i: number, action: Action, priority: Priority = 0) {
    if (this.pending.has(i)) return
    const entry = { i, action, priority, order: this.sequence++, due: when }
    const bucket = this.buckets.get(when) ?? []
    bucket.push(entry)
    this.buckets.set(when, bucket)
    this.pending.set(i, entry)
    return entry
  }
  cancel(i: number) {
    const e = this.pending.get(i)
    this.pending.delete(i)
    return e
  }
  // A piston can replace one observer with another before a scheduled
  // tick fires. Keep the tick at that position, including its original
  // place in the queue. Detach the whole line before assigning new owners.
  relocate(ids: number[], replacement: (i: number) => number, onCancel?: (e: Scheduled) => void) {
    const saved: Scheduled[] = []
    for (const i of ids) {
      const entry = this.pending.get(i)
      if (!entry) continue
      this.pending.delete(i)
      const next = replacement(i)
      if (next < 0) {
        onCancel?.(entry)
        continue
      }
      entry.i = next
      saved.push(entry)
    }
    for (const entry of saved) this.pending.set(entry.i, entry)
  }
  *take(tick: number, eligible?: (i: number) => boolean) {
    const all = this.buckets.get(tick)
    if (!all && !this.held.length) return
    this.buckets.delete(tick)
    // Collect the entire due set first, so an earlier callback can schedule
    // the next tick for another block already in this tick's execution list.
    // A loaded, non-ticking chunk keeps its overdue ticks. Keep their original
    // ordering and identity for cancellation, without replaying missed cycles.
    const due = this.held
    this.held = []
    for (const e of all ?? []) due.push(e)
    const active = due.filter((e) => {
      if (this.pending.get(e.i) !== e) return false
      if (!eligible || eligible(e.i)) return true
      this.held.push(e)
      return false
    })
    for (const e of active) {
      this.pending.delete(e.i)
      this.executing.add(e.i)
    }
    for (const e of active.sort(
      (a, b) => a.due - b.due || a.priority - b.priority || a.order - b.order,
    )) {
      this.executing.delete(e.i)
      yield e
    }
  }
}

// Directions are indices into the paired-axis table in pistons.ts.
export const neighborOrder = [1, 0, 5, 4, 3, 2] as const
// BlockBehaviour.UPDATE_SHAPE_ORDER, Java 1.21.4 and 26.4. Observers
// watching the same change receive horizontal faces before vertical ones.
export const shapeOrder = [1, 0, 3, 2, 5, 4] as const
// RedstoneTorchBlock.onPlace visits the six centers in Direction.values()
// order before the normal neighbors of the changed block (6).
export const torchCenters = [5, 4, 3, 2, 1, 0, 6] as const

// Default Java dust updates a set of seven centers. Iteration visits the
// buckets of a 16-entry HashSet, retaining insertion order within a bucket.
// The full world coordinate matters, including the upper bits at large offsets.
export function dustCenters([x, y, z]: number[], [ox, oy, oz]: number[] = [0, 0, 0]) {
  const hash = (Math.imul(Math.imul(z + oz, 31) + y + oy, 31) + x + ox) | 0
  const bucket = (offset: number) => {
    const n = (hash + offset) | 0
    return (n ^ (n >>> 16)) & 15
  }
  const keys = [1, -1, 961, -961, 31, -31, 0].map(bucket)
  // 6 denotes the dust itself, followed by the six enum directions.
  return [6, 5, 4, 3, 2, 1, 0].sort((a, b) => keys[a] - keys[b])
}

// Process a notification's children before its remaining siblings. The two
// flat buffers avoid recursion and preserve independent visits to one block.
export class NeighborUpdates<T = number> {
  private children: T[] = []
  private stack: T[] = []
  add(i: T) {
    this.children.push(i)
  }
  next() {
    for (let k = this.children.length - 1; k >= 0; k--) this.stack.push(this.children[k])
    this.children.length = 0
    return this.stack.pop()
  }
}
