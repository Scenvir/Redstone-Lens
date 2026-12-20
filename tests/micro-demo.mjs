// Small self-contained replay for phase ordering, with no game resources.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { bodySpecs } from '../src/motion.ts'
import { traceTick } from '../src/micro-replay.ts'
import { encodeRecording, lensVersion } from '../src/recording.ts'
const parts = []
const put = (id, x, y, z, state = {}, nbt) =>
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
const observer = (x, y, z, facing) => put('observer', x, y, z, { facing, powered: 'false' })
for (const z of [1, 4, 7, 10])
  for (let x = 0; x <= 8; x++)
    put(['cyan', 'light_blue', 'orange', 'light_gray'][(z - 1) / 3] + '_concrete', x, 0, z)
observer(2, 3, 1, 'east')
observer(3, 3, 1, 'west')
observer(2, 3, 4, 'east')
observer(3, 2, 4, 'west')
put('piston', 3, 1, 4, { facing: 'up', extended: 'false' })
put('lever', 4, 1, 4, { face: 'floor', facing: 'east', powered: 'false' })
const filled = (id) => ({ Items: [{ id: 'minecraft:' + id, count: 1, Slot: 0 }] })
for (const x of [2, 6]) {
  put('furnace', x, 1, 7, { facing: 'south', lit: 'false' }, filled('sand'))
  put(
    'hopper',
    x === 2 ? 1 : 7,
    1,
    7,
    { facing: x === 2 ? 'east' : 'west', enabled: 'true' },
    filled('coal'),
  )
}
put('rail', 3, 1, 10, { shape: 'east_west', waterlogged: 'false' })
parts.push(
  {
    kind: 'entity',
    id: 'minecraft:hopper_minecart',
    pos: [3.5, 1.0625, 10.5],
    nbt: { Items: [], Enabled: 1, Motion: [0, 0, 0] },
  },
  {
    kind: 'entity',
    id: 'minecraft:item',
    pos: [4.54, 1.15, 10.5],
    nbt: { Item: { id: 'minecraft:gold_ingot', count: 1 }, Motion: [-0.36, 0, 0] },
  },
)
const f = fixture({ parts, name: '刻内微时序 · 侦测器、熔炉和漏斗矿车', max: [8, 3, 11] })
const scene = decode(f.buffer, f.name)
const { cells } = describeCircuit(scene.parts, network(scene.parts))
const at = (x, y, z) => cells.findIndex((c) => c.pos.join() === [x, y, z].join())
const probes = [
  [2, 3, 1],
  [3, 3, 1],
  [2, 3, 4],
  [3, 2, 4],
  [2, 1, 7],
  [6, 1, 7],
].map((p, slot) => ({ slot, index: at(...p), trigger: 'off', target: 0 }))
const actions = [at(2, 3, 1), at(4, 1, 4)].map((index) => ({
  tick: 0,
  index,
  type: 'input',
  value: 0,
  control: 'toggle',
}))
const record = {
  tick: 5,
  end: 20,
  speed: 2,
  origin: [0, 0, 0],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  scopeOpen: true,
  cursor: 3,
  actions,
  probes,
}
const bodies = bodySpecs(scene.parts.filter((p) => p.kind === 'entity'))
const trace = (tick) =>
  traceTick({ cells, bodies, actions, options: record, tick, deep: true }).events
assert.deepEqual(
  trace(3)
    .filter((e) => e.kind === 'queue' && e.due === 5)
    .map((e) => e.phase),
  ['NTE', 'TE'],
)
for (const t of [1, 2])
  assert.deepEqual(
    trace(t)
      .filter((e) => e.detail.includes('熔炉点亮'))
      .map((e) => e.pos[0]),
    [t === 1 ? 2 : 6],
  )
assert.equal(trace(2).filter((e) => e.phase === 'E' && e.detail.includes('吸入')).length, 1)
const bytes = await encodeRecording(f.name, f.buffer, record)
writeFileSync('test-output/MicroTiming-' + lensVersion + '.lens', bytes)
console.log(
  'MicroTiming',
  lensVersion,
  bytes.length,
  'bytes',
  trace(3).map((e) => [e.phase, e.kind, e.detail]),
)
