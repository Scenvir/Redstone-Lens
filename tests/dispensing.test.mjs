import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Circuit } from '../src/simulator.ts'
import { describeCircuit } from '../src/circuit.ts'
import { known, network, nested } from '../src/inspection.ts'
import { decode } from '../src/litematic.ts'
import { MotionWorld, entityLimit } from '../src/motion.ts'
import { pistonLayout } from '../src/pistons.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { sorter } from './sorter.mjs'
import { inventory } from './stock-audit.mjs'

const block = (id, pos, state = {}) => ({ id, pos, state })
const it = (name, count = 1, extra = {}) => {
  const id = 'minecraft:' + name
  return { id, count, slot: 0, data: { id, count, Slot: 0, ...extra } }
}
const store = (id, pos, items = [], state = {}) => ({
  ...block(id, pos, state),
  storage: true,
  analog: items.length ? 1 : 0,
  stock: { items, size: id === 'hopper' ? 5 : 9, readyAt: 0 },
})
const lever = (pos = [-1, 1, 0]) => block('lever', pos, { powered: 'false' })
const feed = (item, extra = [], id = 'dispenser') => [
  lever(),
  store(id, [0, 1, 0], [item], { facing: 'east', triggered: 'false' }),
  ...extra,
]
const fire = (source, bodies = [], options = {}) => {
  const s = new Circuit(source, bodies, options)
  s.input(0, 'toggle')
  s.step(4)
  return s
}
const cart = (pos, velocity = [0, 0, 0], cargo = []) => ({
  index: 0,
  id: 'hopper_minecart',
  pos,
  velocity,
  gravity: true,
  small: false,
  enabled: true,
  cargo,
})
const rail = (pos, shape = 'east_west', id = 'rail') =>
  block(id, pos, { shape, powered: 'false' })
const liveStock = (s) => inventory(s.cells, s.world.bodies.values())
const oneDrop = (s) => Array.from(s.world.drops())[0]
test('upside-down stairs let low items leave a water channel, including rotated corners', () => {
  for (const [facing, dx, dz] of [
    ['north', 0, -1],
    ['south', 0, 1],
    ['east', 1, 0],
    ['west', -1, 0],
  ])
    for (const shape of ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'])
      for (const half of ['top', 'bottom'])
        for (const x of [-1, 1])
          for (const z of [-1, 1]) {
            const stair = block('stone_brick_stairs', [0, 0, 0], { half, facing, shape })
            const item = {
              index: 0,
              id: 'item',
              gravity: false,
              small: false,
              pos: [0.5 + x * 0.25, half === 'top' ? -0.3 : 1.05, 0.5 + z * 0.25],
              velocity: [0, half === 'top' ? 0.4 : -0.4, 0],
            }
            const w = new MotionWorld([item], [stair], (p) => (p.join() === '0,0,0' ? 0 : -1))
            w.step()
            const y = w.changes()[0].pos[1]
            const front = x * dx + z * dz > 0,
              left = x * dz - z * dx > 0
            const hit = {
              straight: front,
              inner_left: front || left,
              inner_right: front || !left,
              outer_left: front && left,
              outer_right: front && !left,
            }[shape]
            assert.ok(
              Math.abs(y - (half === 'top' ? (hit ? -0.25 : 0.1) : hit ? 1 : 0.65)) < 1e-6,
              [facing, shape, half, x, z, y].join(),
            )
          }
})
test('returning boxes cross two bubble cells and reach the upper outlet at the measured 1.21.4 height', () => {
  // Translate the measured path by (-27, 0, -42), starting at the end of tick 415.
  const checkpoints = new Map([
    [416, [2.059300000023749, 0.085159431542884, 0.11691400002327373]],
    [420, [2.8612319672020883, 0.78944656367721, 0.39487536067970697]],
    [429, [8.03196350574332, 0.875, 0.686]],
    [441, [15.552878175025317, 0.125, 0.5493017066143597]],
    [443, [16.25, 0.15189394504157, 0]],
  ])
  const lift = Array.from({ length: 7 }, (_, j) =>
    block('bubble_column', [0, 2 + j, 0], { drag: 'false' }),
  )
  const railSide = { waterlogged: 'true', open: 'true', half: 'top' }
  const channel = [
    ...[9, 10, 12, 13].map((h) => block('glass', [0, h, -1])),
    block('glass', [0, 16, 1]),
    ...lift,
    block('iron_trapdoor', [0, 9, 0], { ...railSide, facing: 'east' }),
    block('iron_trapdoor', [0, 12, 0], { ...railSide, facing: 'west' }),
    ...[10, 11, 13, 14].map((h) => block('water', [0, h, 0], { level: '0' })),
    ...[8, 11, 14, 16].map((h) => block('water', [0, h, -1], { level: '1' })),
    ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((h) => block('glass', [0, h, 1])),
    block('packed_ice', [0, 15, -1]),
    block('water', [0, 15, 1], { level: '1' }),
    block('white_stained_glass_pane', [0, 15, 0], { waterlogged: 'true', north: 'true' }),
    block('stone_brick_stairs', [0, 16, 0], {
      waterlogged: 'true',
      facing: 'west',
      half: 'top',
      shape: 'straight',
    }),
  ]
  const item = {
    index: 0,
    id: 'item',
    gravity: true,
    small: false,
    pos: [0.6875, 2, -0.1046370505767],
    velocity: [0, 0.0588, 0.1917136164558152],
  }
  const w = new MotionWorld([item], channel, (p) =>
    channel.findIndex((c) => c.pos.join() === p.join()),
  )
  for (let t = 416; t <= 443; t++) {
    w.step()
    const { pos, velocity } = w.changes()[0]
    const values = [pos[1], pos[2], velocity[1]]
    checkpoints
      .get(t)
      ?.forEach((n, i) =>
        assert.ok(
          Math.abs(values[i] - n) < 1e-8,
          'tick ' + t + ' value ' + i + ' was ' + values[i],
        ),
      )
  }
})
test('an item on a bottom slab slides with the friction of the block underneath', () => {
  for (const [floor, type, friction] of [
    ['packed_ice', 'bottom', 0.98],
    ['blue_ice', 'bottom', 0.989],
    ['stone', 'bottom', 0.6],
    ['packed_ice', 'top', 0.6],
  ]) {
    const cells = [block(floor, [0, 0, 0]), block('stone_slab', [0, 1, 0], { type })]
    const body = {
      index: 0,
      id: 'item',
      pos: [0.5, type === 'top' ? 2 : 1.5, 0.5],
      velocity: [0.2, 0, 0],
      gravity: true,
      small: false,
    }
    const world = new MotionWorld([body], cells, (p) =>
      cells.findIndex((c) => c.pos.join() === p.join()),
    )
    world.step()
    const [b] = world.changes()
    assert.equal(b.state, 'ground')
    assert.equal(b.velocity[0], 0.2 * Math.fround(Math.fround(friction) * Math.fround(0.98)))
  }
})
test('empty box entity omitted by vanilla is safe, incomplete or loot-bearing tags remain unknown', () => {
  const p = {
    id: 'minecraft:blue_shulker_box',
    kind: 'block',
    items: [],
    pos: [0, 0, 0],
    state: {},
    nbt: { id: 'minecraft:shulker_box', x: 0, y: 0, z: 0 },
  }
  assert.ok(known(p))
  assert.deepEqual(describeCircuit([p], network([p])).cells[0].stock.items, [])
  for (const nbt of [
    undefined,
    { id: p.nbt.id },
    { ...p.nbt, LootTable: 'a' },
    { ...p.nbt, Items: {} },
    { ...p.nbt, items: null },
    { ...p.nbt, id: 'minecraft:chest' },
  ])
    assert.equal(known({ ...p, nbt }), false)
})
test('a dispensed box is a real comparator source and hopper input. Breaking it preserves remaining NBT', () => {
  for (const old of [false, true]) {
    const gem = it('diamond', 5).data
    const box = it(
      'blue_shulker_box',
      1,
      old
        ? {
            tag: {
              BlockEntityTag: { Items: [{ Slot: 3, id: gem.id, Count: 5 }] },
              display: { Name: 'Blue' },
            },
          }
        : {
            components: {
              'minecraft:container': [{ slot: 3, item: { id: gem.id, count: 5 } }],
              'minecraft:custom_name': 'Blue',
            },
          },
    )
    const cells = feed(box, [
      store('hopper', [1, 0, 0], [], { enabled: 'true', facing: 'down' }),
      block('comparator', [2, 1, 0], { facing: 'west', mode: 'compare', powered: 'false' }),
      block('piston', [1, 1, -1], { facing: 'south', extended: 'false' }),
      lever([1, 1, -2]),
    ])
    const initial = inventory(cells, []),
      s = fire(cells)
    const j = s.cells[1].boxSlot
    assert.equal(s.cells[j].id, 'blue_shulker_box')
    assert.equal(s.cells[j].state.facing, 'up')
    assert.equal(s.cells[j].stock.items[0].count, 4)
    assert.equal(s.cells[2].stock.items[0].count, 1)
    assert.equal(s.frame().changes.find((c) => c.index === j).boxId, 'blue_shulker_box')
    s.step(2)
    assert.equal(s.power[3], 1)
    s.input(5, 'toggle')
    s.step(3)
    assert.equal(s.cells[j].hidden, true)
    assert.equal(s.power[3], 0)
    const drop = oneDrop(s).item
    assert.equal(
      old ? drop.data.tag.display.Name : drop.data.components['minecraft:custom_name'],
      'Blue',
    )
    assert.deepEqual(
      nested(drop).map((g) => [g.slot, g.count]),
      [[3, 4]],
    )
    assert.deepEqual(liveStock(s), initial)
  }
})
test('an unlocked hopper catches the box under the extending piston head on the breaking tick', () => {
  const gem = { ...it('dirt', 64) }
  const part = {
    kind: 'block',
    id: 'minecraft:shulker_box',
    pos: [5, 6, 6],
    state: { facing: 'up' },
    nbt: { id: 'minecraft:shulker_box', Items: [gem.data] },
    items: [gem],
  }
  const [box] = describeCircuit([part], network([part])).cells
  const cells = [
    lever([7, 6, 6]),
    block('piston', [6, 6, 6], { facing: 'west', extended: 'false' }),
    box,
    ...[6, 7, 5].map((z) =>
      store('hopper', [5, 5, z], [], { facing: 'down', enabled: 'true' }),
    ),
    store('dispenser', [4, 6, 6], [], { facing: 'east', triggered: 'false' }),
    block('glass', [5, 7, 6]),
  ]
  const s = new Circuit(cells)
  s.input(0, 'toggle')
  s.step()
  const [caught] = s.cells[3].stock.items
  assert.equal(caught.id, 'minecraft:shulker_box')
  assert.deepEqual(
    nested(caught).map((i) => [i.id, i.count]),
    [['minecraft:dirt', 64]],
  )
  assert.equal(s.cells[4].stock.items.length + s.cells[5].stock.items.length, 0)
  assert.equal(s.frame().totals.collected, 1)
})
test('a piston can break an imported plain box with no dispenser, and the source stays intact', () => {
  for (const old of [true, false]) {
    const gem = it('diamond', 5)
    gem.slot = 3
    gem.data = { id: gem.id, Slot: 3, ...(old ? { Count: 5 } : { count: 5 }) }
    const box = {
      kind: 'block',
      id: 'minecraft:blue_shulker_box',
      pos: [1, 1, 0],
      state: { facing: 'up' },
      nbt: { id: 'minecraft:shulker_box', x: 1, y: 1, z: 0, Items: [gem.data] },
      items: [gem],
    }
    const run = (part, options = {}) => {
      const {
        cells: [c],
      } = describeCircuit([part], network([part]))
      const sim = new Circuit(
        [lever(), block('piston', [0, 1, 0], { facing: 'east', extended: 'false' }), c],
        [],
        options,
      )
      sim.input(0, 'toggle')
      sim.step(3)
      return sim
    }
    const s = run(box)
    assert.ok(s.cells[2].hidden)
    const drop = oneDrop(s).item
    assert.equal(drop.id, box.id)
    assert.deepEqual(
      nested(drop).map((x) => [x.slot, x.count, x.id]),
      [[3, 5, gem.id]],
    )
    assert.deepEqual(box.items, [gem])
    for (const options of [{ physics: false }, { transport: false }])
      assert.ok(!run(box, options).cells[2].hidden)
    for (const extra of [{ CustomName: 'keep' }, { LootTable: 'unresolved' }]) {
      const protectedBox = run({ ...box, nbt: { ...box.nbt, ...extra } })
      assert.ok(!protectedBox.cells[2].hidden)
    }
  }
})
test('a dispenser fills and drains a waterloggable block, waking the observer and preserving the bucket', () => {
  const cells = feed(it('water_bucket'), [
    block('oak_leaves', [1, 1, 0], { waterlogged: 'false', persistent: 'true', distance: '7' }),
    block('observer', [2, 1, 0], { facing: 'west', powered: 'false' }),
  ])
  const initial = inventory(cells, [])
  const s = fire(cells)
  assert.equal(s.cells[2].state.waterlogged, 'true')
  assert.equal(s.cells[1].stock.items[0].id, 'minecraft:bucket')
  assert.deepEqual(liveStock(s), initial)
  s.step(2)
  assert.equal(s.power[3], 15)
  s.input(0, 'toggle')
  s.step(2)
  s.input(0, 'toggle')
  s.step(4)
  assert.equal(s.cells[2].state.waterlogged, 'false')
  assert.equal(s.cells[1].stock.items[0].id, 'minecraft:water_bucket')
  assert.deepEqual(liveStock(s), initial)
  assert.equal(s.world.bodies.size, 0)
  const wet = block('oak_leaves', [1, 1, 0], { waterlogged: 'true' })
  const stack = fire(feed(it('bucket', 3), [wet]))
  assert.deepEqual(
    stack.cells[1].stock.items.map((i) => [i.id, i.count, i.slot]),
    [
      ['minecraft:bucket', 2, 0],
      ['minecraft:water_bucket', 1, 1],
    ],
  )
  const disabled = fire(cells, [], { physics: false })
  assert.equal(disabled.cells[2].state.waterlogged, 'false')
  assert.equal(disabled.cells[1].stock.items[0].id, 'minecraft:water_bucket')
})
test('source placement and pickup wake observers, do not accept items and preserve fluids', () => {
  for (const fluid of ['water', 'lava']) {
    const src = feed(it(fluid + '_bucket'), [
      block('observer', [2, 1, 0], { facing: 'west', powered: 'false' }),
    ])
    const s = fire(src)
    const j = s.cells[1].boxSlot
    assert.equal(s.cells[j].id, fluid)
    assert.equal(s.cells[j].stock, undefined)
    assert.equal(s.cells[j].hidden, false)
    assert.equal(s.cells[1].stock.items[0].id, 'minecraft:bucket')
    assert.equal(s.frame().changes.find((d) => d.index === j).fluidId, fluid)
    assert.deepEqual(liveStock(s), inventory(src, []))
    s.step(2)
    assert.equal(s.power[2], 15)
    s.input(0, 'toggle')
    s.step(2)
    s.input(0, 'toggle')
    s.step(4)
    assert.equal(s.cells[j].hidden, true)
    assert.equal(s.cells[1].stock.items[0].id, 'minecraft:' + fluid + '_bucket')
    assert.deepEqual(liveStock(s), inventory(src, []))
    s.step(2)
    assert.equal(s.power[2], 15)
    s.input(0, 'toggle')
    s.cells[1].stock.items = [it('red_shulker_box')]
    s.input(0, 'toggle')
    s.step(4)
    assert.equal(s.cells[j].id, 'red_shulker_box')
    assert.equal(s.cells[j].storage, true)
    assert.deepEqual(s.cells[j].stock.items, [])
  }
})
test('buckets collect saved sources only, droppers eject and blocked targets stay intact', () => {
  for (const fluid of ['water', 'lava']) {
    const source = block(fluid, [1, 1, 0], { level: '0' })
    const filled = fire(feed(it('bucket'), [source]))
    assert.equal(filled.cells[2].hidden, true)
    assert.equal(filled.cells[1].stock.items[0].id, 'minecraft:' + fluid + '_bucket')
    const stream = fire(feed(it('bucket'), [block(fluid, [1, 1, 0], { level: '2' })]))
    assert.equal(oneDrop(stream).item.id, 'minecraft:bucket')
    assert.ok(!stream.cells[2].hidden)
    for (const src of [
      feed(it(fluid + '_bucket'), [], 'dropper'),
      feed(it(fluid + '_bucket'), [block('stone', [1, 1, 0])]),
    ])
      assert.equal(oneDrop(fire(src)).item.id, 'minecraft:' + fluid + '_bucket')
  }
})
test('an overflowing dispenser either ejects the filled bucket or leaves both water and bucket untouched', () => {
  const full = feed(it('bucket'), [block('oak_leaves', [1, 1, 0], { waterlogged: 'true' })])
  full[1].stock.items = Array.from({ length: 9 }, (_, slot) => ({
    ...it('bucket', 2, { Slot: slot }),
    slot,
  }))
  for (const limited of [true, false]) {
    const bodies = limited
      ? Array.from({ length: entityLimit }, (_, index) => ({
          ...cart([index * 3 + 20, 1, 1]),
          index,
        }))
      : []
    const s = fire(full, bodies)
    assert.equal(s.cells[2].state.waterlogged, String(limited))
    assert.equal(
      s.cells[1].stock.items.reduce((n, it) => n + it.count, 0),
      limited ? 18 : 17,
    )
    assert.equal(oneDrop(s)?.item.id, limited ? undefined : 'minecraft:water_bucket')
    assert.deepEqual(liveStock(s), inventory(full, bodies))
  }
})
test('occupied targets, corrupt cargo, disabled physics and entity limits retain the input', () => {
  const box = it('shulker_box'),
    bad = it('shulker_box', 1, {
      components: {
        'minecraft:container': [{ slot: 27, item: { id: 'minecraft:stone', count: 1 } }],
      },
    })
  for (const s of [
    fire(feed(box, [block('stone', [1, 1, 0])])),
    fire(feed(bad)),
    fire(feed(box), [], { physics: false }),
    fire(
      feed(it('minecart'), [rail([1, 1, 0])]),
      Array.from({ length: entityLimit }, (_, index) => ({
        ...cart([index + 30, 2, 0]),
        index,
      })),
    ),
  ]) {
    assert.equal(s.cells[1].stock.items.length, 1)
    assert.equal(s.frame().totals.placed, undefined)
  }
})
test('a rail support update wakes a QC dropper before its two observer pulses', () => {
  const cells = [
    block('lever', [4, 3, 2], { face: 'floor', facing: 'north', powered: 'false' }),
    ...[3, 2].map((x) => rail([x, 3, 2], 'east_west', 'activator_rail')),
    ...[3, 2].map((x) => block('observer', [x, 2, 2], { facing: 'up', powered: 'false' })),
    block('stone', [4, 2, 2]),
    store('dropper', [2, 1, 2], [it('stone')], { facing: 'east', triggered: 'false' }),
    store('dropper', [3, 1, 2], [], { facing: 'south', triggered: 'false' }),
    store('barrel', [3, 1, 3]),
  ]
  const s = new Circuit(cells)
  s.input(0, 'toggle')
  assert.equal(s.power[7], 15)
  s.step(4)
  s.input(0, 'toggle')
  s.step(2)
  assert.equal(s.cells[7].stock.items[0].id, 'minecraft:stone')
  assert.equal(s.cells[8].stock.items.length, 0)
  s.step(4)
  assert.equal(s.cells[8].stock.items[0].id, 'minecraft:stone')
  assert.equal(s.frame().totals.moved, 2)
})
test('rejected bucket stays in the dropper for the next hopper pull', () => {
  for (const id of ['jukebox', 'composter']) {
    const hopper = store('hopper', [0, 0, 0], [], { facing: 'down', enabled: 'true' })
    hopper.stock.readyAt = 7
    const s = fire(feed(it('lava_bucket'), [block(id, [1, 1, 0]), hopper], 'dropper'))
    assert.equal(s.cells[1].stock.items[0].id, 'minecraft:lava_bucket')
    assert.equal(s.world.bodies.size, 0)
    s.step(3)
    assert.equal(s.cells[1].stock.items.length, 0)
    assert.equal(s.cells[3].stock.items[0].id, 'minecraft:lava_bucket')
  }
  assert.equal(
    oneDrop(fire(feed(it('lava_bucket'), [], 'dropper'))).item.id,
    'minecraft:lava_bucket',
  )
})
test('vertical hull offsets differ from horizontal placement and portals have no solid face', () => {
  const cells = [
    block('water', [0, 1, 0]),
    block('water', [0, -1, 0]),
    block('water', [1, 0, 0]),
    block('nether_portal', [2, 0, 0]),
  ]
  const world = new MotionWorld([], cells, (p) =>
    cells.findIndex((c) => c.pos.join() === p.join()),
  )
  for (const id of ['birch_boat', 'bamboo_raft']) {
    assert.deepEqual(world.vehicleTarget([0, 0, 0], 4, id).pos, [0.5, 2.625, 0.5])
    assert.deepEqual(world.vehicleTarget([0, 0, 0], 5, id).pos, [0.5, 0.375, 0.5])
    assert.deepEqual(world.vehicleTarget([0, 0, 0], 0, id).pos, [1.75, 1.5, 0.5])
  }
  world.spawn([1.8, 0.2, 0.5], [0.35, 0, 0], it('stone'))
  world.step()
  assert.ok([...world.drops()][0].pos[0] > 2)
  world.step()
  assert.equal([...world.drops()].length, 0)
})
test('a loose item exits on its next entity tick after touching a portal, freeing its slot', () => {
  const s = new Circuit(
    [block('nether_portal', [17, 28, 34])],
    [
      {
        id: 'item',
        index: 0,
        pos: [18.365, 28.16778424291261, 34.522132810841626],
        velocity: [-1, 0.09092855982407878, 0.021690155046940194],
        small: false,
        gravity: true,
        item: it('white_stained_glass'),
      },
    ],
  )
  s.step()
  assert.ok(Math.abs(s.entityReadings()[0].pos[0] - 17.365) < 1e-10)
  s.setChunks({ fixed: {} })
  s.step()
  assert.equal(s.world.freeSlots(), entityLimit - 1)
  s.setChunks({})
  s.step()
  assert.equal(s.world.freeSlots(), entityLimit)
  const f = s.frame()
  assert.equal(f.entities[0].removed, true)
  assert.equal(f.reviews[0].kind, 'itemPortal')
  assert.equal(f.reviews[0].tick, 3)
  assert.equal(f.reviews[0].id, 'minecraft:white_stained_glass')
  s.step()
  assert.equal(s.frame().reviews[0].count, 1)
})
test('an upward dispenser stops a chest boat when the hull overlaps the next portal cell', () => {
  const src = feed(
    it('birch_chest_boat', 1, {
      components: {
        'minecraft:container': [{ slot: 0, item: { id: 'minecraft:diamond', count: 2 } }],
      },
    }),
    [
      block('stone_brick_stairs', [0, 2, 0], {
        half: 'bottom',
        shape: 'straight',
        waterlogged: 'true',
        facing: 'west',
      }),
      block('obsidian', [0, 3, 0]),
      block('nether_portal', [1, 3, 0], { axis: 'x' }),
    ],
  )
  src[1].state.facing = 'up'
  const s = fire(src)
  const [b] = s.frame().entities
  assert.equal(b.state, 'portal')
  assert.deepEqual(b.pos, [0.5, 3.585, 0.5])
  assert.equal(b.cargo[0].count, 2)
  assert.equal([...s.world.carts()].length, 0)
  s.world.launch(b.index, [0, 1, 0])
  s.step(20)
  assert.deepEqual(s.world.bodies.get(b.index).pos, b.pos)
  src.pop()
  assert.notEqual(fire(src).frame().entities[0].state, 'portal')
})
test('dispenser vs dropper, track and water fallback, chest boat cargo and orientation', () => {
  for (const name of ['minecart', 'oak_boat', 'bamboo_raft']) {
    assert.equal(oneDrop(fire(feed(it(name)))).item.id, 'minecraft:' + name)
    assert.equal(
      oneDrop(fire(feed(it(name), [rail([1, 1, 0])], 'dropper'))).item.id,
      'minecraft:' + name,
    )
  }
  const s = fire(
    feed(
      it('oak_chest_boat', 1, {
        components: {
          'minecraft:container': [{ slot: 0, item: { id: 'minecraft:diamond', count: 2 } }],
        },
      }),
      [block('water', [1, 1, 0], { level: '0' })],
    ),
  )
  s.step(45)
  const [b] = s.frame().entities
  assert.equal(b.vehicle, 'oak_chest_boat')
  assert.equal(b.yaw, -90)
  assert.equal(b.cargo[0].count, 2)
  assert.ok(b.pos[1] > 1.5 && b.pos[1] < 2)
})
test('a dispenser spawns a working hopper cart on a lower rail, reset and replay preserve its identity', () => {
  const cells = pistonLayout(
    feed(it('hopper_minecart'), [
      rail([1, 0, 0]),
      store('hopper', [1, -1, 0], [], { facing: 'down' }),
    ]),
  )
  assert.equal(pistonLayout(cells), cells)
  const core = new DebuggerCore()
  core.request({
    type: 'load',
    cells,
    probes: [],
    bodies: [],
    options: { physics: true, transport: true },
  })
  const run = () => {
    core.request({ type: 'input', index: 0, control: 'toggle', value: 0 })
    return core.request({ type: 'step', count: 4 }).entities
  }
  const first = run()
  assert.equal(first[0].vehicle, 'hopper_minecart')
  assert.equal(first[0].enabled, true)
  assert.deepEqual(first[0].cargo, [])
  assert.equal(first[0].pos[1], 1 / 16)
  assert.deepEqual(core.request({ type: 'reset' }).entities, [])
  assert.deepEqual(run(), first)
})
test('a passing cart and adjacent comparator match the four 1.21.4 detector edges', () => {
  const rails = Array.from({ length: 22 }, (_, i) =>
    rail([i + 1, 6, 7], 'east_west', i === 4 ? 'detector_rail' : 'rail'),
  )
  const c = new Circuit(
    [
      ...rails,
      block('comparator', [5, 6, 8], { facing: 'north', mode: 'compare', powered: 'false' }),
    ],
    [cart([2.5, 6.0625, 7.5], [0.4, 0, 0], [it('iron_ingot', 64)])],
  )
  const times = []
  for (let t = 1; t <= 40; t++) {
    const before = [c.power[4], c.power[22]]
    c.step()
    if (before[0] !== c.power[4] || before[1] !== c.power[22])
      times.push([t, c.power[4], c.power[22]])
  }
  assert.deepEqual(times, [
    [6, 15, 0],
    [8, 15, 3],
    [26, 0, 3],
    [28, 0, 0],
  ])
})
test('a powered rail launches from the conductive wall, even with glass or a gate opposite', () => {
  for (const front of ['oak_fence_gate', 'glass', 'air']) {
    const s = new Circuit(
      [
        block(
          front,
          [12, 8, 20],
          front === 'oak_fence_gate' ? { open: 'true', facing: 'north' } : {},
        ),
        block('powered_rail', [12, 8, 21], {
          shape: 'north_south',
          powered: 'true',
          waterlogged: 'true',
        }),
        block('white_concrete', [12, 8, 22]),
        block('stone', [12, 7, 21]),
        block('redstone_block', [13, 8, 21]),
      ],
      [cart([12.5, 8.0625, 21.51], [0, 0, 0], [it('iron_ingot', 8)])],
    )
    const b = s.world.bodies.get(0)
    s.step()
    assert.equal(b.velocity[2], -0.02)
    s.step(7)
    // At the edge the cart touches both the ground and water.
    assert.ok(Math.abs(b.pos[2] - (front === 'glass' ? 21.49 : 20.589621109)) < 1e-6)
  }
})
test('default cart collisions match three Java 1.20.1 and 1.21.4 rail pairs at tick 3', () => {
  const rails = Array.from({ length: 25 }, (_, i) => rail([4 + i, 10, 28]))
  for (const [x, expected] of [
    [12.5, [11.519999981, -0.058693689, 12.550000001, 0.05833369]],
    [11.6, [10.506078738, -0.054785736, 11.762618351, 0.054640418]],
    [10.5, [11.653186815, 0.645399397, 11.325576388, 0.520013863]],
  ]) {
    const s = new Circuit(rails, [
      cart([10.5, 10.0625, 28.5], [0.4, 0, 0], [it('iron_ingot', 64)]),
      { ...cart([x, 10.0625, 28.5], [0, 0, 0], [it('iron_ingot', 8)]), index: 1 },
    ])
    s.step(3)
    const actual = [...s.world.carts()].flatMap((b) => [b.pos[0], b.velocity[0]])
    assert.equal(actual.length, 4)
    expected.forEach((n, i) => assert.ok(Math.abs(n - actual[i]) < 1e-6))
  }
})
test('contact damage is applied to a cart twice per tick, with decay between ticks', () => {
  for (const [fire, ticks] of [
    ['fire', 3],
    ['soul_fire', 2],
  ]) {
    const s = new Circuit(
      [block(fire, [0, 1, 0]), block('stone', [0, 0, 0])],
      [cart([0.5, 1, 0.5])],
    )
    s.step(ticks - 1)
    assert.ok(s.world.bodies.has(0))
    s.step()
    assert.equal(s.world.bodies.has(0), false)
  }
})
test('an overlapping train traverses a drop and unloads without carts rebounding out of the chute', () => {
  const cells = [
    block('redstone_block', [0, 2, 4]),
    block('powered_rail', [0, 3, 4], { shape: 'ascending_south', powered: 'true' }),
    block('white_concrete', [0, 3, 5]),
    block('soul_sand', [0, 2, 3]),
    block('activator_rail', [0, 3, 3], { shape: 'north_south', powered: 'true' }),
    block('stone_brick_wall', [0, 2, 1], { up: 'true' }),
    block('stone_brick_wall', [0, 3, 1], { up: 'true' }),
    block('chest', [0, 1, 2], { type: 'single', facing: 'south' }),
    block('lava_cauldron', [0, 0, 1]),
    block('powered_rail', [0, 0, 2], {
      shape: 'ascending_north',
      powered: 'false',
      waterlogged: 'true',
    }),
    block('glass', [0, 0, 3]),
    block('glass', [0, 1, 3]),
  ]
  const carts = Array.from({ length: 27 }, (_, index) => ({
    ...cart([0.5, 3.5525, 4.49], [0, 0, 0], [it('iron_ingot', 64 - index * 2)]),
    index,
  }))
  const s = new Circuit(cells, carts)
  const initial = liveStock(s)
  for (let t = 1; t <= 20; t++) {
    const previous = new Map([...s.world.carts()].map((c) => [c.index, c.pos[2]]))
    s.step()
    for (const c of s.world.carts()) {
      assert.ok(c.velocity.every(Number.isFinite))
      assert.ok(Math.abs(c.pos[2] - previous.get(c.index)) <= 0.400001)
    }
  }
  assert.equal([...s.world.carts()].length, 0)
  assert.deepEqual(liveStock(s), initial)
})
test('a cart in a frozen chunk neither moves nor pushes a ticking neighbor', () => {
  const s = new Circuit(
    [rail([15, 0, 0]), rail([16, 0, 0])],
    [cart([15.4, 0.0625, 0.5], [0.4, 0, 0]), { ...cart([16.5, 0.0625, 0.5]), index: 1 }],
    { chunks: { overrides: { '1,0': 'block' } } },
  )
  s.step()
  const [active, frozen] = [...s.world.carts()]
  assert.equal(active.pos[0], 15.8)
  assert.ok(active.velocity[0] > 0)
  assert.deepEqual(frozen.velocity, [0, 0, 0])
  assert.equal(frozen.pos[0], 16.5)
})
test('the sloped unloader recovers the cart itself at tick 16 and returns it to the dropper at 38', () => {
  const cells = [
    store('dropper', [6, 16, 8], [], { facing: 'up', triggered: 'false' }),
    ...[9, 10, 11].map((z) =>
      store('hopper', [6, 16, z], [], { facing: 'north', enabled: 'true' }),
    ),
    block('packed_ice', [6, 16, 12]),
    block('lava_cauldron', [6, 17, 11]),
    ...[9, 10].map((z) => block('composter', [6, 17, z], { level: '0' })),
    block('powered_rail', [6, 17, 12], {
      shape: 'north_south',
      waterlogged: 'true',
      powered: 'false',
    }),
    block('white_stained_glass', [6, 17, 13]),
    block('white_concrete', [6, 18, 7]),
    block('white_concrete', [6, 18, 10]),
    block('quartz_slab', [6, 18, 11], { type: 'bottom' }),
    block('quartz_stairs', [6, 18, 12], { facing: 'south', half: 'bottom', shape: 'straight' }),
    ...[
      [18, 8],
      [18, 9],
      [19, 10],
    ].flatMap(([y, z]) => [
      block('powered_rail', [6, y, z], {
        shape: z === 9 ? 'ascending_south' : 'north_south',
        powered: 'true',
      }),
      block('redstone_block', [7, y, z]),
    ]),
  ]
  const s = new Circuit(cells, [cart([6.5, 18.1, 8.5], [0, 0, 0], [it('iron_ingot', 8)])])
  const initial = liveStock(s)
  s.step(15)
  assert.ok(s.world.bodies.has(0))
  for (const [elapsed, index] of [
    [1, 3],
    [8, 2],
    [7, 1],
    [7, 0],
  ]) {
    s.step(elapsed)
    assert.equal(s.world.bodies.has(0), false)
    assert.equal(s.cells[index].stock.items[0]?.id, 'minecraft:hopper_minecart')
    assert.deepEqual(liveStock(s), initial)
  }
})
test('cauldron edge destroys only the touching cart on tick 2, without losing inventory', () => {
  for (const [kind, z, broken] of [
    ['lava_cauldron', 7.1775, true],
    ['cauldron', 7.1775, false],
    ['lava_cauldron', 7.6, false],
  ]) {
    const cells = [
      block(kind, [2, 6, 6]),
      {
        ...rail([2, 6, 7], 'ascending_north', 'powered_rail'),
        state: { shape: 'ascending_north', powered: 'false', waterlogged: 'true' },
      },
      block('chest', [2, 7, 7], { waterlogged: 'true', type: 'single', facing: 'north' }),
    ]
    const s = new Circuit(cells, [cart([2.5, 7.98, z], [0, 0, 0], [it('iron_ingot', 64)])])
    const initial = liveStock(s)
    s.step()
    assert.equal([...s.world.carts()].length, 1)
    s.step()
    assert.equal([...s.world.carts()].length, broken ? 0 : 1)
    assert.deepEqual(liveStock(s), initial)
    if (broken) assert.ok([...s.world.drops()].length >= 4)
  }
})
test('a hopper under a cauldron can recover an overlapping cart item through the edge', () => {
  for (const [id, expected] of [
    ['lava_cauldron', 1],
    ['cauldron', 1],
    ['stone', 0],
  ]) {
    const s = new Circuit(
      [
        store('hopper', [0, 0, 0], [], { facing: 'down', enabled: 'true' }),
        block(id, [0, 1, 0]),
        block('packed_ice', [0, 0, 1]),
      ],
      [
        {
          index: 0,
          id: 'item',
          item: it('hopper_minecart'),
          pos: [0.5, 1.0625, 1.01],
          velocity: [0, 0, 0],
          gravity: true,
          small: false,
        },
      ],
    )
    const initial = liveStock(s)
    s.step()
    assert.equal(s.cells[0].stock.items.length, expected, id)
    assert.deepEqual(liveStock(s), initial)
  }
})
test('two-filter sorter through overflow matches 152 vanilla 1.21.4 inventory records over 400 gt', () => {
  const { parts } = decode(sorter(), 'Sort')
  const c = new Circuit(describeCircuit(parts, network(parts)).cells)
  const last = new Map(),
    log = []
  for (let t = 0; t <= 400; t++) {
    if (t) c.step()
    for (const p of c.cells)
      if (p.stock) {
        const s = p.stock.items
            .map((it) => it.slot + ':' + it.id.slice(10) + '*' + it.count)
            .join(' '),
          k = p.pos.join()
        if ((last.get(k) ?? '') !== s) log.push([t, k, s].join('\t'))
        last.set(k, s)
      }
  }
  assert.equal(last.get('1,1,1'), '0:iron_ingot*8')
  assert.equal(last.get('3,1,1'), '0:gold_ingot*8')
  assert.equal(last.get('5,4,1'), '0:stone*4')
  assert.equal(log.length, 152)
  // Normalized server TSV, one CRLF per record and no trailing spaces.
  assert.equal(
    createHash('sha256')
      .update(log.join('\r\n') + '\r\n')
      .digest('hex'),
    'a5b3b5c63aceabe5776c70320de003e449fd25a787c906fe7b5fe392726bc1bc',
  )
})
