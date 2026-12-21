import * as T from 'three'
import { applyGlass, changeGlass, transparentSort } from './surfaces'
import { Flight, editReach } from './flight'
import { BuildPreview } from './build-preview'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { assemble, bounds, center, clear, type Filters } from './mesh'
import type { Part, Scene, Vec } from './litematic'
import { simple, signLines } from './litematic'
import { addLayers } from './layers'
import { pearlTrailLimit } from './motion'
import { isStorage } from './models'
import { LiveMesh } from './live-mesh'
import { EditMesh } from './edit-mesh'
import { RegionMesh } from './region-mesh'
import { RegionBackdrop } from './region-backdrop'
import { editDelta } from './editing'
import { gridSpan } from './placement'
import { ChunkOverlay } from './chunk-overlay'
import type { ChunkMap } from './chunk-map'
import { included } from './mesh'
import type { Network } from './inspection'
import type { Region } from './selection'
import type { Pack } from './assets'

// Sprite raycasts hit the entire quad, including the transparent border of an item.
function visibleHit({ object, uv }: T.Intersection) {
  if (object.userData.ghost || !object.visible) return false
  if (!object.userData.drop || !uv) return true
  const canvas = (object as T.Sprite).material.map!.image as HTMLCanvasElement
  const x = Math.min(canvas.width - 1, Math.floor(uv.x * canvas.width))
  const y = Math.min(canvas.height - 1, Math.floor((1 - uv.y) * canvas.height))
  return canvas.getContext('2d')!.getImageData(x, y, 1, 1).data[3] > 0
}

function tag(lines: string[], sign: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = sign ? 178 : 94
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = sign ? '#9d6d3c' : '#302976'
  ctx.beginPath()
  ctx.roundRect(2, 2, 380, canvas.height - 4, sign ? 5 : 32)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold ' + (sign ? 37 : 45) + 'px system-ui'
  lines.forEach((line, i) => ctx.fillText(line, 192, sign ? 27 + i * 42 : 47, 350))
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const sprite = new T.Sprite(
    new T.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: sign }),
  )
  sprite.scale.set(sign ? 1.02 : 1.3, sign ? 0.48 : 0.32, 1)
  sprite.renderOrder = 5
  return sprite
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const minZoom = 0.05
export type EditHit = { part?: Part; pos: Vec; adjacent: Vec }
export class Stage {
  renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 128)
  onDraw?: () => void
  flight: Flight
  get camera() {
    return this.flight.active ? this.flight.camera : this.cam
  }
  toggleFlight() {
    if (this.animating || this.flight.paused) return
    this.hover = undefined
    this.stopBuilding()
    if (this.flight.active) {
      this.flight.exit()
      return
    }
    const built = this.built
    if (!built) return
    let target = this.selected
    if (!target) {
      let best = Infinity
      const parts = built.filters.changes?.keys() ?? built.scene.parts
      for (const p of parts) {
        if (!included(p, built.filters)) continue
        const d = center(p).distanceToSquared(this.controls.target)
        if (d < best) {
          best = d
          target = p
        }
      }
    }
    const at = target ? bounds(target).getCenter(new T.Vector3()) : this.controls.target.clone()
    let gridAxis: number | undefined
    if (this.flight.editing && !target && this.editPlane.children.length) {
      const { axis, lo, hi } = built.filters
      gridAxis = axis
      for (let i = 0; i < 3; i++) {
        const cell = Math.min(hi[i], Math.max(lo[i], Math.floor(at.getComponent(i))))
        at.setComponent(i, i === axis ? lo[i] : cell + 0.5)
      }
    }
    this.flight.enter(
      at,
      this.cam,
      this.selected || this.flight.editing ? 4 : Math.min(10, Math.max(4, this.frame * 0.65)),
      gridAxis,
    )
  }
  private backdrop?: RegionBackdrop
  private regionMesh?: RegionMesh
  private drewBackdrop = false
  regionOpacity = 0.24
  private clearStaticMesh(keepRegions = false) {
    if (this.backdrop) this.backdrop.dispose()
    else if (this.regionMesh) this.regionMesh.release(this.mesh)
    else clear(this.mesh)
    if (!keepRegions) {
      this.regionMesh?.dispose()
      this.regionMesh = undefined
    }
    this.backdrop = undefined
    this.drewBackdrop = false
  }
  submittedBlocks() {
    const owners = new Set<Part>()
    const collect = (group: T.Group, frame: number) =>
      group.traverse((obj) => {
        if (obj.userData.frame !== frame || !obj.userData.parts) return
        const parts: Part[] = (obj.userData.blocks ??= [
          ...new Set<Part>(obj.userData.parts),
        ].filter((p) => p.kind === 'block'))
        for (const part of parts) owners.add(part)
      })
    const frame = this.renderer.info.render.frame
    collect(this.mesh, frame)
    if (this.backdrop && this.drewBackdrop) collect(this.backdrop.model, frame - 1)
    return owners.size
  }
  setGlassTransparency(value: number) {
    changeGlass(this.mesh, value, this.built?.filters.opacity ?? 0.055)
    this.backdrop?.setGlass(value)
    this.render()
  }
  private depthBounds = new T.Box3()
  private depthCenter = new T.Vector3()
  private depthSize = new T.Vector3()
  scene = new T.Scene()
  mesh = new T.Group()
  extras = new T.Group()
  highlight = new T.Box3Helper(new T.Box3(), 0xff8e25)
  private destination = new T.Box3Helper(new T.Box3(), 0x009873)
  private editPlane = new T.Group()
  private preview = new BuildPreview()
  private hover?: PointerEvent
  private shift = false
  private editEvents = new AbortController()
  private previewFrame = 0
  private repeatTimer = 0
  stopBuilding = () => {
    window.clearTimeout(this.repeatTimer)
    this.repeatTimer = 0
  }
  editAim?: (hit: EditHit | undefined, shift: boolean) => Part[] | undefined
  showPlacement = true
  requestAim = () => {
    if (!this.editAim || this.disposed) return
    if (this.flight.active) this.flight.invalidate()
    else if (
      !this.previewFrame &&
      (this.hover || this.destination.visible || this.highlight.visible)
    )
      this.previewFrame = requestAnimationFrame(() => {
        this.previewFrame = 0
        if (this.editAim) this.render()
      })
  }
  get look(): Vec {
    return this.flight.camera.getWorldDirection(new T.Vector3()).toArray() as Vec
  }
  entityPick?: (hit: EditHit) => void
  showEditGrid(f?: Filters) {
    clear(this.editPlane)
    if (f) {
      const a = f.axis
      const axes = [(a + 1) % 3, (a + 2) % 3]
      const major: number[] = [],
        minor: number[] = []
      for (const [j, b] of axes.entries()) {
        const c = axes[1 - j],
          first = f.lo[b],
          end = f.hi[b] + 1
        const step = Math.max(1, Math.ceil((end - first) / 512))
        for (let line = first; ; line = Math.min(end, line + step)) {
          const p = [...f.lo]
          p[b] = line
          const list = line === first || line === end || line % 8 === 0 ? major : minor
          list.push(...p)
          p[c] = f.hi[c] + 1
          list.push(...p)
          if (line === end) break
        }
      }
      for (const points of [major, minor]) {
        if (!points.length) continue
        const g = new T.BufferGeometry()
        g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
        const mat = new T.LineBasicMaterial({
          color: points === major ? 0x6658bf : 0x8993b4,
          transparent: true,
          opacity: points === major ? 0.65 : 0.42,
          depthWrite: false,
        })
        this.editPlane.add(new T.LineSegments(g, mat))
      }
    }
    this.render()
  }
  private selectionBoxes = [0x3856f5, 0x00a67c, 0xff8e25].map((color) => {
    const box = new T.Box3Helper(new T.Box3(), color)
    box.visible = false
    box.renderOrder = 11
    ;(box.material as T.LineBasicMaterial).depthTest = false
    return box
  })
  focusRegion(region: Region) {
    const box = new T.Box3(new T.Vector3(...region.min), new T.Vector3(...region.max).addScalar(1))
    const target = box.getCenter(new T.Vector3())
    if (this.flight.active) this.flight.focus(target)
    else {
      const offset = this.cam.position.clone().sub(this.controls.target)
      this.controls.target.copy(target)
      this.cam.position.copy(target).add(offset)
      this.cam.zoom = Math.max(
        1,
        this.frame / Math.max(6, box.getSize(new T.Vector3()).length() * 1.1),
      )
      this.cam.updateProjectionMatrix()
      this.controls.update()
    }
    this.render()
  }
  showSelection(selected?: Region, target?: Region, copy?: Region) {
    for (const [i, box] of this.selectionBoxes.entries()) {
      const r = [selected, target, copy][i]
      box.visible = !!r
      if (r) {
        box.box.min.fromArray(r.min)
        box.box.max.fromArray(r.max).addScalar(1)
        box.box.expandByScalar(0.025)
      }
    }
    this.render()
  }
  controls: OrbitControls
  resize: ResizeObserver
  home = new T.Vector3()
  span = new T.Vector3(10, 10, 10)
  frame = 10
  animating = false
  disposed = false
  labels: T.Sprite[] = []
  pins: { node: HTMLElement; part: Part }[] = []
  private live?: LiveMesh
  private editMesh?: EditMesh
  private followers = new Map<Part, () => void>()
  private itemIcons = new WeakMap<Part, string>()
  private selected?: Part
  // A single reusable overlay follows the selected pearl, including when seeking.
  private trailVertices = new T.BufferAttribute(new Float32Array(pearlTrailLimit * 3), 3)
  private trail = new T.BufferGeometry().setAttribute('position', this.trailVertices)
  fitTrail(p: Part) {
    const points = p.pearlTrail
    if (!points || points.length < 2 || this.animating) return
    this.flight.exit()
    // Fit the projected points in the current view. The shot can be much
    // longer than the schematic, including along the camera's depth axis.
    const camera = this.cam
    const inverse = camera.quaternion.clone().invert()
    const box = new T.Box3()
    const point = new T.Vector3()
    for (const pos of points) {
      this.depthBounds.expandByPoint(point.fromArray(pos))
      box.expandByPoint(point.applyQuaternion(inverse))
    }
    const size = box.getSize(point)
    const zoom = Math.min(
      this.controls.maxZoom,
      (camera.right - camera.left) / Math.max(6, size.x * 1.25),
      (camera.top - camera.bottom) / Math.max(6, size.y * 1.35),
    )
    this.controls.minZoom = Math.min(minZoom, zoom)
    camera.zoom = zoom
    const target = box.getCenter(this.controls.target).applyQuaternion(camera.quaternion)
    const distance = Math.max(this.span.length() * 2, size.length()) + 8
    camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(target)
    camera.updateProjectionMatrix()
    this.controls.update()
    this.render()
  }
  private showTrail(p?: Part) {
    const points = p?.pearlTrail
    this.trail.setDrawRange(0, points?.length ?? 0)
    if (!points) return
    for (let i = 0; i < points.length; i++) this.trailVertices.setXYZ(i, ...points[i])
    this.trailVertices.needsUpdate = true
  }
  private chunkLayer = new ChunkOverlay(tag)
  private map?: ChunkMap
  private detachMap?: () => void
  bindMap(map?: ChunkMap) {
    this.detachMap?.()
    this.chunkLayer.update(undefined, false, 0)
    this.map = map
    this.detachMap = map?.onGrid(() => {
      const f = this.built?.filters
      if (!f || this.disposed) return
      this.chunkLayer.update(map, f.grid, f.lo[1] - 0.07)
      this.render()
    })
  }
  interact?: (p: Part) => void
  editor?: (
    hit: EditHit,
    button: number,
    shift: boolean,
    touch: boolean,
    repeat?: boolean,
  ) => boolean | void
  private pointerRay(e?: MouseEvent) {
    const ray = new T.Raycaster()
    if (this.flight.active) {
      this.camera.updateMatrixWorld()
      ray.setFromCamera(new T.Vector2(), this.camera)
      ray.near = this.camera.near
      ray.far = this.flight.editing ? Math.min(editReach, this.camera.far) : this.camera.far
      return ray
    }
    if (!e) throw Error('缺少鼠标位置')
    const r = this.renderer.domElement.getBoundingClientRect()
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - r.left) * 2) / r.width - 1,
        1 - ((e.clientY - r.top) * 2) / r.height,
      ),
      this.cam,
    )
    return ray
  }
  private showTarget(hit: EditHit | undefined, place = false) {
    this.highlight.visible = !!hit
    if (!hit) return
    if (hit.part?.kind === 'entity') {
      this.highlight.box.copy(bounds(hit.part)).expandByScalar(0.035)
      return
    }
    const pos = place ? hit.adjacent : hit.pos
    this.highlight.box.min.fromArray(pos)
    this.highlight.box.max.fromArray(pos).addScalar(1)
    this.highlight.box.expandByScalar(0.015)
  }
  // Update after keyboard movement as well as mouse rotation. Avoid issuing
  // another render from a preview, or requesting animation frames while idle.
  private updateAim() {
    const active = this.flight.active ? this.flight.aiming : this.hover
    const hit = active ? this.editTarget(this.pointerRay(this.hover)) : undefined
    const parts = this.editAim?.(hit, this.shift)
    this.showTarget(parts && !hit?.part ? undefined : hit)
    this.preview.group.visible = this.destination.visible = false
    if (parts?.length && this.built) {
      if (this.showPlacement)
        this.preview.show(parts, this.built.filters, this.built.pack, this.requestAim)
      // Both single placement and a straight line are bounded by their endpoints.
      const box = this.destination.box
      box.min.fromArray(parts[0].pos)
      box.max.copy(box.min)
      if (parts.length > 1) box.expandByPoint(new T.Vector3().fromArray(parts.at(-1)!.pos))
      box.max.addScalar(1)
      box.expandByScalar(-0.012)
      this.destination.visible = true
    }
  }
  clearEditAim() {
    this.preview.group.visible = false
    this.destination.visible = false
    this.highlight.visible = false
    this.render()
  }
  private editTarget(ray: T.Raycaster): EditHit | undefined {
    const f = this.built?.filters
    if (!f) return
    const objects = this.editMesh
      ? this.mesh.children.flatMap((c) => c.children)
      : this.mesh.children
    const targets = objects.filter((c) => c.visible && c.userData.parts)
    if (this.entityPick) targets.push(...this.labels.filter((l) => l.userData.drop && l.visible))
    for (const hit of ray.intersectObjects(targets, false)) {
      if (!visibleHit(hit)) continue
      const part: Part =
        hit.object.userData.owner ?? hit.object.userData.parts[(hit.face?.a ?? 0) >> 2]
      if (part.kind === 'entity' && this.entityPick) {
        const pos = part.pos.map(Math.floor) as Vec
        return { part, pos, adjacent: pos }
      }
      if (part.kind !== 'block' || !hit.face) continue
      const n = hit.face.normal.toArray()
      let axis = 0
      for (let i = 1; i < 3; i++) if (Math.abs(n[i]) > Math.abs(n[axis])) axis = i
      const adjacent: Vec = [...part.pos]
      adjacent[axis] += Math.sign(n[axis])
      return { part, pos: part.pos, adjacent }
    }
    // A hidden construction plane must never catch a stray first-person click.
    if (this.flight.active && !this.editPlane.children.length) return
    // Empty space projects onto the lower active slice, including an empty model.
    const a = f.axis
    const d = ray.ray.direction.getComponent(a)
    if (Math.abs(d) < 1e-5) return
    const t = (f.lo[a] - ray.ray.origin.getComponent(a)) / d
    if (t < ray.near || t > ray.far) return
    const pos = ray.ray.at(t, new T.Vector3()).floor().toArray() as Vec
    pos[a] = f.lo[a]
    const margin = this.flight.active ? 0 : 1
    if (pos.some((v, i) => v < f.lo[i] - margin || v > f.hi[i] + margin)) return
    return { pos, adjacent: pos }
  }
  private built?: {
    scene: Scene
    filters: Filters
    pack?: Pack
    atlasSize?: number
    drops: Set<Part>
    fallback: number
  }
  constructor(
    node: HTMLElement,
    select: (p?: Part, focus?: boolean) => void,
    changed: (status: Flight['status']) => void,
  ) {
    const canvas = this.renderer.domElement
    this.renderer.setTransparentSort(transparentSort)
    node.appendChild(canvas)
    this.destination.visible = false
    this.destination.renderOrder = 9
    ;(this.destination.material as T.LineBasicMaterial).depthTest = false
    this.scene.add(
      this.mesh,
      this.extras,
      this.editPlane,
      this.preview.group,
      this.highlight,
      this.destination,
      ...this.selectionBoxes,
    )
    this.trail.setDrawRange(0, 0)
    const line = new T.Line(
      this.trail,
      new T.LineBasicMaterial({
        color: 0x007e79,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    )
    const dots = new T.Points(
      this.trail,
      new T.PointsMaterial({
        color: 0x007e79,
        size: 5,
        sizeAttenuation: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    )
    line.frustumCulled = dots.frustumCulled = false
    line.renderOrder = dots.renderOrder = 8
    this.scene.add(line, dots)
    this.scene.add(this.chunkLayer.base, this.chunkLayer.highlight)
    this.highlight.visible = false
    this.highlight.renderOrder = 10
    ;(this.highlight.material as T.LineBasicMaterial).depthTest = false
    this.cam.position.set(19, 20, 30)
    this.controls = new OrbitControls(this.cam, canvas)
    canvas.tabIndex = -1
    this.flight = new Flight(
      canvas,
      () => this.draw(),
      () => {
        this.controls.enabled = !this.flight.active && !this.animating
        changed(this.flight.status)
      },
    )
    this.controls.mouseButtons.MIDDLE = T.MOUSE.PAN
    this.controls.mouseButtons.RIGHT = null
    canvas.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault()
    })
    this.controls.minZoom = minZoom
    this.controls.maxZoom = 120
    this.controls.addEventListener('change', () => this.render())
    this.resize = new ResizeObserver(() => this.layout())
    this.resize.observe(node)
    let x = 0,
      y = 0,
      dragged = false,
      handledRight = false
    const signal = this.editEvents.signal
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.backdrop?.invalidate()
        this.render()
      },
      { signal },
    )
    const keys = (e: KeyboardEvent) => {
      if (this.shift !== e.shiftKey) {
        this.shift = e.shiftKey
        this.requestAim()
      }
      if (
        e.type === 'keydown' &&
        !['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyP'].includes(
          e.code,
        )
      )
        this.stopBuilding()
    }
    window.addEventListener('keydown', keys, { signal })
    window.addEventListener('keyup', keys, { signal })
    window.addEventListener(
      'blur',
      () => {
        this.shift = false
        this.hover = undefined
        this.stopBuilding()
        this.requestAim()
      },
      { signal },
    )
    document.addEventListener('pointerlockchange', this.stopBuilding, { signal })
    document.addEventListener('visibilitychange', this.stopBuilding, { signal })
    window.addEventListener('pointerup', this.stopBuilding, { signal })
    canvas.addEventListener('wheel', this.stopBuilding, { passive: true })
    canvas.addEventListener('pointercancel', this.stopBuilding)
    canvas.addEventListener('lostpointercapture', this.stopBuilding)
    canvas.addEventListener('pointerleave', () => {
      this.hover = undefined
      if (!this.flight.active) this.stopBuilding()
      this.requestAim()
    })
    const build = (repeat: boolean) => {
      if (
        !this.editor ||
        this.entityPick ||
        (this.flight.active ? !this.flight.aiming : !this.hover)
      )
        return
      const hit = this.editTarget(this.pointerRay(this.hover))
      if (hit ? this.editor(hit, 2, this.shift, false, repeat) : repeat)
        this.repeatTimer = window.setTimeout(() => build(true), 200)
    }
    canvas.addEventListener('pointerdown', (e) => {
      this.stopBuilding()
      handledRight = false
      this.shift = e.shiftKey
      if (this.flight.active) {
        this.flight.down(e)
      } else {
        x = e.clientX
        y = e.clientY
        dragged = !e.isPrimary
        this.hover = e.button === 2 ? e : undefined
        this.requestAim()
      }
      if (
        e.isPrimary &&
        e.button === 2 &&
        this.editor &&
        !this.entityPick &&
        e.pointerType === 'mouse'
      ) {
        handledRight = true
        build(false)
      }
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.flight.active && e.buttons && Math.hypot(x - e.clientX, y - e.clientY) > 4)
        dragged = true
      if (!this.flight.active && e.pointerType !== 'touch') {
        if (e.buttons === 2) {
          const r = canvas.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX >= r.right ||
            e.clientY < r.top ||
            e.clientY >= r.bottom
          ) {
            this.hover = undefined
            this.stopBuilding()
            this.requestAim()
            return
          }
        }
        this.shift = e.shiftKey
        this.hover = e.buttons && e.buttons !== 2 ? undefined : e
        this.requestAim()
      }
    })
    const choose = (e: MouseEvent, focus: boolean) => {
      const right = e.button === 2 && !!this.interact
      if (
        (this.flight.editing && !this.editor) ||
        (this.editor
          ? focus || (!this.flight.active && dragged) || e.button > 2
          : !right && e.button !== 0) ||
        (!this.flight.active && Math.hypot(x - e.clientX, y - e.clientY) > 4)
      )
        return
      const pick = (p?: Part) => {
        if (right) {
          if (p) this.interact?.(p)
        } else select(p, focus)
      }
      const ray = this.pointerRay(e)
      if (this.editor) {
        const target = this.editTarget(ray)
        if (target && this.entityPick) this.entityPick(target)
        else if (target)
          this.editor(target, e.button, e.shiftKey, (e as PointerEvent).pointerType === 'touch')
        return
      }
      const labelHit = ray
        .intersectObjects(
          this.labels.filter((l) => l.visible && !(l.material as T.SpriteMaterial).depthTest),
          false,
        )
        .find(visibleHit)
      if (labelHit) {
        pick(labelHit.object.userData.owner)
        return
      }
      const hits = ray.intersectObjects(
        [
          ...this.mesh.children.filter(
            (c) => c.userData.parts || c.userData.live || c.userData.region,
          ),
          ...this.labels.filter((l) => l.userData.drop && l.material.depthTest),
        ],
        true,
      )
      const hit = hits.find(visibleHit)
      const data = hit?.object.userData
      // Glass index order changes with the eye. Vertices retain their owner.
      pick(data?.owner ?? data?.parts[(hit?.face?.a ?? 0) >> 2])
    }
    canvas.addEventListener('contextmenu', (e) => {
      if (this.editor || this.interact || this.flight.active) e.preventDefault()
    })
    canvas.addEventListener('pointerup', (e) => {
      this.stopBuilding()
      if (!this.flight.active && e.pointerType !== 'touch') {
        this.hover = e
        this.requestAim()
      }
      const pick = !this.flight.active || this.flight.pick(e)
      if (pick && !(e.button === 2 && handledRight)) choose(e, false)
    })
    canvas.addEventListener('dblclick', (e) => {
      if (!this.flight.active) choose(e, true)
    })
    this.layout()
  }
  layout() {
    const node = this.renderer.domElement.parentElement!
    const w = Math.max(1, node.clientWidth),
      h = Math.max(1, node.clientHeight)
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.setSize(w, h, false)
    this.project(w / h)
    this.render()
  }
  project(aspect: number) {
    this.flight.camera.aspect = aspect
    this.flight.camera.updateProjectionMatrix()
    const t = this.frame / 2 / Math.min(1, aspect)
    Object.assign(this.cam, { top: t, bottom: -t, right: t * aspect, left: -t * aspect })
    this.cam.updateProjectionMatrix()
  }
  private fitDepth() {
    if (this.depthBounds.isEmpty()) return
    // Orthographic precision is uniform. At a 500,000-block range a 24-bit
    // depth step exceeds the 1/64 block between dust and its support.
    const view = this.cam.matrixWorldInverse
    const distance = -this.depthBounds.getCenter(this.depthCenter).applyMatrix4(view).z
    const { x, y, z } = this.depthBounds.getSize(this.depthSize)
    const m = view.elements
    const radius =
      (x * Math.abs(m[2]) + y * Math.abs(m[6]) + z * Math.abs(m[10])) / 2 +
      (this.map && (this.map.visible || this.built?.filters.grid)
        ? 26 + this.map.margin * 24
        : this.built?.filters.grid
          ? 24
          : 4)
    const near = Math.max(0.01, Math.floor(distance - radius))
    const far = Math.max(near + 1, Math.ceil(distance + radius))
    if (near === this.cam.near && far === this.cam.far) return
    this.cam.near = near
    this.cam.far = far
    this.cam.updateProjectionMatrix()
  }
  positionPins() {
    if (!this.pins.length || this.animating) return
    const { width, height } = this.renderer.getSize(new T.Vector2())
    const labels: { x: number; y: number }[] = []
    for (const { node, part } of this.pins) {
      const v = center(part)
      if (
        part.state.face === 'floor' ||
        ['redstone_wire', 'repeater', 'comparator'].includes(simple(part.id))
      )
        v.y -= 0.3
      v.project(this.camera)
      node.hidden = Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || Math.abs(v.z) > 1
      if (node.hidden) continue
      const x = ((1 + v.x) * width) / 2,
        y = ((1 - v.y) * height) / 2
      // Keep letters separate even when nearby probes project onto the same pixel.
      let dx = 0,
        dy = -23
      search: for (const r of [23, 41, 68, 96]) {
        for (const k of [0, 1, -1, 2, -2, 3, -3, 4]) {
          const a = x + r * Math.sin((k * Math.PI) / 4),
            b = y - r * Math.cos((k * Math.PI) / 4)
          if (a < 14 || b < 14 || a > width - 14 || b > height - 14) continue
          if (labels.some((q) => Math.abs(q.x - a) < 26 && Math.abs(q.y - b) < 26)) continue
          dx = a - x
          dy = b - y
          break search
        }
      }
      labels.push({ x: x + dx, y: y + dy })
      node.style.left = x + 'px'
      node.style.top = y + 'px'
      node.style.setProperty('--arm', Math.hypot(dx, dy) + 'px')
      node.style.setProperty('--angle', Math.atan2(dy, dx) + 'rad')
      node.style.setProperty('--dx', dx + 'px')
      node.style.setProperty('--dy', dy + 'px')
    }
  }
  render() {
    if (this.flight.active && !this.animating) this.flight.invalidate()
    else this.draw()
  }
  private draw() {
    if (this.disposed) return
    const cam = this.camera
    cam.updateMatrixWorld()
    if (!this.flight.active) this.fitDepth()
    if (this.editAim && !this.animating) {
      if (this.previewFrame) cancelAnimationFrame(this.previewFrame)
      this.previewFrame = 0
      this.updateAim()
    }
    const scale = (this.renderer.domElement.height * cam.projectionMatrix.elements[5]) / 2
    if (this.map) {
      const angle = this.flight.active ? cam.rotation.y : this.controls.getAzimuthalAngle()
      this.map.setAngle(Math.round((-angle * 180) / Math.PI))
      this.chunkLayer.resize(
        scale / this.renderer.getPixelRatio(),
        this.flight.active ? this.flight.camera : undefined,
      )
    }
    this.positionPins()
    const projected: { sprite: T.Sprite; v: T.Vector3; gap: number }[] = []
    for (const label of this.labels) {
      if (label.userData.drop) continue
      const v = label.position.clone().applyMatrix4(cam.matrixWorldInverse)
      const pixels = this.flight.active ? scale / -v.z : scale
      const [w, h] = label.userData.extent
      label.visible = pixels * w >= 9 && -v.z >= cam.near && -v.z <= cam.far
      if (!label.visible) continue
      const factor = Math.min(1, 58 / (w * pixels))
      label.scale.set(w * factor, h * factor, 1)
      if (label.userData.storage) {
        v.x *= pixels
        v.y *= pixels
        if (
          Math.abs(v.x) > this.renderer.domElement.width / 2 + 58 ||
          Math.abs(v.y) > this.renderer.domElement.height / 2 + 58
        )
          continue
        projected.push({ sprite: label, v, gap: label.scale.x * pixels * 0.84 })
      }
    }
    const used: T.Vector3[] = []
    for (const { sprite, v, gap } of projected.sort((a, b) => b.v.z - a.v.z)) {
      if (used.some((pos) => Math.abs(pos.x - v.x) < gap && Math.abs(pos.y - v.y) < gap))
        sprite.visible = false
      else used.push(v)
    }
    this.mesh.traverseVisible((node) => node.userData.glass?.update(node, cam))
    if (this.backdrop)
      this.drewBackdrop = this.backdrop.draw(this.renderer, this.scene, cam, this.regionOpacity)
    else this.renderer.render(this.scene, cam)
    this.onDraw?.()
  }
  view(mode = 'iso') {
    this.flight.exit()
    const dir =
      mode === 'top'
        ? [0, 1, 0.0001]
        : mode === 'front'
          ? [0, 0, 1]
          : mode === 'side'
            ? [1, 0, 0]
            : [0.92, 0.85, 1.22]
    this.controls.target.copy(this.home)
    this.cam.position
      .fromArray(dir)
      .normalize()
      .multiplyScalar(this.span.length() * 2 + 8)
      .add(this.home)
    this.controls.minZoom = minZoom
    this.cam.zoom = 1
    this.controls.update()
    this.layout()
  }
  resetScene() {
    this.stopBuilding()
    this.preview.dispose()
    this.flight.exit()
    this.chunkLayer.update(undefined, false, 0)
    this.depthBounds.makeEmpty()
    this.live = undefined
    this.editMesh?.dispose()
    this.editMesh = undefined
    this.followers.clear()
    this.built = undefined
    this.labels = []
    this.clearStaticMesh()
    clear(this.extras)
    this.highlight.visible = false
    this.showTrail()
    this.renderer.clear()
  }
  refresh(data: Scene, parts: Part[], net: Network) {
    if (!this.live || this.built?.scene !== data || !parts.length) return
    const { filters, pack } = this.built
    this.live.update(parts, filters)
    if (this.selected && parts.includes(this.selected)) {
      this.highlight.visible = included(this.selected, filters)
      this.showTrail(this.highlight.visible ? this.selected : undefined)
      this.highlight.box.copy(bounds(this.selected)).expandByScalar(0.035)
    }
    let redraw = false
    for (const p of parts) {
      if (!p.hidden) this.depthBounds.expandByPoint(this.depthCenter.fromArray(p.pos))
      if (p.kind === 'block') {
        if (
          filters.power ||
          filters.logic ||
          filters.machinery ||
          ((filters.signal || filters.inventory) && isStorage(p))
        )
          redraw = true
      } else if (p.velocity) {
        if (
          this.followers.has(p) !== included(p, filters) ||
          (this.followers.has(p) && this.itemIcons.get(p) !== p.nbt?.Item?.id)
        )
          redraw = true
        else this.followers.get(p)?.()
      }
    }
    if (redraw) this.update(data, filters, net, pack, false, true)
    else this.render()
  }
  update(
    data: Scene,
    f: Filters,
    net: Network,
    pack?: Pack,
    reset = false,
    simulating = false,
    background?: Part[],
    source = data,
  ) {
    this.span
      .fromArray(data.max)
      .sub(new T.Vector3(...data.min))
      .addScalar(1)
    this.home.fromArray(data.min).addScaledVector(this.span, 0.5)
    this.frame = Math.max(4, this.span.length() * 0.99, Math.max(...this.span.toArray()) * 1.08)
    const parts = f.changes ? [...f.changes.keys()] : data.parts
    // Preserve label textures, signs and the grid for local block edits that
    // cannot change them. Recreating their shaders forces a GPU round trip.
    const prev = this.built
    const delta =
      this.editMesh && prev && !simulating ? editDelta(parts, prev.scene.parts) : undefined
    const keepExtras =
      prev &&
      delta &&
      prev.pack === pack &&
      prev.atlasSize === pack?.images.size &&
      !f.inventory &&
      !f.signal &&
      !f.logic &&
      !f.power &&
      !f.flow &&
      !f.machinery &&
      !delta.added.some((p) => p.id.endsWith('sign')) &&
      !delta.removed.some((p) => p.id.endsWith('sign')) &&
      (Object.keys({ ...f, ...prev.filters }) as (keyof Filters)[]).every((k) =>
        k === 'lo' || k === 'hi'
          ? prev.filters[k].every((n, i) => n === f[k][i])
          : prev.filters[k] === f[k],
      )
    let texturedDrops: Set<Part>
    if (keepExtras) texturedDrops = prev.drops
    else {
      clear(this.extras)
      const layers = addLayers(this.extras, parts, f, net, pack)
      texturedDrops = layers.texturedDrops
      this.followers = layers.followers
      for (const p of this.followers.keys())
        if (p.nbt?.Item?.id) this.itemIcons.set(p, p.nbt.Item.id)
      this.labels = layers.sprites
    }
    // Annotation-only changes can reuse the vertex buffers and GPU textures.
    if (!this.flight.editing || prev?.pack !== pack) this.preview.dispose()
    const keys: (keyof Filters)[] = [
      'lo',
      'hi',
      'single',
      'liveBounds',
      'entities',
      'invisible',
      'boxes',
      'xray',
      'inventory',
      'fillId',
      'path',
      'changes',
    ]
    const editable = this.flight.editing && !simulating && parts.length >= 384 && !f.changes
    const atlasChanged = prev?.atlasSize !== pack?.images.size
    const rebuild =
      !prev ||
      editable !== !!this.editMesh ||
      prev.pack !== pack ||
      (!editable && atlasChanged) ||
      keys.some((k) =>
        k === 'lo' || k === 'hi'
          ? prev.filters[k].some((v, i) => v !== f[k][i])
          : prev.filters[k] !== f[k],
      ) ||
      (!this.live &&
        (prev.drops.size !== texturedDrops.size ||
          [...texturedDrops].some((p) => !prev.drops.has(p))))
    if (rebuild || prev.scene !== data || atlasChanged) {
      if (!editable || rebuild) {
        if (this.editMesh) this.editMesh.dispose()
        else
          this.clearStaticMesh(
            !rebuild && !simulating && !this.flight.editing && this.regionMesh?.source === source,
          )
        if (!this.flight.editing && !simulating && !this.regionMesh)
          this.regionMesh = RegionMesh.create(source, f)
        this.editMesh = editable ? new EditMesh(this.mesh) : undefined
        this.live = simulating ? new LiveMesh(this.mesh, parts, f, pack, texturedDrops) : undefined
      }
      if (background && !editable && !simulating)
        this.backdrop = new RegionBackdrop(this.mesh, this.scene, this.regionMesh)
      const fallback =
        this.editMesh?.update(parts, f, pack, texturedDrops) ??
        this.live?.fallback ??
        (this.backdrop && background
          ? this.backdrop.build(parts, background, f, pack, texturedDrops)
          : (this.regionMesh?.draw(this.mesh, parts, f, pack, texturedDrops) ??
            assemble(this.mesh, parts, f, pack, texturedDrops, undefined, true)))
      this.built = {
        scene: data,
        filters: f,
        pack,
        atlasSize: pack?.images.size,
        drops: texturedDrops,
        fallback,
      }
    }
    if (prev && !rebuild && prev.filters.opacity !== f.opacity) {
      this.mesh.traverse((child) => {
        if (!child.userData.ghost) return
        const mesh = child as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
        if (child.userData.glass) applyGlass(mesh, f.opacity)
        else mesh.material.opacity = f.opacity
      })
    }
    // A collected or newly ejected textured item only changes its entity bucket.
    if (this.live && prev === this.built && prev) {
      this.live.setDrops(texturedDrops, f)
      prev.drops = texturedDrops
    }
    this.built!.filters = f
    this.depthBounds.min.fromArray(f.lo)
    this.depthBounds.max.fromArray(f.hi).addScalar(1)
    if (simulating || f.changes) {
      for (const p of parts)
        if (included(p, f)) this.depthBounds.expandByPoint(this.depthCenter.fromArray(p.pos))
    }
    const floor = f.lo[1] - 0.07
    this.chunkLayer.update(this.map, f.grid, floor)
    if (!keepExtras && f.grid && !this.map) {
      const lines: number[] = []
      const [x0, x1] = gridSpan(data.min[0], data.max[0], f.origin[0])
      const [z0, z1] = gridSpan(data.min[2], data.max[2], f.origin[2])
      if (x1 - x0 + z1 - z0 < 100000) {
        for (let x = x0; x <= x1; x += 16) lines.push(x, floor, z0, x, floor, z1)
        for (let z = z0; z <= z1; z += 16) lines.push(x0, floor, z, x1, floor, z)
        const geo = new T.BufferGeometry()
        geo.setAttribute('position', new T.Float32BufferAttribute(lines, 3))
        this.extras.add(new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0x7864dd })))
      }
    }
    let tags = 0
    if (!keepExtras)
      for (const p of parts) {
        if (f.inventory || tags >= 120) break
        if (p.id.endsWith('sign') && included(p, f)) {
          const k = simple(p.id)
          const lines = signLines(p.nbt)
          if (lines.length) {
            const wall = k.includes('wall')
            const normal = new T.Vector3(0, 0, 1)
            const yaw = wall
              ? ({ east: 90, west: -90, south: 0, north: 180 }[p.state.facing] ?? 0)
              : -Number(p.state.rotation ?? 0) * 22.5
            normal.applyAxisAngle(new T.Vector3(0, 1, 0), (yaw * Math.PI) / 180)
            for (const back of [false, true]) {
              if (back && wall) continue
              const text = back ? signLines(p.nbt, true) : lines
              if (!text.some(Boolean)) continue
              const sprite = tag(text, true)
              const plane = new T.Mesh(
                new T.PlaneGeometry(0.97, 0.47),
                new T.MeshBasicMaterial({ map: sprite.material.map }),
              )
              sprite.material.dispose()
              plane.position
                .copy(center(p))
                .addScaledVector(normal, wall ? -0.385 : back ? -0.09 : 0.09)
              plane.position.y += wall ? 0.025 : 0.18
              plane.rotation.y = (yaw * Math.PI) / 180 + (back ? Math.PI : 0)
              this.extras.add(plane)
            }
            tags++
          }
        }
      }
    if (reset) this.view()
    this.render()
    return this.built!.fallback
  }
  markTrace(p: Part, points: Vec[] = []) {
    const prior = this.selected
    const boxes = new Map<string, T.Box3Helper>()
    for (const point of points) {
      const key = point.join()
      if (key === p.pos.join() || boxes.has(key)) continue
      const min = new T.Vector3(...point)
      const box = new T.Box3Helper(
        new T.Box3(min, min.clone().addScalar(1)).expandByScalar(0.025),
        0x00af92,
      )
      box.renderOrder = 9
      ;(box.material as T.LineBasicMaterial).depthTest = false
      this.scene.add(box)
      boxes.set(key, box)
    }
    this.mark(p, true)
    return () => {
      for (const box of boxes.values()) {
        this.scene.remove(box)
        box.dispose()
      }
      if (this.selected === p) this.mark(prior)
      else if (boxes.size) this.render()
    }
  }
  mark(p?: Part, focus = false) {
    if (!p && !this.selected && !this.highlight.visible) return
    this.selected = p
    this.showTrail(p)
    this.highlight.visible = !!p
    if (p) {
      this.highlight.box.copy(bounds(p)).expandByScalar(0.035)
      if (focus && this.flight.active) {
        this.flight.focus(bounds(p).getCenter(new T.Vector3()))
      } else if (focus) {
        const offset = this.cam.position.clone().sub(this.controls.target)
        this.controls.target.copy(center(p))
        this.cam.position.copy(this.controls.target).add(offset)
        this.cam.zoom = Math.max(1, this.frame / 6)
        this.controls.update()
        this.cam.updateProjectionMatrix()
      }
    }
    this.render()
  }
  async export(video: boolean, name: string) {
    if (this.animating) return
    if (video) this.flight.exit()
    this.animating = true
    this.controls.enabled = false
    const canvas = this.renderer.domElement
    const w = canvas.width,
      h = canvas.height,
      ratio = this.renderer.getPixelRatio()
    const pos = this.cam.position.clone(),
      target = this.controls.target.clone(),
      zoom = this.cam.zoom
    const show = this.highlight.visible
    this.showTrail()
    this.chunkLayer.highlight.visible = false
    this.highlight.visible = false
    this.destination.visible = false
    this.preview.group.visible = false
    try {
      this.renderer.setPixelRatio(1)
      const aspect = video ? 4 / 3 : w / h
      this.renderer.setSize(
        video ? 1280 : 2048,
        video ? 960 : Math.min(4096, Math.round(2048 / aspect)),
        false,
      )
      this.project(canvas.width / canvas.height)
      if (!video) {
        this.render()
        const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
        if (!image) throw Error('无法导出图片')
        download(image, name + '.png')
      } else {
        if (!globalThis.MediaRecorder || !MediaRecorder.isTypeSupported('video/webm'))
          throw Error('此浏览器不支持 WebM 录制')
        const chunks: Blob[] = []
        const stream = canvas.captureStream(30)
        const rec = new MediaRecorder(stream, {
          mimeType: 'video/webm',
          videoBitsPerSecond: 7000000,
        })
        const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()))
        rec.ondataavailable = (e) => chunks.push(e.data)
        this.scene.background = new T.Color(0xeff2fb)
        this.cam.zoom = 1
        rec.start()
        try {
          for (let i = 0; i < 144; i++) {
            const theta = (i * Math.PI) / 72
            this.cam.position
              .set(Math.sin(theta), 0.62, Math.cos(theta))
              .multiplyScalar(this.span.length() * 2)
              .add(this.home)
            this.cam.lookAt(this.home)
            this.render()
            await new Promise((resolve) => setTimeout(resolve, 34))
          }
        } finally {
          rec.stop()
          await done
          stream.getTracks().forEach((t) => t.stop())
        }
        download(new Blob(chunks, { type: 'video/webm' }), name + '.webm')
      }
    } finally {
      this.highlight.visible = show
      this.showTrail(show ? this.selected : undefined)
      this.chunkLayer.highlight.visible = true
      this.cam.position.copy(pos)
      this.cam.zoom = zoom
      this.controls.target.copy(target)
      this.scene.background = null
      this.animating = false
      this.controls.enabled = !this.flight.active
      this.controls.update()
      this.layout()
    }
  }
  dispose() {
    this.stopBuilding()
    this.editMesh?.dispose()
    this.editEvents.abort()
    cancelAnimationFrame(this.previewFrame)
    this.preview.dispose()
    this.detachMap?.()
    this.disposed = true
    this.flight.dispose()
    this.resize.disconnect()
    this.controls.dispose()
    if (this.backdrop || this.regionMesh) this.clearStaticMesh()
    clear(this.scene)
    this.renderer.domElement.remove()
    this.renderer.dispose()
  }
}
