// Registry export from tests/vanilla-blast/Experiment.java (Java 1.21.4, 26.4).
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const dest = new URL('../src/blast-data.json', import.meta.url)
function read(file, count) {
  const result = new Map()
  for (const row of readFileSync(file, 'utf8').trim().split(/\r?\n/)) {
    const [name, block, fluid] = row.split(' '),
      id = name.replace(/^minecraft:/, '')
    const value = Math.max(Number(block), Number(fluid))
    assert(!result.has(id) && /^\w+$/.test(id) && Number.isFinite(value) && value >= 0)
    result.set(id, value)
  }
  assert.equal(result.size, count)
  return result
}
const old = read(process.argv[2], 1095),
  current = read(process.argv[3], 1311)
const groups = new Map()
for (const [id, value] of current) {
  if (!groups.has(value)) groups.set(value, [])
  groups.get(value).push(id)
}
const data = {
  version: 5136,
  name: '26.4',
  groups: [...groups].sort(([a], [b]) => a - b).map(([value, ids]) => ({ value, ids: ids.sort() })),
  legacy: {
    version: 4189,
    name: '1.21.4',
    overrides: Object.fromEntries([...old].filter(([id, value]) => value !== current.get(id))),
  },
}
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(dest)), data)
else writeFileSync(dest, JSON.stringify(data, null, 2) + '\n')
