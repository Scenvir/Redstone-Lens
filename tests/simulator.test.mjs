import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { simulationParts } from '../src/circuit.ts'
const at = (x, id, state = {}, z = 0, y = 0) => ({ pos: [x, y, z], id, state })
const lever = (x, on = false, z = 0, y = 0) =>
  at(x, 'lever', { powered: String(on), face: 'floor', facing: 'east' }, z, y)
const dust = (x, y = 0, extra = {}) =>
  at(
    x,
    'redstone_wire',
    { power: '0', north: 'none', south: 'none', east: 'side', west: 'side', ...extra },
    0,
    y,
  )
const repeater = (x, delay = 1) =>
  at(x, 'repeater', { facing: 'west', delay: String(delay), powered: 'false', locked: 'false' })
const lamp = (x) => at(x, 'redstone_lamp', { lit: 'false' })
const stone = (x) => at(x, 'stone')
const compare = (mode = 'compare') =>
  at(1, 'comparator', { facing: 'west', mode, powered: 'false' })

test('inputs, dust attenuation, zero-delay decay, and isolation of source data', () => {
  const cells = [lever(0), ...Array.from({ length: 17 }, (_, i) => dust(i + 1))]
  const c = new Circuit(cells)
  c.input(0, 'toggle')
  assert.deepEqual([...c.power], [15, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0])
  assert.equal(cells[0].state.powered, 'false')
  assert.equal(cells[1].state.power, '0')
  c.input(0, 'toggle')
  assert(!c.power.some(Boolean))
  assert.equal(c.tick, 0)
  c.frame()
  c.step(200)
  assert.equal(c.frame().changes.length, 0)
})
test('repeaters honor 2/4/6/8 gt, short pulses and lamp turn-off delay', () => {
  for (const delay of [1, 2, 3, 4]) {
    const c = new Circuit([lever(0), dust(1), repeater(2, delay), dust(3), lamp(4)])
    c.input(0, 'pulse', 1)
    c.step(2 * delay - 1)
    assert(!c.power[4])
    c.step()
    assert.equal(c.power[4], 15)
    c.step(2 * delay)
    assert(!c.power[3])
    assert(c.power[4])
    c.step(3)
    assert(c.power[4])
    c.step()
    assert(!c.power[4])
  }
})
test('side diode locks a repeater until the side input drops', () => {
  const c = new Circuit([
    lever(0),
    repeater(1),
    lamp(2),
    at(1, 'repeater', { facing: 'north', delay: '1' }, -1),
    lever(1, true, -2),
  ])
  c.step(2)
  assert.equal(c.cells[1].state.locked, 'true')
  c.input(0, 'toggle')
  c.step(10)
  assert(!c.power[2])
  c.input(4, 'toggle')
  c.step(4)
  assert(c.power[2])
})
test('solid support relays strong power but weak dust never bridges a gap to dust', () => {
  const c = new Circuit([lever(0), dust(1), stone(2), dust(3), lamp(4)])
  c.input(0, 'toggle')
  assert.equal(c.power[3], 0)
  const d = new Circuit([lever(0), repeater(1), stone(2), dust(3), lamp(4)])
  d.input(0, 'toggle')
  d.step(2)
  assert.equal(d.power[3], 15)
  const e = new Circuit([lever(0), dust(1), stone(2), lamp(3)])
  e.input(0, 'toggle')
  assert.equal(e.power[3], 15)
})
test('dust travels both ways up a saved step', () => {
  const c = new Circuit([
    lever(0),
    dust(1, 0, { east: 'up' }),
    stone(2),
    dust(2, 1),
    lever(3, false, 0, 1),
  ])
  c.input(0, 'toggle')
  assert.equal(c.power[3], 14)
  c.input(0, 'toggle')
  c.input(4, 'toggle')
  assert.equal(c.power[1], 14)
})
test('comparator reads a static inventory, subtracts side power and samples after 2 gt', () => {
  const c = new Circuit([
    { ...at(0, 'chest'), analog: 11 },
    compare(),
    dust(2),
    at(1, 'redstone_wire', { power: '0' }, 1),
    lever(1, false, 2),
  ])
  c.step(1)
  assert.equal(c.power[1], 0)
  c.step()
  assert.equal(c.power[2], 11)
  c.input(4, 'toggle')
  c.step(2)
  assert.equal(c.power[2], 0)
  const d = new Circuit([
    { ...at(0, 'chest'), analog: 11 },
    compare('subtract'),
    dust(2),
    at(1, 'redstone_wire', { power: '0' }, 1),
    at(1, 'daylight_detector', { power: '4' }, 2),
  ])
  d.step(2)
  assert.equal(d.power[2], 7)
  d.input(1, 'cycle')
  d.step(2)
  assert.equal(d.power[2], 11)
})
test('a torch reads its support, without power leaking from the next solid or a nearby floor lever', () => {
  for (const wall of [false, true]) {
    const c = new Circuit([
      wall ? at(0, 'lever', { powered: 'false', face: 'wall', facing: 'west' }) : lever(0),
      stone(1),
      ...(wall ? [stone(2)] : []),
      at(wall ? 3 : 2, 'redstone_wall_torch', { facing: 'east', lit: 'true' }),
    ])
    c.input(0, 'toggle')
    c.step(4)
    assert.equal(c.power.at(-1), 15)
  }
})
test('torch inversion and eight toggles in 60 gt burn out for 160 gt', () => {
  const c = new Circuit([
    at(0, 'lever', { powered: 'false', face: 'wall', facing: 'west' }),
    stone(1),
    at(2, 'redstone_wall_torch', { facing: 'east', lit: 'true' }),
    lamp(3),
  ])
  for (let i = 0; i < 8; i++) {
    c.input(0, 'toggle')
    c.step(2)
    assert.equal(c.power[2], 0)
    c.input(0, 'toggle')
    c.step(2)
    assert.equal(c.power[2], i === 7 ? 0 : 15)
  }
  c.step(157)
  assert(!c.power[2])
  c.step()
  assert(c.power[2])
})
test('observer sees only its watched side, emits after 2 gt for 2 gt', () => {
  const c = new Circuit([
    lever(0),
    at(1, 'observer', { facing: 'west', powered: 'false' }),
    dust(2),
    lever(1, false, 1),
  ])
  c.input(3, 'toggle')
  c.step(4)
  assert.equal(c.power[1], 0)
  c.input(0, 'toggle')
  c.step()
  assert.equal(c.power[2], 0)
  c.step()
  assert.equal(c.power[2], 15)
  c.step(2)
  assert.equal(c.power[2], 0)
})
test('button releases, copper bulb latches, repeated pulse replaces its release', () => {
  const c = new Circuit([
    at(0, 'stone_button', { powered: 'false' }),
    at(1, 'copper_bulb', { lit: 'false', powered: 'false' }),
  ])
  c.input(0, 'toggle')
  c.step(19)
  assert(c.power[0])
  c.step()
  assert(!c.power[0])
  assert(c.power[1])
  c.input(0, 'toggle')
  assert(!c.power[1])
  c.input(0, 'pulse', 4)
  c.step(3)
  c.input(0, 'pulse', 3)
  c.step(1)
  assert(c.power[0])
  c.step(2)
  assert(!c.power[0])
})
test('simulation coalesces only matching cross-region blocks, preserving source and entities', () => {
  const a = {
    kind: 'block',
    id: 'minecraft:comparator',
    region: 'A',
    pos: [1, 2, 3],
    state: { powered: 'false' },
    items: [],
    nbt: { x: 0, y: 0, z: 1, OutputSignal: 0, nested: { x: 5 } },
  }
  const b = { ...a, region: 'B', nbt: { nested: { x: 5 }, OutputSignal: 0, z: 14, x: 11, y: 3 } }
  const cart = { ...a, kind: 'entity', id: 'minecraft:minecart' }
  const source = { regions: 2, parts: [cart, a, b, cart] }
  const parts = simulationParts(source)
  assert.deepEqual(parts, [cart, a, cart])
  assert.equal(source.parts.length, 4)
  for (const change of [
    { nbt: { ...b.nbt, OutputSignal: 1 } },
    { nbt: { ...b.nbt, nested: { x: 2 } } },
    { id: 'minecraft:stone' },
    { state: { powered: 'true' } },
    { items: [{ id: 'minecraft:stone', count: 1, slot: 0 }] },
    { region: 'A' },
  ])
    assert.throws(
      () => simulationParts({ regions: 2, parts: [a, { ...b, ...change }] }),
      /重叠.*1,2,3/,
    )
})
test('reject overlapping blocks and keep unknown inventory distinct', () => {
  assert.throws(() => new Circuit([stone(0), stone(0)]), /重叠/)
  const c = new Circuit([at(0, 'hopper'), compare(), dust(2)])
  c.step(2)
  assert(!c.power[2])
})
