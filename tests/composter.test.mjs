import assert from 'node:assert/strict'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { describeCircuit } from '../src/circuit.ts'
import { assess } from '../src/compatibility.ts'
import { compostLayers } from '../src/composter.ts'
import { network } from '../src/inspection.ts'
import { inventory } from '../src/litematic.ts'

const block = (id, pos, state = {}, Items) => {
  const nbt = Items && { Items }
  return { kind: 'block', id: 'minecraft:' + id, pos, state, nbt, items: inventory(nbt) }
}
const item = (name, count = 1, Slot = 0) => ({ id: 'minecraft:' + name, count, Slot })
const bin = (level = 0) => block('composter', [0, 0, 0], { level: String(level) })
const hopper = (y, items = []) =>
  block('hopper', [0, y, 0], { facing: 'down', enabled: 'true' }, items)
const cells = (parts) => describeCircuit(parts, network(parts)).cells
const comparator = (x = 1) =>
  block('comparator', [x, 0, 0], { facing: 'west', powered: 'false', mode: 'compare' })

// Isolated Java 26.4, comparator installed before the bin. Each row gives
// gt, level, input count, output count (-1 = absent), comparator output.
// Only changes are stored. Check all 30 ticks including the silent intervals.
// prettier-ignore
const reference = [
  [[1,0,1,-1,0],[4,1,0,-1,0],[6,1,0,-1,1]],
  [[1,0,1,-1,0]],
  [[1,0,1,-1,0]],
  [[1,0,1,-1,0]],
  [[1,6,1,-1,0],[2,6,1,-1,6],[4,7,0,-1,6],[6,7,0,-1,7],[24,8,0,-1,7],[26,8,0,-1,8]],
  [[1,6,1,0,0],[2,6,1,0,6],[4,7,0,0,6],[6,7,0,0,7],[24,0,0,1,7],[26,0,0,1,0]],
  [[1,7,-1,-1,0],[2,7,-1,-1,7],[20,8,-1,-1,7],[22,8,-1,-1,8]],
  [[1,0,-1,1,0]],
  [[1,1,0,-1,0],[3,1,0,-1,1]],
  [[1,7,0,0,0],[2,7,0,0,7],[21,0,0,1,7],[23,0,0,1,0]],
]

function rig(k) {
  const parts = [bin([0, 0, 0, 0, 6, 6, 7, 8, 0, 6][k]), comparator(), block('stone', [1, -1, 0])]
  const output = [5, 7, 9].includes(k) ? parts.push(hopper(-1)) - 1 : -1
  let input = -1
  if (k !== 6 && k !== 7) {
    const items = [item(k === 3 ? 'stone' : k === 0 || k === 8 ? 'wheat_seeds' : 'pumpkin_pie')]
    const pos = k === 1 ? [-1, 0, 0] : k === 2 ? [0, -1, 0] : [0, 1, 0]
    input =
      parts.push(
        k >= 8
          ? hopper(1, items)
          : block(
              'dropper',
              pos,
              { facing: k === 1 ? 'east' : k === 2 ? 'up' : 'down', triggered: 'false' },
              items,
            ),
      ) - 1
    if (k < 8) parts.push(block('lever', [pos[0], pos[1], -1], { powered: 'false' }))
  }
  const sim = new Circuit(cells(parts))
  if (input >= 0 && k < 8) sim.input(input + 1, 'toggle')
  const count = (i) => (i < 0 ? -1 : (sim.cells[i].stock.items[0]?.count ?? 0))
  return {
    sim,
    read: () => [Number(sim.cells[0].state.level), count(input), count(output), sim.power[1]],
  }
}

test('26.4 composting through droppers and hoppers, every gt for ten circuits', () => {
  for (const [k, rows] of reference.entries()) {
    const { sim, read } = rig(k)
    for (let tick = 1; tick <= 30; tick++) {
      sim.step()
      const expected = rows.findLast((r) => r[0] <= tick).slice(1)
      assert.deepEqual(read(), expected, 'case ' + k + ' at ' + tick)
      assert.equal(sim.cells[0].analog, expected[0])
      assert.equal(sim.power[0], expected[0])
    }
    assert.equal(sim.frame().reviews, undefined)
    if ([5, 7, 9].includes(k)) assert.equal(sim.cells[3].stock.items[0].id, 'minecraft:bone_meal')
  }
})

test('a mature bin and same-tick extraction retain both probe edges and replay identically', () => {
  const parts = [bin(6), hopper(1, [item('pumpkin_pie')]), hopper(-1)]
  assert.deepEqual(assess(parts, true, true).groups, [])
  const init = {
    type: 'load',
    cells: cells(parts),
    probes: [{ index: 0, slot: 0, trigger: 'equal', target: 8 }],
  }
  const core = new DebuggerCore()
  const next = { type: 'next', actions: [] }
  core.request(init)
  const feed = core.request({ ...init, replay: { tick: 0, actions: [], nextEvent: true } })
  assert.equal(feed.tick, 1)
  assert.equal(feed.pending, 1)
  const ripe = core.request(next)
  assert.equal(ripe.tick, 21)
  assert.equal(ripe.hit.after, 8)
  const sample = ripe.samples.at(-1)
  assert.equal(sample.values[0], 0)
  assert.equal(sample.previousEvent, 1)
  assert.deepEqual(
    sample.updates.filter((u) => u.index === 0).map((u) => [u.phase, u.before, u.after]),
    [
      ['NTE', 7, 8],
      ['TE', 8, 0],
    ],
  )
  assert.deepEqual(
    core.request({ ...init, replay: { tick: 21, actions: [] } }).samples.at(-1),
    sample,
  )
})

test('a full hopper cannot empty a mature bin and a bin prevents suction through it', () => {
  const full = Array.from({ length: 5 }, (_, i) => item('stone', 64, i))
  const sim = new Circuit(cells([bin(8), hopper(-1, full)]))
  sim.step(22)
  assert.equal(sim.power[0], 8)
  assert.equal(sim.frame().totals.moved, 0)
  for (const blocked of [false, true]) {
    const drop = {
      index: 0,
      id: 'item',
      item: { ...item('cake'), slot: 0, data: item('cake') },
      pos: [0.5, 0.25, 0.5],
      velocity: [0, 0, 0],
      gravity: false,
      small: false,
    }
    const suction = new Circuit(cells(blocked ? [hopper(-1), bin()] : [hopper(-1)]), [drop])
    suction.step()
    assert.equal(suction.cells[0].stock.items.length, blocked ? 0 : 1)
  }
  const cart = {
    id: 'hopper_minecart',
    index: 0,
    pos: [0.5, -1, 0.5],
    velocity: [0, 0, 0],
    cargo: [],
    gravity: false,
  }
  const rail = block('rail', [0, -1, 0], { shape: 'east_west' })
  const mobile = new Circuit(cells([bin(8), rail]), [cart])
  mobile.step()
  assert.equal(mobile.power[0], 0)
  assert.equal(mobile.entityReadings()[0].cargo[0].id, 'minecraft:bone_meal')
})

test('level updates reach observers and through-block comparators without powering dust', () => {
  const sim = new Circuit(
    cells([
      bin(),
      hopper(1, [item('wheat_seeds')]),
      block('stone', [1, 0, 0]),
      comparator(2),
      block('observer', [-1, 0, 0], { facing: 'east', powered: 'false' }),
      block('redstone_wire', [0, 0, 1], { power: '0' }),
    ]),
  )
  sim.step(3)
  assert.deepEqual([...sim.power], [1, 0, 0, 1, 15, 0])
})

test('paused chunks keep overdue fermentation, and moving a level-seven bin restarts it on landing', () => {
  const paused = new Circuit(cells([bin(7)]), [], { chunks: { fixed: {} } })
  paused.step(25)
  assert.equal(paused.power[0], 7)
  paused.setChunks({})
  paused.step()
  assert.equal(paused.power[0], 8)
  const sim = new Circuit(
    cells([
      bin(7),
      block('piston', [-1, 0, 0], { facing: 'east', extended: 'false' }),
      block('lever', [-2, 0, 0], { powered: 'false' }),
    ]),
  )
  sim.input(2, 'toggle')
  sim.step(3)
  assert.deepEqual(sim.cells[0].pos, [1, 0, 0])
  assert.deepEqual(
    sim.scheduledTicks().block.map((e) => [e.action, e.due]),
    [['compost', 23]],
  )
  sim.step(20)
  assert.equal(sim.power[0], 8)
})

test('known chances, rejected items, failed rolls, disabled components and custom rules', () => {
  for (const [name, p] of [
    ['wheat_seeds', 0.3],
    ['short_dry_grass', 0.3],
    ['tall_dry_grass', 0.3],
    ['sugar_cane', 0.5],
    ['apple', 0.65],
    ['bread', 0.85],
    ['cake', 1],
  ]) {
    const it = { id: 'minecraft:' + name, data: {} }
    assert.equal(
      compostLayers(it, 0, () => 0.999),
      1,
    )
    assert.equal(
      compostLayers(it, 1, () => p - 0.001),
      1,
    )
    if (p < 1)
      assert.equal(
        compostLayers(it, 1, () => p),
        0,
      )
  }
  const disabled = { ...item('cake'), components: { '!minecraft:compostable': {} } }
  const unknown = {
    ...item('apple'),
    components: { 'minecraft:compostable': { layers: 'custom:unknown' } },
  }
  for (const [it, review] of [
    [disabled, false],
    [unknown, true],
  ]) {
    const run = new Circuit(cells([bin(2), hopper(1, [it])]))
    run.step()
    assert.equal(run.cells[1].stock.items.length, 1)
    assert.equal(!!run.frame().reviews, review)
  }
  const uncertain = new Circuit(cells([bin(2), hopper(1, [unknown, item('cake', 1, 1)])]))
  uncertain.step()
  assert.equal(uncertain.cells[1].stock.items.length, 2)
  assert.equal(uncertain.power[0], 2)
  const sim = new Circuit(cells([bin(1), hopper(1, [item('stone'), item('wheat_seeds', 4, 1)])]))
  sim.step(25)
  assert.deepEqual(
    sim.cells[1].stock.items.map((it) => it.id),
    ['minecraft:stone'],
  )
  assert.equal(sim.frame().totals.moved, 4)
  assert.ok(sim.power[0] < 5)
})
