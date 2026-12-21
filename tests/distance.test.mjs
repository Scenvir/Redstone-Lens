import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Circuit } from '../src/simulator.ts'
import { connectionMask } from '../src/panes.ts'
import { mechanics } from '../src/vanilla.ts'

const cell = (id, x, y, z, state = {}) => ({ id, pos: [x, y, z], state })
const observer = (x, y, z, facing) => cell('observer', x, y, z, { facing, powered: 'false' })
const lever = (x, y, z) => cell('lever', x, y, z, { face: 'floor', powered: 'false' })
const scaffold = (x, y, z) =>
  cell('scaffolding', x, y, z, { bottom: 'false', distance: '0', waterlogged: 'false' })
const trapdoor = (x, y, z) =>
  cell('iron_trapdoor', x, y, z, { half: 'top', facing: 'north', powered: 'false', open: 'false' })
const read = (version, name) =>
  readFileSync(new URL('./vanilla-pearl/' + version + '-' + name + '.tsv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)

for (const [version, dataVersion] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  test(
    version +
      ' powered observer removal, pane replacement, gate over walls and trapdoor below scaffolding',
    () => {
      const cells = [
        cell('piston', 4, 200, 5, { facing: 'east', extended: 'false' }),
        cell('slime_block', 5, 200, 5),
        observer(5, 200, 4, 'down'),
        cell('stone', 5, 201, 4),
        cell('redstone_wire', 5, 202, 4, { power: '0' }),
        cell('piston', 4, 200, 11, { facing: 'east', extended: 'false' }),
        cell('glass', 5, 200, 11),
        cell('white_stained_glass', 6, 200, 11),
        cell('white_stained_glass_pane', 6, 200, 12, { north: 'true' }),
        observer(6, 201, 12, 'down'),
        cell('cherry_fence_gate', 12, 200, 4, { facing: 'west', powered: 'false', open: 'false' }),
        observer(12, 196, 4, 'up'),
        observer(12, 198, 12, 'down'),
        trapdoor(12, 199, 12),
        cell('glass', 11, 199, 12),
        scaffold(11, 200, 12),
        scaffold(12, 200, 12),
        observer(12, 201, 12, 'down'),
        lever(3, 200, 5),
        lever(3, 200, 11),
        lever(13, 200, 4),
        cell('note_block', 5, 201, 11, { instrument: 'hat', powered: 'false', note: '0' }),
        observer(5, 202, 11, 'down'),
      ]
      for (let y = 199; y >= 197; y--) {
        const height = y === 199 ? 'low' : 'tall'
        cells.push(
          cell('glass', 11, y, 4),
          cell('glass', 13, y, 4),
          cell('prismarine_wall', 12, y, 4, {
            east: height,
            west: height,
            north: 'none',
            south: 'none',
            up: 'true',
          }),
        )
      }
      const s = new Circuit(cells, [], { dataVersion })
      s.input(2, 'toggle')
      s.input(12, 'toggle')
      const actual = []
      for (let t = 0; t <= 12; t++) {
        if (t > 0) s.step()
        if (t === 2) for (const j of [18, 19, 20]) s.input(j, 'toggle')
        if (t === 6) s.input(20, 'toggle')
        actual.push(
          [
            t,
            s.power[4],
            s.cells[8].state.north,
            !!s.power[9],
            s.cells.at(cells.length - 1).state.up,
            !!s.power[11],
            s.cells[16].state.distance,
            s.cells[16].state.bottom,
            !!s.power[17],
            s.cells[21].state.instrument,
            !!s.power[22],
          ].join(' '),
        )
      }
      assert.deepEqual(actual, read(version, 'sides'))
    },
  )
  test(
    version + ' leaves and six-storey scaffold towers with and without fallback supports',
    () => {
      const expected = read(version, 'distance')
      for (const i of [0, 1]) {
        const cells = [
          lever(1, 200, 3),
          cell('sticky_piston', 2, 200, 3, { facing: 'east', extended: 'false' }),
          cell(i ? 'stripped_warped_stem' : 'oak_log', 3, 200, 3),
          observer(5, 200, 4, 'north'),
          observer(10, 200, 4, 'north'),
          lever(5, 199, 12),
          trapdoor(4, 199, 12),
          observer(4, 205, 13, 'north'),
        ]
        const leaves = Array.from({ length: 7 }, (_, j) =>
          cell(j % 2 ? 'birch_leaves' : 'oak_leaves', 5 + j, 200, 3, {
            distance: String(i ? 7 - j : 7),
            persistent: String(i === 0),
            waterlogged: 'false',
          }),
        )
        const tower = Array.from({ length: 6 }, (_, j) => scaffold(4, 200 + j, 12))
        cells.push(...leaves, ...tower)
        if (i) cells.push(cell('birch_wood', 12, 200, 3))
        else cells.push(cell('glass', 3, 199, 12), scaffold(3, 200, 12))
        const s = new Circuit(cells, [], { dataVersion, noDrops: true })
        const actual = []
        for (let t = 0; t <= 35; t++) {
          if (t > 0) s.step()
          if (t === 0 || t === 16) for (const j of [0, 5]) s.input(j, 'toggle')
          const line = s.cells.slice(8, 15)
          const stack = s.cells.slice(15, 21)
          for (const leaf of line) assert.equal(leaf.state.persistent, String(i === 0))
          const distances = line.map((c) => c.state.distance).join('')
          assert.equal(Array.from(s.power.slice(8, 15)).join(''), distances)
          actual.push(
            [
              i,
              t,
              distances,
              !!s.power[3],
              !!s.power[4],
              stack.map((c) => (c.hidden ? '.' : c.state.distance)).join(''),
              stack.map((c) => (c.hidden ? '.' : Number(c.state.bottom === 'true'))).join(''),
              !!s.power[7],
            ].join(' '),
          )
        }
        assert.deepEqual(
          actual,
          expected.filter((row) => row.startsWith(i + ' ')),
        )
      }
    },
  )
}

test('support tags and sturdy sides respect version and state', () => {
  assert.ok(mechanics(4189).leafSupport.has('stripped_crimson_hyphae'))
  assert.ok(!mechanics(4189).leafSupport.has('poplar_log'))
  assert.ok(mechanics(5023).leafSupport.has('poplar_log'))
  assert.ok(!mechanics().leafSupport.has('oak_planks'))
  assert.equal(connectionMask({ id: 'honey_block', state: {} }, 4189), 0)
  assert.equal(connectionMask({ id: 'honey_block', state: {} }, 5136) & 15, 15)
  for (const [type, mask] of [
    ['top', 16],
    ['bottom', 0],
    ['double', 511],
  ])
    assert.equal(connectionMask({ id: 'stone_slab', state: { type } }), mask)
})
test('a falling scaffold restores the saved reading before its next support check', () => {
  const s = new Circuit([
    cell('scaffolding', 0, 4, 0, { distance: '7', bottom: 'true', waterlogged: 'true' }),
    cell('stone', 0, 0, 0),
  ])
  s.input(0, 'update')
  s.step()
  assert.equal(s.cells[0].hidden, true)
  for (let n = 0; n < 30 && s.cells[0].hidden; n++) s.step()
  assert.deepEqual(s.cells[0].pos, [0, 1, 0])
  assert.equal(s.cells[0].state.waterlogged, 'false')
  assert.equal(s.power[0], 7)
  assert.equal(s.cells[0].state.distance, '7')
  s.step()
  assert.equal(s.power[0], 0)
  assert.equal(s.cells[0].state.bottom, 'false')
})

test('a carried pane sheds its old arm and connects only at the landing site', () => {
  for (const id of ['glass_pane', 'red_stained_glass_pane', 'iron_bars', 'copper_bars']) {
    const s = new Circuit([
      lever(-1, 0, 0),
      cell('piston', 0, 0, 0, { facing: 'east', extended: 'false' }),
      cell(id, 1, 0, 0, { north: 'true', south: 'false', east: 'false', west: 'true' }),
      cell('stone', 1, 0, -1),
      cell('glass', 2, 0, 1),
    ])
    s.input(0, 'toggle')
    s.step(3)
    assert.deepEqual(s.cells[2].pos, [2, 0, 0])
    assert.equal(s.cells[2].state.north, 'false')
    assert.equal(s.cells[2].state.south, 'true')
    assert.equal(s.cells[2].state.west, 'true')
  }
})

test('vertical leaf distance, persistent and waterlogged state survive repeated checks', () => {
  const cells = [
    cell('oak_log', 0, 0, 0),
    cell('oak_leaves', 0, 1, 0, { distance: '7', persistent: 'true', waterlogged: 'true' }),
    cell('birch_leaves', 0, 2, 0, { distance: '7', persistent: 'false', waterlogged: 'false' }),
    cell('redstone_lamp', 1, 1, 0, { lit: 'false' }),
    observer(0, 3, 0, 'down'),
  ]
  const s = new Circuit(cells)
  s.step(4)
  assert.equal(s.power[1], 7)
  s.input(1, 'update')
  s.step()
  assert.equal(s.power[1], 1)
  assert.equal(s.power[2], 7)
  s.step()
  assert.equal(s.power[2], 2)
  s.step(2)
  assert.equal(s.power[4], 15)
  s.input(1, 'update')
  s.step(6)
  assert.equal(s.cells[1].state.waterlogged, 'true')
  assert.equal(s.cells[2].state.persistent, 'false')
  assert.equal(s.power[3], 0)
  assert.equal(s.power[4], 0)
  assert.equal(s.frame().pending, 0)
})

test('redstone climbs the sturdy face of glass but draws a flat arm beside scaffolding', () => {
  for (const id of ['scaffolding', 'glass']) {
    const s = new Circuit([
      cell('redstone_wire', 0, 0, 0, {
        north: 'none',
        east: 'none',
        south: 'none',
        west: 'none',
        power: '0',
      }),
      cell(id, 1, 0, 0),
      cell('redstone_wire', 1, 1, 0, { power: '0' }),
    ])
    assert.equal(s.cells[0].state.east, id === 'scaffolding' ? 'side' : 'up')
  }
})
