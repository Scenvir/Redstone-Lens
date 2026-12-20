import * as T from 'three'
import {
  assemble,
  clear,
  included,
  occluders,
  railIndex,
  waterGrid,
  updateMeshCell,
  type Filters,
  type SharedMesh,
} from './mesh.ts'
import type { Part } from './litematic.ts'
import type { Pack } from './assets.ts'
import { editDelta } from './editing.ts'

type Bucket = { group: T.Group; faces: number; fallback: number; missing?: Set<string> }
// Keep the first groups spatial for culling and distribute overflow across
// bounded buckets. One distant edit must never rebuild a single huge tail.
function cell(groups: Map<string, Set<Part>>, x: number, y: number, z: number) {
  const a = Math.floor(x / 12),
    b = Math.floor(y / 12),
    c = Math.floor(z / 12)
  const key = [a, b, c].join()
  if (groups.size < 512 || groups.has(key)) return key
  return '#' + ((Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & 255)
}

// Edit steps preserve the object identities of untouched parts. Rebuild just
// the cells whose membership changed, including the one-block neighborhood
// needed for face culling, fluid corners and carts resting on rails.
export class EditMesh {
  private previous?: Part[]
  private atlasSize = 0
  private groups = new Map<string, Set<Part>>()
  private owners = new Map<Part, string>()
  private buckets = new Map<string, Bucket>()
  private shared: SharedMesh = { faces: 0 }
  private root: T.Group
  constructor(root: T.Group) {
    this.root = root
  }
  update(parts: Part[], f: Filters, pack: Pack | undefined, drops: Set<Part>) {
    const dirty = new Set<string>()
    // Pack.prepare appends tiles at stable UVs. Upload the new pixels and
    // only regenerate geometry that had to use a missing tile last time.
    if (pack && pack.images.size !== this.atlasSize) {
      this.atlasSize = pack.images.size
      if (this.shared.atlas) this.shared.atlas.needsUpdate = true
      if (this.shared.surfaces) this.shared.surfaces.needsUpdate = true
      for (const [key, bucket] of this.buckets) {
        if (!bucket.missing) continue
        for (const path of bucket.missing)
          if (pack.images.has(path)) {
            dirty.add(key)
            break
          }
      }
    }
    const touch = (p: Part) => {
      // When most of a model moves, retire all old meshes once instead of
      // walking eight neighbouring cells for every block on both sides.
      if (dirty.size >= 384) return
      const [x, y, z] = p.pos
      for (const i of [x - 1, x + 1])
        for (const j of [y - 1, y + 1])
          for (const k of [z - 1, z + 1]) dirty.add(cell(groups, i, j, k))
    }
    const groups = this.groups
    const delta = editDelta(parts, this.previous)
    const add = (p: Part) => {
      const key = cell(groups, ...p.pos)
      let list = groups.get(key)
      if (!list) groups.set(key, (list = new Set()))
      list.add(p)
      return key
    }
    if (delta) {
      for (const p of delta.removed) {
        const key = this.owners.get(p)!
        const group = groups.get(key)!
        group.delete(p)
        // Keep the assigned spatial keys stable once overflow is in use.
        if (!group.size && groups.size < 512) groups.delete(key)
        this.owners.delete(p)
        updateMeshCell(this.shared, p, f, false)
        dirty.add(key)
        touch(p)
      }
      for (const p of delta.added) {
        const key = add(p)
        this.owners.set(p, key)
        updateMeshCell(this.shared, p, f, true)
        dirty.add(key)
        touch(p)
      }
    } else if (parts !== this.previous) {
      const next = new Map<Part, string>()
      groups.clear()
      for (const p of parts) next.set(p, add(p))
      // Resolve neighbouring keys after the spatial/overflow split is known.
      if (this.owners.size)
        for (const [p, key] of next) {
          if (this.owners.get(p) !== key) {
            dirty.add(key)
            touch(p)
          }
        }
      for (const [p, key] of this.owners)
        if (next.get(p) !== key) {
          dirty.add(key)
          touch(p)
        }
      this.owners = next
      this.shared.water = waterGrid(parts, f)
      this.shared.occupied = occluders(
        parts.filter((p) => included(p, f)),
        f,
      )
      this.shared.rails = railIndex(parts)
    }
    if (dirty.size >= 384) for (const key of this.buckets.keys()) dirty.add(key)
    this.previous = parts
    // Retire all changed faces before applying the global face budget.
    for (const key of dirty) {
      const old = this.buckets.get(key)
      if (!old) continue
      clear(old.group, this.shared.atlas, this.shared.surfaces)
      this.root.remove(old.group)
      this.shared.faces -= old.faces
      this.buckets.delete(key)
    }
    for (const [key, list] of groups) {
      if (!list.size || this.buckets.has(key)) continue
      const group = new T.Group()
      const before = this.shared.faces
      this.root.add(group)
      const missing = pack ? new Set<string>() : undefined
      const fallback = assemble(group, [...list], f, pack, drops, this.shared, true, missing)
      this.buckets.set(key, {
        group,
        faces: this.shared.faces - before,
        fallback,
        missing: missing?.size ? missing : undefined,
      })
    }
    let fallback = 0
    for (const b of this.buckets.values()) fallback += b.fallback
    return fallback
  }
  dispose() {
    clear(this.root, this.shared.atlas, this.shared.surfaces)
    this.shared.atlas?.dispose()
    this.shared.surfaces?.dispose()
  }
}
