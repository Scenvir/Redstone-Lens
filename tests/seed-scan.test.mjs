import test from 'node:test'
import assert from 'node:assert/strict'
import { Lens } from '../api/lens.mjs'
import { seedList } from '../src/seed-options.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { fixture, blastDemo, doorBench } from './fixtures.mjs'
import { Circuit } from '../src/simulator.ts'
import { sceneIcons } from '../src/assets.ts'

const block = (id, pos, state = {}) => ({ id, pos, state })
const item = (name, count = 1) => ({
  id: 'minecraft:' + name,
  slot: 0,
  count,
  data: { id: 'minecraft:' + name, count, Slot: 0 },
})

test('seed validation, 32-bit wrap and spread', () => {
  const config = { start: 4294967295, count: 3, stride: 1, tick: 0 }
  assert.deepEqual(seedList(config), [4294967295, 0, 1])
  assert.equal(new Set(seedList({ ...config, count: 512, stride: undefined })).size, 512)
  for (const change of [
    { start: -1 },
    { start: 4294967296 },
    { count: 0 },
    { count: 513 },
    { count: 2.1 },
    { tick: -1 },
    { stride: 0 },
    { goal: { mode: 'clear', from: [1, 1] } },
  ])
    assert.throws(() => seedList({ ...config, ...change }))
})
test('per-seed snapshots resume future inputs and leave the paused session and its seed untouched', async () => {
  const source = await Lens.from(doorBench(true), { seed: 73, noDrops: true })
  source.at(0, 1, 0).toggle()
  source.step(10)
  source.at(0, 1, 0).toggle()
  source.step(10)
  const base = await Lens.from(await source.serialize(), { tick: 0 })
  const opt = {
    start: 0,
    count: 4,
    tick: 20,
    goal: { mode: 'restore', from: [5, 1, 0], to: [0, 1, 0] },
  }
  const whole = base.scanSeeds(opt)
  assert.ok(whole.trials.every((t) => !t.differences))
  const stock = base.scanSeeds({ ...opt, goal: { mode: 'restore', from: [0, 1, 2] } })
  assert.ok(stock.trials.every((t) => t.differences === 1))
  const early = base.scanSeeds({ ...opt, tick: 7 })
  assert.ok(early.trials.every((t) => t.differences > 0))
  assert.equal(base.tick, 0)
  assert.equal(base.info().seed, 73)
  assert.equal(base.at(0, 1, 2).inventory.length, 0)
  base.at(0, 1, 0).toggle()
  const bytes = await early.replay(0)
  const branch = await Lens.from(bytes)
  assert.equal(branch.tick, 7)
  assert.equal(branch.info().noDrops, true)
  branch.step(13)
  assert.deepEqual(branch.at(0, 1, 2).inventory, source.at(0, 1, 2).inventory)
  assert.equal(branch.at(0, 1, 0).read().state.powered, 'false')
  await assert.rejects(early.replay(1), /不在本次/)
  const { record, source: raw } = await decodeRecording(bytes)
  await assert.rejects(encodeRecording('x', raw, { ...record, noDrops: 2 }))
})
test('crater frequencies count each impacted coordinate once per trial and reproduce individual saves', async () => {
  const s = await Lens.from(fixture(blastDemo()).buffer, { explosions: true, noDrops: true })
  s.at(5, 4, 6).toggle()
  const opts = {
    start: 0,
    count: 5,
    tick: 110,
    goal: { mode: 'clear', from: [16, 6, 12], to: [0, 0, 0] },
  }
  const report = s.scanSeeds(opts)
  const hits = new Map()
  for (const trial of report.trials) {
    const copy = await Lens.from(await report.replay(trial.seed))
    assert.equal(copy.tick, 110)
    assert.equal(copy.info().blasts.destroyed, trial.destroyed)
    assert.equal(copy.info().blasts.count, trial.blasts)
    assert.equal(copy.entities().length, 0)
    let occupied = 0
    for (const p of blastDemo().parts) {
      if (copy.at(...p.pos)) occupied++
      else if (p.pos.join() !== '6,4,6') hits.set(p.pos.join(), (hits.get(p.pos.join()) ?? 0) + 1)
    }
    assert.equal(occupied, trial.remaining)
    assert.equal(occupied, trial.differences)
  }
  assert.deepEqual(new Map(report.frequencies.map(({ pos, count }) => [pos.join(), count])), hits)
  assert.ok(report.frequencies.some((f) => f.count !== 5))
  assert.equal(s.tick, 0)
  assert.deepEqual(report.trials, s.scanSeeds(opts).trials)
})

test('noDrops keeps preexisting items, direct ejections and all destruction, including inventory and failed landing', async () => {
  const s = new Circuit(
    [
      block('tnt', [10, 0, 0]),
      {
        ...block('chest', [0, 0, 0]),
        storage: true,
        stock: { size: 27, readyAt: 0, items: [item('diamond', 30)] },
      },
      block('rail', [0, 1, 0]),
      block('oak_leaves', [1, 0, 0]),
    ],
    [],
    { explosions: true, noDrops: true },
  )
  s.world.spawn([12, 0, 0], [0, 0, 0], item('coal'))
  s.explode({ targets: () => [1, 3] }, [0, 0, 0])
  assert.equal(s.blasts.destroyed, 3)
  assert.deepEqual(
    s.entityReadings().map((e) => e.item.id),
    ['minecraft:coal'],
  )
  assert.equal(s.cells[1].stock.items.length, 0)
  assert.equal(s.frame().reviews, undefined)
  const fall = new Circuit(
    [block('sand', [0, 5, 0]), block('torch', [0, 0, 0]), block('stone', [0, -1, 0])],
    [],
    { refreshOnLoad: true, noDrops: true },
  )
  fall.step(2)
  assert.equal(fall.entityReadings()[0].block, 'sand')
  fall.step(20)
  assert.equal(fall.blockIndex([0, 5, 0]), -1)
  assert.deepEqual(fall.entityReadings(), [])
  const shot = new Circuit(
    [
      {
        ...block('dropper', [0, 1, 0], { facing: 'east', triggered: 'false' }),
        stock: { size: 9, readyAt: 0, items: [item('stone')] },
      },
      block('lever', [-1, 1, 0], { powered: 'false', face: 'floor' }),
    ],
    [],
    { noDrops: true },
  )
  shot.input(1, 'toggle')
  shot.step(5)
  assert.equal(shot.entityReadings()[0].item.id, 'minecraft:stone')
})
test('noDrops suppresses water, piston, and cart damage loot without cancelling the action', () => {
  const water = new Circuit([block('redstone_wire', [0, 0, 0]), block('water', [0, 1, 0])], [], {
    noDrops: true,
    waterFlow: { min: [0, 0, 0], max: [0, 1, 0] },
  })
  water.step(5)
  assert.equal(water.cells[water.blockIndex([0, 0, 0])].id, 'water')
  assert.equal(water.entityReadings().length, 0)
  const p = new Circuit(
    [
      block('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
      block('lever', [-1, 0, 0], { powered: 'false' }),
      block('redstone_torch', [1, 0, 0], { lit: 'true' }),
    ],
    [],
    { noDrops: true },
  )
  p.input(1, 'toggle')
  p.step(3)
  assert.equal(p.cells[2].hidden, true)
  assert.equal(p.entityReadings().length, 0)
  const cart = new Circuit(
    [
      block('lava_cauldron', [2, 6, 6]),
      block('powered_rail', [2, 6, 7], {
        shape: 'ascending_north',
        powered: 'false',
        waterlogged: 'true',
      }),
      block('chest', [2, 7, 7], { waterlogged: 'true', type: 'single', facing: 'north' }),
    ],
    [
      {
        index: 0,
        id: 'hopper_minecart',
        pos: [2.5, 7.98, 7.1775],
        velocity: [0, 0, 0],
        gravity: true,
        small: false,
        enabled: true,
        cargo: [item('iron_ingot', 64)],
      },
    ],
    { noDrops: true },
  )
  cart.step(2)
  assert.equal(cart.entityReadings().length, 0)
  assert.equal(cart.frame().totals.ejected, 0)
})
test('crushing a packed shulker box requires no free item slot with noDrops', () => {
  for (const transport of [true, false]) {
    const s = new Circuit(
      [
        block('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
        block('lever', [-1, 0, 0], { face: 'floor', powered: 'false' }),
        {
          ...block('shulker_box', [1, 0, 0]),
          storage: true,
          deployed: item('shulker_box'),
          stock: { items: [item('stone')], size: 27, readyAt: 0 },
        },
      ],
      [],
      { transport, noDrops: true },
    )
    if (s.world) while (s.world.freeSlots()) s.world.spawn([8, 0, 0], [0, 0, 0], item('coal'))
    s.input(1, 'toggle')
    s.step()
    assert.equal(s.cells[2].hidden, true)
    assert.deepEqual(s.cells[2].stock.items, [])
    assert.equal(s.power[0], 15)
    assert.ok(s.entityReadings().every((e) => e.item?.id === 'minecraft:coal'))
  }
})
test('resolve generated block drops from versioned loot tables before the first simulation frame', () => {
  const parts = [
    'redstone_wire',
    'stone',
    'gravel',
    'redstone_wall_torch',
    'blue_concrete_powder',
    'glass',
    'white_shulker_box',
  ].map((id) => ({ id: 'minecraft:' + id, kind: 'block', items: [] }))
  for (const version of [4189, 5136]) {
    const ids = sceneIcons(parts, true, version)
    for (const id of [
      'redstone',
      'cobblestone',
      'gravel',
      'flint',
      'redstone_torch',
      'blue_concrete_powder',
      'blue_concrete',
      'white_shulker_box',
    ])
      assert.ok(ids.has(id), id)
    assert.ok(!ids.has('glass'))
  }
  assert.equal(sceneIcons(parts, false, 5136).size, 0)
})
