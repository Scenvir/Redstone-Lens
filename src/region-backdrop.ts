import * as T from 'three'
import { applyGlass } from './surfaces.ts'
import { assemble, clear, type Filters, type SharedMesh } from './mesh.ts'
import type { RegionMesh } from './region-mesh.ts'
import type { Part } from './litematic.ts'
import type { Pack } from './assets.ts'

// The context is rendered with its own depth buffer. A hundred opaque blocks
// along a ray are therefore as faint as one, and can't hide the focused region.
// The depth-free composite goes behind the ordinary scene, including its glass.
export class RegionBackdrop {
  readonly model = new T.Group()
  private readonly shared: SharedMesh = { faces: 0 }
  private readonly target = new T.WebGLRenderTarget(1, 1)
  private readonly view = new T.Matrix4()
  private readonly projection = new T.Matrix4()
  private dirty = true
  private readonly plane = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: {
        backdrop: { value: this.target.texture },
        texel: { value: new T.Vector2() },
        strength: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
      // Sort before opaque geometry while compositing over either a transparent
      // canvas or the solid background used for a video export.
      blending: T.CustomBlending,
      blendSrc: T.OneFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
      vertexShader: `
      varying vec2 coords;
      void main() {
        coords = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
      fragmentShader: `
      uniform sampler2D backdrop;
      uniform vec2 texel;
      uniform float strength;
      varying vec2 coords;
      void main() {
        vec2 d = texel * 0.55;
        vec4 c = 0.25 * (
          texture2D(backdrop, coords + d) + texture2D(backdrop, coords - d) +
          texture2D(backdrop, coords + vec2(d.x,-d.y)) +
          texture2D(backdrop, coords + vec2(-d.x,d.y))
        );
        // Filtering premultiplied color keeps transparent edges clean.
        vec3 color = c.rgb / max(c.a, 0.0001);
        float gray = dot(color, vec3(0.2126,0.7152,0.0722));
        gl_FragColor = vec4(mix(color,vec3(gray),0.35),c.a * strength);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }
    `,
    }),
  )
  private readonly foreground: T.Group
  private readonly cache?: RegionMesh
  constructor(foreground: T.Group, scene: T.Scene, cache?: RegionMesh) {
    this.cache = cache
    this.foreground = foreground
    this.plane.frustumCulled = false
    this.plane.renderOrder = -1000
    scene.add(this.plane)
  }
  build(
    parts: Part[],
    rest: Part[],
    filter: Filters,
    pack: Pack | undefined,
    drops: ReadonlySet<Part>,
  ) {
    // Share the two atlases and the original face cap, but not occlusion,
    // water or rail indices. Cutting through a wall must reveal its faces.
    const secondary = { ...filter, boxes: false, inventory: false, xray: false, path: undefined }
    if (this.cache) {
      return (
        this.cache.draw(this.foreground, parts, filter, pack, drops) +
        this.cache.draw(this.model, rest, secondary, pack)
      )
    }
    const primary = assemble(this.foreground, parts, filter, pack, drops, this.shared, true)
    const background = assemble(this.model, rest, secondary, pack, undefined, this.shared, true)
    return primary + background
  }
  invalidate() {
    this.dirty = true
  }
  setGlass(value: number) {
    this.model.traverse((o) => {
      if (o.userData.glass) applyGlass(o as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>, 1, value)
    })
    this.invalidate()
  }
  draw(renderer: T.WebGLRenderer, scene: T.Scene, cam: T.Camera, opacity: number) {
    const { width, height } = renderer.domElement
    const scale = Math.min(0.5 / renderer.getPixelRatio(), 1024 / Math.max(width, height, 1))
    const w = Math.max(1, Math.round(width * scale)),
      h = Math.max(1, Math.round(height * scale))
    const uniforms = this.plane.material.uniforms
    uniforms.strength.value = opacity
    // Redrawing annotations and adjusting opacity can reuse the last image.
    if (
      !this.dirty &&
      this.target.width === w &&
      this.target.height === h &&
      this.view.equals(cam.matrixWorldInverse) &&
      this.projection.equals(cam.projectionMatrix)
    ) {
      renderer.render(scene, cam)
      return false
    }
    this.target.setSize(w, h)
    uniforms.texel.value.set(1 / w, 1 / h)
    this.model.traverseVisible((o) => o.userData.glass?.update(o, cam))
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.target)
      renderer.render(this.model, cam)
    } finally {
      renderer.setRenderTarget(previous)
    }
    this.view.copy(cam.matrixWorldInverse)
    this.projection.copy(cam.projectionMatrix)
    this.dirty = false
    const reset = renderer.info.autoReset
    try {
      renderer.info.autoReset = false
      renderer.render(scene, cam)
    } finally {
      renderer.info.autoReset = reset
    }
    return true
  }
  dispose() {
    this.plane.removeFromParent()
    this.plane.geometry.dispose()
    this.plane.material.dispose()
    this.target.dispose()
    if (this.cache) {
      this.cache.release(this.foreground)
      this.cache.release(this.model)
      return
    }
    const { atlas, surfaces } = this.shared
    clear(this.model, atlas, surfaces)
    clear(this.foreground, atlas, surfaces)
    atlas?.dispose()
    surfaces?.dispose()
  }
}
