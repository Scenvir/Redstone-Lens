import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Raycaster, Vector3 } from 'three'
import { assemble, clear } from '../src/mesh.ts'
import { validPng } from '../src/assets.ts'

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
