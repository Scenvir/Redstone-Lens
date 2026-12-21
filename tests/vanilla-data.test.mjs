import assert from 'node:assert/strict'
import test from 'node:test'
import { mechanics, songOf, versions } from '../src/vanilla.ts'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { prepareSession } from '../src/session-setup.ts'
import { decode, inventory } from '../src/litematic.ts'
import { network, measure } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
import { assess } from '../src/compatibility.ts'
import { palette, edited } from '../src/editing.ts'
import { createSchematic, exportSchematic } from '../src/schematic.ts'
import { catalog } from '../src/catalog.ts'
import { fixture } from './fixtures.mjs'
import { resultOf, fuelTicks } from '../src/furnace.ts'

const block = (id, pos, state = {}, nbt) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  pos,
  state,
  nbt,
  items: inventory(nbt),
})
const it = (name, Slot = 0, count = 1) => ({ id: 'minecraft:' + name, Slot, count })
const disc = (name, slot) => it('music_disc_' + name, slot)
const player = () => block('jukebox', [0, 0, 0], { has_record: 'false' })
const box = (items, id = 'chest', type = 'single') =>
  block(id, [0, 1, 0], { type, facing: 'north' }, { Items: items })
const hopper = (y, Items = []) =>
  block('hopper', [0, y, 0], { facing: 'down', enabled: 'true' }, { Items })
const comparator = () =>
  block('comparator', [1, 0, 0], { facing: 'west', powered: 'false', mode: 'compare' })
function sim(parts, dataVersion = 5136, opts = {}) {
  return new Circuit(describeCircuit(parts, network(parts), dataVersion).cells, [], {
    dataVersion,
    ...opts,
  })
}
test('the editor writes a single RecordItem, never a normal Items list, and rejects unavailable songs', () => {
  for (const version of [3465, 4189, 5136]) {
    const bytes = createSchematic({ name: 'song', size: [2, 2, 2], author: '', version })
    const base = decode(bytes, 'song')
    assert.equal(
      catalog([], undefined, version).items.includes('minecraft:music_disc_flurry'),
      version === 5136,
    )
    const pos = [0, 0, 0],
      place = { pos, block: palette.find((b) => b.id === 'minecraft:jukebox') }
    const insert = (name) => ({
      pos,
      stock: { slot: 0, id: 'minecraft:music_disc_' + name, count: 1 },
    })
    if (version < 5136) assert.throws(() => edited(base, [place, insert('flurry')]))
    const past = [place, insert('11')]
    const output = decode(exportSchematic({ base, past, future: [] }, bytes), 'saved')
    const p = output.parts[0]
    assert.equal(p.nbt.RecordItem[version === 3465 ? 'Count' : 'count'], 1)
    assert.equal(p.nbt.Items, undefined)
    assert.equal(p.state.has_record, 'true')
    assert.equal(measure(p).signal, 11)
    const clear = edited(output, [{ pos, stock: { slot: 0 } }]).parts[0]
    assert.equal(clear.nbt.RecordItem, undefined)
    assert.equal(clear.state.has_record, 'false')
  }
})
test('version snapshots select songs, playlist tags and cooking recipes independently', () => {
  for (const [version, count] of [
    [3465, 16],
    [3955, 19],
    [4189, 19],
    [4438, 21],
    [4671, 21],
    [4788, 21],
    [4790, 21],
    [4903, 22],
    [5023, 22],
    [5136, 23],
  ]) {
    const table = mechanics(version)
    assert.equal(versions.get(version), table.name)
    assert.equal(table.songs.size, count)
    assert.equal(table.playlist.has('chest'), version >= 5136)
    assert.equal(!!songOf(disc('flurry'), table), version >= 5136)
    assert.equal(!!resultOf(it('poplar_log'), 'furnace', table), version >= 5023)
  }
  assert.equal(mechanics(5136).fuel.size, 347)
  assert.equal(mechanics(5136).compost.size, 122)
  assert.equal(fuelTicks(it('white_carpet'), 'smoker'), 33)
  assert.equal(fuelTicks(it('oak_boat')), 1200)
  assert.equal(fuelTicks(it('poplar_log'), 'furnace', mechanics(4903)), 0)
  assert.equal(mechanics(5135).name, '26.3')
  assert.deepEqual(songOf(disc('bounce'), mechanics(4903)), { ticks: 4680, signal: 8 })
  assert.equal(songOf(disc('unknown'), mechanics()), null)
  assert.equal(songOf(it('paper'), mechanics()), undefined)
})

// Local vanilla Java 26.4. Columns are gt, playback, disc strength,
// comparator output, observer output, bottom hopper count.
const captured = [
  [
    [1, 0, 0, 0, 0, 0],
    [4, 15, 11, 0, 0, 0],
    [6, 15, 11, 11, 15, 0],
    [8, 15, 11, 11, 0, 0],
    [1444, 0, 11, 11, 0, 0],
  ],
  [
    [1, 0, 0, 0, 0, 0],
    [4, 15, 11, 0, 0, 0],
    [6, 15, 11, 11, 15, 0],
    [8, 15, 11, 11, 0, 0],
    [1444, 0, 11, 11, 0, 0],
    [1445, 0, 0, 11, 0, 1],
    [1447, 0, 0, 0, 15, 1],
    [1449, 0, 0, 0, 0, 1],
  ],
  [
    [1, 15, 11, 0, 0, 0],
    [3, 15, 11, 11, 15, 0],
    [5, 15, 11, 11, 0, 0],
    [1442, 15, 7, 11, 0, 0],
    [1444, 15, 7, 7, 0, 0],
  ],
  [
    [1, 15, 11, 0, 0, 0],
    [3, 15, 11, 11, 15, 0],
    [5, 15, 11, 11, 0, 0],
  ],
  [
    [1, 15, 11, 0, 0, 0],
    [3, 15, 11, 11, 15, 0],
    [5, 15, 11, 11, 0, 0],
    [1442, 0, 11, 11, 0, 0],
  ],
]
test('26.4 song swaps, stops and hopper extraction against 1650 gt per circuit', () => {
  for (const [k, rows] of captured.entries()) {
    const j = player()
    const parts = [
      j,
      comparator(),
      block('observer', [0, 0, 1], { facing: 'north', powered: 'false' }),
    ]
    if (k === 1) parts.push(hopper(-1))
    if (k < 2)
      parts.push(
        block(
          'dropper',
          [0, 1, 0],
          { facing: 'down', triggered: 'false' },
          { Items: [disc('11')] },
        ),
        block('lever', [0, 1, -1], { powered: 'false' }),
      )
    else if (k === 4) parts.push(hopper(1, [disc('11')]))
    else {
      // Install the observer after the chest to exclude its placement edge.
      parts.push(box(k === 2 ? [disc('11'), disc('flurry', 3)] : [disc('11')]))
    }
    const s = sim(parts)
    if (k < 2) s.input(parts.length - 1, 'toggle')
    for (let gt = 1; gt <= 1650; gt++) {
      s.step()
      const actual = [
        s.power[0],
        s.cells[0].analog,
        s.power[1],
        s.power[2],
        k === 1 ? s.cells[3].stock.items.length : 0,
      ]
      assert.deepEqual(
        actual,
        rows.findLast((row) => row[0] <= gt).slice(1),
        'case ' + k + ' at ' + gt,
      )
    }
    if (k === 2)
      assert.deepEqual(
        s.cells[3].stock.items.map((item) => [item.slot, item.id]),
        [[3, 'minecraft:music_disc_11']],
      )
    if (k === 3) assert.equal(s.cells[0].stock.player.remaining, 1233)
    assert.equal(s.frame().reviews, undefined)
  }
})
test('26.4 coal, high speed furnaces, correct inputs and incompatible recipes', () => {
  for (const [kind, input, out] of [
    ['blast_furnace', 'raw_iron', 'iron_ingot'],
    ['smoker', 'beef', 'cooked_beef'],
  ]) {
    for (const valid of [false, true]) {
      const parts = [
        block(
          kind,
          [0, 0, 0],
          { lit: 'false' },
          { Items: [it(valid ? input : 'sand', 0, 20), it('coal', 1)] },
        ),
      ]
      const s = sim(parts)
      for (let gt = 1; gt <= 1650; gt++) {
        s.step()
        assert.equal(s.power[0], valid && gt <= 800 ? 15 : 0)
        assert.equal(
          s.cells[0].stock.items.find((t) => t.slot === 2)?.count ?? 0,
          valid ? Math.min(8, Math.floor(gt / 100)) : 0,
        )
      }
      assert.equal(s.cells[0].stock.items[1].id, 'minecraft:' + (valid ? out : 'coal'))
    }
  }
})
test('newer discs, double chests and barrels do not trigger older or unsupported playlists', () => {
  for (const [version, source, plays] of [
    [5023, box([disc('11')]), false],
    [5136, box([disc('11')], 'barrel'), false],
    [5136, box([disc('11')], 'chest', 'left'), false],
    [5136, box([disc('11')], 'copper_chest'), true],
  ]) {
    const s = sim([player(), source], version)
    s.step()
    assert.equal(s.power[0], plays ? 15 : 0)
  }
  const older = sim([player(), hopper(1, [disc('flurry')])], 5023)
  older.step()
  assert.equal(older.cells[1].stock.items.length, 1)
  assert.equal(older.frame().reviews[0].kind, 'special')
})
test('imported record, saved song position, frozen chunks and observer-free stop', () => {
  const record = disc('11')
  const parts = [
    block(
      'jukebox',
      [0, 0, 0],
      { has_record: 'true' },
      { RecordItem: record, ticks_since_song_started: 1439 },
    ),
    comparator(),
  ]
  const scene = decode(fixture({ name: 'song', parts, max: [1, 1, 1] }).buffer, 'song')
  assert.equal(measure(scene.parts[0]).signal, 11)
  assert.deepEqual(assess(scene.parts, true, true, scene.version).groups, [])
  const { spec } = prepareSession(scene, false, true)
  const s = new Circuit(spec.cells, [], { chunks: { fixed: {} } })
  assert.equal(s.power[0], 15)
  s.step(10)
  assert.equal(s.power[0], 15)
  s.setChunks({})
  s.step()
  assert.equal(s.power[0], 15)
  s.step()
  assert.equal(s.power[0], 0)
  assert.equal(s.power[1], 11)
  assert.equal(spec.cells[0].stock.player.remaining, 2)
})
test('next event crosses a full record, and rewind restores the same uninterrupted loop', () => {
  const parts = [player(), box([disc('blocks')])]
  const load = {
    type: 'load',
    cells: describeCircuit(parts, network(parts)).cells,
    probes: [],
    options: { dataVersion: 5136 },
  }
  const core = new DebuggerCore()
  const seek = (tick) => core.request({ ...load, replay: { tick, actions: [], nextEvent: true } })
  const start = seek(0)
  assert.equal(start.tick, 1)
  const end = seek(1)
  assert.equal(end.tick, 6922)
  assert.equal(end.samples.at(-1).previousEvent, 1)
  assert.deepEqual(seek(1).samples.at(-1), end.samples.at(-1))
})
test('passive analog blocks supply comparator signals without emitting ordinary power', () => {
  for (const [id, state, expected] of [
    ['cauldron', {}, 0],
    ['lava_cauldron', {}, 3],
    ['water_cauldron', { level: '2' }, 2],
    ['powder_snow_cauldron', { level: '1' }, 1],
    ['beehive', { honey_level: '5' }, 5],
    ['bee_nest', { honey_level: '3' }, 3],
    ['cake', { bites: '2' }, 10],
    ['red_candle_cake', {}, 14],
    ['respawn_anchor', { charges: '3' }, 11],
    ['end_portal_frame', { eye: 'true' }, 15],
  ]) {
    const s = sim([
      block(id, [0, 0, 0], state),
      comparator(),
      block('redstone_lamp', [0, 0, 1], { lit: 'false' }),
    ])
    s.step(3)
    assert.deepEqual([...s.power], [0, expected, 0], id)
  }
})
