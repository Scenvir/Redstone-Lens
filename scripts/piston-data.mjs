// Input from the Java 26.4 registry probe in tests/vanilla-flow/Experiment.java.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const rows = readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/)
const data = { version: 5136, name: '26.4', movable: [], pushOnly: [], solid: [] }
for (const line of rows) {
  const [, id, reaction, movable, entity, solid] = line.match(
    /^minecraft:(\w+) (\w+) (true|false) (true|false) (true|false)$/,
  )
  if (solid === 'true') data.solid.push(id)
  if (movable === 'false' || entity === 'true' || reaction === 'IMMOVEABLE') continue
  assert(['PUSH', 'PUSH_PULL'].includes(reaction))
  data[reaction === 'PUSH' ? 'pushOnly' : 'movable'].push(id)
}
assert.equal(data.movable.length, 761)
assert.equal(data.pushOnly.length, 16)
const dest = new URL('../src/piston-data.json', import.meta.url)
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(dest)), data)
else writeFileSync(dest, JSON.stringify(data, null, 2) + '\n')
