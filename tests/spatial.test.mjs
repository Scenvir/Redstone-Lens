import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { BlockIndex, positionKey } from '../src/spatial.ts'
import { BodyCandidates, MovingShapes } from '../src/movement-index.ts'
import { collision } from '../src/collision-shapes.ts'
import { MotionWorld } from '../src/motion.ts'
import { waterHeight } from '../src/entity-water.ts'

const cell = (pos, id = 'stone', state = {}) => ({ pos, id, state })

test('water plants have no solid collision but retain source water for moving entities', () => {
  for (const id of ['seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']) {
    const plant = cell([0, 0, 0], id)
    assert.deepEqual(collision(plant), [])
    assert.equal(waterHeight(plant), 8 / 9)
  }
})

test('position keys distinguish signs, neighboring axes, packed limits and distant regions', () => {
  const values = [
    -30000000,
    -513,
    -512,
    -511,
    -1,
    -0.25,
    -Number.EPSILON,
    0,
    0.5,
    1,
    510,
    511,
    512,
    30000000,
  ]
  const keys = new Set()
  for (const a of values)
    for (const b of values) for (const c of values) keys.add(positionKey(a, b, c))
  assert.equal(keys.size, values.length ** 3)
  assert.equal(positionKey(-0, 1, 2), positionKey(0, 1, 2))
  for (const pos of [
    [0, 0, 0],
    [-512, -512, -512],
    [511, 511, 511],
    [-30000000, 0, 30000000],
  ]) {
    const cells = [
      cell(pos),
      cell([pos[0] + 1, pos[1], pos[2]]),
      { ...cell(pos), hidden: true },
    ]
    const index = new BlockIndex(cells)
    assert.equal(index.get(...pos), 0)
    assert.equal(index.get(...cells[1].pos), 1)
    assert.equal(index.get(pos[0], pos[1] + 1, pos[2]), -1)
    assert.equal(index.get(pos[0] + 0.125, pos[1], pos[2]), -1)
    assert.equal(index.insert(pos, 2), false)
    index.remove(pos)
    assert.equal(index.insert(pos, 2), true)
    assert.equal(index.get(...pos), 2)
    assert.equal(index.size, 2)
    assert.throws(() => new BlockIndex([cell(pos), cell(pos)]), /重叠/)
  }
})

test('sparse input uses bounded storage and pistons can leave and reenter the dense grid', () => {
  const huge = new BlockIndex([cell([-30_000_000, 0, 0]), cell([30_000_000, 0, 0])])
  assert.equal(huge.grid.length, 0)
  assert.equal(huge.get(-30_000_000, 0, 0), 0)
  assert.equal(huge.get(30_000_000, 0, 0), 1)
  for (const offset of [-513, -3, 510, 29_999_900]) {
    const s = new Circuit([
      cell([offset, 0, 0], 'sticky_piston', { facing: 'east', extended: 'false' }),
      cell([offset - 1, 0, 0], 'lever', { powered: 'false', face: 'floor' }),
      cell([offset + 1, 0, 0]),
    ])
    for (let i = 0; i < 8; i++) {
      s.input(1, 'toggle')
      s.step(4)
      const extended = i % 2 === 0
      assert.equal(s.blockIndex([offset + 2, 0, 0]), extended ? 2 : -1)
      assert.equal(s.blockIndex([offset + 1, 0, 0]), extended ? s.cells[0].head : 2)
      assert.equal(s.blockIndex([offset, 0, 0]), 0)
      assert.equal(s.blockIndex([offset - 1, 0, 0]), 1)
    }
  }
})

test('piston candidate lists preserve insertion order and cover displaced boxes across bin edges', () => {
  const bodies = Array.from({ length: 90 }, (_, i) => ({
    radius: i % 3 ? 0.125 : 0.6875,
    height: i % 4 ? 0.25 : 1.975,
    pos: [-16 + (i % 9) * 4.25, -8 + (i % 7) * 2.5, 16 - (i % 5) * 8],
  }))
  const grid = new BodyCandidates(bodies)
  const late = { pos: [0, 0, 0], height: 0.25, radius: 0.125 }
  grid.add(late)
  bodies.push(late)
  for (const b of bodies) {
    const [x, y, z] = b.pos
    const min = [x - b.radius - 1.75, y - 2, z - b.radius - 1.75]
    const max = [x + b.radius + 0.75, y + b.height + 0.75, z + b.radius + 0.75]
    for (const p of [min, max, min.map((v) => v - 0.99), max.map((v) => v + 0.99)]) {
      const group = grid.near(p)
      assert.ok(group?.includes(b))
      assert.deepEqual(
        group,
        bodies.filter((g) => group.includes(g)),
      )
    }
  }
  assert.ok(!grid.near([32_000, 0, 0]))
  assert.equal(grid.coversMove(late, -0.51), true)
  assert.equal(grid.coversMove(late, 0.51), false)
})

test('a fast body sees moving shapes along its full segment, including a destination outside it', () => {
  const shapes = new MovingShapes()
  shapes.add([8, 0, -1])
  assert.equal(shapes.overlaps([0, 0, 0], [7, 0, 0]), true)
  assert.equal(shapes.overlaps([12, 0, 0], [13, 0, 0]), false)
  assert.equal(shapes.overlaps([8, 2, -1], [8, 2, -1]), true)
  assert.equal(shapes.overlaps([8, 3, -1], [8, 3, -1]), false)
  assert.equal(shapes.overlaps([0, 0, 40], [7, 0, 44]), false)
  for (const n of [1, 8, 40]) {
    const blocks = [cell([8, 0, 0])]
    const w = new MotionWorld(
      [],
      blocks,
      ([x, y, z]) => (x === 8 && !y && !z ? 0 : -1),
      new Map([[0, [-1, 0, 0]]]),
    )
    w.tnt = { drag: 0.98 }
    for (let i = 0; i < n; i++) w.prime([0, 0, i])
    const tnt = w.bodies.get(-1)
    tnt.velocity = [7, 0.04, 0]
    w.step()
    assert.ok(Math.abs(tnt.pos[0] - (7 - tnt.radius)) < 1e-10)
    assert.equal(tnt.velocity[0], 0)
  }
})

test('moving 400 overlapping TNT never enumerates the other charges for an individual move', () => {
  const w = new MotionWorld([], [], () => -1)
  w.tnt = { drag: 0.98 }
  for (let i = 0; i < 400; i++) assert.ok(w.prime([8, 200, 8]))
  const bodies = [...w.bodies.values()]
  for (const b of bodies) b.velocity.fill(0)
  // Forbid a second traversal inside movement, but allow the tick's own passes.
  const advance = w.advanceHeavy.bind(w)
  const values = w.bodies.values.bind(w.bodies)
  let moving = false
  w.bodies.values = () => {
    assert.ok(!moving)
    return values()
  }
  w.advanceHeavy = (...args) => {
    moving = true
    const result = advance(...args)
    moving = false
    return result
  }
  w.step()
  for (const b of bodies) assert.equal(b.pos[1], 199.96)
})

test('clipping a TNT charge preserves a near-equal horizontal velocity and small free moves', () => {
  const w = new MotionWorld([], [cell([1, 0, 0])], ([x, y, z]) =>
    x === 1 && !y && !z ? 0 : -1,
  )
  w.tnt = { drag: 0.98 }
  w.prime([0, 0, 0])
  const b = w.bodies.get(-1)
  b.velocity = [0.0002, 0.04, 0]
  w.step()
  assert.equal(b.pos[0], 0.5002)
  const wall = 1 - b.radius
  b.pos[0] = wall - 0.00326268271928
  b.velocity = [0.0032679345238995562, 0.04, 0]
  w.step()
  assert.equal(b.pos[0], wall)
  assert.equal(b.velocity[0], 0.003202575833421565)
  b.pos[0] = wall - 0.0002
  b.velocity[1] = 0.04
  w.step()
  assert.equal(b.pos[0], wall - 0.0002)
  assert.equal(b.velocity[0], 0)
})

test('collision reuse keeps stateful shapes separate and follows slots across removals', () => {
  const get = (id, state) => collision(cell([0, 0, 0], id, state))
  assert.equal(get('stone_slab', { type: 'double' })[0][4], 1)
  assert.equal(get('stone_slab', { type: 'bottom' })[0][4], 0.5)
  assert.notDeepEqual(get('glass_pane', { east: 'true' }), get('glass_pane', { west: 'true' }))
  assert.notDeepEqual(
    get('oak_trapdoor', { open: 'true', facing: 'east' }),
    get('oak_trapdoor', { open: 'false' }),
  )
  assert.deepEqual(get('glow_lichen', {}), [])
  const w = new MotionWorld([], [], () => -1)
  for (let i = 0; i < 20; i++) w.prime([0, 0, 0])
  for (const i of [-19, -3, -9]) w.replace(i)
  for (let i = 0; i < 4; i++) w.prime([0, 0, 0])
  assert.deepEqual([...w.bodies.keys()].slice(-4), [-3, -9, -19, -21])
})

test('cart clipping, furnace pushes and stand impulses keep the full scan order across bins', () => {
  const cars = []
  for (let i = 0; i < 24; i++) {
    const z = 8 * i - 64
    for (const [id, x, v] of [
      ['minecart', -1.04, 0.4],
      ['furnace_minecart', 0, 0.05],
      ['minecart', 1.16, -0.3],
      ['armor_stand', 1.3, 0],
    ]) {
      cars.push({
        id,
        index: cars.length,
        pos: [x, 1, z],
        velocity: [v, 0, 0],
        gravity: false,
        small: false,
      })
    }
  }
  const indexed = new MotionWorld(cars, [], () => -1)
  const plain = new MotionWorld(cars, [], () => -1)
  plain.cartsNear = () => plain.movingCarts
  let candidates = 0,
    all = 0
  const query = indexed.cartsNear.bind(indexed)
  indexed.cartsNear = (p, step) => {
    const near = query(p, step)
    all += indexed.movingCarts.length
    candidates += near.length
    return near
  }
  for (let t = 0; t < 30; t++) {
    indexed.step()
    plain.step()
    assert.deepEqual(indexed.entityReadings(), plain.entityReadings())
  }
  assert.ok(candidates < all / 5)
  // The first cart falls through several bins before the next cart moves.
  for (const w of [plain, indexed]) {
    const b = w.bodies.get(0)
    b.pos = [-0.5, 4.99, -64]
    b.velocity = [0, -4, 0]
    w.step()
  }
  assert.deepEqual(indexed.entityReadings(), plain.entityReadings())
})
