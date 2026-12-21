import { identical, overlapMessage, type Resolution } from './overlap.ts'
import { transformEntity } from './entity-transform.ts'
import { buildEntity, validateEntity, type EntityStep } from './entity-edit.ts'
import { requireEditingSize } from './limits.ts'
import { capacity, known, slotCount } from './inspection.ts'
import { inventory, simple, type Part, type Scene, type Props, type Vec } from './litematic.ts'
import { containers } from './models.ts'
import { mechanics, songOf } from './vanilla.ts'
import { crafterState } from './crafter.ts'

import { sample, validPosition, type Brush } from './brush.ts'
export { rotate, sample, validPosition, type Brush } from './brush.ts'
import {
  inside,
  insideEntity,
  transformedBounds,
  destination,
  transform,
  type AreaStep,
} from './selection.ts'
export type StockEdit = { slot: number; id?: string; count?: number; disabled?: boolean }
export type Edit = { pos: Vec; block?: Brush; stock?: StockEdit; source?: Vec }
export type Batch = { batch: Edit[]; snapshot?: number }
export type Step = Edit | Batch | EntityStep | AreaStep | Resolution
export type Draft = { base: Scene; past: Step[]; future: Step[] }
export type Command = Step | 'undo' | 'redo'

export function history(draft: Draft, cmd: Command): Draft {
  const { base, past, future } = draft
  if (cmd === 'undo')
    return past.length
      ? { base, past: past.slice(0, -1), future: [...future, past.at(-1)!] }
      : draft
  if (cmd === 'redo')
    return future.length
      ? { base, past: [...past, future.at(-1)!], future: future.slice(0, -1) }
      : draft
  return { base, past: [...past, cmd], future: [] }
}

const brush = (id: string, state: Props = {}): Brush => ({ id: 'minecraft:' + id, state })
const face = { facing: 'north' },
  off = { powered: 'false' }
export const palette = [
  brush('stone'),
  brush('redstone_wire', { east: 'side', west: 'side', north: 'side', south: 'side', power: '0' }),
  brush('lever', { face: 'floor', ...face, ...off }),
  brush('repeater', { ...face, ...off, delay: '1', locked: 'false' }),
  brush('comparator', { ...face, ...off, mode: 'compare' }),
  brush('observer', { ...face, ...off }),
  brush('sticky_piston', { ...face, extended: 'false' }),
  brush('redstone_block'),
  brush('redstone_lamp', { lit: 'false' }),
  brush('redstone_torch', { lit: 'true' }),
  brush('stone_button', { face: 'floor', ...face, ...off }),
  brush('piston', { ...face, extended: 'false' }),
  brush('slime_block'),
  brush('honey_block'),
  brush('glass'),
  brush('obsidian'),
  brush('oak_pressure_plate', off),
  brush('stone_pressure_plate', off),
  brush('rail', { shape: 'east_west', waterlogged: 'false' }),
  ...['powered_rail', 'detector_rail', 'activator_rail'].map((id) =>
    brush(id, { shape: 'east_west', waterlogged: 'false', ...off }),
  ),
  brush('hopper', { facing: 'down', enabled: 'true' }),
  brush('barrel', { ...face, open: 'false' }),
  brush('dropper', { ...face, triggered: 'false' }),
  brush('dispenser', { ...face, triggered: 'false' }),
  brush('crafter', { orientation: 'north_up', triggered: 'false', crafting: 'false' }),
  brush('tnt', { unstable: 'false' }),
  brush('chest', { ...face, type: 'single', waterlogged: 'false' }),
  brush('trapped_chest', { ...face, type: 'single', waterlogged: 'false' }),
  brush('furnace', { ...face, lit: 'false' }),
  brush('blast_furnace', { ...face, lit: 'false' }),
  brush('smoker', { ...face, lit: 'false' }),
  brush('jukebox', { has_record: 'false' }),
  brush('shulker_box', { facing: 'up' }),
  brush('target', { power: '0' }),
  brush('daylight_detector', { power: '0', inverted: 'false' }),
  brush('note_block', { instrument: 'harp', note: '0', ...off }),
  brush('redstone_wall_torch', { ...face, lit: 'true' }),
  brush('tripwire_hook', { ...face, ...off, attached: 'false' }),
  brush('oak_trapdoor', { ...face, open: 'false', half: 'bottom', waterlogged: 'false', ...off }),
  brush('oak_fence_gate', { ...face, open: 'false', in_wall: 'false', ...off }),
  brush('water', { level: '0' }),
  ...[
    'sea_lantern',
    'iron_block',
    'gold_block',
    'stone_bricks',
    'white_concrete',
    'dirt',
    'cobblestone',
    'oak_planks',
    'soul_sand',
    'smooth_quartz',
    'ice',
    'packed_ice',
    'blue_ice',
    'sand',
    'gravel',
    'clay',
    'magma_block',
    'soul_soil',
    'end_stone',
    'deepslate',
    'netherrack',
    'bricks',
    'quartz_block',
    'polished_andesite',
    'copper_block',
    'emerald_block',
    'iron_ore',
    'diamond_block',
    'netherite_block',
    'red_concrete',
    'blue_concrete',
    'lime_concrete',
    'black_concrete',
    'white_wool',
    'red_wool',
    'blue_wool',
    'yellow_wool',
    'white_stained_glass',
    'tinted_glass',
    'crafting_table',
    'glowstone',
    'sponge',
  ].map((id) => brush(id)),
  brush('oak_log', { axis: 'y' }),
  brush('composter', { level: '0' }),
  brush('lava', { level: '0' }),
  brush('oak_leaves', { distance: '7', persistent: 'true', waterlogged: 'false' }),
  brush('scaffolding', { distance: '0', bottom: 'false', waterlogged: 'false' }),
  brush('bell', { attachment: 'floor', facing: 'north', ...off }),
]
const idPattern = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/
export function editableStock(part: Part) {
  if (part.id === 'minecraft:jukebox')
    return known(part) && part.items.length <= 1 && !part.nbt?.LootTable && !part.nbt?.loot_table
  return (
    containers.test(simple(part.id)) &&
    known(part) &&
    !part.nbt.LootTable &&
    !part.nbt.loot_table &&
    Array.isArray(part.nbt.Items ?? part.nbt.items) &&
    (part.nbt.Items ?? part.nbt.items).length === part.items.length &&
    new Set(part.items.map((i) => i.slot)).size === part.items.length &&
    part.items.every(
      (i) => Number.isInteger(i.slot) && i.slot >= 0 && i.slot < slotCount(simple(part.id)),
    )
  )
}
export function stackLimit(id: string, part?: Part, slot?: number) {
  const old = part?.items.find((i) => i.slot === slot && i.id === id)
  return capacity(old ?? { id, count: 1, slot: 0, data: {} })
}
function setStock(part: Part | undefined, edit: StockEdit, version = part?.dataVersion): Part {
  if (!part || !editableStock(part) || edit.slot >= slotCount(simple(part.id)))
    throw Error('此容器或槽位无法编辑')
  const { slot, id, count } = edit
  if (edit.disabled !== undefined) {
    const state = part.id === 'minecraft:crafter' && crafterState(part)
    if (
      !state ||
      part.items.some((it) => it.slot === slot) ||
      id !== undefined ||
      count !== undefined
    )
      throw Error('只能启用或禁用合成器的空槽')
    const disabled = new Set(state.disabled)
    if (edit.disabled) disabled.add(slot)
    else disabled.delete(slot)
    const { DisabledSlots, ...rest } = part.nbt
    return {
      ...part,
      nbt: { ...rest, disabled_slots: new Int32Array([...disabled].sort((a, b) => a - b)) },
    }
  }
  if (id && part.id === 'minecraft:crafter' && crafterState(part)?.disabled.includes(slot))
    throw Error('请先启用合成器槽位')
  if (id && count! > stackLimit(id, part, slot)) throw Error('数量超过堆叠上限')
  const old = part.items.find((i) => i.slot === slot)
  if (part.id === 'minecraft:jukebox') {
    const nbt = { ...part.nbt }
    if (id) {
      const data = old?.id === id ? old.data : { id, count: 1 }
      const record = { slot: 0, id, count: 1, data }
      if (count !== 1 || !songOf(record, mechanics(version)))
        throw Error('请选择此版本支持的一张唱片')
      nbt.RecordItem = data
    } else delete nbt.RecordItem
    for (const key of [
      'ticks_since_song_started',
      'playlist_position',
      'IsPlaying',
      'TickCount',
      'RecordStartTick',
    ])
      delete nbt[key]
    return {
      ...part,
      dataVersion: version,
      state: { ...part.state, has_record: String(!!id) },
      nbt,
      items: id ? inventory({ Items: [nbt.RecordItem] }) : [],
    }
  }
  // Entries without an explicit slot must not slide left when another slot is cleared.
  const list = part.items
    .filter((i) => i.slot !== slot)
    .map((i) => (i.data.Slot == null && i.data.slot == null ? { ...i.data, Slot: i.slot } : i.data))
  if (id) {
    const data = old?.id === id ? { ...old.data } : { id }
    data['slot' in data ? 'slot' : 'Slot'] = slot
    data['Count' in data && !('count' in data) ? 'Count' : 'count'] = count
    list.push(data)
    list.sort((a, b) => (a.Slot ?? a.slot) - (b.Slot ?? b.slot))
  }
  const nbt = { ...part.nbt, [part.nbt.Items !== undefined ? 'Items' : 'items']: list }
  return { ...part, nbt, items: inventory(nbt) }
}
export function validateEdits(edits: Step[], start = 0) {
  if (!Array.isArray(edits)) throw Error('编辑记录无效')
  for (const [i, step] of edits.entries()) {
    if (!step || typeof step !== 'object') throw Error('编辑记录无效')
    if ('op' in step) {
      if (step.op === 'deduplicate') {
        if (Object.keys(step).length !== 1) throw Error('分区合并记录无效')
      } else if (step.op === 'resolve') {
        if (
          !validPosition(step.pos) ||
          typeof step.keep !== 'string' ||
          step.keep.length > 65535 ||
          Object.keys(step).some((k) => !['op', 'pos', 'keep'].includes(k))
        )
          throw Error('分区选择记录无效')
      } else validateArea(step, start + i)
      continue
    }
    if ('entity' in step) {
      validateEntity(step)
      if (step.entity === 'stock') validateCell({ pos: [0, 0, 0], stock: step.stock }, false)
      continue
    }
    if (!('batch' in step)) {
      validateCell(step, false)
      continue
    }
    if (
      !Array.isArray(step.batch) ||
      !step.batch.length ||
      step.batch.length > 160000 ||
      Object.keys(step).some((k) => k !== 'batch' && k !== 'snapshot') ||
      (step.snapshot !== undefined &&
        (!Number.isInteger(step.snapshot) || step.snapshot < 0 || step.snapshot > start + i))
    )
      throw Error('批量编辑记录无效')
    for (const e of step.batch) validateCell(e, step.snapshot !== undefined)
  }
}
function validateArea(s: AreaStep, at: number) {
  const common = ['op', 'min', 'max']
  if (!validPosition(s.min) || !validPosition(s.max) || s.min.some((v, k) => v > s.max[k]))
    throw Error('选区坐标无效')
  if (s.op === 'replace') {
    if (
      Object.keys(s).some((k) => ![...common, 'block', 'filter'].includes(k)) ||
      typeof s.filter !== 'string' ||
      s.filter.length > 1024 ||
      (s.filter !== '' && !idPattern.test(s.filter)) ||
      !s.block
    )
      throw Error('选区替换记录无效')
    validateCell({ pos: s.min, block: s.block }, false)
    return
  }
  const fields = [...common, 'to', 'turns', 'mirror', 'overwrite', 'entities']
  if (s.op === 'move') {
    fields.push('order')
    if (s.order !== undefined && s.order !== 'source') throw Error('移动顺序无效')
  }
  if (s.op === 'copy') {
    fields.push('snapshot')
    if (!Number.isInteger(s.snapshot) || s.snapshot < 0 || s.snapshot > at)
      throw Error('复制历史位置无效')
  }
  if (
    (s.op !== 'copy' && s.op !== 'move') ||
    Object.keys(s).some((k) => !fields.includes(k)) ||
    typeof s.overwrite !== 'boolean' ||
    (s.entities !== undefined && typeof s.entities !== 'boolean') ||
    !['none', 'x', 'z'].includes(s.mirror) ||
    !Number.isInteger(s.turns) ||
    s.turns < 0 ||
    s.turns > 3
  )
    throw Error('选区变换记录无效')
  if (!validPosition(s.to) || !validPosition(transformedBounds(s, s.to, s).max))
    throw Error('目标坐标超出范围')
}
function validateCell(e: Edit, copy: boolean) {
  if (e?.source !== undefined && (!copy || !e.block || !validPosition(e.source)))
    throw Error('复制来源无效')
  if (
    !e ||
    !validPosition(e.pos) ||
    Object.keys(e).some((k) => !['pos', 'block', 'stock', 'source'].includes(k))
  )
    throw Error('编辑坐标无效')
  if (e.stock !== undefined) {
    const s = e.stock
    if (
      e.block !== undefined ||
      !s ||
      !Number.isInteger(s.slot) ||
      s.slot < 0 ||
      s.slot >= 27 ||
      Object.keys(s).some((k) => !['slot', 'id', 'count', 'disabled'].includes(k)) ||
      (s.disabled !== undefined &&
        (typeof s.disabled !== 'boolean' || s.id !== undefined || s.slot >= 9)) ||
      (s.id === undefined
        ? s.count !== undefined
        : typeof s.id !== 'string' ||
          !idPattern.test(s.id) ||
          s.id.length > 1024 ||
          s.id.includes('..') ||
          s.id === 'minecraft:air' ||
          !Number.isInteger(s.count) ||
          s.count! < 1 ||
          s.count! > 99)
    )
      throw Error('容器编辑记录无效')
    return
  }
  if (e.block === undefined) return
  const b = e.block
  if (
    !b ||
    Object.keys(b).some((k) => !['id', 'state'].includes(k)) ||
    typeof b.id !== 'string' ||
    b.id.length > 1024 ||
    !idPattern.test(b.id) ||
    b.id.includes('..') ||
    !b.state ||
    typeof b.state !== 'object' ||
    Array.isArray(b.state) ||
    Object.entries(b.state).some(
      ([k, v]) => !/^[a-z][a-z0-9_]*$/.test(k) || typeof v !== 'string' || v.length > 1024,
    )
  )
    throw Error('编辑方块无效')
}
function newBlock(pos: Vec, block: Brush, old?: Part, src?: Part): Part {
  const next: Part = {
    ...sample(block),
    kind: 'block',
    pos,
    region: old?.region ?? '编辑',
    items: [],
    nbt:
      block.id === 'minecraft:jukebox'
        ? {}
        : containers.test(simple(block.id))
          ? { Items: [] }
          : undefined,
  }
  if (src) {
    next.items = src.items
    next.nbt = src.nbt
    if (src.nbt && ['x', 'y', 'z'].some((k) => Object.hasOwn(src.nbt, k)))
      next.nbt = { ...src.nbt, x: pos[0], y: pos[1], z: pos[2] }
  } else if (old?.id === block.id) {
    next.items = old.items
    next.nbt = old.nbt
  }
  if (block.id === 'minecraft:jukebox')
    next.state = { ...next.state, has_record: String(next.items.length !== 0) }
  return next
}
function bounds(base: Scene, parts: Part[]) {
  const min: Vec = [...base.min],
    max: Vec = [...base.max]
  for (const p of parts)
    if (p.kind === 'block' || p.editKey !== undefined)
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], Math.floor(p.pos[i]))
        max[i] = Math.max(max[i], Math.floor(p.pos[i]))
      }
  return { min, max }
}

// Keep original indices for replacements. Append new cells in edit order so
// replayed inputs still address the same cells, including across deletions.
export function edited(base: Scene, edits: Step[]): Scene {
  requireEditingSize(base.parts.length)
  if (!edits.length) return base
  validateEdits(edits)
  // Stable slots preserve entity keys and iteration order. Deleting a slot also
  // releases it, even after many disjoint translations of a large selection.
  const parts = new Map<number, Part>(),
    index = new Map<string, number>()
  let nextSlot = base.parts.length
  const overlaps = new Map<string, number[]>()
  // Negative keys near zero identify single additions by history position.
  // Give each pasted entity a stable key in a distinct range.
  let copyKey = -2147483648
  base.parts.forEach((p, i) => {
    parts.set(i, p)
    if (p.kind === 'block') {
      const key = p.pos.join()
      const previous = index.get(key)
      if (previous === undefined) index.set(key, i)
      else {
        if (previous !== -1) overlaps.set(key, [previous])
        overlaps.get(key)!.push(i)
        index.set(key, -1)
      }
    }
  })
  function resolve(step: Resolution) {
    let changed = false
    const target = step.op === 'resolve' ? step.pos.join() : undefined
    for (const key of target === undefined ? overlaps.keys() : [target]) {
      const slots = overlaps.get(key)
      if (!slots) continue
      const group = slots.map((i) => parts.get(i)!)
      if (step.op === 'deduplicate' && !identical(group)) continue
      const chosen =
        step.op === 'deduplicate'
          ? [slots[0]]
          : slots.filter((i) => parts.get(i)!.region === step.keep)
      if (chosen.length !== 1) throw Error('找不到唯一的来源区域，请重新选择')
      for (const i of slots) if (i !== chosen[0]) parts.delete(i)
      index.set(key, chosen[0])
      overlaps.delete(key)
      changed = true
    }
    if (!changed)
      throw Error(step.op === 'resolve' ? '此处没有重叠方块' : '没有可以安全合并的重复方块')
  }
  const additions = new Map<number, number>()
  const captures = new Map<number, Edit[]>()
  const originals = new Map<Edit, Part>()
  const copies = new Map<number, AreaStep[]>()
  const snapshots = new Map<AreaStep, Part[]>()
  for (const [order, step] of edits.entries()) {
    if ('batch' in step && step.snapshot !== undefined) {
      if (!captures.has(step.snapshot)) captures.set(step.snapshot, [])
      for (const e of step.batch) if (e.source) captures.get(step.snapshot)!.push(e)
    } else if ('op' in step && step.op === 'copy' && step.snapshot !== order) {
      if (!copies.has(step.snapshot)) copies.set(step.snapshot, [])
      copies.get(step.snapshot)!.push(step)
    }
  }
  function collect(s: AreaStep) {
    const selected: Part[] = []
    for (const p of parts.values()) {
      if (p.kind === 'entity') {
        if (s.op !== 'replace' && s.entities && insideEntity(s, p.pos)) selected.push(p)
        continue
      }
      if (!inside(s, p.pos) || (s.op === 'replace' && s.filter && p.id !== s.filter)) continue
      if (index.get(p.pos.join()) === -1) throw Error(overlapMessage(p.pos.join()))
      selected.push(p)
    }
    if (!selected.length)
      throw Error(
        s.op !== 'replace' && s.entities ? '选区内没有匹配的方块或实体' : '选区内没有匹配的方块',
      )
    return selected
  }
  function applyArea(s: AreaStep) {
    // All reads use the original objects. Never clear an overlapping source
    // before its contents have been read, even for a one-cell translation.
    const selected = snapshots.get(s) ?? collect(s)
    snapshots.delete(s)
    if (s.op === 'replace') {
      for (const p of selected) parts.set(index.get(p.pos.join())!, newBlock(p.pos, s.block, p))
      return
    }
    const moving = selected.filter((p) => p.kind === 'entity')
    const blocks = moving.length ? selected.filter((p) => p.kind === 'block') : selected
    const legacyDestinations = s.op === 'move' && !s.order ? new Set<string>() : undefined
    let collisions = 0
    for (const p of blocks) {
      const pos = destination(s, p.pos, s.to, s),
        key = pos.join()
      const i = index.get(key)
      if (i === -1) throw Error(overlapMessage(key))
      if (i !== undefined && !(s.op === 'move' && inside(s, pos))) collisions++
      legacyDestinations?.add(key)
    }
    if (collisions && !s.overwrite)
      throw Error('目标有 ' + collisions + ' 格被占用，请移动落点或允许覆盖')
    // A move can temporarily touch twice the part budget. Check the final
    // occupancy before writing the first destination.
    requireEditingSize(parts.size + (s.op === 'copy' ? selected.length : 0) - collisions)
    if (moving.length) {
      if (s.op === 'copy') {
        for (const p of moving) {
          const key = copyKey--
          additions.set(key, nextSlot)
          parts.set(nextSlot++, transformEntity(p, s, key))
        }
      } else {
        const targets = new Set(moving)
        for (const [slot, p] of parts)
          if (targets.has(p)) parts.set(slot, transformEntity(p, s, p.editKey ?? slot))
      }
    }
    // Keep a moved block in its source slot, including during overlapping
    // shifts. Reusing a destination slot can reorder initial ticks and TEs
    // even if the world origin exactly compensates for the translation.
    if (s.op === 'move' && s.order === 'source') {
      const slots = blocks.map((p) => {
        const key = p.pos.join()
        const slot = index.get(key)!
        index.delete(key)
        return slot
      })
      for (const [n, p] of blocks.entries()) {
        const pos = destination(s, p.pos, s.to, s),
          key = pos.join()
        const displaced = index.get(key)
        if (displaced !== undefined) parts.delete(displaced)
        index.set(key, slots[n])
        parts.set(slots[n], newBlock(pos, transform(p, s), p, p))
      }
      return
    }
    // RC5 recordings refer to indices produced by the previous placement order.
    if (legacyDestinations) {
      for (const p of blocks) {
        const key = p.pos.join()
        if (!legacyDestinations.has(key)) {
          parts.delete(index.get(key)!)
          index.delete(key)
        }
      }
    }
    for (const p of blocks) {
      const pos = destination(s, p.pos, s.to, s),
        key = pos.join(),
        i = index.get(key)
      const next = newBlock(pos, transform(p, s), i === undefined ? undefined : parts.get(i), p)
      if (i === undefined) {
        index.set(key, nextSlot)
        parts.set(nextSlot++, next)
      } else parts.set(i, next)
    }
  }
  for (const [order, step] of edits.entries()) {
    const copiesHere = copies.get(order)
    if (copiesHere) {
      // Many pastes can reference the same clipboard at one history prefix.
      const shared = new Map<string, Part[]>()
      for (const op of copiesHere) {
        const key = op.min.join() + ':' + op.max.join() + ':' + !!(op.op === 'copy' && op.entities)
        const snapshot = shared.get(key) ?? collect(op)
        shared.set(key, snapshot)
        snapshots.set(op, snapshot)
      }
    }
    for (const e of captures.get(order) ?? []) {
      const src = parts.get(index.get(e.source!.join()) ?? -1)
      if (!src || src.id !== e.block?.id) throw Error('复制来源不存在或有重叠区域')
      originals.set(e, src)
    }
    if ('op' in step) {
      if (step.op === 'resolve' || step.op === 'deduplicate') resolve(step)
      else applyArea(step)
      continue
    }
    if ('entity' in step) {
      if (step.entity === 'add') {
        const key = -order - 1
        additions.set(key, nextSlot)
        parts.set(nextSlot++, buildEntity(base.version, key, step))
        requireEditingSize(parts.size)
      } else {
        const i =
          step.key < 0
            ? additions.get(step.key)
            : step.key < base.parts.length
              ? step.key
              : undefined
        const part = i === undefined ? undefined : parts.get(i)
        if (i === undefined || part?.kind !== 'entity') throw Error('未找到要编辑的实体')
        if (step.entity === 'remove') {
          parts.delete(i)
        } else if (step.entity === 'stock')
          parts.set(i, { ...setStock(part, step.stock), editKey: step.key })
        else parts.set(i, buildEntity(base.version, step.key, step, part))
      }
      continue
    }
    for (const e of 'batch' in step ? step.batch : [step]) {
      const { pos, block, stock } = e
      const key = pos.join(),
        i = index.get(key)
      if (i === -1) throw Error(overlapMessage(key))
      if (stock) {
        if (i === undefined) throw Error('未找到容器')
        parts.set(i, setStock(parts.get(i), stock, base.version))
        continue
      }
      if (!block) {
        if (i !== undefined) {
          parts.delete(i)
          index.delete(key)
        }
        continue
      }
      const old = i === undefined ? undefined : parts.get(i)
      const next = newBlock(pos, block, old, originals.get(e))
      if (i === undefined) {
        index.set(key, nextSlot)
        parts.set(nextSlot++, next)
      } else parts.set(i, next)
    }
    requireEditingSize(parts.size)
  }
  const visible = [...parts.values()]
  requireEditingSize(visible.length)
  return { ...base, ...bounds(base, visible), parts: visible }
}

// Own one coordinate lookup per active editable scene. Never mutate saved parts.
// The index is transferred only after a whole edit succeeds. Old scenes can
// always reconstruct it from their immutable parts.
type BlockIndex = { cells: Map<string, Part>; ambiguous: Map<string, Part[]> }
const lookups = new WeakMap<Part[], BlockIndex>()
function lookup(parts: Part[]) {
  let index = lookups.get(parts)
  if (!index) {
    index = { cells: new Map(), ambiguous: new Map() }
    for (const p of parts)
      if (p.kind === 'block') {
        const key = p.pos.join()
        const first = index.cells.get(key)
        if (first) {
          if (!index.ambiguous.has(key)) index.ambiguous.set(key, [first])
          index.ambiguous.get(key)!.push(p)
        }
        index.cells.set(key, p)
      }
    lookups.set(parts, index)
  }
  return index
}
export function overlappingBlocks(parts: Part[]) {
  return lookup(parts).ambiguous
}
export function editBlocks(parts: Part[]) {
  return lookup(parts).cells
}
type Change = { at: number; before?: Part; after?: Part }
type LocalUndo = { step: Step; changes: Change[]; min: Vec; max: Vec; parent?: LocalUndo }
const undos = new WeakMap<Part[], LocalUndo>()
export type EditDelta = { from: WeakRef<Part[]>; removed: Part[]; added: Part[] }
const deltas = new WeakMap<Part[], EditDelta>()
export function editDelta(parts: Part[], from?: Part[]) {
  const delta = deltas.get(parts)
  return from && delta?.from.deref() === from ? delta : undefined
}
function localScene(
  current: Scene,
  parts: Part[],
  changed: Change[],
  limits: { min: Vec; max: Vec },
  undo?: LocalUndo,
): Scene {
  requireEditingSize(parts.length)
  const index = lookup(current.parts)
  const removed: Part[] = [],
    added: Part[] = []
  // Multiple writes in a single stroke may target one position. Only publish
  // the initial and final objects to the renderer.
  const first = new Map<string, Part | undefined>()
  for (const c of changed) {
    const key = (c.before ?? c.after)!.pos.join()
    if (!first.has(key)) first.set(key, c.before)
    if (c.after) index.cells.set(key, c.after)
    else index.cells.delete(key)
  }
  for (const [key, p] of first) {
    const next = index.cells.get(key)
    if (p === next) continue
    if (p) removed.push(p)
    if (next) added.push(next)
  }
  lookups.delete(current.parts)
  lookups.set(parts, index)
  if (undo) undos.set(parts, undo)
  deltas.set(parts, { from: new WeakRef(current.parts), removed, added })
  return { ...current, parts, min: limits.min, max: limits.max }
}

// Store inverse patches for ordinary edits, including assisted rail and redstone
// updates. The replay path remains authoritative for snapshots and entity keys.
export function applyDraft(current: Scene, previous: Draft, next: Draft): Scene {
  if (previous.base !== next.base) return edited(next.base, next.past)
  const last = previous.past.at(-1),
    step = next.past.at(-1)
  const undo = undos.get(current.parts)
  const samePrefix = (n: number) => {
    for (let i = 0; i < n; i++) if (previous.past[i] !== next.past[i]) return false
    return true
  }
  if (
    undo &&
    undo.step === last &&
    previous.past.length === next.past.length + 1 &&
    samePrefix(next.past.length)
  ) {
    const parts = current.parts.slice(),
      reverse: Change[] = []
    for (let i = undo.changes.length - 1; i >= 0; i--) {
      const { at, before, after } = undo.changes[i]
      if (before && after) parts[at] = before
      else if (before) parts.splice(at, 0, before)
      else parts.splice(at, 1)
      reverse.push({ at, before: after, after: before })
    }
    return localScene(current, parts, reverse, undo, undo.parent)
  }
  if (!step || 'entity' in step || ('batch' in step && step.snapshot !== undefined))
    return edited(next.base, next.past)
  const append = next.past.length === previous.past.length + 1 && samePrefix(previous.past.length)
  if ('op' in step) {
    // Only replay against the original slots when moving or creating entities.
    if (step.op === 'resolve' || step.op === 'deduplicate' || ('entities' in step && step.entities))
      return edited(next.base, next.past)
    if (append && (step.op !== 'copy' || step.snapshot === previous.past.length)) {
      const op = step.op === 'copy' ? { ...step, snapshot: 0 } : step
      return edited({ ...next.base, parts: current.parts }, [op])
    }
    return edited(next.base, next.past)
  }
  let edits = 'batch' in step ? step.batch : [step]
  if (!append) {
    if (
      !last ||
      'entity' in last ||
      'op' in last ||
      !('batch' in step) ||
      ('batch' in last && last.snapshot !== undefined) ||
      next.past.length !== previous.past.length ||
      !samePrefix(next.past.length - 1)
    )
      return edited(next.base, next.past)
    const prefix = 'batch' in last ? last.batch : [last]
    if (prefix.length >= edits.length || !prefix.every((v, i) => edits[i] === v))
      return edited(next.base, next.past)
    edits = edits.slice(prefix.length)
  }
  validateEdits([step], next.past.length - 1)
  if (edits.length > 64) return edited(next.base, next.past)
  const index = lookup(current.parts),
    changes: Change[] = [],
    pending = new Map<string, Part | undefined>()
  const parts = current.parts.slice()
  let shrink = false
  const min: Vec = [...current.min],
    max: Vec = [...current.max]
  for (const e of edits) {
    const key = e.pos.join()
    if (index.ambiguous.has(key)) throw Error(overlapMessage(key))
    const before = pending.has(key) ? pending.get(key) : index.cells.get(key)
    const after = e.stock
      ? setStock(before, e.stock, current.version)
      : e.block
        ? newBlock(e.pos, e.block, before)
        : undefined
    if (!before && !after) continue
    const at = before ? parts.indexOf(before) : parts.length
    if (at < 0) throw Error('编辑目标已变化，请重试')
    if (after) {
      parts[at] = after
      if (!before)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], e.pos[k])
          max[k] = Math.max(max[k], e.pos[k])
        }
    } else {
      parts.splice(at, 1)
      if (
        e.pos.some(
          (v, i) =>
            (v === min[i] && v < next.base.min[i]) || (v === max[i] && v > next.base.max[i]),
        )
      )
        shrink = true
    }
    pending.set(key, after)
    changes.push({ at, before, after })
  }
  const inverse = append
    ? { step, changes, min: current.min, max: current.max, parent: undo }
    : undo && undo.step === last
      ? { ...undo, step, changes: undo.changes.concat(changes) }
      : undefined
  return localScene(
    current,
    parts,
    changes,
    shrink ? bounds(next.base, parts) : { min, max },
    inverse,
  )
}

const lengths = new WeakMap<Step, number>()
export function editBytes(steps: Step[]) {
  if (!steps.length) return 0
  let bytes = steps.length + 1
  for (const step of steps) {
    let size = lengths.get(step)
    if (size === undefined) {
      size = new TextEncoder().encode(JSON.stringify(step)).length
      lengths.set(step, size)
    }
    bytes += size
  }
  return bytes
}
