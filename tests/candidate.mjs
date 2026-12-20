import { acceptanceSuite } from './acceptance-suite.mjs'
// Run the offline acceptance suite after npm run build. Optional positional
// arguments point to a local client JAR, then to the clock and world eater.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { lensVersion } from '../src/recording.ts'

const [jar, trio] = process.argv.slice(2)
const selected = process.argv.slice(4)
const tests = acceptanceSuite(jar, trio)
const html = readFileSync('dist/Redstone-Lens.html')
const metadata = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(metadata.version, lensVersion)
assert.equal(JSON.parse(readFileSync('package-lock.json', 'utf8')).version, lensVersion)
assert.ok(html.includes(lensVersion))
const sha256 = createHash('sha256').update(html).digest('hex')
mkdirSync('test-output', { recursive: true })
const out = 'test-output/acceptance-' + lensVersion + '.json'
let results = {}
if (selected.length) {
  for (const name of selected)
    assert.ok(
      tests.some(([id]) => id === name),
      name,
    )
  const prior = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(prior.sha256, sha256)
  results = prior.results
}
for (const [id, ...args] of tests) {
  if (selected.length && !selected.includes(id)) continue
  const start = Date.now()
  const r = spawnSync(process.execPath, ['tests/' + id + '.mjs', ...args.filter(Boolean)], {
    encoding: 'utf8',
    windowsHide: true,
  })
  const output = r.stdout + '\n' + r.stderr
  writeFileSync('test-output/acceptance-' + lensVersion + '-' + id + '.log', output)
  results[id] = {
    ok: r.status === 0,
    ms: Date.now() - start,
    withLocalFixtures: args.some(Boolean),
  }
  console.log(id, results[id].ok ? 'PASS' : 'FAIL', results[id].ms)
  if (r.status !== 0) console.log((r.error?.message ?? output).slice(-620))
  writeFileSync(out, JSON.stringify({ lensVersion, sha256, results }, null, 2))
}
if (Object.values(results).some((r) => !r.ok)) process.exitCode = 1
