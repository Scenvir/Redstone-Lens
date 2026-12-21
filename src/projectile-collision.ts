import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'

export type Box = [number, number, number, number, number, number]
const epsilon = 1e-7

// All twelve mounts measured on 1.21.4 and 26.4 are rotations of one
// wheel, two bearings and two legs. Work in sixteenths until the last step.
const ceiling: Box[] = [
  [4, 0, 2, 12, 12, 14],
  [2, 3, 5, 4, 9, 11],
  [12, 3, 5, 14, 9, 11],
  [2, 9, 6, 4, 16, 10],
  [12, 9, 6, 14, 16, 10],
]
const mounts = new Map<string, Box[]>()
export function grindstone({ state }: Cell, axis?: number) {
  const { face = 'wall', facing = 'north' } = state
  const key = face + '/' + facing + (axis ?? '')
  const saved = mounts.get(key)
  if (saved) return saved
  const boxes = ceiling.map(([x, y, z, X, Y, Z]) => {
    if (face === 'floor') [y, Y] = [16 - Y, 16 - y]
    if (face === 'wall') {
      ;[y, z, Y, Z] = [z, y, Z, Y]
      if (facing === 'south' || facing === 'east') [z, Z] = [16 - Z, 16 - z]
    }
    if (facing === 'east' || facing === 'west') [x, z, X, Z] = [z, x, Z, X]
    return [x, y, z, X, Y, Z].map((n) => n / 16) as Box
  })
  if (axis !== undefined) {
    // A pearl may already overlap the wheel when pushed. VoxelShape.collide
    // stops it at the next occupied grid plane, even inside a merged AABB.
    const planes = new Set([0.25, 0.5, 0.75, ...boxes.flatMap((b) => [b[axis], b[axis + 3]])])
    for (const plane of planes) {
      for (const b of boxes) {
        if (b[axis] >= plane || b[axis + 3] <= plane) continue
        const next: Box = [...b]
        b[axis + 3] = next[axis] = plane
        boxes.push(next)
      }
    }
  }
  mounts.set(key, boxes)
  return boxes
}

const top: Box[] = [[0, 14 / 16, 0, 1, 1, 1]]
const bottom: Box[] = [[0, 0, 0, 1, 2 / 16, 1]]
for (const x of [0, 14 / 16])
  for (const z of [0, 14 / 16]) top.push([x, 0, z, x + 2 / 16, 14 / 16, z + 2 / 16])

// ScaffoldingBlock chooses the collider using the entity's starting Y.
// The lower platform only exists on unsupported bottom scaffolding.
export function scaffoldRay(c: Cell, y: number): Box[] {
  if (y > c.pos[1] + 1 - 1e-5) return top
  if (c.state.bottom === 'true' && c.state.distance !== '0' && y > c.pos[1] - 1e-5) return bottom
  return []
}

// VoxelShape.clip first tests the interior just past the start. Otherwise
// AABB.clip only accepts incoming faces strictly between the two endpoints.
function clip(boxes: Box[], base: Vec, offset: Vec | undefined, pos: Vec, v: Vec) {
  let nearest = Infinity
  for (const box of boxes) {
    let inside = true
    for (let k = 0; k < 3; k++) {
      const probe = pos[k] + v[k] * 0.001 - base[k] - (offset?.[k] ?? 0)
      if (probe < box[k] || probe >= box[k + 3]) {
        inside = false
        break
      }
    }
    if (inside) return 0.001
    for (let k = 0; k < 3; k++) {
      if (Math.abs(v[k]) <= epsilon) continue
      const edge = base[k] + (offset?.[k] ?? 0) + box[v[k] > 0 ? k : k + 3]
      const t = (edge - pos[k]) / v[k]
      if (t <= 0 || t >= 1 || t >= nearest) continue
      let valid = true
      for (let j = 0; j < 3; j++) {
        if (j === k) continue
        const p = pos[j] + t * v[j] - base[j] - (offset?.[j] ?? 0)
        if (p <= box[j] - epsilon || p >= box[j + 3] + epsilon) {
          valid = false
          break
        }
      }
      if (valid) nearest = t
    }
  }
  return nearest
}

// Test the leading faces of a 0.25-wide throwable at grid crossings.
// This detects snow grazed by the hitbox even when the centre ray misses.
// Keep the search bounded on long TNT shots.
export function sweepsSnow(pos: Vec, v: Vec, snow: (p: Vec) => boolean) {
  const inset = Math.fround(1e-5)
  const low = [-0.125 + inset, inset, -0.125 + inset]
  const high = [0.125 - inset, 0.25 - inset, 0.125 - inset]
  const lo = pos.map((p, i) => Math.floor(p + low[i]))
  const hi = pos.map((p, i) => Math.floor(p + high[i]))
  for (let x = lo[0]; x <= hi[0]; x++)
    for (let y = lo[1]; y <= hi[1]; y++)
      for (let z = lo[2]; z <= hi[2]; z++) if (snow([x, y, z])) return true
  const edge = v.map((n, i) => (n > 0 ? hi[i] + 1 : lo[i]))
  const next = v.map((n, i) => (n ? (edge[i] - pos[i] - (n > 0 ? high[i] : low[i])) / n : Infinity))
  for (let count = 1; count < 16; count++) {
    const k = next.indexOf(Math.min(...next))
    const t = next[k]
    if (t > 1) break
    const a = (k + 1) % 3,
      b = (k + 2) % 3
    const p: Vec = [0, 0, 0]
    p[k] = v[k] > 0 ? edge[k] : edge[k] - 1
    const x = pos[a] + v[a] * t,
      y = pos[b] + v[b] * t
    for (p[a] = Math.floor(x + low[a]); p[a] <= x + high[a]; p[a]++)
      for (p[b] = Math.floor(y + low[b]); p[b] <= y + high[b]; p[b]++) if (snow(p)) return true
    edge[k] += Math.sign(v[k])
    next[k] += 1 / Math.abs(v[k])
  }
  return false
}

// BlockGetter.traverseBlocks visits the cells of the point ray. Adjacent
// moving heads can push a body without being targets of the ray itself.
export function traceBlocks(
  pos: Vec,
  v: Vec,
  at: (p: Vec) => number,
  offsets: Map<number, Vec>,
  boxes: (i: number) => Box[],
) {
  if (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < epsilon) return
  const start = pos.map((p, k) => p - v[k] * epsilon)
  const cell = start.map(Math.floor) as Vec
  const step = v.map(Math.sign)
  const interval = v.map((n) => (n ? 1 / Math.abs(n) : Infinity))
  const next = v.map((n, k) => (n ? (cell[k] + (n > 0 ? 1 : 0) - start[k]) / n : Infinity))
  for (;;) {
    const index = at(cell)
    if (index >= 0) {
      const t = clip(boxes(index), cell, offsets.get(index), pos, v)
      if (t !== Infinity) return { t, cell }
    }
    const axis = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2
    if (next[axis] > 1 + 2 * epsilon) return
    cell[axis] += step[axis]
    next[axis] += interval[axis]
  }
}
