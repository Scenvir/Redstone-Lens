import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Circuit } from '../src/simulator.ts'
import { Explosion } from '../src/explosion.ts'
import { rules } from '../src/compatibility.ts'
import { Lens } from '../api/lens.mjs'
import { fixture } from './fixtures.mjs'

const cell = (id, pos, state = {}) => ({ id, pos, state })
const item = (name, count = 1, components = {}) => {
  const id = 'minecraft:' + name
  return { id, count, slot: 0, data: { id, count, Slot: 0, components } }
}
const piston = (pos) => cell('piston', pos, { extended: 'false', facing: 'east' })
const toggle = (pos) => cell('lever', pos, { powered: 'false', face: 'floor' })
test('an exposed waterlogged rail leaves a source at the original coordinate', () => {
  const s = new Circuit(
    [
      piston([0, 0, 0]),
      toggle([-1, 0, 0]),
      cell('stone', [1, 0, 0]),
      cell('rail', [1, 1, 0], { shape: 'east_west', waterlogged: 'true' }),
    ],
    [],
    { waterFlow: { min: [-1, 0, 0], max: [2, 1, 0] } },
  )
  s.input(1, 'toggle')
  s.step()
  const c = s.cells[s.blockIndex([1, 1, 0])]
  assert.equal(c.id, 'water')
  assert.equal(c.state.level, '0')
  assert.deepEqual(pile(s), ['1 minecraft:rail'])
})
test('wall and ceiling attachments break only when their own support moves', () => {
  const s = new Circuit([
    piston([0, 0, 0]),
    toggle([-1, 0, 0]),
    cell('stone', [1, 0, 0]),
    cell('lever', [1, -1, 0], { face: 'ceiling' }),
    cell('redstone_wall_torch', [1, 0, -1], { facing: 'north', lit: 'true' }),
    cell('lever', [1, 0, 1], { face: 'wall', facing: 'east' }),
    cell('stone', [0, 0, 1]),
  ])
  s.input(1, 'toggle')
  s.step()
  assert.deepEqual(pile(s), ['1 minecraft:lever', '1 minecraft:redstone_torch'])
  assert.equal(stateAt(s, [1, 0, 1]), 'lever')
})
test('unknown loot, unconfirmed container and a full entity pool report only actual failures', () => {
  for (const [block, kind] of [
    [cell('oak_leaves', [0, 0, 0]), 'dropUnknown'],
    [{ ...cell('chest', [0, 0, 0]), storage: true }, 'blastInventory'],
    [cell('dirt', [0, 0, 0]), 'dropLimit'],
  ]) {
    const s = new Circuit([cell('tnt', [10, 0, 0]), block], [], { explosions: true })
    if (kind === 'dropLimit')
      while (s.world.freeSlots()) s.world.spawn([5, 0, 0], [0, 0, 0], item('stone'))
    assert.equal(s.frame().reviews, undefined)
    s.explode(new Explosion(0), [0.5, 0.5, 0.5])
    assert.equal(s.frame().reviews[0].kind, kind)
    assert.equal(stateAt(s, [0, 0, 0]), 'air')
  }
})
const pile = (s) =>
  s
    .entityReadings()
    .map((e) => e.item)
    .filter(Boolean)
    .map((i) => i.count + ' ' + i.id)
    .sort()
const stateAt = (s, p) => s.cells[s.blockIndex(p)]?.id ?? 'air'
const flow = { waterFlow: { min: [-1, 0, 0], max: [1, 0, 0] } }
for (const [name, v] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const raw = readFileSync(new URL('./vanilla-drops/' + name + '.tsv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
  const options = rules(v, 'auto')
  test(name + ' 25 dirt blocks from one TNT blast and 16 gt of isolated ItemEntity flight', () => {
    const cells = [cell('tnt', [0, 295, 0])]
    for (let x = 6; x <= 10; x++)
      for (let z = 6; z <= 10; z++) cells.push(cell('dirt', [x, 285, z]))
    const sim = new Circuit(cells, [], { ...options, explosions: true, seed: 123 })
    sim.explode(new Explosion(123, v), [8.5, 286.06125, 8.5])
    assert.equal(sim.blasts.destroyed, 25)
    assert.deepEqual(
      pile(sim),
      raw
        .slice(0, 2)
        .map((line) => line.split(' ').slice(1, 3).join(' '))
        .sort(),
    )
    sim.world.spawn([8.5, 301.375, 8.5], [0.03125, 0.2, -0.0625], item('dirt'))
    for (const row of raw.slice(2, 18)) {
      const [, tick, ...expected] = row.split(' ').map(Number)
      sim.step()
      assert.equal(sim.tick, tick)
      const b = sim.entityReadings().at(-1)
      const actual = [...b.pos, ...b.velocity]
      actual.forEach((n, i) =>
        assert.ok(Math.abs(n - expected[i]) < 1e-10, [tick, i, n, expected[i]].join(' ')),
      )
    }
  })
  test(name + ' water, piston contact and removal of the block below', () => {
    let set
    const samples = []
    for (const row of raw.slice(18)) {
      if (row.startsWith('Block')) {
        const [id, source, ...out] = [...row.matchAll(/Block\{minecraft:(\w+)\}/g)].map((m) => m[1])
        assert.equal(source, 'water')
        samples.push((set = { id, out, items: [[], [], []] }))
      } else {
        const [, n, id, x] = row.split(' ')
        const lane = Math.round((parseFloat(x.slice(1)) - 4.5) / 4)
        set.items[lane].push(n + ' ' + id)
      }
    }
    assert.equal(samples.length, 17)
    for (const { id, out, items } of samples) {
      const target = [0, 0, 0],
        below = [0, -1, 0]
      const subject = cell(
        id,
        target,
        id === 'lever' || id === 'stone_button'
          ? { face: 'floor' }
          : id === 'ladder'
            ? { facing: 'west' }
            : {},
      )
      const floor = cell('stone', below)
      const water = new Circuit([subject, floor, cell('water', [-1, 0, 0], { level: '0' })], [], {
        ...options,
        ...flow,
      })
      const push = new Circuit(
        [subject, floor, piston([-1, 0, 0]), toggle([-2, 0, 0]), cell('stone', [1, -1, 0])],
        [],
        options,
      )
      push.input(3, 'toggle')
      const support = new Circuit(
        [subject, floor, piston([-1, -1, 0]), toggle([-2, -1, 0])],
        [],
        options,
      )
      support.input(3, 'toggle')
      for (const [lane, s] of [water, push, support].entries()) {
        // Scaffolding updates distance and turns into a falling block.
        if (lane === 2 && id === 'scaffolding') continue
        s.step(7)
        assert.equal(stateAt(s, target), out[lane], id + ' lane ' + lane)
        assert.deepEqual(pile(s), items[lane], id + ' drops in lane ' + lane)
      }
    }
  })
}
test('only break a terminal after the whole slime structure can move', () => {
  const cells = [
    piston([0, 0, 0]),
    toggle([-1, 0, 0]),
    cell('slime_block', [1, 0, 0]),
    cell('redstone_wire', [2, 0, 0]),
    cell('stone', [1, 0, 1]),
    cell('obsidian', [2, 0, 1]),
  ]
  for (const blocked of [true, false]) {
    const s = new Circuit(blocked ? cells : cells.slice(0, -1))
    s.input(1, 'toggle')
    s.step(3)
    assert.equal(!!s.cells[3].hidden, !blocked)
    assert.deepEqual(pile(s), blocked ? [] : ['1 minecraft:redstone'])
  }
})
test('washing cancels button ticks, preserves slot identities and restores items on replay', async () => {
  const bytes = fixture({
    name: 'flush',
    max: [1, 1, 0],
    parts: [
      cell('water', [0, 1, 0], { level: '0' }),
      cell('stone_button', [1, 1, 0], { powered: 'false', face: 'floor' }),
      cell('stone', [0, 0, 0]),
      cell('stone', [1, 0, 0]),
    ].map((c) => ({ ...c, kind: 'block', id: 'minecraft:' + c.id })),
  }).buffer
  const s = await Lens.from(bytes, { waterFlow: true, seed: 123 })
  const before = s.snapshot()
  s.step(5)
  assert.equal(s.find('stone_button').length, 0)
  assert.equal(s.find('water').length, 2)
  assert.equal(s.entities()[0].item.id, 'minecraft:stone_button')
  const copy = await Lens.from(await s.serialize())
  assert.deepEqual(s.entities(), copy.entities())
  s.restore(before)
  assert.equal(s.find('stone_button').length, 1)
  assert.equal(s.entities().length, 0)
  s.step(5)
  assert.deepEqual(s.entities(), copy.entities())
  const direct = new Circuit(
    [cell('stone_button', [0, 0, 0], { powered: 'true' }), cell('water', [0, 1, 0])],
    [],
    { waterFlow: { min: [0, 0, 0], max: [0, 1, 0] }, physics: false },
  )
  assert.equal(direct.scheduledTicks().block.length, 1)
  direct.step(5)
  assert.equal(direct.scheduledTicks().block.length, 0)
  assert.equal(stateAt(direct, [0, 0, 0]), 'water')
  assert.deepEqual(direct.entityReadings(), [])
})
test('blast drops preserve contents, container components and simple packed boxes', () => {
  const components = { 'minecraft:custom_name': 'test' }
  const box = item('shulker_box')
  const cells = [
    cell('tnt', [8, 0, 0]),
    {
      ...cell('chest', [0, 0, 0]),
      storage: true,
      stock: { items: [item('diamond', 48, components)], size: 27, readyAt: 0 },
    },
    {
      ...cell('shulker_box', [1, 0, 0]),
      storage: true,
      deployed: box,
      stock: { size: 27, readyAt: 0, items: [item('coal', 15)] },
    },
    cell('glass', [0, 0, 1]),
    cell('stone', [0, -1, 0]),
    cell('oak_slab', [0, 1, 0], { type: 'double' }),
  ]
  const s = new Circuit(cells, [], { explosions: true, seed: 0 })
  s.explode(new Explosion(0), [0.5, 0.5, 0.5])
  const items = Array.from(s.world.drops(), (b) => b.item)
  const diamonds = items.filter((i) => i.id === 'minecraft:diamond')
  assert.equal(
    diamonds.reduce((n, i) => n + i.count, 0),
    48,
  )
  assert.ok(
    diamonds.every((i) => i.count <= 30 && i.data.components['minecraft:custom_name'] === 'test'),
  )
  const packed = items.find((i) => i.id === 'minecraft:shulker_box')
  assert.equal(packed.data.components['minecraft:container'][0].item.count, 15)
  assert.deepEqual(
    pile(s).filter((str) => !str.endsWith(':diamond')),
    [
      '1 minecraft:chest',
      '1 minecraft:cobblestone',
      '1 minecraft:shulker_box',
      '2 minecraft:oak_slab',
    ],
  )
  assert.equal(s.frame().reviews, undefined)
  assert.equal(cells[1].stock.items[0].count, 48)
  assert.equal(s.cells[1].stock.items.length, 0)
})
