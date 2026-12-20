import test from 'node:test'
import assert from 'node:assert/strict'
import { DebuggerCore, History, matches } from '../src/tracing.ts'
import { describeCircuit, historyLimit, updateLimit, maxProbes } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { timingDemo } from './fixtures.mjs'

const probe = (index, trigger = 'off', target = 15, slot = 0) => ({ index, slot, trigger, target })
const lever = (x) => ({ id: 'lever', pos: [x, 0, 0], state: { powered: 'false', face: 'floor' } })
const wire = (x) => ({
  id: 'redstone_wire',
  pos: [x, 0, 0],
  state: { power: '0', east: 'side', west: 'side', north: 'none', south: 'none' },
})
function start(cells, probes) {
  const core = new DebuggerCore(),
    history = new History()
  const send = (request) => {
    const f = core.request(request)
    history.append(f)
    return f
  }
  const init = send({ type: 'load', cells, probes })
  return {
    init,
    history,
    input: (index, control = 'toggle', value = 0) => send({ type: 'input', index, control, value }),
    step: (count = 1) => send({ type: 'step', count }),
    watch: (probes) => send({ type: 'watch', probes }),
    reset: () => send({ type: 'reset' }),
  }
}

test('accelerated steps stop exactly at successive demo edges, including delayed lamp off', () => {
  const { parts } = timingDemo()
  const { cells } = describeCircuit(parts, network(parts))
  const inputs = cells.flatMap((p, i) => (p.pos[0] === 0 && p.pos[1] === 1 ? [i] : []))
  const lamps = cells.flatMap((p, i) => (p.id === 'redstone_lamp' ? [i] : []))
  const { init, history, input, step } = start(
    cells,
    lamps.map((i, slot) => probe(i, 'change', 15, slot)),
  )
  assert.equal(init.hit, undefined)
  inputs.forEach((i) => input(i))
  assert.equal(history.rows.length, 1)
  for (const [tick, lamp] of [
    [2, 0],
    [4, 1],
    [8, 2],
    [28, 1],
  ]) {
    const frame = step(20)
    assert.equal(frame.tick, tick)
    assert.equal(frame.hit.index, lamps[lamp])
    assert.equal(frame.hit.tick, tick)
    assert.equal(frame.hit.after, tick === 28 ? 0 : 15)
    assert.equal(frame.samples.at(-1).updates[frame.hit.order - 1].index, lamps[lamp])
  }
  assert.deepEqual(
    history.rows.map((s) => s.tick),
    Array.from({ length: 29 }, (_, i) => i),
  )
  assert.equal(history.at(1).total, 0)
  assert.equal(history.at(27).values[lamps[1]], 15)
  assert.equal(history.at(28).values[lamps[1]], 0)
  assert.equal(step(2).tick, 30)
})

test('a 1 gt input and all intermediate levels survive a coalesced step', () => {
  const { history, input, step } = start([lever(0), wire(1), wire(2)], [probe(1, 'equal', 13)])
  input(0, 'pulse', 1)
  assert.equal(history.at(0).values[1], 15)
  const f = step(10)
  assert.equal(f.tick, 1)
  assert.deepEqual(f.hit, { index: 1, before: 15, after: 13, tick: 1, order: 2, detail: '' })
  const s = history.at(1)
  assert.equal(s.values[1], 0)
  assert.deepEqual(
    s.updates.slice(0, 3).map((u) => [u.index, u.before, u.after]),
    [
      [0, 15, 0],
      [1, 15, 13],
      [2, 14, 12],
    ],
  )
  assert.equal(s.transitions[1], s.updates.filter((u) => u.index === 1).length)
  assert(s.transitions[1] > 1)
  assert.equal(step(10).tick, 11)
})

test('same-tick on/off is one updated sample, retaining ordered edges and earliest hit', () => {
  const { history, input, step } = start(
    [lever(0), wire(1)],
    [probe(1, 'change'), probe(0, 'rise', 15, 1)],
  )
  const on = input(0)
  assert.equal(on.hit.index, 0)
  assert.equal(on.hit.order, 1)
  const off = input(0)
  assert.equal(off.hit.index, 1)
  assert.equal(off.hit.order, 4)
  assert.equal(history.rows.length, 1)
  assert.deepEqual(
    history.at(0).updates.map((u) => [u.index, u.after]),
    [
      [0, 15],
      [1, 15],
      [0, 0],
      [1, 0],
    ],
  )
  assert.deepEqual(history.at(0).values, { 0: 0, 1: 0 })
  assert.deepEqual(history.at(0).transitions, { 0: 2, 1: 2 })
  assert.equal(on.samples[0].updates.length, 2)
  assert.equal(on.samples[0].transitions[0], 1)
  assert.equal(step(2).hit, undefined)
})

test('analog edges require a crossing and equality requires entering a value', () => {
  for (const [before, after, expected] of [
    [0, 0, []],
    [0, 7, ['rise', 'change', 'equal']],
    [1, 7, ['change', 'equal']],
    [7, 7, []],
    [10, 4, ['change']],
    [7, 0, ['fall', 'change']],
  ]) {
    assert.deepEqual(
      ['rise', 'fall', 'change', 'equal', 'off'].filter((t) => matches(probe(0, t, 7), before, after)),
      expected,
    )
  }
  const { input, watch, step } = start(
    [{ id: 'daylight_detector', pos: [0, 0, 0], state: { power: '7' } }],
    [probe(0, 'equal', 7)],
  )
  assert.equal(input(0, 'level', 7).hit, undefined)
  assert.equal(input(0, 'level', 4).hit, undefined)
  assert.equal(input(0, 'level', 7).hit.after, 7)
  assert.equal(watch([probe(0, 'fall')]).hit, undefined)
  step()
  assert.equal(input(0, 'level', 0).hit.tick, 1)
})

test('mode changes are logged separately from signal changes', () => {
  const { input, history } = start(
    [
      {
        id: 'repeater',
        pos: [0, 0, 0],
        state: { delay: '1', facing: 'east', locked: 'false', powered: 'false' },
      },
    ],
    [probe(0, 'change')],
  )
  assert.equal(input(0, 'cycle').hit, undefined)
  assert.equal(history.at(0).updates[0].detail, 'delay=2')
  assert.equal(history.at(0).total, 1)
  assert.deepEqual(history.at(0).transitions, {})
})

test('truncated update lists still count all writes and detect late breakpoints', () => {
  const { history, input } = start([lever(0), lever(3)], [probe(1, 'rise')])
  for (let i = 0; i < updateLimit + 2; i++) input(0)
  const hit = input(1).hit
  assert.equal(hit.order, updateLimit + 3)
  assert.equal(history.at(0).total, hit.order)
  assert.equal(history.at(0).updates.length, updateLimit)
  assert.equal(history.at(0).values[1], 15)
})

test('CSV leaves unobserved ticks blank and never transfers data between probes reusing a slot', () => {
  const cells = [lever(-3), lever(2)]
  const { input, step, watch, history } = start(cells, [probe(0)])
  input(0)
  step(2)
  const latest = [probe(1)]
  watch(latest)
  input(1)
  step()
  assert.equal(history.csv(latest, cells), 'gt,A [2 0 0]\r\n0,\r\n1,\r\n2,15\r\n3,15')
  assert.equal(history.at(1).values[0], 15)
})

test('history and probe counts are bounded; reset clears the timeline and preserves breakpoints', () => {
  const cells = Array.from({ length: maxProbes + 1 }, (_, i) => lever(2 * i))
  const { history, init, step, input, reset } = start(
    cells,
    cells.map((_, i) => probe(i, 'rise', 15, i)),
  )
  assert.equal(Object.keys(init.samples[0].values).length, maxProbes)
  assert.equal(input(maxProbes).hit, undefined)
  for (let i = 0; i < 20; i++) step(20)
  assert.equal(history.rows.length, historyLimit)
  assert.equal(history.first, 401 - historyLimit)
  assert.equal(history.at(history.first - 1), undefined)
  assert.equal(history.at(400).tick, 400)
  assert.equal(input(0).hit.tick, 400)
  assert.equal(reset().hit, undefined)
  assert.equal(history.rows.length, 1)
  assert.equal(history.at(0).values[0], 0)
  assert.equal(history.at(0).total, 0)
  assert.equal(input(0).hit.tick, 0)
})
