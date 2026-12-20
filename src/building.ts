import { assisted } from './assist.ts'
import { validPosition, type Batch, type Brush, type Draft, type Edit } from './editing.ts'
import { simple, type Part, type Vec } from './litematic.ts'
import { isStorage } from './models.ts'
import { shift } from './pistons.ts'
import { isRail } from './water.ts'

type Blocks = Pick<Map<string, Part>, 'get'>
type Use = { label: string; edit?: Edit | Batch }
const horizontal = ['north', 'east', 'south', 'west']
// Only change durable initial states. Pulses and scheduled updates belong to simulation.
export function useBlock(p: Part, blocks: Blocks): Use | undefined {
  if (p.kind !== 'block' || !p.id.startsWith('minecraft:')) return
  const id = simple(p.id),
    s = p.state
  const patch = (props: Brush['state'], target = p): Edit => ({
    pos: target.pos,
    block: { id: target.id, state: { ...target.state, ...props } },
  })
  if (id === 'repeater') {
    const delay = /^[1-4]$/.test(s.delay) ? (Number(s.delay) % 4) + 1 : 2
    return {
      label: '延迟 ' + (s.delay ?? 1) + ' → ' + delay + ' 档',
      edit: patch({ delay: String(delay) }),
    }
  }
  if (id === 'comparator') {
    const subtract = s.mode !== 'subtract'
    return {
      label: subtract ? '切换为相减' : '切换为比较',
      edit: patch({ mode: subtract ? 'subtract' : 'compare' }),
    }
  }
  if (id === 'lever')
    return {
      label: s.powered === 'true' ? '关闭拉杆' : '打开拉杆',
      edit: patch({ powered: String(s.powered !== 'true') }),
    }
  if (id === 'note_block') {
    const note = ((Number(s.note) || 0) + 1) % 25
    return { label: '音高 ' + note, edit: patch({ note: String(note) }) }
  }
  if (id === 'daylight_detector')
    return {
      label: s.inverted === 'true' ? '切换为日光检测' : '切换为月光检测',
      edit: patch({ inverted: String(s.inverted !== 'true') }),
    }
  if (id === 'redstone_wire') {
    const dot = horizontal.every((key) => s[key] === 'none')
    if (!dot && !horizontal.every((key) => s[key] === 'side')) return
    for (let i = 0; i < 4; i++) {
      const side = shift(p.pos, i)
      if (
        [side, shift(side, 4), shift(side, 5)].some(
          (at) => blocks.get(at.join())?.id === 'minecraft:redstone_wire',
        )
      )
        return
    }
    return {
      label: dot ? '切换为十字' : '切换为点状',
      edit: patch(Object.fromEntries(horizontal.map((key) => [key, dot ? 'side' : 'none']))),
    }
  }
  if (/_(?:fence_gate|trapdoor|door)$/.test(id) && id !== 'iron_door' && id !== 'iron_trapdoor') {
    const open = String(s.open !== 'true')
    const edit = patch({ open }),
      label = open === 'true' ? '打开' : '关闭'
    if (id.endsWith('_door')) {
      const other = blocks.get(shift(p.pos, s.half === 'upper' ? 5 : 4).join())
      if (other?.id === p.id && other.state.half !== s.half)
        return { label, edit: { batch: [edit, patch({ open }, other)] } }
    }
    return { label, edit }
  }
  if (isStorage(p)) return { label: '查看容器库存' }
  if (id.endsWith('_button')) return { label: '查看按钮状态' }
}

export function previewPart(pos: Vec, brush: Brush): Part {
  return {
    kind: 'block',
    id: brush.id,
    state: brush.state,
    pos,
    items: [],
    region: '编辑',
    nbt: undefined,
  }
}
export type Plan = { error: string } | { parts: Part[]; edit: Edit | Batch; axis?: number }
export const maxLine = 256
// Both the translucent model and the committed edits use this plan. Temporary
// writes let rails and dust see earlier cells without copying the projection.
export function planBuild(
  blocks: Blocks,
  brush: Brush,
  end: Vec,
  options: {
    start?: Vec
    assist: boolean
    manual: boolean
    gridY?: number
  },
): Plan {
  const { start, assist, manual, gridY } = options
  const first = start ?? end
  const diff = end.map((v, i) => v - first[i])
  const axis = diff.reduce((a, v, i) => (Math.abs(v) > Math.abs(diff[a]) ? i : a), 0)
  const count = Math.abs(diff[axis]) + 1
  if (count > maxLine) return { error: '直线最多 ' + maxLine + ' 格' }
  const id = simple(brush.id)
  const track = isRail(id)
  const flat = track || /^(?:repeater|comparator|redstone_wire|.*_pressure_plate)$/.test(id)
  if (flat && count > 1 && axis === 1) return { error: '此元件需要水平铺设' }
  if (track && count > 1 && !manual)
    brush = { ...brush, state: { ...brush.state, shape: axis === 0 ? 'east_west' : 'north_south' } }
  if (id === 'redstone_wire' && count > 1 && !manual && !assist) {
    const east = axis === 0 ? 'side' : 'none',
      north = axis === 2 ? 'side' : 'none'
    brush = { ...brush, state: { ...brush.state, east, west: east, north, south: north } }
  }
  const writes = new Map<string, Edit>()
  const added = new Map<string, Part>()
  const view = { get: (key: string) => added.get(key) ?? blocks.get(key) }
  const keys: string[] = []
  for (let i = 0; i < count; i++) {
    const pos: Vec = [...first]
    pos[axis] += i * Math.sign(diff[axis])
    if (!validPosition(pos)) return { error: '超出坐标范围' }
    const key = pos.join()
    if (blocks.get(key)) return { error: '目标格已占用 · ' + pos.join(', ') }
    if (flat) {
      const base = view.get(shift(pos, 5).join())
      if (
        (!base && pos[1] !== gridY) ||
        (base &&
          /^(?:repeater|comparator|redstone_wire|(?:.*_)?rail|.*_pressure_plate|lever|.*_button|.*_torch|water|lava)$/.test(
            simple(base.id),
          ))
      )
        return { error: '缺少支撑 · ' + pos.join(', ') + '，可用坐标放置' }
    }
    const step = assist ? assisted(view, pos, brush, undefined, manual) : { pos, block: brush }
    for (const edit of 'batch' in step ? step.batch : [step]) {
      const k = edit.pos.join()
      writes.set(k, edit)
      added.set(k, previewPart(edit.pos, edit.block!))
    }
    keys.push(key)
  }
  const batch = [...writes.values()]
  return {
    parts: keys.map((key) => added.get(key)!),
    edit: batch.length === 1 ? batch[0] : { batch },
    axis: start ? axis : undefined,
  }
}

// A held button is one undo step. Preserve sequential neighbor edits, including
// writes to the same cell. Snapshot references and entity keys never move.
export function extendStroke(draft: Draft, edit: Edit | Batch): Draft {
  const last = draft.past.at(-1)
  if (!last || 'entity' in last || 'op' in last || ('batch' in last && last.snapshot !== undefined))
    throw Error('连放已结束')
  const batch = [
    ...('batch' in last ? last.batch : [last]),
    ...('batch' in edit ? edit.batch : [edit]),
  ]
  return { ...draft, past: [...draft.past.slice(0, -1), { batch }], future: [] }
}
