import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Circuit } from '../src/simulator.ts'
import { fixture, sluice } from './fixtures.mjs'
import { Lens } from '../api/lens.mjs'

const block = (id, pos, state = {}) => ({ id, pos, state })
const source = (x, y = 0, z = 0) => block('water', [x, y, z], { level: '0' })
const lever = (pos) => block('lever', pos, { powered: 'false' })
const piston = (pos, facing = 'east') => block('piston', pos, { facing, extended: 'false' })
const flow = (cells, min = [0, 0, 0], max = [9, 0, 0]) =>
  new Circuit(cells, [], { waterFlow: { min, max } })
const get = (sim, x, y = 0, z = 0) => sim.cells[sim.blockIndex([x, y, z])]
const channel = (k) => {
  const cells = []
  for (let x = 0; x < 10; x++) {
    const hole =
      (k === 2 && x === 3) ||
      (k === 7 && [0, 7].includes(x)) ||
      (k === 8 && [1, 7].includes(x)) ||
      (k === 9 && x >= 3 && x <= 8)
    if (!hole) cells.push(block('stone', [x, -1, 0]))
    if (![3, 5, 6].includes(k) || x !== 3) cells.push(block('stone', [x, 0, -1]))
    cells.push(block('stone', [x, 0, 1]))
  }
  if (k < 5 || k >= 9) cells.push(source(0))
  if (k === 7 || k === 8) cells.push(source(4))
  if (k === 10 || k === 11)
    cells.push(block('rail', [1, 0, 0], { shape: 'east_west', waterlogged: 'false' }))
  if (k === 10) cells.push(source(2))
  if (k === 1) cells.push(source(2))
  if (k === 5) cells.push(source(3))
  if (k === 6) cells.push(block('stone', [3, 0, 0]))
  if ([3, 5, 6].includes(k)) cells.unshift(lever([3, 0, -2]), piston([3, 0, -1], 'south'))
  if (k === 4 || k >= 12) {
    const x = k === 12 ? 3 : 0
    const id = k === 4 ? 'minecraft:bucket' : 'minecraft:water_bucket'
    cells.unshift(lever([x, 2, 0]), {
      ...block('dispenser', [x, 1, 0], { facing: 'down', triggered: 'false' }),
      storage: true,
      stock: {
        items: [{ slot: 0, id, count: 1, data: { id, count: 1, Slot: 0 } }],
        size: 9,
        readyAt: 0,
      },
    })
  }
  return flow(cells, [0, -1, 0])
}
const observed = readFileSync(new URL('./vanilla-flow/flow.tsv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
for (const [k, name] of [
  'horizontal',
  'two sources',
  'falling',
  'piston gate',
  'source removal',
  'piston in water',
  'dry piston',
  'nearest drop',
  'equal drops',
  'waterfall and lower channel',
  'rail between two sources',
  'rail beside one source',
  'pour into flowing water and pick up',
  'pour into existing source and pick up',
].entries()) {
  test('Java 26.4 channel, every gt 1..105: ' + name, () => {
    const sim = channel(k)
    const expected = observed.filter((line) => line.startsWith(k + ' '))
    const changes = []
    let last
    for (let t = 1; t <= 105; t++) {
      if (k === 4 && t === 29) sim.input(0, 'toggle') // bucket fires on gt 32
      if ([3, 5, 6].includes(k) && (t === (k === 3 ? 23 : 2) || t === 43)) sim.input(0, 'toggle')
      if (k >= 12 && [23, 33, 43].includes(t)) sim.input(0, 'toggle')
      sim.step()
      const show = (x, y = 0) => {
        const c = get(sim, x, y)
        if (!c) return '.'
        if (c.id === 'rail') return c.state.waterlogged === 'true' ? 'R' : 'r'
        if (c.id === 'water') return c.state.level
        if (c.id === 'piston_head') return sim.movingPistons ? 'M' : 'H'
        return 'X'
      }
      let row = Array.from({ length: 10 }, (_, x) => show(x)).join('')
      if (k === 2) row += show(3, -1)
      if (k >= 7 && k <= 9) row += Array.from({ length: 10 }, (_, x) => show(x, -1)).join('')
      if (k === 4 || k >= 12) {
        const item = sim.cells[1].stock.items[0]?.id
        row += item === 'minecraft:bucket' ? 'b' : item === 'minecraft:water_bucket' ? 'W' : '-'
      }
      if (last !== row) changes.push([k, t, row].join(' '))
      last = row
    }
    assert.deepEqual(changes, expected)
    assert.equal(sim.pending, 0)
    if (k === 4) assert.equal(sim.cells[1].stock.items[0].id, 'minecraft:water_bucket')
  })
}
test('terminal fluids displace only on a successful push, without counting toward twelve', () => {
  const make = (...cells) => new Circuit([lever([-1, 0, 0]), piston([0, 0, 0]), ...cells])
  for (const id of ['water', 'lava', 'bubble_column']) {
    const s = make(
      ...Array.from({ length: 12 }, (_, n) => block('blue_ice', [n + 1, 0, 0])),
      block(id, [13, 0, 0]),
    )
    s.input(0, 'toggle')
    s.step(3)
    assert.equal(get(s, 13).id, 'blue_ice')
    assert.ok(s.cells[14].hidden)
  }
  const blocked = make(
    block('slime_block', [1, 0, 0]),
    source(2),
    block('stone', [1, 0, 1]),
    block('obsidian', [2, 0, 1]),
  )
  blocked.input(0, 'toggle')
  blocked.step(3)
  assert.equal(get(blocked, 2).id, 'water')
  assert.equal(blocked.power[1], 0)
})
test('nearest drop wins, equal choices split, observer sees the new water two gt later', () => {
  for (const split of [false, true]) {
    const cells = [source(4), block('observer', [5, 1, 0], { facing: 'down', powered: 'false' })]
    for (let x = 0; x <= 9; x++)
      if (x !== 7 && x !== (split ? 1 : 0)) cells.push(block('glass', [x, -1, 0]))
    const s = flow(cells, [0, -1, 0])
    s.step(5)
    assert.equal(get(s, 5)?.state.level, '1')
    assert.equal(get(s, 3)?.state.level, split ? '1' : undefined)
    assert.equal(s.power[1], 0)
    s.step(2)
    assert.equal(s.power[1], 15)
    s.step(2)
    assert.equal(s.power[1], 0)
  }
})
test('fluid ticks pause in non-ticking chunks and do not catch up in a single gt', () => {
  const sim = flow([source(0)])
  sim.setChunks({ fixed: {} })
  sim.step(20)
  assert.equal(get(sim, 1), undefined)
  assert.equal(sim.scheduledTicks().fluid[0].due, 5)
  sim.setChunks({})
  sim.step()
  assert.equal(get(sim, 1).state.level, '1')
  assert.equal(get(sim, 2), undefined)
  sim.step(5)
  assert.equal(get(sim, 2).state.level, '2')
})
test('large bounding boxes keep a bounded pool and report skipped water when full', () => {
  const cells = Array.from({ length: 8194 }, (_, i) => source(i * 2))
  const sim = flow(cells, [0, 0, 0], [1_000_000, 0, 0])
  assert.equal(sim.cells.length, cells.length + 8192)
  sim.step(5)
  const review = sim.frame().reviews.find((r) => r.kind === 'flowLimit')
  assert.ok(review.count > 0)
  assert.equal(review.tick, 5)
  assert.equal(get(sim, 1).state.level, '0')
  assert.equal(get(sim, 8192 * 2 + 1), undefined)
})
test('API opt-in, snapshot and .lens round trip keep the water index and pending fluid ticks', async () => {
  const bytes = fixture(sluice()).buffer
  const dry = await Lens.from(bytes)
  dry.step(30)
  assert.equal(dry.find('water').length, 1)
  const live = await Lens.from(bytes, { waterFlow: true })
  live.step(22)
  const saved = live.snapshot()
  const gate = live.at(4, 1, 0)
  const before = live.at(4, 1, 2).index
  gate.toggle()
  live.step(4)
  assert.equal(live.at(5, 1, 2), undefined)
  const copy = await Lens.from(await live.serialize())
  assert.equal(copy.info().waterFlow, true)
  assert.deepEqual(copy.scheduledTicks(), live.scheduledTicks())
  copy.at(4, 1, 0).toggle()
  copy.step(6)
  assert.equal(copy.at(4, 1, 2).index, before)
  live.restore(saved)
  assert.equal(live.at(4, 1, 2).index, before)
  assert.equal(live.at(5, 1, 2).state.level, '4')
})
