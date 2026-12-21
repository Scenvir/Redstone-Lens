// Run tests/vanilla-pearl/Sides.java on each core, passing the two faces.tsv files here.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

function read(file) {
  const blocks = new Map()
  for (const row of readFileSync(file, 'utf8').trim().split(/\r?\n/)) {
    const [, id, props, mask, instrument, above] = row.match(
      /^Block\{minecraft:(\w+)\}(?:\[(.*)\])? (\d+) (\w+) (true|false)$/,
    )
    if (!blocks.has(id)) blocks.set(id, [])
    const state = Object.fromEntries(props ? props.split(',').map((p) => p.split('=')) : [])
    blocks.get(id).push({ state, mask: Number(mask), instrument, above: above === 'true' })
  }
  const rules = new Map()
  for (const [id, rows] of blocks) {
    // Drop a property only when every remaining state tuple has a unique result.
    function project(keys) {
      const masks = {}
      for (const { state, mask } of rows) {
        const key = keys.map((k) => state[k]).join()
        if (Object.hasOwn(masks, key) && masks[key] !== mask) return
        masks[key] = mask
      }
      return masks
    }
    let keys = Object.keys(rows[0].state).sort()
    for (const k of keys) {
      const reduced = keys.filter((x) => x !== k)
      if (project(reduced)) keys = reduced
    }
    const { instrument, above } = rows[0]
    assert.ok(rows.every((row) => row.instrument === instrument && row.above === above))
    rules.set(id, { keys, masks: project(keys), instrument, above })
  }
  return rules
}
const old = read(process.argv[2])
const current = read(process.argv[3])
assert.equal(old.size, 1095)
assert.equal(current.size, 1311)
const groups = new Map()
for (const [id, rule] of current) {
  if (!rule.keys.length && !rule.masks[''] && rule.instrument === 'harp') continue
  const key = JSON.stringify(rule)
  if (!groups.has(key)) groups.set(key, { ...rule, ids: [] })
  groups.get(key).ids.push(id)
}
const overrides = {}
for (const [id, rule] of old)
  if (JSON.stringify(current.get(id)) !== JSON.stringify(rule)) overrides[id] = rule
const data = { version: 5136, groups: [...groups.values()], legacy: { version: 4189, overrides } }
const dest = new URL('../src/pane-data.json', import.meta.url)
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(dest)), data)
else writeFileSync(dest, JSON.stringify(data, null, 2) + '\n')
