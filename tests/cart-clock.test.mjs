import assert from 'node:assert/strict'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { TickQueue } from '../src/ticks.ts'
import { MotionWorld, primedLimit } from '../src/motion.ts'

const block = (id, x, y, z, state = {}) => ({ id, pos: [x, y, z], state })
function duplicate(powered = true, supply = true, backing = true) {
  const cells = [
    block('lever', 0, 1, 3, { powered: 'false', face: 'floor' }),
    block('piston', 0, 1, 2, { facing: 'north', extended: 'false' }),
    block('slime_block', 0, 1, 1),
    block('slime_block', 0, 1, 0),
    block('tnt', 1, 1, 0),
    block('observer', 0, 2, 0, { facing: 'west', powered: String(powered) }),
  ]
  if (supply) cells.push(block('redstone_block', 2, 1, 0))
  if (backing) cells.push(block('stone', 0, 2, 1))
  const sim = new Circuit(cells)
  sim.input(0, 'toggle')
  sim.step()
  return sim
}

test('a lit observer replaced during a push reaches a still-powered TNT source via air', () => {
  for (const [args, expected] of [
    [[], 1],
    [[false], 0],
    [[true, false], 0],
    [[true, true, false], 0],
  ]) {
    const s = duplicate(...args)
    const primed = s.frame().entities.filter((e) => e.fuse)
    assert.equal(primed.length, expected)
    if (expected) assert.equal(primed[0].fuse, 79)
    assert.deepEqual(s.cells[4].pos, [1, 1, -1])
    assert.ok(!s.cells[4].hidden)
    s.step(5)
    assert.ok(!s.cells[4].hidden)
  }
})

test('ticks stay at the displaced observer position in their original due order', () => {
  const q = new TickQueue()
  q.add(2, 1, 'fall')
  q.add(2, 8, 'sample')
  q.add(2, 2, 'rise')
  q.add(2, 3, 'fall')
  q.relocate([3, 2, 1], (i) => (i === 3 ? -1 : i + 1))
  assert.equal(q.size, 3)
  assert.deepEqual(
    [...q.take(2)].map((e) => [e.i, e.action]),
    [
      [2, 'fall'],
      [8, 'sample'],
      [3, 'rise'],
    ],
  )
  assert.equal(q.size, 0)
})

test('TNT volleys can exceed 256, release slots after expiry and leave room for items', () => {
  const w = new MotionWorld([], [], () => -1)
  for (let i = 0; i < primedLimit; i++) assert.ok(w.prime([i, 0, 0]))
  assert.equal(w.prime([0, 1, 0]), false)
  assert.ok(w.spawn([0, 1, 0], [0, 0, 0], { id: 'minecraft:stone', count: 1, slot: 0, data: {} }))
  for (let t = 0; t < 80; t++) w.step()
  assert.equal(w.changes().filter((e) => e.removed).length, primedLimit)
  assert.ok(w.prime([1, 2, 3]))
})

const cart = (x, z, vx = 0) => ({
  index: 0,
  id: 'minecart',
  pos: [x, 1.0625, z],
  velocity: [vx, 0, 0],
  gravity: true,
  small: false,
})
function clock(n, axis) {
  const cells = []
  const put = (id, x, y, z, state) =>
    cells.push(block(id, ...(axis === 0 ? [x, y, z] : [z, y, x]), state))
  put('oak_pressure_plate', n, 1, 2, { powered: 'false' })
  put('redstone_lamp', n, 1, 3, { lit: 'false' })
  put('stone', n, 0, 2)
  put('stone', 0, 1, 2)
  put('stone', 2 * n, 1, 2)
  for (let i = 1; i < 2 * n; i++)
    if (i !== n) {
      put('powered_rail', i, 1, 2, {
        shape: axis === 0 ? 'east_west' : 'north_south',
        powered: 'true',
      })
      put('redstone_block', i, 0, 2)
    }
  return new Circuit(cells, [axis === 0 ? cart(1.5, 2.5) : cart(2.5, 1.5)])
}
test('26.4 pressure plate shuttle repeats every 33 gt or stalls on a longer run', () => {
  for (const axis of [0, 2])
    for (const n of [6, 7]) {
      const s = clock(n, axis)
      let latest
      for (let t = 1; t <= 1200; t++) {
        s.step()
        const phase = n === 6 ? (t - 15) % 33 : t - 18
        assert.equal(!!s.power[0], phase >= 0 && (n === 7 || phase < 20), 'plate ' + t)
        assert.equal(!!s.power[1], phase >= 0 && (n === 7 || phase < 24), 'lamp ' + t)
        latest = s.frame().entities[0] ?? latest
      }
      assert.ok(
        Math.abs(latest.pos[axis] - (n === 6 ? 4.381414431938587 : 7.991023797401846)) < 1e-7,
      )
    }
})

test('a fast powered cart uses both displacement axes on entering a corner', () => {
  const parts = []
  for (let x = 1; x < 9; x++) {
    parts.push(
      block('redstone_block', x, 0, 1),
      block('powered_rail', x, 1, 1, { shape: 'east_west', powered: 'true' }),
    )
  }
  parts.push(
    block('rail', 9, 1, 1, { shape: 'south_west' }),
    block('rail', 9, 1, 2, { shape: 'north_south' }),
  )
  const s = new Circuit(parts, [cart(5.5, 1.5, 0.4)])
  s.step(10)
  const [x, , z] = s.frame().entities[0].pos
  assert.ok(Math.abs(x - 9.45) < 1e-10 && Math.abs(z - 1.95) < 1e-10)
})
