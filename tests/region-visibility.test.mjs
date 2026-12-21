import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { decode } from '../src/litematic.ts'
import { edited } from '../src/editing.ts'
import { regionEntries, regionLayers } from '../src/region-model.ts'
import { RegionBackdrop } from '../src/region-backdrop.ts'
import { RegionMesh } from '../src/region-mesh.ts'
import { FaceLimitError, assemble, clear } from '../src/mesh.ts'
import { previewFaces } from '../src/limits.ts'
import { encodeRecording, decodeRecording } from '../src/recording.ts'
import { asVersion, regions, record } from './region-fixture.mjs'
const input = regions(true)
const base = decode(input.buffer, input.name)
const layer = (scene, name, mode = 'highlight') => regionLayers(scene, { name, mode })
const blocks = (parts) => parts.filter((p) => p.kind === 'block')
const keys = (parts) => blocks(parts).map((p) => p.pos.join())

test('region membership respects signed file bounds, empty regions, and edited cells', () => {
  const scene = edited(base, [
    { pos: [7, 1, 0], block: { id: 'minecraft:stone', state: {} } },
    { pos: [11, 0, 0], block: { id: 'minecraft:gold_block', state: {} } },
  ])
  const rows = regionEntries(scene)
  assert.equal(rows.length, 5)
  assert.deepEqual(rows.find((r) => r.name === '空分区').min, [9, 0, 0])
  assert.deepEqual(rows.find((r) => r.name === '乙').max, [7, 1, 1])
  assert.ok(layer(scene, '乙').display.parts.some((p) => p.pos.join() === '7,1,0'))
  assert.equal(layer(scene, rows.at(-1).name).display.parts[0].id, 'minecraft:gold_block')
  const original = rows.flatMap((r) => {
    const parts = layer(scene, r.name).display.parts
    assert.equal(r.blocks + r.entities, parts.length)
    return parts
  })
  assert.equal(new Set(original).size, scene.parts.length)
  assert.deepEqual(scene.regionBounds, base.regionBounds)
  assert.deepEqual(base.regionBounds.get('乙'), { min: [1, 0, 0], max: [7, 1, 1] })
})

test('focus wins over coincident sources without deleting real records or stacked entities', () => {
  for (const name of ['甲', '乙', '空分区', '丙']) {
    const { display, background } = layer(base, name)
    const alone = layer(base, name, 'only')
    assert.deepEqual(display.parts, alone.display.parts)
    assert.equal(alone.background, undefined)
    assert.deepEqual(
      display.parts,
      base.parts.filter((p) => p.region === name),
    )
    assert.equal(display.min, base.min)
    assert.equal(display.max, base.max)
    const all = [...display.parts, ...background]
    assert.deepEqual(
      keys(all).sort(),
      Array.from({ length: 8 }, (_, x) => [x, 0, 0].join()),
    )
    assert.equal(all.filter((p) => p.kind === 'entity').length, 4)
    assert.ok(background.every((p) => p.region !== name))
  }
  assert.equal(
    layer(base, '乙').display.parts.find((p) => p.pos.join() === '3,0,0').items[0].count,
    9,
  )
  assert.deepEqual(base, decode(input.buffer, input.name))
})

test('an empty name can be selected and a single-region file has no extra pass', () => {
  const one = {
    ...base,
    regions: 1,
    regionBounds: new Map([['', { min: base.min, max: base.max }]]),
  }
  const result = layer(one, '')
  assert.equal(result.display.parts.length, base.parts.length)
  assert.equal(result.background, undefined)
  assert.equal(regionEntries(one)[0].name, '')
})

const stone = (x) => ({
  id: 'minecraft:stone',
  pos: [x, 0, 0],
  kind: 'block',
  state: {},
  items: [],
  region: 'A',
})
const filters = { lo: [0, 0, 0], hi: [2, 1, 1], opacity: 0.055, entities: true }

test('large region reuse matches a fresh mesh on both sides, at duplicate cells and across water', () => {
  const parts = []
  for (const [region, left] of [
    ['A', 0],
    ['B', 31],
  ])
    for (let x = left; x < left + 32; x++)
      for (let z = 0; z < 64; z++) {
        const p = { ...stone(x), region, pos: [x, 0, z] }
        if (z === 10) {
          p.id = 'minecraft:water'
          p.state = { level: x === 31 ? '3' : '0' }
        }
        if (z === 11) p.id = 'minecraft:glass'
        if (x === 31 && z === 12 && region === 'B') p.id = 'minecraft:gold_block'
        parts.push(p)
      }
  const scene = {
    parts,
    regions: 2,
    regionBounds: new Map([
      ['A', { min: [0, 0, 0], max: [31, 0, 63] }],
      ['B', { min: [31, 0, 0], max: [62, 0, 63] }],
    ]),
  }
  const f = { ...filters, hi: [62, 0, 63] }
  const cache = RegionMesh.create(scene, f)
  assert.ok(cache)
  assert.equal(RegionMesh.create(scene, { ...f, xray: true }), undefined)
  const root = new T.Group()
  const ids = new Map(parts.map((p, i) => [p, i]))
  const faces = (group) => {
    const rows = []
    group.traverse((node) => {
      if (!node.userData.parts) return
      const positions = node.geometry.attributes.position.array
      node.userData.parts.forEach((p, i) => {
        rows.push(
          [ids.get(p), node.userData.surface, ...positions.subarray(i * 12, i * 12 + 12)].join(),
        )
      })
    })
    return rows.sort()
  }
  const compare = (actual, subset) => {
    const expected = new T.Group()
    assemble(expected, subset, f, undefined, undefined, undefined, true)
    assert.deepEqual(faces(actual), faces(expected))
    clear(expected)
  }
  cache.draw(root, parts, f)
  compare(root, parts)
  const geometry = root.children.find((o) => o.userData.region).children[0].geometry
  let disposed = 0
  geometry.addEventListener('dispose', () => disposed++)
  cache.release(root)
  for (const name of ['A', 'B', 'A']) {
    const { display, background } = layer(scene, name)
    const pass = new RegionBackdrop(root, new T.Scene(), cache)
    pass.build(display.parts, background, f, undefined, new Set())
    compare(root, display.parts)
    compare(pass.model, background)
    pass.dispose()
    assert.equal(root.children.length, 0)
    assert.equal(disposed, 0)
  }
  cache.draw(root, parts, f)
  compare(root, parts)
  assert.equal(root.children.find((o) => o.userData.region).children[0].geometry, geometry)
  cache.release(root)
  cache.dispose()
  assert.equal(disposed, 1)
})

test('boundaries expose adjacent faces, retain the face cap and release the offscreen target', () => {
  const front = new T.Group(),
    scene = new T.Scene()
  scene.add(front)
  const backdrop = new RegionBackdrop(front, scene)
  backdrop.build([stone(0)], [stone(1), stone(3)], filters)
  assert.equal(front.children[0].userData.parts.length, 6)
  assert.equal(backdrop.model.children[0].userData.parts.length, 6)
  assert.equal(backdrop.model.parent, null)
  let disposed = 0
  for (const item of [
    front.children[0].geometry,
    backdrop.model.children[0].geometry,
    backdrop.target,
    backdrop.plane.material,
    backdrop.plane.geometry,
  ])
    item.addEventListener('dispose', () => disposed++)
  backdrop.dispose()
  assert.equal(disposed, 5)
  assert.deepEqual(scene.children, [front])
  assert.equal(front.children.length + backdrop.model.children.length, 0)
  const shared = { faces: previewFaces - 6 }
  const group = new T.Group()
  assemble(group, [stone(0)], filters, undefined, undefined, shared)
  assert.equal(shared.faces, previewFaces)
  assert.throws(
    () => assemble(new T.Group(), [stone(1)], filters, undefined, undefined, shared),
    FaceLimitError,
  )
})

test('the background cache follows camera, glass, resolution and redraws without corrupting renderer state', () => {
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera()
  const layer = new RegionBackdrop(new T.Group(), scene)
  const original = {}
  let current = original,
    off = 0,
    main = 0
  const renderer = {
    domElement: { width: 3200, height: 1600 },
    info: { autoReset: true },
    getPixelRatio: () => 1,
    getRenderTarget: () => current,
    setRenderTarget: (target) => (current = target),
    render(group) {
      if (group === scene) {
        assert.equal(current, original)
        main++
      } else {
        assert.equal(group, layer.model)
        assert.equal(current, layer.target)
        off++
      }
    },
  }
  assert.equal(layer.draw(renderer, scene, cam, 0.24), true)
  assert.equal(layer.target.width, 1024)
  assert.equal(layer.target.height, 512)
  assert.equal(layer.draw(renderer, scene, cam, 0.55), false)
  assert.equal(layer.plane.material.uniforms.strength.value, 0.55)
  assert.equal(off, 1)
  cam.position.x++
  cam.updateMatrixWorld()
  assert.equal(layer.draw(renderer, scene, cam, 0.55), true)
  cam.zoom = 2
  cam.updateProjectionMatrix()
  assert.equal(layer.draw(renderer, scene, cam, 0.55), true)
  renderer.domElement.width = 900
  assert.equal(layer.draw(renderer, scene, cam, 0.55), true)
  layer.setGlass(90)
  assert.equal(layer.draw(renderer, scene, cam, 0.55), true)
  assert.deepEqual([main, off], [6, 5])
  layer.invalidate()
  renderer.render = () => {
    throw Error('context lost')
  }
  assert.throws(() => layer.draw(renderer, scene, cam, 0.55), /context lost/)
  assert.equal(current, original)
  assert.equal(renderer.info.autoReset, true)
  layer.dispose()
})

test('RC6, RC7 and stable releases retain region resolutions and entity movement across upgrades', async () => {
  const file = regions()
  const edits = [
    { op: 'deduplicate' },
    { op: 'resolve', pos: [3, 0, 0], keep: '乙' },
    {
      op: 'move',
      order: 'source',
      min: [0, 0, 0],
      max: [7, 1, 1],
      to: [12, 0, 0],
      mirror: 'none',
      turns: 1,
      overwrite: false,
      entities: true,
    },
  ]
  const bytes = await encodeRecording(file.name, file.buffer, record(edits))
  for (const version of ['1.0.0-rc.6', '1.0.0-rc.7', '1.0.0', '1.1.0', '1.2.0']) {
    const result = await decodeRecording(asVersion(bytes, version))
    assert.equal(result.version, version)
    assert.deepEqual(result.scene, edited(decode(file.buffer, file.name), edits))
  }
  await assert.rejects(decodeRecording(asVersion(bytes, '9.9.9')), /版本不支持/)
})
