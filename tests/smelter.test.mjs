import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { MotionWorld } from '../src/motion.ts'
import { capacity } from '../src/inspection.ts'

const cell = (id, pos, state = {}) => ({ id, pos, state })
function stack(id, count, slot, max) {
  id = 'minecraft:' + id
  const data = { id, count, Slot: slot }
  if (max) data.components = { 'minecraft:max_stack_size': max }
  return { id, count, slot, data }
}
function store(id, pos, items, state = {}, size = 5) {
  return { ...cell(id, pos, state), storage: true, analog: 0, stock: { items, size, readyAt: 0 } }
}
function drop(index, x, speed = 0) {
  return {
    id: 'item',
    index,
    pos: [x, 0.375, 0.5],
    velocity: [speed, 0, 0],
    small: false,
    gravity: false,
    item: stack('white_carpet', 1, 0),
  }
}

test('a crossing item checks its neighbor before that neighbor moves away', () => {
  for (const noMerge of [true, false]) {
    const sim = new Circuit(
      [cell('stone', [0, -1, 0])],
      [drop(0, 0.45, 0.35), { ...drop(1, 1.1, 0.6), noMerge }],
    )
    sim.step()
    assert.equal(sim.entityReadings().length, 2)
    // After the first item moves on gt 2, the separation falls below 0.75.
    // At the end of the tick the second would already be out of reach.
    sim.step()
    const items = sim.entityReadings()
    assert.equal(items.length, noMerge ? 2 : 1)
    const second = items.find((item) => item.index === 1)
    assert.equal(second.item.count, noMerge ? 1 : 2)
    assert.ok(second.pos[0] > 2)
  }
})

test('an item escapes north on a tie using its own seeded impulse', () => {
  function escape(x, seed) {
    const sim = new Circuit(
      [cell('stone', [0, 0, 0]), cell('stone', [4, 0, 0])],
      [drop(0, x), drop(1, 4.5)],
      { seed },
    )
    sim.step()
    return sim.entityReadings().find((item) => item.index === 1).pos
  }
  const one = escape(1.5, 7)
  assert.deepEqual(one, escape(0.5, 7))
  assert.notDeepEqual(one, escape(0.5, 8))
  assert.equal(one[1], 0.375)
  assert.ok(one[2] > 0.19 && one[2] < 0.41)
})

test('a full furnace side permits top input, then refills on its own ignition tick', () => {
  const oven = store('furnace', [0, 0, 0], [stack('white_carpet', 64, 1)], { lit: 'false' }, 3)
  oven.stock.furnace = { burn: 0, progress: 0, duration: 200 }
  const input = store('hopper', [0, 1, 0], [stack('sand', 1, 0)], { facing: 'down' })
  const fuel = store('hopper', [-1, 0, 0], [stack('white_carpet', 3, 0)], { facing: 'east' })
  const sim = new Circuit([input, oven, fuel])
  sim.step()
  assert.equal(sim.cells[1].state.lit, 'true')
  assert.deepEqual(
    sim.cells[1].stock.items.map(({ count }) => count),
    [1, 64],
  )
  assert.equal(sim.cells[2].stock.items[0].count, 2)
  sim.step(199)
  assert.equal(sim.cells[1].stock.items.find(({ slot }) => slot === 2).id, 'minecraft:glass')
  assert.equal(sim.cells[2].stock.items.length, 0)
})

test('a hopper can push then pull with custom stack limits and no stale full flag', () => {
  const paper = (count, slot = 0) => stack('paper', count, slot, 2)
  assert.deepEqual(
    [stack('paper', 1, 0), paper(1), stack('paper', 1, 0)].map(capacity),
    [64, 2, 64],
  )
  const full = Array.from({ length: 5 }, (_, slot) => paper(2, slot))
  const sim = new Circuit([
    store('hopper', [0, 0, 0], full, { facing: 'east' }),
    store('barrel', [1, 0, 0], [], {}, 27),
    store('barrel', [0, 1, 0], [paper(2)], {}, 27),
  ])
  sim.step()
  assert.deepEqual(
    sim.cells[0].stock.items.map(({ count }) => count),
    [2, 2, 2, 2, 2],
  )
  assert.equal(sim.cells[1].stock.items[0].count, 1)
  assert.equal(sim.cells[2].stock.items[0].count, 1)
  sim.step(8)
  assert.equal(sim.cells[1].stock.items[0].count, 2)
  assert.equal(sim.cells[2].stock.items.length, 0)
  assert.equal(sim.frame().totals.moved, 4)
})

// The two strokes use different mechanics. The first overwrites the
// trapdoor with a pushed slime block, the return with the extending head.
function duplicator(id = 'dead_bubble_coral_fan') {
  const cells = [
    cell('lever', [-1, 5, 0], { powered: 'false' }),
    cell('lever', [5, 0, 0], { powered: 'false' }),
    cell('piston', [0, 5, 0], { facing: 'east', extended: 'false' }),
    cell('piston', [4, 0, 0], { facing: 'west', extended: 'false' }),
    cell('iron_trapdoor', [2, 0, 0], {
      facing: 'east',
      half: 'top',
      open: 'false',
      powered: 'false',
    }),
    cell(id, [2, 1, 0], { waterlogged: 'false' }),
  ]
  for (let y = 0; y <= 5; y++) cells.push(cell('slime_block', [1, y, 0]))
  for (let y = 2; y <= 5; y++) cells.push(cell('white_carpet', [2, y, 0]))
  return cells
}
test('four carpets shed per stroke when temporary support breaks floor coral', () => {
  for (const [support, noDrops, expected] of [
    ['dead_bubble_coral_fan', false, 4],
    ['dead_bubble_coral_fan', true, 0],
    ['stone', false, 0],
  ]) {
    const sim = new Circuit(duplicator(support), [], { noDrops })
    const counts = () =>
      sim
        .entityReadings()
        .reduce((n, b) => n + (b.item?.id === 'minecraft:white_carpet' ? b.item.count : 0), 0)
    const carpets = () =>
      sim.cells.filter((c) => c.id === 'white_carpet' && !c.hidden).map((c) => c.pos[0])
    sim.input(0, 'toggle')
    sim.step()
    assert.equal(counts(), expected)
    assert.deepEqual(carpets(), [3, 3, 3, 3])
    sim.input(0, 'toggle')
    sim.step(2)
    sim.input(1, 'toggle')
    sim.step()
    assert.equal(counts(), 2 * expected)
    assert.deepEqual(carpets(), [2, 2, 2, 2])
  }
})

test('waterlogged leaves above shallow water let a dropped item float over the following slab', () => {
  for (const wet of [false, true]) {
    const cells = [
      cell('water', [0, 0, 0], { level: '4' }),
      cell('water', [1, 0, 0], { level: '3' }),
      cell('oak_leaves', [0, 1, 0], { waterlogged: String(wet) }),
      cell('smooth_stone_slab', [-1, 0, 0], { type: 'bottom' }),
      cell('blue_ice', [0, -1, 0]),
    ]
    const world = new MotionWorld(
      [
        {
          index: 0,
          id: 'item',
          pos: [0.15, 0.1, 0.5],
          velocity: [0, 0, 0],
          gravity: true,
          small: false,
        },
      ],
      cells,
      (p) => cells.findIndex((c) => c.pos.join() === p.join()),
    )
    for (let t = 0; t < 68; t++) world.step()
    assert.equal(world.entityReadings()[0].pos[0] < 0, wet)
  }
})
