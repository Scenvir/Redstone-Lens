import * as T from 'three'
import {
  assemble,
  clear,
  included,
  renderCell,
  waterGrid,
  type Filters,
  type SharedMesh,
} from './mesh.ts'
import { component } from './circuit.ts'
import { gravityBlock } from './gravity.ts'
import { washed } from './fragile.ts'
import { hasWater } from './water.ts'
import { simple, type Part, type Vec } from './litematic.ts'
import type { Pack } from './assets'

type Bucket = { parts: Part[]; group: T.Group; faces: number; active: boolean }
type BlockMesh = T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>

// A block contributes consecutive quads to one material. A face-count change
// requires a fresh batch so that picking continues to map to the correct part.
function span(parts: Part[], p: Part) {
  const start = parts.indexOf(p)
  let end = start
  if (start >= 0) while (parts[end] === p) end++
  return { start, count: end - start }
}
function patchAttribute(
  dst: T.BufferAttribute,
  src: T.BufferAttribute,
  from: number,
  to: number,
  count: number,
) {
  const stride = dst.itemSize * 4,
    first = to * stride,
    length = count * stride
  const source = src.array.subarray(from * stride, from * stride + length)
  let equal = true
  for (let i = 0; i < length; i++)
    if (dst.array[first + i] !== source[i]) {
      equal = false
      break
    }
  if (equal) return false
  dst.array.set(source, first)
  // A batch outside the frustum can accumulate changes for many ticks
  // without a GPU upload. Bound the range list until it becomes visible.
  if (dst.updateRanges.length >= 32) {
    dst.clearUpdateRanges()
    dst.addUpdateRange(0, dst.array.length)
  } else dst.addUpdateRange(first, length)
  dst.needsUpdate = true
  return true
}

// Keep static scenery resident and only replace the small batches that changed.
export class LiveMesh {
  private owners = new Map<Part, Bucket>()
  private shared: SharedMesh
  private wet = new Map<Part, Vec>()
  private waterAt = new Map<string, Part>()
  fallback = 0
  private filters: Filters
  private pack: Pack | undefined
  private drops: Set<Part>
  constructor(
    root: T.Group,
    parts: Part[],
    filters: Filters,
    pack: Pack | undefined,
    drops: Set<Part>,
  ) {
    this.filters = filters
    this.pack = pack
    this.drops = drops
    this.shared = { faces: 0, water: waterGrid(parts, filters) }
    const fixed: Part[] = [],
      buckets: Bucket[] = []
    const tails = new Map<string, Bucket>()
    const moving = parts.some(
      (p) => p.kind === 'block' && ['piston', 'tnt'].includes(component(simple(p.id))),
    )
    for (const p of parts) {
      const water = p.kind === 'block' && hasWater(simple(p.id), p)
      if (water && !p.hidden) {
        this.wet.set(p, p.pos)
        this.waterAt.set(p.pos.join(), p)
      }
      const passive = ['passive', 'source'].includes(component(simple(p.id)))
      if (
        p.kind === 'entity'
          ? !p.velocity
          : !p.synthetic &&
            !moving &&
            passive &&
            !water &&
            simple(p.id) !== 'lava' &&
            !washed(simple(p.id)) &&
            !gravityBlock(simple(p.id))
      ) {
        fixed.push(p)
        continue
      }
      // Redstone changes often. Keep ordinary movable solids in their own batches.
      const cell = parts.length > 384 ? renderCell(p) : ''
      const category = p.kind === 'entity' ? 'entity' : passive ? 'solid' : 'active'
      const key = category + cell
      const batch = tails.size >= 1024 && !tails.has(key) ? category : key
      let b = tails.get(batch)
      if (!b || b.parts.length === (p.kind === 'entity' ? 16 : 384)) {
        b = { parts: [], group: new T.Group(), faces: 0, active: category === 'active' }
        b.group.userData.live = true
        tails.set(batch, b)
        buckets.push(b)
      }
      b.parts.push(p)
      this.owners.set(p, b)
    }
    this.fallback = assemble(root, fixed, filters, pack, drops, this.shared, true)
    for (const b of buckets) {
      root.add(b.group)
      this.fallback += this.draw(b)
    }
  }
  private draw(b: Bucket) {
    clear(b.group, this.shared.atlas, this.shared.surfaces)
    this.shared.faces -= b.faces
    const before = this.shared.faces
    const simplified = assemble(
      b.group,
      b.parts,
      this.filters,
      this.pack,
      this.drops,
      this.shared,
      true,
    )
    b.faces = this.shared.faces - before
    return simplified
  }
  // Only active circuit batches use this path. They contain no occluding
  // solids or glass, and water adjacency is supplied by the shared grid.
  private patch(b: Bucket, changed: Part[]) {
    if (!b.active || b.group.children.length !== 1 || changed.length * 4 > b.parts.length)
      return false
    const target = b.group.children[0] as BlockMesh
    const partial = new T.Group()
    try {
      assemble(
        partial,
        changed,
        this.filters,
        this.pack,
        this.drops,
        { ...this.shared, faces: 0 },
        true,
      )
      if (partial.children.length !== 1) return false
      const source = partial.children[0] as BlockMesh
      if (
        source.userData.surface !== target.userData.surface ||
        source.material.map !== target.material.map
      )
        return false
      const a = source.geometry.attributes,
        z = target.geometry.attributes
      if (a.uv?.array.constructor !== z.uv?.array.constructor) return false
      const ranges = []
      for (const p of changed) {
        const from = span(source.userData.parts, p),
          to = span(target.userData.parts, p)
        if (!from.count || from.count !== to.count) return false
        ranges.push({ from: from.start, to: to.start, count: from.count })
      }
      for (const { from, to, count } of ranges) {
        for (const key of Object.keys(a)) {
          const written = patchAttribute(
            z[key] as T.BufferAttribute,
            a[key] as T.BufferAttribute,
            from,
            to,
            count,
          )
          if (written && key === 'position') {
            target.geometry.boundingBox = null
            target.geometry.boundingSphere = null
          }
        }
      }
      return true
    } finally {
      clear(partial, this.shared.atlas, this.shared.surfaces)
    }
  }
  setDrops(next: Set<Part>, filters: Filters) {
    const changes: Part[] = []
    for (const p of this.drops) if (!next.has(p)) changes.push(p)
    for (const p of next) if (!this.drops.has(p)) changes.push(p)
    this.drops = next
    if (changes.length) this.update(changes, filters)
  }
  update(parts: Part[], filters: Filters) {
    this.filters = filters
    // Remove all old positions first. Pistons and rewind can replace one
    // water cell with another at the same position in a single frame.
    const surfaces: Vec[] = []
    for (const p of parts) {
      const pos = this.wet.get(p)
      if (!pos) continue
      this.shared.water!.remove(pos.join())
      this.waterAt.delete(pos.join())
      this.wet.delete(p)
      surfaces.push(pos)
    }
    for (const p of parts) {
      if (p.hidden || p.kind !== 'block' || !hasWater(simple(p.id), p)) continue
      this.shared.water!.add(p, included(p, filters))
      this.wet.set(p, p.pos)
      this.waterAt.set(p.pos.join(), p)
      surfaces.push(p.pos)
    }
    const changed = new Set(parts)
    // Corner heights also depend on diagonal cells and the layer above.
    for (const [x, y, z] of surfaces) {
      for (let a = x - 1; a <= x + 1; a++)
        for (let b = z - 1; b <= z + 1; b++)
          for (let h = y - 1; h <= y + 1; h++) {
            const p = this.waterAt.get([a, h, b].join())
            if (p) changed.add(p)
          }
    }
    const dirty = new Map<Bucket, Part[]>()
    for (const p of changed) {
      const owner = this.owners.get(p)
      if (!owner) continue
      const changes = dirty.get(owner)
      if (changes) changes.push(p)
      else dirty.set(owner, [p])
    }
    for (const [b, changes] of dirty) if (!this.patch(b, changes)) this.draw(b)
  }
}
