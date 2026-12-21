import type { Vec } from './litematic.ts'
import { BlastRandom, validSeed } from './random.ts'

// A snapshot at the instant of item use. No player entity or inventory is
// needed to replay the shot, including when the source has no entities.
export type PearlThrow = {
  feet: Vec
  yaw: number
  pitch: number
  crouching?: boolean
  velocity?: Vec
  onGround?: boolean
  seed?: number
}

const vector = (v: Vec, limit: number) =>
  Array.isArray(v) &&
  v.length === 3 &&
  Array.from(v).every((n) => Number.isFinite(n) && Math.abs(n) <= limit)

export function validateThrow(p: PearlThrow) {
  if (
    !p ||
    typeof p !== 'object' ||
    Object.keys(p).some(
      (k) => !['feet', 'yaw', 'pitch', 'crouching', 'velocity', 'onGround', 'seed'].includes(k),
    ) ||
    !vector(p.feet, 30000000) ||
    Math.abs(p.feet[1] + f(p.crouching ? 1.27 : 1.62) - f(0.1)) > 30000000 ||
    !Number.isFinite(p.yaw) ||
    !Number.isFinite(p.pitch) ||
    Math.abs(p.pitch) > 90 ||
    (p.velocity !== undefined && !vector(p.velocity, 4)) ||
    (p.onGround !== undefined && typeof p.onGround !== 'boolean') ||
    (p.crouching !== undefined && typeof p.crouching !== 'boolean') ||
    (p.seed !== undefined && !validSeed(p.seed))
  )
    throw RangeError('投珠需要有效的脚部坐标、朝向、姿态、速度和随机种子')
}

// Mth samples a 65536-entry float sine table. Preserve the float products
// before lookup, including the different truncation of negative angles.
const f = Math.fround
function direction(degrees: number, version: number) {
  const angle = f(f(degrees % 360) * f(Math.PI / 180))
  const sample = (i: number) => f(Math.sin((Math.trunc(i) & 65535) * ((2 * Math.PI) / 65536)))
  if (version && version < 4671) {
    const i = f(angle * f(10430.378))
    return { sin: sample(i), cos: sample(f(i + 16384)) }
  }
  const scale = 65536 / (2 * Math.PI)
  if (version && version < 5136) {
    const i = angle * scale
    return { sin: sample(i), cos: sample(i + 16384) }
  }
  const i = Math.abs(angle) * scale
  return {
    sin: (angle < 0 ? -1 : 1) * sample(i + 0.5),
    cos: sample(i + 16384 + 0.5),
  }
}

export function pearlShot(p: PearlThrow, version: number, defaultSeed: number) {
  validateThrow(p)
  const yaw = direction(p.yaw, version),
    pitch = direction(p.pitch, version)
  const dx = f(-yaw.sin * pitch.cos),
    dy = -pitch.sin,
    dz = f(yaw.cos * pitch.cos)
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
  // Projectile.shootFromRotation draws two doubles per component, then
  // adds the thrower's known movement. The projectile has its own RNG.
  const seed = p.seed ?? defaultSeed
  const random = new BlastRandom(seed)
  const shoot = (n: number) => (n / length + 0.0172275 * (random.double() - random.double())) * 1.5
  const [vx, vy, vz] = p.velocity ?? [0, 0, 0]
  const velocity: Vec = [
    shoot(dx) + vx,
    shoot(dy) + (p.onGround === false ? vy : 0),
    shoot(dz) + vz,
  ]
  const [x, y, z] = p.feet
  const pos: Vec = [x, y + f(p.crouching ? 1.27 : 1.62) - f(0.1), z]
  return { pos, velocity, seed }
}
