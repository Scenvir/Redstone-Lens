import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { dustCenters } from '../src/ticks.ts'
import { chunk, gridSpan, worldPos } from '../src/placement.ts'
import { scanPositions, firstDifference } from '../src/scan.ts'
import { positionRace } from './fixtures.mjs'

const cells = positionRace().parts.map(({ id, pos, state }) => ({ id: id.slice(10), pos, state }))
const input = { type: 'input', index: 5, control: 'toggle', value: 0 }
const low = [64, 179, 0],
  high = [64, 202, 0]

test('world coordinates and grid lines stay aligned for negative positions and region offsets', () => {
  assert.deepEqual(worldPos([-6, 5, -20], [3, -64, 4]), [-3, -59, -16])
  assert.deepEqual([-17, -16, -1, 0, 15, 16].map(chunk), [-2, -1, -1, 0, 0, 1])
  assert.deepEqual(gridSpan(-5, 9, -12), [-20, 12])
  assert.deepEqual(gridSpan(-16, -1, 0), [-16, 0])
  assert.deepEqual(gridSpan(0, 16, 15), [-15, 17])
})

test('world origin affects Java dust iteration without translating the cells', () => {
  const pos = [13, 7, 4]
  assert.deepEqual(dustCenters(pos, low), [4, 3, 1, 6, 5, 2, 0])
  assert.deepEqual(dustCenters(pos, high), [6, 5, 2, 0, 4, 3, 1])
  for (const origin of [low, high, [-23456788, -30, 28765432]]) {
    assert.deepEqual(dustCenters(pos, origin), dustCenters(worldPos(pos, origin)))
  }
  const source = structuredClone(cells)
  for (const [origin, first] of [
    [low, 0],
    [high, 2],
  ]) {
    const sim = new Circuit(cells, [], { origin })
    sim.input(input.index, input.control)
    sim.step()
    assert.equal(sim.power[first], 15)
    assert.deepEqual(sim.cells[first].pos, cells[first].pos)
    assert.equal(sim.cells[2 - first].pos[0], 11)
    assert.deepEqual(cells, source)
  }
})

test('reset discards cached hash orders, preserves probes and uses the most recent placement', () => {
  const core = new DebuggerCore()
  const probes = [{ index: 0, slot: 0, trigger: 'off', target: 15 }]
  core.request({ type: 'load', cells, probes, options: { origin: low, physics: false } })
  for (const [origin, expected] of [
    [low, 15],
    [high, 0],
    [undefined, 0],
    [low, 15],
  ]) {
    const reset = core.request({ type: 'reset', origin })
    assert.equal(reset.tick, 0)
    core.request(input)
    const f = core.request({ type: 'step', count: 1 })
    assert.equal(f.samples[0].values[0], expected)
    assert.equal(f.changes.find((c) => c.index === 0).pos[0], expected ? 12 : 11)
  }
})

test('scan replays paused input timing, stops on the first divergent tick and keeps the source unchanged', () => {
  const source = structuredClone(cells)
  const scan = {
    type: 'scan',
    axis: 1,
    stride: 17,
    origin: [64, 32, 0],
    cells,
    actions: [{ ...input, tick: 8 }],
    tick: 14,
  }
  const results = [...scanPositions(scan)]
  assert.equal(results.length, 15)
  const diffs = results.filter((r) => r.difference)
  assert.deepEqual(
    diffs.map((r) => [r.origin, r.difference.tick]),
    [[high, 9]],
  )
  assert.equal(firstDifference({ ...scan, tick: 8 }, high), undefined)
  assert.equal(
    firstDifference({ ...scan, actions: [...scan.actions, ...scan.actions] }, high),
    undefined,
  )
  assert.deepEqual(cells, source)
  assert.deepEqual(scan.origin, [64, 32, 0])
})
