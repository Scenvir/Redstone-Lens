import * as T from 'three'
import { preference, rememberPreference } from './preferences.ts'

export const sensitivities = [25, 50, 75, 100, 125, 150, 200, 300]
export function sensitivityPercent(value: unknown) {
  return typeof value === 'number' && sensitivities.includes(value) ? value : 100
}

export const speeds = [4, 8, 16, 32, 64]
export const editReach = 5
const keys = [
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'KeyR',
]
export function travel(held: ReadonlySet<string>, yaw: number, speed: number, dt: number) {
  const down = (code: string) => Number(held.has(code))
  const fast = down('ControlLeft') || down('ControlRight') || down('KeyR')
  return new T.Vector3(
    down('KeyD') - down('KeyA'),
    down('Space') - (down('ShiftLeft') || down('ShiftRight')),
    down('KeyS') - down('KeyW'),
  )
    .normalize()
    .applyAxisAngle(new T.Vector3(0, 1, 0), yaw)
    .multiplyScalar(speed * (fast ? 3 : 1) * Math.min(0.1, Math.max(0, dt)))
}
export function typing(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      !!target.closest('input:not([type=checkbox]):not([type=radio]),textarea,select'))
  )
}

export class Flight {
  camera = new T.PerspectiveCamera(70, 1, 0.05, 64)
  active = false
  blocked = false
  inventoryOpen = false
  editing = false
  onSlot?: (direction: number) => void
  get paused() {
    return this.blocked || this.inventoryOpen
  }
  get aiming() {
    return this.active && !this.paused && (this.locked || this.fallback)
  }
  setSpeed(n: number) {
    const index = speeds.indexOf(n)
    if (index < 0) return
    this.speedIndex = index
    this.change()
  }
  fallback = false
  private wantsLock = false
  private sensitivity = sensitivityPercent(preference('sensitivity'))
  setSensitivity(n: number) {
    this.sensitivity = sensitivityPercent(n)
    rememberPreference('sensitivity', this.sensitivity)
    this.change()
  }
  private speedIndex = 1
  private held = new Set<string>()
  private frame = 0
  private last = 0
  private drag?: { id: number; button: number; x: number; y: number; moved: boolean }
  private events = new AbortController()
  get speed() {
    return speeds[this.speedIndex]
  }
  get locked() {
    return document.pointerLockElement === this.canvas
  }
  get status() {
    return {
      active: this.active,
      locked: this.locked,
      fallback: this.fallback,
      speed: this.speed,
      sensitivity: this.sensitivity,
      range: this.camera.far,
    }
  }
  private canvas: HTMLCanvasElement
  private draw: () => void
  private change: () => void
  constructor(canvas: HTMLCanvasElement, draw: () => void, change: () => void) {
    this.canvas = canvas
    this.draw = draw
    this.change = change
    this.camera.rotation.order = 'YXZ'
    const signal = this.events.signal
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          !this.active ||
          this.paused ||
          e.metaKey ||
          e.altKey ||
          e.isComposing ||
          typing(e.target)
        )
          return
        if (e.code === 'Escape') {
          this.release()
          return
        }
        if (!keys.includes(e.code)) return
        if (
          this.editing &&
          (!this.aiming || e.code === 'KeyR' || e.code.startsWith('Control') || e.ctrlKey)
        )
          return
        if (e.code === 'Space' && !this.locked && e.target instanceof HTMLButtonElement) return
        e.preventDefault()
        if (!e.repeat) {
          this.advance()
          this.held.add(e.code)
          this.invalidate()
        }
      },
      { signal },
    )
    window.addEventListener(
      'keyup',
      (e) => {
        if (!this.held.has(e.code)) return
        this.advance()
        this.held.delete(e.code)
        this.invalidate()
      },
      { signal },
    )
    window.addEventListener('blur', () => this.release(), { signal })
    document.addEventListener(
      'focusin',
      (e) => {
        if (typing(e.target)) this.release()
      },
      { signal },
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.release()
      },
      { signal },
    )
    document.addEventListener(
      'pointerlockchange',
      () => {
        if (this.locked && (!this.wantsLock || !this.active || this.paused)) {
          this.release()
          return
        }
        this.held.clear()
        this.drag = undefined
        if (this.locked) this.fallback = false
        else this.wantsLock = false
        this.change()
      },
      { signal },
    )
    document.addEventListener('pointerlockerror', this.failed, { signal })
    document.addEventListener(
      'mousemove',
      (e) => {
        if (this.locked && this.active && !this.paused) this.turn(e.movementX, e.movementY)
      },
      { signal },
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active || this.paused || !e.deltaY || e.ctrlKey || e.metaKey) return
        e.preventDefault()
        if (this.editing) {
          if (this.aiming) this.onSlot?.(Math.sign(e.deltaY))
          return
        }
        this.speedIndex = T.MathUtils.clamp(
          this.speedIndex - Math.sign(e.deltaY),
          0,
          speeds.length - 1,
        )
        this.change()
      },
      { signal, passive: false },
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        const d = this.drag
        if (!d || d.id !== e.pointerId || this.locked || d.button !== 0) return
        if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
        d.moved = true
        this.turn(e.clientX - d.x, e.clientY - d.y)
        d.x = e.clientX
        d.y = e.clientY
      },
      { signal },
    )
    canvas.addEventListener(
      'pointercancel',
      () => {
        this.drag = undefined
      },
      { signal },
    )
  }
  private failed = () => {
    if (!this.active || this.locked || !this.wantsLock) return
    this.wantsLock = false
    this.fallback = true
    this.change()
  }
  down(e: PointerEvent) {
    if (!this.active || this.paused || !e.isPrimary) return
    this.canvas.focus({ preventScroll: true })
    this.drag = { id: e.pointerId, button: e.button, x: e.clientX, y: e.clientY, moved: false }
    if (!this.locked && e.button === 0) this.canvas.setPointerCapture(e.pointerId)
  }
  pick(e: PointerEvent) {
    if (this.paused || !e.isPrimary) return false
    const d = this.drag
    this.drag = undefined
    if (!d || d.id !== e.pointerId || d.button !== e.button || d.moved) return false
    if (this.aiming) return true
    // The first click after releasing the pointer only reacquires it.
    if (e.button === 0) this.lock()
    return false
  }
  lock() {
    if (!this.active || this.paused || this.locked || this.wantsLock) return
    this.canvas.focus({ preventScroll: true })
    this.wantsLock = true
    try {
      Promise.resolve(this.canvas.requestPointerLock()).catch(this.failed)
    } catch {
      this.failed()
    }
  }
  private turn(x: number, y: number) {
    const scale = (0.002 * this.sensitivity) / 100
    this.camera.rotation.y -= x * scale
    this.camera.rotation.x = T.MathUtils.clamp(
      this.camera.rotation.x - y * scale,
      -Math.PI / 2,
      Math.PI / 2,
    )
    this.invalidate()
  }
  focus(at: T.Vector3, distance = 4) {
    this.camera.position
      .copy(at)
      .addScaledVector(this.camera.getWorldDirection(new T.Vector3()), -distance)
    this.invalidate()
  }
  enter(at: T.Vector3, from: T.Camera, distance: number, gridAxis?: number) {
    this.active = true
    this.held.clear()
    this.fallback = false
    this.camera.quaternion.copy(from.quaternion)
    // An empty grid seen edge-on has no pickable point. Tilt only the flight camera.
    if (gridAxis !== undefined) {
      const dir = from.getWorldDirection(new T.Vector3())
      if (Math.abs(dir.getComponent(gridAxis)) < 0.15) {
        dir.setComponent(gridAxis, -0.65)
        this.camera.lookAt(dir.add(this.camera.position))
      }
    }
    this.focus(at, distance)
    // Keep the request inside the original keydown or button activation.
    this.lock()
    this.change()
  }
  setRange(range: number) {
    this.camera.far = range
    this.camera.updateProjectionMatrix()
    this.invalidate()
    this.change()
  }
  release() {
    this.wantsLock = false
    this.held.clear()
    this.drag = undefined
    if (this.locked) document.exitPointerLock()
  }
  exit() {
    if (!this.active) return
    this.active = false
    this.release()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.change()
    this.draw()
  }
  invalidate() {
    if (this.active && !this.frame) this.frame = requestAnimationFrame(this.step)
  }
  // Integrate before key transitions too, so a tap between frames still moves the camera.
  private advance() {
    const now = performance.now()
    if (this.held.size)
      this.camera.position.add(
        travel(this.held, this.camera.rotation.y, this.speed, (now - this.last) / 1000),
      )
    this.last = now
  }
  private step = () => {
    this.frame = 0
    this.advance()
    if ([...this.held].some((k) => k !== 'KeyR' && !k.startsWith('Control'))) this.invalidate()
    this.draw()
  }
  dispose() {
    this.events.abort()
    this.release()
    cancelAnimationFrame(this.frame)
    this.active = false
  }
}
