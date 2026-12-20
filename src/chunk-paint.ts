import { chunkMode } from './placement.ts'
import {
  inRect,
  locate,
  screen,
  inner,
  inset,
  mapSize,
  type ChunkMap,
  type XZ,
  type Tile,
} from './chunk-map.ts'

const base = { entity: '#d8f3e9', block: '#ffe9bd', full: '#e4e7f0' }
const ink = { entity: '#246f5f', block: '#925622', full: '#596380' }
export const mapKey = (map: ChunkMap) => [
  ...locate(map.view, inset + 0.01, inset + 0.01),
  ...locate(map.view, mapSize - inset - 0.01, mapSize - inset - 0.01),
]
export function drawMap(canvas: HTMLCanvasElement, map: ChunkMap, preview?: Set<string>) {
  const ctx = canvas.getContext('2d')!
  const scale = Math.min(devicePixelRatio || 1, 3) * 1.5
  const pixels = Math.round(mapSize * scale)
  if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels
  ctx.setTransform(pixels / mapSize, 0, 0, pixels / mapSize, 0, 0)
  ctx.clearRect(0, 0, mapSize, mapSize)
  const { view, plan } = map,
    s = view.scale
  const [x0, z0, x1, z1] = mapKey(map)
  const area = map.area()
  ctx.save()
  ctx.beginPath()
  ctx.rect(inset, inset, inner, inner)
  ctx.clip()
  const fill = (x: number, z: number, t?: Tile) => {
    const [a, b] = screen(view, x, z)
    const key = x + ',' + z,
      mode = chunkMode(plan, x, z)
    const size = Math.max(s, 1.5)
    const inset = s > 14 ? 2 : 0.6
    if (s < 4) {
      ctx.fillStyle = ink[mode]
      ctx.fillRect(a, b, size, size)
      return
    }
    ctx.fillStyle = base[mode]
    ctx.globalAlpha = t ? 1 : 0.48
    ctx.fillRect(a + 0.5, b + 0.5, s - 1, s - 1)
    ctx.globalAlpha = 1
    if (!t) {
      ctx.strokeStyle = '#b6bfd0'
      ctx.lineWidth = 0.7
      ctx.setLineDash([2, 2])
      ctx.strokeRect(a + 1, b + 1, s - 2, s - 2)
      ctx.setLineDash([])
    } else {
      const unit = (s - 2 * inset) / 16
      ctx.fillStyle = ink[mode]
      for (const id of t.columns.keys()) {
        const u = id % 16,
          v = Math.floor(id / 16)
        ctx.fillRect(
          a + inset + u * unit,
          b + inset + v * unit,
          Math.max(0.85, unit + 0.08),
          Math.max(0.85, unit + 0.08),
        )
      }
      for (const p of t.entities) {
        const px = a + inset + (p.pos[0] + map.origin[0] - 16 * x) * unit,
          pz = b + inset + (p.pos[2] + map.origin[2] - 16 * z) * unit
        ctx.beginPath()
        ctx.arc(px, pz, Math.max(1.5, Math.min(3.2, s / 18)), 0, 2 * Math.PI)
        ctx.fillStyle = '#ec4068'
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#fff'
        ctx.stroke()
      }
    }
    if (plan.overrides?.[key] && s >= 10) {
      ctx.fillStyle = '#7146ce'
      ctx.beginPath()
      ctx.moveTo(a + s - 2, b + 2)
      ctx.lineTo(a + s - 9, b + 2)
      ctx.lineTo(a + s - 2, b + 9)
      ctx.fill()
    }
  }
  if (s >= 4) {
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const key = x + ',' + z,
          t = map.tiles.get(key)
        if (t || inRect(area, x, z) || plan.overrides?.[key] || map.selected.has(key)) fill(x, z, t)
      }
  } else {
    // Never allocate the rectangle between widely separated subregions.
    for (const t of map.tiles.values()) fill(t.x, t.z, t)
  }
  function border([x, z]: XZ, color: string, shade: boolean) {
    const [a, b] = screen(view, x, z)
    if (shade) {
      ctx.fillStyle = color + '38'
      ctx.fillRect(a, b, s, s)
    }
    ctx.strokeStyle = color
    ctx.lineWidth = s >= 10 ? 2 : 1
    ctx.strokeRect(a + 1, b + 1, Math.max(2, s - 2), Math.max(2, s - 2))
  }
  if (!preview && !map.selected.size) {
    ctx.setLineDash([3, 3])
    border(map.cursor, '#6347db', false)
    ctx.setLineDash([])
  }
  for (const key of preview ?? map.selected)
    border(key.split(',').map(Number) as XZ, '#6347db', !!preview)
  if (map.hover) border(map.hover, '#304466', false)
  ctx.restore()
  ctx.fillStyle = '#646d85'
  ctx.font = '10px system-ui'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (s >= 18) {
    for (let x = x0; x <= x1; x++) {
      const u = screen(view, x + 0.5, 0)[0]
      if (u > 14 && u < 242 && ctx.measureText(String(x)).width <= s - 2)
        ctx.fillText(String(x), u, 249)
    }
    for (let z = z0; z <= z1; z++) {
      const v = screen(view, 0, z + 0.5)[1]
      if (v > 14 && v < 242 && String(z).length <= 2) ctx.fillText(String(z), 7, v)
    }
  }
  ctx.fillText('西', 7, 7)
  ctx.fillText('东', 249, 7)
  ctx.fillText('北 ↑', 128, 7)
}
