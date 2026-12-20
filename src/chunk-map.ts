import type { Part, Vec } from './litematic.ts'
import { chunkMode, worldChunk, type ChunkPlan, type ChunkMode } from './placement.ts'

export type XZ = [number, number]
export type Rect = [number, number, number, number]
export type Tile = {
  x: number
  z: number
  blocks: number
  columns: Map<number, number>
  entities: Set<Part>
}
type Address = { key: string; column: number }
export const modeNames = { entity: '实体运算', block: '仅方块运算', full: '边界加载' }
export const modes = Object.keys(modeNames) as ChunkMode[]
export const maxBrush = 4096
export const splitKey = (key: string) => key.split(',').map(Number) as XZ
export const inRect = ([a, b, c, d]: Rect, x: number, z: number) =>
  x >= a && x <= c && z >= b && z <= d
export function rectangle([x, z]: XZ, [a, b]: XZ): Rect {
  return [Math.min(x, a), Math.min(z, b), Math.max(x, a), Math.max(z, b)]
}
export function boxKeys([x, z, a, b]: Rect) {
  if ((a - x + 1) * (b - z + 1) > maxBrush) return
  const keys = new Set<string>()
  for (let i = x; i <= a; i++) for (let j = z; j <= b; j++) keys.add(i + ',' + j)
  return keys
}
// Fill gaps between pointer samples on fast strokes.
export function stroke(keys: Set<string>, [x, z]: XZ, [a, b]: XZ) {
  const n = Math.max(1, Math.abs(x - a), Math.abs(z - b))
  if (n > maxBrush) return false
  for (let i = 0; i <= n; i++) {
    keys.add(Math.round(x + ((a - x) * i) / n) + ',' + Math.round(z + ((b - z) * i) / n))
    if (keys.size > maxBrush) return false
  }
  return true
}
export function fixedArea(tiles: Iterable<Tile>): NonNullable<ChunkPlan['fixed']> {
  const fixed: NonNullable<ChunkPlan['fixed']> = {}
  for (const { x, z } of tiles) {
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = z - 1; j <= z + 1; j++) fixed[i + ',' + j] ??= 'block'
    fixed[x + ',' + z] = 'entity'
  }
  return fixed
}
export function editPlan(plan: ChunkPlan, keys: Iterable<string>, mode?: ChunkMode): ChunkPlan {
  const overrides = { ...plan.overrides }
  for (const key of keys) {
    if (mode) overrides[key] = mode
    else delete overrides[key]
  }
  return { ...plan, overrides: Object.keys(overrides).length ? overrides : undefined }
}

export const mapSize = 256
export const inset = 16
export const inner = mapSize - 2 * inset
export type Camera2D = { x: number; z: number; scale: number }
export function fit([x, z, a, b]: Rect, margin: number): Camera2D {
  return {
    x: (x + a + 1) / 2,
    z: (z + b + 1) / 2,
    scale: inner / Math.max(1, a - x + 1 + 2 * margin, b - z + 1 + 2 * margin),
  }
}
export function screen(view: Camera2D, x: number, z: number): XZ {
  return [mapSize / 2 + (x - view.x) * view.scale, mapSize / 2 + (z - view.z) * view.scale]
}
export function locate(view: Camera2D, px: number, py: number): XZ {
  return [
    Math.floor(view.x + (px - mapSize / 2) / view.scale),
    Math.floor(view.z + (py - mapSize / 2) / view.scale),
  ]
}
export function zoom(view: Camera2D, ratio: number, minimum: number, px = 128, py = 128): Camera2D {
  const scale = Math.min(inner, Math.max(minimum, view.scale * ratio))
  const step = 1 / view.scale - 1 / scale
  return { x: view.x + (px - 128) * step, z: view.z + (py - 128) * step, scale }
}

// The projection's occupied columns and entity positions are independent of
// filters, layer cuts and camera visibility. Only changed parts need indexing.
export class ChunkMap {
  tiles = new Map<string, Tile>()
  private addresses = new Map<Part, Address>()
  origin: Vec = [0, 0, 0]
  plan: ChunkPlan = {}
  initial = 0
  layoutVersion = 0
  margin = 1
  extent: Rect = [0, 0, 0, 0]
  view = fit(this.extent, 1)
  cursor: XZ = [0, 0]
  selected = new Set<string>()
  hover?: XZ
  open = false
  visible = false
  angle = 0
  private listeners = new Set<() => void>()
  private revision = 0
  private gridListeners = new Set<() => void>()
  snapshot = () => this.revision
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  onGrid(fn: () => void) {
    this.gridListeners.add(fn)
    return () => {
      this.gridListeners.delete(fn)
    }
  }
  emit(grid = true) {
    this.revision++
    if (grid) for (const fn of this.gridListeners) fn()
    for (const fn of this.listeners) fn()
  }
  setAngle(angle: number) {
    if (angle === this.angle) return
    this.angle = angle
    if (this.visible) this.emit(false)
  }
  reset(parts: Part[], origin: Vec) {
    this.layoutVersion++
    this.origin = origin
    this.tiles.clear()
    this.addresses.clear()
    for (const p of parts) this.updatePart(p)
    this.initial = this.addresses.size
    this.cursor = worldChunk([0, 0, 0], origin)
    this.extent = this.bounds()
    this.view = fit(this.extent, this.margin)
    const [x, z] = this.extent
    this.cursor = this.tiles.has(x + ',' + z)
      ? [x, z]
      : splitKey(this.tiles.keys().next().value ?? this.cursor.join())
    this.selected.clear()
    this.hover = undefined
    this.emit()
  }
  private updatePart(p: Part) {
    const old = this.addresses.get(p)
    const [x, z] = worldChunk(p.pos, this.origin)
    const key = x + ',' + z
    const column =
      p.kind === 'entity'
        ? -1
        : Math.floor(p.pos[0] + this.origin[0]) -
          x * 16 +
          16 * (Math.floor(p.pos[2] + this.origin[2]) - z * 16)
    if (!p.hidden && old?.key === key && old.column === column) return false
    if (!old && p.hidden) return false
    if (old) {
      const t = this.tiles.get(old.key)!
      if (old.column < 0) t.entities.delete(p)
      else {
        t.blocks--
        const n = t.columns.get(old.column)! - 1
        if (n) t.columns.set(old.column, n)
        else t.columns.delete(old.column)
      }
      if (!t.blocks && !t.entities.size) {
        this.tiles.delete(old.key)
        this.layoutVersion++
      }
      this.addresses.delete(p)
    }
    if (!p.hidden) {
      let t = this.tiles.get(key)
      if (!t) {
        this.layoutVersion++
        t = { x, z, blocks: 0, columns: new Map(), entities: new Set() }
        this.tiles.set(key, t)
      }
      if (column < 0) t.entities.add(p)
      else {
        t.blocks++
        t.columns.set(column, (t.columns.get(column) ?? 0) + 1)
      }
      this.addresses.set(p, { key, column })
    }
    return true
  }
  refresh(changes: Iterable<Part>) {
    const layout = this.layoutVersion
    let dirty = false
    for (const p of changes) if (this.updatePart(p)) dirty = true
    // Grow the managed area without shifting the map at each crossing.
    if (dirty && layout !== this.layoutVersion) {
      const [x, z, a, b] = this.bounds()
      const [l, t, r, d] = this.extent
      this.extent = [Math.min(x, l), Math.min(z, t), Math.max(a, r), Math.max(b, d)]
      this.emit()
    } else if (dirty && this.visible) this.emit(false)
  }
  bounds(): Rect {
    let x = Infinity,
      z = Infinity,
      a = -Infinity,
      b = -Infinity
    for (const t of this.tiles.values()) {
      x = Math.min(t.x, x)
      z = Math.min(t.z, z)
      a = Math.max(t.x, a)
      b = Math.max(t.z, b)
    }
    return x === Infinity ? [...this.cursor, ...this.cursor] : [x, z, a, b]
  }
  area(): Rect {
    const [x, z, a, b] = this.extent,
      m = this.margin
    return [x - m, z - m, a + m, b + m]
  }
  fitAll(margin = this.margin) {
    this.margin = margin
    this.view = fit(this.extent, margin)
    this.emit()
  }
  setHover(next?: XZ) {
    if (this.hover?.join() === next?.join()) return
    this.hover = next
    this.emit()
  }
  clearSelection() {
    this.selected.clear()
    this.hover = undefined
    this.emit()
  }
  select(pos: XZ, keys = new Set([pos.join()]), reveal = false) {
    this.cursor = pos
    this.selected = keys
    if (reveal) {
      const [x, z] = screen(this.view, pos[0] + 0.5, pos[1] + 0.5)
      if (Math.max(Math.abs(x - 128), Math.abs(z - 128)) > inner / 2 - this.view.scale / 2)
        this.view = { ...this.view, x: pos[0] + 0.5, z: pos[1] + 0.5 }
    }
    this.emit()
  }
  counts() {
    const count = { entity: 0, block: 0, full: 0 }
    for (const t of this.tiles.values()) count[chunkMode(this.plan, t.x, t.z)]++
    return count
  }
}
