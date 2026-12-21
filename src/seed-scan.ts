import {
  seedList,
  type SeedGoal,
  type SeedScan,
  type SeedReport,
  type SeedTrial,
} from './seed-options.ts'
import { sameData, type Vec } from './litematic.ts'
import { Circuit } from './simulator.ts'

function region(s: Circuit, goal: SeedGoal) {
  const a = goal.from,
    b = goal.to ?? a
  const lo = a.map((v, i) => Math.min(v, b[i])),
    hi = a.map((v, i) => Math.max(v, b[i]))
  const state = new Map<string, unknown>()
  // Only walk occupied cells, even for sparse or very large coordinate ranges.
  for (let i = 0; i < s.cells.length; i++) {
    const c = s.cells[i]
    if (c.hidden || !c.pos.every((v, k) => v >= lo[k] && v <= hi[k])) continue
    state.set(
      c.pos.join(),
      goal.mode === 'clear'
        ? true
        : {
            id: c.id,
            state: { ...c.state },
            level: s.power[i],
            moving: !s.canOperate(i),
            items: c.stock?.items.slice().sort((x, y) => x.slot - y.slot),
          },
    )
  }
  return state
}

export function scanSeeds(data: SeedScan, progress?: (completed: number) => void): SeedReport {
  const { config } = data
  const { tick, goal } = config
  const trials: SeedTrial[] = []
  const hits = new Map<string, number>()
  for (const seed of seedList(config)) {
    const sim = new Circuit(data.cells, data.bodies, { ...data.options, seed })
    const initial = goal?.mode === 'restore' ? region(sim, goal) : new Map<string, unknown>()
    const removed = new Set<string>()
    sim.onBlastRemoval = (p) => removed.add(p.join())
    const warnings = new Set<string>()
    for (const a of data.actions) {
      if (a.tick > tick) break
      sim.step(a.tick - sim.tick)
      if (a.type === 'input') {
        if (!sim.canOperate(a.index)) warnings.add('input')
      } else if (a.type === 'launch') {
        if (!sim.entityReadings().some((b) => b.index === a.index && b.state !== 'portal'))
          warnings.add('launch')
        else if (a.index < 0) warnings.add('slot')
      }
      sim.applyAction(a)
    }
    sim.step(tick - sim.tick)
    const frame = sim.frame()
    for (const review of frame.reviews ?? []) warnings.add(review.kind)
    if (frame.capacity?.failedPrime || frame.totals?.limited) warnings.add('capacity')
    if (frame.totals?.craftFailure) warnings.add('craft')
    for (const key of removed) hits.set(key, (hits.get(key) ?? 0) + 1)
    const trial: SeedTrial = {
      seed,
      blasts: sim.blasts?.count ?? 0,
      destroyed: sim.blasts?.destroyed ?? 0,
      warnings: [...warnings],
    }
    if (goal) {
      const final = region(sim, goal)
      trial.remaining = final.size
      let differences = 0
      const mark = (key: string) => {
        differences++
        trial.first ??= key.split(',').map(Number) as Vec
      }
      for (const [key, before] of initial) if (!sameData(before, final.get(key))) mark(key)
      for (const key of final.keys()) if (!initial.has(key)) mark(key)
      trial.differences = differences
    }
    trials.push(trial)
    progress?.(trials.length)
  }
  const frequencies = Array.from(hits, ([key, count]) => ({
    pos: key.split(',').map(Number) as Vec,
    count,
  }))
  frequencies.sort(
    (a, b) =>
      b.count - a.count || a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0] || a.pos[2] - b.pos[2],
  )
  return { config, trials, frequencies }
}
