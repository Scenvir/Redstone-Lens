// A small offline replay alongside the larger local vanilla pulse matrix.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { encodeRecording, decodeRecording, lensVersion, validateTargets } from '../src/recording.ts'

const parts = []
const put = (id, x, y, z, state = {}) =>
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
const lanes = [0, 1, 2, 3, 4, 8, 2, 8]
for (const [i, width] of lanes.entries()) {
  const z = 1 + i * 3
  for (let x = 0; x <= 5; x++)
    put(
      i === 6
        ? 'orange_concrete'
        : i === 7
          ? 'blue_concrete'
          : width <= 2
            ? 'cyan_concrete'
            : 'light_gray_concrete',
      x,
      0,
      z,
    )
  put('lever', 1, 1, z, { face: 'floor', facing: 'east', powered: 'false' })
  put(i === 6 ? 'piston' : 'sticky_piston', 2, 1, z, { facing: 'east', extended: 'false' })
  put('rail', 3, 1, z, { shape: 'east_west', waterlogged: 'true' })
  if (i === 7)
    for (const sign of [-1, 1]) {
      put('stone', 4, 0, z + sign)
      put('water', 4, 1, z + sign, { level: '0' })
      for (const x of [3, 5]) put('glass', x, 1, z + sign)
      put('glass', 4, 1, z + sign * 2)
    }
}
const f = fixture({ parts, name: '含水铁轨与活塞脉宽', max: [5, 1, 24] })
const cellsOf = (scene) => describeCircuit(scene.parts, network(scene.parts)).cells
const cells = cellsOf(decode(f.buffer, f.name))
const actions = []
for (const [i, width] of lanes.entries()) {
  const index = cells.findIndex((c) => c.id === 'lever' && c.pos[2] === 1 + i * 3)
  assert.ok(index >= 0)
  const input = { type: 'input', tick: 0, index, control: width ? 'toggle' : 'pulse', value: 0 }
  actions.push(input)
  if (width) actions.push({ ...input, tick: width })
}
actions.sort((a, b) => a.tick - b.tick)
const bytes = await encodeRecording(f.name, f.buffer, {
  tick: 12,
  end: 12,
  speed: 2,
  origin: [0, 0, 0],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  scopeOpen: false,
  actions,
  probes: [],
})
const { scene, record } = await decodeRecording(bytes)
const source = cellsOf(scene)
validateTargets(record, source, 0, 0)
for (const tick of [3, 6, 12]) {
  const core = new DebuggerCore()
  core.request({
    type: 'load',
    cells: source,
    probes: [],
    options: record,
    replay: { ...record, tick },
  })
  const tracks = core.sim.cells.filter((c) => c.id === 'rail').sort((a, b) => a.pos[2] - b.pos[2])
  const states = tracks.map((c) => c.pos[0] + (c.state.waterlogged === 'true' ? 'W' : 'D'))
  console.log(tick, states)
  if (tick === 12) assert.deepEqual(states, ['4W', '4W', '4W', '3D', '3D', '3D', '4D', '3D'])
  else assert.equal(states[7], tick === 3 ? '4D' : '4W')
}
writeFileSync('test-output/WaterPulses-' + lensVersion + '.lens', bytes)
