import test from 'node:test'
import assert from 'node:assert/strict'
import { asVersion } from './region-fixture.mjs'
import { Group } from 'three'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import {
  applyDraft,
  history,
  edited,
  editBlocks,
  editBytes,
  validateEdits,
  editDelta,
} from '../src/editing.ts'
import { copyStep, paste, select } from '../src/selection.ts'
import { EditMesh } from '../src/edit-mesh.ts'
import { assemble, clear } from '../src/mesh.ts'

const chest = (x, type, count) => ({
  kind: 'block',
  pos: [x, 0, 0],
  id: 'minecraft:chest',
  state: { type, facing: 'north', waterlogged: 'false' },
  nbt: { Items: [{ id: 'minecraft:diamond', Slot: 0, count }] },
})
const stone = { id: 'minecraft:stone', state: {} }
const file = fixture({
  name: 'area',
  max: [5, 3, 3],
  parts: [
    chest(0, 'left', 3),
    chest(1, 'right', 9),
    { kind: 'block', pos: [3, 0, 0], ...stone },
    { kind: 'entity', id: 'minecraft:armor_stand', pos: [0, 0, 0], nbt: {} },
  ],
})
const base = decode(file.buffer, file.name)
const box = { min: [0, 0, 0], max: [1, 0, 0] }
const move = { op: 'move', ...box, to: [1, 0, 0], mirror: 'none', turns: 0, overwrite: false }
const stock = (count) => ({ pos: [0, 0, 0], stock: { slot: 0, id: 'minecraft:diamond', count } })
const record = (edits) => ({
  editing: true,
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
  edits,
})
const save = (edits) => encodeRecording(file.name, file.buffer, record(edits))
const readAt = (scene, pos) => editBlocks(scene.parts).get(pos.join())
const blocks = (scene) => scene.parts.filter((p) => p.kind === 'block')
const initial = { base, past: [], future: [] }

test('overlapping moves read both chests before clearing, skip entities and reject external collisions atomically', () => {
  const next = edited(base, [move])
  assert.equal(readAt(next, [0, 0, 0]), undefined)
  assert.equal(readAt(next, [1, 0, 0]).items[0].count, 3)
  assert.equal(readAt(next, [2, 0, 0]).items[0].count, 9)
  const collision = { ...move, to: [2, 0, 0] }
  assert.throws(() => applyDraft(base, initial, history(initial, collision)), /1 格被占用/)
  assert.equal(readAt(base, [0, 0, 0]).items[0].count, 3)
  const replaced = edited(base, [{ ...collision, overwrite: true }])
  assert.equal(blocks(replaced).length, 2)
  assert.equal(readAt(replaced, [3, 0, 0]).items[0].count, 9)
  assert.equal(
    replaced.parts.find((p) => p.kind === 'entity'),
    base.parts.find((p) => p.kind === 'entity'),
  )
  const ambiguous = { ...base, parts: [...base.parts, base.parts[0]] }
  assert.throws(() => edited(ambiguous, [move]), /重叠/)
  assert.throws(
    () =>
      edited(ambiguous, [
        { ...move, min: [3, 0, 0], max: [3, 0, 0], to: [0, 0, 0], overwrite: true },
      ]),
    /重叠/,
  )
})

test('compact paste pins the clipboard prefix through stock changes, later moves, branching and .lens reopening', async () => {
  const first = stock(11),
    clip = { ...select(base.parts, box), history: [first] }
  const past = [first, stock(7), move]
  const pasteAt = (to) => copyStep(clip, past, to, { turns: 1, mirror: 'x' }, false)
  const steps = [...past, pasteAt([4, 1, 0]), pasteAt([5, 1, 0])]
  assert.throws(() => copyStep(clip, [stock(12)], [0, 1, 0], move, false), /重新复制/)
  const { scene } = await decodeRecording(await save(steps))
  assert.equal(readAt(scene, [1, 0, 0]).items[0].count, 7)
  for (const x of [4, 5]) {
    const target = readAt(scene, [x, 1, 1])
    assert.deepEqual(
      [target.state.facing, target.state.type, target.items[0].count],
      ['east', 'right', 11],
    )
    assert.equal(readAt(scene, [x, 1, 0]).items[0].count, 9)
  }
  assert.equal(editBytes(steps), Buffer.byteLength(JSON.stringify(steps)))
  assert.ok(editBytes([steps[3]]) < 160)
  assert.ok(!JSON.stringify(steps[3]).includes('diamond'))
})

test('one combined transform matches legacy expansion, undo restores all positions, old format rejects newer commands', async () => {
  const op = { ...move, to: [-8, 1, 1], turns: 1, mirror: 'x' }
  const clip = { ...select(base.parts, box), history: [] }
  const old = paste(clip, [], op.to, op, editBlocks(base.parts), true, false)
  const result = edited(base, [op])
  assert.deepEqual(blocks(result), blocks(edited(base, [old])))
  const legacy = async (steps) => decodeRecording(asVersion(await save(steps), '1.0.0-rc.4'))
  assert.deepEqual((await legacy([old])).scene, result)
  await assert.rejects(legacy([op]), /不支持整体选区/)
  const key = base.parts.findIndex((p) => p.kind === 'entity')
  const a = edited(base, [op, { entity: 'remove', key }])
  assert.ok(a.parts.every((p) => p.kind === 'block'))
  const replace = { op: 'replace', ...box, filter: 'minecraft:chest', block: stone }
  assert.equal(blocks(edited(base, [replace])).filter((p) => p.id === stone.id).length, 3)
  // Legacy copies also refer to the scene before an area operation.
  const mixed = edited(base, [replace, old])
  assert.equal(readAt(mixed, [-8, 1, 2]).items[0].count, 3)
})

test('invalid area records fail before applying any edits', () => {
  for (const patch of [
    { turns: 4 },
    { turns: 1.5 },
    { mirror: 'y' },
    { overwrite: 1 },
    { op: 'destroy' },
    { to: [30000000, 0, 0] },
    { max: [-1, 0, 0] },
    { min: null },
    { batch: [] },
    { snapshot: 0 },
    { op: 'copy', snapshot: 1 },
    { op: 'copy', snapshot: -1 },
    { op: 'copy', snapshot: 0.5 },
  ]) {
    assert.throws(() => validateEdits([{ ...move, ...patch }]))
  }
  for (const filter of [null, '../glass', 3])
    assert.throws(() => validateEdits([{ op: 'replace', ...box, block: stone, filter }]))
  assert.throws(
    () => edited(base, [{ op: 'replace', ...box, block: stone, filter: 'minecraft:rail' }]),
    /没有匹配/,
  )
})

test('local updates stay equal to full replay for repeated cells, mixed operations, failed stock edits and history branches', () => {
  let draft = initial,
    scene = base
  const apply = (cmd) => {
    const next = history(draft, cmd)
    const changed = applyDraft(scene, draft, next)
    assert.deepEqual(changed, edited(base, next.past))
    draft = next
    scene = changed
  }
  apply(stock(8))
  const saved = scene
  assert.throws(() => apply({ batch: [{ pos: [3, 0, 0] }, stock(65)] }), /上限/)
  assert.equal(readAt(scene, [3, 0, 0]).id, stone.id)
  apply({ batch: [{ pos: [3, 0, 0] }, { pos: [3, 0, 0], block: stone }, { pos: [3, 0, 0] }] })
  apply({ pos: [-2, 8, 1], block: stone })
  apply({ pos: [-2, 8, 1] })
  apply(move)
  apply({ pos: [1, 0, 0] })
  for (let i = 0; i < 6; i++) apply('undo')
  for (let i = 0; i < 6; i++) apply('redo')
  apply('undo')
  apply({ pos: [1, 0, 0], block: stone })
  assert.equal(draft.future.length, 0)
  assert.equal(readAt(saved, [0, 0, 0]).items[0].count, 8)
})

test('incremental water, occlusion and cart geometry agree with full assembly across cell and overflow boundaries', () => {
  const part = (pos, id = 'stone', state = {}) => ({
    pos,
    kind: 'block',
    id: 'minecraft:' + id,
    state,
    items: [],
    region: 'test',
  })
  const min = [-1, 0, -1],
    max = [12000, 3, 56]
  const root = new Group(),
    mesh = new EditMesh(root),
    filters = { lo: min, hi: max, entities: true }
  const parts = [
    ...Array.from({ length: 530 }, (_, i) => part([120 + 12 * i, 0, 0])),
    part([11, 0, 0]),
    part([11, 0, 11], 'water'),
    { ...part([12.5, 1.0625, 4.5], 'minecart'), kind: 'entity', nbt: {} },
  ]
  let scene = { ...base, min, max, parts },
    draft = { base: scene, past: [], future: [] }
  function geometry(group) {
    const result = []
    group.traverse((node) =>
      node.userData.parts?.forEach((p, i) =>
        result.push(
          p.pos.join() +
            '|' +
            node.geometry.attributes.position.array.slice(12 * i, 12 * i + 12).join(),
        ),
      ),
    )
    return result.sort()
  }
  const update = () => {
    mesh.update(scene.parts, filters, undefined, new Set())
    const full = new Group()
    assemble(full, scene.parts, filters)
    assert.deepEqual(geometry(root), geometry(full))
    clear(full)
    return root.children
      .flatMap((g) => g.children)
      .find((m) => m.userData.parts.includes(parts[100])).geometry
  }
  const fixed = update()
  const additions = [
    part([12, 0, 0]),
    part([12, 0, 12], 'water', { level: '6' }),
    part([12, 1, 4], 'rail', { shape: 'ascending_east' }),
    part([6469, 0, 0]),
  ]
  for (const op of [
    { batch: additions.map(({ pos, id, state }) => ({ pos, block: { id, state } })) },
    'undo',
    'redo',
  ]) {
    const next = history(draft, op)
    const before = scene.parts
    scene = applyDraft(scene, draft, next)
    draft = next
    assert.ok(editDelta(scene.parts, before))
    assert.equal(update(), fixed)
  }
  mesh.dispose()
})

test('new pack tiles only rebuild waiting edit groups and reuse the existing texture', () => {
  const root = new Group(),
    mesh = new EditMesh(root)
  const filters = { lo: [0, 0, 0], hi: [80, 4, 4], entities: true }
  const liquid = (x, id) => ({
    pos: [x, 0, 0],
    kind: 'block',
    id: 'minecraft:' + id,
    state: {},
    items: [],
    region: 'test',
  })
  const parts = [liquid(1, 'water'), liquid(72, 'chest')]
  const pack = {
    atlas: {},
    images: new Map([
      ['water_still', [1, 1, 32, 32]],
      ['water_flow', [35, 1, 32, 32]],
    ]),
    shape: () => [],
  }
  const update = () => {
    mesh.update(parts, filters, pack, new Set())
    return parts.map((p) =>
      root.children.flatMap((g) => g.children).find((m) => m.userData.parts.includes(p)),
    )
  }
  const [water, chest] = update()
  const tex = water.material.map
  assert.ok(tex)
  assert.equal(chest.material.map, null)
  const version = tex.version
  pack.images.set('@chest/normal', [1, 1668, 64, 64])
  const [same, ready] = update()
  assert.equal(water, same)
  assert.notEqual(ready, chest)
  assert.equal(ready.material.map, tex)
  assert.ok(tex.version > version)
  pack.images.set('stone', [69, 1, 32, 32])
  const [other, otherChest] = update()
  assert.equal(same, other)
  assert.equal(ready, otherChest)
  mesh.dispose()
})

test('all rotations, mirror axes and overlapping destinations match the RC4 cell expansion', () => {
  const clip = { ...select(base.parts, box), history: [] }
  const cells = editBlocks(base.parts)
  for (const mirror of ['none', 'x', 'z'])
    for (const turns of [0, 1, 2, 3]) {
      for (const to of [
        [0, 0, 0],
        [1, 0, 0],
        [3, 0, 0],
        [-1, -1, -1],
      ]) {
        for (const moving of [true, false]) {
          const command = moving
            ? { ...move, mirror, turns, to, overwrite: true }
            : copyStep(clip, [], to, { mirror, turns }, true)
          const legacy = paste(clip, [], to, { mirror, turns }, cells, moving, true)
          assert.deepEqual(edited(base, [command]), edited(base, [legacy]))
        }
      }
    }
})
