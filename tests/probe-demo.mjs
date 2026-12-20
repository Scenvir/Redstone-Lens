// Two lamps with identical end-of-tick readings but different input order.
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { traceTick } from '../src/micro-replay.ts'
import { network } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'

const parts = []
const put = (id, pos, state = {}) =>
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos, state })
for (const z of [0, 3]) {
  for (let x = 0; x < 3; x++) {
    put(z === 0 ? 'cyan_concrete' : 'orange_concrete', [x, 0, z])
    if (x === 1) put('redstone_lamp', [x, 1, z], { lit: 'false' })
    else put('lever', [x, 1, z], { face: 'floor', facing: 'east', powered: 'false' })
  }
}
const f = fixture({ name: '供电交接 · A 先接通，B 先断开', max: [2, 1, 3], parts })
const scene = decode(f.buffer, f.name)
const { cells } = describeCircuit(scene.parts, network(scene.parts))
const index = (x, z) => cells.findIndex((c) => c.pos.join() === [x, 1, z].join())
const probes = [0, 3].map((z, slot) => ({ slot, index: index(1, z), trigger: 'off', target: 0 }))
const actions = [0, 3].flatMap((z) =>
  (z === 0 ? [0, 2, 0] : [0, 0, 2]).map((x) => ({
    type: 'input',
    tick: 1,
    control: 'toggle',
    index: index(x, z),
    value: 0,
  })),
)
const record = {
  tick: 5,
  end: 20,
  speed: 1,
  origin: [0, 0, 0],
  physics: false,
  transport: false,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  scopeOpen: true,
  cursor: 1,
  actions,
  probes,
}
const bytes = await encodeRecording(f.name, f.buffer, record)
assert.deepEqual((await decodeRecording(bytes)).record, record)
for (const { index, slot } of probes) {
  const { events } = traceTick({
    type: 'micro',
    cells,
    bodies: [],
    options: record,
    actions,
    tick: 5,
    deep: true,
    probeIndex: index,
  }).probe
  assert.deepEqual(
    events.filter((e) => e.inputs).map((e) => e.inputs.length),
    slot ? [1, 0, 1, 1] : [1, 2, 1],
  )
  assert.deepEqual(
    events.filter((e) => e.after !== undefined).map((e) => e.after),
    [15],
  )
  assert.equal(events.filter((e) => e.kind === 'fire' && e.tick === 5).length, slot)
}
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/ProbeHandoff.lens', bytes)
console.log('PASS ProbeHandoff.lens')
