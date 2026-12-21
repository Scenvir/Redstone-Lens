import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { delta } from './pistons.ts'

// At noon a clear column has skylight 15 all the way down. Under cover,
// every step away from such a column costs one. Search backwards from each
// detector, so cost does not depend on the volume of empty space above it.
export class NoonLight {
  private columns = new Map<string, number>()
  private blocked = new Set<string>()
  private cache = new Map<number, number>()
  constructor(cells: Cell[], conductors: Uint8Array, moving: ReadonlySet<number>) {
    for (const [i, c] of cells.entries()) {
      if (c.hidden || moving.has(i)) continue
      // Full opaque cubes only. Conductivity and light blocking differ.
      if (
        !conductors[i] &&
        !/^(?:observer|.*_concrete_powder|bedrock|tnt|soul_soil|mud_bricks|snow_block|packed_ice|blue_ice)$/.test(
          c.id,
        )
      )
        continue
      const [x, y, z] = c.pos,
        key = x + ',' + z
      this.columns.set(key, Math.max(y, this.columns.get(key) ?? -Infinity))
      this.blocked.add(c.pos.join())
    }
  }
  shade(index: number, pos: Vec) {
    const saved = this.cache.get(index)
    if (saved !== undefined) return saved
    const shade = this.search(pos)
    this.cache.set(index, shade)
    return shade
  }
  private search(pos: Vec) {
    const seen = new Set([pos.join()])
    const queue = [pos]
    let head = 0
    for (let distance = 0; distance < 15; distance++) {
      const end = queue.length
      while (head < end) {
        const [x, y, z] = queue[head++]
        if ((this.columns.get(x + ',' + z) ?? -Infinity) < y) return distance
        if (distance === 14) continue
        for (const [dx, dy, dz] of delta) {
          const next: Vec = [x + dx, y + dy, z + dz],
            key = next.join()
          if (seen.has(key) || this.blocked.has(key)) continue
          seen.add(key)
          queue.push(next)
        }
      }
    }
    return 15
  }
}
