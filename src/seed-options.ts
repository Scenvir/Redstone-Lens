import type { ActionAt, Request } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { validSeed } from './random.ts'

export type SeedGoal = { mode: 'clear' | 'restore'; from: Vec; to?: Vec }
export type SeedOptions = {
  start: number
  count: number
  tick: number
  stride?: number
  goal?: SeedGoal
}
export type SeedScan = Omit<Extract<Request, { type: 'load' }>, 'type' | 'probes' | 'replay'> & {
  type: 'seeds'
  actions: ActionAt[]
  config: SeedOptions
}
export type SeedTrial = {
  seed: number
  blasts: number
  destroyed: number
  remaining?: number
  differences?: number
  first?: Vec
  warnings: string[]
}
export type SeedReport = {
  config: SeedOptions
  trials: SeedTrial[]
  frequencies: { pos: Vec; count: number }[]
}

// Nearby seeds can give nearly identical first rolls. An odd step spreads
// the samples across all 32 bits without repeating before the full period.
export const spread = 0x9e3779b1
export function seedList({ start, count, tick, stride = spread, goal }: SeedOptions) {
  if (!validSeed(start) || !validSeed(stride) || !(stride & 1))
    throw Error('种子应为 0–4294967295 的整数，间隔须为该范围内的奇数。')
  if (!Number.isInteger(count) || count < 1 || count > 512) throw Error('每批可测试 1–512 个种子。')
  if (!Number.isSafeInteger(tick) || tick < 0) throw Error('目标游戏刻须为非负整数。')
  if (goal) {
    if (goal.mode !== 'clear' && goal.mode !== 'restore') throw Error('未知的检查条件。')
    for (const p of [goal.from, goal.to ?? goal.from])
      if (
        !Array.isArray(p) ||
        p.length !== 3 ||
        !Array.from(p).every((n) => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647)
      )
        throw Error('请填写投影坐标，例如 6,1,7。')
  }
  return Array.from({ length: count }, (_, i) => (start + Math.imul(i, stride)) >>> 0)
}
