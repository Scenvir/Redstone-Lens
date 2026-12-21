import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { rules } from '../src/compatibility.ts'
import { Lens } from '../api/lens.mjs'
import { fixture } from './fixtures.mjs'
import { DebuggerCore } from '../src/tracing.ts'

const block = (id, x, y, z = 8, state = {}) => ({ id, pos: [x, y, z], state })
const rows = (v, name) =>
  readFileSync(new URL('./vanilla-gravity/' + v + '-' + name + '.tsv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.replaceAll('Block{minecraft:', '').replaceAll('}', '').split(' '))
function close(actual, expected, message) {
  assert.equal(actual.length, expected.length, message)
  actual.forEach((n, i) =>
    assert.ok(
      Math.abs(n - Number(expected[i])) <= 1e-10,
      message + ' axis ' + i + ': ' + n + ' vs ' + expected[i],
    ),
  )
}
test('saved floating sand stays put until notified; support is checked again at the deadline', () => {
  const initial = [block('sand', 0, 5), block('stone', 0, -1)]
  const s = new Circuit(initial)
  s.step(10)
  assert.equal(s.entityReadings().length, 0)
  s.input(0, 'update')
  assert.equal(s.scheduledTicks().block[0].due, 12)
  s.setChunks({ fixed: {} })
  s.step(3)
  assert.equal(s.blockIndex([0, 5, 8]), 0)
  s.setChunks({})
  s.step()
  assert.equal(s.entityReadings()[0].block, 'sand')
  s.step(20)
  assert.equal(s.blockIndex([0, 0, 8]), 0)
  const disabled = new Circuit(initial, [], { physics: false, refreshOnLoad: true })
  disabled.step(24)
  assert.equal(disabled.blockIndex([0, 5, 8]), 0)
  const restored = new Circuit([...initial, block('stone', 0, 4)], [], { refreshOnLoad: true })
  restored.removeBlock(2, 'remove')
  restored.relocate([2], () => {
    restored.cells[2].hidden = false
  })
  restored.step(4)
  assert.equal(restored.blockIndex([0, 5, 8]), 0)
})
test('landing and launch are events, intermediate free flight is not', () => {
  const core = new DebuggerCore()
  const init = {
    type: 'load',
    cells: [block('gravel', 0, 5), block('stone', 0, -1)],
    probes: [],
    options: { refreshOnLoad: true },
  }
  core.request(init)
  const first = core.request({ type: 'next', actions: [] })
  assert.equal(first.tick, 2)
  assert.equal(first.entities[0].block, 'gravel')
  const landing = new DebuggerCore().request({
    ...init,
    replay: { tick: 2, actions: [], nextEvent: true },
  })
  assert.equal(landing.tick, 18)
  assert.equal(landing.samples.at(-1).previousEvent, 2)
  assert.equal(landing.entities[0].removed, true)
})
test('pushed sand waits until piston arrival, then falls; breaking its support by TNT schedules a fall', () => {
  const s = new Circuit([
    block('sand', 1, 4),
    block('stone', 1, 3),
    block('stone', 2, -1),
    block('piston', 0, 4, 8, { facing: 'east', extended: 'false' }),
    block('lever', -1, 4, 8, { powered: 'false' }),
  ])
  s.input(4, 'toggle')
  s.step(3)
  assert.equal(s.scheduledTicks().block.find((e) => e.action === 'gravity').due, 5)
  s.step(2)
  assert.equal(s.entityReadings()[0].block, 'sand')
  s.step(22)
  assert.equal(s.blockIndex([2, 0, 8]), 0)
  const blast = new Circuit([block('sand', 1, 3), block('glass', 1, 2), block('tnt', 0, 0)], [], {
    explosions: true,
  })
  blast.explode({ targets: () => [1] }, [0.5, 1, 8.5])
  blast.step(2)
  assert.equal(blast.entityReadings()[0].block, 'sand')
})
test('powder falls through air, hardens in water and restores its original identity after rewind', async () => {
  const parts = [block('red_concrete_powder', 0, 5, 0), block('water', 0, 0, 0, { level: '0' })]
  const file = fixture({
    name: 'gravity',
    max: [0, 5, 0],
    parts: parts.map((c) => ({ ...c, kind: 'block', id: 'minecraft:' + c.id })),
  })
  const s = await Lens.from(file.buffer)
  s.at(0, 5, 0).input('update')
  s.step(5)
  const before = s.snapshot()
  const copy = await Lens.from(await s.serialize())
  assert.deepEqual(s.entities(), copy.entities())
  const index = s.entities()[0].index
  assert.equal(copy.entities()[0].block, 'red_concrete_powder')
  s.step(15)
  assert.equal(s.at(0, 0, 0).id, 'red_concrete')
  assert.equal(s.entities().length, 0)
  s.restore(before)
  assert.equal(s.entities()[0].index, index)
  assert.equal(s.at(0, 0, 0).id, 'water')
  s.step(15)
  copy.step(15)
  assert.deepEqual(s.at(0, 0, 0).read(), copy.at(0, 0, 0).read())
})
test('a full pool keeps the source intact; fast powder contacts the crossed water source', () => {
  const s = new Circuit(
    [block('white_concrete_powder', 0, 8), block('water', 0, 5, 8, { level: '0' })],
    [],
    { refreshOnLoad: true },
  )
  s.step(2)
  s.launch(-1, [0, -4, 0])
  s.step()
  assert.equal(s.cells[s.blockIndex([0, 5, 8])].id, 'white_concrete')
  const full = new Circuit([block('sand', 0, 2)], [], { refreshOnLoad: true })
  while (full.world.freeSlots())
    full.world.spawn([9, 1, 8], [0, 0, 0], { slot: 0, id: 'minecraft:stone', count: 1, data: {} })
  full.step(2)
  assert.equal(full.blockIndex([0, 2, 8]), 0)
  assert.equal(full.frame().reviews[0].kind, 'gravityLimit')
})
test('gravel blast loot uses the seeded flint roll in both rule sets', () => {
  for (const dataVersion of [4189, 5136]) {
    for (const [seed, id] of [
      [0, 'gravel'],
      [4096, 'flint'],
    ]) {
      const s = new Circuit([block('tnt', 10, 0), block('gravel', 0, 0)], [], {
        explosions: true,
        seed,
        dataVersion,
      })
      s.explode({ targets: () => [1] }, [0, 0, 8])
      assert.equal(s.entityReadings()[0].item.id, 'minecraft:' + id)
      assert.equal(s.frame().reviews, undefined)
    }
  }
})
for (const [version, n] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const opt = rules(n, 'auto')
  test(
    version + ' 9 falling columns, all block states, drops, heights and speeds at gt 0..24',
    () => {
      const ref = rows(version, 'gravity')
      assert.equal(ref.length, 225)
      for (let k = 0; k < 9; k++) {
        const x = 3 + 4 * (k % 3),
          y = 95 + 18 * Math.floor(k / 3)
        const base = ['', 'torch', '', 'water', 'water', 'rail', 'redstone_wire', '', ''][k]
        const cells = [
          block(k === 2 ? 'oak_slab' : 'stone', x, y - 1),
          block('stone', x, y + 4),
          block(k === 4 ? 'white_concrete_powder' : k === 7 ? 'gravel' : 'sand', x, y + 5),
        ]
        if (base) cells.push(block(base, x, y))
        if (k === 8) cells.push(block('red_sand', x, y + 6))
        const s = new Circuit(cells, [], opt)
        s.removeBlock(1, 'remove support')
        for (const [id, t, foot, middle, top, ...extra] of ref.filter(
          (row) => Number(row[0]) === k,
        )) {
          const msg = id + ' gt ' + t
          if (+t) s.step()
          assert.equal(s.tick, +t)
          const state = (h) => s.cells[s.blockIndex([x, y + h, 8])]?.id ?? 'air'
          assert.deepEqual([state(0), state(1), state(5)], [foot, middle, top], msg)
          const entities = s.entityReadings()
          const items = entities
            .filter((e) => e.item)
            .flatMap((e) => [String(e.item.count), e.item.id])
          const flight = entities
            .filter((e) => e.id === 'falling_block')
            .flatMap((e) => [e.pos[1], e.velocity[1]])
          close(flight, extra.slice(0, flight.length), msg)
          assert.deepEqual(items, extra.slice(flight.length), msg)
        }
      }
    },
  )
  test(
    version + ' TNT impulse across air, glass, slabs, water, walls, bars and range limits',
    () => {
      const ref = rows(version, 'shock')
      assert.equal(ref.length, 11)
      for (const row of ref) {
        const [k, x, y, z, ...expected] = row.map(Number)
        const cells = [block('tnt', 0, 160)]
        const wall = {
          2: 'glass',
          3: 'oak_slab',
          4: 'water',
          5: 'obsidian',
          6: 'iron_bars',
          7: 'stone',
          10: 'water',
        }[k]
        if (wall) cells.push(block(wall, k === 10 ? 4 : 6, 180))
        const s = new Circuit(cells, [], { ...opt, explosions: true })
        s.world.prime([x - 0.5, y, z - 0.5])
        s.world.launch(-1, [0.125, 0.03125, -0.125])
        s.world.impact([4.5, 180 + (k === 3 ? 0.25 : 0.06125), 8.5])
        close(s.entityReadings()[0].velocity, expected, 'case ' + k)
      }
    },
  )
  test(
    version + ' TNT cannon with suspended sand and a loose item, dry, submerged and slab-shielded',
    () => {
      const ref = rows(version, 'cannon')
      assert.equal(ref.length, 33)
      for (let mode = 0; mode < 3; mode++) {
        const cells = [block('sand', 6, 222, 9), block('tnt', 0, 250)]
        for (let x = 0; x <= 15; x++)
          for (let z = 5; z <= 11; z++) cells.push(block('obsidian', x, 219, z))
        if (mode === 1) cells.push(block('water', 4, 220))
        if (mode === 2) cells.push(block('oak_slab', 6, 220))
        const s = new Circuit(cells, [], { ...opt, explosions: true, seed: 920 })
        s.world.prime([8, 221, 8])
        s.world.launch(-1, [0, 0, 0])
        s.world.bodies.get(-1).fuse = 40
        s.world.fall(0)
        s.removeBlock(0, 'fall')
        s.world.spawn([6.5, 220.25, 7.5], [0, 0, 0], {
          slot: 0,
          count: 1,
          id: 'minecraft:dirt',
          data: {},
        })
        s.world.prime([4, 220, 8])
        s.world.launch(-4, [0, 0, 0])
        s.world.bodies.get(-4).fuse = 1
        // The Java harness ticks only the driver before taking its first sample.
        // Hold the two targets still for this initial, isolated measurement.
        s.world.bodies.get(-1).state = 'hit'
        s.world.bodies.get(-2).state = 'hit'
        s.world.bodies.get(-3).state = 'hit'
        s.step()
        s.world.bodies.get(-1).state = 'air'
        s.world.bodies.get(-2).state = 'air'
        assert.equal(s.blasts.pushed, 2)
        assert.equal(s.blasts.lost, 1)
        for (const [m, t, ...result] of ref.filter((r) => Number(r[0]) === mode)) {
          if (+t) s.step()
          const shot = s.entityReadings().find((e) => e.id === 'tnt')
          const sand = s.entityReadings().find((e) => e.block === 'sand')
          close(
            [...shot.pos, ...shot.velocity, shot.fuse, ...sand.pos, ...sand.velocity],
            result.slice(0, -1),
            'mode ' + m + ' gt ' + t,
          )
          assert.equal(
            String(!s.entityReadings().some((e) => e.item?.id === 'minecraft:dirt')),
            result.at(-1),
          )
        }
      }
    },
  )
}
