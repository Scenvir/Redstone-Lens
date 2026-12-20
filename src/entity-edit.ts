import { simple, inventory, type Part, type Vec } from './litematic.ts'
import { capacity } from './inspection.ts'
import { containers } from './models.ts'
import { elevation, track } from './rails.ts'
import type { StockEdit } from './editing.ts'

export const entityKinds = [
  'minecart',
  'hopper_minecart',
  'chest_minecart',
  'furnace_minecart',
  'tnt_minecart',
  'armor_stand',
  'item',
  'ender_pearl',
  'snowball',
  'egg',
  'arrow',
  'spectral_arrow',
  ...[
    'oak',
    'spruce',
    'birch',
    'jungle',
    'acacia',
    'dark_oak',
    'mangrove',
    'cherry',
    'pale_oak',
    'bamboo',
  ].flatMap((wood) => {
    const hull = wood === 'bamboo' ? 'raft' : 'boat'
    return [wood + '_' + hull, wood + '_chest_' + hull]
  }),
].map((k) => 'minecraft:' + k)
export const standFlags = ['Small', 'ShowArms', 'NoBasePlate', 'Invisible', 'Marker'] as const
export type EntityData = {
  pos: Vec
  motion: Vec
  rotation: [number, number]
  flags?: Partial<Record<(typeof standFlags)[number] | 'NoGravity', boolean>>
  item?: { id: string; count: number }
}
export type EntityStep =
  | ({ entity: 'add'; id: string } & EntityData)
  | ({ entity: 'update'; key: number } & EntityData)
  | { entity: 'remove'; key: number }
  | { entity: 'stock'; key: number; stock: StockEdit }

export function validateEntity(e: EntityStep) {
  const add = e.entity === 'add'
  if (!add && (!Number.isSafeInteger(e.key) || e.key > 2147483647)) throw Error('无效的实体编号')
  if (e.entity === 'remove' || e.entity === 'stock') {
    if (
      Object.keys(e).some(
        (k) => k !== 'entity' && k !== 'key' && !(e.entity === 'stock' && k === 'stock'),
      ) ||
      (e.entity === 'stock' && !e.stock)
    )
      throw Error('实体编辑记录无效')
    return
  }
  const tuple = (v: number[], size: number, limit: number) =>
    Array.isArray(v) &&
    v.length === size &&
    v.every((n) => Number.isFinite(n) && Math.abs(n) <= limit)
  if (
    (!add && e.entity !== 'update') ||
    Object.keys(e).some(
      (k) =>
        !['entity', add ? 'id' : 'key', 'pos', 'motion', 'rotation', 'flags', 'item'].includes(k),
    ) ||
    (add && !entityKinds.includes(e.id))
  )
    throw Error('实体编辑记录无效')
  if (!tuple(e.pos, 3, 30000000)) throw Error('请输入有效的实体坐标')
  if (!tuple(e.motion, 3, 4)) throw Error('速度每轴应在 −4 至 4 格/gt 之间')
  if (!tuple(e.rotation, 2, 360000) || Math.abs(e.rotation[1]) > 90)
    throw Error('请检查角度，俯仰应为 −90° 至 90°')
  if (
    e.flags !== undefined &&
    (!e.flags ||
      typeof e.flags !== 'object' ||
      Array.isArray(e.flags) ||
      Object.entries(e.flags).some(
        ([key, v]) => !['NoGravity', ...standFlags].includes(key) || typeof v !== 'boolean',
      ))
  )
    throw Error('无效的实体属性')
  const it = e.item
  if (
    it !== undefined &&
    (!it ||
      Object.keys(it).some((k) => !['id', 'count'].includes(k)) ||
      typeof it.id !== 'string' ||
      !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(it.id) ||
      it.id.length > 1024 ||
      it.id.includes('..') ||
      it.id === 'minecraft:air' ||
      !Number.isInteger(it.count) ||
      it.count < 1 ||
      it.count > 99)
  )
    throw Error('请检查掉落物 ID 和数量')
}
export function buildEntity(
  version: number,
  key: number,
  e: Extract<EntityStep, EntityData>,
  old?: Part,
): Part {
  let id = e.entity === 'add' ? e.id : old!.id
  const nbt: any = { ...old?.nbt, Motion: [...e.motion], Rotation: [...e.rotation] }
  if (!old && version && version < 4080 && /_(boat|raft)$/.test(id)) {
    nbt.Type = simple(id).replace(/_(chest_)?(boat|raft)$/, '')
    id = 'minecraft:' + (id.includes('_chest_') ? 'chest_boat' : 'boat')
  }
  if (!old && containers.test(simple(id))) nbt.Items = []
  if (!old && id === 'minecraft:hopper_minecart') nbt.Enabled = 1
  for (const [name, v] of Object.entries(e.flags ?? {})) {
    if (name !== 'NoGravity' && id !== 'minecraft:armor_stand') throw Error('仅盔甲架可设置此属性')
    nbt[name] = Number(v)
  }
  if (e.item) {
    if (id !== 'minecraft:item') throw Error('仅掉落物可指定物品')
    const { id: itemId, count } = e.item
    const data = nbt.Item?.id === itemId ? { ...nbt.Item } : { id: itemId }
    if (
      count > capacity({ id: itemId, count, slot: 0, data }) &&
      count !== (data.count ?? data.Count)
    )
      throw Error('数量超过堆叠上限')
    data['Count' in data ? 'Count' : 'count'] = count
    nbt.Item = data
  }
  if (id === 'minecraft:item' && !nbt.Item?.id) throw Error('请选择掉落物')
  nbt.id = id
  return {
    kind: 'entity',
    id,
    pos: [...e.pos],
    state: {},
    region: old?.region ?? '编辑',
    nbt,
    items: inventory(nbt),
    editKey: key,
  }
}

export function dropPoint(id: string, at: Vec, target?: Part): Vec {
  if (id.endsWith('minecart') && target?.kind === 'block') {
    const cell = { pos: target.pos, state: target.state, id: simple(target.id) }
    if (track(cell)) {
      const [x, y, z] = cell.pos
      const pos: Vec = [x + 0.5, y, z + 0.5]
      pos[1] = elevation(cell, pos)
      return pos
    }
  }
  return [at[0] + 0.5, at[1] + (id === 'minecraft:item' ? 0.125 : 0), at[2] + 0.5]
}
