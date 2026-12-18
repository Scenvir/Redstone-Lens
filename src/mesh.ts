import * as T from 'three'
import { boxes, isStorage } from './models.ts'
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
export interface Filters {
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
  boxes: boolean
  changes?: Map<Part, number>
}
export function included(p: Part, f: Filters) {
  return (
    (p.kind === 'block' || (f.entities && (f.invisible || !p.nbt?.Invisible))) &&
    p.pos.every((n, i) => Math.floor(n) >= f.lo[i] && Math.floor(n) <= f.hi[i])
  )
}
export function center(p: Part) {
  const v = new T.Vector3(...p.pos)
  return p.kind === 'block' ? v.addScalar(0.5) : v
}
export function bounds(p: Part) {
  const a = new T.Vector3(...p.pos)
  if (p.kind === 'block') return new T.Box3(a, a.clone().addScalar(1))
  const k = simple(p.id)
  const [w, h] =
    k === 'armor_stand'
      ? p.nbt.Small
        ? [0.25, 0.9875]
        : [0.5, 1.975]
      : k.includes('minecart')
        ? [0.98, 0.7]
        : k.includes('boat')
          ? [1.375, 0.5625]
          : k.includes('frame')
            ? [0.8, 0.8]
            : [0.38, 0.38]
  return new T.Box3(
    a.clone().add(new T.Vector3(-w / 2, 0, -w / 2)),
    a.clone().add(new T.Vector3(w / 2, h, w / 2)),
  )
}
export function clear(group: T.Object3D) {
  const maps = new Set<T.Texture>()
  group.traverse((obj: any) => {
    obj.geometry?.dispose()
    if (obj.material) {
      if (obj.material.map) maps.add(obj.material.map)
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

class Chunk {
  vertices: Float32Array
  colors: Uint16Array
  uv?: Float32Array
  parts: Part[] = []
  readonly capacity: number
  constructor(capacity: number, textured: boolean) {
    this.capacity = capacity
    this.vertices = new Float32Array(capacity * 12)
    this.colors = new Uint16Array(capacity * 12)
    if (textured) this.uv = new Float32Array(capacity * 8)
  }
  face(p: Part, verts: T.Vector3[], order: number[], c: T.Color, uv: UV, rotation: number) {
    const start = this.parts.length * 4
    const r = Math.min(65535, Math.round(c.r * 65535)),
      g = Math.min(65535, Math.round(c.g * 65535)),
      b = Math.min(65535, Math.round(c.b * 65535))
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
        this.uv[(start + j) * 2] = uv[t === 1 || t === 2 ? 2 : 0]
        this.uv[(start + j) * 2 + 1] = uv[t >= 2 ? 3 : 1]
      }
    }
    this.parts.push(p)
  }
  finish(scene: T.Group, map: T.Texture | null, opacity: number, ghost: boolean) {
    const n = this.parts.length
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(this.vertices.subarray(0, n * 12), 3))
    g.setAttribute('color', new T.BufferAttribute(this.colors.subarray(0, n * 12), 3, true))
    if (this.uv) g.setAttribute('uv', new T.BufferAttribute(this.uv.subarray(0, n * 8), 2))
    g.setIndex(new T.BufferAttribute(quadIndices.subarray(0, n * 6), 1))
    const m = new T.MeshBasicMaterial({
      map,
      vertexColors: true,
      side: T.DoubleSide,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity === 1,
      alphaTest: opacity === 1 ? 0.4 : 0.012,
    })
    const mesh = new T.Mesh(g, m)
    mesh.userData.parts = this.parts
    mesh.userData.ghost = ghost
    mesh.renderOrder = opacity < 1 ? 1 : 0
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
const solid = (k: string) =>
  /^(?:white_concrete|stone|smooth_quartz|quartz_block|obsidian|iron_block|stone_bricks|[a-z_]+_planks|[a-z_]+_wool|[a-z_]+_concrete|dirt|cobblestone|redstone_block|glass|.*_stained_glass)$/.test(
    k,
  )
export function assemble(
  group: T.Group,
  parts: Part[],
  filter: Filters,
  pack?: Pack,
  texturedDrops?: ReadonlySet<Part>,
) {
  const batches = Array.from({ length: 6 }, (): Chunk[] => [])
  let count = 0
  const visible = parts.filter((p) => included(p, filter))
  const occupied = new Map<string, string>()
  for (const p of visible)
    if (!filter.inventory && p.kind === 'block' && solid(simple(p.id)))
      occupied.set(p.pos.join(), simple(p.id))
  const identity = new T.Quaternion()
  const lamp = new T.Vector3(0.35, 0.9, -0.34).normalize()
  const vertex = Array.from({ length: 8 }, () => new T.Vector3())
  const dir = new T.Vector3(),
    shade = new T.Color(),
    pivot = new T.Vector3(8, 8, 8)
  let simplified = 0
  for (const part of visible) {
    const k = simple(part.id),
      entity = part.kind === 'entity',
      state = part.state
    const tint = filter.changes?.get(part) ?? (filter.path?.has(part) ? 0x39bbad : undefined)
    const storage =
      filter.inventory &&
      isStorage(part) &&
      (!filter.fillId || part.items.some((i) => i.id === filter.fillId))
    const cullSolid = !entity && !tint && !filter.inventory && solid(k)
    const dim =
      !tint && !entity && (filter.xray || (filter.inventory && !storage) || Boolean(filter.path))
    const translucent = /glass|water|bubble_column|slime_block|honey_block|portal/.test(k)
    const type = dim ? 2 : translucent && !tint ? 1 : 0
    const base = new T.Vector3(...part.pos)
    if (entity) base.sub(new T.Vector3(0.5, 0, 0.5))
    const rotation = new T.Quaternion()
    let uvBox: number[] | undefined
    let entityTile: UV | undefined
    let bodyPos: T.Vector3 | undefined, bodyRot: T.Quaternion | undefined
    const draw = (lo: Vec, hi: Vec, col: number, element?: any, model?: any) => {
      const r = element?.rotation
      let origin: T.Vector3 | undefined,
        local: T.Quaternion = identity
      if (r && Object.hasOwn(axis, r.axis)) {
        origin = new T.Vector3(...r.origin)
        local = new T.Quaternion().setFromAxisAngle(axis[r.axis as keyof typeof axis], r.angle * rad)
      }
      for (let j = 0; j < 8; j++) {
        const v = vertex[j].set(j & 1 ? hi[0] : lo[0], j & 2 ? hi[1] : lo[1], j & 4 ? hi[2] : lo[2])
        if (!element && !entity && k.endsWith('wall_torch')) {
          v.sub(new T.Vector3(8, 0, 8))
            .applyAxisAngle(axis.x, -Math.PI / 8)
            .add(new T.Vector3(8, 3.5, 15.5))
        }
        if (bodyPos && bodyRot) v.sub(bodyPos).applyQuaternion(bodyRot).add(bodyPos)
        if (origin) v.sub(origin).applyQuaternion(local).add(origin)
        v.sub(pivot).applyQuaternion(rotation).add(pivot)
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
        if (element && !face) continue
        dir.fromArray(normals[side]).applyQuaternion(local).applyQuaternion(rotation)
        if ((face?.cullface || (!element && cullSolid)) && !entity && !tint && !filter.inventory) {
          const [x, y, z] = part.pos
          const neighbor = occupied.get(
            `${x + Math.round(dir.x)},${y + Math.round(dir.y)},${z + Math.round(dir.z)}`,
          )
          if (neighbor && (!neighbor.includes('glass') || neighbor === k)) continue
        }
        if (++count > 1050000) throw Error('可见几何过多，请缩小层范围或分区导出')
        const tile = entityTile ?? (face && pack?.images.get(pack.texture(model, face.texture)))
        const uv: UV = [0, 0, 1, 1]
        if (tile) {
          let a = face?.uv ?? defaultUV(label, lo, hi)
          if (entityTile && uvBox) {
            const [u, v, w, h, d, th] = uvBox
            const [s, t, sw, sh] = [
              [u, v + d, d, h],
              [u + d + w, v + d, d, h],
              [u + d, v, w, d],
              [u + d + w, v, w, d],
              [u + d + w + d, v + d, w, h],
              [u + d, v + d, w, h],
            ][side]
            a = [s / 4, (t * 16) / th, (s + sw) / 4, ((t + sh) * 16) / th]
          }
          for (let i = 0; i < 4; i++) {
            const n = (tile[i % 2] + 0.4 + a[i] * 1.95) / 2048
            uv[i] = i % 2 ? 1 - n : n
          }
        }
        shade.setHex(tint ?? (tile ? 0xffffff : col))
        if (!tint && face?.tintindex != null) {
          if (k === 'redstone_wire') shade.setHex(+state.power ? 0xff3321 : 0xae192d)
          else if (/grass|leaves|vine/.test(k)) shade.setHex(0x87c667)
        }
        const light = 0.63 + 0.42 * dir.dot(lamp)
        shade.multiplyScalar(light * (tile ? 1.12 : 1))
        const batch = batches[type + (tile ? 3 : 0)]
        let chunk = batch[batch.length - 1]
        if (!chunk || chunk.parts.length === chunk.capacity) {
          chunk = new Chunk(batch.length ? chunkFaces : 1024, !!tile)
          batch.push(chunk)
        }
        chunk.face(part, vertex, corners[side], shade, uv, Math.round((face?.rotation ?? 0) / 90))
      }
    }
    const shapes = !entity && pack ? pack.shape(part) : []
    if (shapes.length) {
      for (const { x, y, model } of shapes) {
        rotation.setFromEuler(new T.Euler(-x * rad, -y * rad, 0, 'YXZ'))
        for (const elem of model.elements) draw(elem.from, elem.to, 0xa9aeb9, elem, model)
      }
    } else if (!texturedDrops?.has(part)) {
      if (!entity && pack) simplified++
      const angle = entity
        ? -Number(part.nbt.Rotation?.[0] ?? 0)
        : k.endsWith('sign') && !k.includes('wall')
          ? -Number(state.rotation ?? 0) * 22.5
          : (directions[state.facing] ?? 0)
      rotation.setFromAxisAngle(axis.y, angle * rad)
      if (
        !entity &&
        ['dropper', 'dispenser', 'observer', 'piston', 'sticky_piston', 'piston_head'].includes(k) &&
        ['up', 'down'].includes(state.facing)
      )
        rotation.setFromAxisAngle(axis.x, state.facing === 'up' ? Math.PI / 2 : -Math.PI / 2)
      let i = 0
      const standUV = [
        [0, 32],
        [8, 0],
        [16, 0],
        [40, 16],
        [48, 16],
        [0, 48],
        [0, 26],
        [0, 0],
        [24, 0],
        [32, 16],
      ]
      for (const [x, y, z, w, h, d, c] of boxes(part)) {
        if (entity && k === 'armor_stand') {
          const j = i + (part.nbt.NoBasePlate ? 1 : 0)
          entityTile = pack?.images.get('@armorstand/armorstand')
          uvBox = [...standUV[j], w, h, d, 64]
          const name = [
            '',
            'RightLeg',
            'Body',
            'LeftLeg',
            'Body',
            'Body',
            'Body',
            'Head',
            'RightArm',
            'LeftArm',
          ][j]
          const pose = part.nbt.Pose?.[name]
          if (Array.isArray(pose)) {
            bodyPos = new T.Vector3(x + w / 2, j === 7 ? 23 : y + h, z + d / 2)
            bodyRot = new T.Quaternion().setFromEuler(
              new T.Euler(-pose[0] * rad, pose[1] * rad, -pose[2] * rad, 'ZYX'),
            )
          } else bodyPos = undefined
        } else if (entity && (k.includes('minecart') || k.includes('boat'))) {
          entityTile = pack?.images.get(
            k.includes('minecart') ? '@minecart/minecart' : '@boat/' + k.replace(/(_chest)?_boat$/, ''),
          )
          uvBox = k.includes('minecart') ? [4, 13, 10, 3, 1, 32] : [5, 5, 10, 3, 1, 64]
        }
        draw([x, y, z], [x + w, y + h, z + d], c)
        i++
      }
    }
    if (entity && filter.boxes) group.add(new T.Box3Helper(bounds(part), 0xe555ac))
  }
  const map = pack && batches.slice(3).some((b) => b.length) ? new T.CanvasTexture(pack.atlas) : null
  if (map) {
    map.colorSpace = T.SRGBColorSpace
    map.magFilter = T.NearestFilter
    map.minFilter = T.NearestFilter
    map.generateMipmaps = false
  }
  batches.forEach((b, i) =>
    b.forEach((chunk) =>
      chunk.finish(group, i >= 3 ? map : null, [1, 0.36, filter.opacity][i % 3], i % 3 === 2),
    ),
  )
  return simplified
}
