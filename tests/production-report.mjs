// Run after the four local machine experiments documented in docs/performance.md.
// Read the measured samples without timing another run or loading any schematics.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const root = new URL('../test-output/', import.meta.url)
const read = (name) => readFileSync(new URL(name, root), 'utf8')
const json = (name) => JSON.parse(read(name + '.json'))
const rows = []
function median(values, rounds, tail) {
  assert.equal(values.length, rounds)
  assert.ok(values.every((x) => Number.isFinite(x) && x > 0))
  const last = values.slice(-tail).sort((a, b) => a - b)
  return (last[Math.floor(tail / 2)] + last[Math.floor((tail - 1) / 2)]) / 2
}

const smelter = json('smelter/comparison')
const trajectories = json('pearl-bench/trajectories')
const vertical = json('stone/vertical-check')
for (const version of ['1.21.4', '26.4']) {
  function record(machine, gt, lens, java, rounds = 16, tail = 8) {
    const lensMs = median(lens, rounds, tail)
    const javaMs = median(java, rounds, tail)
    rows.push({ version, machine, gt, rounds, tail, lensMs, javaMs, ratio: javaMs / lensMs })
  }
  for (const count of [14, 100, 400]) {
    const lens = json('pearl-bench/' + count + '-lens')
    const java = json('pearl-bench/' + count + '-' + version)
    assert.equal(lens.hash, java.hash)
    const trace = trajectories.find((t) => t.n === count)
    assert.equal(trace.charges, count * 79)
    assert.ok(trace[version].tnt < 1e-10 && trace[version].pearl < 1e-10)
    record(
      'QQDT1794-' + count,
      180,
      lens.samples.map((s) => s.elapsed),
      java.samples.map((s) => s.elapsed),
    )
  }
  assert.deepEqual(smelter[version + '-controlled'].refillTimes, [])
  record('Liuyun-1728', 1200, smelter.bench.dist.ms, smelter.bench[version].ms, 5, 3)
  const stone = json('stone/' + version + '-continuous')
  assert.equal(stone.label, version)
  assert.equal(stone.ticks, 100 + 16 * stone.window)
  record('Reden x2', stone.window, stone.lensMs, stone.javaMs)
  const native = read('stone/' + version + '-timing.tsv')
    .trim()
    .split(/\r?\n/)
    .map((s) => {
      const [, ns, total] = s.split(' ').map(Number)
      assert.equal(total, 208)
      return ns / 1e6
    })
  record('Stone16', 400, json('stone/Lens-' + version), native, 17)
  const line = json('concrete/' + version + '-bench')
  assert.equal(line.version, version)
  assert.ok(line.built && line.readings === 1390 && line.maxError < 1e-10)
  record('Concrete-Line', 352, line.lensMs, line.javaMs)
}

const report = { rows, trajectories, vertical, smelter }
for (const v of ['1.21.4', '26.4']) {
  report[v] = {
    continuous: json('stone/' + v + '-continuous'),
    concrete: json('concrete/' + v + '-bench'),
  }
}
writeFileSync(new URL('optimization-report.json', root), JSON.stringify(report, null, 2) + '\n')
console.table(
  rows.map(({ version, machine, gt, lensMs, javaMs, ratio }) => ({
    version,
    machine,
    gt,
    lensMs: lensMs.toFixed(3),
    javaMs: javaMs.toFixed(3),
    ratio: ratio.toFixed(3),
  })),
)
if (process.argv.includes('--check'))
  for (const row of rows) assert.ok(row.ratio > 1, row.version + ' ' + row.machine + ' timing')
