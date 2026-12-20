import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { inventory } from '../src/litematic.ts'
import { catalog, choices, itemId } from '../src/catalog.ts'
import { editableStock, edited, validateEdits, stackLimit } from '../src/editing.ts'
import { assemble, clear } from '../src/mesh.ts'
import { panels, boatTexture } from '../src/entity-model.ts'
import { sceneIcons } from '../src/assets.ts'
import { network, measure } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
const pos = [0, 0, 0]
const block = (key, state = {}, nbt = {}) => ({
  kind: 'block',
  id: 'minecraft:' + key,
  pos,
  state,
  items: inventory(nbt),
  nbt,
})
const base = (p) => ({ min: pos, max: pos, parts: [p] })
const stock = (slot, id, count) => ({ pos, stock: { slot, id, count } })

test('one entry per block, while state choices include invisible properties and model variants', () => {
  const part = block('repeater', { delay: '3', powered: 'true', facing: 'south' })
  const objects = catalog([part, block('repeater', { delay: '2' }), block('glass')])
  assert.equal(objects.blocks.filter((b) => b.id === part.id).length, 1)
  assert.equal(objects.present.size, 2)
  assert.equal(itemId('minecraft:redstone_wire'), 'minecraft:redstone')
  assert.equal(itemId('minecraft:redstone_wall_torch'), 'minecraft:redstone_torch')
  assert.equal(itemId('minecraft:water'), 'minecraft:water_bucket')
  assert.deepEqual(choices(part).find((o) => o.key === 'delay').options, ['1', '2', '3', '4'])
  const mock = {
    json: () => ({ multipart: [{ when: { OR: [{ east: 'none' }, { east: 'up|side' }] } }] }),
  }
  const wire = choices(block('redstone_wire', { east: 'side', power: '11' }), mock)
  assert.deepEqual(wire[0].options, ['none', 'up', 'side'])
  assert.equal(wire[1].options.length, 16)
  assert.equal(choices(block('barrel', { facing: 'north' }))[0].options.length, 6)
})

test('storage updates preserve unrelated tags, custom stack limits and physical slot numbers', () => {
  const p = block(
    'hopper',
    { enabled: 'true', facing: 'down' },
    {
      TransferCooldown: 3,
      Items: [
        { id: 'minecraft:diamond', count: 8 },
        { id: 'minecraft:stone', Count: 3, components: { 'minecraft:max_stack_size': 4 } },
      ],
    },
  )
  const before = structuredClone(p)
  const edits = [
    { pos, stock: { slot: 0 } },
    stock(1, 'minecraft:stone', 4),
    stock(4, 'minecraft:ender_pearl', 16),
  ]
  validateEdits(edits)
  const next = edited(base(p), edits).parts[0]
  assert.deepEqual(
    next.items.map((i) => [i.slot, i.count]),
    [
      [1, 4],
      [4, 16],
    ],
  )
  assert.equal(next.items[0].data.Count, 4)
  assert.equal(stackLimit('minecraft:stone', next, 1), 4)
  assert.equal(next.nbt.TransferCooldown, 3)
  assert.deepEqual(p, before)
  assert.equal(measure(next).signal, 6)
  const c = describeCircuit([next], network([next])).cells[0]
  assert.equal(c.analog, 6)
  const changed = edited(base(next), [stock(1, 'minecraft:diamond', 12)]).parts[0]
  assert.equal(changed.items[0].data.components, undefined)
  assert.throws(() => edited(base(p), [stock(1, 'minecraft:stone', 5)]))
  assert.throws(() => edited(base(p), [stock(5, 'minecraft:stone', 1)]))
  assert.throws(() => validateEdits([stock(1, 'minecraft:air', 1)]))
  assert.throws(() =>
    validateEdits([{ pos, stock: { slot: 1 }, block: { id: 'minecraft:stone', state: {} } }]),
  )
  assert.throws(() => validateEdits([stock(1, 'minecraft:stone', 0)]))
})

test('unknown, duplicate and loot inventories cannot be overwritten', () => {
  for (const nbt of [
    {},
    { Items: [], LootTable: 'example' },
    {
      Items: [
        { Slot: 0, id: 'stone' },
        { Slot: 0, id: 'apple' },
      ],
    },
  ]) {
    const p = block('chest', {}, nbt)
    assert.equal(editableStock(p), false)
    assert.throws(() => edited(base(p), [stock(0, 'minecraft:stone', 1)]))
  }
  const p = block('barrel', {}, { items: [{ slot: 7, id: 'minecraft:stone', count: 2 }] })
  const updated = edited(base(p), [stock(7, 'minecraft:stone', 5)]).parts[0]
  assert.equal(updated.nbt.items[0].count, 5)
  assert.equal(updated.nbt.Items, undefined)
})

const body = (id, nbt = {}) => ({ ...block(id, {}, nbt), kind: 'entity' })
test('boat types resolve distinct sheets and legacy wood names', () => {
  assert.equal(boatTexture(body('chest_boat', { Type: 'oak' })), '@chest_boat/oak')
  assert.equal(boatTexture(body('boat', { Type: 'spruce' })), '@boat/spruce')
  assert.equal(boatTexture(body('dark_oak_chest_boat')), '@chest_boat/dark_oak')
  assert.equal(boatTexture(body('bamboo_chest_raft')), '@chest_boat/bamboo')
  assert.equal(boatTexture(body('oak_boat')), '@boat/oak')
  assert.equal(panels(body('bamboo_raft')).length, 6)
  const hull = panels(body('oak_chest_boat'))
  assert.equal(hull.length, 12)
  assert.deepEqual(
    hull.slice(0, 5).map((p) => p.uv[1]),
    [0, 19, 27, 35, 43],
  )
  assert.deepEqual(
    hull.slice(-3).map((p) => p.uv[1]),
    [76, 59, 59],
  )
})
test('stand pose, mirror and base plate do not shift UV indices, full sheets stay in bounds', () => {
  const small = body('armor_stand', {
    ShowArms: 1,
    Small: 1,
    NoBasePlate: 1,
    Pose: { LeftArm: [30, 15, 10] },
  })
  const p = panels(small)
  assert.equal(p.length, 9)
  assert.deepEqual(p.at(-1).rotation, [30, -15, -10])
  assert.equal(p.at(-1).mirror, true)
  assert.deepEqual(p[0].uv, [8, 0])
  const filters = { lo: pos, hi: pos, entities: true }
  for (const [entity, w, h] of [
    [small, 64, 64],
    [body('oak_boat'), 128, 64],
    [body('oak_chest_boat'), 128, 128],
    [body('bamboo_raft'), 128, 64],
  ]) {
    const group = new Group(),
      key = [...sceneIcons([entity], false)].find((k) => k.startsWith('@'))
    assemble(group, [entity], filters, { atlas: {}, images: new Map([[key, [0, 0, w, h]]]) })
    const geo = group.children[0].geometry
    assert.equal(geo.attributes.uv.count, panels(entity).length * 24)
    for (let i = 0; i < geo.attributes.uv.count; i++) {
      const uv = geo.attributes.uv
      const x = uv.getX(i) * 2048,
        y = (1 - uv.getY(i)) * 2048
      assert.ok(x >= 0 && x <= w && y >= 0 && y <= h)
    }
    geo.computeBoundingBox()
    if (entity === small) assert.equal(geo.boundingBox.max.y, 15 / 16)
    clear(group)
  }
})
