import test from 'node:test'
import assert from 'node:assert/strict'
import { decode } from '../src/litematic.ts'
import { network } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
import { bodySpecs } from '../src/motion.ts'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { routes, fixture } from './fixtures.mjs'

const block = (id, x, y = 0, z = 0, state = {}) => ({ id, pos: [x, y, z], state })
const rail = (x, shape = 'east_west', y = 1, z = 0, id = 'rail') =>
  block(id, x, y, z, { shape, powered: 'false' })
const cart = (x, v = 0) => ({
  index: 0,
  id: 'hopper_minecart',
  pos: [x, 1.0625, 0.5],
  velocity: [v, 0, 0],
  gravity: true,
  small: false,
  cargo: [],
  enabled: true,
})
const stack = (count, slot = 0) => ({
  id: 'minecraft:iron_ingot',
  slot,
  count,
  data: { id: 'minecraft:iron_ingot', count, Slot: slot },
})
const storage = (id, x, y, count = 0, facing = 'down') => ({
  ...block(id, x, y, 0, { facing, enabled: 'true' }),
  storage: true,
  analog: count ? 1 : 0,
  stock: { items: count ? [stack(count)] : [], readyAt: 0, size: id === 'hopper' ? 5 : 27 },
})
function sample() {
  const f = fixture(routes())
  const { parts } = decode(f.buffer, f.name)
  return {
    cells: describeCircuit(parts, network(parts)).cells,
    bodies: bodySpecs(parts.filter((p) => p.kind === 'entity')),
  }
}
test('26.4 reference positions after water, the ice edge, the curve and both slopes', () => {
  const { cells, bodies } = sample()
  const sim = new Circuit(cells, bodies)
  const cases = [
    [10, 5, [6.2665571878952955, 4.0625, 5.7665571878952955]],
    [20, 3, [7.144926170110023, 1.0928197804266, 11.5]],
    [30, 4, [9.35279, 4.70971, 2.5]],
    [40, 3, [15.711367860188162, 0.96, 11.5]],
    [100, 1, [9.94252, 1, 5.5]],
    [100, 2, [11.81895, 1, 8.5]],
  ]
  const state = new Map()
  for (const [t, i, pos] of cases) {
    sim.step(t - sim.tick)
    for (const b of sim.frame().entities) state.set(b.index, b)
    assert(state.get(i).pos.every((v, k) => Math.abs(v - pos[k]) < 1e-5))
  }
})
test('barrel to hopper cart every tick, unload on 1/9/17 gt. Reset restores all stock', () => {
  const { cells, bodies } = sample()
  const core = new DebuggerCore()
  const original = structuredClone({ cells, bodies })
  const start = core.request({ type: 'load', cells, bodies })
  const state = new Map()
  for (let t = 1; t <= 100; t++) {
    const f = core.request({ type: 'step', count: 1 })
    for (const inv of f.inventories)
      if (cells[inv.index].pos[2] === 2) state.set(cells[inv.index].id, inv.items[0]?.count ?? 0)
    const c = f.entities.find((b) => b.index === 6)
    if (c) state.set('cart', c.cargo[0]?.count ?? 0)
    assert.equal(state.get('barrel'), Math.max(0, 16 - t))
    assert.equal(state.get('hopper'), Math.ceil(t / 8))
    assert.equal(state.get('cart'), Math.min(16, t) - Math.ceil(t / 8))
  }
  assert.deepEqual(core.request({ type: 'reset' }), start)
  assert.deepEqual(structuredClone({ cells, bodies }), original)
})
test('moving cart collects 12 loose items at 17 gt and unloads three times without duplicating stock', () => {
  const { cells, bodies } = sample()
  const sim = new Circuit(cells, bodies)
  const stock = (id) =>
    sim.cells.find((c) => c.id === id && c.pos[2] === 6).stock.items[0]?.count ?? 0
  let loose = 12
  for (let t = 1; t <= 100; t++) {
    sim.step()
    const frame = sim.frame()
    if (frame.entities.some((b) => b.index === 8 && b.removed)) loose = 0
    const cart = frame.entities.find((b) => b.index === 7)
    const cargo = cart.cargo[0]?.count ?? 0
    const delivered = [46, 54, 62].filter((k) => k <= t).length
    assert.equal(loose, t < 17 ? 12 : 0)
    assert.equal(stock('hopper'), delivered)
    assert.equal(stock('barrel') + loose + cargo + delivered, 28)
    if (t === 100) assert(Math.abs(cart.pos[0] - 11.82019236684721) < 1e-9)
  }
})
test('a water stream carries a stack over dry ice into a hopper and then a barrel', () => {
  const cells = []
  for (let x = 0; x < 10; x++) {
    cells.push(block('packed_ice', x))
    if (x < 8) cells.push(block('water', x, 1, 0, { level: String(x) }))
  }
  cells.push(storage('hopper', 10, 0), storage('barrel', 10, -1))
  const drop = {
    index: 0,
    id: 'item',
    item: stack(12),
    pos: [0.5, 1, 0.5],
    velocity: [0, 0, 0],
    gravity: true,
    small: false,
  }
  const sim = new Circuit(cells, [drop])
  sim.step(130)
  const f = sim.frame()
  assert.equal(f.totals.collected, 12)
  assert.equal(f.totals.moved, 12)
  assert.equal(f.entities[0].removed, true)
  assert.equal(sim.cells.at(-1).stock.items[0].count, 12)
})
test('a perpendicular entry redirects speed along a straight detector rail, then releases at 21 gt', () => {
  // Both Java versions in Motion28. The tie points south for either X sign.
  for (const v of [0.4, -0.588]) {
    const b = { ...cart(0.1, v), cargo: [stack(64)] }
    const sim = new Circuit([rail(0, 'north_south', 1, 0, 'detector_rail')], [b])
    sim.step()
    const [first] = sim.frame().entities
    assert.deepEqual(first.pos, [0.5, 1.0625, 0.9])
    if (v === 0.4) assert.deepEqual(first.velocity, [0, 0, 0.3968000173568726])
    sim.step(19)
    assert.equal(sim.power[0], 15)
    sim.step()
    assert.equal(sim.power[0], 0)
  }
})
test('mud lets a minecart descend below the block boundary to meet a lower rail', () => {
  const sim = new Circuit([block('mud', 0), rail(1, 'east_west', 0)], [cart(0.5, 0.24)])
  sim.step(3)
  const [b] = sim.frame().entities
  assert.ok(b.pos[0] >= 1 && b.pos[1] < 1)
  sim.step()
  assert.equal(sim.frame().entities[0].state, 'rail')
})
test('all four corners work in both travel directions', () => {
  for (const [ns, sz] of [
    ['north', -1],
    ['south', 1],
  ])
    for (const [ew, sx] of [
      ['east', 1],
      ['west', -1],
    ]) {
      const cells = [rail(0, ns + '_' + ew), rail(sx), rail(0, 'north_south', 1, sz)]
      for (const reverse of [true, false]) {
        const b = cart(0.5 + (reverse ? 0 : sx * 0.65), reverse ? 0 : -sx * 0.18)
        if (reverse) {
          b.pos[2] += 0.65 * sz
          b.velocity[2] = -sz * 0.18
        }
        const sim = new Circuit(cells, [b])
        sim.step(7)
        const [end] = sim.frame().entities
        assert.equal(end.state, 'rail')
        assert.equal(end.pos[reverse ? 2 : 0], 0.5)
        assert(end.velocity[reverse ? 0 : 2] * (reverse ? sx : sz) > 0)
      }
    }
})
test('moving hopper cart takes from a barrel and delivers into a downstream hopper', () => {
  const cells = [
    ...Array.from({ length: 6 }, (_, x) => rail(x)),
    storage('barrel', 0, 2, 4),
    storage('hopper', 3, 0),
  ]
  const sim = new Circuit(cells, [cart(0.25, 0.25)])
  sim.step(14)
  const f = sim.frame()
  const remaining = sim.cells[6].stock.items[0]?.count ?? 0
  const held = f.entities[0].cargo[0]?.count ?? 0
  assert.equal(sim.cells[7].stock.items[0].count, 1)
  assert.equal(remaining + held + 1, 4)
  assert(held > 0)
})
test('activator power disables only active suction. Hoppers can still supply and extract', () => {
  const cells = [
    rail(0, 'east_west', 1, 0, 'activator_rail'),
    block('lever', 0, 1, 1, { powered: 'true', face: 'floor' }),
    storage('barrel', 0, 2, 4),
    storage('hopper', 0, 0),
  ]
  const b = { ...cart(0.5), cargo: [stack(1)] }
  const sim = new Circuit(cells, [b], { refreshOnLoad: true })
  sim.step()
  const [off] = sim.frame().entities
  assert.equal(off.enabled, false)
  assert.deepEqual(off.cargo, [])
  assert.equal(sim.cells[3].stock.items[0].count, 1)
  sim.input(1, 'toggle')
  sim.step()
  assert.equal(sim.frame().entities[0].cargo[0].count, 1)
  const feed = new Circuit(
    [rail(0), storage('hopper', 0, 2, 2)],
    [{ ...cart(0.5), enabled: false }],
  )
  feed.step()
  assert.equal(feed.frame().entities[0].cargo[0].count, 1)
})
test('cart stack pickup keeps residual counts, rejects a full cart and respects disabled transport', () => {
  const b = cart(0.5)
  b.cargo = Array.from({ length: 5 }, (_, i) => stack(i === 4 ? 62 : 64, i))
  const drop = {
    index: 1,
    id: 'item',
    item: stack(7),
    pos: [0.5, 1.2, 0.5],
    velocity: [0, 0, 0],
    gravity: false,
    small: false,
  }
  for (const transport of [true, false]) {
    const sim = new Circuit([rail(0)], [b, drop], { transport })
    sim.step(4)
    const [c, d] = sim.frame().entities
    assert.equal(d.item.count, transport ? 5 : 7)
    assert.equal(c.cargo[4].count, transport ? 64 : 62)
    assert.equal(c.cargo[4].count + d.item.count, 69)
  }
})
test('an unrecorded or malformed cart inventory is not treated as empty', () => {
  const p = { kind: 'entity', id: 'minecraft:hopper_minecart', pos: [0, 0, 0], items: [], nbt: {} }
  for (const q of [
    p,
    { ...p, nbt: { Items: [{}, {}] }, items: [stack(1), stack(2)] },
    { ...p, nbt: { Items: [], LootTable: 'unknown' } },
  ])
    assert.equal(bodySpecs([q])[0].cargo, undefined)
})
test('relay crosses an incline in both directions and never crosses between rail types', () => {
  for (const start of [0, 2]) {
    const cells = [
      rail(0, 'east_west', 0, 0, 'powered_rail'),
      rail(1, 'ascending_east', 0, 0, 'powered_rail'),
      rail(2, 'east_west', 1, 0, 'powered_rail'),
      rail(3, 'east_west', 1, 0, 'activator_rail'),
      block('lever', start, start ? 1 : 0, 1, { powered: 'false', face: 'floor' }),
    ]
    const sim = new Circuit(cells)
    sim.input(4, 'toggle')
    assert.deepEqual([...sim.power.slice(0, 4)], [15, 15, 15, 0])
    sim.input(4, 'toggle')
    assert.deepEqual([...sim.power.slice(0, 4)], [0, 0, 0, 0])
  }
})
test('a detector drives 15 while its comparator reads the cart inventory', () => {
  const cells = [
    rail(0, 'east_west', 1, 0, 'detector_rail'),
    block('comparator', 1, 1, 0, { facing: 'west', mode: 'compare', powered: 'false' }),
  ]
  const sim = new Circuit(cells, [{ ...cart(0.5), cargo: [stack(64)] }])
  sim.step(3)
  assert.deepEqual([...sim.power], [15, 3])
  sim.launch(0, [-0.4, 0, 0])
  sim.step(6)
  assert.deepEqual([...sim.power], [15, 3])
  sim.step(12)
  assert.deepEqual([...sim.power], [0, 3])
  sim.step(2)
  assert.deepEqual([...sim.power], [0, 0])
})
test('a level channel stays still while gradients push in each horizontal direction', () => {
  for (const [x, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0, 0],
  ]) {
    const cells = [block('water', 0, 0, 0, { level: '0' })]
    if (x || z) cells.push(block('water', x, 0, z, { level: '1' }))
    const sim = new Circuit(cells, [
      {
        index: 0,
        id: 'item',
        pos: [0.5, 0.1, 0.5],
        gravity: true,
        small: false,
        velocity: [0, 0, 0],
      },
    ])
    sim.step()
    const [b] = sim.frame().entities
    assert(Math.abs(b.velocity[0] - 0.0275828 * x) < 1e-7)
    assert(Math.abs(b.velocity[2] - 0.0275828 * z) < 1e-7)
  }
})
