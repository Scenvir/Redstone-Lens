import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Raycaster, Vector3 } from 'three'
import { assemble, clear, included, waterGrid } from '../src/mesh.ts'
import { validPng, sceneIcons } from '../src/assets.ts'
import { color, names } from '../src/models.ts'

const block = (id, pos, state = {}) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  pos,
  state,
  items: [],
})
const all = { lo: [-5, -5, -5], hi: [5, 5, 5] }

test('fallback production materials distinguish all concrete, powder and carpet colours', () => {
  const products = Object.keys(names).filter((id) => id.endsWith('_concrete'))
  assert.equal(products.length, 16)
  assert.equal(new Set(products.map(color)).size, 16)
  for (const product of products) {
    assert.equal(names[product + '_powder'], names[product] + '粉末')
    assert.match(names[product.replace('_concrete', '_carpet')], /地毯$/)
    assert.notEqual(color(product), color(product + '_powder'))
  }
})

test('zero power dust is dark on both fallback and tinted faces, including raised arms', () => {
  const pack = {
    shape: () => [
      {
        x: 0,
        y: 0,
        model: {
          elements: [
            {
              from: [0, 0, 0],
              to: [16, 0, 16],
              faces: { up: { texture: '#wire', tintindex: 0 } },
            },
          ],
        },
      },
    ],
    texture: () => 'wire',
    images: new Map(),
  }
  for (const resource of [undefined, pack]) {
    const reds = (power) => {
      const group = new Group()
      assemble(group, [block('redstone_wire', [0, 0, 0], { east: 'up', power })], all, resource)
      const colors = group.children[0].geometry.attributes.color
      const r = Array.from({ length: colors.count }, (_, i) => colors.getX(i))
      clear(group)
      return r
    }
    const dark = reds('0'),
      lit = reds('1')
    assert.ok(dark.length && dark.every((r, i) => r > 0 && r < lit[i] / 10))
    assert.deepEqual(lit, reds('15'))
  }
})

test('a flat or sloping rail has one pickable double-sided surface with no shortfall at either end', () => {
  for (const id of ['rail', 'powered_rail', 'detector_rail', 'activator_rail']) {
    for (const angle of [0, 45, -45]) {
      const y = angle ? 9 : 1
      const element = {
        from: [0, y, 0],
        to: [16, y, 16],
        rotation: { origin: [8, y, 8], axis: 'x', angle, rescale: true },
        faces: { up: { texture: '#r' }, down: { texture: '#r' } },
      }
      const pack = {
        shape: () => [{ x: 0, y: 90, model: { elements: [element] } }],
        texture: () => 'r',
        images: new Map(),
      }
      const rail = block(id, [0, 0, 0])
      const group = new Group()
      assemble(group, [rail], all, pack)
      const [mesh] = group.children
      assert.deepEqual(mesh.userData.parts, [rail])
      const g = mesh.geometry
      g.computeBoundingBox()
      const { min, max } = g.boundingBox
      assert(Math.abs(min.x) < 1e-6 && Math.abs(max.x - 1) < 1e-6)
      assert.equal(min.y, 1 / 16)
      assert.equal(max.y, angle ? 17 / 16 : 1 / 16)
      for (const d of [-1, 1]) {
        const ray = new Raycaster(new Vector3(0.3, -2 * d, 0.4), new Vector3(0, d, 0))
        assert.equal(ray.intersectObject(mesh).length, 1)
      }
      clear(group)
    }
  }
})

test('water on ice has a raised bottom and a continuous sloping surface even across live batches', () => {
  const a = block('water', [0, 1, 0], { level: '0' })
  const b = block('water', [1, 1, 0], { level: '6' })
  const parts = [a, b]
  const shared = { faces: 0, water: waterGrid(parts, all) }
  const group = new Group()
  const top = (mesh) => {
    const pos = mesh.geometry.attributes.position
    const heights = []
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      assert(y > 1 && y < 2)
      if (i >= 4 && i < 8) heights.push(y)
    }
    return heights
  }
  for (const p of parts) assemble(group, [p], all, undefined, undefined, shared)
  assert.equal(shared.faces, 10)
  const [left, right] = group.children.map(top)
  assert(left[0] > left[1] && right[0] > right[1])
  assert.equal(left[1], right[0])
  assert.equal(left[2], right[3])
  clear(group)
  assemble(group, parts, { ...all, hi: [0, 1, 0] })
  const [cut] = group.children
  assert.equal(cut.userData.parts.length, 6)
  const pos = cut.geometry.attributes.position
  assert.deepEqual(
    [8, 9, 10, 11].map((i) => pos.getY(i)),
    left,
  )
  clear(group)
})

test('bubble columns, falling water and a waterlogged rail share an exterior without hiding the rail', () => {
  const parts = [
    block('bubble_column', [0, 0, 0]),
    block('water', [0, 1, 0], { level: '8' }),
    block('powered_rail', [1, 1, 0], { shape: 'east_west', waterlogged: 'true' }),
  ]
  const group = new Group()
  assemble(group, parts, all)
  const wet = group.children.find((m) => m.material.transparent)
  const dry = group.children.find((m) => !m.material.transparent)
  assert.equal(wet.userData.parts.length, 14)
  assert(dry.userData.parts.length && dry.userData.parts.every((p) => p === parts[2]))
  const grid = waterGrid(parts, all)
  assert.deepEqual(grid.surface([0, 0, 0]).heights, [1, 1, 1, 1])
  assert.deepEqual(grid.surface([0, 1, 0]).heights, Array(4).fill(8 / 9))
  clear(group)
})

test('the simulation preloads newly smelted drops without displacing saved items', () => {
  const parts = [
    {
      kind: 'block',
      id: 'minecraft:hopper',
      items: [{ id: 'minecraft:iron_ore' }, { id: 'minecraft:lava_bucket' }],
    },
    {
      kind: 'entity',
      id: 'minecraft:item',
      nbt: { Item: { id: 'minecraft:wet_sponge' } },
      items: [],
    },
  ]
  const saved = ['iron_ore', 'lava_bucket', 'wet_sponge']
  assert.deepEqual([...sceneIcons(parts, true)], saved)
  parts.push({ kind: 'block', id: 'minecraft:furnace', items: [] })
  assert.deepEqual([...sceneIcons(parts, false)], saved)
  assert.deepEqual(
    [...sceneIcons(parts, true)],
    [...saved, 'iron_ingot', 'bucket', 'sponge', 'water_bucket'],
  )
})

test('chunk boundaries retain every quad and its pickable owner', () => {
  const parts = Array.from({ length: 3000 }, (_, x) => ({
    id: 'minecraft:stone',
    kind: 'block',
    state: {},
    items: [],
    pos: [x * 2, 0, 0],
  }))
  const group = new Group()
  assemble(group, parts, { lo: [0, 0, 0], hi: [6000, 0, 0] })
  assert(group.children.length >= 3)
  let face = 0
  for (const mesh of group.children) {
    const g = mesh.geometry
    assert(g.index.array instanceof Uint16Array)
    assert.equal(g.index.count, mesh.userData.parts.length * 6)
    assert.equal(g.getAttribute('position').count, mesh.userData.parts.length * 4)
    assert.equal(g.getAttribute('uv'), undefined)
    assert(g.index.array.every((i) => i < g.getAttribute('position').count && i !== 65535))
    for (const owner of mesh.userData.parts) assert.equal(owner, parts[Math.floor(face++ / 6)])
  }
  assert.equal(face, parts.length * 6)
  for (const i of [0, 170, 171, 2901, 2902, 2999]) {
    const ray = new Raycaster(new Vector3(i * 2 + 0.3, 2, 0.4), new Vector3(0, -1, 0))
    const [hit] = ray.intersectObjects(group.children)
    assert.equal(hit.object.userData.parts[Math.floor(hit.faceIndex / 2)], parts[i])
  }
  clear(group)
  assert.equal(group.children.length, 0)
})

test('PNG preflight checks signature, IHDR and dimension budget on sliced input', () => {
  const bytes = new Uint8Array(45).subarray(12)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  view.setUint32(16, 16)
  view.setUint32(20, 16)
  assert(validPng(bytes, 256))
  assert(!validPng(bytes, 255))
  assert(!validPng(bytes.subarray(0, 24), 256))
  view.setUint32(16, 0)
  assert(!validPng(bytes, 256))
  view.setUint32(16, 16)
  bytes[0] = 0
  assert(!validPng(bytes, 256))
})

test('a pushed block stays visible outside the original box until explicitly sliced', () => {
  const block = { kind: 'block', pos: [3, 0, 0] }
  const min = [0, 0, 0],
    max = [2, 1, 1]
  const f = { lo: min, hi: max, liveBounds: { min, max }, axis: 0 }
  assert(included(block, f))
  assert(!included(block, { ...f, hi: [1, 1, 1] }))
  assert(!included({ ...block, hidden: true }, f))
  assert(!included(block, { ...f, single: true }))
})
