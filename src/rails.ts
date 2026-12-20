import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { directions, shift, delta } from './pistons.ts'
import { isRail } from './water.ts'

// Directions use the same east/west/south/north order as the circuit.
const ends: Record<string, [number, number]> = {
  east_west: [1, 0],
  north_south: [3, 2],
  south_east: [2, 0],
  // On a perpendicular velocity (turnout changed under a cart), exit order
  // breaks the exact zero dot-product tie. Keep the vanilla N/S end first.
  south_west: [2, 1],
  north_east: [3, 0],
  north_west: [3, 1],
  ascending_east: [1, 0],
  ascending_west: [0, 1],
  ascending_south: [3, 2],
  ascending_north: [2, 3],
}
export const track = (c?: Cell) =>
  c && isRail(c.id) && Object.hasOwn(ends, c.state.shape) ? ends[c.state.shape] : undefined
export const rise = (c: Cell) =>
  c.state.shape.startsWith('ascending_') ? track(c)?.[1] : undefined

export function railAngles(c: Cell): [number, number] | undefined {
  const pair = track(c)
  if (!pair) return
  const [from, to] = pair
  return [
    Math.atan2(delta[from][2] - delta[to][2], delta[to][0] - delta[from][0]),
    rise(c) === undefined ? 0 : Math.PI / 4,
  ]
}

type Lookup = (v: Vec) => Cell | undefined
// RailState looks at the adjacent column, starting at the expected exit height.
function neighbor(c: Cell, d: number, at: Lookup, exit = false) {
  const p = shift(c.pos, d)
  if (exit && rise(c) === d) p[1]++
  for (const q of [p, shift(p, 4), shift(p, 5)]) {
    const other = at(q)
    if (track(other)) return other
  }
}
function links(c: Cell, at: Lookup) {
  return track(c)!.filter((d) => track(neighbor(c, d, at, true))?.includes(d ^ 1))
}
function shapeFor(c: Cell, dirs: number[], powered: boolean, at: Lookup) {
  // With three choices the preferred corner is SE without power, NW with it.
  const ns = dirs.includes(3) && (powered || !dirs.includes(2)) ? 3 : dirs.includes(2) ? 2 : -1
  const ew = dirs.includes(1) && (powered || !dirs.includes(0)) ? 1 : dirs.includes(0) ? 0 : -1
  if (ns !== -1 && ew !== -1 && c.id === 'rail') return directions[ns] + '_' + directions[ew]
  if (ns === -1 && ew === -1) return c.state.shape
  for (const d of ew !== -1 ? [1, 0] : [2, 3]) {
    if (track(at(shift(shift(c.pos, d), 4)))) return 'ascending_' + directions[d]
  }
  return ew !== -1 ? 'east_west' : 'north_south'
}

// Re-evaluate a powered junction only on signal notifications. A newly placed
// rail also needs a direction when there are fewer than three neighbors.
export function switchRail(
  c: Cell,
  powered: boolean,
  at: Lookup,
  write: (cell: Cell, shape: string) => void,
  placed = false,
) {
  const nearby = [0, 1, 2, 3].map((d) => neighbor(c, d, at))
  if (!placed && nearby.filter(Boolean).length !== 3) return
  const available: number[] = []
  nearby.forEach((other, d) => {
    if (!other) return
    const existing = links(other, at)
    if (existing.includes(d ^ 1) || existing.length < 2) available.push(d)
  })
  const shape = shapeFor(c, available, powered, at)
  if (shape === c.state.shape && !placed) return
  write(c, shape)
  // A free end on a selected branch can turn towards the new connection.
  for (const d of track(c) ?? []) {
    const other = neighbor(c, d, at, true)
    if (!other) continue
    const existing = links(other, at)
    if (!existing.includes(d ^ 1)) {
      if (existing.length === 2) continue
      existing.push(d ^ 1)
    }
    write(other, shapeFor(other, existing, false, at))
  }
}

// Check both ends at the same elevation, including a slope one block below.
export function connected(c: Cell, d: number, at: (v: Vec) => Cell | undefined) {
  const p = shift(c.pos, d)
  if (rise(c) === d) p[1]++
  for (let i = 0; i < 2; i++, p[1]--) {
    const next = at(p)
    if (next && track(next)?.includes(d ^ 1) && Number(rise(next) === (d ^ 1)) === i) return next
  }
}

export function elevation(c: Cell, [x, , z]: Vec) {
  const dx = x - c.pos[0],
    dz = z - c.pos[2],
    d = rise(c)
  return c.pos[1] + 1 / 16 + (d === 0 ? dx : d === 1 ? 1 - dx : d === 2 ? dz : d === 3 ? 1 - dz : 0)
}
