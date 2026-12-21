import type { Cell } from './circuit.ts'
import { blocksCurrent } from './collision-shapes.ts'
import { containsWater } from './gravity.ts'
import type { Vec } from './litematic.ts'
import { connectionMask } from './panes.ts'
import { delta, shift } from './pistons.ts'

type Body = { pos: Vec; radius: number; height: number; velocity: Vec }
type Lookup = (p: Vec) => Cell | undefined

export function waterHeight(c?: Cell) {
  if (!c) return 0
  if (c.id !== 'water') return containsWater(c) ? 8 / 9 : 0
  const n = Number(c.state.level)
  return (n > 0 && n < 8 ? 8 - n : 8) / 9
}
export function intersectsWater(b: Body, at: Lookup) {
  const [x, y, z] = b.pos,
    r = b.radius - 0.001
  for (let a = Math.floor(x - r); a < x + r; a++)
    for (let h = Math.floor(y + 0.001); h < y + b.height - 0.001; h++)
      for (let c = Math.floor(z - r); c < z + r; c++) {
        const depth = waterHeight(at([a, h, c]))
        if (depth && h + depth > y + 0.001) return true
      }
  return false
}
export function bubbleContact(b: Body, at: Lookup) {
  const [x, y, z] = b.pos,
    r = b.radius - 0.001
  for (let a = Math.floor(x - r); a < x + r; a++)
    for (let h = Math.floor(y + 0.001); h < y + b.height - 0.001; h++)
      for (let c = Math.floor(z - r); c < z + r; c++) {
        const p: Vec = [a, h, c],
          cell = at(p)
        if (cell?.id !== 'bubble_column') continue
        const top = !at(shift(p, 4))
        b.velocity[1] =
          cell.state.drag === 'true'
            ? Math.max(top ? -0.9 : -0.3, b.velocity[1] - 0.03)
            : Math.min(top ? 1.8 : 0.7, b.velocity[1] + (top ? 0.1 : 0.06))
      }
}
function solidWaterFace(c: Cell | undefined, d: number, version: number) {
  return (
    c &&
    !containsWater(c) &&
    c.id !== 'ice' &&
    c.id !== 'frosted_ice' &&
    !!(connectionMask(c, version) & (32 << d))
  )
}
// FlowingFluid normalizes each cell's gradient before combining currents
// across the box. A waterfall against a wall also pushes entities down.
export function applyCurrent(b: Body, at: Lookup, version: number) {
  const [x, y, z] = b.pos
  const radius = b.radius - 0.001
  const bottom = version <= 4189 ? y + 0.001 : y
  let fx = 0,
    fy = 0,
    fz = 0,
    depth = 0
  for (let i = Math.floor(x - radius); i < x + radius; i++)
    for (let k = Math.floor(y + 0.001); k < y + b.height - 0.001; k++)
      for (let j = Math.floor(z - radius); j < z + radius; j++) {
        const pos: Vec = [i, k, j],
          c = at(pos)
        const h = waterHeight(c)
        if (!c || !h) continue
        // FlowingFluid.getHeight fills a cell up to a matching fluid above
        // (including waterlogged leaves). The flow gradient still uses
        // getOwnHeight. This lets items float over a bottom slab downstream.
        const surface = waterHeight(at([i, k + 1, j])) ? 1 : h
        if (k + surface <= y + 0.001) continue
        depth = Math.max(depth, k + surface - bottom)
        const falling = c.id === 'water' && Number(c.state.level) >= 8
        let vx = 0,
          down = false,
          vz = 0
        for (let d = 0; d < 4; d++) {
          const q = shift(pos, d),
            n = at(q)
          if (falling && !down)
            down = !!(
              solidWaterFace(n, d, version) || solidWaterFace(at(shift(q, 4)), d, version)
            )
          const other = waterHeight(n)
          let diff = 0
          if (other) diff = h - other
          else if (!n || !blocksCurrent(n)) {
            const lower = waterHeight(at(shift(q, 5)))
            if (lower) diff = h + 8 / 9 - lower
          }
          vx += delta[d][0] * diff
          vz += delta[d][2] * diff
        }
        const mag = Math.hypot(vx, vz)
        const scale = depth < 0.4 ? depth : 1
        if (mag < 1e-8) {
          if (down) fy -= scale
          continue
        }
        const weight = down ? scale / Math.sqrt(37) : scale
        fx += (weight * vx) / mag
        fz += (weight * vz) / mag
        if (down) fy -= weight * 6
      }
  const norm = Math.hypot(fx, fy, fz)
  if (norm > 1e-8) {
    b.velocity[0] += (0.014 * fx) / norm
    b.velocity[1] += (0.014 * fy) / norm
    b.velocity[2] += (0.014 * fz) / norm
  }
  return depth
}
