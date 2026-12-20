import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { parseNBT, tagTypes, decode, indexAt, simple } from '../src/litematic.ts'
import { createSchematic, fileStem, exportSchematic, packIndex } from '../src/schematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'
import { palette, edited, history, applyDraft, validateEdits } from '../src/editing.ts'
import { dropPoint } from '../src/entity-edit.ts'
import { assisted } from '../src/assist.ts'
import { demo } from '../src/demo.ts'
import { versions } from '../src/compatibility.ts'
import { bodySpecs, MotionWorld } from '../src/motion.ts'

const cfg = { name: '空白🔧', author: '作者\u0000🔩', size: [16, 8, 16], version: 5136 }
const read = (data, types = false) => parseNBT(gunzipSync(data), types)
const block = (id) => palette.find((b) => b.id === 'minecraft:' + id)
const zero = [0, 0, 0]
const add = {
  entity: 'add',
  id: 'minecraft:hopper_minecart',
  pos: [1.25, 1.0625, 2.5],
  motion: [0.1, 0, -0.35],
  rotation: [-90, 0],
}
const save = (bytes, past) =>
  exportSchematic({ base: decode(bytes, 'test'), past, future: [] }, bytes)

test('an unrelated edit preserves legacy shulker tags and empty or omitted NBT lists', () => {
  const tree = read(createSchematic({ ...cfg, version: 3465 }), true)
  const region = tree.Regions.Region
  region.BlockStatePalette.push({ Name: 'minecraft:red_shulker_box' })
  region.Entities[tagTypes] = 0
  for (const x of [0, 1]) {
    packIndex(region.BlockStates, 2, x, 1)
    region.TileEntities.push({ x, y: 0, z: 0, ...(x ? { id: 'minecraft:shulker_box' } : {}) })
  }
  tree.Metadata.TotalBlocks = 2
  const bytes = writeNBT(tree)
  assert.equal(decode(bytes, 'legacy').parts[0].nbt.id, 'minecraft:shulker_box')
  const changes = [{ pos: [3, 0, 0], block: block('stone') }]
  const output = read(save(bytes, changes), true).Regions.Region
  assert.deepEqual(output.TileEntities, read(bytes, true).Regions.Region.TileEntities)
  assert.equal(output.Entities[tagTypes], 0)
  const empty = read(createSchematic(cfg), true)
  delete empty.Regions.Region.Entities
  empty.Regions.Region.TileEntities[tagTypes] = 0
  const next = read(save(writeNBT(empty), changes), true).Regions.Region
  assert.ok(!Object.hasOwn(next, 'Entities'))
  assert.equal(next.TileEntities[tagTypes], 0)
})

test('an entity-only project can fly through the origin, a real glass block stops it', () => {
  const blank = createSchematic({ ...cfg, version: 4189, size: [7, 4, 7] })
  const pearl = {
    ...add,
    id: 'minecraft:ender_pearl',
    pos: [2.5, 0.5, 0.5],
    motion: [-1, 0, 0],
    rotation: [90, 0],
  }
  for (const glass of [false, true]) {
    const steps = glass ? [{ pos: zero, block: block('glass') }, pearl] : [pearl]
    const out = save(blank, steps)
    assert.equal(read(out).Metadata.TotalBlocks, Number(glass))
    const { parts } = decode(out, 'test')
    const blocks = parts.filter((p) => p.kind === 'block').map((p) => ({ ...p, id: simple(p.id) }))
    const world = new MotionWorld(
      bodySpecs(parts.filter((p) => p.kind === 'entity')),
      blocks,
      (pos) => blocks.findIndex((c) => pos.join() === c.pos.join()),
    )
    world.step()
    assert.equal(world.changes()[0].state, 'air')
    world.step()
    const result = world.changes()[0]
    assert.equal(result.state, glass ? 'hit' : 'air')
    if (glass) assert.equal(result.pos[0], 1)
    else assert.ok(result.pos[0] < 1)
  }
})
test('blank schematics are valid at every supported version and do not need a placeholder', () => {
  for (const version of versions.keys()) {
    const bytes = createSchematic({ ...cfg, version })
    const tree = read(bytes, true),
      base = decode(bytes, 'test')
    assert.equal(tree.Version, version === 3465 ? 6 : 7)
    assert.equal(base.version, version)
    assert.equal(tree.Metadata.Name, cfg.name)
    assert.equal(base.author, cfg.author)
    assert.equal(tree.Metadata[tagTypes].TimeCreated, 4)
    assert.equal(tree.Metadata.TotalVolume, 2048)
    assert.equal(tree.Metadata.TotalBlocks, 0)
    assert.deepEqual(base.parts, [])
    assert.deepEqual(base.max, [15, 7, 15])
    assert.equal(tree.Regions.Region.BlockStates.byteLength, 512)
    const reopened = decode(
      save(bytes, [{ pos: zero, block: block('glass') }, { pos: zero }]),
      'test',
    )
    assert.deepEqual(reopened, base)
  }
  for (const size of [
    [0, 1, 1],
    [-1, 2, 3],
    [1, 2, 0.5],
    [1000, 1000, 17],
    [NaN, 1, 1],
  ])
    assert.throws(() => createSchematic({ ...cfg, size }))
  assert.throws(() => createSchematic({ ...cfg, name: ' ' }))
  assert.throws(
    () => save(createSchematic(cfg), [{ pos: [30000000, 0, 0], block: block('stone') }]),
    /1600 万/,
  )
  assert.equal(fileStem('a:b/c.litematic'), 'a_b_c')
  assert.equal(fileStem('CON'), '新投影')
  assert.throws(() => decode(writeNBT({ Regions: {} }), 'bad'), /Regions/)
})
test('binary Java tags, long arrays, surrogate pairs and nested list widths survive rewriting', () => {
  const original = {
    name: cfg.author,
    byte: -8,
    short: -998,
    int: 1234,
    long: -9223372036854775808n,
    float: 1.25,
    double: 0.2,
    bytes: new Uint8Array([255, 0]),
    ints: new Int32Array([-1, 2147483647]),
    longs: new DataView(new ArrayBuffer(16)),
    nested: [Object.assign([1, 2, 3], { [tagTypes]: 2 })],
    empty: Object.assign([], { [tagTypes]: 0 }),
    [tagTypes]: { byte: 1, short: 2, float: 5, double: 6 },
  }
  original.longs.setBigInt64(8, 9223372036854775807n)
  const data = writeNBT(original)
  assert.deepEqual(gunzipSync(writeNBT(read(data, true))), gunzipSync(data))
  assert.throws(() => writeNBT({ text: '🔧'.repeat(11000) }), /65535/)
})
test('palette writer crosses all word and long alignments', () => {
  for (let bits = 2; bits <= 16; bits++) {
    const data = new DataView(new ArrayBuffer(Math.ceil((313 * bits) / 64) * 8))
    const ids = Array.from({ length: 313 }, (_, i) => (i * 971 + 17) % 2 ** bits)
    for (let i = ids.length - 1; i >= 0; i--) packIndex(data, bits, i, ids[i])
    ids.forEach((v, i) => assert.equal(indexAt(data, bits, i), v))
  }
})
test('signed region expansion keeps relative block entity, scheduled tick, light and entity coordinates', () => {
  const tree = read(createSchematic({ ...cfg, size: [3, 1, 1] })),
    r = tree.Regions.Region
  r.Size.x = -3
  r.Position.x = 2
  r.BlockStatePalette.push(
    { Name: 'minecraft:chest' },
    { Name: 'minecraft:light' },
    { Name: 'minecraft:structure_void' },
  )
  for (let i = 0; i < 3; i++) packIndex(r.BlockStates, 2, i, i + 1)
  r.TileEntities.push({ x: 0, y: 0, z: 0, Items: [], custom: 888888888888888888n })
  r.Entities.push({
    id: 'minecraft:armor_stand',
    Pos: [-0.35, 0, 0.5],
    UUID: Int32Array.from([5, 6, 7, 8]),
  })
  r.PendingBlockTicks.push({ x: 0, y: 0, z: 0, Time: 12n })
  const output = save(writeNBT(tree), [
    { pos: [-1, 0, 0], block: block('stone') },
    { pos: [3, 0, 0], block: block('rail') },
  ])
  const a = read(output, true).Regions.Region
  assert.equal(a.Position.x, 3)
  assert.equal(a.Size.x, -5)
  assert.equal(a.TileEntities[0].x, 1)
  assert.equal(a.TileEntities[0].custom, '888888888888888888')
  assert.equal(a.PendingBlockTicks[0].x, 1)
  assert.equal(a.PendingBlockTicks[0][tagTypes].Time, 4)
  assert.deepEqual(Array.from(a.Entities[0].UUID), [5, 6, 7, 8])
  assert.equal(a.BlockStatePalette[indexAt(a.BlockStates, 3, 3)].Name, 'minecraft:structure_void')
  const s = decode(output, 'export')
  assert.deepEqual(s.parts[1].pos, [0, 0, 0])
  assert.deepEqual(s.parts.at(-1).pos, [1.65, 0, 0.5])
  assert.equal(s.lights, 1)
})
test('expanding a signed region adjusts legacy and modern hanging anchors alongside Pos', () => {
  const tree = read(createSchematic({ ...cfg, size: [3, 1, 1] })),
    r = tree.Regions.Region
  r.Size.x = -3
  r.Position.x = 2
  r.Entities.push(
    { id: 'minecraft:item_frame', Pos: [-1.5, 0.5, 0.5], TileX: -2, TileY: 0, TileZ: 0 },
    { id: 'minecraft:glow_item_frame', Pos: [-1.5, 0.5, 0.5], block_pos: Int32Array.of(-2, 0, 0) },
  )
  const out = save(writeNBT(tree), [{ pos: [5, -1, 0], block: block('stone') }])
  const a = read(out, true).Regions.Region
  assert.deepEqual([a.Position.x, a.Position.y], [5, -1])
  assert.deepEqual([a.Entities[0].TileX, a.Entities[0].TileY, a.Entities[0].TileZ], [-5, 1, 0])
  assert.deepEqual(Array.from(a.Entities[1].block_pos), [-5, 1, 0])
  for (const p of decode(out, 'frames').parts.filter((p) => p.kind === 'entity'))
    assert.deepEqual(p.pos, [0.5, 0.5, 0.5])
})
test('sparse regions keep their origins without covering gaps on export', () => {
  const tree = read(createSchematic({ ...cfg, size: [1, 1, 1] }))
  tree.Regions.Other = structuredClone(tree.Regions.Region)
  tree.Regions.Other.Position.x = 20000000
  const data = save(
    writeNBT(tree),
    [0, 11, 12, 20000000].map((x) => ({ pos: [x, 0, 0], block: block('barrel') })),
  )
  const out = read(data)
  assert.equal(out.Metadata.RegionCount, 3)
  assert.equal(out.Metadata.TotalVolume, 4)
  assert.equal(out.Regions.Other.Position.x, 20000000)
  assert.equal(out.Regions.Lens_1.Size.x, 2)
  assert.deepEqual(
    decode(data, 'edited')
      .parts.map((p) => p.pos[0])
      .sort((a, b) => a - b),
    [0, 11, 12, 20000000],
  )
})
test('new container, minecart and dropped stack encode Count vs count and boat identifiers by version', () => {
  for (const version of [3465, 3955, 4189, 5136]) {
    const item = { id: 'minecraft:stone', count: 31 }
    const data = save(createSchematic({ ...cfg, version }), [
      { pos: zero, block: block('chest') },
      { pos: zero, stock: { slot: 1, ...item } },
      add,
      { entity: 'stock', key: -3, stock: { slot: 2, ...item } },
      { ...add, id: 'minecraft:item', item },
      { ...add, id: 'minecraft:bamboo_chest_raft' },
    ])
    const region = read(data, true).Regions.Region
    const [cart, drop, boat] = region.Entities
    assert.equal(cart.Motion[tagTypes], 6)
    assert.equal(cart.Pos[tagTypes], 6)
    assert.equal(cart.Rotation[tagTypes], 5)
    assert.equal(cart.Items[0][tagTypes].Slot, 1)
    assert.equal(region.TileEntities[0].id, 'minecraft:chest')
    for (const stack of [region.TileEntities[0].Items[0], cart.Items[0], drop.Item]) {
      assert.equal(stack[version === 3465 ? 'Count' : 'count'], 31)
      assert.equal(stack[tagTypes][version === 3465 ? 'Count' : 'count'], version === 3465 ? 1 : 3)
    }
    assert.equal(boat.id, version <= 3955 ? 'minecraft:chest_boat' : 'minecraft:bamboo_chest_raft')
    if (version <= 3955) assert.equal(boat.Type, 'bamboo')
  }
})
test('demo exports a standalone projection with its original inventory and entities', () => {
  const base = demo()
  const out = decode(exportSchematic({ base, past: [], future: [] }), 'demo')
  assert.equal(out.parts.length, base.parts.length)
  assert.equal(out.parts.filter((p) => p.kind === 'entity').length, 2)
  assert.equal(out.parts.flatMap((p) => p.items).length, 16)
})
test('non-coordinate entity keys distinguish stacked carts across block and history changes', () => {
  const base = decode(
    save(createSchematic(cfg), [{ pos: zero, block: block('stone') }, add, add]),
    'base',
  )
  const update = {
    entity: 'update',
    key: 2,
    pos: [0.5, -2.125, 4],
    motion: [0, 0, 0.33],
    rotation: [90, 20],
    flags: { NoGravity: true },
  }
  let draft = { base, past: [], future: [] },
    current = base
  for (const cmd of [
    { pos: zero },
    add,
    { entity: 'remove', key: 1 },
    update,
    { entity: 'stock', key: -2, stock: { slot: 2, id: 'minecraft:diamond', count: 64 } },
    { pos: [1, 2, 3], block: block('chest') },
    { pos: [1, 2, 3], stock: { slot: 0, id: 'minecraft:stone', count: 20 } },
    { batch: [{ pos: [2, 2, 3], source: [1, 2, 3], block: block('chest') }], snapshot: 7 },
    { pos: [0, -4, 0], block: block('stone') },
    { pos: [0, -4, 0] },
    'undo',
    'redo',
    { entity: 'remove', key: 2 },
    'undo',
  ]) {
    const next = history(draft, cmd)
    current = applyDraft(current, draft, next)
    assert.deepEqual(current, edited(base, next.past))
    draft = next
  }
  assert.equal(current.parts[3].items[0].count, 20)
  assert.equal(current.parts[1].items[0].count, 64)
  assert.deepEqual(current.min, [0, -3, 0])
  const bodies = bodySpecs(current.parts.filter((p) => p.kind === 'entity'))
  assert.deepEqual(bodies[0].velocity, update.motion)
  assert.equal(bodies[0].gravity, false)
  assert.equal(bodies[1].cargo[0].count, 64)
  assert.throws(() => edited(base, [{ entity: 'remove', key: 0 }]))
  assert.throws(() => edited(base, [add, { entity: 'remove', key: base.parts.length }]))
})
test('entity history only accepts bounded coordinates, velocity, fields and item data', () => {
  validateEdits([add])
  for (const patch of [
    { entity: 'xyz' },
    { id: 'minecraft:creeper' },
    { nbt: {} },
    { key: 1 },
    { flags: { other: true } },
    { flags: { Small: 1 } },
    { pos: [0, 1, NaN] },
    { rotation: [0, 91] },
    { motion: [0, -4.1, 0] },
    { item: { id: 'minecraft:air', count: 1 } },
    { item: { id: 'minecraft:stone', count: 0 } },
  ]) {
    assert.throws(() => validateEdits([{ ...add, ...patch }]))
  }
  assert.throws(() => validateEdits([{ entity: 'remove', key: 0, id: 'fake' }]))
  assert.throws(() => validateEdits([{ entity: 'stock', key: 0, stock: { slot: 30 } }]))
})
test('assisted placement records rail curves, slopes and connected dust as one undoable action', () => {
  const base = decode(createSchematic(cfg), 'grid')
  let parts = new Map(),
    past = []
  const put = (pos, id, support) => {
    const step = assisted(parts, pos, id ? block(id) : undefined, support)
    validateEdits([step])
    past.push(step)
    parts = new Map(edited(base, past).parts.map((p) => [p.pos.join(), p]))
    return step
  }
  put([0, 0, 0], 'rail')
  put([1, 0, 0], 'rail')
  const curve = put([1, 0, 1], 'rail')
  assert.ok(curve.batch)
  assert.equal(parts.get('1,0,0').state.shape, 'south_west')
  assert.equal(parts.get('1,0,1').state.shape, 'north_south')
  assert.equal(edited(base, past.slice(0, -1)).parts[1].state.shape, 'east_west')
  put([1, 0, 1])
  assert.equal(parts.get('1,0,0').state.shape, 'east_west')
  put([2, 1, 0], 'rail')
  const slope = parts.get('1,0,0')
  assert.equal(slope.state.shape, 'ascending_east')
  assert.deepEqual(dropPoint(add.id, [1, 1, 0], slope), [1.5, 0.5625, 0.5])
  put([4, 0, 4], 'redstone_wire')
  put([5, 0, 4], 'redstone_wire')
  assert.equal(parts.get('4,0,4').state.north, 'none')
  put([4, 0, 5], 'redstone_wire')
  const wire = parts.get('4,0,4')
  assert.deepEqual(
    [wire.state.east, wire.state.west, wire.state.north, wire.state.south],
    ['side', 'none', 'none', 'side'],
  )
  put([4, 0, 5])
  assert.equal(parts.get('4,0,4').state.west, 'side')
  put([6, 0, 4], 'stone')
  put([6, 1, 4], 'redstone_wire')
  assert.equal(parts.get('5,0,4').state.east, 'up')
})
test('assistance follows the clicked support, preserving the hand brush', () => {
  const onEast = (id) => assisted(new Map(), [1, 0, 0], block(id), zero).block
  assert.equal(onEast('redstone_torch').id, 'minecraft:redstone_wall_torch')
  assert.equal(onEast('hopper').state.facing, 'west')
  assert.equal(onEast('lever').state.face, 'wall')
  assert.equal(onEast('lever').state.facing, 'east')
  assert.equal(onEast('oak_log').state.axis, 'x')
  assert.equal(block('lever').state.face, 'floor')
  assert.equal(
    assisted(new Map(), [0, -1, 0], block('stone_button'), zero).block.state.face,
    'ceiling',
  )
})
