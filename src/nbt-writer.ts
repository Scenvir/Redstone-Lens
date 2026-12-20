import { gzipSync } from 'fflate'
import { tagTypes } from './litematic.ts'

const limit = 64 * 1024 * 1024
function infer(v: any, key = '') {
  if (typeof v === 'string') return 8
  if (typeof v === 'bigint') return 4
  if (v instanceof Uint8Array) return 7
  if (v instanceof Int32Array) return 11
  if (v instanceof DataView) return 12
  if (Array.isArray(v)) return 9
  if (v && typeof v === 'object') return 10
  if (
    /^(Slot|slot|Count|Enabled|Small|Marker|NoGravity|Invisible|ShowArms|NoBasePlate|OnGround)$/.test(
      key,
    )
  )
    return 1
  return 3
}

// DataOutput.writeUTF counts UTF-16 code units, even for a surrogate pair.
export function writeNBT(root: any) {
  let bytes = new Uint8Array(4096),
    view = new DataView(bytes.buffer),
    p = 0,
    nodes = 1500000
  function reserve(n: number) {
    const i = p
    p += n
    if (p > limit) throw Error('投影解压后超过 64 MiB，请拆分导出')
    if (p > bytes.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(p, bytes.length * 2)))
      larger.set(bytes)
      bytes = larger
      view = new DataView(bytes.buffer)
    }
    return i
  }
  function str(s: string) {
    let n = 0
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      n += c && c < 128 ? 1 : c < 2048 ? 2 : 3
    }
    if (n > 65535) throw Error('NBT 文本超过 65535 字节')
    let at = reserve(n + 2)
    view.setUint16(at, n)
    at += 2
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      if (c && c < 128) bytes[at++] = c
      else {
        if (c >= 2048) {
          bytes[at++] = 224 | (c >> 12)
          bytes[at++] = 128 | ((c >> 6) & 63)
        } else bytes[at++] = 192 | (c >> 6)
        bytes[at++] = 128 | (c & 63)
      }
    }
  }
  function write(t: number, v: any, depth: number, key = '') {
    if (depth > 64 || --nodes < 0) throw Error('NBT 嵌套或节点过多')
    // reserve can grow the buffer, so always fetch the view after reserving.
    let i: number
    switch (t) {
      case 1:
        i = reserve(1)
        view.setInt8(i, v)
        break
      case 2:
        i = reserve(2)
        view.setInt16(i, v)
        break
      case 3:
        i = reserve(4)
        view.setInt32(i, v)
        break
      case 4:
        i = reserve(8)
        view.setBigInt64(i, BigInt(v))
        break
      case 5:
        i = reserve(4)
        view.setFloat32(i, v)
        break
      case 6:
        i = reserve(8)
        view.setFloat64(i, v)
        break
      case 7:
      case 12:
        i = reserve(4 + v.byteLength)
        view.setInt32(i, v.byteLength / (t === 12 ? 8 : 1))
        bytes.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), i + 4)
        break
      case 8:
        str(v)
        break
      case 9: {
        const kind =
          v[tagTypes] ??
          (key === 'Rotation'
            ? 5
            : key === 'Motion' || key === 'Pos'
              ? 6
              : v.length
                ? infer(v[0])
                : 10)
        i = reserve(5)
        view.setUint8(i, kind)
        view.setInt32(i + 1, v.length)
        for (const child of v) write(kind, child, depth + 1)
        break
      }
      case 10:
        for (const [name, child] of Object.entries(v)) {
          const kind = v[tagTypes]?.[name] ?? infer(child, name)
          i = reserve(1)
          view.setUint8(i, kind)
          str(name)
          write(kind, child, depth + 1, name)
        }
        i = reserve(1)
        bytes[i] = 0
        break
      case 11:
        i = reserve(4 + v.length * 4)
        view.setInt32(i, v.length)
        for (const n of v) view.setInt32((i += 4), n)
        break
      default:
        throw Error('未知 NBT 标签 ' + t)
    }
  }
  bytes[0] = 10
  p = 3
  write(10, root, 0)
  const gzip = gzipSync(bytes.subarray(0, p), { level: 5, mtime: 0 })
  if (gzip.length > limit) throw Error('投影文件超过 64 MiB')
  return new Uint8Array(gzip)
}
