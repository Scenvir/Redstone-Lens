import test from 'node:test'
import assert from 'node:assert/strict'
import { Circuit } from '../src/simulator.ts'
import { traceTick } from '../src/micro-replay.ts'
import { describeCircuit, isInput } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { MotionWorld } from '../src/motion.ts'

const block = (id, pos, state = {}) => ({ id, pos, state })
const lever = (pos) => block('lever', pos, { face: 'floor', powered: 'false' })

test('a retracting rod sweeps through its base, the plate pushes a trapped entity back out', () => {
  const cells = [
    block('piston', [0, 0, 0], { facing: 'south', extended: 'false' }),
    block('piston_head', [0, 0, 1], { facing: 'south' }),
  ]
  for (const z of [0, 1]) {
    const world = new MotionWorld([], cells, (p) => (p.join() === '0,0,0' ? 0 : -1))
    world.prime([0, 0, z])
    world.retract(0, 1, 0)
    world.push(0, 3, true, new Set())
    const end = world.bodies.get(-1).pos[2]
    assert.ok(Math.abs(end - (z === 0 ? -0.01 : 1.51)) < 1e-8, String(end))
  }
})

test('observer removal updates dust while the original TNT is still in the push line', () => {
  for (const bridge of [true, false]) {
    const s = new Circuit([
      block('piston', [0, 0, 0], { facing: 'east', extended: 'false' }),
      lever([-1, 0, 0]),
      block('tnt', [1, 0, 0]),
      block('stone', [2, 0, 0]),
      block('observer', [3, 0, 0], { facing: 'down', powered: 'true' }),
      block('redstone_block', [1, 0, 1]),
      block('redstone_wire', [3, 1, 0], { power: '15' }),
      ...(bridge ? [block('redstone_wire', [2, 1, 0], { power: '14' })] : []),
    ])
    const ignitions = []
    s.onWrite = (i, b, a, props, detail) => {
      if (i === 2 && detail?.includes('移动中点燃')) ignitions.push(s.cells[i].pos)
    }
    s.input(1, 'toggle')
    s.step()
    assert.deepEqual(ignitions, bridge ? [[1, 0, 0]] : [])
    assert.deepEqual(s.cells[2].pos, [2, 0, 0])
    assert.ok(!s.cells[2].hidden)
  }
})
const wire = (pos, power, arms) =>
  block('redstone_wire', pos, {
    power: String(power),
    north: 'side',
    south: 'side',
    east: arms,
    west: arms,
  })

test('two sticky pulls open and close a dust path inside one block-event phase', () => {
  const parts = []
  for (const z of [3, 5]) {
    parts.push(
      block('sticky_piston', [4, 2, z], { facing: 'west', extended: 'true' }),
      block('piston_head', [3, 2, z], { facing: 'west', type: 'sticky' }),
      block(z === 3 ? 'stone' : 'redstone_block', [2, 2, z]),
    )
  }
  parts.push(
    block('stone', [4, 2, 4]),
    block('lever', [5, 2, 4], { face: 'wall', facing: 'east', powered: 'true' }),
    block('stone', [2, 1, 4]),
    wire([2, 2, 4], 15, 'none'),
    block('stone', [2, 0, 3]),
    wire([2, 1, 3], 0, 'side'),
    block('iron_trapdoor', [2, 1, 2], { open: 'false', powered: 'false', facing: 'north' }),
    block('observer', [2, 1, 1], { facing: 'south', powered: 'false' }),
    block('redstone_lamp', [2, 1, 0], { lit: 'false' }),
  )
  const s = new Circuit(parts)
  const edges = []
  s.onWrite = (i, b, a, p) => {
    if (p.open !== undefined) edges.push([s.tick, p.open, s.power[11]])
  }
  s.step(10)
  s.input(7, 'toggle')
  s.step()
  assert.deepEqual(edges, [
    [11, 'true', 14],
    [11, 'false', 0],
  ])
  assert.equal(s.cells[11].state.south, 'up')
  assert.equal(s.cells[11].state.east, 'none')
  s.step(2)
  assert.equal(s.power[14], 15)
  const q = {
    cells: parts,
    bodies: [],
    options: {},
    actions: [{ type: 'input', index: 7, control: 'toggle', tick: 10 }],
    tick: 13,
    deep: true,
    focus: parts[14].pos,
  }
  const lamp = traceTick(q).events.find((e) => e.index === 14 && e.kind === 'write')
  const path = traceTick({ ...q, causeOrder: lamp.order }).path
  assert.equal(path.stop, 'input')
  assert.equal(path.steps.at(-1).tick, 10)
  assert.equal(path.steps.at(-1).index, 7)
  assert.ok(path.steps.some((e) => e.tick === 11 && e.kind === 'fire' && e.phase === 'BE'))
  assert.ok(path.steps.some((e) => e.tick === 11 && e.index === 11 && e.detail.includes('→ 14')))
  assert.ok(path.steps.some((e) => e.kind === 'pp' && e.index === 13))
  assert.ok(path.steps.some((e) => e.kind === 'queue' && e.due === 13))
  assert.ok(path.steps.some((e) => e.kind === 'nc' && e.index === 12 && e.inputs[0].level === 14))
  s.step(6)
  assert.equal(s.power[14], 0)
  s.step(15)
  s.input(7, 'toggle')
  s.step()
  assert.equal(s.cells[11].state.south, 'up')
  s.step(2)
  assert.equal(s.cells[11].state.south, 'side')
  assert.equal(s.cells[11].state.east, 'side')
  assert.equal(s.power[9], 15)
  assert.equal(s.power[11], 0)
  assert.equal(edges.length, 2)
})

test('manual oak hatch propagates a reversible post through eleven walls, iron stays locked', () => {
  for (const id of ['oak_trapdoor', 'iron_trapdoor']) {
    const s = new Circuit([
      block(id, [0, 0, 0], { open: 'false', powered: 'false', facing: 'south' }),
      block('observer', [0, 1, -1], { facing: 'down' }),
      ...Array.from({ length: 11 }, (_, i) =>
        block('stone_brick_wall', [0, -i, -1], {
          up: 'false',
          north: 'none',
          south: 'none',
          west: 'tall',
          east: 'tall',
        }),
      ),
      block('observer', [0, -11, -1], { facing: 'up' }),
    ])
    const manual = id === 'oak_trapdoor'
    assert.equal(isInput('hatch', id), manual)
    for (const open of [manual, false]) {
      s.input(0, 'toggle')
      assert.equal(s.cells[0].state.open, String(open))
      assert.equal(s.cells[0].state.powered, 'false')
      assert.equal(s.power[0], 0)
      for (const c of s.cells.slice(2, 13)) {
        assert.equal(c.state.up, String(open))
        assert.equal(c.state.east, 'tall')
      }
      s.step(2)
      assert.equal(s.power[13], manual ? 15 : 0)
      s.step(2)
    }
  }
})

test('powder snow is pushed and pulled by a sticky piston', () => {
  const s = new Circuit([
    block('sticky_piston', [0, 0, 0], { facing: 'up', extended: 'false' }),
    lever([1, 0, 0]),
    block('powder_snow', [0, 1, 0]),
  ])
  for (const y of [2, 1]) {
    s.input(1, 'toggle')
    s.step(3)
    assert.deepEqual(s.cells[2].pos, [0, y, 0])
  }
})

test('import keeps cropped piston heads absent and preserves saved note power until updated', () => {
  const parts = [
    block('piston', [0, 0, 0], { facing: 'east', extended: 'true' }),
    block('note_block', [4, 0, 0], { powered: 'false', note: '0' }),
    block('redstone_block', [5, 0, 0]),
    lever([-1, 0, 0]),
  ].map((c) => ({ ...c, id: 'minecraft:' + c.id, kind: 'block', items: [] }))
  const { cells } = describeCircuit(parts, network(parts))
  const s = new Circuit(cells)
  const head = s.cells[s.cells[0].head]
  assert.ok(head.hidden)
  assert.equal(s.power[1], 0)
  s.input(1, 'update')
  assert.equal(s.power[1], 15)
  s.input(0, 'update')
  s.step(3)
  s.input(3, 'toggle')
  s.step(3)
  assert.equal(head.hidden, false)
  assert.equal(new Circuit(cells, [], { refreshOnLoad: true }).power[1], 15)
})
