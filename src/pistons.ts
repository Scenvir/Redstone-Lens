import { popped } from './fragile.ts'
import { positionKey } from './spatial.ts'
import registry from './piston-data.json' with { type: 'json' }
import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'

export const directions = ['east', 'west', 'south', 'north', 'up', 'down']
export const delta: Vec[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
  [0, -1, 0],
]
export function shift(pos: Vec, dir: number, distance = 1): Vec {
  const v = delta[dir]
  return [pos[0] + v[0] * distance, pos[1] + v[1] * distance, pos[2] + v[2] * distance]
}
export const pistonBase = (id: string) => id === 'piston' || id === 'sticky_piston'

// Allocate a stable identity for each head, including pistons saved retracted.
// The original schematic and all original indices stay intact.
export function pistonLayout(source: Cell[]): Cell[] {
  if (
    !source.some(
      (c) =>
        (pistonBase(c.id) && c.head === undefined) ||
        (c.id === 'dispenser' && c.stock && c.boxSlot === undefined),
    )
  )
    return source
  const cells = source.slice(),
    occupied = new Map(source.map((c, i) => [positionKey(...c.pos), i]))
  source.forEach((c, i) => {
    if (!pistonBase(c.id) || c.head !== undefined) return
    const facing = c.state.facing
    const pos = shift(c.pos, Math.max(0, directions.indexOf(facing)))
    const at = occupied.get(positionKey(...pos))
    const extended = c.state.extended === 'true'
    let head =
      extended &&
      at !== undefined &&
      source[at]?.id === 'piston_head' &&
      source[at].state.facing === facing
        ? at
        : undefined
    if (head === undefined) {
      head = cells.length
      const hidden = !extended || !!c.explicitHeads || at !== undefined
      cells.push({
        id: 'piston_head',
        pos,
        hidden,
        state: { facing, type: c.id === 'sticky_piston' ? 'sticky' : 'normal', short: 'false' },
      })
      if (!hidden) occupied.set(positionKey(...pos), head)
    }
    cells[i] = { ...c, head }
  })
  // One reusable placement in front of each fixed dispenser. Append after
  // all heads so recordings and probes keep their original block indices.
  source.forEach((c, i) => {
    if (c.id !== 'dispenser' || !c.stock || c.boxSlot !== undefined) return
    const pos = shift(c.pos, Math.max(0, directions.indexOf(c.state.facing)))
    cells[i] = { ...c, boxSlot: cells.length }
    cells.push({
      id: 'shulker_box',
      pos,
      hidden: true,
      fixed: true,
      storage: true,
      state: { facing: 'up' },
      analog: 0,
      stock: { size: 27, items: [], readyAt: 0 },
    })
  })
  return cells
}

const sticky = (id: string) => id === 'slime_block' || id === 'honey_block'
// Java 26.4 default states. Handle state-dependent bases and deployed
// boxes separately. Unknown blocks and unsupported drops stay in place.
const movableBlock = new Set(registry.movable)
const pushOnly = new Set(registry.pushOnly)
const fluid = (id: string) => id === 'water' || id === 'lava' || id === 'bubble_column'
export const wetPayload = (id: string) =>
  /^(?:(?:powered_|activator_|detector_)?rail|iron_bars|(?:[a-z_]+_)?copper_bars|glass_pane|[a-z_]+_(?:stained_glass_pane|trapdoor|slab|stairs|fence|wall))$/.test(
    id,
  )
function movable(c: Cell) {
  if (c.fixed || c.storage || c.stock) return false
  if (pistonBase(c.id)) return c.state.extended !== 'true'
  return movableBlock.has(c.id) || pushOnly.has(c.id)
}
export type PistonPlan = {
  payload: number[]
  blocked: boolean
  blocker?: number
  silentHead?: boolean
  breakBoxes?: number[]
  fragile?: number[]
  displaceFluids?: number[]
}
export function planPiston(
  cells: Cell[],
  base: number,
  dir: number,
  extend: boolean,
  at: (p: Vec) => number,
  locked: (i: number) => boolean,
): PistonPlan {
  const c = cells[base],
    move = extend ? dir : dir ^ 1
  const first = at(shift(c.pos, dir, extend ? 1 : 2))
  const empty = { payload: [], blocked: false }
  if (first < 0 || (!extend && c.id !== 'sticky_piston')) return empty
  const fragile = new Set<number>()
  const crush = (i: number) => popped(cells[i].id) && !cells[i].storage && !locked(i)
  if (extend && crush(first)) return { ...empty, fragile: [first] }
  if (extend && cells[first].deployed && !locked(first))
    return { ...empty, breakBoxes: [first] }
  if (extend && fluid(cells[first].id) && !locked(first))
    return { ...empty, displaceFluids: [first] }
  const displaceFluids = new Set<number>()
  const group: number[] = []
  const breakBoxes = new Set<number>()
  const canMove = (i: number) => i !== base && !locked(i) && movable(cells[i])
  // A non-pullable first block falls back to normal head removal. Once
  // resolution starts, Java has already cleared the head without notifications.
  if ((!extend && pushOnly.has(cells[first].id)) || !canMove(first))
    return { payload: [], blocked: extend, blocker: first }
  const failure: PistonPlan = { payload: [], blocked: extend, silentHead: !extend }
  const next = (i: number, d: number) => {
    const j = at(shift(cells[i].pos, d))
    return !extend && j === c.head ? -1 : j
  }
  const sticks = (i: number, j: number) =>
    j >= 0 &&
    !pushOnly.has(cells[j].id) &&
    (!sticky(cells[j].id) || cells[i].id === cells[j].id)
  // Resolve a push line before its side branches. If it rejoins an earlier
  // line, insert it behind the contact. Placement runs in reverse order.
  const line = (start: number) => {
    if (!canMove(start) || group.includes(start)) return true
    const row = [start]
    while (sticky(cells[row[0]].id)) {
      const rear = next(row[0], move ^ 1)
      if (!sticks(row[0], rear) || !canMove(rear) || group.includes(rear)) break
      if (group.length + row.length >= 12) return false
      row.unshift(rear)
    }
    for (let j = next(start, move); j >= 0; j = next(j, move)) {
      const contact = group.indexOf(j)
      if (contact !== -1) {
        group.splice(contact, 0, ...row)
        return group.length <= 12
      }
      // A box at the end of a push line breaks even when another block
      // separates it from the piston. Side adhesion alone never breaks a box.
      if (crush(j)) {
        fragile.add(j)
        break
      }
      if (cells[j].deployed && !locked(j)) {
        breakBoxes.add(j)
        break
      }
      if (fluid(cells[j].id) && !locked(j)) {
        displaceFluids.add(j)
        break
      }
      if (!canMove(j)) {
        failure.blocker = j
        return false
      }
      if (group.length + row.length >= 12) return false
      row.push(j)
    }
    group.push(...row)
    return group.length <= 12
  }
  if (!line(first)) return failure
  const visited = new Set<number>()
  for (;;) {
    const i = group.find((j) => sticky(cells[j].id) && !visited.has(j))
    if (i === undefined) break
    visited.add(i)
    // Direction enum order differs from the neighbor notification order.
    for (const face of [5, 4, 3, 2, 1, 0]) {
      if (face >> 1 === move >> 1) continue
      const j = next(i, face)
      if (sticks(i, j) && !line(j)) return failure
    }
  }
  return {
    payload: group.reverse(),
    blocked: false,
    ...(fragile.size ? { fragile: [...fragile].reverse() } : {}),
    ...(displaceFluids.size ? { displaceFluids: [...displaceFluids].reverse() } : {}),
    ...(breakBoxes.size ? { breakBoxes: [...breakBoxes].reverse() } : {}),
  }
}
