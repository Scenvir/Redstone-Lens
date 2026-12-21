import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'

// Keep common local coordinates in a 30-bit integer. Don't wrap distant
// positions back into the projection or truncate non-grid coordinates.
export function positionKey(x: number, y: number, z: number) {
  if (
    x >= -512 &&
    x < 512 &&
    y >= -512 &&
    y < 512 &&
    z >= -512 &&
    z < 512 &&
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    Number.isInteger(z)
  )
    return ((x + 512) * 1024 + y + 512) * 1024 + z + 512
  return x + ',' + y + ',' + z
}

// One entry per local block for compact machines. Sparse schematics, and
// blocks that move outside the original bounds, use the same fallback map.
// Entries are one-based so a fresh zero-filled array represents empty space.
export class BlockIndex {
  private x = 0
  private y = 0
  private z = 0
  private width = 0
  private height = 0
  private depth = 0
  private grid = new Int32Array(0)
  private sparse = new Map<number | string, number>()
  size = 0

  constructor(cells: Cell[]) {
    let x = Infinity,
      y = Infinity,
      z = Infinity
    let endX = -Infinity,
      endY = -Infinity,
      endZ = -Infinity,
      count = 0
    for (const c of cells) {
      if (c.hidden) continue
      count++
      const p = c.pos
      x = Math.min(x, p[0])
      y = Math.min(y, p[1])
      z = Math.min(z, p[2])
      endX = Math.max(endX, p[0])
      endY = Math.max(endY, p[1])
      endZ = Math.max(endZ, p[2])
    }
    const w = endX - x + 1,
      h = endY - y + 1,
      d = endZ - z + 1
    const volume = w * h * d
    // Never allocate proportional to the distance between distant regions.
    if (
      count &&
      volume <= Math.min(2 ** 21, count * 32) &&
      [x, y, z, w, h, d].every(Number.isSafeInteger)
    ) {
      this.x = x
      this.y = y
      this.z = z
      this.width = w
      this.height = h
      this.depth = d
      this.grid = new Int32Array(volume)
    }
    for (let i = 0; i < cells.length; i++)
      if (!cells[i].hidden && !this.insert(cells[i].pos, i))
        throw Error('存在重叠区域，请先合并同一坐标的方块。')
  }

  private slot(x: number, y: number, z: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return -1
    x -= this.x
    y -= this.y
    z -= this.z
    if (x < 0 || x >= this.width || y < 0 || y >= this.height || z < 0 || z >= this.depth)
      return -1
    return (x * this.height + y) * this.depth + z
  }

  get(x: number, y: number, z: number) {
    const i = this.slot(x, y, z)
    if (i >= 0) return this.grid[i] - 1
    return this.sparse.size ? (this.sparse.get(positionKey(x, y, z)) ?? -1) : -1
  }

  insert(pos: Vec, index: number) {
    const i = this.slot(...pos)
    if (i >= 0) {
      if (this.grid[i]) return false
      this.grid[i] = index + 1
    } else {
      const key = positionKey(...pos)
      if (this.sparse.has(key)) return false
      this.sparse.set(key, index)
    }
    this.size++
    return true
  }

  remove(pos: Vec) {
    const i = this.slot(...pos)
    if (i >= 0) {
      if (!this.grid[i]) return
      this.grid[i] = 0
    } else if (!this.sparse.delete(positionKey(...pos))) return
    this.size--
  }
}
