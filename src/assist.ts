import { connectionMask } from './panes.ts'
import { component, solid, type Cell } from './circuit.ts'
import { simple, type Part, type Vec } from './litematic.ts'
import { shift, directions } from './pistons.ts'
import { switchRail, track } from './rails.ts'
import type { Brush, Edit, Batch } from './editing.ts'

// The support is the block actually clicked. Coordinate entry and replacement
// have no clicked face, so leave the user's chosen facing alone.
export function orient(block: Brush, at: Vec, support?: Vec, look?: Vec): Brush {
  const id = simple(block.id),
    state = { ...block.state }
  if (look && block.id.startsWith('minecraft:')) {
    const [x, y, z] = look
    const horizontal = Math.abs(x) > Math.abs(z) ? (x > 0 ? 0 : 1) : z > 0 ? 2 : 3
    const nearest = Math.abs(y) > Math.max(Math.abs(x), Math.abs(z)) ? (y > 0 ? 4 : 5) : horizontal
    if (id === 'observer') state.facing = directions[nearest]
    else if (id === 'crafter') {
      const front = nearest ^ 1
      const top = front < 4 ? 4 : front === 5 ? horizontal ^ 1 : horizontal
      state.orientation = directions[front] + '_' + directions[top]
    } else if (/^(?:sticky_piston|piston|dispenser|dropper|barrel)$/.test(id))
      state.facing = directions[nearest ^ 1]
    else if (
      /^(?:repeater|comparator|furnace|smoker|blast_furnace|chest|trapped_chest|ender_chest)$/.test(
        id,
      )
    )
      state.facing = directions[horizontal ^ 1]
    else if (id === 'lever' || id.endsWith('_button') || id.endsWith('_fence_gate'))
      state.facing = directions[horizontal]
    else if (track({ id, pos: at, state }))
      state.shape = horizontal < 2 ? 'east_west' : 'north_south'
  }
  if (!support) return { id: block.id, state }
  const d = directions.findIndex((_, i) => shift(support, i).join() === at.join())
  if (d < 0) return { id: block.id, state }
  if (id === 'lever' || id.endsWith('_button')) {
    state.face = d === 4 ? 'floor' : d === 5 ? 'ceiling' : 'wall'
    if (d < 4) state.facing = directions[d]
  }
  if (id === 'hopper') state.facing = d < 4 ? directions[d ^ 1] : 'down'
  if (id.endsWith('shulker_box')) state.facing = directions[d]
  if (state.axis) state.axis = d < 2 ? 'x' : d < 4 ? 'z' : 'y'
  if (id === 'redstone_torch' || id === 'redstone_wall_torch') {
    if (d < 4)
      return { id: 'minecraft:redstone_wall_torch', state: { ...state, facing: directions[d] } }
    if (d === 4) {
      delete state.facing
      return { id: 'minecraft:redstone_torch', state }
    }
  }
  return { id: block.id, state }
}
const linkable = ['wire', 'torch', 'lever', 'button', 'source', 'plate', 'detector', 'analog']
function wire(c: Cell, at: (v: Vec) => Cell | undefined) {
  const state = c.state
  const dot = directions.slice(0, 4).every((k) => state[k] === 'none')
  const links: number[] = []
  const conducts = (cell?: Cell) => !!cell && (solid.test(cell.id) || cell.state.type === 'double')
  const roof = conducts(at(shift(c.pos, 4)))
  for (let d = 0; d < 4; d++) {
    const p = shift(c.pos, d),
      n = at(p),
      kind = n && component(n.id)
    const climb = n && !roof && at(shift(p, 4))?.id === 'redstone_wire'
    const down = !conducts(n) && at(shift(p, 5))?.id === 'redstone_wire'
    const facing = directions.indexOf(n?.state.facing ?? '')
    const connects =
      kind &&
      (linkable.includes(kind) ||
        ((kind === 'comparator' || kind === 'repeater') && facing >> 1 === d >> 1) ||
        (kind === 'observer' && facing === d))
    state[directions[d]] =
      climb && connectionMask(n) & (32 << (d ^ 1))
        ? 'up'
        : climb || down || connects
          ? 'side'
          : 'none'
    if (climb || down || connects) links.push(d)
  }
  if (links.length === 1) state[directions[links[0] ^ 1]] = 'side'
  if (!links.length && !dot) for (const name of directions.slice(0, 4)) state[name] = 'side'
}

// Store the resulting cells as a normal batch. Undo also restores neighbor
// shapes, and older recordings never depend on this placement heuristic.
export function assisted(
  blocks: Pick<Map<string, Part>, 'get'>,
  pos: Vec,
  brush?: Brush,
  support?: Vec,
  preserveOrientation = false,
): Edit | Batch {
  const key = pos.join(),
    before = blocks.get(key)
  const brushAt = brush && orient(brush, pos, support)
  const changes = new Map<string, Cell>()
  function at(p: Vec) {
    const k = p.join()
    if (changes.has(k)) return changes.get(k)
    if (k === key) return
    const old = blocks.get(k)
    if (!old) return
    const c = { pos: p, id: simple(old.id), state: { ...old.state } }
    changes.set(k, c)
    return c
  }
  if (brushAt) changes.set(key, { pos, id: simple(brushAt.id), state: brushAt.state })
  const main = at(pos)
  const placeRail = (c: Cell) =>
    switchRail(
      c,
      false,
      at,
      (other, shape) => {
        other.state.shape = shape
      },
      true,
    )
  if (main && !preserveOrientation && track(main)) placeRail(main)
  const removed =
    before && track({ id: simple(before.id), state: before.state, pos }) && !track(main)
  const nearby = [pos, shift(pos, 5)]
  for (let d = 0; d < 4; d++) {
    const p = shift(pos, d)
    for (const q of [p, shift(p, 4), shift(p, 5)]) {
      nearby.push(q)
      const cell = at(q)
      if (removed && cell && track(cell)) placeRail(cell)
    }
  }
  for (const p of nearby) {
    const c = at(p)
    if (c?.id === 'redstone_wire') wire(c, at)
  }
  const first: Edit = brushAt ? { pos, block: brushAt } : { pos }
  const batch = [first]
  for (const [k, c] of changes) {
    if (k === key) continue
    const old = blocks.get(k)!
    if (Object.keys(c.state).some((k) => c.state[k] !== old.state[k]))
      batch.push({ pos: c.pos, block: { id: old.id, state: c.state } })
  }
  return batch.length > 1 ? { batch } : first
}
