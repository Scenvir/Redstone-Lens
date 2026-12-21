import { previewParts } from './limits.ts'
import { Gunzip } from 'fflate'

export type Vec = [number, number, number]
export type Props = Record<string, string>
export interface Item {
  slot: number
  id: string
  count: number
  data: any
}
export interface Part {
  dataVersion?: number
  editKey?: number
  hidden?: boolean
  offset?: Vec
  velocity?: Vec
  pearlTrail?: Vec[]
  railAngles?: [number, number]
  synthetic?: boolean
  id: string
  pos: Vec
  state: Props
  nbt: any
  items: Item[]
  kind: 'block' | 'entity'
  region: string
}
export interface Scene {
  name: string
  author: string
  version: number
  parts: Part[]
  regions: number
  regionBounds?: Map<string, { min: Vec; max: Vec }>
  min: Vec
  max: Vec
  lights?: number
}
export const simple = (id: string) => id.replace(/^minecraft:/, '')
// NBT compounds are unordered. Array order and the bytes of typed tags matter.
export function sameData(a: any, b: any, types = false): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (
      !ArrayBuffer.isView(a) ||
      !ArrayBuffer.isView(b) ||
      a.constructor !== b.constructor ||
      a.byteLength !== b.byteLength
    )
      return false
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength),
      y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    return x.every((v, i) => v === y[i])
  }
  if (types && !sameData(a[tagTypes], b[tagTypes])) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameData(a[k], b[k], types))
  )
}
const invalid = (s: string): never => {
  throw Error(s)
}
const limit = 64 * 1024 * 1024

// Use streaming chunks so an incorrect gzip trailer cannot drive an unbounded allocation.
export function inflate(raw: Uint8Array) {
  if (raw.length > limit) invalid('文件超过 64 MiB')
  if (raw[0] !== 31 || raw[1] !== 139) return raw
  const buffers: Uint8Array[] = []
  let size = 0
  const stream = new Gunzip((chunk) => {
    size += chunk.length
    if (size > limit) invalid('解压后超过 64 MiB')
    buffers.push(chunk)
  })
  for (let i = 0; i < raw.length; i += 8192)
    stream.push(raw.subarray(i, i + 8192), i + 8192 >= raw.length)
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of buffers) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

// Export retains every Java tag type across object spreads. In the viewer
// we only need hidden type information for comparing original block entities.
export const tagTypes = Symbol('NBT types')
export function parseNBT(bytes: Uint8Array, typed = false, tileTypes = false) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let p = 0,
    budget = 1500000
  const take = (n: number) => {
    if (n < 0 || p + n > bytes.length) invalid('NBT 长度错误或文件不完整')
    p += n
    return p - n
  }
  const u8 = () => view.getUint8(take(1)),
    int = () => view.getInt32(take(4))
  const decoder = new TextDecoder()
  function str() {
    const n = view.getUint16(take(2)),
      start = take(n)
    // Java writeUTF encodes NUL and UTF-16 surrogate pairs differently from UTF-8.
    let offset = start,
      out = ''
    for (let i = start; i + 1 < p; i++) {
      if (bytes[i] === 0xc0 && bytes[i + 1] === 0x80) {
        out += decoder.decode(bytes.subarray(offset, i)) + '\0'
        offset = i + 2
        i++
      } else if (
        bytes[i] === 0xed &&
        i + 2 < p &&
        (bytes[i + 1] & 0xe0) === 0xa0 &&
        (bytes[i + 2] & 0xc0) === 0x80
      ) {
        out +=
          decoder.decode(bytes.subarray(offset, i)) +
          String.fromCharCode(0xd000 | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63))
        offset = i + 3
        i += 2
      }
    }
    return out + decoder.decode(bytes.subarray(offset, p))
  }
  function read(t: number, depth: number, tile = false): any {
    if (depth > 64 || --budget < 0) invalid('NBT 嵌套或节点过多')
    switch (t) {
      case 1:
        return view.getInt8(take(1))
      case 2:
        return view.getInt16(take(2))
      case 3:
        return int()
      case 4:
        return view.getBigInt64(take(8)).toString()
      case 5:
        return view.getFloat32(take(4))
      case 6:
        return view.getFloat64(take(8))
      case 7: {
        const n = int()
        return bytes.subarray(take(n), p)
      }
      case 8:
        return str()
      case 9: {
        const kind = u8(),
          n = int()
        if (n < 0 || n > budget) invalid('NBT 列表长度异常')
        const list: any = Array.from({ length: n }, () => read(kind, depth + 1, tile))
        if (typed) list[tagTypes] = kind
        else if (tile) Object.defineProperty(list, tagTypes, { value: kind })
        return list
      }
      case 10: {
        const value = Object.create(null)
        if (typed) value[tagTypes] = Object.create(null)
        else if (tile) Object.defineProperty(value, tagTypes, { value: Object.create(null) })
        for (let id = u8(); id; id = u8()) {
          const key = str()
          value[key] = read(id, depth + 1, tile || (tileTypes && key === 'TileEntities'))
          if (typed || tile) value[tagTypes][key] = id
        }
        return value
      }
      case 11: {
        const n = int()
        if (n < 0 || n > 2000000) invalid('NBT 整数数组过大')
        return Int32Array.from({ length: n }, int)
      }
      case 12: {
        const n = int(),
          start = take(n * 8)
        return new DataView(bytes.buffer, bytes.byteOffset + start, n * 8)
      }
      default:
        return invalid('未知 NBT 标签 ' + t)
    }
  }
  if (u8() !== 10) invalid('请选择 Java 版 .litematic 文件')
  str()
  return read(10, 0)
}

// Litematica packs palette indices continuously, low bits first in each big-endian long.
export function indexAt(data: DataView, bits: number, i: number) {
  const start = i * bits,
    shift = start % 32,
    word = Math.floor(start / 32)
  const get = (n: number) => data.getUint32((n ^ 1) * 4)
  return (
    ((get(word) >>> shift) | (shift + bits > 32 ? get(word + 1) << (32 - shift) : 0)) &
    ((1 << bits) - 1)
  )
}
const vec = (v: any): Vec => [v.x, v.y, v.z]
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export function csvId(id: string) {
  const value = /^[\s\x00-\x1f]*[=+@-]/.test(id) ? "'" + id : id
  return '"' + value.replaceAll('"', '""') + '"'
}
export function inventory(nbt: any): Item[] {
  const arr = nbt?.Items ?? nbt?.items ?? []
  if (!Array.isArray(arr)) return []
  return arr
    .filter((it) => typeof it?.id === 'string')
    .map((it, i) => ({
      id: it.id,
      slot: Number(it.Slot ?? it.slot ?? i),
      count: Number(it.count ?? it.Count ?? 1),
      data: it,
    }))
}
export function fromTree(d: any, name: string): Scene {
  if (!d?.Regions || !Object.keys(d.Regions).length) invalid('投影没有可用的 Regions')
  const min: Vec = [Infinity, Infinity, Infinity],
    max: Vec = [-Infinity, -Infinity, -Infinity]
  const parts: Part[] = [],
    regionEntries = Object.entries<any>(d.Regions)
  let volume = 0,
    lights = 0
  const regionBounds = new Map<string, { min: Vec; max: Vec }>()
  for (const [region, r] of regionEntries) {
    const pos = vec(r.Position),
      size = vec(r.Size)
    const [X, Y, Z] = size.map(Math.abs)
    if (!size.every(Number.isSafeInteger) || !pos.every(Number.isSafeInteger) || !X || !Y || !Z)
      invalid('区域尺寸或原点异常')
    const low = pos.map((n, i) => n + Math.min(0, size[i] + 1)) as Vec
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], low[k])
      max[k] = Math.max(max[k], low[k] + Math.abs(size[k]) - 1)
    }
    regionBounds.set(region, { min: low, max: low.map((n, i) => n + Math.abs(size[i]) - 1) as Vec })
    const pal = r.BlockStatePalette,
      data = r.BlockStates
    volume += X * Y * Z
    if (volume > 16000000) invalid('选区合计超过 1600 万格，请分区导出')
    if (!Array.isArray(pal) || !pal.length || pal.length > 65536 || !(data instanceof DataView))
      invalid('调色板或方块数据异常')
    for (const entry of pal) {
      if (
        typeof entry?.Name !== 'string' ||
        entry.Name.length > 1024 ||
        (entry.Properties != null &&
          (typeof entry.Properties !== 'object' ||
            Object.values(entry.Properties).some((v) => typeof v !== 'string')))
      )
        invalid('方块名称或状态异常')
    }
    const bits = Math.max(2, Math.ceil(Math.log2(pal.length)))
    if (data.byteLength < Math.ceil((X * Y * Z * bits) / 64) * 8) invalid('方块数据截断')
    const tiles = new Map<string, any>()
    for (const t of r.TileEntities ?? []) tiles.set(vec(t).join(), t)
    for (let i = 0; i < X * Y * Z; i++) {
      const block = pal[indexAt(data, bits, i)]
      if (typeof block?.Name !== 'string') invalid('调色板下标无效')
      if (/^minecraft:(air|cave_air|void_air|structure_void)$/.test(block.Name)) continue
      if (block.Name === 'minecraft:light') {
        lights++
        continue
      }
      const local: Vec = [i % X, Math.floor(i / (X * Z)), Math.floor(i / X) % Z]
      let nbt = tiles.get(local.join())
      // Some pre-1.20.5 exports omit the block entity id as well as the empty
      // Items list. Infer it only for an exact, position-only vanilla box tag.
      if (
        nbt &&
        Number.isInteger(d.MinecraftDataVersion) &&
        d.MinecraftDataVersion > 0 &&
        d.MinecraftDataVersion < 3837 &&
        /^minecraft:(?:(?:white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_)?shulker_box$/.test(
          block.Name,
        ) &&
        Object.keys(nbt).length === 3 &&
        nbt.x === local[0] &&
        nbt.y === local[1] &&
        nbt.z === local[2]
      )
        nbt = { ...nbt, id: 'minecraft:shulker_box' }
      parts.push({
        pos: add(low, local),
        id: block.Name,
        state: block.Properties ?? {},
        kind: 'block',
        items:
          block.Name === 'minecraft:jukebox'
            ? inventory({ Items: nbt?.RecordItem ? [nbt.RecordItem] : [] })
            : inventory(nbt),
        ...(block.Name === 'minecraft:jukebox'
          ? { dataVersion: Number(d.MinecraftDataVersion ?? 0) }
          : {}),
        nbt,
        region,
      })
      if (parts.length > previewParts) invalid('当前预览上限为 20 万个非空气方块与实体，请拆分投影')
    }
    for (const e of r.Entities ?? []) {
      if (!Array.isArray(e.Pos) || e.Pos.length !== 3 || !e.Pos.every(Number.isFinite)) continue
      if (e.Item?.id != null && typeof e.Item.id !== 'string') invalid('实体物品名称异常')
      parts.push({
        pos: add(pos, e.Pos),
        id: typeof e.id === 'string' ? e.id : 'unknown',
        kind: 'entity',
        state: {},
        nbt: e,
        items: inventory(e),
        region,
      })
      if (parts.length > previewParts) invalid('方块与实体合计超过 20 万，请拆分投影')
    }
  }
  return {
    parts,
    name,
    lights,
    author: typeof d.Metadata?.Author === 'string' ? d.Metadata.Author : '',
    version: Number(d.MinecraftDataVersion ?? 0),
    regions: regionEntries.length,
    regionBounds,
    min,
    max,
  }
}
export function decode(raw: Uint8Array, name: string) {
  // A repeated block entity may look identical in JSON while differing in NBT widths.
  return fromTree(parseNBT(inflate(raw), false, true), name)
}
export function textLine(v: any): string {
  if (typeof v === 'string') {
    if (v.startsWith('{') || v.startsWith('"') || v.startsWith('[')) {
      try {
        return textLine(JSON.parse(v))
      } catch {}
    }
    return v
  }
  if (Array.isArray(v)) return v.map(textLine).join('')
  return String(v?.text ?? v?.translate ?? '') + textLineExtra(v?.extra)
}
const textLineExtra = (v: any) => (v ? textLine(v) : '')
export function signLines(n: any, back = false): string[] {
  const lines = n?.[back ? 'back_text' : 'front_text']?.messages
  if (Array.isArray(lines)) return lines.map(textLine)
  return !back && n?.Text1 ? [1, 2, 3, 4].map((i) => textLine(n['Text' + i])) : []
}
export function diff(a: Scene, b: Scene) {
  const key = (p: Part) => p.pos.join()
  const sig = (p: Part) =>
    JSON.stringify([p.id, p.state, p.nbt], (_key, v) => {
      if (v instanceof DataView)
        return Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
      if (v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v))
        return Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      return v
    })
  const map = new Map(a.parts.filter((p) => p.kind === 'block').map((p) => [key(p), p]))
  const added: Part[] = [],
    removed: Part[] = [],
    changed: Part[] = []
  for (const p of b.parts) {
    if (p.kind === 'entity') continue
    const old = map.get(key(p))
    if (!old) added.push(p)
    else if (sig(p) !== sig(old)) changed.push(p)
    map.delete(key(p))
  }
  removed.push(...map.values())
  return { added, changed, removed }
}
