import type { Vec } from './litematic.ts'
import { traceBlocks, type Box } from './projectile-collision.ts'

// Match ServerExplosion.getSeenPercent, including the horizontal half-gap.
// A blast ray only queries the cells it traverses. A fence in the cell
// below can support a TNT entity without shielding the ray above it.
export function exposure(
  center: Vec,
  pos: Vec,
  radius: number,
  height: number,
  at: (p: Vec) => number,
  offsets: Map<number, Vec>,
  boxes: (i: number) => Box[],
) {
  const lo: Vec = [pos[0] - radius, pos[1], pos[2] - radius]
  const size: Vec = [radius * 2, height, radius * 2]
  const step = 1 / (4 * radius + 1),
    vertical = 1 / (2 * height + 1)
  const offset = (1 - Math.floor(1 / step) * step) / 2
  let clear = 0,
    total = 0
  for (let x = 0; x <= 1; x += step)
    for (let y = 0; y <= 1; y += vertical)
      for (let z = 0; z <= 1; z += step) {
        const from: Vec = [
          lo[0] + size[0] * x + offset,
          lo[1] + height * y,
          lo[2] + size[2] * z + offset,
        ]
        const v: Vec = [center[0] - from[0], center[1] - from[1], center[2] - from[2]]
        if (!traceBlocks(from, v, at, offsets, boxes)) clear++
        total++
      }
  return Math.fround(clear / total)
}
