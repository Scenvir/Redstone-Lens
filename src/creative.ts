import { entityKinds } from './entity-edit.ts'
import { itemId, type catalog } from './catalog.ts'
import { simple } from './litematic.ts'
import { staticBlock } from './circuit.ts'
import type { Brush } from './editing.ts'
import { preference, rememberPreference } from './preferences.ts'

export const categories = [
  '全部',
  '收藏',
  '最近使用',
  '本投影',
  '建筑',
  '自然',
  '功能',
  '红石',
  '运输',
  '工具',
  '实体',
  '杂项',
] as const
export type Category = (typeof categories)[number]
type Entry = { id: string; brush?: Brush; tags: Category[]; note: string }

// Keep related parts in all relevant tabs. One block ID still has one cell.
function describe(id: string, brush?: Brush): Entry {
  const k = simple(id)
  const tags: Category[] = []
  const transport =
    /^(?:.*rail|.*minecart|.*_boat|.*_raft|hopper|dropper|dispenser|.*chest|.*shulker_box|barrel|furnace|ice|water|bubble_column|soul_sand|packed_ice|blue_ice|slime_block|honey_block|.*_bucket)$/.test(
      k,
    )
  const entity =
    /^(?:.*minecart|armor_stand|.*_boat|.*_raft|.*_spawn_egg|.*item_frame|painting|end_crystal)$/.test(
      k,
    )
  if (transport) tags.push('运输')
  if ((entity || entityKinds.includes(id)) && !brush) tags.push('实体')
  if (
    /redstone|piston|repeater|comparator|observer|lever|button|pressure_plate|tripwire|lamp|target|slime|honey_block|detector|note_block|tnt|hopper|dropper|dispenser|crafter|copper_bulb|sculk_sensor|trapdoor|fence_gate|trapped_chest|powered_rail|activator_rail|lightning_rod|lectern/.test(
      k,
    )
  )
    tags.push('红石')
  if (brush) {
    if (
      /(?:chest|barrel|shulker_box|hopper|dropper|dispenser|furnace|smoker|anvil|_table|crafter|torch|lantern|lamp|beacon|brewing_stand|lectern|grindstone|composter|loom|bell|jukebox|note_block|campfire|stonecutter|cauldron|bookshelf|_bed|_sign|_banner|_door|respawn_anchor|beehive|conduit|spawner|command_block|decorated_pot)/.test(
        k,
      )
    )
      tags.push('功能')
    if (
      /^(?:stone|dirt|sand|water|lava|snow|ice|mud|gravel|grass_block|netherrack|obsidian|moss_block|clay|soul_sand|soul_soil|end_stone|deepslate|cactus|bamboo|sugar_cane|vine|kelp|fern|wheat|dandelion|poppy|oxeye_daisy|lily_pad|cobweb|hay_block|pumpkin|melon|magma_block|.*_(?:ice|sand|dirt|ore|log|stem|wood|sapling|leaves|coral|mushroom|flower|tulip|roots|vines|grass|fungus|azalea))$/.test(
        k,
      )
    )
      tags.push('自然')
    if (
      !tags.length ||
      /planks|concrete|glass|_wood|_log|stone$|quartz|bricks?|slab|stairs|terracotta|wool|fence|_gate|_door|_wall$|_block$|tiles|carpet|lantern|cobblestone/.test(
        k,
      )
    )
      tags.push('建筑')
  } else if (
    /(?:_axe|_pickaxe|_shovel|_hoe|_sword|shears|flint_and_steel|bow|fishing_rod|brush|bucket|compass|clock|spyglass|lead|map|elytra|shield|trident|mace|_helmet|_boots|_leggings|_chestplate|_harness|_spear)$/.test(
      k,
    )
  )
    tags.push('工具')
  if (!tags.length) tags.push('杂项')
  const note = brush
    ? k === 'crafter'
      ? '部分配方'
      : staticBlock(k)
        ? '仅静态'
        : k === 'water' || k === 'lava'
          ? '静态流体'
          : ''
    : entityKinds.includes(id)
      ? '可放置实体'
      : entity
        ? '实体物品 · 仅库存'
        : '仅库存'
  return { id, brush, tags, note }
}
export function creativeEntries(library: ReturnType<typeof catalog>) {
  const list = library.blocks.map((b) => describe(b.id, b))
  const represented = new Set(library.blocks.flatMap((b) => [b.id, itemId(b.id)]))
  for (const id of library.items) if (!represented.has(id)) list.push(describe(id))
  for (const e of list)
    if (library.present.has(e.id) || library.present.has(itemId(e.id))) e.tags.push('本投影')
  return list
}
export function filterEntries(
  entries: Entry[],
  category: Category,
  query: string,
  label: (id: string) => string,
  favorites: string[],
  recent: string[],
) {
  const term = query.trim().toLowerCase()
  const order = category === '收藏' ? favorites : category === '最近使用' ? recent : null
  const byId = new Map<string, Entry>()
  if (order)
    for (const entry of entries) {
      byId.set(entry.id, entry)
      const alias = itemId(entry.id)
      if (!byId.has(alias)) byId.set(alias, entry)
    }
  const pool = order
    ? [...new Set(order.flatMap((id) => byId.get(id) ?? []))]
    : entries.filter((e) => category === '全部' || e.tags.includes(category))
  if (!term) return pool
  const matches: Entry[] = [],
    exact: Entry[] = []
  for (const e of pool) {
    const names = [
      e.id,
      simple(e.id),
      itemId(e.id),
      simple(itemId(e.id)),
      label(e.id),
      label(itemId(e.id)),
    ].map((s) => s.toLowerCase())
    if (names.includes(term)) exact.push(e)
    else if (names.some((n) => n.includes(term))) matches.push(e)
  }
  return exact.concat(matches)
}

export function savedIds(key: 'favorites' | 'recent') {
  const value = preference(key)
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length <= 1024))]
    : []
}
export function used(id: string) {
  rememberPreference('recent', [id, ...savedIds('recent').filter((k) => k !== id)].slice(0, 32))
}
export function toggleFavorite(id: string) {
  const old = savedIds('favorites')
  const next = old.includes(id) ? old.filter((k) => k !== id) : [id, ...old]
  rememberPreference('favorites', next)
  return next
}
