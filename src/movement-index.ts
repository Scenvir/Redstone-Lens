import type { Vec } from './litematic.ts'
import { positionKey } from './spatial.ts'

type Bounds = { pos: Vec; radius: number; height: number }

const bin = (x: number) => Math.floor(x / 8)

// Index possible query positions, so a piston or minecart reads just one
// list, already in entity creation order. The caller tests the exact boxes.
export class BodyCandidates<T extends Bounds> {
  private bins = new Map<string | number, T[]>()
  private travel = new Map<T, number>()

  constructor(bodies: Iterable<T>) {
    for (const b of bodies) this.add(b)
  }

  add(b: T) {
    const [x, y, z] = b.pos
    // Invert the coarse test in MotionWorld.push. The positive X/Z side
    // also covers a minecart's radius (0.49) plus one rail step (0.4).
    // Pad every side by one block for motion since this list was built.
    const r = b.radius
    const maxX = bin(x + r + 2),
      maxY = bin(y + b.height + 1.75),
      maxZ = bin(z + r + 2)
    for (let a = bin(x - r - 2.75); a <= maxX; a++)
      for (let h = bin(y - 3); h <= maxY; h++)
        for (let c = bin(z - r - 2.75); c <= maxZ; c++) {
          const key = positionKey(a, h, c)
          const list = this.bins.get(key)
          if (list) list.push(b)
          else this.bins.set(key, [b])
        }
  }

  near(p: Vec) {
    return this.bins.get(positionKey(bin(p[0]), bin(p[1]), bin(p[2])))
  }

  // The per-axis vanilla push limit is not a bound on distance travelled
  // when several pistons reverse direction or another block clips a push.
  coversMove(b: T, delta: number) {
    const total = (this.travel.get(b) ?? 0) + Math.abs(delta)
    this.travel.set(b, total)
    return total < 1
  }
}

// Offset shapes can project one block outside the cell they occupy.
// Tall shapes (walls and fences) can also project from the block below.
export function nearSweep(pos: Vec, first: number[], last: number[]) {
  return (
    pos[0] >= first[0] - 1 &&
    pos[0] <= last[0] + 1 &&
    pos[1] >= first[1] - 2 &&
    pos[1] <= last[1] + 1 &&
    pos[2] >= first[2] - 1 &&
    pos[2] <= last[2] + 1
  )
}

// During the entity phase piston geometry is stationary. Rebuild from the
// live maps each phase, leaving the changing piston half-steps uncached.
export class MovingShapes {
  private bins = new Map<string | number, Vec[]>()

  add(pos: Vec) {
    const key = positionKey(bin(pos[0]), bin(pos[1]), bin(pos[2]))
    const list = this.bins.get(key)
    if (list) list.push(pos)
    else this.bins.set(key, [pos])
  }

  overlaps(first: number[], last: number[]) {
    const maxX = bin(last[0] + 1),
      maxY = bin(last[1] + 1),
      maxZ = bin(last[2] + 1)
    for (let x = bin(first[0] - 1); x <= maxX; x++)
      for (let y = bin(first[1] - 2); y <= maxY; y++)
        for (let z = bin(first[2] - 1); z <= maxZ; z++) {
          const list = this.bins.get(positionKey(x, y, z))
          if (list) for (const pos of list) if (nearSweep(pos, first, last)) return true
        }
    return false
  }
}
