import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './fixtures.mjs'
import { contactCases, contactRecord } from './contact-fixture.mjs'
import { decode } from '../src/litematic.ts'
import { network, nested } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
import { bodySpecs, entityLimit } from '../src/motion.ts'
import { Circuit } from '../src/simulator.ts'
import { traceTick } from '../src/micro-replay.ts'

const input = contactCases()
function load(input) {
  const f = fixture(input)
  const { parts } = decode(f.buffer, f.name)
  return {
    cells: describeCircuit(parts, network(parts)).cells,
    bodies: bodySpecs(parts.filter((p) => p.kind === 'entity')),
  }
}
const { cells, bodies } = load(input)
const options = contactRecord(cells)
const { actions } = options
const trace = (tick) => traceTick({ cells, bodies, actions, options, tick, deep: true }).events
const act = (sim, t) => {
  for (const a of actions) if (a.tick === t) sim.input(a.index, a.control, a.value)
}
const start = () => {
  const sim = new Circuit(cells, bodies)
  act(sim, 0)
  return sim
}
const coords = (e) => e.pos.join()
const get = (sim, name) => sim.world.bodies.get(input.labels.indexOf(name))

test('Java containers block direct and indirect extension but composters move and boxes drop', () => {
  const sim = start()
  const blocked = trace(0).filter((e) => e.detail.includes('容器不能被活塞推动'))
  assert.deepEqual(
    blocked.map(coords),
    [2, 5, 8, 11, 26].map((z) => '19,6,' + z),
  )
  assert.match(blocked.at(-1).detail, /chest \(21, 6, 26\)/)
  const at = (x, z) => sim.cells.find((c) => !c.hidden && coords(c) === [x, 6, z].join())
  sim.step(3)
  assert.deepEqual(
    [2, 5, 8, 11].map((z) => at(20, z).id),
    ['chest', 'hopper', 'furnace', 'crafter'],
  )
  assert.equal(at(20, 26).id, 'stone')
  assert.equal(at(21, 26).id, 'chest')
  assert.equal(at(21, 17).id, 'composter')
  assert.equal(at(21, 17).state.level, '3')
  assert.equal(at(21, 23).id, 'stone')
  assert.equal(at(20, 14).id, 'piston_head')
  assert.equal(
    [...sim.world.bodies.values()].filter((b) => b.item?.id === 'minecraft:shulker_box').length,
    2,
  )
  sim.step()
  act(sim, 4)
  sim.step(3)
  assert.equal(at(20, 17).id, 'composter')
  assert.equal(at(21, 23).id, 'stone')
  assert.equal(at(20, 14), undefined)
})

test('pre-placed colored shulker keeps slots and components when broken, never loses unknown data', () => {
  for (const legacy of [false, true]) {
    const lane = contactCases()
    lane.parts = lane.parts.filter((p) => p.pos[2] === 14 && p.pos[0] >= 18 && p.pos[0] <= 23)
    const box = lane.parts.find((p) => p.id === 'minecraft:shulker_box')
    box.id = 'minecraft:blue_shulker_box'
    box.nbt = {
      id: 'minecraft:shulker_box',
      Items: [
        {
          Slot: 13,
          id: 'minecraft:diamond',
          ...(legacy
            ? { Count: 7, tag: { test: 41 } }
            : { count: 7, components: { 'minecraft:custom_data': { test: 41 } } }),
        },
      ],
    }
    const run = () => {
      const { cells } = load(lane)
      const sim = new Circuit(cells)
      sim.input(
        cells.findIndex((c) => c.id === 'lever'),
        'toggle',
      )
      sim.step()
      return sim
    }
    const sim = run()
    const [drop] = sim.world.bodies.values()
    assert.equal(drop.item.id, box.id)
    const [item] = nested(drop.item)
    assert.equal(item.slot, 13)
    assert.equal(item.count, 7)
    assert.equal(
      legacy ? item.data.tag.test : item.data.components['minecraft:custom_data'].test,
      41,
    )
    box.nbt.CustomName = 'keep'
    const guarded = run()
    assert.equal(guarded.cells.find((c) => c.id === 'blue_shulker_box').stock.items[0].count, 7)
    assert.match(guarded.frame().changes.find((c) => c.piston).piston.reason, /附加数据/)
  }
})

test('two boxes on one slime assembly require two free drop slots before extension', () => {
  const block = (id, x, y, extra = {}) => ({ id, pos: [x, y, 0], state: {}, ...extra })
  const box = (y) =>
    block('shulker_box', 2, y, {
      fixed: true,
      storage: true,
      stock: { size: 27, items: [], readyAt: 0 },
      deployed: {
        id: 'minecraft:shulker_box',
        slot: 0,
        count: 1,
        data: { id: 'minecraft:shulker_box', count: 1 },
      },
    })
  const line = [
    block('piston', 0, 0, { state: { facing: 'east', extended: 'false' } }),
    block('lever', -1, 0, { state: { powered: 'false', face: 'floor' } }),
    block('slime_block', 1, 0),
    block('stone', 1, 1),
    box(0),
    box(1),
  ]
  for (const free of [1, 2]) {
    const occupied = Array.from({ length: entityLimit - free }, (_, index) => ({
      id: 'armor_stand',
      index,
      pos: [8, 2, 0],
      velocity: [0, 0, 0],
      gravity: false,
    }))
    const sim = new Circuit(line, occupied)
    sim.input(1, 'toggle')
    sim.step()
    assert.equal(sim.power[0], free === 2 ? 15 : 0)
    assert.equal(sim.cells.filter((c) => c.deployed).length, free === 2 ? 0 : 2)
    assert.equal(sim.world.bodies.size, free === 2 ? entityLimit : entityLimit - 1)
    assert.equal(sim.frame().totals.limited, free === 2 ? 0 : 1)
  }
})

test('moving tickers advance from the end of the line and retract base first', () => {
  for (const tick of [1, 2, 3, 5, 6, 7]) {
    const line = trace(tick).filter((e) => e.kind === 'ticker' && e.pos[2] === 38)
    assert.deepEqual(
      line.map((e) => e.pos[0]),
      tick < 4 ? [7, 6, 5, 4] : [3, 4],
    )
    assert.ok(line.every((e) => e.phase === 'TE'))
    assert.match(line[tick < 4 ? 3 : 0].detail, tick < 4 ? /活塞头/ : /收回底座/)
    assert.ok(
      line.every((e) =>
        e.detail.endsWith(['到位', '前半程', '后半程'][(tick < 4 ? tick : tick - 4) % 3]),
      ),
    )
  }
})

test('weighted plates preserve the first contact sample until NTE recheck, including TE pushes', () => {
  const sim = start()
  const values = () => options.probes.slice(0, 5).map((p) => sim.power[p.index])
  sim.step()
  assert.deepEqual(values(), [2, 1, 1, 2, 0])
  sim.step()
  assert.deepEqual(values(), [2, 1, 1, 2, 15])
  const te = trace(2).find((e) => e.detail.includes('首次采样') && coords(e) === '6,6,26')
  assert.equal(te.phase, 'TE')
  sim.step(8)
  assert.deepEqual(values(), [2, 1, 1, 2, 15])
  sim.step()
  assert.deepEqual(values(), [1, 1, 2, 2, 15])
})

test('piston sweep respects the contact gap, walls, honey, slime and shared axis limit', () => {
  const sim = start()
  sim.step()
  assert.equal(get(sim, 'push2').pos[0], 5.635)
  assert.equal(get(sim, 'push5').velocity[0], 1)
  assert.equal(get(sim, 'push8').pos[0], 5)
  assert.equal(get(sim, 'two-heads').pos[1], 7.51)
  sim.step()
  assert.equal(get(sim, 'push2').pos[0], 6.135)
  assert.ok(Math.abs(get(sim, 'push5').pos[0] - 6.635) < 1e-9)
  assert.equal(get(sim, 'push8').pos[0], 5.5)
  assert.equal(get(sim, 'push11').pos[0], 5.875)
  assert.equal(get(sim, 'two-heads').pos[1], 8.01)
})

test('the order of a rideable minecart and an armor stand affects their first push', () => {
  const first = trace(3).filter((e) => e.detail.includes('盔甲架与矿车推挤'))
  assert.deepEqual(
    first.map((e) => input.labels[e.index]),
    ['standWithCart0'],
  )
  assert.ok(
    trace(4).some(
      (e) => e.detail.includes('盔甲架与矿车推挤') && input.labels[e.index] === 'standWithCart1',
    ),
  )
  assert.ok(trace(1).some((e) => e.phase === 'E' && e.detail.includes('矿车间推挤')))
})
