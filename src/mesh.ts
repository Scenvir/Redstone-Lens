import { applyGlass, glassBlock, filteredCutout, GlassOrder, SurfaceAtlas } from './surfaces.ts'
import { previewFaces } from './limits.ts'
import { boatTexture, panels } from './entity-model.ts'
import { chestModel } from './chest.ts'
import * as T from 'three'
import { boxes, color, isStorage, unpoweredDust } from './models.ts'
import { railAngles } from './rails.ts'
import { hasWater, isRail, WaterGrid } from './water.ts'
import { simple, type Part, type Vec } from './litematic.ts'
import type { Pack, UV } from './assets'

const rad = Math.PI / 180
const sides = ['east', 'west', 'up', 'down', 'south', 'north']
const normals = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]
// Four corners per face in clockwise texture order.
const corners = [
  [7, 3, 1, 5],
  [2, 6, 4, 0],
  [2, 3, 7, 6],
  [4, 5, 1, 0],
  [6, 7, 5, 4],
  [3, 2, 0, 1],
]
const faces = [0, 2, 1, 0, 3, 2]
const directions: Record<string, number> = { south: 180, north: 0, east: -90, west: 90 }
export const changes = { added: 0x10bea0, removed: 0xef4867, changed: 0xff9e28 }
export class FaceLimitError extends Error {}
export interface Filters {
  liveBounds?: { min: Vec; max: Vec }
  lo: Vec
  hi: Vec
  axis: 0 | 1 | 2
  single: boolean
  quantities: boolean
  fillId: string
  opacity: number
  signal: boolean
  logic: boolean
  flow: boolean
  power: boolean
  machinery: boolean
  xray: boolean
  motion: boolean
  invisible: boolean
  arrows: boolean
  path?: Set<Part>
  inventory: boolean
  entities: boolean
  grid: boolean
  origin: Vec
  boxes: boolean
  changes?: Map<Part, number>
}
export function included(p: Part, f: Filters) {
  return (
    !p.hidden &&
    (p.kind === 'block' || (f.entities && (f.invisible || !p.nbt?.Invisible))) &&
    p.pos.every((n, i) => {
      if (Math.floor(n) >= f.lo[i] && Math.floor(n) <= f.hi[i]) return true
      // Full unsliced axes must keep showing a block pushed past the saved box.
      const box = f.liveBounds
      return (
        !!box && !(f.single && i === f.axis) && f.lo[i] === box.min[i] && f.hi[i] === box.max[i]
      )
    })
  )
}
export function center(p: Part) {
  const v = new T.Vector3(...p.pos)
  if (p.offset) v.add(new T.Vector3(...p.offset))
  return p.kind === 'block' ? v.addScalar(0.5) : v
}
export function bounds(p: Part) {
  const a = new T.Vector3(...p.pos)
  if (p.offset) a.add(new T.Vector3(...p.offset))
  if (p.kind === 'block') return new T.Box3(a, a.clone().addScalar(1))
  const k = simple(p.id)
  const [w, h] =
    k === 'armor_stand'
      ? p.nbt.Small
        ? [0.25, 0.9875]
        : [0.5, 1.975]
      : k === 'tnt' || k === 'falling_block'
        ? [0.98, 0.98]
        : k.includes('minecart')
          ? [0.98, 0.7]
          : k.includes('boat') || k.endsWith('raft')
            ? [1.375, 0.5625]
            : k.includes('frame')
              ? [0.8, 0.8]
              : [0.38, 0.38]
  return new T.Box3(
    a.clone().add(new T.Vector3(-w / 2, 0, -w / 2)),
    a.clone().add(new T.Vector3(w / 2, h, w / 2)),
  )
}
export function clear(group: T.Object3D, keep?: T.Texture, surfaces?: T.Texture) {
  const maps = new Set<T.Texture>()
  group.traverse((obj: any) => {
    obj.geometry?.dispose()
    if (obj.material) {
      if (obj.material.map && obj.material.map !== keep && obj.material.map !== surfaces)
        maps.add(obj.material.map)
      obj.material.dispose()
    }
  })
  maps.forEach((tex) => tex.dispose())
  group.clear()
}
// Four vertices per face. Keep 0xffff free for WebGL2 primitive restart.
const chunkFaces = 16383
const quadIndices = new Uint16Array(chunkFaces * 6)
for (let i = 0; i < chunkFaces; i++)
  for (let j = 0; j < 6; j++) quadIndices[i * 6 + j] = i * 4 + faces[j]

const opaque = 0,
  blended = 1,
  ghost = 2,
  cutout = 3,
  glass = 4,
  dimCutout = 5,
  dimGlass = 6
const batchTypes = 7

export type SharedMesh = {
  atlas?: T.CanvasTexture
  surfaces?: T.CanvasTexture
  faces: number
  water?: WaterGrid
  occupied?: Map<string, string>
  rails?: Map<string, Part>
}
class Chunk {
  vertices: Float32Array
  colors: Uint8Array
  uv?: Uint16Array | Float32Array
  parts: Part[] = []
  readonly capacity: number
  constructor(capacity: number, textured: boolean) {
    this.capacity = capacity
    this.vertices = new Float32Array(capacity * 12)
    this.colors = new Uint8Array(capacity * 12)
    if (textured) this.uv = new Uint16Array(capacity * 8)
  }
  face(
    p: Part,
    verts: T.Vector3[],
    order: number[],
    c: T.Color,
    uv: UV,
    rotation: number,
    sheet: boolean,
  ) {
    const start = this.parts.length * 4
    // Sheets have exact pixel boundaries. Ordinary blocks have inset UVs,
    // with less than 1/64 of an atlas pixel of rounding at 16-bit precision.
    if (sheet && this.uv instanceof Uint16Array) {
      const values = new Float32Array(this.uv.length)
      for (let i = 0; i < start * 2; i++) values[i] = this.uv[i] / 65535
      this.uv = values
    }
    const packed = this.uv instanceof Uint16Array
    const r = Math.min(255, Math.round(c.r * 255)),
      g = Math.min(255, Math.round(c.g * 255)),
      b = Math.min(255, Math.round(c.b * 255))
    for (let j = 0; j < 4; j++) {
      const v = verts[order[j]],
        i = (start + j) * 3
      this.vertices[i] = v.x
      this.vertices[i + 1] = v.y
      this.vertices[i + 2] = v.z
      this.colors[i] = r
      this.colors[i + 1] = g
      this.colors[i + 2] = b
      if (this.uv) {
        const t = (j + 4 - rotation) % 4
        const u = uv[t === 1 || t === 2 ? 2 : 0],
          v = uv[t >= 2 ? 3 : 1]
        this.uv[(start + j) * 2] = packed ? Math.round(T.MathUtils.clamp(u, 0, 1) * 65535) : u
        this.uv[(start + j) * 2 + 1] = packed ? Math.round(T.MathUtils.clamp(v, 0, 1) * 65535) : v
      }
    }
    this.parts.push(p)
  }
  finish(scene: T.Group, map: T.Texture | null, type: number, background: number) {
    const n = this.parts.length
    const isGlass = type === glass || type === dimGlass
    const isCutout = type === cutout || type === dimCutout
    const dim = type === ghost || type === dimGlass || type === dimCutout
    const transparent = isGlass || dim || type === blended
    const g = new T.BufferGeometry()
    if (n * 8 < this.capacity * 7) {
      this.vertices = this.vertices.slice(0, n * 12)
      this.colors = this.colors.slice(0, n * 12)
      this.uv = this.uv?.slice(0, n * 8)
    }
    g.setAttribute('position', new T.BufferAttribute(this.vertices.subarray(0, n * 12), 3))
    g.setAttribute('color', new T.BufferAttribute(this.colors.subarray(0, n * 12), 3, true))
    if (this.uv)
      g.setAttribute(
        'uv',
        new T.BufferAttribute(this.uv.subarray(0, n * 8), 2, this.uv instanceof Uint16Array),
      )
    const indices = quadIndices.subarray(0, n * 6)
    g.setIndex(new T.BufferAttribute(isGlass ? indices.slice() : indices, 1))
    const m = new T.MeshBasicMaterial({
      map,
      vertexColors: true,
      // Explicit front/back pairs must never compete at the same depth.
      side: isGlass || isCutout ? T.FrontSide : T.DoubleSide,
      transparent,
      opacity: dim ? background : type === blended ? 0.36 : 1,
      depthWrite: !transparent,
      alphaTest: isGlass ? 0.0001 : transparent ? 0.012 : 0.4,
    })
    const mesh = new T.Mesh(g, m)
    mesh.userData.parts = this.parts
    mesh.onBeforeRender = (renderer) => {
      mesh.userData.frame = renderer.info.render.frame
    }
    mesh.userData.ghost = dim
    mesh.userData.surface = type
    mesh.renderOrder = transparent ? 1 : 0
    if (isGlass) {
      // After other blends, before the overlay markers.
      mesh.renderOrder = 1.5
      mesh.userData.glass = new GlassOrder(this.parts)
      applyGlass(mesh, background)
    }
    scene.add(mesh)
  }
}
function defaultUV(side: string, [x, y, z]: Vec, [a, b, c]: Vec): UV {
  switch (side) {
    case 'up':
      return [x, z, a, c]
    case 'down':
      return [x, 16 - c, a, 16 - z]
    case 'east':
      return [16 - c, 16 - b, 16 - z, 16 - y]
    case 'west':
      return [z, 16 - b, c, 16 - y]
    case 'north':
      return [16 - a, 16 - b, 16 - x, 16 - y]
    default:
      return [x, 16 - b, a, 16 - y]
  }
}
const axis = { x: new T.Vector3(1, 0, 0), y: new T.Vector3(0, 1, 0), z: new T.Vector3(0, 0, 1) }
export function waterGrid(parts: Part[], filter: Filters) {
  const grid = new WaterGrid()
  for (const p of parts)
    if (p.kind === 'block' && !p.hidden && hasWater(simple(p.id), p))
      grid.add(p, included(p, filter))
  return grid
}

function atlasUV(tile: UV, rect: UV, size: number): UV {
  const uv: UV = [0, 0, 1, 1]
  for (let i = 0; i < 4; i++) {
    const ax = i % 2
    const n =
      (tile[ax] + (tile[2] >= 64 ? (rect[i] * tile[ax + 2]) / 16 : 0.4 + rect[i] * 1.95)) / size
    uv[i] = i % 2 ? 1 - n : n
  }
  return uv
}
const solid = (k: string) =>
  /^(?:white_concrete|stone|smooth_quartz|quartz_block|obsidian|iron_block|stone_bricks|[a-z_]+_planks|[a-z_]+_wool|[a-z_]+_concrete|dirt|cobblestone|redstone_block|glass|tinted_glass|.*_stained_glass)$/.test(
    k,
  )
export function occluders(visible: Part[], filter: Filters) {
  const occupied = new Map<string, string>()
  if (!filter.inventory)
    for (const p of visible)
      if (p.kind === 'block' && !p.offset && solid(simple(p.id)))
        occupied.set(p.pos.join(), simple(p.id))
  return occupied
}
// Only ordinary block edits can reach this path. Ambiguous cells are
// rejected by the editor before any shared mesh index is changed.
export function updateMeshCell(shared: SharedMesh, p: Part, filter: Filters, adding: boolean) {
  const key = p.pos.join(),
    id = simple(p.id)
  if (!adding) {
    shared.water!.remove(key)
    shared.rails!.delete(key)
    shared.occupied!.delete(key)
    return
  }
  const visible = included(p, filter)
  if (!p.hidden && hasWater(id, p)) shared.water!.add(p, visible)
  if (isRail(id)) shared.rails!.set(key, p)
  if (!filter.inventory && visible && !p.offset && solid(id)) shared.occupied!.set(key, id)
}
export function railIndex(parts: Part[]) {
  const rails = new Map<string, Part>()
  for (const p of parts) if (p.kind === 'block' && isRail(simple(p.id))) rails.set(p.pos.join(), p)
  return rails
}
// Limit draw calls on sparse imports. Overflow joins one ordinary batch.
export function renderCell(part: Part) {
  return part.pos.map((n) => Math.floor(n / 32)).join()
}
export function assemble(
  group: T.Group,
  parts: Part[],
  filter: Filters,
  pack?: Pack,
  texturedDrops?: ReadonlySet<Part>,
  shared?: SharedMesh,
  spatial = false,
  missing?: Set<string>,
) {
  const image = (path: string) => {
    const tile = pack?.images.get(path)
    if (!tile) missing?.add(path)
    return tile
  }
  type Cell = { batches: Chunk[][]; size: number; cutoutCount: number; glassCount: number }
  const cells = new Map<string, Cell>()
  let initial = 1024
  let batches: Chunk[][]
  let textured = false,
    detailed = false
  let count = 0
  const visible = parts.filter((p) => included(p, filter))
  const perPart = visible.map((part) => {
    const cell = spatial && visible.length > 384 ? renderCell(part) : ''
    const key = cells.size >= 512 && !cells.has(cell) ? '' : cell
    let local = cells.get(key)
    if (!local) {
      local = { batches: [], size: 0, cutoutCount: 0, glassCount: 0 }
      cells.set(key, local)
    }
    local.size++
    if (filteredCutout(simple(part.id))) local.cutoutCount++
    else if (part.id.includes('glass')) local.glassCount++
    return local
  })
  const water = shared?.water ?? waterGrid(parts, filter)
  const occupied = shared?.occupied ?? occluders(visible, filter)
  const rails =
    shared?.rails ??
    (visible.some((p) => p.kind === 'entity' && p.id.endsWith('minecart') && !p.railAngles)
      ? railIndex(parts)
      : undefined)
  const identity = new T.Quaternion()
  const lamp = new T.Vector3(0.35, 0.9, -0.34).normalize()
  const vertex = Array.from({ length: 8 }, () => new T.Vector3())
  const dir = new T.Vector3(),
    shade = new T.Color(),
    pivot = new T.Vector3(8, 8, 8),
    cartPivot = new T.Vector3(8, 6, 8)
  let simplified = 0
  const emit = (
    part: Part,
    side: number,
    type: number,
    tile: UV | undefined,
    rect: UV,
    turns: number,
  ) => {
    if (++count + (shared?.faces ?? 0) > previewFaces)
      throw new FaceLimitError('可见几何过多，超过 160 万个面。请缩小剖切范围或分区导出。')
    const detail = tile && type >= cutout ? pack?.surfaces?.tile(tile) : undefined
    if (detail) detailed = true
    else if (tile) textured = true
    const batch = (batches[type + (detail ? 2 * batchTypes : tile ? batchTypes : 0)] ??= [])
    let chunk = batch[batch.length - 1]
    if (!chunk || chunk.parts.length === chunk.capacity) {
      chunk = new Chunk(
        chunk ? (spatial ? Math.min(chunkFaces, chunk.capacity * 4) : chunkFaces) : initial,
        !!tile,
      )
      batch.push(chunk)
    }
    const coords = tile ? atlasUV(detail ?? tile, rect, detail ? SurfaceAtlas.size : 2048) : rect
    chunk.face(part, vertex, corners[side], shade, coords, turns, !!tile && tile[2] >= 64)
  }
  for (const [index, part] of visible.entries()) {
    const local = perPart[index]
    batches = local.batches
    const k = simple(part.id),
      entity = part.kind === 'entity',
      state = part.state
    const cart = entity && k.endsWith('minecart')
    const boat = entity ? boatTexture(part) : undefined
    const modelParts = entity && (k === 'armor_stand' || boat) ? panels(part) : undefined
    let mirror = false
    const tint = filter.changes?.get(part) ?? (filter.path?.has(part) ? 0x39bbad : undefined)
    const storage =
      filter.inventory &&
      isStorage(part) &&
      (!filter.fillId || part.items.some((i) => i.id === filter.fillId))
    const cullSolid = !entity && !tint && !filter.inventory && solid(k)
    const dim =
      !tint && !entity && (filter.xray || (filter.inventory && !storage) || Boolean(filter.path))
    const type = tint
      ? opaque
      : !entity && glassBlock(k)
        ? dim
          ? dimGlass
          : glass
        : !entity && filteredCutout(k)
          ? dim
            ? dimCutout
            : cutout
          : dim
            ? ghost
            : /water|bubble_column|slime_block|honey_block|portal/.test(k)
              ? blended
              : opaque
    if (spatial) {
      const estimate =
        type === cutout || type === dimCutout
          ? local.cutoutCount * 6
          : type === glass || type === dimGlass
            ? local.glassCount * 6
            : local.size * 8
      initial = Math.min(chunkFaces, Math.max(32, estimate))
    }
    const base = new T.Vector3(...part.pos)
    if (part.offset) base.add(new T.Vector3(...part.offset))
    if (entity) base.sub(new T.Vector3(0.5, 0, 0.5))
    const rotation = new T.Quaternion()
    const rail = !entity && isRail(k)
    const bend = rail && k === 'rail' && /^(north|south)_(east|west)$/.test(state.shape)
    if (!entity && hasWater(k, part)) {
      const { heights, flowing, rotation: flowTurns } = water.surface(part.pos)
      const still = image('water_still')
      const flow = image('water_flow')
      const inset = 1 / 256
      const bottom = water.covered(part.pos, normals[3]) ? 0 : inset
      if (pack && !still && !flow && !rail) simplified++
      for (let side = 0; side < 6; side++) {
        if (water.covered(part.pos, normals[side])) continue
        const top = side === 2
        const wall = !top && side !== 3
        dir.fromArray(normals[side])
        // Keep the bottom off ice, and the sides off flush glass. Adjacent
        // top quads use exact shared corners, including across mesh batches.
        for (const j of corners[side]) {
          const h = heights[(j & 1) + ((j & 4) >> 1)]
          const v = vertex[j].set(j & 1 ? 1 : 0, j & 2 ? h : bottom, j & 4 ? 1 : 0)
          if (wall) v.addScaledVector(dir, -inset)
          else if (top && h === 1) v.y -= inset
          v.add(base)
        }
        const useFlow = !!flow && (wall || (top && flowing) || !still)
        const tile = useFlow ? flow : still
        const rect: UV = !useFlow ? [0, 0, 16, 16] : wall ? [0, 0, 8, 8] : [4, 4, 12, 12]
        shade.setHex(tint ?? color(k === 'bubble_column' ? k : 'water'))
        shade.multiplyScalar(0.76 + 0.28 * dir.dot(lamp))
        emit(
          part,
          side,
          dim ? ghost : tint ? opaque : blended,
          tile,
          rect,
          top && useFlow ? flowTurns : 0,
        )
      }
      if (!rail) continue
    }
    let chestFaces: (UV | undefined)[] | undefined
    let uvBox: number[] | undefined
    let entityTile: UV | undefined
    let bodyPos: T.Vector3 | undefined, bodyRot: T.Quaternion | undefined
    const draw = (lo: Vec, hi: Vec, col: number, element?: any, model?: any) => {
      const r = element?.rotation
      let scale: T.Vector3 | undefined
      let origin: T.Vector3 | undefined,
        local: T.Quaternion = identity
      if (r && Object.hasOwn(axis, r.axis)) {
        origin = new T.Vector3(...r.origin)
        local = new T.Quaternion().setFromAxisAngle(
          axis[r.axis as keyof typeof axis],
          r.angle * rad,
        )
        // Raised rails rotate a flat quad by 45 degrees. Restore its full
        // span perpendicular to the rotation axis so both ends meet the track.
        if (r.rescale && Math.abs(r.angle) <= 45) {
          scale = new T.Vector3().setScalar(1 / Math.cos(r.angle * rad))
          scale[r.axis as keyof typeof axis] = 1
        }
      }
      for (let j = 0; j < 8; j++) {
        const v = vertex[j].set(j & 1 ? hi[0] : lo[0], j & 2 ? hi[1] : lo[1], j & 4 ? hi[2] : lo[2])
        if (!element && !entity && k.endsWith('wall_torch')) {
          v.sub(new T.Vector3(8, 0, 8))
            .applyAxisAngle(axis.x, -Math.PI / 8)
            .add(new T.Vector3(8, 3.5, 15.5))
        }
        if (bodyPos && bodyRot) v.sub(bodyPos).applyQuaternion(bodyRot).add(bodyPos)
        if (origin) {
          v.sub(origin).applyQuaternion(local)
          if (scale) v.multiply(scale)
          v.add(origin)
        }
        if (!element && rail) {
          if (bend) {
            // A quarter circle from the north edge to the east edge.
            const r = 16 - v.x,
              t = (v.z * Math.PI) / 32
            v.set(16 - r * Math.cos(t), v.y, r * Math.sin(t))
          }
          if (state.shape === 'ascending_east') v.y += v.x
          if (state.shape === 'ascending_west') v.y += 16 - v.x
          if (state.shape === 'ascending_south') v.y += v.z
          if (state.shape === 'ascending_north') v.y += 16 - v.z
        }
        const center = cart ? cartPivot : pivot
        v.sub(center).applyQuaternion(rotation).add(center)
        if (entity && part.nbt.Small) {
          v.x = (v.x + 8) / 2
          v.z = (v.z + 8) / 2
          v.y /= 2
        }
        v.divideScalar(16).add(base)
      }
      for (let side = 0; side < 6; side++) {
        const label = sides[side],
          face = element?.faces?.[label]
        if ((element && !face) || (chestFaces && !chestFaces[side])) continue
        // Vanilla dust and rails include mirrored faces for a single paper-thin
        // surface. DoubleSide already renders its back. Drawing both gives
        // equal-depth fragments with conflicting lighting.
        const opposite = element?.faces?.[sides[side ^ 1]]
        const thickness = Math.abs(hi[side >> 1] - lo[side >> 1])
        const merged =
          opposite &&
          (k === 'redstone_wire' || rail) &&
          thickness === 0 &&
          opposite.texture === face.texture
        if (merged && side & 1) continue
        // Paired sheets (ladders, plants, bars) may have different UVs or
        // textures on each side. Keep both, but rasterize each only from its
        // own side. Some packs separate the planes by a fraction of a texel.
        const paired = !merged && opposite && (thickness <= 1 / 16 || model.innerFaces)
        const faceType =
          paired && (type === opaque || type === ghost) ? (dim ? dimCutout : cutout) : type
        dir.fromArray(normals[side])
        if (bodyPos && bodyRot) dir.applyQuaternion(bodyRot)
        dir.applyQuaternion(local).applyQuaternion(rotation)
        if (
          (face?.cullface || (!element && cullSolid)) &&
          !part.offset &&
          !entity &&
          !tint &&
          !filter.inventory
        ) {
          const [x, y, z] = part.pos
          const neighbor = occupied.get(
            `${x + Math.round(dir.x)},${y + Math.round(dir.y)},${z + Math.round(dir.z)}`,
          )
          if (neighbor && (!neighbor.includes('glass') || neighbor === k)) continue
        }
        const tile = entityTile ?? (face && pack && image(pack.texture(model, face.texture)))
        let uv: UV = [0, 0, 1, 1]
        if (tile) {
          uv = chestFaces?.[side] ?? face?.uv ?? defaultUV(label, lo, hi)
          if (entityTile && uvBox) {
            const [u, v, w, h, d, th, tw = 64] = uvBox
            const faceIndex = modelParts && (side >= 4 || (!mirror && side < 2)) ? side ^ 1 : side
            const [s, t, sw, sh] = [
              [u, v + d, d, h],
              [u + d + w, v + d, d, h],
              [u + d, v, w, d],
              [u + d + w, v, w, d],
              [u + d + w + d, v + d, w, h],
              [u + d, v + d, w, h],
            ][faceIndex]
            uv = [(s * 16) / tw, (t * 16) / th, ((s + sw) * 16) / tw, ((t + sh) * 16) / th]
            if (mirror) [uv[0], uv[2]] = [uv[2], uv[0]]
          }
        }
        shade.setHex(tint ?? (tile ? 0xffffff : col))
        if (!tint && face?.tintindex != null) {
          if (k === 'redstone_wire') shade.setHex(+state.power ? 0xff3321 : unpoweredDust)
          else if (/grass|leaves|vine/.test(k)) shade.setHex(0x87c667)
        }
        const light =
          0.63 + 0.42 * (element?.shade_direction_override === 'up' ? lamp.y : dir.dot(lamp))
        shade.multiplyScalar(light * (tile ? 1.12 : 1))
        emit(part, side, faceType, tile, uv, Math.round((face?.rotation ?? 0) / 90))
      }
    }
    const chest = pack && chestModel(part)
    const chestTile = chest && image(chest.texture)
    const falling = k === 'falling_block' && part.nbt?.BlockState
    const shapes =
      falling && pack && typeof falling.Name === 'string'
        ? pack.shape({ ...part, id: falling.Name, state: falling.Properties ?? {} })
        : (!entity || k === 'tnt') && pack
          ? pack.shape(part)
          : []
    if (shapes.length) {
      for (const { x, y, model } of shapes) {
        rotation.setFromEuler(new T.Euler(-x * rad, -y * rad, 0, 'YXZ'))
        for (const elem of model.elements) draw(elem.from, elem.to, 0xa9aeb9, elem, model)
      }
    } else if (chest && chestTile) {
      entityTile = chestTile
      rotation.setFromAxisAngle(axis.y, ((directions[state.facing] ?? 0) + 180) * rad)
      for (const piece of chest.pieces) {
        chestFaces = piece.rects
        draw(piece.from, piece.to, 0xcd812e)
      }
    } else if (!texturedDrops?.has(part)) {
      if (!entity && pack) simplified++
      const angle = entity
        ? -Number(part.nbt.Rotation?.[0] ?? 0) - (boat ? 90 : 0)
        : k.endsWith('sign') && !k.includes('wall')
          ? -Number(state.rotation ?? 0) * 22.5
          : (directions[state.facing] ?? 0)
      rotation.setFromAxisAngle(axis.y, angle * rad)
      if (bend)
        rotation.setFromAxisAngle(
          axis.y,
          (['north_east', 'south_east', 'south_west', 'north_west'].indexOf(state.shape) *
            -Math.PI) /
            2,
        )
      if (cart) {
        const rail = rails?.get(part.pos.map(Math.floor).join())
        const angles =
          part.railAngles ??
          (rail && railAngles({ id: simple(rail.id), pos: rail.pos, state: rail.state }))
        if (angles) rotation.setFromEuler(new T.Euler(0, angles[0], angles[1], 'YXZ'))
      }
      if (
        !entity &&
        ['dropper', 'dispenser', 'observer', 'piston', 'sticky_piston', 'piston_head'].includes(
          k,
        ) &&
        ['up', 'down'].includes(state.facing)
      )
        rotation.setFromAxisAngle(axis.x, state.facing === 'up' ? Math.PI / 2 : -Math.PI / 2)
      let i = 0
      for (const [x, y, z, w, h, d, c] of modelParts?.map((p) => p.box) ?? boxes(part)) {
        if (modelParts) {
          const panel = modelParts[i]
          entityTile = image(boat ?? '@armorstand/armorstand')
          uvBox = [
            ...panel.uv,
            w,
            h,
            d,
            boat?.startsWith('@chest_boat/') ? 128 : 64,
            boat ? 128 : 64,
          ]
          mirror = !!panel.mirror
          bodyPos = new T.Vector3(...panel.offset)
          const [rx, ry, rz] = panel.rotation
          bodyRot = new T.Quaternion().setFromEuler(
            new T.Euler(rx * rad, ry * rad, rz * rad, 'ZYX'),
          )
        } else if (cart) {
          entityTile = i < 5 ? image('@minecart/minecart') : undefined
          uvBox = [0, i === 0 ? 10 : 0, w, h, d, 32]
          bodyPos = undefined
          if (i < 5) {
            bodyPos = new T.Vector3(x + w / 2, y + h / 2, z + d / 2)
            bodyRot = new T.Quaternion().setFromAxisAngle(
              i === 0 ? axis.x : axis.y,
              ([-1, 0, 2, 1, -1][i] * Math.PI) / 2,
            )
          }
        }
        if (bend && d === 16) {
          for (let t = 0; t < 16; t += 2) draw([x, y, t], [x + w, y + h, t + 2], c)
        } else draw([x, y, z], [x + w, y + h, z + d], c)
        i++
      }
    }
    if (entity && filter.boxes) group.add(new T.Box3Helper(bounds(part), 0xe555ac))
  }
  const map = pack && textured ? (shared?.atlas ?? new T.CanvasTexture(pack.atlas)) : null
  if (map && !shared?.atlas) {
    map.colorSpace = T.SRGBColorSpace
    map.magFilter = T.NearestFilter
    map.minFilter = T.NearestFilter
    map.generateMipmaps = false
    if (shared) shared.atlas = map
  }
  const detailMap = detailed ? (shared?.surfaces ?? pack!.surfaces!.texture()) : null
  if (shared && detailMap) shared.surfaces = detailMap
  if (shared) shared.faces += count
  for (const { batches } of cells.values())
    batches.forEach((b, i) => {
      const type = i % batchTypes
      const texture = i < batchTypes ? null : i >= batchTypes * 2 ? detailMap : map
      for (const chunk of b) chunk.finish(group, texture, type, filter.opacity)
    })
  return simplified
}
