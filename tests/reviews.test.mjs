import assert from 'node:assert/strict'
import test from 'node:test'
import { DebuggerCore } from '../src/tracing.ts'
import { Circuit } from '../src/simulator.ts'
import { assess } from '../src/compatibility.ts'

const stone = {
  id: 'minecraft:stone',
  count: 2,
  slot: 0,
  data: { id: 'minecraft:stone', count: 2, Slot: 0 },
}
const block = (id, x, state = {}) => ({ id, pos: [x, 1, 0], state })
const lever = block('lever', -1, { powered: 'false' })
const dropper = {
  ...block('dropper', 0, { facing: 'east', triggered: 'false' }),
  storage: true,
  stock: { size: 9, items: [stone], readyAt: 0 },
}
const toggle = { type: 'input', index: 0, control: 'toggle', value: 0, tick: 0 }
function testOutput(target, options = {}) {
  const core = new DebuggerCore()
  return core.request({
    type: 'load',
    cells: [lever, dropper, ...(target ? [target] : [])],
    options,
    replay: { actions: [toggle], tick: 4 },
  })
}
test('summary distinguishes unavailable operations from a full target and ordinary piston obstruction', () => {
  for (const [kind, target, options] of [
    ['stock', { ...block('chest', 1), storage: true }],
    ['physics', undefined, { physics: false }],
    ['transport', undefined, { transport: false }],
  ]) {
    const frame = testOutput(target, options)
    assert.deepEqual(frame.reviews, [
      { kind, count: 1, tick: 4, index: 1, pos: [0, 1, 0], id: 'dropper' },
    ])
    assert.equal(frame.totals?.limited ?? 0, 0)
  }
  const full = {
    ...block('chest', 1),
    storage: true,
    stock: { size: 1, items: [{ ...stone, count: 64 }], readyAt: 0 },
  }
  const normal = testOutput(full)
  assert.ok(normal.samples.at(-1).updates.some((u) => u.detail.includes('目标已满')))
  assert.equal(normal.reviews, undefined)
  const unknown = new DebuggerCore().request({
    type: 'load',
    cells: [lever, { ...dropper, stock: undefined }],
    replay: { actions: [toggle], tick: 4 },
  })
  assert.equal(unknown.reviews[0].kind, 'stock')
  const frame = new DebuggerCore().request({
    type: 'load',
    cells: [lever, block('piston', 0, { facing: 'east', extended: 'false' }), full],
    replay: { actions: [toggle], tick: 1 },
  })
  assert.ok(
    frame.samples.flatMap((s) => s.updates).some((e) => e.detail.includes('容器不能被活塞推动')),
  )
  assert.equal(frame.reviews, undefined)
})
test('jukebox rejects ordinary items and full-slot attempts without reporting a failed insertion', () => {
  const empty = block('jukebox', 1, { has_record: 'false' })
  const full = block('jukebox', 1, { has_record: 'true' })
  const disc = { id: 'minecraft:music_disc_cat', count: 1, slot: 0, data: {} }
  const disabled = { ...disc, data: { components: { '!minecraft:jukebox_playable': {} } } }
  const custom = {
    ...stone,
    data: { components: { 'minecraft:jukebox_playable': 'minecraft:cat' } },
  }
  const part = { ...empty, kind: 'block', id: 'minecraft:jukebox', items: [] }
  assert.deepEqual(assess([part], true, true).groups, [])
  const unknown = { ...disc, id: 'minecraft:music_disc_unlisted' }
  for (const [target, it, accepted, report] of [
    [empty, stone, false],
    [full, disc, false],
    [empty, disabled, false],
    [empty, disc, true],
    [empty, custom, true],
    [empty, unknown, false, true],
  ]) {
    for (const id of ['hopper', 'dropper']) {
      const source = { ...dropper, id, stock: { ...dropper.stock, items: [it] } }
      const sim = new Circuit([lever, source, target])
      if (id === 'dropper') sim.input(0, 'toggle')
      sim.step(id === 'dropper' ? 4 : 1)
      assert.equal(sim.cells[1].stock.items[0]?.count ?? 0, it.count - Number(accepted))
      if (accepted) assert.equal(sim.cells[2].analog, 2)
      assert.equal(sim.frame().reviews?.[0]?.id, report ? 'jukebox' : undefined)
    }
  }
  const source = {
    ...dropper,
    id: 'hopper',
    pos: [1, 0, 0],
    stock: { size: 5, items: [], readyAt: 0 },
  }
  const drop = {
    index: 0,
    id: 'item',
    pos: [1.5, 1.0625, 1.01],
    velocity: [0, 0, 0],
    gravity: false,
    small: false,
    item: stone,
  }
  for (const top of [empty, block('cauldron', 1)]) {
    const sim = new Circuit([source, top], [drop])
    sim.step()
    assert.equal(sim.cells[0].stock.items.length, top.id === 'jukebox' ? 0 : 1)
  }
})
test('one boundary event per body, incremental frames equal replay, reset clears previous reviews', () => {
  const core = new DebuggerCore()
  const load = {
    type: 'load',
    cells: [],
    bodies: [0, 1].map((index) => ({
      id: 'item',
      index,
      pos: [0.5 + index * 2, 0, 0.5],
      velocity: [0, -1, 0],
      gravity: true,
      small: false,
      item: stone,
    })),
  }
  assert.equal(core.request(load).reviews, undefined)
  const end = core.request({ type: 'step', count: 16 })
  assert.equal(end.reviews.length, 1)
  assert.equal(end.reviews[0].kind, 'outside')
  assert.equal(end.reviews[0].count, 2)
  assert.equal(end.reviews[0].id, 'minecraft:stone')
  assert.ok(end.reviews[0].pos[1] < -4)
  assert.deepEqual(core.request({ type: 'step', count: 12 }).reviews, end.reviews)
  assert.equal(core.request({ type: 'reset' }).reviews, undefined)
  const replay = (tick) => core.request({ ...load, replay: { tick, actions: [] } }).reviews
  assert.equal(replay(end.reviews[0].tick - 1), undefined)
  assert.deepEqual(replay(28), end.reviews)
})
