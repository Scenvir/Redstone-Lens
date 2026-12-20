import type { Vec } from './litematic.ts'

// Keep all geometry and probe addresses local, including in negative-size regions.
export function worldPos([x, y, z]: Vec, [ox, oy, oz]: Vec): Vec {
  return [x + ox, y + oy, z + oz]
}
export function chunk(n: number) {
  return Math.floor(n / 16)
}
export type ChunkMode = 'entity' | 'block' | 'full'
export type ChunkPlan = {
  center?: [number, number]
  fixed?: Record<string, 'entity' | 'block'>
  overrides?: Record<string, ChunkMode>
}
export function worldChunk(pos: Vec, origin: Vec): [number, number] {
  return [chunk(pos[0] + origin[0]), chunk(pos[2] + origin[2])]
}
// Overrides apply to world chunks and take precedence over either static preset.
export function chunkMode(plan: ChunkPlan, x: number, z: number): ChunkMode {
  const mode = plan.overrides?.[x + ',' + z]
  if (mode) return mode
  if (plan.fixed) return plan.fixed[x + ',' + z] ?? 'full'
  if (!plan.center) return 'entity'
  const r = Math.max(Math.abs(x - plan.center[0]), Math.abs(z - plan.center[1]))
  return r === 0 ? 'entity' : r === 1 ? 'block' : 'full'
}
export class ChunkSchedule {
  readonly origin: Vec
  plan: ChunkPlan
  constructor(origin: Vec, plan: ChunkPlan = {}) {
    this.origin = origin
    this.plan = plan
  }
  mode(pos: Vec) {
    if (!this.plan.center && !this.plan.fixed && !this.plan.overrides) return 'entity'
    return chunkMode(this.plan, ...worldChunk(pos, this.origin))
  }
  blocks = (pos: Vec) => this.mode(pos) !== 'full'
  entities = (pos: Vec) => this.mode(pos) === 'entity'
}
export function gridSpan(lo: number, hi: number, origin: number) {
  return [chunk(lo + origin) * 16 - origin, (chunk(hi + origin) + 1) * 16 - origin]
}
