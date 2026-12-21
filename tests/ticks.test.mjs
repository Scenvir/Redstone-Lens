import test from 'node:test'
import assert from 'node:assert/strict'
import { TickQueue, NeighborUpdates, neighborOrder, dustCenters } from '../src/ticks.ts'
import { Circuit } from '../src/simulator.ts'
import { directions } from '../src/pistons.ts'

const block = (id, x, y, state = {}) => ({ id, pos: [x, y, 0], state })
const body = (pos, index = 0) => ({
  pos,
  index,
  gravity: false,
  velocity: [0, 0, 0],
  id: 'item',
  small: false,
})

test('opt-in noon input rechecks solid cover every 20 gt and leaves manual mode alone', () => {
  const cells = [
    block('daylight_detector', 0, 0, { inverted: 'true', power: '0' }),
    block('white_concrete', 0, 1),
    block('daylight_detector', 1, 0, { inverted: 'false', power: '1' }),
    block('glass', 1, 1),
    block('sticky_piston', -2, 1, { facing: 'east', extended: 'false' }),
  ]
  const manual = new Circuit(cells),
    automatic = new Circuit(cells, [], { daylight: true })
  manual.step(20)
  automatic.step(19)
  assert.deepEqual([...manual.power.slice(0, 3)], [0, 0, 1])
  assert.deepEqual([...automatic.power.slice(0, 3)], [0, 0, 1])
  automatic.step()
  assert.deepEqual([...automatic.power.slice(0, 3)], [1, 0, 15])
})

test('noon light reaches around raised roofs, respects walls and refreshes after piston travel', () => {
  const sensor = block('daylight_detector', 0, 0, { power: '0' })
  const roof = []
  for (let x = -2; x <= 2; x++)
    for (let z = -2; z <= 2; z++) roof.push({ id: 'stone', pos: [x, 9, z], state: {} })
  const raised = new Circuit([sensor, ...roof], [], { daylight: true })
  raised.step(20)
  assert.equal(raised.power[0], 12)
  for (const [x, y, z] of [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ])
    roof.push({ id: 'stone', pos: [x, y, z], state: {} })
  const enclosed = new Circuit([sensor, ...roof], [], { daylight: true })
  enclosed.step(20)
  assert.equal(enclosed.power[0], 0)
  const move = new Circuit(
    [
      sensor,
      block('stone', 0, 3),
      block('piston', -1, 3, { facing: 'east', extended: 'false' }),
      block('lever', -2, 3, { powered: 'false' }),
    ],
    [],
    { daylight: true },
  )
  move.step(20)
  assert.equal(move.power[0], 14)
  move.input(3, 'toggle')
  move.step(20)
  assert.equal(move.power[0], 15)
})

test('seven priorities, cancellation, stable order and separate pending and due sets', () => {
  const q = new TickQueue()
  for (const [i, p] of [3, 2, 1, 0, -1, -2, -3, 0].entries()) q.add(10, i, 'sample', p)
  q.add(9, 7, 'rise', -3)
  assert.deepEqual([...q.take(9)], [])
  const due = q.take(10)
  assert.equal(due.next().value.i, 6)
  assert(!q.willTick(6) && q.willTick(7) && !q.has(7))
  q.add(12, 7, 'rise')
  assert.deepEqual(
    [...due].map((e) => e.i),
    [5, 4, 3, 7, 2, 1, 0],
  )
  assert.equal(q.size, 1)
  q.cancel(7)
  q.add(13, 7, 'fall')
  assert.deepEqual([...q.take(12)], [])
  assert.equal([...q.take(13)][0].action, 'fall')
})
test('six-way order and nested updates preserve repeated siblings', () => {
  // Cross-checked with Java HashSet iteration, including negative offsets.
  assert.deepEqual(dustCenters([0, 0, 0]), [6, 3, 1, 2, 0, 5, 4])
  assert.deepEqual(dustCenters([1, 0, 0]), [4, 1, 6, 2, 0, 5, 3])
  assert.deepEqual(
    neighborOrder.map((d) => directions[d]),
    ['west', 'east', 'down', 'up', 'north', 'south'],
  )
  const queue = new NeighborUpdates()
  for (const n of [0, 1, 2, 0]) queue.add(n)
  assert.equal(queue.next(), 0)
  queue.add(3)
  queue.add(4)
  assert.equal(queue.next(), 3)
  queue.add(5)
  assert.deepEqual(
    Array.from({ length: 6 }, () => queue.next()),
    [5, 4, 1, 2, 0, undefined],
  )
})
test('observers on a note block receive shape updates in Java 1.21.4 and 26.4 face order', () => {
  const cells = [block('note_block', 0, 0, { note: '0', powered: 'false' })]
  const faces = ['up', 'north', 'east', 'down', 'south', 'west']
  for (const face of faces) {
    const facing = directions[directions.indexOf(face) ^ 1]
    const pos = {
      up: [0, 1, 0],
      north: [0, 0, -1],
      east: [1, 0, 0],
      down: [0, -1, 0],
      south: [0, 0, 1],
      west: [-1, 0, 0],
    }[face]
    cells.push({ id: 'observer', pos, state: { facing, powered: 'false' } })
  }
  const sim = new Circuit(cells),
    order = []
  sim.onWrite = (i, from, to) => {
    if (sim.tick === 2 && to === 15) order.push(faces[i - 1])
  }
  sim.input(0, 'toggle')
  sim.step(2)
  assert.deepEqual(order, ['west', 'east', 'north', 'south', 'down', 'up'])
})
test('two observers reading the same note block repeat at 2, 6 and 10 gt in a feedback loop', () => {
  const note = (pos) => ({ id: 'note_block', pos, state: { note: '0', powered: 'false' } })
  const observer = (pos, facing) => ({ id: 'observer', pos, state: { facing, powered: 'false' } })
  const sim = new Circuit([
    note([4, 4, 4]),
    observer([4, 3, 4], 'up'),
    observer([4, 4, 3], 'south'),
    { id: 'white_concrete', pos: [4, 2, 4], state: {} },
    note([4, 2, 5]),
    observer([4, 3, 5], 'down'),
    { id: 'white_concrete', pos: [4, 4, 5], state: {} },
  ])
  const pulses = [[], [], []]
  sim.onWrite = (i, from, to) => {
    if (to === 15 && [1, 2, 5].includes(i)) pulses[[1, 2, 5].indexOf(i)].push(sim.tick)
  }
  sim.input(0, 'toggle')
  sim.step(10)
  assert.deepEqual(pulses, [
    [2, 6, 10],
    [2, 6, 10],
    [4, 8],
  ])
})
test('a QC piston and a directly powered one race for the same cell in contact order', () => {
  const blocks = [
    block('piston', 0, 1, { facing: 'east', extended: 'false' }),
    block('piston', 2, 1, { facing: 'west', extended: 'false' }),
    block('glass', -1, 1),
    block('oak_pressure_plate', -1, 2),
    block('stone', 3, 0),
    block('oak_pressure_plate', 3, 1),
  ]
  const bodies = [body([-0.5, 2, 0.5]), body([3.5, 1, 0.5], 1)]
  for (const first of [0, 1]) {
    const c = new Circuit(blocks, first ? [...bodies].reverse() : bodies)
    c.step()
    assert.equal(c.bud.get(0).signal, 1)
    assert.equal(c.bud.get(1).signal, 2)
    assert.equal(c.power[0] + c.power[1], 0)
    c.step()
    assert.equal(c.power[first], 15)
    assert.equal(c.power[1 - first], 0)
  }
})
test('diode feeding the next diode takes priority over a previously scheduled plain repeater', () => {
  const list = []
  for (const y of [0, 3]) {
    list.push(
      block('lever', 0, y, { powered: 'false' }),
      block('repeater', 1, y, { facing: 'west', powered: 'false', delay: '1' }),
    )
  }
  list.push(block('comparator', 2, 3, { facing: 'west', mode: 'compare', powered: 'false' }))
  const c = new Circuit(list),
    writes = []
  c.input(0, 'toggle')
  c.input(2, 'toggle')
  c.onWrite = (i, b, a) => writes.push([c.tick, i, a])
  c.step(4)
  assert.deepEqual(writes, [
    [2, 3, 15],
    [2, 1, 15],
    [4, 4, 15],
  ])
})
test('placing a second observer face to face starts a six-gt cycle (Java 26.4)', () => {
  const c = new Circuit([
    block('observer', 0, 0, { facing: 'east' }),
    block('observer', 1, 0, { facing: 'west' }),
  ])
  // Reproduce the single shape change seen by observer A when B is placed.
  const edges = []
  c.onWrite = (i, before, after) => {
    if (c.tick === 4) edges.push([i, after])
  }
  c.input(0, 'toggle')
  // The second rise is scheduled before the first fall. Both are off for two gt.
  const cycle = [
    [0, 0],
    [15, 0],
    [15, 0],
    [0, 15],
    [0, 15],
    [0, 0],
  ]
  for (let t = 0; t < 600; t++) {
    c.step()
    assert.deepEqual([...c.power], cycle[t % cycle.length])
  }
  assert.deepEqual(edges, [
    [1, 15],
    [0, 0],
  ])
})
for (const mode of ['side push', 'axial push', 'sticky pull']) {
  test(`moving a second observer face to face starts a four-gt cycle: ${mode}`, () => {
    const axial = mode === 'axial push',
      pull = mode === 'sticky pull'
    const cells = [
      block('observer', 0, 0, { facing: 'east', powered: 'false' }),
      block('observer', axial ? 2 : 1, axial ? 0 : pull ? 1 : -1, {
        facing: 'west',
        powered: 'false',
      }),
      block(pull ? 'sticky_piston' : 'piston', axial ? 3 : 1, axial ? 0 : pull ? -1 : -2, {
        facing: axial ? 'west' : 'up',
        extended: String(pull),
      }),
    ]
    if (!pull) cells.push(block('redstone_block', axial ? 4 : 1, axial ? 0 : -3))
    const c = new Circuit(cells)
    const edges = []
    c.onWrite = (i, before, after) => {
      if (i < 2 && c.tick <= 7) edges.push([c.tick, i, after])
    }
    c.input(2, 'update')
    for (let t = 1; t <= 600; t++) {
      c.step()
      assert.deepEqual(c.cells[1].pos, [1, 0, 0])
      const expected = t < 3 ? [0, 0] : (t - 3) % 4 < 2 ? [15, 0] : [0, 15]
      assert.deepEqual([...c.power.slice(0, 2)], expected, 'gt ' + t)
    }
    // The falling edge runs first, even when the level at tick end is the same
    // as the hand-placed pair one tick earlier.
    assert.deepEqual(edges, [
      [3, 0, 15],
      [5, 0, 0],
      [5, 1, 15],
      [7, 1, 0],
      [7, 0, 15],
    ])
  })
}
test('two co-scheduled observers in series reproduce the downstream second pulse', () => {
  const c = new Circuit([0, 1].map((x) => block('observer', x, 0, { facing: 'west' })))
  c.input(0, 'toggle')
  c.input(1, 'toggle')
  for (const levels of [
    [15, 15],
    [0, 0],
    [0, 15],
    [0, 0],
  ]) {
    c.step(2)
    assert.deepEqual([...c.power], levels)
  }
  assert.equal(c.frame().pending, 0)
})
test('fence arms collide only when connected and a rising piston supports the stand on each half step', () => {
  const stand = { ...body([0.5, 2, 0.5]), id: 'armor_stand', gravity: true }
  const c = new Circuit(
    [
      block('sticky_piston', 0, 1, { facing: 'up', extended: 'false' }),
      block('lever', 0, 0),
      block('repeater', -1, 1, { facing: 'west', delay: '1' }),
      block('lever', -2, 1),
    ],
    [stand],
  )
  c.input(3, 'toggle')
  c.step(2)
  assert.equal(c.frame().entities[0].pos[1], 2.51)
  c.step()
  assert.equal(c.frame().entities[0].pos[1], 3.01)
  c.step(3)
  assert.equal(c.power[0], 15)
  for (const south of ['true', 'false']) {
    const fence = block('oak_fence', 0, 0, { south })
    const t = new Circuit([fence], [{ ...body([-0.3, 1.2, 0.92]), velocity: [0.9, 0, 0] }])
    t.step()
    const pos = t.frame().entities[0].pos
    assert.equal(pos[0] < 0.4, south === 'true')
  }
  const driven = new Circuit([
    block('piston', -1, 0, { facing: 'east' }),
    block('lever', -2, 0),
    block('oak_fence', 0, 0),
  ])
  driven.input(1, 'toggle')
  driven.step()
  assert.deepEqual(driven.cells[2].pos, [1, 0, 0])
})
