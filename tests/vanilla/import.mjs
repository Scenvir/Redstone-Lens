// Only numeric observations and the four wire arms from our synthetic test plan.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { cases } from './cases.mjs'
const dir = process.argv[2]
assert(dir, 'Supply the directory of captured Java logs')
const plan = cases()
const hash = (s) => createHash('sha256').update(s).digest('hex')
const bundle = { plan: hash(JSON.stringify(plan)), versions: {}, captures: {} }
for (const version of ['1.21.4', '26.4']) {
  const read = (suffix) => readFileSync(join(dir, version + suffix), 'utf8')
  const { plan: digest, sha1 } = JSON.parse(read('.json'))
  assert.equal(digest, bundle.plan)
  assert.match(sha1, /^[0-9a-f]{40}$/)
  const capture = plan.map(() => ({ links: [], changes: [], edges: [] }))
  const rows = (file) =>
    read('-' + file + '.tsv')
      .trimEnd()
      .split(/\r?\n/)
      .map((row) => row.split('\t'))
  for (const [k, i, arms] of rows('links')) {
    assert.equal(plan[k].cells[i].id, 'redstone_wire')
    assert.match(arms, /^(?:side|up|none)(?:,(?:side|up|none)){3}$/)
    capture[k].links.push([+i, arms])
  }
  for (const [k, t, values, queue = ''] of rows('trace')) {
    assert.match(values, /^\d+(?:,\d+)*$/)
    assert.equal(values.split(',').length, plan[k].cells.filter((c) => c.watch).length)
    assert.match(queue, /^(?:\d+@\d+:-?\d+(?:,\d+@\d+:-?\d+)*)?$/)
    const changes = capture[k].changes
    assert(
      Number.isInteger(+t) &&
        +t <= plan[k].end &&
        (changes.length ? +t > changes.at(-1)[0] : +t === 0),
    )
    changes.push([+t, values, queue])
  }
  for (const [k, t, i, value] of rows('micro')) {
    assert.equal(plan[k].group, 'handoff')
    assert([+t, +i, +value].every(Number.isInteger))
    if (plan[k].cells[i].watch && +t > 0) capture[k].edges.push([+t, +i, +value])
  }
  assert(capture.every((row) => row.changes.length))
  const id = hash(JSON.stringify(capture))
  bundle.versions[version] = { sha1, id }
  bundle.captures[id] = capture
}
writeFileSync(
  new URL('./observations.json.gz', import.meta.url),
  gzipSync(JSON.stringify(bundle), { level: 9 }),
)
console.log(bundle.versions)
