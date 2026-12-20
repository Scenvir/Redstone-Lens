import { rotate, sample, validPosition, type Brush } from './brush.ts'
import type { Batch, Edit, Step } from './editing.ts'
import type { Part, Vec, Props } from './litematic.ts'

export type Region = { min: Vec; max: Vec }
export type Selection = { region: Region; parts: Part[] }
export type Clipboard = Selection & { history: Step[]; entities?: boolean }
export type Mirror = 'none' | 'x' | 'z'
export type Transform = { turns: number; mirror: Mirror }
export function region(a: Vec, b: Vec): Region {
  return {
    min: a.map((n, i) => Math.min(n, b[i])) as Vec,
    max: a.map((n, i) => Math.max(n, b[i])) as Vec,
  }
}
export function size(r: Region): Vec {
  return r.max.map((n, i) => n - r.min[i] + 1) as Vec
}
export function inside(r: Region, pos: Vec) {
  return pos.every((n, i) => n >= r.min[i] && n <= r.max[i])
}
// Blocks address integer cells. Entity positions are continuous and can
// share a cell, so include the last cell up to its far face (exclusive).
export function insideEntity(r: Region, pos: Vec) {
  return pos.every((n, i) => n >= r.min[i] && n < r.max[i] + 1)
}
export function select(parts: Part[], r: Region): Selection {
  return { region: r, parts: parts.filter((p) => p.kind === 'block' && inside(r, p.pos)) }
}
export function transformedBounds(r: Region, to: Vec, t: Transform): Region {
  const dims = size(r)
  if (t.turns % 2) [dims[0], dims[2]] = [dims[2], dims[0]]
  return { min: to, max: to.map((n, i) => n + dims[i] - 1) as Vec }
}

function reflect(b: Brush, axis: Mirror) {
  if (axis === 'none') return b
  const flip = (s: string) =>
    axis === 'x'
      ? s === 'west'
        ? 'east'
        : s === 'east'
          ? 'west'
          : s
      : s === 'north'
        ? 'south'
        : s === 'south'
          ? 'north'
          : s
  const swap = (s: string) => s.replace(/(left|right)$/, (v) => (v === 'left' ? 'right' : 'left'))
  const state: Props = {}
  for (const [key, v] of Object.entries(b.state)) {
    let value = v
    if (key === 'facing') value = flip(v)
    if (key === 'rotation' && /^\d+$/.test(v))
      value = String(((axis === 'x' ? 16 : 24) - Number(v)) % 16)
    if (key === 'hinge' || key === 'type') value = swap(v)
    if (key === 'shape' && v !== 'east_west' && v !== 'north_south')
      value = swap(v.split('_').map(flip).join('_'))
    if (key === 'orientation') value = v.split('_').map(flip).join('_')
    state[flip(key)] = value
  }
  return { id: b.id, state }
}
export function transform(b: Brush, t: Transform): Brush {
  let out = reflect(sample(b), t.mirror)
  for (let i = 0; i < t.turns; i++) out = rotate(out)
  return out
}
export function destination(from: Region, point: Vec, to: Vec, t: Transform): Vec {
  const width = from.max[0] - from.min[0] + 1,
    depth = from.max[2] - from.min[2] + 1
  let x = point[0] - from.min[0],
    y = point[1] - from.min[1],
    z = point[2] - from.min[2]
  if (t.mirror === 'x') x = width - 1 - x
  if (t.mirror === 'z') z = depth - 1 - z
  let w = width,
    d = depth
  for (let i = 0; i < t.turns; i++) {
    ;[x, z] = [d - 1 - z, x]
    ;[w, d] = [d, w]
  }
  return [to[0] + x, to[1] + y, to[2] + z]
}
export function project(clip: Selection, to: Vec, t: Transform) {
  return clip.parts.map((p) => {
    const pos = destination(clip.region, p.pos, to, t)
    return { pos, source: p.pos, block: transform(p, t) }
  })
}

// Snapshot numbers refer to the prefix of history visible at copy time.
// Selection contents, NBT and per-cell writes never enter a new area record.
export type AreaStep = Region &
  (
    | (Transform & {
        op: 'move'
        to: Vec
        entities?: boolean
        overwrite: boolean
        order?: 'source'
      })
    | (Transform & {
        op: 'copy'
        to: Vec
        entities?: boolean
        overwrite: boolean
        snapshot: number
      })
    | { op: 'replace'; filter: string; block: Brush }
  )

export function copyStep(
  clip: Pick<Clipboard, 'history' | 'region' | 'entities'>,
  past: Step[],
  to: Vec,
  t: Transform,
  overwrite: boolean,
): AreaStep {
  if (clip.history.length > past.length || clip.history.some((s, i) => s !== past[i]))
    throw Error('已回到复制前或改写历史，请重新复制')
  return {
    op: 'copy',
    ...clip.region,
    to,
    ...t,
    overwrite,
    ...(clip.entities ? { entities: true } : {}),
    snapshot: clip.history.length,
  }
}

// Expand a selection into the RC4 format for legacy comparisons.
export function paste(
  clip: Clipboard,
  past: Step[],
  to: Vec,
  t: Transform,
  blocks: Map<string, Part>,
  inPlace: boolean,
  overwrite: boolean,
): Batch {
  if (!clip.parts.length) throw Error('选区没有方块')
  if (clip.history.length > past.length || clip.history.some((s, i) => s !== past[i]))
    throw Error('已回到复制前或改写历史，请重新复制')
  const dest = transformedBounds(clip.region, to, t)
  if (!validPosition(to) || !validPosition(dest.max)) throw Error('目标坐标超出范围')
  const edits: Edit[] = project(clip, to, t)
  const used = new Set<string>()
  let collisions = 0
  for (const e of edits) {
    const key = e.pos.join()
    if (used.has(key)) throw Error('源区域有重叠方块')
    used.add(key)
    if (blocks.has(key) && (!inPlace || !inside(clip.region, e.pos))) collisions++
  }
  if (collisions && !overwrite)
    throw Error('目标有 ' + collisions + ' 格被占用，请移动落点或允许覆盖')
  if (inPlace) for (const p of clip.parts) if (!used.has(p.pos.join())) edits.push({ pos: p.pos })
  return { snapshot: clip.history.length, batch: edits }
}
export function replace(selection: Selection, id: string, held: Brush): Batch {
  const batch = selection.parts
    .filter((p) => !id || p.id === id)
    .map((p) => ({ pos: p.pos, block: sample(held) }))
  if (!batch.length) throw Error('选区内没有匹配的方块')
  return { batch }
}
