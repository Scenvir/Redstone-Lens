import * as T from 'three'
import { assemble, clear, type Filters, type SharedMesh } from './mesh'
import type { Part, Vec } from './litematic'
import type { Pack } from './assets'

// This group is outside the pickable scene mesh. Reuse the same local model
// as the cursor moves and never write a preview into a projection.
export class BuildPreview {
  group = new T.Group()
  private shared: SharedMesh = { faces: 0 }
  private pack?: Pack
  private key = ''
  private atlasSize = -1
  private tried = new Set<string>()
  private shown?: Part[]
  private clearModel() {
    clear(this.group, this.shared.atlas, this.shared.surfaces)
    this.shared.faces = 0
  }
  dispose() {
    this.clearModel()
    this.shared.atlas?.dispose()
    this.shared.surfaces?.dispose()
    this.shared = { faces: 0 }
    this.tried.clear()
    this.key = ''
    this.shown = undefined
    this.atlasSize = -1
    this.pack = undefined
  }
  show(parts: Part[], filters: Filters, pack: Pack | undefined, refresh: () => void) {
    if (this.pack !== pack) {
      this.dispose()
      this.pack = pack
    }
    this.group.visible = true
    const size = pack?.images.size ?? 0
    if (this.shown === parts && this.atlasSize === size) return
    this.shown = parts
    const first = parts[0].pos
    this.group.position.fromArray(first)
    const local = parts.map((p) => ({
      ...p,
      pos: p.pos.map((v, i) => v - first[i]) as Vec,
    }))
    const key = JSON.stringify(local.map((p) => [p.pos, p.id, p.state]))
    if (this.key === key && this.atlasSize === size) return
    this.clearModel()
    this.key = key
    if (this.atlasSize !== size) {
      if (this.shared.atlas) this.shared.atlas.needsUpdate = true
      if (this.shared.surfaces) this.shared.surfaces.needsUpdate = true
      this.atlasSize = size
    }
    if (pack) {
      const fresh = local.filter((p) => {
        const id = p.id + JSON.stringify(p.state)
        if (this.tried.has(id)) return false
        this.tried.add(id)
        return true
      })
      if (fresh.length)
        void pack
          .prepare(fresh)
          .then(() => {
            if (this.pack === pack && this.atlasSize !== pack.images.size) refresh()
          })
          .catch(() => {}) // Missing preview textures can still use the simplified model.
    }
    const extent = parts.length
    const f: Filters = {
      ...filters,
      lo: [-extent, -extent, -extent],
      hi: [extent, extent, extent],
      single: false,
    }
    assemble(this.group, local, f, pack, undefined, this.shared, true)
    for (const obj of this.group.children) {
      const mesh = obj as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
      mesh.visible = true
      mesh.renderOrder = 6
      const m = mesh.material
      m.transparent = true
      m.opacity = 0.48
      m.alphaTest = 0.04
      m.depthWrite = false
      m.polygonOffset = true
      m.polygonOffsetFactor = -1
      m.polygonOffsetUnits = -1
      m.color.setHex(0xc5ffed)
      m.forceSinglePass = true
    }
  }
}
