// Run once per fixture in a fresh process. Approximate the model copy and
// Worker clone. RSS here covers Node only, not WebGL or the browser UI.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { decode } from '../src/litematic.ts'
import { network } from '../src/inspection.ts'
import { simulationParts, describeCircuit } from '../src/circuit.ts'
import { pistonLayout } from '../src/pistons.ts'
import { bodySpecs } from '../src/motion.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { lensVersion } from '../src/recording.ts'
import { simulationEdge } from './fixtures.mjs'

const id = process.argv[2]
const root = resolve(process.argv[3] ?? '../lens_final_test')
const parseStart = performance.now()
const file = readdirSync(root, { recursive: true }).find(
  (n) => basename(n).startsWith(id) && !/ X\d+-/.test(n) && n.endsWith('.litematic'),
)
const scene = decode(
  id === 'edge' ? simulationEdge().buffer : readFileSync(resolve(root, file)),
  file ? basename(file) : 'edge',
)
const mib = (bytes) => Math.round(bytes / 1048576)
const metrics = {
  id,
  lensVersion,
  count: scene.parts.length,
  decodedRssMiB: mib(process.memoryUsage.rss()),
  decodeMs: Math.round(performance.now() - parseStart),
}
const started = performance.now()
const parts = simulationParts(scene).map((p) => ({ ...p, state: { ...p.state } }))
const cells = pistonLayout(
  describeCircuit(
    parts.filter((p) => p.kind === 'block'),
    network(parts),
  ).cells,
)
const bodies = bodySpecs(parts.filter((p) => p.kind === 'entity'))
const core = new DebuggerCore()
const data = structuredClone({
  type: 'load',
  cells,
  bodies,
  probes: [],
  options: { physics: true, transport: true, chunks: {}, origin: [0, 0, 0] },
})
const frame = core.request(data)
assert.equal(frame.tick, 0)
metrics.cells = cells.length
metrics.startMs = Math.round(performance.now() - started)
metrics.loadedRssMiB = mib(process.memoryUsage.rss())
const index = cells.findIndex((c) => c.id.endsWith('_button'))
assert.ok(index >= 0)
if (id === 'edge') {
  assert.equal(index, 199999)
  assert.equal(scene.parts.length, 200000)
}
metrics.input = cells[index].pos
core.request({ type: 'input', index, control: 'toggle' })
const durations = []
let writes = 0
for (let i = 1; i <= 200; i++) {
  const begin = performance.now()
  const next = core.request({ type: 'step', count: 1 })
  durations.push(performance.now() - begin)
  assert.equal(next.tick, i)
  writes += next.samples[0].total
}
const rounded = (n) => Number(n.toFixed(2))
metrics.meanMs = rounded(durations.reduce((a, b) => a + b) / durations.length)
metrics.p95Ms = rounded(durations.sort((a, b) => a - b)[189])
metrics.maxMs = rounded(durations.at(-1))
metrics.writes = writes
metrics.peakRssMiB = mib(process.resourceUsage().maxRSS * 1024)
console.log(JSON.stringify(metrics))
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/large-simulation-' + id + '.json', JSON.stringify(metrics, null, 2))
