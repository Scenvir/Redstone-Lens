import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { bodySpecs, entityLimit } from '../src/motion.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { inventory, decode } from '../src/litematic.ts'
import { fixture, logistics } from './fixtures.mjs'

const item = (id, count = 1, Slot = 0, components) => ({
  id: 'minecraft:' + id,
  count,
  Slot,
  ...(components ? { components } : {}),
})
const part = (id, x = 0, y = 0, state = {}, nbt) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  pos: [x, y, 0],
  state,
  nbt,
  items: inventory(nbt),
})
const bin = (id, x, y, items = [], state = {}) => part(id, x, y, state, { Items: items })
const barrel = (x, y = 0, items = []) => bin('barrel', x, y, items)
const hopper = (x, items = []) => bin('hopper', x, 0, items, { facing: 'east', enabled: 'true' })
const dropper = (items) => bin('dropper', 0, 0, items, { facing: 'east', triggered: 'false' })
const lever = () => part('lever', -1, 0, { powered: 'false' })
const loose = (count = 3, y = 1.5) => ({
  kind: 'entity',
  id: 'minecraft:item',
  pos: [0.5, y, 0.5],
  nbt: { Item: item('diamond', count), Motion: [0, 0, 0] },
})
const describe = (parts) => describeCircuit(parts, network(parts))
const sim = (parts, entities = [], options = {}) =>
  new Circuit(describe(parts).cells, bodySpecs(entities), options)
function stock(c, i) {
  return c.cells[i].stock.items
}
const qty = (c, i) => stock(c, i).reduce((a, it) => a + it.count, 0)

test('observer pulses reach a dropper through soul sand but not through transparent supports', () => {
  for (const block of ['soul_sand', 'packed_ice', 'blue_ice', 'glass', 'sea_lantern']) {
    const conducting = !['glass', 'sea_lantern'].includes(block)
    const s = sim([
      part('observer', -2, 0, { facing: 'west', powered: 'false' }),
      part(block, -1, 0),
      dropper([item('iron_ingot', 2)]),
      barrel(1),
    ])
    for (let n = 1; n <= 2; n++) {
      s.input(0, 'toggle')
      s.step(2)
      assert.equal(s.power[2], conducting ? 15 : 0, block)
      s.step(3)
      assert.equal(qty(s, 3), conducting ? n - 1 : 0, block)
      s.step()
      assert.equal(qty(s, 3), conducting ? n : 0, block)
      assert.equal(qty(s, 2) + qty(s, 3), 2)
    }
  }
})

test('a furnace accepts the top and side inputs, consumes fuel and only exposes output below', () => {
  const parts = [
    bin('furnace', 0, 0, [], { lit: 'false' }),
    bin('hopper', 0, 1, [item('iron_ore')], { facing: 'down' }),
    hopper(-1, [item('coal')]),
    bin('hopper', 0, -1, [], { facing: 'down' }),
    part('observer', 1, 0, { facing: 'west', powered: 'false' }),
  ]
  const c = sim(parts)
  c.step()
  assert.deepEqual(
    stock(c, 0).map((t) => t.slot),
    [0, 1],
  )
  c.step()
  assert.equal(c.cells[0].state.lit, 'true')
  assert.equal(c.cells[0].stock.furnace.burn, 1600)
  assert.equal(qty(c, 3), 0)
  c.step(2)
  assert.equal(c.power[4], 15)
  c.step(196)
  assert.equal(qty(c, 3), 0)
  c.step()
  assert.equal(stock(c, 3)[0].id, 'minecraft:iron_ingot')
  assert.equal(qty(c, 0), 0)
  assert.equal(c.frame().totals.moved, 3)
  assert.equal(parts[0].items.length, 0)
  const paused = sim(parts, [], { transport: false })
  paused.step(201)
  assert.equal(qty(paused, 1), 1)
  assert.equal(qty(paused, 3), 0)
})

test('one dried kelp block lights a furnace through gt 4001 and burns out at gt 4002', () => {
  const c = sim([
    bin('furnace', 0, 0, [item('sand', 32), item('dried_kelp_block', 1, 1)], { lit: 'false' }),
  ])
  c.step(4001)
  assert.equal(c.cells[0].state.lit, 'true')
  assert.equal(stock(c, 0).find((it) => it.slot === 2).count, 20)
  c.step()
  assert.equal(c.cells[0].state.lit, 'false')
})

test('saved furnace timers resume, full outputs and unsupported recipes preserve fuel', () => {
  for (const timers of [
    { BurnTime: 20, CookTime: 199, CookTimeTotal: 200 },
    { lit_time_remaining: 20, cooking_time_spent: 199, cooking_total_time: 200 },
  ]) {
    const c = sim([part('furnace', 0, 0, { lit: 'true' }, { ...timers, Items: [item('sand')] })])
    c.step()
    assert.equal(stock(c, 0)[0].id, 'minecraft:glass')
    assert.equal(c.cells[0].stock.furnace.burn, 19)
    c.step(19)
    assert.equal(c.cells[0].state.lit, 'false')
  }
  for (const input of [
    [item('paper')],
    [item('raw_iron'), item('iron_ingot', 64, 2)],
    [item('iron_ore'), item('glass', 1, 2)],
  ]) {
    const c = sim([bin('furnace', 0, 0, [...input, item('coal', 1, 1)], { lit: 'false' })])
    const before = structuredClone(stock(c, 0))
    c.step(300)
    assert.deepEqual(stock(c, 0), before)
    assert.equal(c.power[0], 0)
  }
})

test('a hopper below cannot steal the fuel or input and only takes an empty bucket after ignition', () => {
  const c = sim([
    bin('furnace', 0, 0, [item('iron_ore'), item('lava_bucket', 1, 1)]),
    bin('hopper', 0, -1, [], { facing: 'down' }),
  ])
  c.step()
  assert.equal(stock(c, 0)[0].id, 'minecraft:iron_ore')
  assert.equal(stock(c, 1)[0].id, 'minecraft:bucket')
  c.step(199)
  assert.equal(stock(c, 1)[1].id, 'minecraft:iron_ingot')
})
function bench() {
  const f = fixture(logistics()),
    scene = decode(f.buffer, f.name),
    cells = describe(scene.parts).cells
  const id = (...pos) => cells.findIndex((c) => c.pos.join() === pos.join())
  return { cells, id }
}

test('real NBT import, 4 gt dispense, comparator delay, a loose item, lock, pickup, cooldown and full conservation', () => {
  const { cells, id } = bench(),
    before = structuredClone(cells)
  const c = new Circuit(cells),
    h = id(2, 1, 1),
    drops = new Map()
  const launch = id(1, 3, 1),
    direct = id(1, 1, 4)
  assert.equal(c.power[h], 15)
  c.input(launch, 'pulse', 1)
  c.input(direct, 'toggle')
  for (let t = 1; t <= 40; t++) {
    if (t === 7) c.input(id(2, 1, 0), 'toggle')
    c.step()
    const frame = c.frame()
    for (const e of frame.entities ?? [])
      if (e.removed) drops.delete(e.index)
      else drops.set(e.index, e.item)
    assert.equal(drops.size, +(t >= 4 && t < 7))
    if (drops.size) assert.equal(drops.get(-1).id, 'minecraft:diamond')
    const byId = {}
    const add = (it) => (byId[it.id] = (byId[it.id] ?? 0) + it.count)
    for (const cell of c.cells) cell.stock?.items.forEach(add)
    drops.forEach(add)
    assert.deepEqual(byId, { 'minecraft:diamond': 3, 'minecraft:gold_ingot': 4 })
    assert.equal(qty(c, h), +(t >= 7 && t < 15))
    assert.equal(c.power[id(4, 1, 4)], +(t >= 6))
    assert.equal(c.power[id(4, 1, 1)], +(t >= 17))
    if (t === 7) assert.equal(frame.inventories.find((d) => d.index === h).readyAt, 15)
    assert.deepEqual(frame.totals, {
      moved: +(t >= 4) + +(t >= 15),
      ejected: +(t >= 4),
      collected: +(t >= 7),
      limited: 0,
    })
  }
  assert.deepEqual(structuredClone(cells), before)
})
test('batch deltas, negative item identities and reset never modify the source', () => {
  const { cells, id } = bench(),
    core = new DebuggerCore()
  const start = core.request({ type: 'load', cells, probes: [] })
  const toggle = (x, y, z) =>
    core.request({ type: 'input', index: id(x, y, z), control: 'toggle', value: 0 })
  const tick = (count) => core.request({ type: 'step', count })
  toggle(1, 3, 1)
  const first = tick(5)
  assert.equal(first.entities[0].index, -1)
  assert.equal(first.inventories[0].items[0].count, 2)
  toggle(2, 1, 0)
  assert(tick(2).entities[0].removed)
  toggle(1, 3, 1)
  toggle(1, 3, 1)
  assert.equal(tick(4).entities[0].index, -1)
  assert.deepEqual(core.request({ type: 'reset' }), start)
  toggle(1, 3, 1)
  assert.deepEqual(tick(5), first)
})
test('a hopper pushes before it pulls and reads TransferCooldown from NBT', () => {
  const h = hopper(0, [item('gold_ingot')])
  h.nbt.TransferCooldown = 3
  const c = sim([h, barrel(1), barrel(0, 1, [item('diamond', 3)])])
  c.step(2)
  assert.equal(qty(c, 1), 0)
  c.step()
  assert.equal(stock(c, 1)[0].id, 'minecraft:gold_ingot')
  assert.equal(stock(c, 0)[0].id, 'minecraft:diamond')
  assert.equal(qty(c, 2), 2)
  assert.equal(c.frame().totals.moved, 2)
  c.step(7)
  assert.equal(qty(c, 1), 1)
  c.step()
  assert.equal(qty(c, 1), 2)
})
test('an empty receiving hopper can forward after 7 gt in either iteration order', () => {
  for (const first of [0, 1]) {
    const h = [hopper(0, [item('paper', 2)]), hopper(1)]
    const c = sim([h[first], h[1 - first], barrel(2)])
    c.step()
    assert.equal(c.cells[1 - first].stock.readyAt, 8)
    c.step(6)
    assert.equal(qty(c, 2), 0)
    c.step()
    assert.equal(qty(c, 2), 1)
    assert.equal(qty(c, first), 1)
    c.step()
    assert.equal(qty(c, first), 0)
  }
})
test('double chest pulls from the right half first and notifies both comparator outputs', () => {
  const chest = (type, x) =>
    bin('chest', x, 1, [item(type === 'left' ? 'paper' : 'diamond')], { type, facing: 'north' })
  const cmp = (x) => ({ ...part('comparator', x, 1, { facing: 'north' }), pos: [x, 1, 1] })
  const c = sim([hopper(0), chest('left', 0), chest('right', 1), cmp(0), cmp(1)])
  c.step()
  assert.equal(stock(c, 0)[0].id, 'minecraft:diamond')
  assert.equal(qty(c, 2), 0)
  c.step()
  assert.deepEqual([...c.power.slice(3)], [1, 1])
  c.step(7)
  assert.deepEqual(
    c.cells.slice(1, 3).map((v) => v.analog),
    [0, 0],
  )
  c.step(2)
  assert.deepEqual([...c.power.slice(3)], [0, 0])
})
test('different components cannot merge, equal components can, and earlier empty slots win', () => {
  const label = (id, n, slot = 0) =>
    item('paper', n, slot, { 'minecraft:custom_name': id, 'minecraft:max_stack_size': 16 })
  for (const [dest, expected] of [
    [[label('A', 12)], [[0, 13]]],
    [
      [label('B', 12)],
      [
        [0, 12],
        [1, 1],
      ],
    ],
    [
      [label('A', 12, 1)],
      [
        [0, 1],
        [1, 12],
      ],
    ],
    [
      [label('A', 16)],
      [
        [0, 16],
        [1, 1],
      ],
    ],
  ]) {
    const c = sim([hopper(0, [label('A', 1)]), barrel(1, 0, dest)])
    c.step()
    assert.deepEqual(
      stock(c, 1).map((t) => [t.slot, t.count]),
      expected,
    )
  }
  const c = sim([hopper(0, [item('white_shulker_box')]), barrel(1, 0, [item('white_shulker_box')])])
  c.step()
  assert.deepEqual(
    stock(c, 1).map((t) => t.count),
    [1, 1],
  )
  const nested = sim([hopper(0, [item('shulker_box')]), bin('blue_shulker_box', 1, 0)])
  nested.step(15)
  assert.equal(qty(nested, 0), 1)
})
test('invalid, unrecorded, incomplete, special and full destinations cannot swallow or eject items', () => {
  const full = Array.from({ length: 27 }, (_, slot) => item('paper', 64, slot))
  for (const target of [
    part('barrel', 1),
    bin('chest', 1, 0, [], { type: 'left', facing: 'north' }),
    part('barrel', 1, 0, {}, { Items: [], LootTable: 'x' }),
    barrel(1, 0, [item('paper', 0)]),
    barrel(1, 0, [item('paper', 1, 27)]),
    barrel(1, 0, [item('paper'), item('stone')]),
    barrel(1, 0, [item('shulker_box', 2)]),
    bin('furnace', 1, 0),
    barrel(1, 0, full),
  ]) {
    const c = sim([dropper([item('paper')]), lever(), target])
    c.input(1, 'toggle')
    c.step(10)
    assert.equal(qty(c, 0), 1)
    assert.deepEqual(c.frame().totals, { moved: 0, ejected: 0, collected: 0, limited: 0 })
  }
})
test('ground stacks are collected atomically where possible, with a live residual and blocked pickup', () => {
  const h = hopper(
    0,
    Array.from({ length: 5 }, (_, slot) => item('diamond', slot === 0 ? 63 : 64, slot)),
  )
  const c = sim([h], [loose(4)])
  c.step()
  assert.equal(qty(c, 0), 320)
  assert.equal(c.frame().entities[0].item.count, 3)
  const all = sim([hopper(0)], [loose(4)])
  all.step()
  assert.equal(qty(all, 0), 4)
  assert(all.frame().entities[0].removed)
  for (const above of [barrel(0, 1), part('stone', 0, 1), part('chest', 0, 1)]) {
    const blocked = sim([hopper(0), above], [loose()])
    blocked.step(2)
    assert.equal(qty(blocked, 0), 0)
  }
})
test('an item on a plate directly over the hopper locks that hopper before pickup', () => {
  const c = sim([hopper(0), part('oak_pressure_plate', 0, 1)], [loose(2, 1.1)])
  c.step()
  assert.equal(qty(c, 0), 0)
  assert.equal(c.power[0], 15)
})
test('a captured item does not hold a pressure plate on at the next scheduled sensor tick', () => {
  const c = sim(
    [hopper(0), part('oak_pressure_plate', 1, 1), part('glass', 1)],
    [{ ...loose(), pos: [0.98, 1.1, 0.5], nbt: loose(2).nbt }],
  )
  c.step()
  assert.equal(qty(c, 0), 2)
  assert.equal(c.power[1], 15)
  c.step(19)
  assert.equal(c.power[1], 15)
  c.step()
  assert.equal(c.power[1], 0)
})
test('observer ignores a pure inventory change while a comparator samples through a conductor', () => {
  const c = sim([
    hopper(0, [item('stone')]),
    barrel(1),
    part('stone', 2),
    part('comparator', 3, 0, { facing: 'west' }),
    part('observer', 1, 1, { facing: 'down' }),
  ])
  c.step(3)
  assert.equal(c.power[3], 1)
  assert.equal(c.power[4], 0)
})
test('physics, transport and entity budget preserve the source when no item can be spawned', () => {
  for (const opts of [{ transport: false }, { physics: false }, {}]) {
    const bodies = Object.keys(opts).length
      ? []
      : Array.from({ length: entityLimit }, () => loose())
    const c = sim([dropper([item('gold_ingot', 3)]), lever()], bodies, opts)
    c.input(1, 'toggle')
    c.step(4)
    assert.equal(qty(c, 0), 3)
    const frame = c.frame()
    if (bodies.length) assert.equal(frame.totals.limited, 1)
    if (opts.transport === false) assert.equal(frame.totals, undefined)
  }
  const parts = [dropper([item('paper')]), lever(), barrel(1)]
  for (const transport of [false, true]) {
    const c = sim(parts, [], { transport, physics: false })
    c.input(1, 'toggle')
    c.step(4)
    assert.equal(qty(c, 2), +transport)
  }
})
