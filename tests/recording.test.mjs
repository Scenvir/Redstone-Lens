import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { fixture, routes, timingDemo } from './fixtures.mjs'
import { decodeRecording, encodeRecording, lensVersion, validateTargets } from '../src/recording.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { network } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
import { bodySpecs } from '../src/motion.ts'

const base = {
  tick: 15,
  end: 35,
  speed: 40,
  origin: [-16, 180, 1],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: '1.21.1',
  initialChunks: { center: [-1, 0] },
  scopeOpen: true,
  cursor: 4,
  probes: [{ slot: 2, index: 0, trigger: 'equal', target: 9 }],
  actions: [
    { type: 'launch', tick: 0, index: 0, velocity: [0.05, -0.1, 0] },
    { type: 'chunks', tick: 2, chunks: { fixed: { '-1,0': 'block' } } },
    { type: 'chunks', tick: 2, chunks: { overrides: { '-1,0': 'entity' } } },
    { type: 'input', tick: 22, index: 0, control: 'pulse', value: 1200 },
  ],
}
const f = fixture(routes())
test('large simulations, drafts and edits above the old 80k limit can all reopen', async () => {
  const raw = fixture({
    name: 'large',
    max: [99, 8, 99],
    parts: Array.from({ length: 80001 }, (_, i) => ({
      kind: 'block',
      id: 'minecraft:stone',
      state: {},
      pos: [i % 100, Math.floor(i / 10000), Math.floor(i / 100) % 100],
    })),
  }).buffer
  const minimal = { ...base, tick: 0, end: 0, actions: [], probes: [], edits: [] }
  delete minimal.cursor
  const read = async (overrides) =>
    decodeRecording(await encodeRecording('large.litematic', raw, { ...minimal, ...overrides }))
  const { scene, base: original } = await read({})
  assert.equal(scene.parts.length, 80001)
  assert.equal(scene, original)
  assert.equal((await read({ editing: true })).scene.parts.length, 80001)
  const changed = await read({
    edits: [{ pos: [0, 0, 0], block: { id: 'minecraft:glass', state: {} } }],
  })
  assert.equal(changed.scene.parts[0].id, 'minecraft:glass')
})
test('recording round-trips gzip and raw NBT bytes, Unicode, settings, same-tick order and future input', async () => {
  for (const source of [f.buffer, gunzipSync(f.buffer)]) {
    const bytes = await encodeRecording('水道🔧.litematic', source, base)
    const result = await decodeRecording(Buffer.concat([Buffer.alloc(7), bytes]).subarray(7))
    assert.equal(result.scene.name, '水道🔧.litematic')
    assert.equal(result.version, lensVersion)
    assert.deepEqual([...result.source], [...source])
    assert.deepEqual(result.record, base)
    const parts = result.scene.parts
    const init = {
      type: 'load',
      cells: describeCircuit(
        parts.filter((p) => p.kind === 'block'),
        network(parts),
      ).cells,
      bodies: bodySpecs(parts.filter((p) => p.kind === 'entity')),
      options: { origin: base.origin, chunks: base.initialChunks },
      probes: base.probes,
    }
    const original = new DebuggerCore(),
      reopened = new DebuggerCore()
    original.request(init)
    for (let t = 0; t <= base.tick; t++) {
      if (t) original.request({ type: 'step', count: 1 })
      for (const a of base.actions) if (a.tick === t) original.request(a)
    }
    const frame = reopened.request({ ...init, replay: result.record })
    assert.equal(frame.tick, 15)
    const step = { type: 'step', count: 20, actions: base.actions.slice(3) }
    assert.deepEqual(reopened.request(step), original.request(step))
  }
})
test('same-tick breakpoint is restored at its actual order without stopping earlier', () => {
  const { parts } = timingDemo()
  const { cells } = describeCircuit(parts, network(parts))
  const index = cells.findIndex((c) => c.id === 'lever')
  const init = { type: 'load', cells, probes: [{ slot: 0, index, trigger: 'change', target: 15 }] }
  const core = new DebuggerCore()
  core.request(init)
  const toggle = { type: 'input', tick: 0, index, control: 'toggle', value: 0 }
  core.request(toggle)
  const hit = core.request(toggle).hit
  assert.ok(hit.order > 1)
  const replay = { tick: 0, actions: [toggle, toggle], hitOrder: hit.order }
  assert.deepEqual(core.request({ ...init, replay }).hit, hit)
  assert.equal(core.request({ ...init, replay: { ...replay, tick: 1 } }).hit, undefined)
  assert.ok(core.request(toggle).hit)
})
test('rejects corrupt manifests, payloads, unsupported formats and truncation', async () => {
  const bytes = await encodeRecording(f.name, f.buffer, base)
  for (const i of [0, 7, 11, 15, bytes.length - 33, bytes.length - 1]) {
    const broken = bytes.slice()
    broken[i] ^= 1
    await assert.rejects(decodeRecording(broken))
  }
  await assert.rejects(decodeRecording(bytes.slice(0, 33)))
  await assert.rejects(decodeRecording(bytes.slice(0, -1)))
})
test('recording rejects invalid inputs before replay, including future actions and chunk keys', async () => {
  const [launch, , , pulse] = base.actions
  for (const patch of [
    { tick: -1 },
    { end: 2 },
    { tick: 1.1 },
    { cursor: 16 },
    { speed: 60 },
    { origin: [0, NaN, 0] },
    { physics: false },
    { throwChoice: 'other' },
    { initialChunks: { fixed: { '0,0': 'full' } } },
    { initialChunks: { overrides: { constructor: 'entity' } } },
    { actions: [pulse, launch] },
    { actions: [{ ...pulse, tick: 36 }] },
    { actions: [{ ...pulse, value: 1201 }] },
    { actions: [{ ...launch, velocity: [1, 2, Infinity] }] },
    { actions: [{ type: 'reset', tick: 0 }] },
    { probes: [...base.probes, ...base.probes] },
    { probes: [{ ...base.probes[0], target: 17 }] },
  ])
    await assert.rejects(encodeRecording(f.name, f.buffer, { ...base, ...patch }))
  assert.throws(() => validateTargets(base, [], 1, 0))
  assert.throws(() => validateTargets(base, [{}], 0, 0))
  const generated = { ...base, actions: [{ ...launch, index: -1 }] }
  assert.doesNotThrow(() => validateTargets(generated, [{}], 0, 1))
  assert.throws(() => validateTargets(generated, [{}], 0, 0))
})
