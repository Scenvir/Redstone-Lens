import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { directions, shift } from '../src/pistons.ts'
import { DebuggerCore } from '../src/tracing.ts'

const cell = (id, pos, state = {}) => ({ id, pos, state })
const piston = (pos = [0, 0, 0]) =>
  cell('sticky_piston', pos, { facing: 'east', extended: 'false' })
const switchAt = (pos) => cell('lever', pos, { face: 'floor', powered: 'false' })
const dust = (pos) =>
  cell('redstone_wire', pos, {
    power: '0',
    west: 'none',
    east: 'none',
    north: 'none',
    south: 'none',
  })

test('player interactions settle dust immediately and queue one cancellable block event', () => {
  const source = [piston(), dust([-1, 0, 0]), switchAt([-2, 0, 0]), cell('stone', [1, 0, 0])]
  const s = new Circuit(source)
  for (let n = 0; n < 2; n++) {
    s.input(2, 'toggle')
    assert.equal(s.tick, 0)
    assert.equal(s.power[1], n ? 0 : 15)
    assert.equal(s.power[0], 0)
    assert.equal(s.frame().pending, 1)
  }
  s.step()
  assert.equal(s.frame().pending, 0)
  assert.equal(s.power[0], 0)
  assert.deepEqual(s.cells[3].pos, [1, 0, 0])
  s.input(2, 'toggle')
  s.step()
  assert.equal(s.power[0], 15)
  s.step(2)
  s.input(2, 'toggle')
  s.input(2, 'toggle')
  s.step(3)
  assert.equal(s.power[0], 15)
  assert.deepEqual(s.cells[3].pos, [2, 0, 0])
  assert.equal(s.frame().pending, 0)
})

test('synthetic zero-tick pulse does not execute another pending player event', () => {
  const s = new Circuit([
    piston(),
    switchAt([-1, 0, 0]),
    piston([0, 0, 4]),
    switchAt([-1, 0, 4]),
    cell('stone', [1, 0, 4]),
  ])
  s.input(1, 'toggle')
  s.input(3, 'pulse', 0)
  assert.deepEqual(s.cells[4].pos, [2, 0, 4])
  assert.equal(s.power[0], 0)
  assert.equal(s.power[2], 0)
  s.step()
  assert.equal(s.power[0], 15)
})

test('a pending extension rechecks power after a scheduled tick switches off its source', () => {
  const s = new Circuit([piston(), switchAt([0, 2, 0]), cell('stone', [1, 0, 0])])
  s.input(1, 'pulse', 1)
  s.input(0, 'update')
  assert.equal(s.frame().pending, 2)
  s.step()
  assert.equal(s.power[0], 0)
  assert.deepEqual(s.cells[2].pos, [1, 0, 0])
  assert.equal(s.frame().pending, 0)
})

test('dust notifications cross empty and transparent positions while isolated dots stay dots', () => {
  for (const support of [[], [cell('sea_lantern', [0, 1, 0])]]) {
    const src = [piston(), dust([0, 2, 0]), switchAt([-1, 2, 0]), dust([8, 2, 0]), ...support]
    const s = new Circuit(src)
    assert.equal(s.cells[1].state.east, 'side')
    assert.equal(s.cells[3].state.east, 'none')
    assert.equal(src[1].state.east, 'none')
    s.input(2, 'toggle')
    assert.deepEqual(s.bud.get(0), { signal: 1, waiting: false })
    s.step(3)
    assert.equal(s.power[0], 15)
    s.input(2, 'toggle')
    s.step(3)
    assert.equal(s.power[0], 0)
  }
})

test('diode output around an empty position reaches a QC piston on both edges', () => {
  for (const d of [0, 1, 2, 3]) {
    const top = [0, 1, 0]
    const s = new Circuit([
      piston(),
      cell('repeater', shift(top, d), { facing: directions[d], powered: 'false', delay: '1' }),
      switchAt(shift(top, d, 2)),
    ])
    s.input(2, 'toggle')
    s.step()
    assert.equal(s.power[0], 0)
    s.step()
    assert.equal(s.power[0], 15)
    s.step(3)
    s.input(2, 'toggle')
    s.step(2)
    assert.equal(s.power[0], 0)
  }
})

test('comparator strength changes reach dust without pulsing an observer on the comparator', () => {
  for (const mode of ['compare', 'subtract']) {
    const s = new Circuit([
      cell('daylight_detector', [-1, 0, 0], { power: '0' }),
      cell('comparator', [0, 0, 0], { facing: 'west', mode, powered: 'false' }),
      dust([1, 0, 0]),
      cell('observer', [0, 0, 1], { facing: 'north', powered: 'false' }),
      cell('observer', [2, 0, 0], { facing: 'west', powered: 'false' }),
    ])
    // Java 1.21.4 and 26.4 only pulse the direct watcher when powered changes.
    for (const level of [13, 14, 13, 15, 14, 0]) {
      const poweredChanged = Boolean(s.power[1]) !== Boolean(level)
      s.input(0, 'level', level)
      s.step(2)
      assert.equal(s.power[1], level)
      assert.equal(s.power[2], level)
      s.step(2)
      assert.equal(s.power[3], poweredChanged ? 15 : 0)
      assert.equal(s.power[4], 15)
      s.step(2)
      assert.deepEqual([...s.power.slice(3, 5)], [0, 0])
    }
    s.input(1, 'cycle')
    s.step(2)
    assert.equal(s.power[3], 15)
    assert.equal(s.power[4], 0)
  }
})

test('a side observer state change alone does not wake a latched piston', () => {
  const s = new Circuit([
    piston(),
    cell('observer', [0, 0, 1], { facing: 'west' }),
    cell('redstone_block', [0, 2, 0]),
  ])
  s.input(1, 'toggle')
  s.step(5)
  assert.equal(s.power[0], 0)
  assert.deepEqual(s.bud.get(0), { signal: 1, waiting: true })
})

test('a redstone block landing diagonally above a piston gives QC power without waking it through a solid', () => {
  const s = new Circuit([
    cell('piston', [0, 0, 0], { facing: 'south', extended: 'false' }),
    cell('white_glazed_terracotta', [1, 0, 0]),
    cell('redstone_block', [2, 1, 0]),
    cell('piston', [3, 1, 0], { facing: 'west', extended: 'false' }),
    switchAt([4, 1, 0]),
  ])
  s.input(4, 'toggle')
  s.step(6)
  assert.deepEqual(s.cells[2].pos, [1, 1, 0])
  assert.deepEqual(s.bud.get(0), { signal: 1, waiting: true })
  assert.equal(s.power[0], 0)
  s.input(0, 'update')
  s.step()
  assert.equal(s.power[0], 15)
})

test('a piston pushing its own QC source away retracts after head completion, not on the same tick', () => {
  const s = new Circuit([
    cell('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
    cell('slime_block', [1, 0, 0]),
    cell('redstone_block', [1, 1, 0]),
  ])
  s.input(0, 'update')
  for (const level of [15, 15, 15, 0]) {
    s.step()
    assert.equal(s.power[0], level)
    assert.deepEqual(s.cells[2].pos, [2, 1, 0])
  }
})

test('a torch due during an observer handoff stays off for the full 4 gt receiver pulse', () => {
  // Pro receiver: stand in for two hopper pickups 2 gt apart. The repeaters
  // on the comparator outputs give those comparators priority over observers.
  const s = new Circuit([
    switchAt([7, 2, 5]),
    switchAt([8, 2, 4]),
    cell('redstone_wall_torch', [5, 2, 2], { facing: 'west', lit: 'true' }),
    cell('repeater', [4, 2, 2], { facing: 'east', delay: '2', powered: 'true' }),
    cell('comparator', [6, 2, 5], { facing: 'east', mode: 'compare', powered: 'false' }),
    cell('comparator', [9, 2, 4], { facing: 'west', mode: 'compare', powered: 'false' }),
    cell('observer', [6, 2, 4], { facing: 'south', powered: 'false' }),
    cell('observer', [9, 2, 3], { facing: 'south', powered: 'false' }),
    cell('repeater', [5, 2, 5], { facing: 'east', delay: '1', powered: 'false' }),
    cell('repeater', [10, 2, 4], { facing: 'west', delay: '1', powered: 'false' }),
    cell('stone', [6, 2, 2]),
    cell('stone', [6, 2, 3]),
    cell('glass', [7, 2, 2]),
    cell('glass', [8, 2, 2]),
    cell('stone', [9, 2, 2]),
    dust([6, 3, 3]),
    ...[6, 7, 8, 9].map((x) => dust([x, 3, 2])),
  ])
  const edges = []
  s.onWrite = (i, before, after) => {
    if ((i === 2 || i === 3) && before !== after) edges.push([s.tick, i, after])
  }
  s.input(0, 'toggle')
  s.step(2)
  s.input(1, 'toggle')
  s.step(12)
  assert.deepEqual(edges, [
    [6, 2, 0],
    [10, 3, 0],
    [10, 2, 15],
    [14, 3, 15],
  ])
})

test('torch notifications wake a diagonal QC piston on both edges', () => {
  const s = new Circuit([
    cell('piston', [0, 0, 0], { facing: 'south', extended: 'false' }),
    cell('stone', [2, 1, 0]),
    cell('redstone_wall_torch', [1, 1, 0], { facing: 'west', lit: 'false' }),
    cell('lever', [3, 1, 0], { face: 'wall', facing: 'east', powered: 'false' }),
  ])
  s.step(2)
  assert.equal(s.power[0], 15)
  s.step(2)
  s.input(3, 'toggle')
  s.step(2)
  assert.equal(s.power[0], 0)
})

test('an optional placement refresh wakes saved BUDs on load and reset only when requested', () => {
  const cells = [
    piston(),
    cell('redstone_block', [0, 2, 0]),
    cell('dropper', [4, 0, 0], { triggered: 'false' }),
    cell('redstone_block', [4, 2, 0]),
  ]
  for (const refreshOnLoad of [false, true]) {
    const core = new DebuggerCore()
    for (const req of [
      { type: 'load', cells, options: { refreshOnLoad }, probes: [] },
      { type: 'reset', origin: [64, 32, 0] },
    ]) {
      const initial = core.request(req)
      assert.equal(
        initial.changes.find((c) => c.index === 2).state.triggered,
        String(refreshOnLoad),
      )
      const result = core.request({ type: 'step', count: 1 })
      assert.equal(
        result.changes.some((c) => c.index === 0 && c.level === 15),
        refreshOnLoad,
      )
    }
  }
})
test('direct power preserves saved latches through load and reset until a real update', () => {
  const cells = [
    piston(),
    cell('redstone_block', [-1, 0, 0]),
    cell('dispenser', [5, 0, 0], { triggered: 'false', facing: 'west' }),
    cell('redstone_block', [6, 0, 0]),
    cell('dropper', [9, 0, 0], { triggered: 'true', facing: 'east' }),
    cell('powered_rail', [12, 0, 0], { shape: 'east_west', powered: 'true' }),
    cell('activator_rail', [15, 0, 0], { shape: 'east_west', powered: 'false' }),
    cell('redstone_block', [16, 0, 0]),
  ]
  for (const refreshOnLoad of [false, true]) {
    const core = new DebuggerCore()
    for (const req of [
      { type: 'load', cells, options: { refreshOnLoad }, probes: [] },
      { type: 'reset', origin: [16, 0, 0] },
    ]) {
      core.request(req)
      const sim = core.sim
      sim.step(6)
      const levels = () => [0, 2, 4, 5, 6].map((i) => sim.power[i])
      if (!refreshOnLoad) {
        assert.deepEqual(levels(), [0, 0, 15, 15, 0])
        sim.input(1, 'neighbors')
        for (const i of [2, 4, 5, 6]) sim.input(i, 'update')
        sim.step()
      }
      assert.deepEqual(levels(), [15, 15, 0, 0, 15])
    }
  }
})
test('a stationary piston head relays an update even when the dust is three steps from the base', () => {
  const s = new Circuit([
    cell('sticky_piston', [0, 0, 0], { facing: 'east', extended: 'true' }),
    cell('stone', [1, 1, 0]),
    dust([1, 2, 0]),
    switchAt([2, 2, 0]),
  ])
  s.input(3, 'toggle')
  s.step()
  assert.equal(s.power[0], 15)
  s.input(3, 'toggle')
  s.step()
  assert.equal(s.power[0], 0)
})
test('a top slab allows the signal to climb, without a reverse feed', () => {
  const s = new Circuit([
    switchAt([-1, 0, 0]),
    dust([0, 0, 0]),
    cell('stone_slab', [1, 0, 0], { type: 'top' }),
    dust([1, 1, 0]),
    switchAt([2, 1, 0]),
  ])
  s.input(0, 'toggle')
  assert.equal(s.power[3], 14)
  s.input(0, 'toggle')
  assert.equal(s.power[3], 0)
  s.input(4, 'toggle')
  assert.equal(s.power[1], 0)
})

test('an interrupted extension leaves the other moving blocks ticking independently', () => {
  const s = new Circuit([
    piston(),
    switchAt([-1, 0, 0]),
    cell('stone', [1, 0, 0]),
    cell('redstone_block', [2, 0, 0]),
    cell('redstone_lamp', [4, 0, 0], { lit: 'false' }),
  ])
  s.input(1, 'pulse', 0)
  assert.equal(s.power[4], 0)
  s.step()
  assert.equal(s.power[4], 0)
  s.step()
  assert.equal(s.power[4], 15)
  assert.equal(s.frame().pending, 0)
})

test('gate state can start an observer without emitting redstone power', () => {
  const s = new Circuit([
    cell('birch_fence_gate', [0, 0, 0], { open: 'false', powered: 'false' }),
    cell('observer', [1, 0, 0], { facing: 'west' }),
    piston([-1, 0, 0]),
  ])
  s.input(0, 'toggle')
  assert.equal(s.cells[0].state.open, 'true')
  s.step(2)
  assert.equal(s.power[1], 15)
  assert.equal(s.power[2], 0)
})

test('a real neighbor update primes TNT once, honors disabled physics and resets offline', () => {
  const cells = [cell('tnt', [0, 0, 0]), switchAt([1, 0, 0])]
  const core = new DebuggerCore()
  core.request({ type: 'load', cells, probes: [] })
  const frame = core.request({ type: 'input', index: 1, control: 'toggle', value: 0 })
  assert.equal(frame.entities[0].fuse, 80)
  assert(frame.changes.find((c) => c.index === 0).hidden)
  for (let i = 0; i < 3; i++) core.request({ type: 'step', count: 20 })
  assert.equal(core.request({ type: 'step', count: 19 }).entities[0].fuse, 1)
  const expiry = new DebuggerCore().request({
    type: 'load',
    cells,
    probes: [],
    replay: {
      tick: 79,
      actions: [{ type: 'input', index: 1, control: 'toggle', value: 0, tick: 0 }],
      nextEvent: true,
    },
  })
  assert.equal(expiry.tick, 80)
  assert.ok(expiry.entities[0].removed)
  assert(core.request({ type: 'step', count: 1 }).entities[0].removed)
  assert.deepEqual(core.request({ type: 'reset' }).entities, [])
  const disabled = new Circuit(cells, [], { physics: false })
  disabled.input(1, 'toggle')
  assert(!disabled.cells[0].hidden)
})
