// Local compatibility check. Re-encode in memory, never write user recordings.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { decodeRecording, encodeRecording, validateTargets, lensVersion } from '../src/recording.ts'
import { simulationParts, describeCircuit, component } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { pistonLayout } from '../src/pistons.ts'
import { entityLimit, primedLimit, bodySpecs } from '../src/motion.ts'
const dir = process.argv[2] ?? '../lens_final_test/模拟回放'
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.lens'))
  .sort()
assert.ok(files.length)
const stats = { lensVersion, checked: 0, editing: 0, actions: 0, probes: 0, versions: {} }
async function check(file) {
  // Match the browser's input type. Buffer.slice() would return a Buffer
  // while encodeRecording() always writes a plain Uint8Array.
  const bytes = new Uint8Array(readFileSync(file))
  const { version, scene, base, source, record } = await decodeRecording(bytes)
  if (
    !record.editing &&
    (record.probes.length || record.actions.some((a) => a.type !== 'chunks'))
  ) {
    const parts = simulationParts(scene)
    const blocks = parts.filter((p) => p.kind === 'block'),
      entities = parts.filter((p) => p.kind === 'entity')
    const cells = pistonLayout(describeCircuit(blocks, network(parts)).cells)
    const tnt = cells.some((c) => c.id === 'tnt')
    const drops =
      record.physics &&
      (tnt ||
        (record.transport &&
          (cells.some(
            (c) => c.stock && (c.deployed || component(c.id) === 'dispenser' || c.id === 'crafter'),
          ) ||
            bodySpecs(entities).some((b) => b.cargo))))
        ? entityLimit + (tnt ? primedLimit : 0)
        : 0
    validateTargets(record, cells, entities.length, drops)
  }
  const updated = await decodeRecording(await encodeRecording(base.name, source, record))
  assert.equal(updated.version, lensVersion)
  assert.deepEqual(updated.record, record)
  assert.deepEqual(updated.source, source)
  assert.equal(updated.scene.parts.length, scene.parts.length)
  if (record.edits?.length) assert.deepEqual(updated.scene.parts, scene.parts)
  stats.versions[version] = (stats.versions[version] ?? 0) + 1
  stats.checked++
  stats.actions += record.actions.length
  stats.probes += record.probes.length
  if (record.editing) stats.editing++
}
for (const name of files) {
  try {
    await check(join(dir, name))
  } catch (e) {
    console.error(name, e.message.slice(0, 220))
    process.exitCode = 1
  }
}
assert.equal(stats.checked, files.length)
mkdirSync('test-output', { recursive: true })
writeFileSync(
  'test-output/recording-corpus-' + lensVersion + '.json',
  JSON.stringify(stats, null, 2),
)
console.log('PASS', stats)
