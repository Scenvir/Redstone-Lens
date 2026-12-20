import * as T from 'three'
import {
  assemble,
  clear,
  included,
  occluders,
  railIndex,
  waterGrid,
  FaceLimitError,
  type Filters,
  type SharedMesh,
} from './mesh.ts'
import { applyGlass, glassTransparency } from './surfaces.ts'
import { previewFaces } from './limits.ts'
import type { Part, Scene } from './litematic.ts'
import type { Pack } from './assets.ts'

type Interior = { parts: Part[]; group: T.Group; faces?: number; fallback: number }

// Only geometry within one block of another region can change when that
// region moves to another render pass. Include diagonal water corners and
// the layer above. Entities stay in the dynamic set for rails and item icons.
export class RegionMesh {
  readonly source: Scene
  private readonly interior = new Map<string, Interior>()
  private readonly boundary = new Set<Part>()
  private readonly shared: SharedMesh = { faces: 0 }

  private constructor(source: Scene) {
    this.source = source
  }

  static create(source: Scene, filter: Filters) {
    const areas = source.regionBounds
    if (
      !areas ||
      areas.size < 2 ||
      areas.size > 8 ||
      source.parts.length < 4096 ||
      filter.inventory ||
      filter.path ||
      filter.changes ||
      filter.xray
    )
      return
    const cache = new RegionMesh(source)
    const bounds = [...areas]
    for (const p of source.parts) {
      if (p.kind === 'entity') {
        cache.boundary.add(p)
        continue
      }
      const area = areas.get(p.region)
      // Moved and newly placed blocks may be reassigned on export. The
      // ordinary assembly path already knows how to display those scenes.
      if (!area || p.pos.some((x, i) => x < area.min[i] || x > area.max[i])) return
      const [x, y, z] = p.pos
      if (
        bounds.some(
          ([name, { min, max }]) =>
            name !== p.region &&
            x >= min[0] - 1 &&
            x <= max[0] + 1 &&
            y >= min[1] - 1 &&
            y <= max[1] + 1 &&
            z >= min[2] - 1 &&
            z <= max[2] + 1,
        )
      ) {
        cache.boundary.add(p)
        continue
      }
      let bucket = cache.interior.get(p.region)
      if (!bucket) {
        bucket = { parts: [], group: new T.Group(), fallback: 0 }
        bucket.group.userData.region = true
        cache.interior.set(p.region, bucket)
      }
      bucket.parts.push(p)
    }
    if (cache.boundary.size < source.parts.length / 2) return cache
  }

  draw(root: T.Group, parts: Part[], filter: Filters, pack?: Pack, drops?: ReadonlySet<Part>) {
    const edge: Part[] = []
    const groups = new Set<Interior>()
    for (const part of parts) {
      if (this.boundary.has(part)) edge.push(part)
      else groups.add(this.interior.get(part.region)!)
    }
    const shared = this.shared
    const glass = glassTransparency()
    let fallback = 0
    // Both passes use the same texture objects and face budget. Each pass
    // has its own occluders, water and rails, including the stable interior.
    if (edge.length || [...groups].some((bucket) => bucket.faces === undefined)) {
      shared.water = waterGrid(parts, filter)
      shared.occupied = occluders(
        parts.filter((p) => included(p, filter)),
        filter,
      )
      shared.rails = railIndex(parts)
    }
    for (const bucket of groups) {
      if (bucket.faces === undefined) {
        const start = shared.faces
        bucket.fallback = assemble(
          bucket.group,
          bucket.parts,
          filter,
          pack,
          undefined,
          shared,
          true,
        )
        bucket.faces = shared.faces - start
      } else {
        shared.faces += bucket.faces
        if (shared.faces > previewFaces)
          throw new FaceLimitError('可见几何超过 160 万个面，请缩小剖切范围。')
        // This region may have been hidden during a glass slider change.
        for (const child of bucket.group.children)
          if (child.userData.glass)
            applyGlass(child as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>, 1, glass)
      }
      root.add(bucket.group)
      fallback += bucket.fallback
    }
    if (edge.length) fallback += assemble(root, edge, filter, pack, drops, shared, true)
    shared.water = shared.occupied = shared.rails = undefined
    return fallback
  }

  release(root: T.Group) {
    for (const { group } of this.interior.values()) if (group.parent === root) root.remove(group)
    clear(root, this.shared.atlas, this.shared.surfaces)
    this.shared.faces = 0
  }

  dispose() {
    for (const { group } of this.interior.values()) {
      group.removeFromParent()
      clear(group, this.shared.atlas, this.shared.surfaces)
    }
    this.interior.clear()
    this.boundary.clear()
    this.shared.atlas?.dispose()
    this.shared.surfaces?.dispose()
  }
}
