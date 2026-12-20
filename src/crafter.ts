import type { Item, Part } from './litematic.ts'

export type Crafter = { disabled: number[]; remaining: number }

export function crafterState(p: Part): Crafter | undefined {
  const slots = p.nbt?.disabled_slots ?? p.nbt?.DisabledSlots ?? []
  if (!(slots instanceof Int32Array || Array.isArray(slots)) || slots.length > 9) return
  const disabled = Array.from<number>(slots)
  if (
    disabled.some((n) => !Number.isInteger(n) || n < 0 || n > 8) ||
    new Set(disabled).size !== disabled.length ||
    p.items.some((it) => disabled.includes(it.slot))
  )
    return
  const remaining = p.nbt?.crafting_ticks_remaining
  return {
    disabled,
    remaining: Number.isInteger(remaining) && remaining > 0 && remaining <= 6 ? remaining : 0,
  }
}

// Only ordinary vanilla ingredients. Custom stacks and recipes with remainders
// need component/recipe data which is not available in an offline projection.
const planks =
  /^minecraft:(?:oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|crimson|warped|bamboo)_planks$/
const logs =
  /^minecraft:(?:stripped_)?(?:(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak)_(?:log|wood)|(crimson|warped)_(?:stem|hyphae))$/
function product(name: string, count = 1): Item {
  const id = 'minecraft:' + name
  return { id, count, slot: 0, data: { id, count, Slot: 0 } }
}

// Input stacks are validated and ordered by slot in Transport. A shaped
// recipe consumes exactly one item from every occupied slot.
export function craftResult(items: Item[]) {
  if (
    items.some(
      (it) =>
        it.data.tag != null ||
        it.data.Damage != null ||
        (it.data.components != null && Object.keys(it.data.components).length !== 0),
    )
  )
    return
  if (items.length === 1) {
    const match = logs.exec(items[0].id)
    if (match) return product((match[1] ?? match[2]) + '_planks', 4)
  }
  if (
    items.length === 8 &&
    items.every((it, i) => it.slot === (i < 4 ? i : i + 1) && planks.test(it.id))
  )
    return product('chest')
  if (
    items.length === 3 &&
    items[0].slot < 3 &&
    items.every(
      (it, i) =>
        it.slot === items[0].slot + 3 * i &&
        it.id === (i === 1 ? 'minecraft:chest' : 'minecraft:shulker_shell'),
    )
  )
    return product('shulker_box')
}
