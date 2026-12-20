import { fixture } from './fixtures.mjs'
import { parseNBT, inflate } from '../src/litematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'

// Each filter starts at strength 2 (45 items). A single matching item
// raises it to 3 long enough to unlock the hopper underneath.
export function sorter() {
  const parts = []
  const block = (x, y, z, id, state = {}, nbt) =>
    parts.push({ kind: 'block', pos: [x, y, z], id: 'minecraft:' + id, state, nbt })
  const item = (id, count, Slot = 0) => ({ id: 'minecraft:' + id, count, Slot })
  const barrel = (x, y, Items = []) =>
    block(x, y, 1, 'barrel', { facing: 'up', open: 'false' }, { id: 'minecraft:barrel', Items })
  const hopper = (x, y, facing, Items = [], enabled = true) =>
    block(
      x,
      y,
      1,
      'hopper',
      { facing, enabled: String(enabled) },
      { id: 'minecraft:hopper', Items, TransferCooldown: 0 },
    )
  barrel(1, 5, [item('iron_ingot', 8), item('gold_ingot', 8, 1), item('stone', 4, 2)])
  for (let x = 1; x <= 4; x++) hopper(x, 4, 'east')
  barrel(5, 4)
  for (const [x, filter] of [
    [1, 'iron_ingot'],
    [3, 'gold_ingot'],
  ]) {
    barrel(x, 1)
    hopper(x, 2, 'down', [item(filter, 1)], false)
    hopper(x, 3, 'north', [item(filter, 41), ...[1, 2, 3, 4].map((s) => item('paper', 1, s))])
    for (const [y, z] of [
      [2, 2],
      [2, 3],
      [2, 4],
      [1, 5],
      [1, 3],
      [0, 4],
    ])
      block(x, y, z, 'stone')
    block(
      x,
      3,
      2,
      'comparator',
      { facing: 'north', mode: 'compare', powered: 'true' },
      { id: 'minecraft:comparator', OutputSignal: 2 },
    )
    for (const [y, z, p] of [
      [3, 3, 2],
      [3, 4, 1],
      [2, 5, 0],
    ])
      block(x, y, z, 'redstone_wire', {
        power: String(p),
        north: z === 5 ? 'up' : 'side',
        south: 'side',
        east: 'none',
        west: 'none',
      })
    block(x, 1, 4, 'repeater', { facing: 'south', delay: '1', locked: 'false', powered: 'false' })
    block(x, 1, 2, 'redstone_wall_torch', { facing: 'north', lit: 'true' })
  }
  const root = parseNBT(
    inflate(fixture({ name: 'Two filters and overflow', parts, max: [5, 5, 5] }).buffer),
    true,
  )
  root.MinecraftDataVersion = 4189
  return writeNBT(root)
}
