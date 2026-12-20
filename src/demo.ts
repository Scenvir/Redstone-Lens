import type { Part, Scene, Props, Vec } from './litematic'
import { inventory } from './litematic.ts'

// Original, in-memory exhibit. No downloaded world or resource pack required.
export function demo(): Scene {
  const parts: Part[] = []
  function put(x: number, y: number, z: number, id: string, state: Props = {}, nbt?: any) {
    parts.push({
      pos: [x, y, z],
      kind: 'block',
      state,
      region: 'Gallery',
      id: 'minecraft:' + id,
      items: inventory(nbt),
      nbt,
    })
  }
  const items = (id: string, count: number) => ({
    Items: [
      { Slot: 0, id: 'minecraft:' + id, count },
      { Slot: 4, id: 'minecraft:' + id, count: 6 },
    ],
  })
  for (let x = 0; x < 9; x++)
    for (let z = 0; z < 7; z++) {
      if ((x === 0 || x === 8) && (z === 0 || z === 6)) continue
      put(x, 0, z, (x + z) % 2 ? 'quartz_block' : 'white_concrete')
    }
  for (const x of [1, 3, 5, 7]) {
    const name = ['gold_ingot', 'redstone', 'diamond', 'iron_ingot'][(x - 1) / 2]
    put(x, 1, 1, 'dropper', { facing: 'south', triggered: 'false' }, items(name, 16 + x * 3))
    put(x, 2, 1, 'hopper', { facing: 'down', enabled: 'true' }, { Items: [] })
    put(x, 3, 1, 'chest', { facing: 'south', type: 'single', waterlogged: 'false' }, items(name, 32))
    put(x, 1, 2, 'comparator', { facing: 'north', powered: 'true', mode: 'compare' })
    put(x, 1, 3, 'redstone_wire', {
      north: 'side',
      south: 'side',
      east: 'none',
      west: 'none',
      power: '14',
    })
    put(x, 1, 4, 'repeater', {
      facing: 'north',
      delay: String((x + 1) / 2),
      locked: 'false',
      powered: 'true',
    })
    put(x, 1, 5, 'redstone_lamp', { lit: 'true' })
  }
  for (const x of [0, 2, 4, 6, 8]) {
    put(x, 1, 1, 'stone_bricks')
    put(x, 2, 1, 'sea_lantern')
    for (const z of [2, 3, 4]) put(x, 1, z, 'glass')
    put(x, 1, 5, 'stone_bricks')
    if (x !== 4) put(x, 2, 5, 'redstone_torch', { lit: 'true' })
  }
  const entity = (id: string, pos: Vec, nbt: any) =>
    parts.push({
      kind: 'entity',
      id: 'minecraft:' + id,
      region: 'Gallery',
      state: {},
      pos,
      nbt,
      items: inventory(nbt),
    })
  entity('armor_stand', [4.5, 2, 5.5], { Rotation: [-28, 0] })
  entity('item', [5.5, 2.45, 5.5], { Item: { id: 'minecraft:diamond', count: 3 } })
  return {
    name: '四路分拣台 · 示例',
    author: 'Redstone Lens',
    parts,
    min: [0, 0, 0],
    max: [8, 3, 6],
    regions: 1,
    version: 0,
  }
}
