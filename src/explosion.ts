import data from './blast-data.json' with { type: 'json' }
import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { BlastRandom } from './random.ts'

const modern = new Map<string, number>()
for (const { value, ids } of data.groups) for (const id of ids) modern.set(id, value)
const legacy = new Map([...modern, ...Object.entries(data.legacy.overrides)])
const f = Math.fround,
  step = f(0.3),
  decay = f(0.22500001)
const rays: number[] = []
// ServerExplosion samples the surface of a 16^3 cube in X,Y,Z order.
for (let i = 0; i < 4096; i++) {
  const a = i >> 8,
    b = (i >> 4) & 15,
    c = i & 15
  if ([a, b, c].every((v) => v > 0 && v < 15)) continue
  const [x, y, z] = [a, b, c].map((v) => f(f(v / 15) * 2 - 1)),
    length = Math.sqrt(x * x + y * y + z * z)
  rays.push((x / length) * step, (y / length) * step, (z / length) * step)
}

export class Explosion {
  random: BlastRandom
  private table: Map<string, number>
  // Strength 4 can travel at most 23 steps from the center. Cache only
  // this detonation, including air. Later TNT must see the changed world.
  private ids = new Int32Array(4096)
  private loss = new Float32Array(4096)
  private marked = new Uint8Array(4096)
  private hashes = new Int32Array(4096)
  constructor(seed: number, version = 0) {
    this.random = new BlastRandom(seed)
    this.table = version > 0 && version <= data.legacy.version ? legacy : modern
  }
  targets(
    center: Vec,
    origin: Vec,
    cells: Cell[],
    at: (p: Vec) => number,
    unknown: (i: number) => void,
  ) {
    const { random, ids, loss, marked, hashes } = this
    const [ox, oy, oz] = center.map((v) => Math.floor(v) - 8)
    ids.fill(-2)
    marked.fill(0)
    const affected: number[] = []
    for (let q = 0; q < rays.length; q += 3) {
      let [x, y, z] = center
      for (let e = 4 * f(f(0.7) + f(random.float() * f(0.6))); e > 0; e = f(e - decay)) {
        const a = Math.floor(x),
          b = Math.floor(y),
          c = Math.floor(z)
        const k = (a - ox) * 256 + (b - oy) * 16 + c - oz
        if (ids[k] === -2) {
          const i = (ids[k] = at([a, b, c]))
          if (i >= 0) {
            const cell = cells[i]
            const r = cell.state.waterlogged === 'true' ? 100 : this.table.get(cell.id)
            if (r === undefined) unknown(i)
            loss[k] = f(f(r ?? Infinity) + step) * step
          }
        }
        if (ids[k] >= 0) e = f(e - loss[k])
        if (e > 0 && !marked[k]) {
          marked[k] = 1
          const hash =
            (Math.imul(Math.imul(c + origin[2], 31) + b + origin[1], 31) + a + origin[0]) | 0
          hashes[k] = hash ^ (hash >>> 16)
          affected.push(k)
        }
        x += rays[q]
        y += rays[q + 1]
        z += rays[q + 2]
      }
    }
    // Match normal Java HashSet bucket order before the vanilla shuffle.
    // Air must participate or the next chain fuse gets a different draw.
    let capacity = 16
    while (affected.length > capacity * 0.75) capacity *= 2
    const mask = capacity - 1
    affected.sort((a, b) => (hashes[a] & mask) - (hashes[b] & mask))
    for (let n = affected.length; n > 1; n--) {
      const j = random.int(n),
        v = affected[n - 1]
      affected[n - 1] = affected[j]
      affected[j] = v
    }
    const result: number[] = []
    for (const k of affected) if (ids[k] >= 0) result.push(ids[k])
    return result
  }
}
