import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { assemble, bounds, center, clear, type Filters } from './mesh'
import type { Part, Scene } from './litematic'
import { simple, signLines } from './litematic'
import { addLayers } from './layers'
import { included } from './mesh'
import type { Network } from './inspection'
import type { Pack } from './assets'

// Sprite raycasts hit the entire quad, including the transparent border of an item.
function visibleHit({ object, uv }: T.Intersection) {
  if (object.userData.ghost) return false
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
export class Stage {
  renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 500000)
  scene = new T.Scene()
  mesh = new T.Group()
  extras = new T.Group()
  highlight = new T.Box3Helper(new T.Box3(), 0xff8e25)
  controls: OrbitControls
  resize: ResizeObserver
  home = new T.Vector3()
  span = new T.Vector3(10, 10, 10)
  frame = 10
  animating = false
  disposed = false
  labels: T.Sprite[] = []
  private built?: { scene: Scene; filters: Filters; pack?: Pack; drops: Set<Part>; fallback: number }
  constructor(node: HTMLElement, select: (p?: Part, focus?: boolean) => void) {
    const canvas = this.renderer.domElement
    node.appendChild(canvas)
    this.scene.add(this.mesh, this.extras, this.highlight)
    this.highlight.visible = false
    this.highlight.renderOrder = 10
    ;(this.highlight.material as T.LineBasicMaterial).depthTest = false
    this.cam.position.set(19, 20, 30)
    this.controls = new OrbitControls(this.cam, canvas)
    this.controls.mouseButtons.MIDDLE = T.MOUSE.PAN
    this.controls.mouseButtons.RIGHT = null
    canvas.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault()
    })
    this.controls.minZoom = 0.05
    this.controls.maxZoom = 120
    this.controls.addEventListener('change', () => this.render())
    this.resize = new ResizeObserver(() => this.layout())
    this.resize.observe(node)
    let x = 0,
      y = 0
    canvas.addEventListener('pointerdown', (e) => {
      x = e.clientX
      y = e.clientY
    })
    const choose = (e: MouseEvent, focus: boolean) => {
      if (e.button !== 0 || Math.hypot(x - e.clientX, y - e.clientY) > 4) return
      const ray = new T.Raycaster()
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(
        new T.Vector2(
          ((e.clientX - r.left) * 2) / r.width - 1,
          1 - ((e.clientY - r.top) * 2) / r.height,
        ),
        this.cam,
      )
      const labelHit = ray
        .intersectObjects(
          this.labels.filter((l) => l.visible && !(l.material as T.SpriteMaterial).depthTest),
          false,
        )
        .find(visibleHit)
      if (labelHit) {
        select(labelHit.object.userData.owner, focus)
        return
      }
      const hits = ray.intersectObjects(
        [
          ...this.mesh.children.filter((c) => c.userData.parts),
          ...this.labels.filter((l) => l.userData.drop && l.material.depthTest),
        ],
        false,
      )
      const hit = hits.find(visibleHit)
      const data = hit?.object.userData
      select(data?.owner ?? data?.parts[Math.floor((hit?.faceIndex ?? 0) / 2)], focus)
    }
    canvas.addEventListener('pointerup', (e) => choose(e, false))
    canvas.addEventListener('dblclick', (e) => choose(e, true))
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
    const t = this.frame / 2 / Math.min(1, aspect)
    Object.assign(this.cam, { top: t, bottom: -t, right: t * aspect, left: -t * aspect })
    this.cam.updateProjectionMatrix()
  }
  render() {
    if (this.disposed) return
    const scale = (this.renderer.domElement.height * this.cam.zoom) / (this.cam.top - this.cam.bottom)
    this.cam.updateMatrixWorld()
    // Keep the front-most inventory icon readable when containers line up.
    const projected: { sprite: T.Sprite; v: T.Vector3 }[] = []
    for (const label of this.labels) {
      // A dropped item's sprite is its entire model, not a screen-sized annotation.
      if (label.userData.drop) continue
      const [w, h] = label.userData.extent
      const factor = Math.min(1, 58 / (w * scale))
      label.scale.set(w * factor, h * factor, 1)
      label.visible = scale * w >= 9
      if (label.visible && label.userData.storage)
        projected.push({
          sprite: label,
          v: label.position.clone().applyMatrix4(this.cam.matrixWorldInverse),
        })
    }
    const used: T.Vector3[] = []
    for (const { sprite, v } of projected.sort((a, b) => b.v.z - a.v.z)) {
      const gap = sprite.scale.x * 0.84
      if (used.some((pos) => Math.abs(pos.x - v.x) < gap && Math.abs(pos.y - v.y) < gap))
        sprite.visible = false
      else used.push(v)
    }
    this.renderer.render(this.scene, this.cam)
  }
  view(mode = 'iso') {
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
    this.cam.zoom = 1
    this.controls.update()
    this.layout()
  }
  resetScene() {
    this.built = undefined
    this.labels = []
    clear(this.mesh)
    clear(this.extras)
    this.highlight.visible = false
    this.renderer.clear()
  }
  update(data: Scene, f: Filters, net: Network, pack?: Pack, reset = false) {
    clear(this.extras)
    this.span
      .fromArray(data.max)
      .sub(new T.Vector3(...data.min))
      .addScalar(1)
    this.home.fromArray(data.min).addScaledVector(this.span, 0.5)
    this.frame = Math.max(4, this.span.length() * 0.99, Math.max(...this.span.toArray()) * 1.08)
    const parts = f.changes ? [...f.changes.keys()] : data.parts
    const { sprites, texturedDrops } = addLayers(this.extras, parts, f, net, pack)
    this.labels = sprites
    // Annotation-only changes can reuse the vertex buffers and GPU textures.
    const prev = this.built
    const keys: (keyof Filters)[] = [
      'lo',
      'hi',
      'entities',
      'invisible',
      'boxes',
      'xray',
      'inventory',
      'fillId',
      'path',
      'changes',
    ]
    if (
      !prev ||
      prev.scene !== data ||
      prev.pack !== pack ||
      keys.some((k) => prev.filters[k] !== f[k]) ||
      prev.drops.size !== texturedDrops.size ||
      [...texturedDrops].some((p) => !prev.drops.has(p))
    ) {
      clear(this.mesh)
      const fallback = assemble(this.mesh, parts, f, pack, texturedDrops)
      this.built = { scene: data, filters: f, pack, drops: texturedDrops, fallback }
    } else if (prev.filters.opacity !== f.opacity) {
      for (const child of this.mesh.children)
        if (child.userData.ghost)
          (child as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>).material.opacity = f.opacity
      prev.filters = f
    }
    const floor = f.lo[1] - 0.07
    if (f.grid) {
      const lines: number[] = []
      const x0 = Math.floor(data.min[0] / 16) * 16,
        x1 = (Math.floor(data.max[0] / 16) + 1) * 16
      const z0 = Math.floor(data.min[2] / 16) * 16,
        z1 = (Math.floor(data.max[2] / 16) + 1) * 16
      if (x1 - x0 + z1 - z0 < 100000) {
        for (let x = x0; x <= x1; x += 16) lines.push(x, floor, z0, x, floor, z1)
        for (let z = z0; z <= z1; z += 16) lines.push(x0, floor, z, x1, floor, z)
        const geo = new T.BufferGeometry()
        geo.setAttribute('position', new T.Float32BufferAttribute(lines, 3))
        this.extras.add(new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0x7864dd })))
      }
    }
    let tags = 0
    for (const p of parts) {
      const k = simple(p.id)
      if (!included(p, f)) continue
      if (!f.inventory && k.endsWith('sign') && tags < 120) {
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
            plane.position.copy(center(p)).addScaledVector(normal, wall ? -0.385 : back ? -0.09 : 0.09)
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
  mark(p?: Part, focus = false) {
    this.highlight.visible = !!p
    if (p) {
      this.highlight.box.copy(bounds(p)).expandByScalar(0.035)
      if (focus) {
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
    this.highlight.visible = false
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
        const rec = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 7000000 })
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
      this.cam.position.copy(pos)
      this.cam.zoom = zoom
      this.controls.target.copy(target)
      this.scene.background = null
      this.animating = false
      this.controls.enabled = true
      this.controls.update()
      this.layout()
    }
  }
  dispose() {
    this.disposed = true
    this.resize.disconnect()
    this.controls.dispose()
    clear(this.scene)
    this.renderer.domElement.remove()
    this.renderer.dispose()
  }
}
