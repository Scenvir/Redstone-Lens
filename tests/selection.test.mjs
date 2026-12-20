import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { assemble, clear } from '../src/mesh.ts'
import { chestModel } from '../src/chest.ts'
import { select, region, paste, transform, transformedBounds, replace } from '../src/selection.ts'
import { edited, validateEdits, history } from '../src/editing.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { decode } from '../src/litematic.ts'
import { fixture } from './fixtures.mjs'
const chest = (x, type, count) => ({
  kind: 'block',
  id: 'minecraft:chest',
  pos: [x, 0, 0],
  state: { facing: 'north', type, waterlogged: 'false' },
  nbt: { Items: [{ id: 'minecraft:diamond', Slot: 0, count }] },
})
const file = fixture({
  parts: [
    chest(0, 'left', 3),
    chest(1, 'right', 8),
    { kind: 'block', pos: [2, 0, 1], id: 'minecraft:stone', state: {} },
    { kind: 'entity', pos: [1, 0, 0], id: 'minecraft:armor_stand', nbt: {} },
  ],
  max: [3, 2, 3],
  name: 'pair',
})
const base = decode(file.buffer, file.name)
const selected = select(base.parts, region([1, 0, 0], [0, 0, 0]))
const clip = { ...selected, history: [] }
const index = new Map(base.parts.filter((p) => p.kind === 'block').map((p) => [p.pos.join(), p]))
const plain = { turns: 0, mirror: 'none' }
const rotate = { ...plain, turns: 1 }
const flip = { turns: 0, mirror: 'x' }
test('rotation, mirror and translation of double chests preserve physical slots and skip entities', () => {
  assert.equal(clip.parts.length, 2)
  const op = paste(clip, [], [-3, 1, 2], rotate, index, false, false)
  validateEdits([op])
  const next = edited(base, [op])
  assert.equal(next.parts.length, base.parts.length + 2)
  assert.deepEqual(
    next.parts.slice(-2).map((p) => p.pos),
    [
      [-3, 1, 2],
      [-3, 1, 3],
    ],
  )
  assert.deepEqual(
    next.parts.slice(-2).map((p) => p.state.facing),
    ['east', 'east'],
  )
  assert.deepEqual(next.min, [-3, 0, 0])
  assert.deepEqual(transformedBounds(clip.region, [-3, 1, 2], rotate), {
    min: [-3, 1, 2],
    max: [-3, 1, 3],
  })
  const reflected = edited(base, [paste(clip, [], [0, 0, 0], flip, index, true, false)])
  assert.deepEqual(
    reflected.parts.slice(0, 2).map((p) => p.items[0].count),
    [8, 3],
  )
  assert.deepEqual(
    reflected.parts.slice(0, 2).map((p) => p.state.type),
    ['left', 'right'],
  )
  assert.equal(reflected.parts[0].nbt.x, 0)
  assert.equal(base.parts[0].items[0].count, 3)
  const turned = edited(base, [paste(clip, [], [0, 0, 0], rotate, index, true, false)])
  assert.ok(!turned.parts.some((p) => p.kind === 'block' && p.pos.join() === '1,0,0'))
  assert.equal(turned.parts.filter((p) => p.kind === 'entity').length, 1)
})
test('clipboard preserves copy-time contents after source edits, overlapping writes, save and undo', async () => {
  const first = { pos: [0, 0, 0], stock: { slot: 0, id: 'minecraft:diamond', count: 10 } }
  const past = [first, { pos: [0, 0, 0], stock: { slot: 0, id: 'minecraft:diamond', count: 20 } }]
  const snapshot = { ...clip, history: [first] }
  const op = paste(snapshot, past, [1, 0, 0], plain, index, false, true)
  const draft = history({ base, past, future: [] }, op)
  assert.deepEqual(history(draft, 'undo').past, past)
  assert.deepEqual(history(history(draft, 'undo'), 'redo'), draft)
  const data = await encodeRecording(file.name, file.buffer, {
    editing: true,
    edits: draft.past,
    tick: 0,
    end: 0,
    speed: 20,
    origin: [0, 0, 0],
    physics: true,
    transport: true,
    daylight: false,
    refreshOnLoad: false,
    throwChoice: 'auto',
    initialChunks: {},
    actions: [],
    probes: [],
    scopeOpen: false,
  })
  const read = await decodeRecording(data)
  assert.deepEqual(
    read.scene.parts.filter((p) => p.items.length).map((p) => p.items[0].count),
    [20, 10, 8],
  )
  assert.throws(() => paste(snapshot, [], [1, 0, 0], plain, index, false, true))
  assert.throws(() => paste(clip, [], [1, 0, 0], plain, index, false, false))
  assert.throws(() => validateEdits([{ batch: op.batch, snapshot: 1 }]))
  assert.throws(() => validateEdits([{ batch: [op] }]))
  assert.throws(() =>
    validateEdits([{ pos: [0, 0, 0], source: [0, 0, 0], block: chest(0, 'left', 1) }]),
  )
})
test('bulk replacement filters by id, keeps adjacent blocks and survives undo', () => {
  const op = replace(select(base.parts, region([0, 0, 0], [3, 1, 3])), 'minecraft:chest', {
    id: 'minecraft:glass',
    state: {},
  })
  assert.equal(op.batch.length, 2)
  const d = history({ base, past: [], future: [] }, op)
  const scene = edited(base, d.past)
  assert.equal(scene.parts.filter((p) => p.id === 'minecraft:glass').length, 2)
  assert.ok(scene.parts.some((p) => p.id === 'minecraft:stone'))
  assert.equal(edited(base, history(d, 'undo').past), base)
})
test('mirrors preserve rail, redstone, stairs, hinges, and 16-step rotation semantics', () => {
  const b = (state) => ({ id: 'minecraft:rail', state })
  const state = (s, t) => transform(b(s), t).state
  assert.equal(state({ shape: 'ascending_east' }, flip).shape, 'ascending_west')
  assert.equal(state({ shape: 'north_west' }, flip).shape, 'north_east')
  assert.deepEqual(state({ east: 'side', west: 'none', north: 'up' }, flip), {
    west: 'side',
    east: 'none',
    north: 'up',
  })
  assert.deepEqual(state({ hinge: 'left', shape: 'inner_right', rotation: '3' }, flip), {
    hinge: 'right',
    shape: 'inner_left',
    rotation: '13',
  })
  assert.equal(state({ rotation: '1' }, { turns: 0, mirror: 'z' }).rotation, '7')
  assert.equal(state({ orientation: 'up_north' }, rotate).orientation, 'up_east')
})
test('closed chest sheets, lock direction, joined seams, fallback and face budgets', () => {
  const tile = [0, 0, 64, 64]
  for (const [id, kind, name] of [
    ['chest', 'single', 'normal'],
    ['chest', 'left', 'normal_left'],
    ['trapped_chest', 'right', 'trapped_right'],
    ['ender_chest', 'single', 'ender'],
    ['waxed_oxidized_copper_chest', 'left', 'copper_oxidized_left'],
  ]) {
    const p = { ...chest(0, kind, 0), id: 'minecraft:' + id, items: [] }
    const model = chestModel(p)
    assert.equal(model.texture, '@chest/' + name)
    const frame = new Group()
    const pack = { shape: () => [], images: new Map([[model.texture, tile]]), atlas: {} }
    assert.equal(assemble(frame, [p], { lo: [0, 0, 0], hi: [0, 0, 0] }, pack), 0)
    assert.equal(frame.children.length, 1)
    const mesh = frame.children[0],
      g = mesh.geometry
    assert.equal(mesh.userData.parts.length, kind === 'single' ? 15 : 12)
    assert.ok(mesh.userData.parts.every((v) => v === p))
    const uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      assert.ok(uv.getX(i) * 2048 <= 64 && (1 - uv.getY(i)) * 2048 <= 64)
    }
    g.computeBoundingBox()
    assert.ok(Math.abs(g.boundingBox.min.z) < 1e-6)
    if (kind === 'left') assert.equal(g.boundingBox.max.x, 1)
    if (kind === 'right') assert.ok(Math.abs(g.boundingBox.min.x) < 1e-6)
    clear(frame)
    pack.images.clear()
    assert.equal(assemble(frame, [p], { lo: [0, 0, 0], hi: [0, 0, 0] }, pack), 1)
    clear(frame)
  }
})
