import { writeAnchor } from './entity-transform.ts'
import { edited, type Draft } from './editing.ts'
import { fromTree, indexAt, inflate, parseNBT, tagTypes, type Vec, type Part } from './litematic.ts'
import { writeNBT } from './nbt-writer.ts'

export const volumeLimit = 16000000
export type Blank = { name: string; author: string; size: Vec; version: number }
const xyz = ([x, y, z]: Vec) => ({ x, y, z })
const vec = (p: any): Vec => [p.x, p.y, p.z]
const zero: Vec = [0, 0, 0]
const difference = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dimensions = (low: Vec, high: Vec) => difference(high, low).map((n) => n + 1) as Vec
const volume = ([x, y, z]: Vec) => x * y * z
const air = 'minecraft:air'
const bitWidth = (n: number) => Math.max(2, Math.ceil(Math.log2(n)))
function packed(n: number, bits: number) {
  return new DataView(new ArrayBuffer(Math.ceil((n * bits) / 64) * 8))
}
// Inverse of indexAt. Logical 32-bit words have reversed order in each Java long.
export function packIndex(data: DataView, bits: number, i: number, value: number) {
  const start = i * bits,
    word = Math.floor(start / 32),
    shift = start % 32
  const at = (word ^ 1) * 4
  data.setUint32(at, data.getUint32(at) | (value << shift))
  if (shift + bits > 32) {
    const next = ((word + 1) ^ 1) * 4
    data.setUint32(next, data.getUint32(next) | (value >>> (32 - shift)))
  }
}
function blankArea(pos: Vec, size: Vec) {
  return {
    Position: xyz(pos),
    Size: xyz(size),
    BlockStatePalette: [{ Name: air }],
    BlockStates: packed(volume(size), 2),
    Entities: [],
    TileEntities: [],
    PendingBlockTicks: [],
    PendingFluidTicks: [],
  }
}
function blankTree({ name, author, size, version }: Blank, pos: Vec = zero) {
  if (!name.trim() || name.length > 128 || author.length > 128)
    throw Error('请输入投影名称，名称和作者最多 128 个字符')
  if (
    size.length !== 3 ||
    !size.every((n) => Number.isSafeInteger(n) && n > 0) ||
    volume(size) > volumeLimit
  )
    throw Error('尺寸须为正整数，选区体积不能超过 1600 万格')
  const now = BigInt(Date.now())
  return {
    Version: version < 3837 ? 6 : 7,
    SubVersion: 1,
    MinecraftDataVersion: version,
    Metadata: {
      Name: name.trim(),
      Author: author.trim(),
      Description: '',
      TimeCreated: now,
      TimeModified: now,
      RegionCount: 1,
      TotalVolume: volume(size),
      TotalBlocks: 0,
      EnclosingSize: xyz(size),
    },
    Regions: { Region: blankArea(pos, size) },
  }
}
export function createSchematic(config: Blank) {
  return writeNBT(blankTree(config))
}
export function fileStem(name: string) {
  const s = name
    .replace(/\.litematic$/i, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
  return s && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? s : '新投影'
}

function area(raw: any) {
  const pos = vec(raw.Position),
    signed = vec(raw.Size)
  const low = pos.map((n, i) => n + Math.min(0, signed[i] + 1)) as Vec
  const high = pos.map((n, i) => n + Math.max(0, signed[i] - 1)) as Vec
  return { raw, pos, signed, low, high, parts: [] as Part[] }
}
type Area = ReturnType<typeof area>
function inside(a: Area, p: Vec) {
  return p.every((n, i) => n >= a.low[i] && n < a.high[i] + 1)
}
function storage(n: any, legacy: boolean) {
  // Keep existing stack fields and their original types. Newly created
  // stacks use Count (byte) before 1.20.5 and count (int) from 1.20.5.
  if (!legacy) return n
  function stack(s: any) {
    if (!s || s.Count != null || s.count == null || s[tagTypes]?.count) return s
    const { count, ...rest } = s
    return { ...rest, Count: count }
  }
  for (const key of ['Items', 'items'])
    if (Array.isArray(n[key]) && n[key].length) n[key] = n[key].map(stack)
  if (n.Item) n.Item = stack(n.Item)
  if (n.RecordItem) n.RecordItem = stack(n.RecordItem)
  return n
}
function tileId(id: string) {
  return /^minecraft:.*_shulker_box$/.test(id) ? 'minecraft:shulker_box' : id
}
const hidden = /^minecraft:(?:air|cave_air|void_air|structure_void|light)$/
function rebuild(a: Area, legacy: boolean) {
  const { raw, signed, parts } = a
  const original = area(raw),
    size = dimensions(a.low, a.high)
  const pos = a.low.map((v, i) => (signed[i] < 0 ? a.high[i] : v)) as Vec
  const [X, , Z] = size
  const delta = difference(original.low, a.low)
  const index = (x: number, y: number, z: number) => x + X * (z + Z * y)
  const pal = raw.BlockStatePalette as any[]
  const values = new Map<string, number>()
  const key = (name: string, props: any) =>
    JSON.stringify([
      name,
      Object.entries(props ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ])
  for (const [i, b] of pal.entries()) values.set(key(b.Name, b.Properties), i)
  function color(name: string, props?: any) {
    const k = key(name, props),
      id = values.get(k)
    if (id !== undefined) return id
    if (pal.length >= 65536) throw Error('区域调色板超过 65536 项')
    values.set(k, pal.length)
    pal.push(
      props && Object.keys(props).length ? { Name: name, Properties: props } : { Name: name },
    )
    return pal.length - 1
  }
  const oldBits = bitWidth(pal.length),
    originalData = raw.BlockStates
  const empty = color(air)
  const cells = new Map<number, number>()
  const tiles: any[] = [],
    entities: any[] = []
  for (const p of parts) {
    if (p.kind === 'entity') {
      const rel = difference(p.pos, pos)
      const nbt = { ...(p.nbt?.[tagTypes] ? {} : { id: p.id }), ...p.nbt, Pos: rel }
      // Avoid rounding untouched fractional positions on a round trip.
      if (p.nbt?.Pos && p.editKey === undefined && pos.every((v, i) => v === a.pos[i]))
        nbt.Pos = p.nbt.Pos
      writeAnchor(p, nbt, rel)
      entities.push(storage(nbt, legacy))
      continue
    }
    const local = difference(p.pos, a.low)
    cells.set(index(...local), color(p.id, p.state))
    if (p.nbt) {
      const types = p.nbt[tagTypes]
      const tile = { ...(types ? {} : { id: tileId(p.id) }), ...p.nbt, ...xyz(local) }
      // fromTree supplies an id for old, position-only shulker tags so the
      // simulator can recognize empty boxes. Only serialize original fields.
      if (legacy && types && !Object.hasOwn(types, 'id') && tile.id === 'minecraft:shulker_box')
        delete tile.id
      tiles.push(storage(tile, legacy))
    }
  }
  const bits = bitWidth(pal.length),
    data = packed(volume(size), bits)
  const [ox, oy, oz] = signed.map(Math.abs)
  // Restore light blocks and other states omitted from the editable model.
  let count = 0
  if (empty !== 0 || pal.some((b) => b.Name !== air && hidden.test(b.Name))) {
    for (let y = 0; y < size[1]; y++)
      for (let z = 0; z < Z; z++)
        for (let x = 0; x < X; x++) {
          const i = index(x, y, z)
          if (cells.has(i)) continue
          const u = x - delta[0],
            v = y - delta[1],
            w = z - delta[2]
          let id = empty
          if (u >= 0 && u < ox && v >= 0 && v < oy && w >= 0 && w < oz) {
            const old = indexAt(originalData, oldBits, u + ox * (w + oz * v))
            if (hidden.test(pal[old].Name)) id = old
          }
          if (id !== 0) packIndex(data, bits, i, id)
          if (pal[id].Name !== air) count++
        }
  }
  for (const [i, id] of cells) {
    packIndex(data, bits, i, id)
    if (pal[id].Name !== air) count++
  }
  raw.Position = xyz(pos)
  raw.Size = xyz(size.map((n, i) => n * Math.sign(signed[i])) as Vec)
  raw.BlockStates = data
  // Preserve omitted lists and empty lists with a TAG_End element type.
  if (tiles.length || raw.TileEntities?.length) raw.TileEntities = tiles
  if (entities.length || raw.Entities?.length) raw.Entities = entities
  if (delta.some(Boolean))
    for (const field of ['PendingBlockTicks', 'PendingFluidTicks']) {
      for (const tick of raw[field] ?? []) {
        tick.x += delta[0]
        tick.y += delta[1]
        tick.z += delta[2]
      }
    }
  return count
}

// Re-read with exact tag types only on export. The editor itself stays lean,
// and saving a simulation always refers to its pre-simulation state.
export function exportSchematic(draft: Draft, original?: Uint8Array) {
  const { base, past } = draft
  if (original && !past.length) return new Uint8Array(original)
  const tree: any = original
    ? parseNBT(inflate(original), true)
    : blankTree(
        {
          name: base.name,
          author: base.author,
          size: dimensions(base.min, base.max),
          version: base.version || 5136,
        },
        base.min,
      )
  const initial = original ? fromTree(tree, base.name) : base
  const scene = edited(initial, past)
  const regions = new Map(Object.entries(tree.Regions).map(([k, v]) => [k, area(v)]))
  const areas = [...regions.values()]
  if (
    original &&
    areas.reduce((sum, a) => sum + (a.raw.Entities?.length ?? 0), 0) !==
      initial.parts.filter((p) => p.kind === 'entity').length
  )
    throw Error('原投影含无效实体坐标，无法安全导出。请保存 .lens 副本。')
  const outside: Part[] = []
  for (const p of scene.parts) {
    let target = regions.get(p.region)
    if (!target || (!inside(target, p.pos) && (p.kind === 'block' || p.editKey !== undefined))) {
      target = areas.length === 1 ? areas[0] : areas.find((a) => inside(a, p.pos))
      if (!target) {
        outside.push(p)
        continue
      }
      for (let i = 0; i < 3; i++) {
        target.low[i] = Math.min(target.low[i], Math.floor(p.pos[i]))
        target.high[i] = Math.max(target.high[i], Math.floor(p.pos[i]))
      }
    }
    target.parts.push(p)
  }
  // In a sparse multi-region file, never fill the gaps with a new enclosing
  // cuboid of air. Use contiguous runs of edited cells outside the regions.
  outside.sort((a, b) => a.pos[1] - b.pos[1] || a.pos[2] - b.pos[2] || a.pos[0] - b.pos[0])
  let extra: Area | undefined,
    serial = 0
  for (const p of outside) {
    const pos = p.pos.map(Math.floor) as Vec
    if (
      !extra ||
      pos[1] !== extra.low[1] ||
      pos[2] !== extra.low[2] ||
      pos[0] > extra.high[0] + 1 ||
      pos[0] < extra.low[0]
    ) {
      let name: string
      do name = 'Lens_' + ++serial
      while (Object.hasOwn(tree.Regions, name))
      extra = area((tree.Regions[name] = blankArea(pos, [1, 1, 1])))
      areas.push(extra)
    }
    extra.high[0] = Math.max(extra.high[0], pos[0])
    extra.parts.push(p)
  }
  const total = areas.reduce((sum, a) => sum + volume(dimensions(a.low, a.high)), 0)
  if (total > volumeLimit) throw Error('扩展后的选区合计超过 1600 万格，请缩小编辑范围')
  const metadata = (tree.Metadata ??= {})
  metadata.TotalVolume = total
  metadata.TotalBlocks = areas.reduce(
    (sum, a) => sum + rebuild(a, tree.MinecraftDataVersion < 3837),
    0,
  )
  metadata.EnclosingSize = xyz(dimensions(scene.min, scene.max))
  metadata.RegionCount = areas.length
  metadata.TimeModified = BigInt(Date.now())
  delete metadata.PreviewImageData
  return writeNBT(tree)
}
