import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3, Raycaster } from 'three'
import { travel } from '../src/flight.ts'
import { assisted, orient } from '../src/assist.ts'
import { palette } from '../src/editing.ts'
import { assemble, clear, renderCell } from '../src/mesh.ts'

test('free flight follows yaw, normalized horizontal and vertical input, speed and time cap', () => {
  const move = (keys, yaw = 0, t = 0.05) => travel(new Set(keys), yaw, 8, t)
  assert.deepEqual(move(['KeyW']).toArray(), [0, 0, -0.4])
  assert.ok(move(['KeyW'], Math.PI / 2).distanceTo(new Vector3(-0.4, 0, 0)) < 1e-10)
  assert.ok(Math.abs(move(['KeyD', 'KeyW', 'Space']).length() - 0.4) < 1e-10)
  assert.equal(move(['ShiftRight']).y, -0.4)
  assert.equal(move(['ShiftRight', 'Space']).length(), 0)
  assert.equal(move(['KeyA', 'KeyD']).length(), 0)
  assert.ok(Math.abs(move(['ControlLeft', 'KeyS']).z - 1.2) < 1e-10)
  assert.equal(move(['KeyR', 'KeyS']).z, move(['ControlRight', 'KeyS']).z)
  assert.equal(move(['KeyS'], 0, 5).z, 0.8)
  assert.equal(move(['KeyS'], 0, -1).z, 0)
})
const part = (x, y = 0, id = 'stone', state = {}) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  state,
  pos: [x, y, 0],
  items: [],
})
test('flight uses view direction for redstone and the clicked face for attachments', () => {
  const at = [1, 1, 0],
    side = [0, 1, 0]
  const brush = (id) => palette.find((b) => b.id === 'minecraft:' + id)
  const aim = (id, look, from) => orient(brush(id), at, from, look).state
  for (const [look, facing, opposite] of [
    [[0, 0, -1], 'north', 'south'],
    [[1, 0, 0], 'east', 'west'],
    [[0, 0, 1], 'south', 'north'],
    [[-1, 0, 0], 'west', 'east'],
    [[0.1, 0.99, 0], 'up', 'down'],
    [[0, -0.8, -0.6], 'down', 'up'],
  ]) {
    assert.equal(aim('observer', look, side).facing, facing)
    for (const id of ['sticky_piston', 'piston', 'dropper', 'dispenser', 'barrel'])
      assert.equal(aim(id, look, side).facing, opposite)
  }
  const down = [0.1, -0.99, 0]
  for (const id of ['repeater', 'comparator', 'chest', 'furnace'])
    assert.equal(aim(id, down).facing, 'west')
  assert.equal(aim('rail', down).shape, 'east_west')
  assert.equal(aim('rail', [0, 0, 1]).shape, 'north_south')
  assert.equal(aim('lever', [0, 0, -1], side).facing, 'east')
  assert.equal(aim('lever', down, [1, 0, 0]).face, 'floor')
  assert.equal(aim('hopper', down, side).facing, 'west')
  assert.equal(aim('oak_log', down, side).axis, 'x')
  assert.equal(brush('observer').state.facing, 'north')
  assert.equal(brush('lever').state.face, 'floor')
})
test('a manually oriented rail keeps its shape even with the placement helper enabled', () => {
  const other = part(0, 0, 'rail', { shape: 'east_west' })
  const neighbors = new Map([[other.pos.join(), other]])
  const rail = { id: other.id, state: { shape: 'north_south' } }
  const at = [1, 0, 0]
  assert.equal(assisted(neighbors, at, rail).block.state.shape, 'east_west')
  assert.equal(assisted(neighbors, at, rail, undefined, true).block.state.shape, 'north_south')
  assert.equal(rail.state.shape, 'north_south')
})
test('render cells preserve geometry across negative coordinates, fluid seams and solid faces', () => {
  const parts = [
    part(-1),
    part(0),
    part(31, 1, 'water', { level: '0' }),
    part(32, 1, 'water', { level: '6' }),
    ...Array.from({ length: 400 }, (_, i) => part(i + 40)),
  ]
  const filters = { lo: [-1, 0, 0], hi: [450, 1, 0] }
  assert.equal(renderCell({ pos: [-0.5, 31, 32] }), '-1,0,1')
  const make = (split) => {
    const group = new Group()
    assemble(group, parts, filters, undefined, undefined, undefined, split)
    const vertices = new Map()
    for (const m of group.children) {
      if (split) assert.equal(new Set(m.userData.parts.map(renderCell)).size, 1)
      m.userData.parts.forEach((p, index) => {
        const points = vertices.get(p) ?? []
        points.push(...m.geometry.attributes.position.array.slice(index * 12, index * 12 + 12))
        vertices.set(p, points)
      })
    }
    for (const i of [0, 1, 2, 3, 100, 201, 403]) {
      const p = parts[i]
      const ray = new Raycaster(new Vector3(p.pos[0] + 0.4, 3, 0.5), new Vector3(0, -1, 0))
      const [hit] = ray.intersectObjects(group.children)
      assert.equal(hit.object.userData.parts[Math.floor(hit.faceIndex / 2)], p)
    }
    clear(group)
    return vertices
  }
  assert.deepEqual(make(true), make(false))
})
