// Deliberate file list. Leave client resources, test corpora and user files out.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { zipSync, unzipSync } from 'fflate'
import { acceptanceSuite } from './acceptance-suite.mjs'
import { lensVersion, decodeRecording } from '../src/recording.ts'
import { demoName, demoBytes } from './region-demo.mjs'
import { doorBench } from './fixtures.mjs'
import './water-pulses.mjs'
import './micro-demo.mjs'
import './entity-interactions.mjs'
import './contact-demo.mjs'
import './probe-demo.mjs'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const name = 'Redstone-Lens-' + lensVersion
const replay = 'WaterPulses-' + lensVersion + '.lens'
const timing = 'MicroTiming-' + lensVersion + '.lens'
const html = readFileSync('dist/Redstone-Lens.html')
const rc = /^\d+\.\d+\.\d+-rc\.(\d+)$/.exec(lensVersion)
assert.ok(rc || /^\d+\.\d+\.\d+$/.test(lensVersion), 'Expected a release version')
const guide = readFileSync(rc ? 'docs/RC-' + rc[1] + '.md' : 'docs/guide.md')
assert.ok(guide.includes(lensVersion))
const run = JSON.parse(readFileSync('test-output/acceptance-' + lensVersion + '.json'))
assert.equal(sha(html), run.sha256)
assert.equal(run.lensVersion, lensVersion)
for (const [name] of acceptanceSuite()) assert.equal(run.results[name]?.ok, true, name)
const files = {
  'Redstone-Lens.html': html,
  'lens.mjs': readFileSync('dist/lens.mjs'),
  'lens.d.mts': readFileSync('dist/lens.d.mts'),
  'lens-cli.mjs': readFileSync('dist/lens-cli.mjs'),
  'door-report.mjs': readFileSync('dist/door-report.mjs'),
  'example.mjs': readFileSync('dist/example.mjs'),
  'api.md': readFileSync('docs/api.md'),
  'ProbeHandoff.lens': readFileSync('test-output/ProbeHandoff.lens'),
  'DoorBench.litematic': doorBench(),
  'README.md': guide,
  [demoName]: demoBytes,
  LICENSE: readFileSync('LICENSE'),
  [replay]: readFileSync('test-output/' + replay),
  [timing]: readFileSync('test-output/' + timing),
}
const { scene, version, record } = await decodeRecording(files[replay])
assert.equal(version, lensVersion)
assert.equal(record.tick, 12)
assert.equal(scene.parts.filter((p) => p.id === 'minecraft:rail').length, 8)
const demo = await decodeRecording(files[timing])
assert.equal(demo.version, lensVersion)
assert.equal(demo.record.tick, 5)
assert.equal(demo.record.cursor, 3)
assert.equal(demo.record.probes.length, 6)
const contact = 'Contact-' + lensVersion + '.lens'
files[contact] = readFileSync('test-output/' + contact)
const order = await decodeRecording(files[contact])
assert.equal(order.version, lensVersion)
assert.equal(order.record.cursor, 1)
assert.equal(order.scene.parts.filter((p) => p.kind === 'entity').length, 41)
for (const [version, choice] of [
  ['1.21.4', '1.21.4'],
  ['26.4', 'modern'],
]) {
  const key = 'EntityHits-' + version + '-' + lensVersion + '.lens'
  const bytes = readFileSync('test-output/' + key)
  const demo = await decodeRecording(bytes)
  assert.equal(demo.version, lensVersion)
  assert.equal(demo.record.throwChoice, choice)
  files[key] = bytes
}
// Only the self-built demonstrations. Never collect arbitrary files from dist.
for (const demo of ['Sand-Cannon', 'Pearl-Cannon', 'Break-Recover', 'Distance']) {
  const dir = demo === 'Distance' ? 'test-output/' : 'dist/'
  const suffixes =
    demo === 'Pearl-Cannon'
      ? ['', '-Miss', '-Drift']
      : demo === 'Sand-Cannon'
        ? ['', '-Miss', '-NoDrops']
        : ['']
  files[demo + '.litematic'] = readFileSync(dir + demo + '.litematic')
  for (const suffix of suffixes) {
    const key = demo + suffix + '.lens'
    const bytes = readFileSync(dir + key)
    const decoded = await decodeRecording(bytes)
    assert.equal(decoded.version, lensVersion)
    assert.deepEqual(Buffer.from(decoded.source), files[demo + '.litematic'])
    files[key] = bytes
  }
}
const path = 'dist/' + name + '.zip'
writeFileSync(path, zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) }))
const archive = readFileSync(path)
const unpacked = unzipSync(archive)
assert.deepEqual(Object.keys(unpacked).sort(), Object.keys(files).sort())
const sums = {}
for (const [file, bytes] of Object.entries(files)) {
  assert.ok(bytes.equals(unpacked[file]))
  sums[file] = sha(bytes)
}
sums[name + '.zip'] = sha(archive)
const downloads = [name + '.zip', 'Redstone-Lens.html']
writeFileSync(
  'dist/' + name + '.sha256',
  downloads.map((n) => sums[n] + '  ' + n + '\n').join(''),
)
writeFileSync(
  'test-output/' + name + '-manifest.json',
  JSON.stringify({ lensVersion, sums }, null, 2),
)
console.log(path, archive.length, JSON.stringify(sums))
