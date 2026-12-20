import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ChunkMap,
  boxKeys,
  rectangle,
  stroke,
  fixedArea,
  editPlan,
  fit,
  locate,
  screen,
  zoom,
} from '../src/chunk-map.ts'
import { chunkMode } from '../src/placement.ts'
import { Circuit } from '../src/simulator.ts'
const block = (x, y, z) => ({ kind: 'block', pos: [x, y, z] })

test('world columns count stacked blocks, entity-only tiles, removals and origin changes', () => {
  const map = new ChunkMap()
  const a = block(0, 0, 0),
    b = block(0, 1, 0),
    c = { ...block(16, 0, 1), hidden: true },
    item = { kind: 'entity', pos: [17.5, 3, 1] }
  const parts = [a, b, c, item]
  map.reset(parts, [-1, 64, -1])
  assert.equal(map.initial, 3)
  assert.deepEqual(map.area(), [-2, -2, 2, 1])
  const tile = map.tiles.get('-1,-1')
  assert.equal(tile.blocks, 2)
  assert.equal(tile.columns.get(255), 2)
  assert.ok(map.tiles.get('1,0').entities.has(item))
  a.pos = [1, 0, 1]
  b.hidden = true
  c.hidden = false
  item.hidden = true
  map.refresh([a, b, c, item])
  assert.equal(tile.columns.size, 0)
  assert.equal(map.tiles.size, 1)
  assert.deepEqual(
    [...map.tiles.get('0,0').columns],
    [
      [0, 1],
      [15, 1],
    ],
  )
  c.pos = [2, 0, 1]
  map.refresh([c, c])
  assert.deepEqual(
    [...map.tiles.get('0,0').columns],
    [
      [0, 1],
      [1, 1],
    ],
  )
  map.reset(parts, [16, 64, 0])
  assert.deepEqual(map.extent, [1, 0, 1, 0])
  map.reset([], [-32, 0, 32])
  assert.deepEqual(map.cursor, [-2, 2])
})

test('a moving projection expands the map without moving the viewport or the fixed preset', () => {
  const map = new ChunkMap(),
    p = { kind: 'entity', pos: [0, 1, 0] }
  map.reset([p], [0, 0, 0])
  const view = { ...map.view }
  map.plan = { fixed: fixedArea(map.tiles.values()) }
  p.pos[0] = -0.01
  map.refresh([p])
  assert.deepEqual(map.area(), [-2, -1, 1, 1])
  assert.deepEqual(map.counts(), { entity: 0, block: 1, full: 0 })
  p.pos[0] = -16.1
  map.refresh([p])
  assert.equal(map.counts().full, 1)
  assert.deepEqual(map.view, view)
  map.fitAll(2)
  assert.deepEqual(map.area(), [-4, -2, 2, 2])
  assert.equal(map.view.x, -0.5)
  p.pos[0] = 0
  map.refresh([p])
  assert.deepEqual(map.extent, [-2, 0, 0, 0])
  map.reset([p], [0, 0, 0])
  assert.deepEqual(map.extent, [0, 0, 0, 0])
  assert.equal(map.counts().entity, 1)
})

test('a sparse map uses occupied tiles even when regions are millions of blocks apart', () => {
  const map = new ChunkMap()
  map.reset([block(-16000000, 0, 0), block(16000000, 0, 0), block(16000016, 1, 0)], [0, 0, 0])
  const plan = { fixed: fixedArea(map.tiles.values()) }
  assert.equal(Object.keys(plan.fixed).length, 21)
  assert.equal(chunkMode(plan, 0, 0), 'full')
  assert.equal(chunkMode(plan, 1000000, 0), 'entity')
  assert.equal(chunkMode(plan, 1000001, 0), 'entity')
  const changed = editPlan(plan, ['0,0', '1000000,0'], 'block')
  assert.equal(chunkMode(changed, 1000000, 0), 'block')
  assert.equal(chunkMode(plan, 1000000, 0), 'entity')
  assert.deepEqual(editPlan(changed, ['0,0', '1000000,0']).overrides, undefined)
  map.select([-1000000, 0], undefined, true)
  map.clearSelection()
  assert.equal(map.selected.size, 0)
})

test('zoom preserves the anchor and drag selection is bounded in both directions', () => {
  const view = fit([-7, -4, 1, 0], 1)
  const pixel = screen(view, -4.2, -2.7)
  const next = zoom(view, 1.4, 0.1, ...pixel)
  assert.deepEqual(locate(next, ...pixel), [-5, -3])
  assert.ok(screen(next, -4.2, -2.7).every((n, i) => Math.abs(n - pixel[i]) < 1e-8))
  const keys = boxKeys(rectangle([2, 1], [-1, -2]))
  assert.equal(keys.size, 16)
  assert.equal(boxKeys([0, 0, 64, 64]), undefined)
  assert.equal(boxKeys([0, 0, 63, 63]).size, 4096)
  const paint = new Set()
  assert.equal(stroke(paint, [4, 1], [-3, 1]), true)
  assert.equal(paint.size, 8)
  assert.ok(paint.has('0,1'))
  assert.equal(stroke(paint, [0, 0], [5000000, 1]), false)
})

test('a cart crosses into the fixed ring once and resumes after a manual override', () => {
  const cart = {
    kind: 'entity',
    id: 'minecart',
    index: 0,
    pos: [0.9, 0.0625, 0.5],
    velocity: [0.3, 0, 0],
    gravity: true,
    small: false,
  }
  const map = new ChunkMap()
  map.reset([cart], [15, 0, 0])
  const chunks = { fixed: fixedArea(map.tiles.values()) }
  const cells = [0, 1, 2].map((x) => ({
    id: 'rail',
    pos: [x, 0, 0],
    state: { shape: 'east_west', waterlogged: 'false' },
  }))
  const sim = new Circuit(cells, [cart], { origin: map.origin, chunks })
  sim.step(20)
  assert.ok(Math.abs(sim.frame().entities[0].pos[0] - 1.2) < 1e-9)
  sim.setChunks(editPlan(chunks, ['1,0'], 'entity'))
  sim.step()
  const ref = new Circuit(cells, [cart])
  ref.step(2)
  assert.deepEqual(sim.frame().entities, ref.frame().entities)
})
