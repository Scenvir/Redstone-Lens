import { simple, type Item } from './litematic.ts'

export type Furnace = { burn: number; progress: number; duration: number }
const timer = (v: unknown, max: number) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0

export function furnaceState(nbt: Record<string, unknown>): Furnace {
  const duration = timer(nbt.cooking_total_time ?? nbt.CookTimeTotal, 20000) || 200
  return {
    burn: timer(nbt.lit_time_remaining ?? nbt.BurnTime, 200000),
    progress: Math.min(duration - 1, timer(nbt.cooking_time_spent ?? nbt.CookTime, duration)),
    duration,
  }
}

// Small built-in subset for ordinary furnaces. Missing recipes never consume
// an input or start a new fuel. Datapack recipes are unavailable offline.
const recipes = new Map<string, string>([
  ['sand', 'glass'],
  ['red_sand', 'glass'],
  ['cobblestone', 'stone'],
  ['stone', 'smooth_stone'],
  ['cobbled_deepslate', 'deepslate'],
  ['netherrack', 'nether_brick'],
  ['clay_ball', 'brick'],
  ['clay', 'terracotta'],
  ['cactus', 'green_dye'],
  ['kelp', 'dried_kelp'],
  ['potato', 'baked_potato'],
  ['nether_quartz_ore', 'quartz'],
  ['nether_gold_ore', 'gold_ingot'],
  ['ancient_debris', 'netherite_scrap'],
  ['wet_sponge', 'sponge'],
])
for (const id of ['iron', 'gold', 'copper', 'coal', 'diamond', 'emerald', 'lapis', 'redstone']) {
  const metal = ['iron', 'gold', 'copper'].includes(id)
  const result = metal ? id + '_ingot' : id === 'lapis' ? 'lapis_lazuli' : id
  if (metal) recipes.set('raw_' + id, result)
  recipes.set(id + '_ore', result)
  recipes.set('deepslate_' + id + '_ore', result)
}
for (const meat of ['beef', 'chicken', 'cod', 'mutton', 'porkchop', 'rabbit', 'salmon'])
  recipes.set(meat, 'cooked_' + meat)

const fuel = new Map<string, number>([
  ['coal', 1600],
  ['charcoal', 1600],
  ['coal_block', 16000],
  ['lava_bucket', 20000],
  ['blaze_rod', 2400],
  ['dried_kelp_block', 4001],
  ['bamboo', 50],
  ['stick', 100],
  ['bowl', 100],
  ['scaffolding', 50],
  ['bamboo_block', 300],
])
const timber =
  /^(?:stripped_)?(?:oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak)_(?:wood|log)$/
export function fuelTicks(item: Item) {
  if (!item.id.startsWith('minecraft:')) return 0
  const id = simple(item.id)
  if (timber.test(id) || (id.endsWith('_planks') && !/^(crimson|warped)_/.test(id))) return 300
  if (id.endsWith('_carpet') && !id.endsWith('moss_carpet')) return 67
  if (id.endsWith('_wool') || id.endsWith('_sapling')) return 100
  return fuel.get(id) ?? 0
}
export function resultOf(item: Pick<Item, 'id'>) {
  if (!item.id.startsWith('minecraft:')) return
  const id = simple(item.id)
  const result = timber.test(id) ? 'charcoal' : recipes.get(id)
  if (result) return 'minecraft:' + result
}
