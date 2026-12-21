import assert from 'node:assert/strict'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { directions, shift, pistonLayout } from '../src/pistons.ts'
import { fixture, pullback } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { network } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'

test('imported pulse and pullback fixture distinguishes base and head lamps', () => {
  const f = fixture(pullback())
  const { parts } = decode(f.buffer, f.name)
  const { cells } = describeCircuit(parts, network(parts))
  const at = (x, z) => cells.findIndex((c) => c.pos.join() === [x, 1, z].join())
  for (const width of [1, 2, 3]) {
    const c = new Circuit(cells)
    c.input(at(0, 0), 'pulse', width)
    c.input(at(0, 4), 'toggle')
    c.input(at(0, 10), 'toggle')
    c.step(3)
    for (const z of [4, 10]) {
      assert.equal(c.power[at(1, z - 2)], 15)
      assert.equal(c.power[at(2, z + 2)], z === 4 ? 15 : 0)
      assert.equal(c.power[at(1, z)], 0)
      assert.equal(c.cells[at(2, z)].hidden, true)
    }
    c.step(3)
    assert.equal(c.cells[at(2, 0)].pos[0], width < 3 ? 3 : 2)
  }
})

const block = (id, x, y = 0, z = 0, state = {}) => ({ id, pos: [x, y, z], state })
const base = (sticky = true, facing = 'east', extended = false) =>
  block(sticky ? 'sticky_piston' : 'piston', 0, 0, 0, { facing, extended: String(extended) })
const lever = (x = -1, y = 0, z = 0) => block('lever', x, y, z, { face: 'floor', powered: 'false' })
const stone = (x) => block('stone', x)
const visible = (sim) => sim.cells.filter((c) => !c.hidden).map((c) => c.pos.join())
const states = (sim) => sim.cells.filter((c) => !c.hidden).map((c) => c.id + ' ' + c.pos.join())
const drive = (c, delay = 3) => {
  c.input(1, 'toggle')
  c.step(delay)
}
test('extension occupies one head slot, animates for two gt, and sticky retraction pulls one block on all axes', () => {
  for (const [dir, facing] of directions.entries()) {
    const origin = [0, 0, 0]
    const source = [
      base(true, facing),
      lever(...shift(origin, dir ^ 1)),
      { ...stone(0), pos: shift(origin, dir) },
    ]
    const backup = structuredClone(source)
    const c = new Circuit(source),
      head = c.cells[0].head
    assert.equal(c.cells.length, 4)
    assert.equal(c.cells[head].hidden, true)
    c.input(1, 'toggle')
    const pending = c.frame()
    assert.equal(pending.pending, 1)
    assert.equal(pending.changes.find((d) => d.index === 0).piston.action, 'queued')
    assert.equal(c.power[0], 0)
    assert.deepEqual(c.cells[2].pos, shift(origin, dir))
    c.step()
    const frame = c.frame()
    assert.equal(frame.pending, 1)
    assert.equal(frame.changes.find((d) => d.index === 0).piston.until, 3)
    assert.deepEqual(c.cells[2].pos, shift(origin, dir, 2))
    assert.deepEqual(c.cells[head].pos, shift(origin, dir))
    assert.deepEqual(frame.changes.find((d) => d.index === 2).offset, shift(origin, dir, -0.5))
    assert.equal(c.power[0], 15)
    c.step()
    assert.equal(c.frame().pending, 1)
    c.step()
    assert.equal(c.frame().pending, 0)
    c.step()
    drive(c)
    assert.equal(c.cells[head].hidden, true)
    assert.deepEqual(c.cells[2].pos, shift(origin, dir))
    assert.equal(c.power[0], 0)
    assert.deepEqual(source, backup)
    assert.deepEqual(c.cells[0].state, backup[0].state)
  }
})

test('regular piston leaves a pushed row in place; sticky piston only pulls the closest ordinary block', () => {
  for (const sticky of [false, true]) {
    const c = new Circuit([base(sticky), lever(), stone(1), stone(2)])
    drive(c)
    assert.deepEqual(visible(c), ['0,0,0', '-1,0,0', '2,0,0', '3,0,0', '1,0,0'])
    drive(c)
    assert.deepEqual(visible(c), ['0,0,0', '-1,0,0', sticky ? '1,0,0' : '2,0,0', '3,0,0'])
  }
})

test('a pushed composter preserves its level and comparators resample two gt after each change', () => {
  const reader = (x) =>
    block('comparator', x, 0, 1, { facing: 'north', powered: 'false', mode: 'compare' })
  const c = new Circuit([
    base(),
    lever(),
    { ...block('composter', 1, 0, 0, { level: '5' }), analog: 5 },
    reader(1),
    reader(2),
  ])
  c.step(2)
  assert.deepEqual([...c.power.slice(3, 5)], [5, 0])
  drive(c, 2)
  assert.equal(c.power[3], 5)
  c.step()
  assert.deepEqual([...c.power.slice(3, 5)], [0, 0])
  c.step(2)
  assert.deepEqual([...c.power.slice(3, 5)], [0, 5])
  assert.equal(c.cells[2].state.level, '5')
  drive(c, 5)
  assert.deepEqual([...c.power.slice(3, 5)], [5, 0])
})
test('trapdoors shed water on movement and only the open full face connects a pane', () => {
  for (const waterlogged of ['true', 'false']) {
    const c = new Circuit([
      base(),
      lever(),
      block('iron_trapdoor', 1, 0, 0, {
        facing: 'south',
        half: 'bottom',
        powered: 'false',
        open: 'false',
        waterlogged,
      }),
      block('white_stained_glass_pane', 2, 0, -1, { south: 'false' }),
      block('iron_bars', 2, 0, 1, { north: 'false' }),
      block('observer', 2, 1, -1, { facing: 'down', powered: 'false' }),
      block('redstone_block', 2, -1, 0),
    ])
    drive(c, 2)
    assert.equal(c.cells[3].state.south, 'false')
    c.step()
    assert.deepEqual(c.cells[2].pos, [2, 0, 0])
    assert.equal(c.cells[2].state.waterlogged, 'false')
    assert.equal(c.cells[3].state.south, 'true')
    assert.equal(c.cells[4].state.north, 'false')
    assert.equal(c.power[5], 0)
    c.step(2)
    assert.equal(c.power[5], 15)
    c.step(2)
    drive(c, 1)
    assert.equal(c.cells[3].state.south, 'false')
    c.step(2)
    assert.equal(c.power[5], 15)
    assert.equal(c.cells[2].state.open, 'false')
  }
})
test('an unnotified open trapdoor stays connected until its saved power is checked', () => {
  const source = [
    block('iron_trapdoor', 0, 0, 0, { facing: 'east', powered: 'true', open: 'true' }),
    block('iron_bars', -1, 0, 0, { east: 'true' }),
  ]
  const sim = new Circuit(source)
  sim.step(5)
  assert.equal(sim.cells[1].state.east, 'true')
  sim.input(0, 'update')
  assert.equal(sim.cells[0].state.open, 'false')
  assert.equal(sim.cells[1].state.east, 'false')
  assert.equal(new Circuit(source, [], { refreshOnLoad: true }).cells[1].state.east, 'false')
})
const wetBlock = (id, x = 1, extra = {}) =>
  block(id, x, 0, 0, {
    ...(id.endsWith('rail') ? { shape: 'east_west', powered: 'false' } : {}),
    ...(id.endsWith('_trapdoor')
      ? { facing: 'east', open: 'false', half: 'bottom', powered: 'false' }
      : {}),
    waterlogged: 'true',
    ...extra,
  })
test('sticky short pulses preserve the water of the forced first block only', () => {
  for (const id of [
    'rail',
    'powered_rail',
    'activator_rail',
    'detector_rail',
    'iron_trapdoor',
    'oak_trapdoor',
    'oak_slab',
    'stone_stairs',
    'oak_fence',
    'cobblestone_wall',
    'glass_pane',
    'iron_bars',
  ]) {
    for (const width of [0, 1, 2, 3, 4, 8]) {
      for (const sticky of [true, false]) {
        const source = [base(sticky), lever(), wetBlock(id), wetBlock('oak_slab', 2)]
        const c = new Circuit(source)
        c.input(1, 'pulse', width)
        c.step(width + 4)
        assert.equal(c.cells[2].pos[0], sticky && width >= 3 ? 1 : 2)
        assert.equal(c.cells[2].state.waterlogged, String(sticky && width <= 2), id + ' ' + width)
        assert.equal(c.cells[3].pos[0], 3)
        assert.equal(c.cells[3].state.waterlogged, 'false')
        assert.equal(source[2].state.waterlogged, 'true')
      }
    }
  }
  const fixed = new Circuit([base(), lever(), wetBlock('chest')])
  drive(fixed)
  assert.equal(fixed.power[0], 0)
  assert.equal(fixed.cells[2].state.waterlogged, 'true')
})
test('event steps stop at piston BE, TE arrival and the shared fluid deadline', () => {
  const core = new DebuggerCore()
  const cells = [
    base(),
    lever(),
    wetBlock('oak_trapdoor'),
    block('stone', 2, -1),
    ...[1, -1].map((z) => block('water', 2, 0, z, { level: '0' })),
  ]
  core.request({ type: 'load', cells, probes: [] })
  core.request({ type: 'input', index: 1, control: 'toggle', value: 0 })
  const next = () => core.request({ type: 'next', actions: [] })
  for (const [tick, previous, phase] of [
    [1, 0, 'BE'],
    [3, 1, 'TE'],
    [6, 3, 'fluid'],
  ]) {
    const frame = next()
    assert.equal(frame.tick, tick)
    assert.equal(frame.samples.at(-1).previousEvent, previous)
    assert.ok(frame.samples.at(-1).updates.some((u) => u.phase === phase))
  }
  assert.equal(next().eventSearch, 'idle')
})
test('a normal pull drains the payload, and two exposed sources can refill it after placement', () => {
  const source = (x, z) => block('water', x, 0, z, { level: '0' })
  for (const [width, due] of [
    [3, 11],
    [4, 12],
    [8, 14],
  ]) {
    const sim = new Circuit([
      base(),
      lever(),
      wetBlock('iron_trapdoor'),
      block('stone', 1, -1),
      source(1, 1),
      source(1, -1),
    ])
    sim.input(1, 'toggle')
    sim.step(width)
    assert.equal(sim.cells[2].state.waterlogged, 'false')
    sim.input(1, 'toggle')
    sim.step(due - width - 1)
    assert.equal(sim.cells[2].pos[0], 1)
    assert.equal(sim.cells[2].state.waterlogged, 'false')
    sim.step()
    assert.equal(sim.cells[2].state.waterlogged, 'true')
  }
  for (const [state, n, wet] of [
    [{}, 1, false],
    [{}, 2, true],
    [{ open: 'true', facing: 'south' }, 2, false],
  ]) {
    const sim = new Circuit([
      base(),
      lever(),
      wetBlock('oak_trapdoor', 1, state),
      block('stone', 2, -1),
      ...[1, -1].slice(0, n).map((z) => source(2, z)),
    ])
    drive(sim, 5)
    assert.equal(sim.cells[2].state.waterlogged, 'false')
    sim.step()
    assert.equal(sim.cells[2].state.waterlogged, String(wet))
  }
})
test('1 and 2 gt pulses drop the payload; 3 gt pulses pull it back', () => {
  for (const width of [1, 2, 3]) {
    const c = new Circuit([base(), lever(), stone(1)])
    c.input(1, 'pulse', width)
    c.step(width)
    assert.equal(
      c.frame().changes.find((d) => d.index === 0).piston.action,
      width <= 2 ? 'drop' : 'retract',
    )
    c.step(2)
    assert.equal(c.cells[2].pos[0], width <= 2 ? 2 : 1)
    assert.equal(c.frame().pending, 0)
    assert.equal(c.power[0], 0)
  }
})
test('12-block limit is atomic, including slime branches and the row in front of them', () => {
  for (const n of [12, 13]) {
    const c = new Circuit([base(), lever(), ...Array.from({ length: n }, (_, i) => stone(i + 1))])
    drive(c)
    assert.equal(c.power[0], n === 12 ? 15 : 0)
    for (let i = 0; i < n; i++) assert.equal(c.cells[i + 2].pos[0], i + (n === 12 ? 2 : 1))
    if (n === 13)
      assert.equal(c.frame().changes.find((d) => d.index === 0).piston.action, 'blocked')
  }
  const c = new Circuit([
    base(),
    lever(),
    block('slime_block', 1),
    ...Array.from({ length: 12 }, (_, i) => block('stone', i + 1, 1)),
  ])
  const prior = states(c)
  drive(c)
  assert.deepEqual(states(c), prior)
})
test('honey and slime adhere to ordinary blocks but separate from one another and glazed terracotta', () => {
  for (const [sticky, other] of [
    ['slime_block', 'honey_block'],
    ['honey_block', 'slime_block'],
  ]) {
    const c = new Circuit([
      base(),
      lever(),
      block(sticky, 1),
      block(other, 1, 1),
      block('blue_glazed_terracotta', 1, -1),
      block('stone', 1, 0, 1),
    ])
    const start = states(c)
    drive(c)
    assert.deepEqual(
      c.cells.slice(2, 6).map((p) => p.pos[0]),
      [2, 1, 1, 2],
    )
    drive(c)
    assert.deepEqual(states(c), start)
  }
})
test('obstacles stop the whole group; a failed pull still retracts the head', () => {
  for (const obstruction of [
    block('bedrock', 2),
    block('obsidian', 2),
    block('chest', 2),
    { ...stone(2), fixed: true },
    block('unknown_block', 2),
  ]) {
    const c = new Circuit([base(), lever(), stone(1), obstruction])
    const before = states(c)
    drive(c)
    assert.equal(c.power[0], 0)
    assert.deepEqual(states(c), before)
    drive(c)
    assert.equal(c.frame().changes.find((d) => d.index === 0).piston, undefined)
  }
  const c = new Circuit([
    base(true, 'east', true),
    block('piston_head', 1, 0, 0, { facing: 'east', type: 'sticky' }),
    block('obsidian', 2),
  ])
  assert.equal(c.cells.length, 3)
  assert(c.bud.get(0).waiting)
  c.input(0, 'update')
  c.step(4)
  assert.deepEqual(visible(c), ['0,0,0', '2,0,0'])
  assert.equal(c.power[0], 0)
})
test('failed structure resolution silently clears the head, unlike a non-pullable first block', () => {
  for (const target of ['air', 'obsidian', 'blue_glazed_terracotta', 'stone', 'slime_block']) {
    const c = new Circuit([
      base(true, 'east', true),
      block('piston_head', 1, 0, 0, { facing: 'east', type: 'sticky' }),
      block('observer', 0, 0, 1, { facing: 'north', powered: 'false' }),
      block('observer', 1, 0, 1, { facing: 'north', powered: 'false' }),
      ...(target === 'air' ? [] : [block(target, 2)]),
      ...(target === 'slime_block'
        ? Array.from({ length: 12 }, (_, j) => block('slime_block', j + 3))
        : []),
    ])
    c.input(0, 'update')
    c.step(3)
    assert.equal(c.power[0], 0)
    assert(c.cells[1].hidden)
    assert.equal(c.power[2], 15, target + ' base')
    assert.equal(c.power[3], target === 'slime_block' ? 0 : 15, target + ' head')
    if (target !== 'air') assert.equal(c.cells[4].pos[0], target === 'stone' ? 1 : 2)
  }
})
test('the front is excluded, quasi-connectivity requires a piston update, and moved sources rewire locally', () => {
  const front = new Circuit([base(), block('redstone_block', 1)])
  front.step(5)
  assert.equal(front.power[0], 0)
  const qc = new Circuit([base(), lever(0, 2), block('note_block', -1)])
  qc.input(1, 'toggle')
  qc.step(3)
  assert.equal(qc.power[0], 0)
  qc.input(2, 'toggle')
  qc.step()
  assert.equal(qc.power[0], 15)
  const c = new Circuit([
    base(),
    lever(),
    block('redstone_block', 1),
    block('redstone_lamp', 3, 0, 0, { lit: 'false' }),
  ])
  c.input(1, 'toggle')
  c.step(2)
  assert.equal(c.power[3], 0)
  c.step()
  assert.equal(c.power[3], 15)
  c.step()
  drive(c, 5)
  assert.equal(c.power[3], 0)
  assert.equal(c.cells[2].pos[0], 1)
})
test('a saved head is reused, a moved retracted piston retains its own head, and reset restores positions', () => {
  const cells = [
    base(),
    lever(),
    block('sticky_piston', 1, 0, 0, { extended: 'false', facing: 'up' }),
    lever(2, 0, -1),
  ]
  const layout = pistonLayout(cells)
  assert.equal(pistonLayout(layout), layout)
  const c = new Circuit(layout)
  drive(c)
  assert.equal(c.cells[2].pos[0], 2)
  c.input(3, 'toggle')
  c.step(3)
  assert.deepEqual(c.cells[c.cells[2].head].pos, [2, 1, 0])
  assert.equal(c.power[2], 15)
  const core = new DebuggerCore()
  const probes = [{ index: 0, slot: 0, trigger: 'rise', target: 15 }]
  core.request({ type: 'load', cells: layout, probes })
  const queued = core.request({ type: 'input', index: 1, control: 'toggle', value: 0 })
  assert.equal(queued.hit, undefined)
  const frame = core.request({ type: 'step', count: 20 })
  assert.equal(frame.hit.tick, 1)
  assert.match(frame.hit.detail, /伸出/)
  assert.equal(frame.samples[0].values[0], 15)
  assert.equal(frame.changes.find((d) => d.index === 2).pos[0], 2)
  const reset = core.request({ type: 'reset' })
  assert.equal(reset.pending, 0)
  assert.equal(reset.samples[0].values[0], 0)
  assert.deepEqual(layout[2].pos, [1, 0, 0])
  assert.equal(layout[layout[0].head].hidden, true)
})
test('a delayed repeater starts the piston during the same gt and the breakpoint stops a batch before completion', () => {
  const core = new DebuggerCore(),
    cells = [
      base(),
      block('repeater', -1, 0, 0, {
        facing: 'west',
        delay: '3',
        powered: 'false',
        locked: 'false',
      }),
      lever(-2),
      stone(1),
    ]
  core.request({
    type: 'load',
    cells,
    probes: [{ index: 0, slot: 0, trigger: 'change', target: 0 }],
  })
  core.request({ type: 'input', index: 2, control: 'toggle', value: 0 })
  const start = core.request({ type: 'step', count: 20 })
  assert.equal(start.hit.tick, 6)
  assert.equal(start.tick, 6)
  assert.equal(start.pending, 1)
  const end = core.request({ type: 'step', count: 2 })
  assert.equal(end.tick, 8)
  assert.equal(end.pending, 0)
  assert.match(end.samples[1].updates.find((e) => e.index === 0).detail, /到位/)
})
test('tuning a note is a state change and horizontal powered rails pass power for eight additional segments', () => {
  const c = new Circuit([
    block('note_block', 0, 0, 0, { note: '24', powered: 'false' }),
    block('observer', 1, 0, 0, { facing: 'west', powered: 'false' }),
    ...Array.from({ length: 10 }, (_, i) =>
      block('powered_rail', i + 2, 0, 0, { shape: 'east_west', powered: 'false' }),
    ),
  ])
  c.input(0, 'toggle')
  assert.equal(c.cells[0].state.note, '0')
  c.step(2)
  assert.deepEqual([...c.power.slice(2)], [15, 15, 15, 15, 15, 15, 15, 15, 15, 0])
  c.step(2)
  assert(!c.power.some(Boolean))
})
