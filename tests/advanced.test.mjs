import test from 'node:test'
import assert from 'node:assert/strict'
import { decode } from '../src/litematic.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { bodySpecs, entityLimit } from '../src/motion.ts'
import { fixture, mechanics } from './fixtures.mjs'

function bench() {
  const { buffer, name } = fixture(mechanics())
  const s = decode(buffer, name)
  const { cells } = describeCircuit(s.parts, network(s.parts))
  const bodies = bodySpecs(s.parts.filter((p) => p.kind === 'entity'))
  const id = (...pos) => cells.findIndex((c) => c.pos.join() === pos.join())
  return { cells, bodies, id }
}
const cell = (id, x, y = 0, z = 0, state = {}) => ({ id, pos: [x, y, z], state })
const piston = () => cell('sticky_piston', 0, 0, 0, { facing: 'east', extended: 'false' })
const lever = (x = -1, y = 0, z = 0) => cell('lever', x, y, z, { face: 'floor', powered: 'false' })
const body = (id, pos, velocity = [0, 0, 0], index = 0) => ({
  index,
  id,
  pos,
  velocity,
  gravity: true,
  small: false,
})
const probe = (index, slot, trigger = 'off') => ({ index, trigger, slot, target: 15 })
const initial = { type: 'step', count: 1 }

test('0 gt reaches the wire and piston, hits the falling edge, spits and leaves physics paused', () => {
  const cells = [lever(-2), cell('redstone_wire', -1), piston(), cell('stone', 1)]
  const core = new DebuggerCore()
  core.request({
    type: 'load',
    cells,
    bodies: [body('item', [4, 4, 0])],
    probes: [probe(0, 0), probe(1, 1), probe(2, 2, 'fall')],
  })
  const frame = core.request({ type: 'input', index: 0, control: 'pulse', value: 0 })
  assert.equal(frame.tick, 0)
  assert.equal(frame.hit.tick, 0)
  assert.match(frame.hit.detail, /零刻吐块 · 1 块/)
  const s = frame.samples[0]
  assert.deepEqual(s.values, { 0: 0, 1: 0, 2: 0 })
  assert.deepEqual(s.transitions, { 0: 2, 1: 2, 2: 2 })
  assert.deepEqual(
    s.updates.filter((u) => u.before !== u.after).map((u) => [u.index, u.after]),
    [
      [0, 15],
      [1, 15],
      [2, 15],
      [0, 0],
      [1, 0],
      [2, 0],
    ],
  )
  assert.deepEqual(frame.changes.find((d) => d.index === 3).pos, [2, 0, 0])
  assert.deepEqual(frame.entities, [])
  assert.equal(core.request({ type: 'step', count: 2 }).pending, 0)
})
test('an actual power-source move in the same event queue can also create a zero-tick drop', () => {
  const c = new Circuit([
    piston(),
    cell('stone', 1),
    cell('redstone_block', 0, 0, 1),
    cell('piston', -1, 0, 1, { facing: 'east', extended: 'false' }),
    lever(-2, 0, 1),
  ])
  // The saved, directly powered piston waits until its first notification.
  c.input(0, 'update')
  c.input(4, 'toggle')
  assert.equal(c.tick, 0)
  c.step()
  assert.equal(c.frame().changes.find((d) => d.index === 0).piston.action, 'drop')
  c.step(3)
  assert.deepEqual(c.cells[1].pos, [2, 0, 0])
  assert.deepEqual(c.cells[2].pos, [1, 0, 1])
  assert.equal(c.power[0], 0)
})
test('negative zero pulse restores an analog value, keeps an existing release and respects repeater delay', () => {
  const c = new Circuit([
    lever(),
    cell('repeater', 0, 0, 0, { delay: '1', facing: 'west', powered: 'false' }),
    cell('target', 5, 0, 0, { power: '7' }),
  ])
  const edges = []
  c.onWrite = (i, b, a) => edges.push([i, b, a])
  c.input(2, 'pulse', 0)
  assert.deepEqual(edges, [
    [2, 7, 0],
    [2, 0, 7],
  ])
  c.input(0, 'pulse', 0)
  assert.equal(c.power[1], 0)
  c.step(2)
  assert.equal(c.power[1], 15)
  c.step(2)
  assert.equal(c.power[1], 0)
  c.input(0, 'pulse', 3)
  c.step()
  c.input(0, 'pulse', 0)
  assert.equal(c.power[0], 15)
  c.step(2)
  assert.equal(c.power[0], 0)
})
test('QC above and diagonal latches on both edges until a real neighbor update, including through conductors', () => {
  for (const source of [lever(0, 2), lever(0, 1, -1)]) {
    const c = new Circuit([
      piston(),
      source,
      cell('stone', -1),
      cell('observer', -2, 0, 0, { facing: 'east', powered: 'false' }),
    ])
    c.input(1, 'toggle')
    c.step(10)
    assert.deepEqual(c.bud.get(0), { signal: 1, waiting: true })
    assert.equal(c.power[0], 0)
    c.input(2, 'neighbors')
    c.step()
    assert.equal(c.power[0], 15)
    c.step(3)
    assert.equal(c.power[3], 0, 'a neighbor notification is not an observer state change')
    c.input(1, 'toggle')
    c.step(10)
    assert.deepEqual(c.bud.get(0), { signal: 0, waiting: true })
    assert.equal(c.power[0], 15)
    c.input(0, 'update')
    c.step()
    assert.equal(c.power[0], 0)
    assert.equal(c.bud.get(0).waiting, false)
  }
  const c = new Circuit([piston(), cell('stone', 0, 2), lever(0, 3)])
  c.input(2, 'toggle')
  assert.deepEqual(c.bud.get(0), { signal: 1, waiting: true })
  c.input(0, 'update')
  c.step()
  assert.equal(c.power[0], 15)
})
test('a lever sends updates around its support, including non-conducting glass', () => {
  const c = new Circuit([piston(), cell('glass', 0, 1), lever(0, 2)])
  c.input(2, 'toggle')
  assert.equal(c.power[0], 0)
  c.step()
  assert.equal(c.power[0], 15)
  assert.deepEqual(c.bud.get(0), { signal: 1, waiting: false })
  c.step(3)
  c.input(2, 'toggle')
  c.step()
  assert.equal(c.power[0], 0)
})
test('one note update cascades through two latched pistons into a QC dropper with a 4 gt event', () => {
  const { cells, id } = bench()
  const a = id(1, 1, 3),
    b = id(2, 1, 4),
    d = id(3, 1, 5)
  const c = new Circuit(cells)
  const events = []
  c.onWrite = (i, before, after, p, detail) => events.push({ i, before, after, detail, t: c.tick })
  c.input(id(1, 3, 3), 'toggle')
  c.step(12)
  for (const i of [a, b, d]) assert.deepEqual(c.bud.get(i), { signal: 1, waiting: true })
  events.length = 0
  c.input(id(0, 1, 3), 'toggle')
  c.step()
  // The second head triggers the dropper before the second base becomes
  // extended. Java 26.4's neighbor debug listener reports A, D, B.
  assert.deepEqual(
    events.filter((e) => e.after === 15 && e.before === 0).map((e) => e.i),
    [a, d, b],
  )
  for (const i of [a, b, d]) assert.equal(c.bud.get(i).waiting, false)
  assert.equal(c.cells[d].state.triggered, 'true')
  c.step(4)
  assert.deepEqual(
    events.filter((e) => e.detail?.includes('计划刻到达')).map((e) => e.t),
    [17],
  )
})
test('a dispenser relatches without scheduling duplicate actions or changing the saved inventory', () => {
  const c = new Circuit([cell('dispenser', 0, 0, 0, { triggered: 'false' }), lever(0, 2)])
  const fired = []
  c.onWrite = (i, b, a, p, detail) => {
    if (detail?.includes('计划刻到达')) fired.push(c.tick)
  }
  for (let i = 0; i < 3; i++) {
    c.input(1, 'toggle')
    c.input(0, 'update')
    c.step()
  }
  assert.equal(c.frame().pending, 1)
  c.step(4)
  assert.deepEqual(fired, [4])
})
test('moving bodies use finite bounded NBT velocities, exclude markers, and cap the worker load', () => {
  const p = {
    kind: 'entity',
    pos: [0, 2, 0],
    id: 'minecraft:armor_stand',
    nbt: { Small: 1, NoGravity: 1, Motion: [Infinity, -5, 99] },
  }
  const specs = bodySpecs([
    { ...p, nbt: { Marker: 1 } },
    { ...p, id: 'minecraft:item_frame' },
    { ...p, pos: [0, Infinity, 0] },
    ...Array(entityLimit + 1).fill(p),
  ])
  assert.equal(specs.length, entityLimit)
  assert.deepEqual(specs[0], {
    index: 3,
    id: 'armor_stand',
    gravity: false,
    small: true,
    pos: p.pos,
    velocity: [0, -4, 4],
  })
  assert.equal(new Circuit([]).frame().entities, undefined)
})
test('the imported bench stops at detector and plate breakpoints, collides with glass, releases and resets', () => {
  const { cells, bodies, id } = bench()
  const original = structuredClone(bodies)
  const rail = id(4, 1, 9),
    plate = id(2, 1, 7)
  const core = new DebuggerCore()
  const loaded = core.request({
    type: 'load',
    cells,
    bodies,
    probes: [probe(rail, 0, 'rise'), probe(plate, 1, 'rise')],
  })
  const tick = (count) => core.request({ type: 'step', count })
  const tr = tick(20)
  assert.equal(tr.hit.tick, 9)
  assert.equal(tr.hit.index, rail)
  assert.equal(tr.entities.find((b) => b.index === 1).state, 'rail')
  const snowball = tr.entities.find((b) => b.index === 2)
  assert.equal(snowball.state, 'hit')
  assert.equal(snowball.pos[0], 6)
  const tp = tick(20)
  assert.equal(tp.hit.tick, 10)
  assert.equal(tp.hit.index, plate)
  assert(tp.changes.some((c) => c.index === id(3, 1, 7) && c.level === 15))
  assert.equal(core.request(initial).entities.find((b) => b.index === 0).state, 'ground')
  // Launch away from the lamp on the positive X side.
  const pushed = core.request({ type: 'launch', index: 0, velocity: [-0.6, 0.4, 0] })
  assert.equal(pushed.tick, 11)
  assert.deepEqual(pushed.entities[0].velocity, [-0.6, 0.4, 0])
  const check = tick(19)
  assert.equal(check.samples.at(-3).values[rail], 15)
  assert.equal(check.samples.at(-2).values[rail], 0)
  assert.equal(check.samples.at(-2).values[plate], 15)
  assert.equal(check.samples.at(-1).values[plate], 0)
  assert.deepEqual(core.request({ type: 'reset' }), loaded)
  assert.deepEqual(bodies, original)
})
test('slabs, projectile sweep, bubbles, water, NoGravity and out-of-bounds stop', () => {
  const c = new Circuit(
    [cell('stone_slab', 0), cell('glass', 3, 1), cell('bubble_column', 4, 1), cell('water', 5, 1)],
    [
      body('item', [0.5, 2, 0.5], [0, -4, 0]),
      body('ender_pearl', [0.5, 1.5, 0.5], [4, 0, 0], 1),
      body('ender_pearl', [4.5, 1.3, 0.5], [0, 0, 0], 2),
      body('item', [5.5, 1.2, 0.5], [0, 0, 0], 3),
      { ...body('armor_stand', [7, 5, 0], [0, 0, 0], 4), gravity: false },
      body('item', [8, 1, 0], [0, -4, 0], 5),
    ],
  )
  c.step()
  const updates = c.frame().entities
  assert.equal(updates[0].pos[1], 0.5)
  assert.equal(updates[0].state, 'ground')
  assert.equal(updates[1].state, 'hit')
  assert.equal(updates[1].pos[0], 3)
  assert.equal(updates[2].state, 'bubble')
  assert(updates[2].pos[1] > 1.3)
  assert(updates[3].pos[1] > 1.2)
  assert.equal(updates[4].pos[1], 5)
  c.step(2)
  assert.equal(c.frame().entities.find((b) => b.index === 5).state, 'outside')
})
test('thrown items accelerate before movement, arrows after, and a stopped cart starts against a solid block', () => {
  const c = new Circuit(
    [
      cell('stone', -1),
      cell('powered_rail', 0, 0, 0, { shape: 'east_west', powered: 'true' }),
      cell('redstone_block', 0, -1),
    ],
    [
      body('snowball', [0, 3, 3], [1, 0, 0]),
      body('arrow', [0, 3, 5], [1, 0, 0], 1),
      body('minecart', [0.5, 0.0625, 0.5], [0, 0, 0], 2),
    ],
  )
  c.step()
  const [snow, arrow, cart] = c.frame().entities
  assert(Math.abs(snow.pos[0] - Math.fround(0.99)) < 1e-9)
  assert(Math.abs(snow.pos[1] - (3 - 0.03 * Math.fround(0.99))) < 1e-9)
  assert.equal(arrow.pos[0], 1)
  assert.equal(arrow.pos[1], 3)
  assert.equal(arrow.velocity[1], -0.05)
  assert.equal(cart.pos[0], 0.5)
  assert.equal(cart.velocity[0], 0.02)
  c.step()
  assert.equal(c.frame().entities.find((b) => b.index === 2).pos[0], 0.52)
})
test('stone plates filter items, weighted plates count entities rather than stack size', () => {
  for (const [id, value] of [
    ['stone_pressure_plate', 0],
    ['oak_pressure_plate', 15],
    ['light_weighted_pressure_plate', 11],
    ['heavy_weighted_pressure_plate', 2],
  ]) {
    const bodies = Array.from({ length: 11 }, (_, i) => body('item', [0.5, 1, 0.5], [0, 0, 0], i))
    const c = new Circuit([cell('stone', 0), cell(id, 0, 1)], bodies)
    c.step()
    assert.equal(c.power[1], value)
    for (let i = 0; i < 11; i++) c.launch(i, [1, 0.1, 0])
    c.step(9)
    assert.equal(c.power[1], value)
    c.step()
    assert.equal(c.power[1], id === 'oak_pressure_plate' ? 15 : 0)
  }
  const c = new Circuit(
    [
      cell('stone', 0),
      cell('stone_pressure_plate', 0, 1),
      cell('piston', 1, 1, 0, { facing: 'east', extended: 'false' }),
    ],
    [body('armor_stand', [0.5, 1, 0.5])],
  )
  c.step()
  assert.equal(c.power[1], 15)
  c.step()
  assert.equal(c.power[2], 15)
})
test('the two piston phases push a body once, slime launches it and honey carries a rider', () => {
  for (const material of ['stone', 'slime_block', 'honey_block']) {
    const pos = material === 'honey_block' ? [1.5, 15 / 16, 0.5] : [2.25, 0.1, 0.5]
    const c = new Circuit(
      [piston(), lever(), cell(material, 1)],
      [{ ...body('item', pos), gravity: material === 'honey_block' }],
    )
    c.input(1, 'toggle')
    c.step()
    const first = c.frame().entities[0]
    assert.equal(first.pos[0], material === 'honey_block' ? 2 : 2.635)
    assert.equal(first.velocity[0], material === 'slime_block' ? 1 : 0)
    c.step()
    const next = c.frame().entities[0]
    assert(
      Math.abs(
        // An entity launched by slime travels before the second moving-block
        // phase. Once clear of the face it must not receive another half-step.
        next.pos[0] -
          (material === 'honey_block' ? 2.5 : material === 'slime_block' ? 3.635 : 3.135),
      ) < 1e-9,
    )
  }
})
