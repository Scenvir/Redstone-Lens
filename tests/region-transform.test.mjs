import test from 'node:test'
import assert from 'node:assert/strict'
import { asVersion } from './region-fixture.mjs'
import { regions, record } from './region-fixture.mjs'
import { decode, inflate, parseNBT, tagTypes } from '../src/litematic.ts'
import { history, edited, applyDraft, overlappingBlocks, validateEdits } from '../src/editing.ts'
import { identical, sameBlock } from '../src/overlap.ts'
import { simulationParts } from '../src/circuit.ts'
import { exportSchematic } from '../src/schematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'
import { insideEntity } from '../src/selection.ts'
import { encodeRecording, decodeRecording } from '../src/recording.ts'

const file = regions(true),
  base = decode(file.buffer, file.name)
const merge = { op: 'deduplicate' }
const choose = (x, keep = '乙') => ({ op: 'resolve', pos: [x, 0, 0], keep })
const resolved = [merge, choose(3), choose(4), choose(5, '丙')]
const move = {
  op: 'move',
  min: base.min,
  max: base.max,
  to: [10, 0, 0],
  turns: 1,
  mirror: 'none',
  overwrite: false,
  entities: true,
}
const draft = (past) => ({ base, past, future: [] })
const saved = (past) => encodeRecording(file.name, file.buffer, record(past))
const reload = (past) => decode(exportSchematic(draft(past), file.buffer), file.name)
const at = (s, x) => s.parts.find((p) => p.kind === 'block' && p.pos.join() === [x, 0, 0].join())
const entity = (scene, id) => scene.parts.find((p) => p.id === 'minecraft:' + id)
const actors = (s) => s.parts.filter((p) => p.kind === 'entity')
const anchor = (p) => {
  const { TileX, TileY, TileZ, block_pos, Pos } = p.nbt
  const point = block_pos ? Array.from(block_pos) : [TileX, TileY, TileZ]
  return point.map((n, i) => n + p.pos[i] - Pos[i])
}
test('signed and empty region bounds retain air, touching air and coincident entities stay editable', () => {
  assert.deepEqual(base.regionBounds.get('乙'), { min: [1, 0, 0], max: [7, 1, 1] })
  assert.deepEqual(base.regionBounds.get('空分区'), { min: [9, 0, 0], max: [10, 1, 1] })
  assert.equal(base.regions, 4)
  assert.deepEqual(
    [...overlappingBlocks(base.parts).keys()],
    Array.from({ length: 6 }, (_, i) => [i + 1, 0, 0].join()),
  )
  assert.equal(actors(base).length, 4)
  assert.throws(() => edited(base, [move]), /1,0,0.*投影分区/)
  assert.throws(() => edited(base, [{ pos: [3, 0, 0] }]), /重叠/)
  assert.throws(
    () => edited(base, [{ ...move, max: [0, 0, 0], to: [3, 0, 0], overwrite: true }]),
    /重叠/,
  )
  assert.equal(at(edited(base, [{ pos: [0, 0, 0] }]), 0), undefined)
  assert.equal(
    actors(edited(base, [{ entity: 'remove', key: base.parts.indexOf(actors(base)[0]) }])).length,
    3,
  )
  assert.throws(() => simulationParts(base), /冲突/)
})
test('safe merge requires all copies, inventory, state, nested coordinates and NBT widths to agree', () => {
  const groups = overlappingBlocks(base.parts)
  assert.deepEqual([...groups.values()].map(identical), [true, true, false, false, false, true])
  const [a, b] = groups.get('2,0,0')
  assert.notEqual(a.nbt.x, b.nbt.x)
  assert.ok(sameBlock(a, b))
  assert.ok(!sameBlock(a, { ...b, state: { ...b.state, facing: 'south' } }))
  assert.ok(!sameBlock({ ...a, nbt: { custom: { x: 1 } } }, { ...b, nbt: { custom: { x: 2 } } }))
  assert.equal(groups.get('4,0,0')[0].nbt.Items[0][tagTypes].count, 1)
  assert.equal(groups.get('4,0,0')[1].nbt.Items[0][tagTypes].count, 3)
  assert.equal(groups.get('5,0,0').length, 3)
  const s = edited(base, [merge])
  assert.deepEqual([...overlappingBlocks(s.parts).keys()], ['3,0,0', '4,0,0', '5,0,0'])
  assert.equal(s.parts.length, base.parts.length - 4)
  assert.equal(at(s, 2).region, '甲')
  assert.throws(() => edited(base, [merge, merge]), /没有可以安全合并/)
  assert.throws(() => edited(base, [merge, choose(3, '丙')]), /唯一/)
  assert.throws(() => edited(base, [merge, choose(1)]), /没有重叠/)
  assert.throws(() => edited(base, [merge, { pos: [4, 0, 0] }]), /重叠/)
  assert.throws(() => validateEdits([{ ...choose(3), pos: [0.1, 0, 0] }]), /无效/)
  assert.throws(() => validateEdits([{ ...merge, keep: '甲' }]), /无效/)
  assert.throws(() => validateEdits([{ ...move, entities: 1 }]), /无效/)
})
test('a chosen source survives replay and export, a subsequent deletion cannot reveal a hidden copy', async () => {
  const steps = [...resolved, { pos: [1, 0, 0] }]
  const reopened = (await decodeRecording(await saved(steps))).scene
  for (const scene of [edited(base, steps), reopened, reload(steps)]) {
    assert.equal(overlappingBlocks(scene.parts).size, 0)
    assert.equal(at(scene, 1), undefined)
    assert.equal(at(scene, 3).region, '乙')
    assert.equal(at(scene, 3).items[0].count, 9)
    assert.equal(at(scene, 4).nbt.Items[0][tagTypes].count, 3)
    assert.equal(at(scene, 5).region, '丙')
    assert.equal(at(scene, 5).id, 'minecraft:glass')
    assert.equal(simulationParts(scene).length, scene.parts.length)
    assert.deepEqual(scene.regionBounds, base.regionBounds)
  }
  let scene = base,
    d = draft([])
  for (const step of [...steps, ...steps.map(() => 'undo'), ...steps.map(() => 'redo')]) {
    const next = history(d, step)
    scene = applyDraft(scene, d, next)
    d = next
    assert.deepEqual(scene.parts, edited(base, d.past).parts)
    if (!d.past.length) assert.ok(Buffer.from(exportSchematic(d, file.buffer)).equals(file.buffer))
  }
})
test('turning and shifting a mixed selection preserves continuous motion, facing, side and floor attachments', async () => {
  const steps = [...resolved, move]
  for (const scene of [
    edited(base, steps),
    (await decodeRecording(await saved(steps))).scene,
    reload(steps),
  ]) {
    const cart = entity(scene, 'chest_minecart'),
      frame = entity(scene, 'item_frame'),
      floor = entity(scene, 'glow_item_frame')
    assert.deepEqual(cart.pos, [11.25, 1, 0.25])
    assert.deepEqual(cart.nbt.Motion, [0.5, 0, 0.25])
    assert.deepEqual(cart.nbt.Rotation, [0, 4])
    assert.deepEqual(Array.from(cart.nbt.UUID), [1, 2, 3, 4])
    assert.equal(cart.items[0].count, 4)
    assert.deepEqual(entity(scene, 'armor_stand').pos, cart.pos)
    assert.deepEqual(entity(scene, 'armor_stand').nbt.Rotation, [120, 0])
    assert.deepEqual(anchor(frame), [11, 1, 5])
    assert.deepEqual(frame.pos, [11.96875, 1.5, 5.5])
    assert.equal(frame.nbt.Facing, 4)
    assert.equal(frame.nbt.ItemRotation, 1)
    assert.equal(floor.nbt.facing, 'up')
    assert.equal(floor.nbt.item_rotation, 7)
    assert.deepEqual(anchor(floor), [11, 1, 4])
  }
  assert.deepEqual(entity(base, 'chest_minecart').nbt.Rotation, [-90, 4])
})
test('mirror, quarter turns and origin expansion preserve original and moved frame anchors', () => {
  const mirror = { ...move, to: base.min, turns: 0, mirror: 'x' }
  let scene = reload([...resolved, mirror])
  assert.deepEqual(entity(scene, 'chest_minecart').pos, [10.75, 1, 0.75])
  assert.deepEqual(entity(scene, 'chest_minecart').nbt.Motion, [-0.25, 0, -0.5])
  assert.equal(entity(scene, 'item_frame').nbt.ItemRotation, 7)
  assert.deepEqual(anchor(entity(scene, 'glow_item_frame')), [6, 1, 0])
  const back = { ...move, min: move.to, max: [11, 1, 10], to: base.min, turns: 3 }
  scene = reload([...resolved, move, back])
  for (const original of actors(base)) {
    const next = scene.parts.find((p) => p.id === original.id)
    assert.deepEqual(next.pos, original.pos)
    assert.deepEqual(next.nbt.Rotation, original.nbt.Rotation)
    if (original.id.endsWith('frame')) assert.deepEqual(anchor(next), anchor(original))
  }
  const tree = parseNBT(inflate(file.buffer), true)
  tree.Regions = { 乙: tree.Regions.乙 }
  const raw = writeNBT(tree),
    single = decode(raw, file.name)
  const past = [{ pos: [20, 1, 1], block: { id: 'minecraft:stone', state: {} } }]
  const out = decode(exportSchematic({ base: single, past }, raw), file.name)
  assert.deepEqual(actors(out).map(anchor), actors(single).map(anchor))
})
test('entity-only clipboard snapshots keep separate identities through stock edits, move, delete and reopen', async () => {
  const source = entity(base, 'chest_minecart'),
    key = base.parts.indexOf(source)
  const stock = (key, count) => ({
    entity: 'stock',
    key,
    stock: { slot: 0, id: 'minecraft:diamond', count },
  })
  const copy = { ...move, min: [0, 1, 0], max: [0, 1, 0], op: 'copy', to: [0, 4, 0], snapshot: 0 }
  const steps = [stock(key, 8), copy]
  const copied = edited(base, steps)
  const [cart, stand] = actors(copied).slice(-2)
  assert.equal(cart.items[0].count, 4)
  assert.equal(cart.nbt.UUID, undefined)
  assert.notEqual(cart.editKey, stand.editKey)
  assert.deepEqual(cart.pos, stand.pos)
  steps.push({ ...move, min: [0, 4, 0], max: [0, 4, 0], to: [0, 5, 0] }, stock(cart.editKey, 12), {
    entity: 'remove',
    key: stand.editKey,
  })
  for (const scene of [
    edited(base, steps),
    (await decodeRecording(await saved(steps))).scene,
    reload(steps),
  ]) {
    assert.equal(actors(scene).length, 5)
    const duplicate = actors(scene).find((p) => p.pos[1] === 5)
    assert.equal(duplicate.items[0].count, 12)
    assert.equal(duplicate.nbt.UUID, undefined)
    assert.equal(entity(scene, 'chest_minecart').items[0].count, 8)
  }
})
test('entity inclusion uses continuous half-open bounds, rejects passengers or excess net additions atomically', () => {
  assert.ok(insideEntity(move, [0, 1.999, 1.999]))
  assert.ok(!insideEntity(move, [0, 2, 1]))
  const p = actors(base)[0]
  const riding = { ...p, nbt: { ...p.nbt, Passengers: [{}] } }
  assert.throws(() => edited({ ...base, parts: [riding] }, [move]), /骑乘/)
  const away = { ...p, pos: [30, 1, 0] }
  const full = { ...base, parts: [p, ...Array(199999).fill(away)] }
  assert.throws(() => edited(full, [{ ...move, op: 'copy', snapshot: 0 }]), /20 万.*超出 1/)
  assert.equal(full.parts[0], p)
})
test('RC5 area commands leave entities in place and older records reject newer instructions', async () => {
  const legacy = async (steps) => decodeRecording(asVersion(await saved(steps), '1.0.0-rc.5'))
  const { entities, ...old } = { ...move, max: [0, 1, 0], to: [20, 0, 0] }
  assert.deepEqual(actors((await legacy([old])).scene), actors(base))
  for (const s of [merge, choose(3), { ...old, entities }, { ...old, order: 'source' }])
    await assert.rejects(legacy([s]), /版本不支持/)
})

test('source order preserves tick registration on overlapping moves, including overwritten destinations', async () => {
  const op = { ...move, max: [2, 1, 1], to: [1, 0, 0], turns: 0, order: 'source' }
  const start = edited(base, resolved)
  assert.throws(() => edited(base, [...resolved, op]), /占用/)
  assert.throws(() => validateEdits([{ ...op, order: 'other' }]), /移动顺序无效/)
  const steps = [...resolved, { ...op, overwrite: true }]
  for (const s of [edited(base, steps), (await decodeRecording(await saved(steps))).scene]) {
    assert.equal(s.parts.length, start.parts.length - 1)
    assert.equal(at(s, 0), undefined)
    assert.equal(at(s, 3).items[0].count, 4)
    assert.deepEqual(
      s.parts.map((p) => p.id),
      start.parts.filter((p) => p !== at(start, 3)).map((p) => p.id),
    )
    assert.deepEqual(
      s.parts
        .filter((p) => p.kind === 'block')
        .slice(0, 3)
        .map((p) => p.pos[0]),
      [1, 2, 3],
    )
    assert.deepEqual(entity(s, 'chest_minecart').pos, [1.25, 1, 0.75])
  }
  const legacy = { ...op, overwrite: true }
  delete legacy.order
  assert.notDeepEqual(
    edited(base, [...resolved, legacy]).parts.map((p) => p.id),
    edited(base, steps).parts.map((p) => p.id),
  )
  const before = draft(resolved),
    after = history(before, { ...op, overwrite: true, entities: false })
  assert.deepEqual(applyDraft(start, before, after), edited(base, after.past))
})
