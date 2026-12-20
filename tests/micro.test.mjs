import assert from 'node:assert/strict'
import test from 'node:test'
import { traceTick } from '../src/micro-replay.ts'
import { MicroLog, traceLimit, causeDepth, causeWindow } from '../src/micro.ts'
import { Circuit } from '../src/simulator.ts'
import { rules } from '../src/compatibility.ts'
import { bodySpecs } from '../src/motion.ts'
const block = (id, pos, state = {}) => ({ id, pos, state })
const lever = (pos) => block('lever', pos, { powered: 'false', face: 'floor', facing: 'east' })
const hopper = (pos, items = []) => ({
  ...block('hopper', pos, { enabled: 'true', facing: 'down' }),
  storage: true,
  stock: { size: 5, items, readyAt: 0 },
})
const item = (name, slot = 0) => ({
  id: 'minecraft:' + name,
  count: 1,
  slot,
  data: { id: 'minecraft:' + name, count: 1, Slot: slot },
})
const furnace = () => ({
  ...block('furnace', [0, 0, 0], { lit: 'false' }),
  storage: true,
  stock: {
    size: 3,
    items: [item('coal', 1)],
    readyAt: 0,
    furnace: { progress: 0, burn: 0, duration: 200 },
  },
})
const input = (index, tick = 0, control = 'toggle', value = 0) => ({
  type: 'input',
  index,
  tick,
  control,
  value,
})
const trace = (cells, tick, actions = [], rest = {}) =>
  traceTick({ type: 'micro', cells, actions, bodies: [], tick, options: {}, deep: true, ...rest })
    .events

test('same-gt handoff separates ordered notifications from overlapping power, even without writes', () => {
  const cells = [lever([0, 0, 0]), block('redstone_lamp', [1, 0, 0]), lever([2, 0, 0])]
  for (const [a, b] of [
    [0, 2],
    [2, 0],
  ]) {
    const q = {
      cells,
      actions: [a, b, a].map((i) => input(i, 1)),
      tick: 1,
      deep: true,
      options: {},
      bodies: [],
      probes: [1],
      phase: 'input',
    }
    const events = traceTick(q).events.filter((e) => e.index === 1)
    assert.deepEqual(
      events.map((e) => e.kind),
      ['nc', 'write', 'nc', 'nc'],
    )
    const paths = events
      .filter((e) => e.kind === 'nc')
      .map((e) => traceTick({ ...q, causeOrder: e.order }).path)
    assert.deepEqual(
      paths.map((p) => p.steps.at(-1).index),
      [a, b, a],
    )
    assert.deepEqual(
      paths.map((p) => p.steps[0].inputs.map((s) => [s.pos[0], s.level]).sort()),
      [
        [[a, 15]],
        [
          [0, 15],
          [2, 15],
        ],
        [[b, 15]],
      ],
    )
    assert.ok(paths.every((p) => p.stop === 'input' && p.feedback === undefined))
    assert.deepEqual(
      traceTick({ ...q, causeOrder: events[1].order }).path.steps[1].inputs,
      paths[0].steps[0].inputs,
    )
  }
})

test('a piston keeps QC after its direct input falls within the same tick', () => {
  const cells = [
    lever([0, 0, 0]),
    block('piston', [1, 0, 0], { facing: 'east', extended: 'false' }),
    block('redstone_block', [2, 1, 0]),
  ]
  const q = {
    cells,
    actions: [input(0, 1), input(0, 1)],
    tick: 1,
    deep: true,
    options: {},
    bodies: [],
  }
  const reads = traceTick(q)
    .events.filter((e) => e.index === 1 && e.kind === 'nc')
    .map((e) => traceTick({ ...q, causeOrder: e.order }).path.steps[0].inputs)
  const qc = { pos: [2, 1, 0], level: 15, qc: true }
  assert.deepEqual(reads, [[{ pos: [0, 0, 0], level: 15 }, qc], [qc]])
})

test('an observer clock folds across ticks but retains earlier cycles back to the recording window', () => {
  const cells = ['east', 'west'].map((facing, i) => block('observer', [i, 0, 0], { facing }))
  const q = {
    cells,
    actions: [input(0)],
    tick: 22,
    deep: true,
    options: {},
    bodies: [],
    probes: [0],
  }
  const event = traceTick(q).events.find((e) => e.kind === 'write' && e.index === 0)
  const { steps, feedback, stop } = traceTick({ ...q, causeOrder: event.order }).path
  assert.equal(stop, 'window')
  assert.equal(steps.at(-1).tick, q.tick - causeWindow)
  assert.ok(feedback > 0 && feedback < steps.length - 1)
  assert.ok(steps[feedback].tick < steps[0].tick)
  assert.ok(steps.some((e) => e.kind === 'pp' && e.index === 1))
  assert.ok(
    steps.every(
      (e, i) =>
        !i ||
        e.tick < steps[i - 1].tick ||
        (e.tick === steps[i - 1].tick && e.order < steps[i - 1].order),
    ),
  )
})

test('deep same-tick writes stop at the step limit and overwritten parents never alias newer events', () => {
  const log = new MicroLog({ tick: 1, deep: true, causeOrder: 80 })
  log.cells = [lever([0, 0, 0])]
  for (let i = 0; i < 80; i++) log.current = log.block(0, 'write', 'same')
  assert.equal(log.result.path.stop, 'depth')
  assert.equal(log.result.path.steps.length, causeDepth)
  assert.equal(log.result.path.feedback, undefined)
  const crowded = new MicroLog({ tick: 1, deep: true, causeOrder: 33000 })
  crowded.cells = log.cells
  crowded.current = crowded.block(0, 'input', 'old')
  for (let i = 1; i < 33000; i++) crowded.block(0, 'nc', 'sibling')
  assert.equal(crowded.result.path.stop, 'capacity')
  assert.equal(crowded.result.path.steps.length, 1)
})

test('registered TE order distinguishes early and late hopper feeds, even on the same tick', () => {
  for (const first of [true, false]) {
    const cells = [hopper([0, 1, 0], [item('sand')]), furnace()]
    if (!first) cells.reverse()
    const s = new Circuit(cells)
    s.step()
    assert.equal(s.cells[+first].state.lit, String(first))
    assert.deepEqual(
      trace(cells, 1)
        .filter((e) => e.kind === 'ticker')
        .map((e) => e.id),
      cells.map((c) => c.id),
    )
    assert.ok(
      trace(cells, first ? 1 : 2).some(
        (e) => e.phase === 'TE' && e.id === 'furnace' && e.detail.includes('熔炉点亮'),
      ),
    )
    assert.equal(cells[+first].state.lit, 'false')
  }
})
test('NC distinguishes the lever support from its side, and crosses air at observer output', () => {
  const cells = [
    lever([0, 0, 0]),
    block('stone', [0, -1, 0]),
    hopper([0, -2, 0]),
    block('stone', [1, 0, 0]),
    hopper([2, 0, 0]),
    block('redstone_block', [3, 0, 0]),
    block('observer', [0, 1, 0], { facing: 'down', powered: 'false' }),
    hopper([0, 3, 0]),
    block('redstone_block', [1, 3, 0]),
  ]
  const c = new Circuit(cells)
  c.input(0, 'toggle')
  assert.equal(c.cells[2].state.enabled, 'false')
  assert.equal(c.cells[4].state.enabled, 'true')
  c.step(2)
  assert.equal(c.cells[7].state.enabled, 'false')
  const events = trace(cells, 2, [input(0)])
  const nc = events.find((e) => e.kind === 'nc' && e.index === 7)
  assert.deepEqual(
    [nc.from, nc.via, nc.pos],
    [
      [0, 1, 0],
      [0, 2, 0],
      [0, 3, 0],
    ],
  )
  assert.ok(events.some((e) => e.phase === 'NTE' && e.index === 7 && e.kind === 'write'))
  assert.ok(!trace(cells, 2, [input(0)], { deep: false }).some((e) => e.kind === 'nc'))
})
test('container updates schedule the four comparator ticks north, east, south, west', () => {
  for (const distance of [1, 2]) {
    const cells = [
      hopper([0, 1, 0], [item('paper')]),
      {
        ...block('barrel', [0, 0, 0]),
        storage: true,
        analog: 0,
        stock: { items: [], readyAt: 0, size: 27 },
      },
    ]
    for (const [x, z, facing] of [
      [-1, 0, 'east'],
      [1, 0, 'west'],
      [0, -1, 'south'],
      [0, 1, 'north'],
    ]) {
      if (distance === 2) cells.push(block('stone', [x, 0, z]))
      cells.push(
        block('comparator', [x * distance, 0, z * distance], {
          facing,
          powered: 'false',
          mode: 'compare',
        }),
      )
    }
    assert.deepEqual(
      trace(cells, 1)
        .filter((e) => e.kind === 'queue')
        .map((e) => e.pos),
      [
        [0, 0, -distance],
        [distance, 0, 0],
        [0, 0, distance],
        [-distance, 0, 0],
      ],
    )
  }
})
test('same-tick observer schedules before its own fall, PP stays nested in NTE', () => {
  const cells = [
    block('observer', [0, 1, 0], { facing: 'east' }),
    block('observer', [1, 1, 0], { facing: 'west' }),
  ]
  const e = trace(cells, 2, [input(0)])
  assert.deepEqual(
    e.filter((r) => r.kind === 'queue').map((r) => [r.index, r.due, r.priority, r.sequence]),
    [
      [1, 4, 0, 1],
      [0, 4, 0, 2],
    ],
  )
  assert.equal(e.find((r) => r.kind === 'pp').phase, 'NTE')
  assert.deepEqual(
    trace(cells, 4, [input(0)])
      .filter((r) => r.kind === 'fire')
      .map((r) => r.index),
    [1, 0],
  )
})
test('micro replay exposes canceled BE, paired zero pulses and NTE replacement without changing the source', () => {
  const cells = [
    lever([0, 0, 0]),
    block('sticky_piston', [1, 0, 0], { facing: 'east', extended: 'false' }),
    block('rail', [2, 0, 0], { waterlogged: 'true' }),
  ]
  const saved = structuredClone(cells)
  assert.ok(
    trace(cells, 1, [input(0), input(0)]).some((e) => e.phase === 'BE' && e.kind === 'cancel'),
  )
  assert.equal(
    trace(cells, 0, [input(0, 0, 'pulse')]).filter((e) => e.kind === 'fire' && e.phase === 'BE')
      .length,
    2,
  )
  assert.ok(
    trace(cells, 0, [input(0, 0, 'pulse', 4), input(0)]).some(
      (e) => e.kind === 'cancel' && e.due === 4,
    ),
  )
  for (const width of [2, 3]) {
    const events = trace(cells, 3, [input(0), input(0, width)])
    assert.equal(
      events.find((e) => e.index === 2 && e.kind === 'move').phase,
      width === 2 ? 'BE' : 'TE',
    )
  }
  assert.deepEqual(cells, saved)
})
test('tracing filters before the limit and preserves original order and positions', () => {
  const log = new MicroLog({ tick: 1, focus: [1, 0, 0], deep: true })
  log.cells = [lever([0, 0, 0]), lever([1, 0, 0])]
  for (let i = 0; i < traceLimit + 1; i++) log.block(0, 'write', 'before')
  log.block(1, 'write', 'after')
  log.cells[1].pos[0] = 7
  assert.equal(log.result.events[0].order, traceLimit + 2)
  assert.deepEqual(log.result.events[0].pos, [1, 0, 0])
  for (let i = 0; i < traceLimit; i++) log.block(0, 'nc', 'next', [1, 0, 0])
  assert.equal(log.result.events.length, traceLimit)
  assert.equal(log.result.matched, traceLimit + 1)
})
const body = (id, pos, vx = 0) => ({ id, pos, small: false, velocity: [vx, 0, 0], gravity: true })
test('minecart suction occurs before a later item moves, then catches it on gt 2', () => {
  const blocks = [
    block('stone', [5, 5, 0]),
    block('stone', [6, 5, 0]),
    block('rail', [5, 6, 0], { shape: 'east_west' }),
  ]
  for (const first of [true, false]) {
    const bodies = [
      { ...body('hopper_minecart', [5.5, 6.0625, 0.5]), cargo: [] },
      { ...body('item', [6.54, 6.15, 0.5], -0.36), item: item('gold_ingot') },
    ]
    if (!first) bodies.reverse()
    bodies.forEach((b, i) => (b.index = i))
    const e = trace(blocks, first ? 2 : 1, [], { bodies })
    assert.ok(e.some((r) => r.phase === 'E' && r.detail.includes('吸入')))
    const c = new Circuit(blocks, bodies)
    c.step()
    assert.equal(c.world.bodies.get(+!first).cargo.length, first ? 0 : 1)
    c.step()
    assert.equal(c.world.bodies.get(+!first).cargo.length, 1)
  }
})
test('snowball hit margin against an armor stand depends on flight time and version', () => {
  for (const [version, choice, legacy] of [
    [4189, 'auto', true],
    [5136, 'auto', false],
    [5136, '1.21.4', true],
    [4189, 'modern', false],
  ]) {
    for (const offset of [0, 0.26, 0.54, 0.56]) {
      const c = new Circuit(
        [block('stone', [7, 5, 0])],
        [
          { ...body('armor_stand', [7.5, 6, 0.5]), index: 0 },
          { ...body('snowball', [5.5, 7, 0.5 + offset], 1.2), index: 1 },
        ],
        rules(version, choice),
      )
      c.step(2)
      assert.equal(c.world.bodies.get(1).state === 'hit', offset < (legacy ? 0.55 : 0.25))
    }
  }
})
test('projectiles take the first obstruction, including carts and deployed boats', () => {
  for (const target of ['minecart', 'oak_boat', 'bamboo_raft']) {
    for (const blocked of [false, true]) {
      const bodies = [{ ...body('egg', [0.5, 1.33, 0.5], 4), index: 0 }]
      if (target === 'minecart') bodies.push({ ...body(target, [3.5, 1, 0.5]), index: 1 })
      const c = new Circuit(blocked ? [block('stone', [2, 1, 0])] : [], bodies)
      if (target !== 'minecart')
        c.world.deploy(
          { id: target, pos: [3.5, 1, 0.5], boat: true, yaw: 0, size: 0 },
          [],
          item(target),
        )
      c.step()
      const egg = c.world.bodies.get(0)
      assert.equal(egg.state, 'hit')
      const radius = target === 'minecart' ? Math.fround(0.98) / 2 : 0.6875
      assert.ok(Math.abs(egg.pos[0] - (blocked ? 2 : 3.5 - radius)) < 1e-6)
    }
  }
})
test('the modern hit margin grows during flight and excludes marker stands', () => {
  for (const [z, marker, hit] of [
    [0.26, false, true],
    [0.56, false, false],
    [0, true, false],
  ]) {
    const bodies = bodySpecs([
      { kind: 'entity', id: 'minecraft:armor_stand', pos: [8.5, 1, 0.5], nbt: { Marker: +marker } },
      {
        kind: 'entity',
        id: 'minecraft:ender_pearl',
        pos: [0.5, 2.6, 0.5 + z],
        nbt: { Motion: [1, 0, 0] },
      },
    ])
    const c = new Circuit([block('stone', [8, 0, 0])], bodies)
    c.step(9)
    assert.equal(c.world.bodies.get(1).state === 'hit', hit)
  }
})
test('imported drops with distinct data or pickup restrictions keep their stacks', () => {
  for (const extra of [
    { Owner: [0, 1, 2, 3] },
    { PickupDelay: 32767 },
    { Age: -32768 },
    { Item: { ...item('gold_ingot').data, components: { 'minecraft:custom_name': 'example' } } },
  ]) {
    const bodies = bodySpecs(
      [0, 1].map((index) => ({
        kind: 'entity',
        id: 'minecraft:item',
        pos: [5.4 + index * 0.2, 6, 0.5],
        nbt: { Item: item('gold_ingot').data, ...(index ? extra : {}) },
      })),
    )
    const c = new Circuit([block('stone', [5, 5, 0])], bodies)
    c.step(40)
    assert.deepEqual(
      [...c.world.bodies.values()].map((b) => b.item.count),
      [1, 1],
    )
  }
})
test('like imported items merge at gt 40 without losing the surviving item identity', () => {
  const c = new Circuit(
    [block('stone', [5, 5, 0])],
    [0.4, 0.6].map((dx, index) => ({
      ...body('item', [5 + dx, 6, 0.5]),
      index,
      item: item('gold_ingot'),
    })),
  )
  c.step(39)
  assert.equal(c.world.bodies.size, 2)
  c.step()
  assert.equal(c.world.bodies.size, 1)
  assert.equal(c.world.bodies.get(1).item.count, 2)
})
