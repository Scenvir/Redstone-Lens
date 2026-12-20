import assert from 'node:assert/strict'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { chunkMode, worldChunk } from '../src/placement.ts'
import { delta } from '../src/pistons.ts'
import { TickQueue } from '../src/ticks.ts'
import { firstDifference } from '../src/scan.ts'
const cell = (id, x, y, z, state = {}) => ({ id, pos: [x, y, z], state })
const rail = (x, z, shape = 'east_west', id = 'rail') =>
  cell(id, x, 0, z, { shape, waterlogged: 'false' })
const lever = (x, y, z) => cell('lever', x, y, z, { face: 'floor', powered: 'false' })
const cart = (x, z, vx, vz) => ({
  id: 'minecart',
  index: 0,
  pos: [x, 0.0625, z],
  velocity: [vx, 0, vz],
  gravity: true,
  small: false,
})
const modes = {
  entity: {},
  block: { overrides: { '0,0': 'block' } },
  full: { overrides: { '0,0': 'full' } },
}
const off = ['south_west', 'south_east', 'north_east', 'south_east']
const on = ['north_west', 'north_east', 'north_west', 'south_west']
function fork(gap = 3) {
  const [x, , z] = delta[gap]
  const cells = [rail(0, 0, off[gap]), lever(x, 0, z)]
  for (let d = 0; d < 4; d++)
    if (d !== gap) {
      for (let j = 1; j <= 5; j++)
        cells.push(rail(j * delta[d][0], j * delta[d][2], d < 2 ? 'east_west' : 'north_south'))
    }
  return cells
}
test('all four T switches follow 26.4 preferences, notify observers, and undo on release', () => {
  for (let d = 0; d < 4; d++) {
    const cells = fork(d)
    cells.push(cell('observer', 0, 1, 0, { facing: 'down', powered: 'false' }))
    const s = new Circuit(cells)
    s.input(1, 'toggle')
    assert.equal(s.cells[0].state.shape, on[d])
    assert.equal(s.cells[0].state.waterlogged, 'false')
    s.step(2)
    assert.equal(s.power.at(-1), 15)
    s.input(1, 'toggle')
    assert.equal(s.cells[0].state.shape, off[d])
    assert.equal(cells[0].state.shape, off[d])
  }
})
test('saved shape survives normal import, refresh resolves power without a minecart', () => {
  const cells = fork()
  cells[1].state.powered = 'true'
  const s = new Circuit(cells)
  assert.equal(s.cells[0].state.shape, off[3])
  s.input(0, 'update')
  assert.equal(s.cells[0].state.shape, on[3])
  assert.equal(new Circuit(cells, [], { refreshOnLoad: true }).cells[0].state.shape, on[3])
})
test('a full parallel line is not stolen, a free branch connects, and a cross stays fixed', () => {
  const cells = fork()
  cells[7].state.shape = 'north_south'
  cells.push(rail(-1, -1, 'north_south'), rail(-1, 1, 'north_south'))
  const busy = new Circuit(cells)
  busy.input(1, 'toggle')
  assert.equal(busy.cells[0].state.shape, 'south_east')
  cells.pop()
  const free = new Circuit(cells)
  free.input(1, 'toggle')
  assert.equal(free.cells[0].state.shape, 'south_west')
  assert.equal(free.cells[7].state.shape, 'north_east')
  cells[1] = rail(0, -1, 'north_south')
  cells.push(lever(0, 1, 0))
  const cross = new Circuit(cells)
  cross.input(cells.length - 1, 'toggle')
  assert.equal(cross.cells[0].state.shape, off[3])
})
test('detector switches a turnout, lower branches rise, and powered rails never bend', () => {
  const cells = fork()
  cells[12].id = 'detector_rail'
  for (const r of cells.slice(7, 12)) r.pos[1] = -1
  cells[7].state.shape = 'ascending_east'
  const s = new Circuit(cells, [cart(0.5, 1.5, 0, 0)])
  s.step()
  assert.equal(s.cells[0].state.shape, 'south_west')
  assert.equal(s.cells[7].state.shape, 'ascending_east')
  cells[0] = rail(0, 0, 'east_west', 'powered_rail')
  const straight = new Circuit(cells)
  straight.input(1, 'toggle')
  assert.equal(straight.cells[0].state.shape, 'east_west')
  assert.equal(straight.cells[0].state.powered, 'true')
})
test('one cart reaches the detector before the next cart chooses its exit on the same tick', () => {
  const cells = fork(1)
  cells[2].id = 'detector_rail'
  const first = cart(0.5, 0.7, 0, -1)
  const s = new Circuit(cells, [first, { ...first, index: 1 }])
  s.step()
  const cars = s.frame().entities.sort((a, b) => a.index - b.index)
  assert.equal(s.power[2], 15)
  assert.equal(s.cells[0].state.shape, 'north_east')
  assert.ok(cars[0].pos[0] > 1)
  assert.ok(cars[1].pos[2] < 0)
})
test('moving cart chooses the signaled exit and reprojects when switched underneath', () => {
  for (const t of [-1, 0, 5, 6]) {
    const s = new Circuit(fork(), [cart(0.5, 2.5, 0, -0.35)])
    for (let i = 0; i < 13; i++) {
      if (i === t) s.input(1, 'toggle')
      s.step()
    }
    const b = s.frame().entities[0]
    if (t < 0) assert.ok(b.pos[0] > 1)
    else assert.ok(b.pos[0] < 0)
  }
})
test('vanilla perpendicular tie on a north-west curve uses the west exit', () => {
  const s = new Circuit(fork(0), [cart(-1.5, 0.5, 0.35, 0)])
  s.step(6)
  s.input(1, 'toggle')
  s.step()
  const b = s.frame().entities[0]
  assert.ok(Math.abs(b.pos[0] + 0.1937226693922222) < 1e-9)
  assert.ok(Math.abs(b.velocity[0] + 0.2630066173378559) < 1e-9)
  assert.equal(b.velocity[2], 0)
})
test('world-coordinate chunk modes include negative positions, diagonals and explicit exceptions', () => {
  assert.deepEqual(worldChunk([0.9, 0, -16.1], [-1, 100, 0]), [-1, -2])
  const p = { center: [-2, 1], overrides: { '2,1': 'entity' } }
  assert.equal(chunkMode(p, -2, 1), 'entity')
  assert.equal(chunkMode(p, -3, 2), 'block')
  assert.equal(chunkMode(p, 0, 2), 'full')
  assert.equal(chunkMode(p, 2, 1), 'entity')
})
test('motion crosses the boundary once, then resumes without a catch-up jump', () => {
  const cells = [rail(0, 0), rail(1, 0), rail(2, 0)]
  const b = cart(0.9, 0.5, 0.3, 0)
  const s = new Circuit(cells, [b], { origin: [15, 0, 0], chunks: { center: [0, 0] } })
  s.step(20)
  const frozen = s.frame().entities[0]
  assert.ok(Math.abs(frozen.pos[0] - 1.2) < 1e-9)
  s.setChunks({})
  s.step()
  const ref = new Circuit(cells, [b])
  ref.step(2)
  assert.deepEqual(s.frame().entities, ref.frame().entities)
})
const stack = {
  id: 'minecraft:iron_ingot',
  slot: 0,
  count: 32,
  data: { id: 'minecraft:iron_ingot', count: 32, Slot: 0 },
}
const store = (id, y, items) => ({
  ...cell(id, 0, y, 0, { facing: 'down', enabled: 'true' }),
  storage: true,
  stock: { size: id === 'hopper' ? 5 : 27, items, readyAt: 0 },
})
test('block-only hoppers keep ticking, full pauses their remaining cooldown, carts do not collect', () => {
  const c = { ...cart(0.5, 0.5, 0, 0), id: 'hopper_minecart', enabled: true, cargo: [] }
  const s = new Circuit([rail(0, 0), store('barrel', 1, [stack]), store('hopper', -1, [])], [c], {
    chunks: modes.block,
  })
  s.step(10)
  assert.deepEqual(s.frame().entities[0].cargo, [])
  s.setChunks({})
  s.step()
  assert.equal(s.cells[2].stock.items[0].count, 1)
  s.setChunks(modes.full)
  s.step(40)
  assert.equal(s.cells[2].stock.readyAt - s.tick, 8)
  s.setChunks({})
  s.step(7)
  assert.equal(s.cells[2].stock.items[0].count, 1)
  s.step()
  assert.equal(s.cells[2].stock.items[0].count, 2)
})
test('a hopper inserting across a suspended boundary cannot consume the receiver cooldown', () => {
  for (const reverse of [true, false]) {
    const sender = store('hopper', 0, [stack]),
      receiver = store('hopper', 0, [])
    sender.pos[0] = 15
    sender.state.facing = 'east'
    receiver.pos[0] = 16
    const s = new Circuit(reverse ? [receiver, sender] : [sender, receiver], [], {
      chunks: { overrides: { '1,0': 'full' } },
    })
    s.step(3)
    const stock = s.cells[reverse ? 0 : 1].stock
    assert.equal(stock.items[0].count, 1)
    assert.equal(stock.readyAt - s.tick, 8)
  }
})
test('frozen minecarts do not trigger new detector contacts until movement resumes', () => {
  const s = new Circuit([rail(0, 0, 'east_west', 'detector_rail')], [cart(0.5, 0.5, 0, 0)], {
    chunks: modes.block,
  })
  s.step(3)
  assert.equal(s.power[0], 0)
  s.setChunks({})
  s.step()
  assert.equal(s.power[0], 15)
})
test('furnaces, daylight and block events pause, while immediate neighbor updates remain live', () => {
  const f = store('furnace', 2, [])
  f.stock.furnace = { burn: 50, progress: 0, duration: 200 }
  const s = new Circuit(
    [
      f,
      lever(0, 0, 0),
      cell('piston', 1, 0, 0, { facing: 'east' }),
      cell('redstone_lamp', 0, 1, 0),
      cell('daylight_detector', 5, 0, 0),
    ],
    [],
    { daylight: true, chunks: modes.full },
  )
  s.input(1, 'toggle')
  s.step(20)
  assert.equal(s.power[3], 15)
  assert.equal(s.power[2], 0)
  assert.equal(s.power[4], 0)
  assert.equal(s.cells[0].stock.furnace.burn, 50)
  s.setChunks(modes.block)
  s.step()
  assert.equal(s.cells[0].stock.furnace.burn, 49)
  assert.equal(s.power[2], 15)
  s.setChunks(modes.full)
  s.step(5)
  assert.equal(s.frame().pending, 1)
  s.setChunks(modes.block)
  s.step(14)
  assert.equal(s.frame().pending, 0)
  s.step()
  assert.equal(s.power[4], 15)
})
test('overdue ticks retain due order, priority and cancellation', () => {
  const q = new TickQueue()
  q.add(1, 1, 'fall', 1)
  q.add(1, 2, 'rise', -1)
  q.add(2, 3, 'fall', -2)
  assert.deepEqual([...q.take(1, () => false)], [])
  q.cancel(2)
  assert.deepEqual(
    [...q.take(2, () => true)].map((e) => e.i),
    [1, 3],
  )
  assert.equal(q.size, 0)
})
test('live changes, worker reset and position scan retain absolute chunk rules', () => {
  const cells = [lever(0, 0, 0)]
  const core = new DebuggerCore()
  core.request({ type: 'load', cells, probes: [] })
  const rules = { type: 'chunks', chunks: modes.full }
  const pulse = { type: 'input', index: 0, control: 'pulse', value: 2 }
  core.request(rules)
  core.request(pulse)
  assert.equal(core.request({ type: 'step', count: 10 }).pending, 1)
  core.request({ type: 'reset' })
  core.request(pulse)
  assert.equal(core.request({ type: 'step', count: 10 }).pending, 1)
  core.request({ type: 'chunks', chunks: {} })
  assert.equal(core.request({ type: 'step', count: 1 }).pending, 0)
  const diff = firstDifference(
    {
      cells,
      bodies: [],
      origin: [0, 0, 0],
      tick: 4,
      actions: [
        { ...rules, tick: 0 },
        { ...pulse, tick: 0 },
      ],
    },
    [16, 0, 0],
  )
  assert.equal(diff.tick, 2)
})
