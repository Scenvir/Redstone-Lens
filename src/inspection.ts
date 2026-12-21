import { inventory, simple, type Part, type Item, type Vec } from './litematic.ts'
import { mechanics, songOf } from './vanilla.ts'
import { isStorage } from './models.ts'

export const directions: Record<string, Vec> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
}
export const opposite: Record<string, string> = {
  north: 'south',
  south: 'north',
  west: 'east',
  east: 'west',
  up: 'down',
  down: 'up',
}
export const faceName: Record<string, string> = {
  north: '北 −Z',
  south: '南 +Z',
  west: '西 −X',
  east: '东 +X',
  up: '上 +Y',
  down: '下 −Y',
}
export function output(p: Part) {
  const k = simple(p.id),
    f = p.state.facing
  if (k === 'crafter') return p.state.orientation?.split('_')[0] ?? 'north'
  return ['repeater', 'comparator', 'observer'].includes(k) ? opposite[f] : f
}
// Vanilla omits the empty Items list for shulker block entities. Recognize
// only the minimal, typed block entity, never a missing tag or a loot table.
export const known = (p: Part) =>
  (p.id === 'minecraft:jukebox' && (p.items.length === 1 || p.state.has_record === 'false')) ||
  Array.isArray(p.nbt?.Items) ||
  Array.isArray(p.nbt?.items) ||
  (p.kind === 'block' &&
    /^minecraft:(?:[a-z_]+_)?shulker_box$/.test(p.id) &&
    p.nbt?.id === 'minecraft:shulker_box' &&
    ['x', 'y', 'z'].every((k) => Number.isInteger(p.nbt[k])) &&
    Object.keys(p.nbt).every((k) => ['id', 'x', 'y', 'z'].includes(k)) &&
    !p.items.length)
export function nested(it: Item) {
  const modern = it.data.components?.['minecraft:container']
  if (Array.isArray(modern))
    return inventory({ Items: modern.map((v: any) => ({ ...v.item, Slot: v.slot })) })
  return inventory(
    it.data.tag?.BlockEntityTag ?? it.data.components?.['minecraft:block_entity_data'],
  )
}
// A full hopper can retry the same stack thousands of times. Components are
// per stack, but the fallback classification depends only on the item id.
const stackLimits = new Map<string, number>()
export function capacity(it: Item) {
  const size = Number(it.data.components?.['minecraft:max_stack_size'])
  if (Number.isInteger(size) && size > 0 && size <= 99) return size
  const saved = stackLimits.get(it.id)
  if (saved !== undefined) return saved
  if (!it.id.startsWith('minecraft:')) return 64
  const limit = defaultLimit(simple(it.id))
  // Bound storage even for a succession of untrusted projections.
  if (stackLimits.size < 2048 && it.id.length <= 128) stackLimits.set(it.id, limit)
  return limit
}
function defaultLimit(id: string) {
  if (
    /^(ender_pearl|egg|blue_egg|brown_egg|snowball|bucket|honey_bottle|armor_stand|written_book|.*_sign|.*_banner)$/.test(
      id,
    )
  )
    return 16
  if (
    /^(.*shulker_box|potion|splash_potion|lingering_potion|enchanted_book|flint_and_steel|totem_of_undying|trident|shield|elytra|shears|bow|crossbow|fishing_rod|carrot_on_a_stick|warped_fungus_on_a_stick|brush|bundle|.*_bundle|.*_bed|.*_boat|.*_raft|.*_bucket|.*minecart|.*_stew|mushroom_stew|rabbit_stew|.*_sword|.*_axe|.*_hoe|.*_pickaxe|.*_shovel|.*_helmet|.*_boots|.*_chestplate|.*_leggings|.*_armor|music_disc_.*|goat_horn|writable_book|mace|saddle|cake|spyglass)$/.test(
      id,
    )
  )
    return 1
  return 64
}
export function slotCount(k: string) {
  if (['hopper', 'hopper_minecart', 'brewing_stand'].includes(k)) return 5
  if (['crafter', 'dispenser', 'dropper'].includes(k)) return 9
  if (['furnace', 'blast_furnace', 'smoker'].includes(k)) return 3
  if (k === 'chiseled_bookshelf') return 6
  if (k === 'decorated_pot' || k === 'jukebox') return 1
  return 27
}
export function measure(p: Part, other?: Part, version = p.dataVersion) {
  const k = simple(p.id),
    double =
      (k.endsWith('copper_chest') || ['chest', 'trapped_chest'].includes(k)) &&
      ['left', 'right'].includes(p.state.type)
  // Java's double container starts with ChestType.RIGHT, whichever side was picked.
  const pair = double && other ? (p.state.type === 'left' ? [other, p] : [p, other]) : [p]
  const complete = pair.every(known) && (!double || pair.length === 2)
  const items = pair.flatMap((b, i) => b.items.map((t) => ({ ...t, slot: t.slot + i * 27 })))
  const size = pair.length * slotCount(k)
  const disabled = new Set<number>(
    Array.from(p.nbt?.disabled_slots ?? p.nbt?.DisabledSlots ?? [], Number),
  )
  const fill = items.reduce((s, t) => s + t.count / capacity(t), 0) / size
  let signal: number | undefined
  if (k === 'jukebox')
    signal = items[0] ? songOf(items[0], mechanics(version))?.signal : complete ? 0 : undefined
  else if (k === 'chiseled_bookshelf') {
    const last = p.nbt?.last_interacted_slot
    if (Number.isInteger(last)) signal = last + 1
  } else if (complete) {
    if (k === 'crafter')
      signal = new Set([...disabled, ...items.filter((i) => i.count > 0).map((t) => t.slot)]).size
    else signal = fill > 0 ? Math.min(15, 1 + Math.floor(14 * fill + 1e-10)) : 0
  }
  return { items, size, complete, fill, signal, disabled, double, linked: pair.length === 2 }
}
export type Network = ReturnType<typeof network>
export function network(parts: Part[]) {
  const index = new Map<string, Part>(),
    pairs = new Map<Part, Part>(),
    inputs = new Map<Part, Set<Part>>(),
    outputs = new Map<Part, Set<Part>>()
  const warnings: { p: Part; text: string }[] = []
  const entities = new Map<string, Part>()
  const neighbour = (p: Part, d: Vec) => index.get(p.pos.map((n, i) => n + d[i]).join())
  function link(a: Part, b?: Part) {
    if (!b || !isStorage(b)) return
    if (!outputs.has(a)) outputs.set(a, new Set())
    if (!inputs.has(b)) inputs.set(b, new Set())
    outputs.get(a)!.add(b)
    inputs.get(b)!.add(a)
  }
  for (const p of parts) {
    if (p.kind === 'block') index.set(p.pos.join(), p)
    else {
      if (entities.has(p.pos.join())) warnings.push({ p, text: '与另一实体坐标重合' })
      entities.set(p.pos.join(), p)
      if (p.nbt?.Owner || p.nbt?.OwnerUUID || p.nbt?.owner)
        warnings.push({ p, text: '含所有者信息，公开前请检查' })
    }
  }
  for (const p of parts) {
    if (!isStorage(p)) continue
    const k = simple(p.id),
      s = p.state
    if (!known(p)) warnings.push({ p, text: '库存未记录，无法判断是否为空' })
    if (p.items.some((i) => i.count > capacity(i) || i.slot < 0 || i.slot >= slotCount(k)))
      warnings.push({ p, text: '数量或槽位超出常用范围，请复核' })
    if (
      (k.endsWith('copper_chest') || ['chest', 'trapped_chest'].includes(k)) &&
      ['left', 'right'].includes(s.type) &&
      directions[s.facing]
    ) {
      const [x, , z] = directions[s.facing],
        d = s.type === 'left' ? 1 : -1
      const b = neighbour(p, [-z * d, 0, x * d])
      if (
        b &&
        b.id === p.id &&
        b.state.facing === s.facing &&
        b.state.type === (d === 1 ? 'right' : 'left')
      )
        pairs.set(p, b)
      else warnings.push({ p, text: '大箱子另一半缺失或方向不匹配' })
    }
    if ((k === 'hopper' || k === 'dropper') && directions[s.facing])
      link(p, neighbour(p, directions[s.facing]))
    if (k === 'crafter' && directions[output(p)]) link(p, neighbour(p, directions[output(p)]))
    if (k === 'hopper') {
      const source = neighbour(p, directions.up)
      if (source && isStorage(source)) link(source, p)
    }
  }
  return { index, pairs, inputs, outputs, warnings }
}
export function routes(net: Network, seed: Part) {
  const path = new Set<Part>([seed])
  for (const map of [net.inputs, net.outputs]) {
    const queue = [seed],
      seen = new Set<Part>()
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i]
      if (seen.has(p)) continue
      seen.add(p)
      path.add(p)
      const twin = net.pairs.get(p)
      if (twin) queue.push(twin)
      for (const next of map.get(p) ?? []) queue.push(next)
    }
  }
  return path
}
export function equipment(n: any): Record<string, any> {
  const slots: Record<string, any> = { ...n.equipment }
  ;['feet', 'legs', 'chest', 'head'].forEach((k, i) => {
    if (n.ArmorItems?.[i]?.id) slots[k] = n.ArmorItems[i]
  })
  ;['mainhand', 'offhand'].forEach((k, i) => {
    if (n.HandItems?.[i]?.id) slots[k] = n.HandItems[i]
  })
  return slots
}
