import { mechanics } from './vanilla.ts'
import { simple, type Item } from './litematic.ts'

export type Furnace = { burn: number; progress: number; duration: number }
const timer = (v: unknown, max: number) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0

export function furnaceState(nbt: Record<string, unknown>, machine = 'furnace'): Furnace {
  const duration = timer(nbt.cooking_total_time ?? nbt.CookTimeTotal, 20000) || cookTime(machine)
  return {
    burn: timer(nbt.lit_time_remaining ?? nbt.BurnTime, 200000),
    progress: Math.min(duration - 1, timer(nbt.cooking_time_spent ?? nbt.CookTime, duration)),
    duration,
  }
}

export function cookTime(machine: string) {
  return machine === 'furnace' ? 200 : 100
}

export function fuelTicks(item: Item, machine = 'furnace', table = mechanics()) {
  if (item.data?.components?.['!minecraft:cooking_fuel'] !== undefined) return 0
  const ticks = table.fuel.get(item.id) ?? 0
  return machine === 'furnace' ? ticks : Math.floor(ticks / 2)
}
export function resultOf(item: Pick<Item, 'id'>, machine = 'furnace', table = mechanics()) {
  if (!item.id.startsWith('minecraft:')) return
  const type =
    machine === 'smoker' ? 'smoking' : machine === 'blast_furnace' ? 'blasting' : 'smelting'
  return table.recipes.get(type + ':' + simple(item.id))
}
