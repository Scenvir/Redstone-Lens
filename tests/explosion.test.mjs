import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Explosion } from '../src/explosion.ts'
import { BlastRandom } from '../src/random.ts'
import { Circuit } from '../src/simulator.ts'
import { MotionWorld } from '../src/motion.ts'
import { Lens } from '../api/lens.mjs'
import { blastDemo, fixture } from './fixtures.mjs'
test('TNT pauses in a frozen chunk, cancels a destroyed button tick and opens a water channel', () => {
  const cells = [
    block('tnt', [0, 0, 0]),
    block('lever', [-1, 0, 0], { powered: 'false' }),
    block('glass', [1, 0, 0]),
    block('water', [2, 0, 0], { level: '0' }),
    block('stone_button', [0, 0, 1], { powered: 'false', face: 'floor' }),
  ]
  for (let x = -3; x <= 3; x++)
    for (let z = -3; z <= 3; z++) cells.push(block('obsidian', [x, -1, z]))
  const sim = new Circuit(cells, [], {
    seed: 0,
    explosions: true,
    waterFlow: { min: [-1, 0, 0], max: [2, 0, 0] },
  })
  sim.input(1, 'toggle')
  sim.step(79)
  assert.equal(sim.entityReadings()[0].fuse, 1)
  sim.setChunks({ fixed: {} })
  sim.step(5)
  assert.equal(sim.blasts, undefined)
  sim.setChunks({})
  sim.input(4, 'pulse', 10)
  assert.ok(sim.scheduledTicks().block.some((t) => t.i === 4))
  sim.step()
  assert.equal(sim.blasts.last.tick, 85)
  assert.equal(sim.blockIndex([1, 0, 0]), -1)
  assert.equal(sim.power[4], 0)
  assert.equal(sim.cells[4].hidden, true)
  assert.equal(sim.scheduledTicks().block.length, 0)
  sim.step(5)
  assert.equal(sim.cells[sim.blockIndex([1, 0, 0])].state.level, '1')
})
test('TNT simulation is opt-in, chain and shield survive snapshot restore and .lens replay', async () => {
  const bytes = fixture(blastDemo()).buffer
  const timing = await Lens.from(bytes)
  timing.at(5, 4, 6).toggle()
  timing.step(80)
  assert.equal(timing.info().blasts, undefined)
  assert.equal(timing.find('tnt').length, 1)
  assert.equal(timing.find('dirt').length, 16 * 13 * 3)
  const run = await Lens.from(bytes, { explosions: true, seed: 0 })
  run.at(5, 4, 6).toggle()
  run.step(79)
  const before = run.snapshot()
  run.step()
  assert.equal(run.entities().find((e) => e.id === 'tnt').fuse, 12)
  assert.ok(run.entities().some((e) => e.item?.id === 'minecraft:dirt'))
  assert.ok(run.entities().every((e) => !e.item || e.item.count <= 16))
  assert.equal(run.info().blasts.chains, 1)
  assert.equal(run.info().blasts.last.tick, 80)
  const copy = await Lens.from(await run.serialize())
  assert.equal(copy.info().seed, 0)
  assert.equal(copy.info().explosions, true)
  assert.deepEqual(copy.entities(), run.entities())
  run.step(12)
  copy.step(12)
  const result = (sim) => [sim.info().blasts, sim.find('dirt').map((b) => b.pos)]
  assert.deepEqual(result(copy), result(run))
  assert.equal(run.info().blasts.last.tick, 92)
  assert.equal(run.info().blasts.count, 2)
  assert.equal(run.info().blasts.destroyed, 226) // incl. the lever detached by loss of support
  assert.deepEqual(copy.entities(), run.entities())
  assert.equal(run.find('glass').length, 15)
  run.restore(before)
  assert.equal(run.info().blasts, undefined)
  run.step(13)
  assert.deepEqual(result(copy), result(run))
  const branch = await Lens.from(await copy.serialize(), { seed: 123 })
  assert.notDeepEqual(result(branch), result(run))
  for (const seed of [-1, 0.5, '123', 4294967296]) await assert.rejects(Lens.from(bytes, { seed }))
})
test('seed selection controls slot choice, launch and composting, including seed zero', () => {
  const item = (id, slot = 0) => ({
    id: 'minecraft:' + id,
    count: 1,
    slot,
    data: { id: 'minecraft:' + id, count: 1, Slot: slot },
  })
  function trial(seed, compost) {
    const stock = {
      readyAt: 0,
      size: 9,
      items: compost ? [item('wheat_seeds')] : [item('stone'), item('diamond', 1)],
    }
    const cells = [
      block('lever', [-1, 0, 0], { powered: 'false' }),
      {
        ...block('dropper', [0, 0, 0], { facing: 'down', triggered: 'false' }),
        stock,
        storage: true,
      },
    ]
    if (compost) cells.push(block('composter', [0, -1, 0], { level: '1' }))
    const s = new Circuit(cells, [], { seed })
    s.input(0, 'toggle')
    s.step(4)
    return compost ? s.power[2] : [s.cells[1].stock.items[0].id, s.entityReadings()[0].velocity]
  }
  assert.deepEqual(trial(0), trial(0))
  assert.notEqual(trial(0)[0], trial(1000)[0])
  assert.notDeepEqual(trial(0)[1], trial(1000)[1])
  assert.notEqual(trial(0, true), trial(1000, true))
  assert.deepEqual(trial(undefined), trial(0x52f06d))
})
const file = (name) => readFileSync(new URL('./vanilla-blast/' + name, import.meta.url))
const block = (id, pos, state = {}) => ({ id, pos, state })

test('a pushed row primes from the coral end until the first unpowered TNT', () => {
  for (const gap of [0, 5, 10]) {
    const cells = [
      block('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
      block('lever', [-1, 0, 0], { face: 'floor', powered: 'false' }),
    ]
    for (let x = 1; x <= 10; x++) {
      cells.push(block('tnt', [x, 0, 0]))
      if (x !== gap) cells.push(block('redstone_block', [x, 1, 0]))
    }
    cells.push(
      block('dead_tube_coral_wall_fan', [11, 0, 0], { facing: 'west', waterlogged: 'false' }),
      block('glass', [12, 0, 0]),
    )
    const s = new Circuit(cells, [], { seed: 0, explosions: true, noDrops: true })
    const order = []
    s.onWrite = (i) => {
      if (s.cells[i].id === 'tnt') order.push(s.cells[i].pos[0])
    }
    s.input(1, 'toggle')
    s.step()
    assert.deepEqual(
      order,
      Array.from({ length: 10 - gap }, (_, i) => 10 - i),
    )
    assert.deepEqual(
      s.entityReadings().map((b) => b.fuse),
      order.map(() => 79),
    )
    for (let x = 2; x <= 11; x++) assert.equal(s.cells[s.blockIndex([x, 0, 0])].id, 'tnt')
  }
})

test('blast rays above a fence ignore the protruding collider but still hit blocks in their path', () => {
  // First impulse measured by both Java cores at the aligned pearl position.
  const pos = [35, 30.34888363844604, 40]
  const center = [35.82249999046326, 30.561250001192093, 40.82249999046326]
  for (const shield of [false, true]) {
    const cells = [block('nether_brick_fence', [35, 29, 40], { west: 'true', north: 'true' })]
    if (shield) cells.push(block('stone', [35, 30, 40]))
    const s = new Circuit(cells, [
      { index: 0, id: 'ender_pearl', pos, velocity: [0, 0, 0], small: false, gravity: true },
    ])
    s.world.impact(center)
    const b = s.entityReadings()[0]
    assert.equal(b.pearl.boosts, shield ? 0 : 1)
    for (const k of [0, 2]) {
      assert.ok(Math.abs(b.velocity[k] - (shield ? 0 : -0.6025948183895643)) < 1e-12)
    }
  }
})

function crater(k) {
  const cells = []
  for (let x = -7; x <= 7; x++)
    for (let y = -7; y <= 4; y++)
      for (let z = -7; z <= 7; z++) {
        let id = y < 0 ? (k === 0 ? 'stone' : k === 2 ? 'glass' : 'dirt') : null
        if (k === 3 && x === 1 && y >= -5) id = 'obsidian'
        if (k === 4 && y === 0 && x === 0 && z === 0) id = 'water'
        if (k === 5 && y === 0 && x === 1 && z === 0) id = 'tnt'
        if (k === 6 && x === 1 && y < 1) id = 'water'
        if (k === 7 && y < 0) id = (x + z + y) % 2 === 0 ? 'stone' : 'glass'
        if (k === 8 && y === 0 && x === 0 && z === 0) id = 'oak_slab'
        if (k === 9 && y === 0 && z === 0 && Math.abs(x) === 1) id = 'tnt'
        if (id) cells.push(block(id, [x, y, z], id === 'oak_slab' ? { waterlogged: 'true' } : {}))
      }
  return cells
}
function relay(version) {
  const cells = [
    block('tnt', [0, 0, 0]),
    block('lever', [-1, 0, 0], { powered: 'false' }),
    block('redstone_block', [2, 0, 0]),
    block('redstone_lamp', [3, 0, 0], { lit: 'true' }),
    block('glass', [1, 0, -1]),
    block('water', [2, 0, -1], { level: '0' }),
    block('obsidian', [3, 0, -1]),
  ]
  for (let x = 0; x <= 3; x++) cells.push(block('obsidian', [x, 0, -2]))
  for (let x = -6; x <= 6; x++)
    for (let z = -6; z <= 6; z++) cells.push(block('obsidian', [x, -1, z]))
  const sim = new Circuit(cells, [], {
    seed: 0,
    explosions: true,
    origin: [8, 60, 8],
    dataVersion: version,
    waterFlow: { min: [-6, -1, -6], max: [6, 5, 6] },
  })
  sim.step(5)
  sim.input(1, 'toggle')
  const t = sim.world.bodies.get(-1)
  t.velocity = [0, 0, 0]
  t.fuse = 1
  const rows = []
  for (let age = 0; age <= 10; age++) {
    sim.step()
    const water = sim.cells[sim.blockIndex([1, 0, -1])]
    rows.push(
      [
        age,
        sim.blockIndex([2, 0, 0]) < 0,
        sim.cells[3].hidden ? 'air' : sim.cells[3].state.lit,
        water?.state.level ?? -1,
      ].join(' '),
    )
  }
  return rows
}
for (const [v, version] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  test(
    'Java ' +
      v +
      ' a broken power source turns off a lamp at +4 gt and water enters the breach at +5 gt',
    () => {
      assert.deepEqual(relay(version), file('relay.tsv').toString().trim().split(/\r?\n/))
    },
  )
  test('Java ' + v + ' TNT motion, velocity, fuse and final explosion center through gt 80', () => {
    const rows = file(v + '-motion.tsv.gz')
    const samples = gunzipSync(rows)
      .toString()
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(' ').map(Number))
    for (let k = 0; k < 4; k++) {
      const cells = []
      for (let x = 0; x < 16; x++)
        for (let z = 0; z < 16; z++) {
          if (k !== 3) cells.push(block('stone', [x, 274, z]))
          if (k === 2 && x === 10)
            for (let y = 275; y < 287; y++) cells.push(block('stone', [x, y, z]))
        }
      const index = new Map(cells.map((c, i) => [c.pos.join(), i]))
      const world = new MotionWorld([], cells, (p) => index.get(p.join()) ?? -1)
      let center
      world.tnt = {
        random: new BlastRandom(1234567),
        drag: version === 4189 ? 0.98 : Math.fround(0.98),
        explode: (c) => (center = c),
      }
      world.prime([8, 275 + (k === 1 ? 7 : 0), 8])
      const b = world.bodies.get(-1)
      if (k === 2) b.velocity = [0.45, 0.15, 0.01]
      for (const [, tick, ...expected] of samples.filter(([j]) => j === k)) {
        if (tick) world.step()
        const got = [...b.pos, ...b.velocity, b.fuse]
        got.forEach((n, i) =>
          assert.ok(Math.abs(n - expected[i]) < 1e-10, [k, tick, i, n, expected[i]].join(' ')),
        )
        if (tick === 80) {
          assert.ok(Math.abs(center[1] - expected[7]) < 1e-10)
          assert.equal(world.bodies.size, 0)
        } else assert.equal(center, undefined)
      }
    }
  })
  test('Java ' + v + ' ten seeded craters including wet shields and short TNT fuses', () => {
    for (const line of file('craters.tsv').toString().trim().split(/\r?\n/)) {
      const [kind, seed, ...hits] = line.split(' '),
        k = Number(kind)
      const cells = crater(k),
        index = new Map(cells.map((c, i) => [c.pos.join(), i]))
      const ex = new Explosion(+seed, version)
      const ids = ex.targets(
        [0.5, 0.06125, 0.5],
        [8, 80 + 18 * k, 8],
        cells,
        (p) => index.get(p.join()) ?? -1,
        assert.fail,
      )
      assert.deepEqual(
        ids.map((i) => cells[i].pos.join()).sort(),
        hits.filter((h) => !h.startsWith('tnt=')).sort(),
        'crater ' + k,
      )
      const chains = []
      for (const i of ids)
        if (cells[i].id === 'tnt') {
          ex.random.double()
          chains.push('tnt=' + cells[i].pos[0] + ',' + (10 + ex.random.int(20)))
        }
      assert.deepEqual(
        chains,
        hits.filter((h) => h.startsWith('tnt=')),
        'chains ' + k,
      )
    }
  })
}
