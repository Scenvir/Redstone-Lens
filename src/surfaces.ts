import * as T from 'three'
import type { RenderItem } from 'three/src/renderers/webgl/WebGLRenderLists.js'
import { preference, rememberPreference } from './preferences.ts'
import type { Part, Vec } from './litematic.ts'
import type { UV } from './assets.ts'

export const defaultTransparency = 35
export function glassTransparency(value: unknown = preference('glassTransparency')) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : defaultTransparency
}
export const glassBlock = (k: string) => /^(?:(?:tinted|[a-z_]+_stained)_)?glass(?:_pane)?$/.test(k)
// Dense perforated textures benefit from isolated mip levels. Sparse single
// lines (bars, vines, etc.) would disappear at the alpha cutoff if averaged.
export const filteredCutout = (k: string) =>
  k.endsWith('_leaves') || k === 'scaffolding' || k.endsWith('copper_grate')

// Downsample isolated 32 × 32 tiles, ending at one texel per tile. The main
// atlas has non-aligned gutters and sheets that must never bleed into a leaf.
export class SurfaceAtlas {
  static readonly size = 512
  private tiles = new Map<UV, UV>()
  readonly levels: HTMLCanvasElement[] = []
  constructor() {
    for (let size = SurfaceAtlas.size; size >= SurfaceAtlas.size / 32; size /= 2) {
      const c = document.createElement('canvas')
      c.width = c.height = size
      this.levels.push(c)
    }
  }
  tile(uv: UV) {
    return this.tiles.get(uv)
  }
  add(source: HTMLCanvasElement, tiles: Iterable<UV>) {
    const columns = SurfaceAtlas.size / 32
    const start = this.tiles.size
    const ctx = this.levels[0].getContext('2d')!
    for (const uv of tiles) {
      if (this.tiles.has(uv)) continue
      const n = this.tiles.size
      if (n === columns * columns) return false
      const x = (n % columns) * 32,
        y = Math.floor(n / columns) * 32
      ctx.drawImage(source, ...uv, x, y, 32, 32)
      this.tiles.set(uv, [x, y, 32, 32])
    }
    if (this.tiles.size !== start) {
      for (let i = 1; i < this.levels.length; i++) {
        const c = this.levels[i],
          dest = c.getContext('2d')!
        dest.globalCompositeOperation = 'copy'
        dest.drawImage(this.levels[i - 1], 0, 0, c.width, c.height)
      }
    }
    return true
  }
  texture() {
    const tex = new T.CanvasTexture(this.levels[0])
    tex.colorSpace = T.SRGBColorSpace
    tex.magFilter = T.NearestFilter
    tex.minFilter = T.NearestMipmapLinearFilter
    tex.generateMipmaps = false
    tex.mipmaps = this.levels
    return tex
  }
}

type GlassMesh = T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
export function applyGlass(mesh: GlassMesh, background: number, value = glassTransparency()) {
  const strength = (100 - value) / 100
  mesh.material.opacity = mesh.userData.ghost ? background * strength : strength
  mesh.visible = strength > 0
}
export function changeGlass(root: T.Group, value: number, background: number) {
  const next = glassTransparency(value)
  rememberPreference('glassTransparency', next)
  root.traverse((obj) => {
    if (obj.userData.glass) applyGlass(obj as GlassMesh, background, next)
  })
}

// For a ray through a voxel grid, each crossed cell is one Manhattan step
// farther from the eye. Turning in place never changes this order. For an
// orthographic camera only the signs of the viewing direction matter.
export class GlassOrder {
  cellDepth = 0
  blockDepth = 0
  private min: Vec = [Infinity, Infinity, Infinity]
  private max: Vec = [-Infinity, -Infinity, -Infinity]
  private previous: Vec = [NaN, NaN, NaN]
  private order: number[] = []
  private perspective?: boolean
  private parts: Part[]
  constructor(parts: Part[]) {
    this.parts = parts
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (i && parts[i - 1] === p) continue
      this.order.push(i)
      for (let a = 0; a < 3; a++) {
        this.min[a] = Math.min(this.min[a], p.pos[a])
        this.max[a] = Math.max(this.max[a], p.pos[a])
      }
    }
  }
  update(mesh: GlassMesh, camera: T.Camera) {
    const perspective = (camera as T.PerspectiveCamera).isPerspectiveCamera === true
    const view = camera.matrixWorldInverse.elements
    this.cellDepth = this.blockDepth = 0
    let changed = this.perspective !== perspective
    for (let a = 0; a < 3; a++) {
      const lo = this.min[a],
        hi = this.max[a]
      const eye = perspective
        ? Math.floor(camera.position.getComponent(a))
        : view[2 + a * 4] >= 0
          ? Infinity
          : -Infinity
      const cell = Math.min(hi + 1, Math.max(lo - 1, eye))
      const center = (lo + hi) / 2,
        region = Math.floor(center / 32)
      if (perspective) {
        this.cellDepth += Math.abs(region - Math.floor(eye / 32))
        this.blockDepth += Math.abs(center - eye)
      } else {
        const direction = eye > 0 ? -1 : 1
        this.cellDepth += region * direction
        this.blockDepth += center * direction
      }
      if (this.previous[a] !== cell) changed = true
      this.previous[a] = cell
    }
    this.perspective = perspective
    if (!changed || this.order.length <= 1) return
    const [x, y, z] = this.previous
    const depth = (i: number) => {
      const v = this.parts[i].pos
      return Math.abs(v[0] - x) + Math.abs(v[1] - y) + Math.abs(v[2] - z)
    }
    this.order.sort((i, j) => depth(j) - depth(i) || i - j)
    const index = mesh.geometry.index!
    let n = 0
    for (const start of this.order) {
      for (let i = start; i < this.parts.length && this.parts[i] === this.parts[start]; i++) {
        const v = i * 4
        index.array[n++] = v
        index.array[n++] = v + 2
        index.array[n++] = v + 1
        index.array[n++] = v
        index.array[n++] = v + 3
        index.array[n++] = v + 2
      }
    }
    index.needsUpdate = true
  }
}

// Three normally breaks ties using projected Z. That value changes when
// looking around without moving. Keep separate glass batches stable too.
export function transparentSort(a: RenderItem, b: RenderItem) {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  const first: GlassOrder | undefined = a.object.userData.glass,
    second: GlassOrder | undefined = b.object.userData.glass
  if (first && second)
    return second.cellDepth - first.cellDepth || second.blockDepth - first.blockDepth || a.id - b.id
  return b.z - a.z || a.id - b.id
}
