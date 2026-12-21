import { discItems } from './vanilla.ts'
import { simple, type Props, type Part } from './litematic.ts'
import { palette, type Brush } from './editing.ts'
import type { Pack } from './assets.ts'

const horizontal = ['north', 'east', 'south', 'west']
const directions = [...horizontal, 'up', 'down']
const rails = ['east_west', 'north_south', ...horizontal.map((d) => 'ascending_' + d)]
const range = (n: number) => Array.from({ length: n }, (_, i) => String(i))
const common: Record<string, string[]> = {
  axis: ['y', 'x', 'z'],
  rotation: range(16),
  power: range(16),
  level: range(16),
  delay: ['1', '2', '3', '4'],
  mode: ['compare', 'subtract'],
  face: ['floor', 'wall', 'ceiling'],
  note: range(25),
  instrument:
    'harp basedrum snare hat bass flute bell guitar chime xylophone iron_xylophone cow_bell didgeridoo bit banjo pling'.split(
      ' ',
    ),
}
export const propertyNames: Record<string, string> = {
  orientation: '正面与顶面',
  crafting: '合成中',
  facing: '朝向',
  axis: '轴向',
  face: '附着面',
  powered: '充能',
  power: '信号',
  lit: '点亮',
  delay: '延迟',
  locked: '锁定',
  mode: '模式',
  shape: '形状',
  waterlogged: '含水',
  distance: '支撑距离',
  persistent: '持久树叶',
  attachment: '悬挂方式',
  bottom: '底板',
  extended: '伸出',
  triggered: '触发',
  enabled: '启用',
  north: '北',
  east: '东',
  south: '南',
  west: '西',
  open: '打开',
  type: '类型',
  half: '半部',
  note: '音高',
  instrument: '音色',
  level: '等级',
}
export const values: Record<string, string> = {
  north: '北',
  south: '南',
  east: '东',
  west: '西',
  up: '上',
  down: '下',
  true: '是',
  false: '否',
  none: '无',
  side: '侧连',
  floor: '地面',
  wall: '墙面',
  ceiling: '天花板',
  compare: '比较',
  subtract: '相减',
  east_west: '东西',
  north_south: '南北',
}
function fallback(id: string, key: string, value: string) {
  if (id === 'crafter' && key === 'orientation')
    return horizontal.flatMap((d) => [d + '_up', 'up_' + d, 'down_' + d])
  if (value === 'true' || value === 'false') return ['false', 'true']
  if (key === 'facing')
    return id === 'hopper'
      ? ['down', ...horizontal]
      : /^(observer|.*piston|piston_head|dropper|dispenser|barrel|.*shulker_box|end_rod)$/.test(id)
        ? directions
        : horizontal
  if (horizontal.includes(key))
    return id === 'redstone_wire' ? ['none', 'side', 'up'] : ['none', 'low', 'tall']
  if (key === 'shape' && id.endsWith('rail'))
    return id === 'rail'
      ? [...rails, 'north_east', 'north_west', 'south_east', 'south_west']
      : rails
  if (key === 'attachment' && id === 'bell')
    return ['floor', 'ceiling', 'single_wall', 'double_wall']
  if (key === 'distance' && id === 'scaffolding') return range(8)
  if (key === 'distance' && id.endsWith('_leaves')) return range(8).slice(1)
  if (key === 'mode' && id !== 'comparator') return []
  if (key === 'half')
    return value === 'upper' || value === 'lower' ? ['lower', 'upper'] : ['bottom', 'top']
  if (key === 'type' && id.endsWith('chest')) return ['single', 'left', 'right']
  return Object.hasOwn(common, key) ? common[key] : []
}
// Model variants only enumerate properties which affect the model. Preserve
// the projection's extra (e.g. signal or waterlogging) values independently.
const schemas = new WeakMap<Pack, Map<string, Map<string, Set<string>>>>()
export function stateSchema(id: string, pack?: Pack) {
  const k = simple(id),
    schema = new Map<string, Set<string>>()
  if (!pack) return schema
  if (!schemas.has(pack)) schemas.set(pack, new Map())
  const cache = schemas.get(pack)!
  const saved = cache.get(k)
  if (saved) return saved
  const def = pack.json('blockstates/' + k)
  function add(key: string, val: unknown) {
    if (!/^[a-z][a-z_0-9]*$/.test(key) || val === undefined) return
    if (!schema.has(key)) schema.set(key, new Set())
    for (const v of String(val).replace(/^!/, '').split('|')) schema.get(key)!.add(v)
  }
  function when(cond: any) {
    for (const [key, v] of Object.entries(cond ?? {})) {
      if (Array.isArray(v)) v.forEach(when)
      else add(key, v)
    }
  }
  for (const s of Object.keys(def?.variants ?? {}))
    for (const pair of s.split(',')) {
      const [key, val] = pair.split('=')
      add(key, val)
    }
  if (Array.isArray(def?.multipart)) for (const m of def.multipart) when(m?.when)
  cache.set(k, schema)
  return schema
}
export function choices(b: Brush, pack?: Pack) {
  const id = simple(b.id),
    schema = stateSchema(b.id, pack)
  return Object.entries(b.state).map(([key, v]) => {
    const actual = schema.get(key)
    const values =
      actual && actual.size > 1 && !['power', 'delay', 'rotation'].includes(key)
        ? [...actual]
        : fallback(id, key, v)
    return { key, v, options: [...new Set([...values, v])] }
  })
}
export function catalog(parts: Part[], pack?: Pack, version = 0) {
  const blocks = new Map<string, Brush>(),
    present = new Set<string>(),
    items = new Set<string>()
  const put = (id: string, state: Props = {}) => {
    if (blocks.has(id)) return
    const defaults: Props = {}
    for (const [key, values] of stateSchema(id, pack)) {
      defaults[key] =
        ['false', 'north', 'none', '0', 'bottom', 'single', 'y'].find((v) => values.has(v)) ??
        [...values][0]
    }
    blocks.set(id, { id, state: { ...defaults, ...state } })
  }
  for (const b of palette) put(b.id, b.state)
  for (const p of parts) {
    if (p.kind === 'block') {
      present.add(p.id)
      put(p.id, p.state)
      const b = blocks.get(p.id)!
      for (const [key, v] of Object.entries(p.state))
        if (!Object.hasOwn(b.state, key)) b.state[key] = v
    }
    if (
      p.kind === 'entity' &&
      /(?:minecart|_boat|_raft|armor_stand|item_frame|painting)$/.test(p.id)
    ) {
      present.add(p.id)
      items.add(p.id)
    }
    for (const it of p.items) {
      items.add(it.id)
      present.add(it.id)
    }
  }
  for (const key of pack?.itemIds ?? []) {
    items.add('minecraft:' + key)
    if (pack?.files['assets/minecraft/blockstates/' + key + '.json']) put('minecraft:' + key)
  }
  for (const b of palette) items.add(itemId(b.id))
  for (const k of [
    'redstone',
    'coal',
    'iron_ingot',
    'iron_ore',
    'gold_ingot',
    'diamond',
    'bucket',
    'water_bucket',
    'snowball',
    'egg',
    'arrow',
    'ender_pearl',
    'hopper_minecart',
    'minecart',
    'armor_stand',
    'oak_boat',
    'chest_minecart',
    'tnt_minecart',
    'furnace_minecart',
    'item_frame',
    'oak_chest_boat',
    'shears',
    'flint_and_steel',
    'diamond_pickaxe',
    'diamond_axe',
    'diamond_shovel',
    'bow',
    'fishing_rod',
    'clock',
    'compass',
    'iron_nugget',
    'gold_nugget',
    'stick',
    'paper',
    'string',
    'slime_ball',
    'honey_bottle',
    'quartz',
    'gunpowder',
    'blaze_rod',
    'bread',
  ])
    items.add('minecraft:' + k)
  for (const id of discItems(version)) items.add(id)
  items.delete('minecraft:air')
  return { blocks: [...blocks.values()], items: [...items].sort(), present }
}
export function itemId(id: string) {
  const k = simple(id)
  if (k === 'redstone_wire') return 'minecraft:redstone'
  if (k === 'water' || k === 'lava') return id + '_bucket'
  if (k === 'tripwire') return 'minecraft:string'
  return id
    .replace(/_wall_(torch|sign|banner|head|skull)$/, '_$1')
    .replace(/^minecraft:wall_torch$/, 'minecraft:torch')
}
