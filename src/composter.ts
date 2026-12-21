import type { Item } from './litematic.ts'

import { mechanics } from './vanilla.ts'

const providers = new Map([
  ['minecraft:compostable/low', 30],
  ['minecraft:compostable/low_medium', 50],
  ['minecraft:compostable/medium', 65],
  ['minecraft:compostable/medium_high', 85],
  ['minecraft:compostable/always_add_one', 100],
])

// undefined = rejected, null = an unknown data pack rule. A zero result
// still consumes the item. Never draw a random number for rejected inputs.
export function compostLayers(
  item: Item,
  level: number,
  random: () => number,
  table = mechanics(),
) {
  const components = item.data.components
  if (components?.['!minecraft:compostable'] !== undefined) return
  let chance = table.compost.get(item.id)
  const custom = components?.['minecraft:compostable']
  if (custom !== undefined) {
    const layers = custom?.layers
    if (typeof layers === 'number' && Number.isSafeInteger(layers)) return Math.max(0, layers)
    chance = providers.get(layers)
    if (chance === undefined) return null
  }
  if (chance === undefined) return
  return level === 0 || chance === 100 || random() * 100 < chance ? 1 : 0
}
