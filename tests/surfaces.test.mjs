import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, PerspectiveCamera, OrthographicCamera, Vector3, Raycaster, FrontSide } from 'three'
import { assemble, clear } from '../src/mesh.ts'
import { LiveMesh } from '../src/live-mesh.ts'
import {
  transparentSort,
  glassBlock,
  glassTransparency,
  defaultTransparency,
  changeGlass,
} from '../src/surfaces.ts'

const block = (id, x, y = 0, z = 0, state = {}) => ({
  id: 'minecraft:' + id,
  kind: 'block',
  pos: [x, y, z],
  items: [],
  state,
})
const all = { lo: [-64, -64, -64], hi: [128, 128, 128], opacity: 0.05 }
function meshAt(group, part) {
  let mesh
  group.traverse((obj) => {
    if (obj.userData.parts?.includes(part)) mesh = obj
  })
  assert.ok(mesh)
  return mesh
}
test('glass, panes, leaves and other blends have independent depth and opacity policies', () => {
  for (const k of [
    'glass',
    'glass_pane',
    'tinted_glass',
    'gray_stained_glass',
    'light_blue_stained_glass_pane',
  ])
    assert.ok(glassBlock(k))
  for (const k of ['spyglass', 'glass_bottle', 'water', 'oak_leaves', 'ice'])
    assert.equal(glassBlock(k), false)
  for (const invalid of ['12', 12.5, null, -1, 101, NaN, Infinity])
    assert.equal(glassTransparency(invalid), defaultTransparency)
  const water = block('water', 0),
    slime = block('slime_block', 2),
    leaf = block('oak_leaves', 4),
    glass = block('tinted_glass', 6),
    pane = block('white_stained_glass_pane', 8)
  const group = new Group()
  const parts = [water, slime, leaf, glass, pane]
  assemble(group, parts, all)
  const foliage = meshAt(group, leaf)
  assert.equal(foliage.material.side, FrontSide)
  assert.equal(foliage.material.depthWrite, true)
  assert.ok(foliage.material.alphaTest > 0)
  assert.equal(foliage.material.transparent, false)
  const frame = meshAt(group, glass)
  assert.equal(frame.material.side, FrontSide)
  assert.equal(frame.material.depthWrite, false)
  assert.equal(frame.material.transparent, true)
  const vertices = frame.geometry.attributes.position
  for (const value of [0, 78, 100]) {
    changeGlass(group, value, 0.05)
    assert.equal(meshAt(group, pane).material.opacity, (100 - value) / 100)
    assert.equal(frame.visible, value !== 100)
    assert.equal(frame.geometry.attributes.position, vertices)
    assert.equal(foliage.material.opacity, 1)
    assert.equal(meshAt(group, water).material.opacity, 0.36)
    assert.equal(meshAt(group, slime).material.opacity, 0.36)
  }
  clear(group)
  const filters = { ...all, xray: true }
  const piston = block('piston', 10, 0, 0, { facing: 'north', extended: 'false' })
  const live = new LiveMesh(group, [...parts, piston], filters, undefined, new Set())
  assert.equal(meshAt(group, glass).visible, false)
  changeGlass(group, 50, filters.opacity)
  assert.equal(meshAt(group, glass).material.opacity, 0.025)
  glass.pos = [7, 0, 0]
  live.update([glass], filters)
  assert.equal(meshAt(group, glass).material.opacity, 0.025)
  assert.equal(meshAt(group, water).material.opacity, 0.05)
  changeGlass(group, defaultTransparency, 0.05)
  clear(group)
})

test('live water updates remove shared faces across batches and restore them on rewind', () => {
  const root = new Group()
  const a = block('water', 31)
  const b = { ...block('water', 32, 0, 0, { level: '1' }), synthetic: true, hidden: true }
  const parts = [a, b, ...Array.from({ length: 384 }, (_, i) => block('stone', i + 200))]
  const live = new LiveMesh(root, parts, all, undefined, new Set())
  const faces = (p) => meshAt(root, p).userData.parts.filter((part) => part === p).length
  const full = faces(a)
  b.hidden = false
  live.update([b], all)
  assert.ok(faces(a) < full)
  assert.equal(faces(a), faces(b))
  a.hidden = true
  live.update([a], all)
  assert.equal(faces(b), full)
  a.hidden = false
  b.hidden = true
  live.update([a, b], all)
  assert.equal(faces(a), full)
  clear(root)
})

test('single-sided leaves do not compete with the solid at the shared boundary', () => {
  const leaf = block('spruce_leaves', 0, 0, 1),
    lamp = block('redstone_lamp', 0)
  const group = new Group()
  assemble(group, [leaf, lamp], all)
  const ray = new Raycaster(new Vector3(0.2, 0.3, 4), new Vector3(0, 0, -1))
  const hits = ray.intersectObjects(group.children)
  const shared = hits.filter((h) => Math.abs(h.point.z - 1) < 1e-6)
  assert.equal(shared.length, 1)
  assert.equal(shared[0].object.userData.parts[shared[0].face.a >> 2], lamp)
  assert.equal(hits[0].object.userData.parts[hits[0].face.a >> 2], leaf)
  clear(group)
})

test('paired sheets keep one hit per side and the correct face, even in x-ray mode', () => {
  for (const [id, axis, front, back, thickness] of [
    ['scaffolding', 1, 'up', 'down', 0.01],
    ['mangrove_roots', 2, 'south', 'north', 0.002],
    ['sunflower', 0, 'east', 'west', 0],
    ['ladder', 2, 'south', 'north', 0],
    ['iron_bars', 0, 'east', 'west', 0],
  ]) {
    const from = [0, 0, 0],
      to = [16, 16, 16]
    from[axis] = 8 - thickness
    to[axis] = 8
    const faces = { [front]: { texture: 'a' }, [back]: { texture: 'b' } }
    const model = { elements: [{ from, to, faces }] }
    const pack = {
      shape: () => [{ x: 0, y: 0, model }],
      texture: (_, ref) => ref,
      images: new Map([
        ['a', [1, 1, 32, 32]],
        ['b', [1025, 1, 32, 32]],
      ]),
    }
    for (const xray of [false, true]) {
      const group = new Group()
      const part = block(id, 0)
      assemble(group, [part], { ...all, xray }, pack)
      const mesh = meshAt(group, part)
      assert.equal(mesh.material.depthWrite, !xray)
      for (const side of [-1, 1]) {
        // Avoid both diagonals so the ray never hits a shared triangle edge.
        const origin = new Vector3(0.3, 0.4, 0.53).setComponent(axis, side * 2)
        const direction = new Vector3().setComponent(axis, -side)
        const hits = new Raycaster(origin, direction).intersectObjects(group.children)
        assert.equal(hits.length, 1, id)
        assert.equal(hits[0].uv.x < 0.5, side === 1, id)
      }
      clear(group)
    }
  }
})

test('glass order is stable during rotation, changes across the object and preserves hit ownership', () => {
  const front = block('glass', 0, 0, 4),
    back = block('black_stained_glass', 0, 0, 0)
  const group = new Group()
  assemble(group, [front, back], all)
  const mesh = meshAt(group, front)
  const independent = new Group()
  assemble(independent, [block('stone', 8)], all)
  const other = independent.children[0].geometry.index
  const index = mesh.geometry.index
  assert.notEqual(other.array.buffer, index.array.buffer)
  for (const camera of [new PerspectiveCamera(), new OrthographicCamera()]) {
    const update = () => {
      camera.updateMatrixWorld()
      mesh.userData.glass.update(mesh, camera)
    }
    const first = () => mesh.userData.parts[index.array[0] >> 2]
    camera.position.set(0.2, 0.3, 7)
    camera.lookAt(0.2, 0.3, 0)
    update()
    assert.equal(first(), back)
    const version = index.version
    for (let i = 0; i < 25; i++) {
      camera.rotation.y = i * 0.014
      update()
    }
    if (camera.isPerspectiveCamera) assert.equal(index.version, version)
    const hit = new Raycaster(camera.position, new Vector3(0, 0, -1)).intersectObject(mesh)[0]
    assert.equal(hit.object.userData.parts[hit.face.a >> 2], front)
    camera.position.z = -3
    camera.lookAt(0.2, 0.3, 2)
    update()
    assert.equal(first(), front)
    assert.deepEqual([...other.array.slice(0, 6)], [0, 2, 1, 0, 3, 2])
  }
  clear(group)
  clear(independent)
})

test('separate glass batches use distance from the camera cell, even when projected depth swaps', () => {
  const camera = new PerspectiveCamera()
  camera.position.set(0.4, 0.2, 70)
  const group = new Group()
  const sections = [0, 32, 64].map((z) => {
    const part = block('glass', 0, 0, z)
    assemble(group, [part], all)
    const obj = meshAt(group, part)
    return { object: obj, z, id: obj.id, groupOrder: 0, renderOrder: obj.renderOrder }
  })
  for (const angle of [0, Math.PI / 2, Math.PI]) {
    camera.rotation.y = angle
    camera.updateMatrixWorld()
    for (const item of sections) {
      item.object.userData.glass.update(item.object, camera)
      item.z *= -1
    }
    assert.deepEqual([...sections].reverse().sort(transparentSort), sections)
  }
  assert.ok(transparentSort({ ...sections[0], renderOrder: 2 }, sections[2]) > 0)
  clear(group)
})

test('a local state change patches only affected attributes and bounds until topology changes', () => {
  const parts = Array.from({ length: 64 }, (_, i) =>
    block('redstone_lamp', i % 8, 0, i >> 3, { lit: 'false' }),
  )
  const p = parts[12]
  const root = new Group()
  const live = new LiveMesh(root, parts, all, undefined, new Set())
  const mesh = meshAt(root, p)
  const g = mesh.geometry
  g.computeBoundingSphere()
  const sphere = g.boundingSphere
  p.state = { lit: 'true' }
  live.update([p], all)
  assert.equal(meshAt(root, p), mesh)
  assert.equal(g.boundingSphere, sphere)
  assert.equal(g.attributes.color.version, 1)
  assert.equal(g.attributes.position.version, 0)
  assert.deepEqual(g.attributes.color.updateRanges, [{ start: 12 * 72, count: 72 }])
  for (let i = 0; i < 100; i++) {
    p.state = { lit: String(!!(i % 2)) }
    live.update([p], all)
  }
  assert.ok(g.attributes.color.updateRanges.length <= 32)
  p.offset = [0, 0.5, 0]
  live.update([p], all)
  assert.equal(g.boundingSphere, null)
  assert.equal(g.attributes.position.version, 1)
  const rebuilt = new Group()
  assemble(rebuilt, parts, all)
  for (const key of ['color', 'position'])
    assert.deepEqual(g.attributes[key].array, meshAt(rebuilt, p).geometry.attributes[key].array)
  p.hidden = true
  live.update([p], all)
  assert.notEqual(meshAt(root, parts[0]), mesh)
  assert.equal(meshAt(root, parts[0]).userData.parts.length, 63 * 6)
  assert.equal(meshAt(root, parts[0]).userData.parts.includes(p), false)
  clear(root)
  clear(rebuilt)
})

test('a textured lamp updates UVs without invalidating the shared atlas or its neighbours', () => {
  const parts = Array.from({ length: 16 }, (_, i) =>
    block('redstone_lamp', i, 0, 0, { lit: 'false' }),
  )
  const pack = {
    atlas: {},
    images: new Map([
      ['true', [35, 1, 32, 32]],
      ['false', [1, 1, 32, 32]],
    ]),
    texture: (m, t) => t,
    shape: (p) => [
      {
        x: 0,
        y: 0,
        model: {
          elements: [
            { from: [0, 0, 0], to: [16, 16, 16], faces: { south: { texture: p.state.lit } } },
          ],
        },
      },
    ],
  }
  const root = new Group()
  const live = new LiveMesh(root, parts, all, pack, new Set())
  const mesh = meshAt(root, parts[3])
  const { uv, color, position } = mesh.geometry.attributes
  const old = uv.array.slice()
  assert.ok(uv.array instanceof Uint16Array && uv.normalized)
  let disposed = false
  mesh.material.map.addEventListener('dispose', () => (disposed = true))
  parts[3].state = { lit: 'true' }
  live.update([parts[3]], all)
  assert.equal(disposed, false)
  assert.equal(meshAt(root, parts[3]), mesh)
  assert.equal(color.version + position.version, 0)
  assert.equal(uv.version, 1)
  assert.deepEqual(uv.updateRanges, [{ start: 24, count: 8 }])
  assert.deepEqual(uv.array.slice(0, 24), old.slice(0, 24))
  assert.deepEqual(uv.array.slice(32), old.slice(32))
  assert.notDeepEqual(uv.array.slice(24, 32), old.slice(24, 32))
  clear(root)
  assert.equal(disposed, true)
})
