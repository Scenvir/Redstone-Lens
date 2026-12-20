import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import { assemble, clear, bounds } from '../src/mesh.ts'
import { edited, history, rotate, sample, palette, validateEdits } from '../src/editing.ts'
import { demo } from '../src/demo.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { railAngles } from '../src/rails.ts'
const get = (id) => palette.find((b) => b.id === 'minecraft:' + id)
test('rotate four times keeps directions, dust arms, curves and slopes', () => {
  for (const p of [
    ...palette,
    ...['north_east', 'ascending_east'].map((shape) => ({
      id: 'minecraft:rail',
      state: { shape },
    })),
  ]) {
    assert.deepEqual(rotate(rotate(rotate(rotate(p)))), p)
  }
  assert.equal(rotate(get('observer')).state.facing, 'east')
  assert.equal(rotate(get('powered_rail')).state.shape, 'north_south')
  assert.equal(
    rotate({ id: 'minecraft:rail', state: { shape: 'ascending_south' } }).state.shape,
    'ascending_west',
  )
})
test('draft actions preserve input and NBT, allow expansion and delete, drop redo after branching', () => {
  const base = demo(),
    original = structuredClone(base)
  const bin = base.parts.find((p) => p.kind === 'block' && p.items.length)
  const pos = [-1, 0, -1]
  let d = { base, past: [], future: [] }
  d = history(d, { pos, block: sample(bin) })
  const next = edited(base, d.past)
  assert.deepEqual(next.min, pos)
  assert.deepEqual(next.parts.at(-1).items, [])
  assert.deepEqual(next.parts.at(-1).nbt, { Items: [] })
  d = history(d, { pos: bin.pos })
  assert.equal(edited(base, d.past).parts.includes(bin), false)
  d = history(d, 'undo')
  assert.deepEqual(edited(base, d.past), next)
  assert.equal(history(d, 'redo').past.length, 2)
  d = history(d, { pos: bin.pos, block: rotate(bin) })
  assert.equal(d.future.length, 0)
  assert.deepEqual(edited(base, d.past).parts.find((p) => p.pos === bin.pos).items, bin.items)
  assert.deepEqual(base, original)
  assert.throws(() => validateEdits([{ pos: [0, 0, NaN] }]))
  assert.throws(() => validateEdits([{ pos, block: { ...sample(bin), nbt: {} } }]))
})
test('edited scene and input indices are restored from original plus edits', async () => {
  const edits = [
    { pos: [0, 0, 0] },
    { pos: [0, 0, 0], block: get('lever') },
    { pos: [0, 6, 0], block: get('glass') },
  ]
  const base = demo(),
    scene = edited(base, edits)
  const buf = await encodeRecording(base.name, undefined, {
    tick: 5,
    end: 5,
    speed: 20,
    origin: [0, 0, 0],
    physics: true,
    transport: true,
    daylight: false,
    refreshOnLoad: false,
    throwChoice: 'auto',
    scopeOpen: false,
    probes: [],
    actions: [],
    initialChunks: {},
    edits,
  })
  const restored = await decodeRecording(buf)
  assert.deepEqual(restored.scene, scene)
  assert.deepEqual(restored.base, base)
})
test('minecart uses the full sheet, distinct inner and outer walls and floor, independent of its collision box', () => {
  const cart = {
    kind: 'entity',
    id: 'minecraft:minecart',
    pos: [0, 0, 0],
    state: {},
    items: [],
    nbt: {},
  }
  const filters = { lo: [-1, -1, -1], hi: [1, 1, 1], entities: true }
  const group = new Group(),
    pack = { images: new Map([['@minecart/minecart', [0, 0, 64, 32]]]), atlas: {} }
  assemble(group, [cart], filters, pack)
  const g = group.children[0].geometry
  g.computeBoundingBox()
  const round = (v) => v.toArray().map((x) => Math.round(x * 16))
  assert.deepEqual(round(g.boundingBox.min), [-10, 1, -8])
  assert.deepEqual(round(g.boundingBox.max), [10, 11, 8])
  const uv = g.attributes.uv
  const rect = (i) => [
    uv.getX(i * 4) * 2048,
    (1 - uv.getY(i * 4)) * 2048,
    uv.getX(i * 4 + 2) * 2048,
    (1 - uv.getY(i * 4 + 2)) * 2048,
  ]
  assert.deepEqual(rect(4), [24, 12, 44, 28])
  for (let panel = 1; panel < 5; panel++) {
    assert.deepEqual(rect(6 * panel + 4), [20, 2, 36, 10])
    assert.deepEqual(rect(6 * panel + 5), [2, 2, 18, 10])
    assert.deepEqual(rect(6 * panel + 2), [2, 0, 18, 2])
  }
  assert.equal(bounds(cart).max.x, 0.49)
  clear(group)
  cart.railAngles = railAngles({ id: 'rail', state: { shape: 'north_south' } })
  assemble(group, [cart], filters)
  const side = group.children[0].geometry
  side.computeBoundingBox()
  assert.deepEqual(round(side.boundingBox.max), [8, 11, 10])
  clear(group)
})
