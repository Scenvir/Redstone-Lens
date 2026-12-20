import type { Request, Cell, ActionAt } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { Circuit } from './simulator.ts'

export type { ActionAt } from './circuit.ts'
export type Scan = Omit<Extract<Request, { type: 'load' }>, 'type' | 'probes' | 'replay'> & {
  type: 'scan'
  tick: number
  actions: ActionAt[]
  origin: Vec
  axis: number
  stride: number
}
export type Result = {
  origin: Vec
  difference?: { tick: number; index: number; pos: Vec }
}

function sameBlock(a: Cell, b: Cell) {
  if (a.hidden !== b.hidden) return false
  if (a.hidden) return true
  if (a.id !== b.id) return false
  for (let k = 0; k < 3; k++) if (a.pos[k] !== b.pos[k]) return false
  for (const key in a.state) if (a.state[key] !== b.state[key]) return false
  for (const key in b.state) if (a.state[key] !== b.state[key]) return false
  return true
}

// Keep two simulations alive at a time. Only inspect changed cells, ignoring
// notification order when it has no observable effect on block state.
export function firstDifference(data: Scan, origin: Vec): Result['difference'] {
  const build = (origin: Vec) => new Circuit(data.cells, data.bodies, { ...data.options, origin })
  const a = build(data.origin),
    b = build(origin)
  const compare = () => {
    for (const frame of [a.frame(), b.frame()]) {
      for (const { index } of frame.changes) {
        if (a.power[index] !== b.power[index] || !sameBlock(a.cells[index], b.cells[index]))
          return { tick: a.tick, index, pos: data.cells[index]?.pos ?? a.cells[index].pos }
      }
    }
  }
  let cursor = 0
  for (let t = 0; t <= data.tick; t++) {
    if (t) {
      a.step()
      b.step()
    }
    const difference = compare()
    if (difference) return difference
    while (data.actions[cursor]?.tick === t) {
      const event = data.actions[cursor++]
      for (const sim of [a, b]) {
        if (event.type === 'input') sim.input(event.index, event.control, event.value)
        else if (event.type === 'chunks') sim.setChunks(event.chunks)
        else sim.launch(event.index, event.velocity)
      }
      const after = compare()
      if (after) return after
    }
  }
}

export function* scanPositions(data: Scan): Generator<Result> {
  const { axis, stride } = data
  for (let n = 1; n < 16; n++) {
    const origin: Vec = [...data.origin]
    origin[axis] += stride * n
    yield { origin, difference: firstDifference(data, origin) }
  }
}
