import * as T from 'three'
import { chunkMode, type ChunkMode } from './placement'
import { inRect, splitKey, type ChunkMap, type XZ } from './chunk-map'
import { clear } from './mesh'

// Two batched draw calls for the ground layer, independent of the block mesh.
const colors = { entity: 0x46b795, block: 0xe2a225, full: 0x7784a6 }
function batch(group: T.Group, map: ChunkMap, floor: number, highlight = false) {
  const vertices: number[] = [],
    tints: number[] = [],
    edges: number[] = [],
    strokes: number[] = []
  const rgb = new T.Color()
  const paint = (list: number[], color: number, n: number) => {
    rgb.setHex(color)
    for (let i = 0; i < n; i++) list.push(rgb.r, rgb.g, rgb.b)
  }
  const tile = (cx: number, cz: number, mode: ChunkMode, occupied: boolean, hover = false) => {
    const x = 16 * cx - map.origin[0],
      z = 16 * cz - map.origin[2],
      a = x + 16,
      b = z + 16
    const y = floor + (highlight ? 0.025 : 0)
    const color = highlight ? (hover ? 0x1a8bd9 : 0x734ae4) : colors[mode]
    const manual = !!map.plan.overrides?.[cx + ',' + cz]
    if (occupied || highlight || manual) {
      vertices.push(x, y, z, x, y, b, a, y, b, x, y, z, a, y, b, a, y, z)
      paint(tints, color, 6)
    }
    const line = highlight ? color : occupied || manual ? colors[mode] : 0xaab4ce
    if (occupied || highlight) {
      edges.push(x, y, z, a, y, z, a, y, z, a, y, b, a, y, b, x, y, b, x, y, b, x, y, z)
      paint(strokes, line, 8)
    } else {
      for (let j = 0; j < 16; j += 2)
        edges.push(
          x + j,
          y,
          z,
          x + j + 1,
          y,
          z,
          x + j,
          y,
          b,
          x + j + 1,
          y,
          b,
          x,
          y,
          z + j,
          x,
          y,
          z + j + 1,
          a,
          y,
          z + j,
          a,
          y,
          z + j + 1,
        )
      paint(strokes, line, 64)
    }
  }
  if (highlight) {
    for (const key of map.selected) {
      const [x, z] = splitKey(key)
      tile(x, z, chunkMode(map.plan, x, z), true)
    }
    if (map.hover) tile(...map.hover, chunkMode(map.plan, ...map.hover), true, true)
  } else {
    const area = map.area()
    const [x, z, a, b] = area
    // Do not enumerate the empty span between distant regions.
    const dense = (a - x + 1) * (b - z + 1) <= 4096
    if (dense) {
      for (let i = x; i <= a; i++)
        for (let j = z; j <= b; j++)
          tile(i, j, chunkMode(map.plan, i, j), map.tiles.has(i + ',' + j))
    } else {
      for (const t of map.tiles.values()) tile(t.x, t.z, chunkMode(map.plan, t.x, t.z), true)
    }
    for (const key of Object.keys(map.plan.overrides ?? {})) {
      const [i, j] = splitKey(key)
      if (dense ? !inRect(area, i, j) : !map.tiles.has(key))
        tile(i, j, chunkMode(map.plan, i, j), false)
    }
  }
  const geometry = (positions: number[], colors: number[]) => {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    return geo
  }
  if (vertices.length) {
    const fill = new T.Mesh(
      geometry(vertices, tints),
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: highlight ? 0.23 : 0.095,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    fill.renderOrder = highlight ? 2 : 1
    group.add(fill)
  }
  if (edges.length) {
    const lines = new T.LineSegments(
      geometry(edges, strokes),
      new T.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: highlight ? 1 : 0.72,
        depthWrite: false,
        depthTest: !highlight,
      }),
    )
    lines.renderOrder = highlight ? 4 : 2
    group.add(lines)
  }
}
export class ChunkOverlay {
  readonly base = new T.Group()
  readonly highlight = new T.Group()
  private signature = ''
  private label?: T.Sprite
  constructor(private tag: (lines: string[], sign: boolean) => T.Sprite) {}
  update(map: ChunkMap | undefined, grid: boolean, floor: number) {
    const active = map && (grid || map.visible)
    const signature = active ? [map.layoutVersion, map.margin, floor].join('/') : ''
    if (this.signature !== signature) {
      clear(this.base)
      if (active) batch(this.base, map, floor)
      this.signature = signature
    }
    clear(this.highlight)
    this.label = undefined
    if (!active || (!map.hover && !map.selected.size)) return
    batch(this.highlight, map, floor, true)
    const pos: XZ = map.hover ?? map.cursor
    const label = this.tag([pos[0] + ', ' + pos[1]], false)
    label.position.set(
      pos[0] * 16 + 8 - map.origin[0],
      floor + 0.2,
      pos[1] * 16 + 8 - map.origin[2],
    )
    this.label = label
    this.highlight.add(label)
  }
  resize(scale: number, camera?: T.PerspectiveCamera) {
    if (!this.label) return
    if (camera) {
      const depth = -this.label.position.clone().applyMatrix4(camera.matrixWorldInverse).z
      this.label.visible = depth >= camera.near && depth <= camera.far
      scale /= Math.max(camera.near, depth)
    } else this.label.visible = true
    this.label.scale.set(96 / scale, 24 / scale, 1)
  }
}
