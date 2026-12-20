import type { Part, Vec } from './litematic.ts'
import { destination, transform, type AreaStep, type Transform } from './selection.ts'
type Placement = Exclude<AreaStep, { op: 'replace' }>
const directions = ['down', 'up', 'north', 'south', 'west', 'east']
const horizontal = ['south', 'west', 'north', 'east']

function vector(v: Vec, t: Transform): Vec {
  let [x, y, z] = v
  if (t.mirror === 'x') x = -x
  if (t.mirror === 'z') z = -z
  for (let i = 0; i < t.turns; i++) [x, z] = [-z, x]
  return [x || 0, y, z || 0]
}

function heading(angle: number, t: Transform) {
  const mirrored = t.mirror === 'x' ? -angle : t.mirror === 'z' ? 180 - angle : angle
  return ((((mirrored + 90 * t.turns + 180) % 360) + 360) % 360) - 180
}
export const hanging = (id: string) =>
  /^minecraft:(?:glow_item_frame|item_frame|painting|leash_knot)$/.test(id)

// In a file both Pos and the integer attachment are relative to the signed
// region origin. After editing use schematic coordinates for both until export.
function relocateAnchor(nbt: any, convert: (anchor: Vec) => Vec) {
  const keys = ['TileX', 'TileY', 'TileZ']
  if (keys.every((k) => Number.isInteger(nbt[k]))) {
    const value = convert(keys.map((k) => nbt[k]) as Vec)
    keys.forEach((k, i) => {
      nbt[k] = value[i]
    })
  }
  if (nbt.block_pos instanceof Int32Array && nbt.block_pos.length === 3)
    nbt.block_pos = Int32Array.from(convert(Array.from(nbt.block_pos) as Vec))
}

export function writeAnchor(p: Part, nbt: any, relative: Vec) {
  if (!hanging(p.id) || !p.nbt?.Pos) return
  const delta = relative.map((n, i) => Math.round(n - p.nbt.Pos[i])) as Vec
  if (delta.some(Boolean)) relocateAnchor(nbt, (a) => a.map((n, i) => n + delta[i]) as Vec)
}

function turnFrame(nbt: any, id: string, t: Transform) {
  const hangingSide = nbt.Facing ?? nbt.facing
  const vertical = id.endsWith('item_frame') && [0, 1, 'up', 'down'].includes(hangingSide)
  for (const field of ['Facing', 'facing']) {
    const old = nbt[field]
    const names = id === 'minecraft:painting' ? horizontal : directions
    const facing = typeof old === 'string' ? old : names[old]
    if (!facing) continue
    const next = transform({ id, state: { facing } }, t).state.facing
    nbt[field] = typeof old === 'string' ? next : names.indexOf(next)
  }
  if (id.endsWith('item_frame'))
    for (const field of ['ItemRotation', 'item_rotation']) {
      if (!Number.isInteger(nbt[field])) continue
      let angle = nbt[field]
      if (t.mirror !== 'none') angle = -angle
      if (vertical) {
        if (t.mirror === 'z') angle += 4
        angle += (hangingSide === 1 || hangingSide === 'up' ? -2 : 2) * t.turns
      }
      nbt[field] = ((angle % 8) + 8) % 8
    }
  return vertical
}

export function transformEntity(part: Part, s: Placement, editKey: number): Part {
  const nbt = { ...part.nbt }
  if (nbt.Passengers?.length || nbt.Riding)
    throw Error('选区包含骑乘关系，暂不能安全变换。请取消「实体随选区变换」或缩小范围。')
  // The same rigid transform uses block centres at integer + 0.5, while
  // entities use continuous coordinates, including fractional offsets.
  const centered = part.pos.map((n) => n - 0.5) as Vec
  const pos = destination(s, centered, s.to, s).map((n) => n + 0.5) as Vec
  if (pos.some((n) => !Number.isFinite(n) || Math.abs(n) > 30000000))
    throw Error('实体目标坐标超出范围')
  if (hanging(part.id) && nbt.Pos) {
    const origin = part.pos.map((n, i) => Math.round(n - nbt.Pos[i]))
    relocateAnchor(nbt, (a) => destination(s, a.map((n, i) => n + origin[i]) as Vec, s.to, s))
  }
  nbt.Pos = [...pos]
  if (s.turns || s.mirror !== 'none') {
    const vertical = hanging(part.id) && turnFrame(nbt, part.id, s)
    if (!vertical) {
      const [yaw, pitch] = nbt.Rotation ?? [0, 0]
      nbt.Rotation = [heading(yaw, s), pitch]
    }
    if (nbt.Motion?.length === 3) nbt.Motion = vector(nbt.Motion, s)
  }
  // As for newly placed entities, omit the source identity on duplicates.
  // Creating a fresh entity in the game will allocate a new UUID.
  if (s.op === 'copy') for (const k of ['UUID', 'UUIDMost', 'UUIDLeast', 'uuid']) delete nbt[k]
  return { ...part, editKey, pos, nbt }
}
