import type { Part, Vec } from './litematic.ts'

export const isRail = (id: string) => /^(?:powered_|detector_|activator_)?rail$/.test(id)
export const hasWater = (id: string, p: Part) =>
  id === 'water' || id === 'bubble_column' || (isRail(id) && p.state.waterlogged === 'true')

// Keep one surface index per scene update across live mesh batches. Slicing
// opens faces but preserves the saved slope.
export class WaterGrid {
  private heights = new Map<string, number>()
  private visible = new Set<string>()

  remove(key: string) {
    this.heights.delete(key)
    this.visible.delete(key)
  }
  add(p: Part, visible: boolean) {
    const key = p.pos.join()
    const level = Number(p.state.level)
    // Levels 8..15 are falling water. A source is eight ninths of a block.
    this.heights.set(key, level > 0 && level < 8 ? 8 - level : 8)
    if (visible) this.visible.add(key)
  }

  covered([x, y, z]: Vec, [dx, dy, dz]: number[]) {
    return this.visible.has(`${x + dx},${y + dy},${z + dz}`)
  }

  // Evaluate each world-space corner in the same order from both adjacent
  // cells. Give near-full water extra weight, as in Java's liquid renderer.
  private corner(x: number, y: number, z: number) {
    let sum = 0,
      weights = 0
    for (let i = x - 1; i <= x; i++)
      for (let j = z - 1; j <= z; j++) {
        const h = this.heights.get(`${i},${y},${j}`)
        if (h == null) continue
        if (this.heights.has(`${i},${y + 1},${j}`)) return 1
        const weight = h === 8 ? 10 : 1
        sum += h * weight
        weights += weight
      }
    return weights ? sum / (9 * weights) : 8 / 9
  }

  surface([x, y, z]: Vec) {
    const nw = this.corner(x, y, z),
      ne = this.corner(x + 1, y, z)
    const sw = this.corner(x, y, z + 1),
      se = this.corner(x + 1, y, z + 1)
    const dx = nw + sw - ne - se,
      dz = nw + ne - sw - se
    // Quarter turns from the flow texture's +Z direction.
    const rotation = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 3 : 1) : dz > 0 ? 0 : 2
    return { heights: [nw, ne, sw, se], flowing: Math.hypot(dx, dz) > 1e-6, rotation }
  }
}
