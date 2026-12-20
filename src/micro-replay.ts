import { Circuit } from './simulator.ts'
import { causeWindow, MicroLog, type MicroQuery } from './micro.ts'

// Never pause half-way through a callback in the live simulation. A diagnostic
// replay has no breakpoints. Include all manual actions at the inspected tick.
export function traceTick(request: MicroQuery) {
  const { tick, actions } = request
  if (!Number.isSafeInteger(tick) || tick < 0) throw Error('无效游戏刻')
  const log = new MicroLog(request)
  const start = request.causeOrder === undefined ? tick : Math.max(0, tick - causeWindow)
  log.begin(start)
  const sim = new Circuit(
    request.cells,
    request.bodies,
    request.options,
    start === 0 ? log : undefined,
  )
  let cursor = 0
  for (let t = 0; t <= tick; t++) {
    if (t === start && t > 0) sim.trace(log)
    if (t > start) log.begin(t)
    if (t) sim.step()
    while (actions[cursor]?.tick === t) {
      const a = actions[cursor++]
      if (a.type === 'input') sim.input(a.index, a.control, a.value)
      else if (a.type === 'launch') sim.launch(a.index, a.velocity)
      else sim.setChunks(a.chunks)
    }
  }
  return log.result
}
