import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeCircuit } from '../src/circuit.ts'
import { Circuit } from '../src/simulator.ts'
import { inventory, fromTree } from '../src/litematic.ts'
import { known, network } from '../src/inspection.ts'
import { craftResult } from '../src/crafter.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { edited, validateEdits, palette } from '../src/editing.ts'
import { decode } from '../src/litematic.ts'
import { exportSchematic, createSchematic } from '../src/schematic.ts'
import { choices } from '../src/catalog.ts'
import { orient } from '../src/assist.ts'
import { entityLimit, primedLimit } from '../src/motion.ts'

test('editing an empty crafter slot preserves its orientation and typed mask on export', () => {
  const c = palette.find((p) => p.id === 'minecraft:crafter')
  assert.equal(choices(c).find((r) => r.key === 'orientation').options.length, 12)
  const pos = [0, 0, 0],
    block = orient(c, pos, undefined, [1, -0.5, 0])
  assert.equal(block.state.orientation, 'west_up')
  assert.equal(orient(c, pos, undefined, [1, -2, 0]).state.orientation, 'up_east')
  assert.equal(orient(c, pos, undefined, [1, 2, 0]).state.orientation, 'down_west')
  const bytes = createSchematic({ name: 'clock', author: '', size: [2, 2, 2], version: 4189 })
  const base = decode(bytes, 'clock')
  const past = [
    { pos, block },
    { pos, stock: { slot: 4, disabled: true } },
  ]
  validateEdits(past)
  const output = decode(exportSchematic({ base, past, future: [] }, bytes), 'clock')
  assert.deepEqual(output.parts[0].nbt.disabled_slots, new Int32Array([4]))
  assert.equal(cells(output.parts)[0].analog, 1)
  const put = { pos, stock: { slot: 4, id: 'minecraft:chest', count: 1 } }
  assert.throws(() => edited(output, [put]), /启用/)
  const fixed = edited(output, [{ pos, stock: { slot: 4, disabled: false } }, put])
  assert.deepEqual(fixed.parts[0].nbt.disabled_slots, new Int32Array())
  assert.throws(() => edited(fixed, [past[1]]), /空槽/)
  assert.throws(() => validateEdits([{ pos, stock: { slot: 2, disabled: 'true' } }]))
  assert.throws(() =>
    validateEdits([{ pos, stock: { slot: 2, disabled: false, id: 'minecraft:stone', count: 1 } }]),
  )
})
test('entity and TNT budgets do not share slots, failures retain tick and coordinates after expiry', () => {
  const tnt = Array.from({ length: primedLimit + 1 }, (_, i) => [
    part('tnt', [i * 3, 1, 0]),
    part('redstone_block', [i * 3, 0, 0]),
  ]).flat()
  const stands = Array.from({ length: entityLimit }, (_, index) => ({
    index,
    id: 'armor_stand',
    pos: [index * 3, 3, 5],
    velocity: [0, 0, 0],
    gravity: false,
    small: false,
  }))
  const s = new Circuit(cells(tnt), stands, { refreshOnLoad: true })
  const full = s.frame().capacity
  assert.deepEqual(full, {
    moving: entityLimit,
    primed: primedLimit,
    failedPrime: { count: 1, tick: 0, pos: [primedLimit * 3, 1, 0] },
  })
  s.step(80)
  assert.deepEqual(s.frame().capacity, { ...full, primed: 0 })
})
test('a pane or iron bars attach only after the head arrives, then release on retraction', () => {
  for (const id of ['white_stained_glass_pane', 'glass_pane', 'iron_bars']) {
    const s = start([
      part('lever', [7, 5, 5], { face: 'wall', facing: 'east', powered: 'false' }),
      part('piston', [6, 5, 5], { facing: 'west', extended: 'false' }),
      part(id, [4, 5, 5], {
        east: 'false',
        north: 'true',
        south: 'false',
        west: 'false',
        waterlogged: 'false',
      }),
      part('observer', [4, 5, 4], { facing: 'south', powered: 'false' }),
      part(
        'dropper',
        [4, 5, 3],
        { facing: 'north', triggered: 'false' },
        { Items: [item(0, 'stone')] },
      ),
      barrel([], [4, 5, 2]),
    ])
    s.step(2)
    assert.equal(s.cells[2].state.east, 'false')
    s.step()
    assert.equal(s.cells[2].state.east, 'true')
    s.step()
    s.input(0, 'toggle')
    s.step()
    assert.equal(s.cells[2].state.east, 'false')
    assert.equal(s.power[3], 15)
    s.step(4)
    assert.deepEqual(slots(s, 5), [[0, 'stone', 1]])
  }
})
test('wall side under an observer regains its tall connection after an upward base retracts', () => {
  const s = new Circuit(
    cells([
      part('lever', [2, 1, 0], { face: 'wall', facing: 'east', powered: 'true' }),
      part('sticky_piston', [1, 1, 0], { facing: 'up', extended: 'true' }),
      part('stone_brick_wall', [0, 1, 0], {
        east: 'none',
        north: 'tall',
        south: 'tall',
        west: 'tall',
        up: 'true',
      }),
      part('observer', [0, 2, 0], { facing: 'down', powered: 'false' }),
      part(
        'dropper',
        [0, 3, 0],
        { facing: 'east', triggered: 'false' },
        { Items: [item(0, 'stone')] },
      ),
      barrel([], [1, 3, 0]),
    ]),
  )
  s.input(0, 'toggle')
  s.step(3)
  assert.equal(s.cells[2].state.east, 'tall')
  assert.equal(s.cells[2].state.up, 'false')
  s.step(2)
  assert.equal(s.power[3], 15)
  s.step(4)
  assert.deepEqual(slots(s, 5), [[0, 'stone', 1]])
})

const part = (id, pos, state = {}, nbt) => ({
  id: 'minecraft:' + id,
  kind: 'block',
  pos,
  state,
  nbt,
  items: inventory(nbt),
})
const item = (Slot, id, count = 1, rest = {}) => ({ Slot, id: 'minecraft:' + id, count, ...rest })
const button = part('stone_button', [3, 5, 5], { face: 'wall', facing: 'west', powered: 'false' })
const log = [item(0, 'oak_log', 3)]
const ring = [0, 1, 2, 3, 5, 6, 7, 8].map((slot) => item(slot, 'oak_planks'))
const shell = [item(1, 'shulker_shell', 4), item(4, 'chest', 4), item(7, 'shulker_shell', 4)]
const crafter = (Items = log, disabled = [], orientation = 'east_up', pos = [4, 5, 5]) =>
  part(
    'crafter',
    pos,
    { orientation, triggered: 'false', crafting: 'false' },
    { Items, disabled_slots: new Int32Array(disabled) },
  )
const barrel = (Items = [], pos = [5, 5, 5]) => part('barrel', pos, { facing: 'up' }, { Items })
const cells = (parts) => describeCircuit(parts, network(parts)).cells
function start(parts, options = {}) {
  const s = new Circuit(cells(parts), [], options)
  s.input(0, 'toggle')
  return s
}
const slots = (s, i) => s.cells[i].stock.items.map((it) => [it.slot, it.id.slice(10), it.count])

// These fixtures mirror the two vanilla server runs, including orientation,
// trigger placement and the delivery tick. No resource pack is required.
test('CraftBox: 4 gt delay, one item per ingredient, animation clears on gt 9', () => {
  const s = start([button, crafter(shell, [0, 2, 3, 5, 6, 8], 'up_west'), barrel([], [4, 6, 5])])
  assert.equal(s.cells[1].analog, 9)
  s.step(3)
  assert.deepEqual(slots(s, 2), [])
  s.step()
  assert.deepEqual(
    slots(s, 1).map((a) => a[2]),
    [3, 3, 3],
  )
  assert.deepEqual(slots(s, 2), [[0, 'shulker_box', 1]])
  assert.equal(s.cells[1].state.crafting, 'true')
  s.step(4)
  assert.equal(s.cells[1].state.crafting, 'true')
  s.step()
  assert.equal(s.cells[1].state.crafting, 'false')
  assert.equal(s.cells[1].state.triggered, 'true')
  s.step(11)
  assert.equal(s.cells[1].state.triggered, 'false')
  assert.equal(s.frame().totals.crafted, 1)
})
test('CraftPlanks: disabled centre stays free, repeated pulses fill the ring evenly', () => {
  const a = crafter(log, [1, 2, 3, 4, 5, 6, 7, 8], 'up_west')
  const b = crafter([], [4], 'east_up', [4, 6, 5])
  const parts = [button, a, b]
  assert.ok(network(parts).outputs.get(a).has(b))
  const s = start(parts)
  s.step(4)
  assert.deepEqual(
    slots(s, 2).map((a) => a[0]),
    [0, 1, 2, 3],
  )
  assert.equal(s.cells[2].analog, 5)
  s.step(16)
  s.input(0, 'toggle')
  s.step(4)
  // The same button also strongly powers the receiving crafter. Its second
  // scheduled tick now sees the complete ring and immediately uses it.
  assert.deepEqual(slots(s, 2), [])
  assert.equal(s.cells[2].analog, 1)
  assert.deepEqual(
    Array.from(s.world.drops(), (b) => b.item.id),
    ['minecraft:chest'],
  )
  assert.equal(s.cells[1].stock.items[0].count, 1)
  assert.equal(a.nbt.Items[0].count, 3)
})
test('CraftChest: direct power through a crafter enables same-tick chained output', () => {
  const s = start([
    button,
    crafter(ring, [4]),
    crafter(
      shell.filter((i) => i.Slot !== 4),
      [0, 2, 3, 5, 6, 8],
      'up_west',
      [5, 5, 5],
    ),
  ])
  s.step(4)
  assert.equal(s.frame().totals.crafted, 2)
  assert.equal(s.cells[1].analog, 1)
  assert.equal(s.cells[2].analog, 8)
  assert.deepEqual(slots(s, 2), [
    [1, 'shulker_shell', 3],
    [7, 'shulker_shell', 3],
  ])
  assert.deepEqual(
    Array.from(s.world.drops(), (b) => b.item.id),
    ['minecraft:shulker_box'],
  )
})
test('CraftFeed: hopper fills empty slots and then the smallest compatible stack', () => {
  const h = part(
    'hopper',
    [4, 6, 5],
    { facing: 'down', enabled: 'true' },
    { Items: [item(0, 'oak_planks', 10)] },
  )
  const s = new Circuit(cells([h, crafter([], [4]), barrel()]))
  s.step(72)
  assert.deepEqual(
    slots(s, 1).map((a) => a[2]),
    [2, 1, 1, 1, 1, 1, 1, 1],
  )
  s.step()
  assert.deepEqual(
    slots(s, 1).map((a) => a[2]),
    [2, 2, 1, 1, 1, 1, 1, 1],
  )
  assert.equal(s.cells[1].analog, 9)
  assert.equal(
    s.cells[1].stock.items.some((it) => it.slot === 4),
    false,
  )
})
test('CraftPulse and CraftQC: falling edge does not cancel a pending craft, diagonal power does not start one', () => {
  const lever = part('lever', button.pos, button.state)
  const s = new Circuit(cells([lever, crafter(), barrel()]), [], { physics: false })
  s.input(0, 'pulse', 2)
  s.step(4)
  assert.equal(s.cells[1].state.triggered, 'false')
  assert.deepEqual(slots(s, 2), [[0, 'oak_planks', 4]])
  const q = start([
    button,
    part('stone', [4, 5, 5]),
    crafter(log, [], 'east_up', [5, 4, 5]),
    barrel([], [6, 4, 5]),
  ])
  q.step(24)
  assert.equal(q.cells[2].stock.items[0].count, 3)
  assert.deepEqual(slots(q, 3), [])
})
test('CraftDrop: one product stack, including overflow, and no partial consumption on spawn failure', () => {
  const full = Array.from({ length: 27 }, (_, n) =>
    n ? item(n, 'stone', 64) : item(n, 'oak_planks', 63),
  )
  for (const mode of ['open', 'partial', 'full', 'no entities', 'no space']) {
    const target =
      mode === 'open'
        ? []
        : [barrel(mode === 'full' ? full.map((i, n) => (n ? i : item(n, 'oak_planks', 64))) : full)]
    const s = start([button, crafter(), ...target], { physics: mode !== 'no entities' })
    if (mode === 'no space') s.world.spawn = () => false
    s.step(4)
    if (mode.startsWith('no ')) {
      assert.equal(s.cells[1].stock.items[0].count, 3)
      assert.equal(s.cells[2].stock.items[0].count, 63)
      assert.equal(s.frame().totals.crafted, undefined)
      assert.equal(s.cells[1].state.crafting, 'false')
    } else {
      const n = mode === 'partial' ? 3 : 4
      assert.deepEqual(
        Array.from(s.world.drops(), (b) => [b.item.id, b.item.count]),
        [['minecraft:oak_planks', n]],
      )
      assert.equal(s.frame().totals.ejected, n)
      assert.equal(s.cells[1].stock.items[0].count, 2)
      if (target.length) assert.equal(s.cells[2].stock.items[0].count, 64)
    }
  }
})
test('only the supported plain recipes match, with exact shaped positions', () => {
  const result = (Items) => craftResult(inventory({ Items }))
  for (const offset of [0, 1, 2])
    assert.equal(
      result(shell.map((i, n) => ({ ...i, Slot: offset + 3 * n }))).id,
      'minecraft:shulker_box',
    )
  assert.equal(result([item(5, 'stripped_warped_stem')]).id, 'minecraft:warped_planks')
  assert.equal(result([...ring.slice(0, 7), item(8, 'birch_planks')]).id, 'minecraft:chest')
  for (const bad of [
    [item(0, 'birch_leaves')],
    [item(0, 'oak_log', 1, { components: { custom_data: {} } })],
    [item(0, 'oak_log', 1, { tag: { x: 1 } })],
    ring.slice(1),
    [...ring.slice(0, 7), item(4, 'oak_planks')],
    shell.map((i, Slot) => ({ ...i, Slot })),
  ]) {
    assert.equal(result(bad), undefined)
    const s = start([button, crafter(bad), barrel()])
    s.step(4)
    assert.equal(s.cells[1].stock.items.length, bad.length)
    assert.deepEqual(slots(s, 2), [])
  }
  for (const disabled of [[0], [9], [1, 1], [-1]])
    assert.equal(cells([crafter(log, disabled)])[0].stock, undefined)
})
test('comparator reads enabled filled slots plus disabled slots, rewind restores recipe and timer', () => {
  const src = cells([
    button,
    crafter(ring, [4]),
    barrel(),
    part('comparator', [4, 5, 6], { facing: 'north', mode: 'compare', powered: 'false' }),
  ])
  const core = new DebuggerCore()
  core.request({ type: 'load', cells: src, probes: [] })
  const action = { type: 'input', index: 0, control: 'toggle', value: 0 }
  for (let n = 0; n < 2; n++) {
    core.request(action)
    core.request({ type: 'step', count: 2 })
    assert.equal(core.sim.power[3], 9)
    core.request({ type: 'step', count: 4 })
    assert.equal(core.sim.power[3], 1)
    assert.deepEqual(slots(core.sim, 2), [[0, 'chest', 1]])
    core.request({ type: 'reset' })
    assert.equal(core.sim.cells[1].stock.crafter.remaining, 0)
    assert.equal(core.sim.cells[1].stock.items.length, 8)
    assert.equal(core.sim.frame().totals.crafted, undefined)
  }
})
test('saved enabled flag survives ordinary load until the first real update', () => {
  const source = cells([
    part('hopper', [0, 1, 0], { enabled: 'true', facing: 'east' }, { Items: log }),
    part('redstone_block', [0, 2, 0]),
    barrel([], [1, 1, 0]),
  ])
  const s = new Circuit(source)
  s.step()
  assert.equal(slots(s, 2).length, 1)
  s.input(0, 'update')
  s.step(8)
  assert.equal(s.cells[0].state.enabled, 'false')
  assert.equal(slots(s, 2)[0][2], 1)
  const refreshed = new Circuit(source, [], { refreshOnLoad: true })
  refreshed.step()
  assert.deepEqual(slots(refreshed, 2), [])
})
test('only exact coordinate-only legacy vanilla shulker tags imply an empty box', () => {
  const xyz = { x: 0, y: 0, z: 0 }
  const partFor = (tag, version = 2975, Name = 'minecraft:white_shulker_box') =>
    fromTree(
      {
        MinecraftDataVersion: version,
        Regions: {
          R: {
            Position: xyz,
            Size: { x: 1, y: 1, z: 1 },
            TileEntities: tag ? [tag] : [],
            BlockStatePalette: [{ Name }],
            BlockStates: new DataView(new ArrayBuffer(8)),
          },
        },
      },
      'test',
    ).parts[0]
  const p = partFor(xyz)
  assert.ok(known(p))
  assert.equal(xyz.id, undefined)
  assert.ok(cells([p])[0].deployed)
  for (const other of [
    partFor(undefined),
    partFor(xyz, 0),
    partFor(xyz, 4189),
    partFor(xyz, 2975, 'mod:shulker_box'),
    partFor({ ...xyz, LootTable: 'loot' }),
    partFor({ ...xyz, foo: 1 }),
    partFor({ ...xyz, x: '0' }),
  ])
    assert.ok(!known(other))
})
test('descending powered rail notifies the lower observer first in a four-dropper lift', () => {
  const droppers = [16, 17, 18].map((y) =>
    part('dropper', [6, y, 5], { facing: 'up', triggered: 'false' }, { Items: [] }),
  )
  const see = (pos, facing) => part('observer', pos, { facing, powered: 'false' })
  const rail = (pos, shape) =>
    part('powered_rail', pos, { shape, powered: 'false', waterlogged: 'false' })
  const s = start([
    part('stone_button', [4, 19, 5], { face: 'floor', facing: 'north', powered: 'false' }),
    rail([4, 17, 5], 'east_west'),
    rail([3, 16, 5], 'ascending_east'),
    see([3, 15, 5], 'up'),
    see([4, 16, 5], 'west'),
    see([5, 17, 5], 'west'),
    part(
      'dropper',
      [5, 16, 5],
      { facing: 'east', triggered: 'false' },
      { Items: [item(0, 'stone')] },
    ),
    ...droppers,
    barrel([], [6, 19, 5]),
    see([4, 18, 5], 'up'),
  ])
  s.step(7)
  assert.deepEqual(slots(s, 10), [])
  s.step()
  assert.deepEqual(slots(s, 10), [[0, 'stone', 1]])
  assert.equal(s.frame().totals.moved, 4)
})
