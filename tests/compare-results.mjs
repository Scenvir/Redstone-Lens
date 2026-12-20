// Compare a viewer or editor change against a known-good local simulation run.
// Run after final-machines and both final-browser passes. Never skip a changed
// scenario or warning just because the number of successful runs is the same.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { lensVersion } from '../src/recording.ts'

const previous = process.argv[2]
assert.match(previous ?? '', /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/, 'Pass the baseline version')
assert.notEqual(previous, lensVersion)
const read = (name) => JSON.parse(readFileSync('test-output/' + name + '.json', 'utf8'))
const hash = (name) => createHash('sha256').update(readFileSync(name)).digest('hex')

function snapshot(version) {
  const current = version === lensVersion
  const suffix = current ? '' : '-' + version
  const sha256 = hash(
    current ? 'dist/Redstone-Lens.html' : 'test-output/Redstone-Lens-' + version + '.html',
  )
  const engine = read('final-machines' + suffix)
  const browser = read('final-browser' + suffix)
  const furnaces = read('final-furnace-browser-' + version)
  for (const report of [engine, browser, furnaces]) assert.equal(report.lensVersion, version)
  for (const report of [browser, furnaces]) assert.equal(report.sha256, sha256)
  assert.ok(engine.results.length && furnaces.checks.length && furnaces.replays.length)
  assert.equal(browser.checks.length, engine.results.length)
  for (const row of engine.results) {
    assert.ok(!row.error && row.runs.length && row.runs.every((r) => !r.error), row.name)
    for (const run of row.runs) delete run.ms
  }
  for (const row of [...browser.checks, ...furnaces.checks]) {
    assert.ok(row.reset && row.step === 2 && row.replay === 200, row.name)
    delete row.startMs
    delete row.stepMs
    delete row.replayMs
  }
  for (const replay of furnaces.replays) {
    assert.ok(replay.stem.endsWith('-' + version))
    replay.stem = replay.stem.slice(0, -version.length - 1)
  }
  return {
    sha256,
    metrics: {
      machines: engine.results,
      browser: browser.checks,
      furnaceChecks: furnaces.checks,
      replays: furnaces.replays,
    },
  }
}
const baseline = snapshot(previous)
const current = snapshot(lensVersion)
assert.deepEqual(current.metrics, baseline.metrics)
const { machines, browser, furnaceChecks, replays } = current.metrics
const result = {
  previous,
  lensVersion,
  previousSHA: baseline.sha256,
  sha256: current.sha256,
  runs: machines.reduce((n, machine) => n + machine.runs.length, 0),
  browser: browser.length,
  furnaceChecks: furnaceChecks.length,
  replays: replays.length,
}
writeFileSync(
  'test-output/compare-results-' + lensVersion + '.json',
  JSON.stringify(result, null, 2),
)
console.log('PASS: simulation and browser results match', result)
