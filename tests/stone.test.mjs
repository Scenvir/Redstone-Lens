import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Circuit } from '../src/simulator.ts'
import { Lens } from '../api/lens.mjs'
import { setup, lines, last, pitch } from './vanilla-stone/machine.mjs'
import { check } from './vanilla-stone/check.mjs'
import { traceChannels } from './vanilla-stone/channels.mjs'

const read = (name) =>
  readFileSync(new URL('./vanilla-stone/' + name, import.meta.url), 'utf8').trim()
for (const [version, label] of [
  [4189, '1.21.4'],
  [5136, '26.4'],
]) {
  test(
    'Java ' +
      label +
      ': stone production, every cell of sixteen lanes on every tick including moving payloads',
    () => {
      assert.equal(check(version, read('trace.tsv')), 19 * 3 * pitch * lines * last)
    },
  )
  test(
    'Java ' +
      label +
      ': fourteen liquid channels, every gt 0..155, including blue ice, obsidian, basalt and cobblestone',
    () => {
      assert.deepEqual(traceChannels(version), read(label + '-channels.tsv').split(/\r?\n/))
    },
  )
}

test('stone can move repeatedly and retain its own identity while fresh water occupies the same cell', async () => {
  const { file } = setup(5136, 1)
  const bytes = file.buffer
  const s = await Lens.from(bytes, { waterFlow: true })
  const lever = s.at(0, 1, 1)
  lever.toggle()
  s.step(4)
  lever.toggle()
  s.step(25)
  const start = s.snapshot()
  const before = s.at(6, 1, 1)
  assert.equal(before.id, 'water')
  s.step()
  assert.equal(before.id, 'stone')
  s.step(22)
  assert.deepEqual(before.pos, [7, 1, 1])
  assert.equal(s.at(6, 1, 1).id, 'water')
  assert.notEqual(s.at(6, 1, 1).index, before.index)
  const copy = await Lens.from(await s.serialize())
  copy.step(last - copy.tick)
  assert.equal(copy.find('stone').length, 13)
  s.restore(start)
  assert.equal(before.id, 'water')
  s.step(last - s.tick)
  assert.deepEqual(
    copy.find('stone').map((b) => b.read()),
    s.find('stone').map((b) => b.read()),
  )
  const dry = await Lens.from(bytes)
  dry.step(last)
  assert.equal(dry.find('stone').length, 1)
})

const cell = (id, pos, state = {}) => ({ id, pos, state })

test('a dispenser source solidifies into a movable block independent of the fixed bucket slot', () => {
  const item = {
    slot: 0,
    id: 'minecraft:water_bucket',
    count: 1,
    data: { Slot: 0, id: 'minecraft:water_bucket', count: 1 },
  }
  const s = new Circuit(
    [
      cell('lever', [-1, 0, 0], { powered: 'false' }),
      {
        ...cell('dispenser', [0, 0, 0], { triggered: 'false', facing: 'east' }),
        storage: true,
        stock: { items: [item], size: 9, readyAt: 0 },
      },
      cell('lava', [1, 1, 0], { level: '0' }),
      cell('piston', [1, 0, -1], { facing: 'south', extended: 'false' }),
      cell('lever', [1, 0, -2], { powered: 'false' }),
      cell('glass', [1, 1, 1]),
      cell('glass', [1, 1, -1]),
      cell('glass', [0, 1, 0]),
    ],
    [],
    { waterFlow: { min: [0, 0, -1], max: [1, 1, 1] } },
  )
  s.input(0, 'toggle')
  s.step(4)
  const slot = s.cells[1].boxSlot
  assert.equal(s.blockIndex([1, 0, 0]), slot)
  s.step(26)
  const stone = s.blockIndex([1, 0, 0])
  assert.equal(s.cells[stone].id, 'stone')
  assert.equal(s.cells[slot].hidden, true)
  assert.notEqual(stone, slot)
  assert.equal(s.conductor[stone], 1)
  s.input(4, 'toggle')
  s.step(3)
  assert.equal(s.blockIndex([1, 0, 1]), stone)
})

test('Overworld lava starts at 30 gt, respects frozen chunks and can fill a lava-only projection', () => {
  const s = new Circuit([cell('lava', [0, 0, 0], { level: '0' })], [], {
    waterFlow: { min: [0, 0, 0], max: [4, 0, 0] },
  })
  s.setChunks({ fixed: {} })
  s.step(90)
  assert.equal(s.blockIndex([1, 0, 0]), -1)
  assert.equal(s.scheduledTicks().fluid[0].due, 30)
  s.setChunks({})
  s.step()
  const j = s.blockIndex([1, 0, 0])
  assert.equal(s.cells[j]?.id, 'lava')
  assert.equal(s.cells[j].state.level, '2')
  assert.equal(s.frame().changes.find((c) => c.index === j)?.fluidId, 'lava')
  s.step(90)
  assert.equal(s.cells[s.blockIndex([3, 0, 0])].state.level, '6')
  assert.equal(s.blockIndex([4, 0, 0]), -1)
})

test('observer replacement exposes a powered wire arm to the original TNT before its copy lands', () => {
  const s = new Circuit(
    [
      cell('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
      cell('tnt', [1, 0, 0]),
      cell('observer', [2, 0, 0], { facing: 'north', powered: 'false' }),
      cell('redstone_wire', [2, 0, 1], {
        north: 'side',
        east: 'side',
        south: 'none',
        west: 'none',
        power: '0',
      }),
      cell('redstone_wire', [3, 0, 1], {
        north: 'none',
        east: 'side',
        south: 'none',
        west: 'side',
        power: '0',
      }),
      cell('note_block', [1, 0, 1], { instrument: 'harp', powered: 'false', note: '0' }),
      cell('lever', [2, 0, -1], { powered: 'false', face: 'floor' }),
      cell('lever', [-1, 0, 0], { powered: 'false', face: 'floor' }),
      cell('stone', [2, -1, 1]),
      cell('stone', [3, -1, 1]),
    ],
    [],
    { seed: 0 },
  )
  s.input(6, 'toggle')
  s.step(2)
  assert.equal(s.power[3], 15)
  assert.equal(s.cells[3].state.west, 'none')
  s.input(7, 'toggle')
  s.step()
  assert.equal(s.entityReadings()[0].fuse, 79)
  assert.equal(s.cells[3].state.west, 'side')
  assert.equal(s.blockIndex([2, 0, 0]), 1)
  s.step(2)
  assert.equal(s.cells[4].state.north, 'none')
  assert.equal(s.cells[2].state.powered, 'false')
})

test('a piston changes the height of just the uncovered wall arm, then restores it on landing', () => {
  const s = new Circuit([
    cell('lever', [-1, 1, 0], { powered: 'false' }),
    cell('piston', [0, 1, 0], { facing: 'east', extended: 'false' }),
    cell('cobblestone_wall', [0, 0, 0], {
      east: 'tall',
      west: 'none',
      north: 'tall',
      south: 'none',
      up: 'true',
      waterlogged: 'false',
    }),
    cell('stone', [0, 0, -1]),
    cell('stone', [1, 0, 0]),
  ])
  const arms = () => [s.cells[2].state.east, s.cells[2].state.north]
  s.input(0, 'toggle')
  s.step(3)
  assert.deepEqual(arms(), ['low', 'tall'])
  s.input(0, 'toggle')
  s.step(2)
  assert.deepEqual(arms(), ['low', 'tall'])
  s.step()
  assert.deepEqual(arms(), ['tall', 'tall'])
})

test('a waterlogged leaf blocks its own outflow while still forming cobblestone against flowing lava', () => {
  const s = new Circuit(
    [
      cell('oak_leaves', [0, 1, 0], { waterlogged: 'true', persistent: 'true', distance: '7' }),
      cell('lava', [2, 1, 0], { level: '0' }),
      cell('stone', [2, 0, 0]),
    ],
    [],
    { refreshOnLoad: true, waterFlow: { min: [0, 0, 0], max: [2, 1, 0] } },
  )
  s.step(29)
  assert.equal(s.blockIndex([0, 0, 0]), -1)
  assert.equal(s.blockIndex([1, 1, 0]), -1)
  s.step()
  assert.equal(s.cells[s.blockIndex([1, 1, 0])].id, 'cobblestone')
})

test('a pulse around the observer output wakes a nearby lava source before its own neighbor changes', () => {
  const s = new Circuit(
    [
      cell('lever', [0, 2, 0], { powered: 'false' }),
      cell('observer', [0, 1, 0], { facing: 'up', powered: 'false' }),
      cell('observer', [0, 0, 0], { facing: 'up', powered: 'false' }),
      cell('lava', [1, 0, 0], { level: '0' }),
    ],
    [],
    { waterFlow: { min: [0, 0, 0], max: [1, 0, 0] } },
  )
  s.step(30)
  assert.deepEqual(s.scheduledTicks().fluid, [])
  s.input(0, 'toggle')
  s.step(2)
  assert.equal(s.scheduledTicks().fluid[0].due, 62)
  s.step(2)
  assert.equal(s.scheduledTicks().fluid[0].due, 62)
})

for (const [version, vertical, horizontal] of [
  [4189, -0.03974558524007728, 0.013989365130191212],
  [5136, -0.039759553299823544, 0.013988813422105057],
])
  test(
    version + ' TNT accelerates after drag across shallow falling and horizontal streams',
    () => {
      const s = new Circuit(
        [
          cell('tnt', [4, 1, 0]),
          cell('water', [0, 1, 0], { level: '2' }),
          cell('water', [0, 0, 0], { level: '8' }),
          cell('stone', [1, 0, 0]),
          cell('water', [0, 1, -1], { level: '1' }),
        ],
        [],
        { dataVersion: version, seed: 0 },
      )
      s.world.prime([0, 1, 0])
      const b = s.world.bodies.get(-1)
      b.velocity.fill(0)
      // The TNT enters 0.04 blocks of falling water below a southbound current.
      s.step()
      assert.ok(Math.abs(b.velocity[1] - vertical) < 1e-12)
      assert.ok(Math.abs(b.velocity[2] - horizontal) < 1e-12)
    },
  )
