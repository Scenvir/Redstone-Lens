// Run after pearl-panel.mjs. All trial copies of the author's machine stay local.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Lens } from '../../dist/lens.mjs'
import { parseNBT, inflate } from '../../src/litematic.ts'
import { writeNBT } from '../../src/nbt-writer.ts'
import { decodeRecording, encodeRecording } from '../../src/recording.ts'

const root = new URL('../../test-output/pearl-bench/', import.meta.url)
mkdirSync(root, { recursive: true })
const save = (name, x) => writeFileSync(new URL(name, root), JSON.stringify(x))
const { base, source, record } = await decodeRecording(
  readFileSync(new URL('../QQDT1794-Flight.lens', root)),
)
const { player } = record.actions[1]
assert.equal(player.seed, 0)
assert.deepEqual(record.origin, [0, 128, 0])
assert.equal(record.seed, 0)
assert.ok(record.explosions && record.noDrops)
assert.equal(record.actions[1].tick, 30)
const preparing = process.argv.includes('--prepare')
const verify = process.argv.includes('--verify')
const tracing = process.argv.includes('--trace')
const report = []
function median(samples) {
  assert.equal(samples.length, 16)
  const last = samples.slice(-8).sort((a, b) => a - b)
  return (last[3] + last[4]) / 2
}
function close(a, b) {
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-10, a + ' != ' + b)
}
function flight(sim) {
  // Fetch the TNT and the pearl in creation order. The hit marker stays
  // available in Lens after Java has discarded the projectile.
  const actual = []
  sim.at(34, 3, 36).toggle()
  for (let tick = 1; tick <= 180; tick++) {
    if (tick === 31) sim.throwPearl(player)
    sim.step()
    for (const b of sim.entities()) {
      if (b.state === 'hit') continue
      actual.push([tick, b.fuse ?? -1, ...b.pos, ...b.velocity])
    }
  }
  return actual
}
async function trace(r, hash, n) {
  const result = { n, charges: n * 79, pearl: n === 14 ? 150 : 83 }
  // Select the correct TNT drag and piston rules on in-memory copies.
  const tree = parseNBT(inflate(source), true)
  for (const [version, dataVersion] of [
    ['1.21.4', 4189],
    ['26.4', 5136],
  ]) {
    tree.MinecraftDataVersion = dataVersion
    const bytes = await encodeRecording(base.name, writeNBT(tree), r)
    const sim = await Lens.from(bytes)
    assert.equal(sim.info().dataVersion, dataVersion)
    const actual = flight(sim)
    assert.equal(actual.length, result.charges + result.pearl)
    const name = n + '-' + version + '-trace'
    assert.equal(JSON.parse(readFileSync(new URL(name + '.json', root))).hash, hash)
    const rows = readFileSync(new URL(name + '.tsv', root), 'utf8')
      .trim()
      .split(/\r?\n/)
    assert.equal(rows.length, actual.length)
    const errors = { tnt: 0, pearl: 0 }
    for (const [i, row] of rows.entries()) {
      const expected = row.split(' ').map(Number)
      const b = actual[i]
      const field = b[1] === -1 ? 'pearl' : 'tnt'
      assert.equal(expected[0], b[0])
      assert.equal(expected[1], b[1])
      assert.equal(expected.length, b.length)
      for (let j = 2; j < b.length; j++) {
        const diff = Math.abs(expected[j] - b[j])
        if (!(diff < 1e-10))
          assert.fail([n, version, 'row', i, 'Java', expected, 'Lens', b].join(' '))
        errors[field] = Math.max(errors[field], diff)
      }
    }
    result[version] = errors
  }
  return result
}
for (const n of [14, 100, 400]) {
  const r = structuredClone(record)
  r.tick = 0
  r.actions = []
  if (n !== 14) {
    r.edits[0].batch = r.edits[0].batch.slice(0, 2)
    for (const e of r.edits[0].batch) e.pos[0] = n === 100 ? 59 : 50
  }
  const data = await encodeRecording(base.name, source, r)
  const { scene } = await decodeRecording(data)
  const cells = scene.parts.map((p) => {
    assert.equal(p.kind, 'block')
    const props = Object.entries(p.state).map(([k, v]) => k + '=' + v)
    return { pos: p.pos, spec: p.id + (props.length ? '[' + props + ']' : '') }
  })
  const hash = createHash('sha256').update(JSON.stringify(cells)).digest('hex')
  if (preparing) {
    save(n + '-plan.json', { n, hash, cells })
    continue
  }
  const sim = await Lens.from(data)
  const trigger = sim.at(34, 3, 36)
  assert.equal(trigger.id, 'note_block')
  if (tracing) {
    report.push(await trace(r, hash, n))
    console.log(report.at(-1))
    continue
  }
  const reset = sim.snapshot()
  const samples = []
  for (let i = 0; i < 16; i++) {
    if (i) sim.restore(reset)
    const start = performance.now()
    trigger.toggle()
    sim.step(30)
    sim.throwPearl(player)
    sim.step(82)
    const begin = performance.now()
    sim.step()
    const stop = performance.now()
    sim.step(67)
    const elapsed = performance.now() - start
    const [b] = sim.entities()
    assert.equal(sim.tick, 180)
    assert.equal(b.pearl.boosts, n)
    assert.equal(b.pearl.lastBoost, 113)
    assert.equal(b.pearl.hitTick, n === 14 ? undefined : 114)
    assert.equal(sim.info().blasts.destroyed, 0)
    assert.equal(sim.info().blasts.count, n)
    samples.push({ elapsed, blast: stop - begin, pos: b.pos, velocity: b.pearl.afterBoost })
  }
  save(n + '-lens.json', { hash, samples })
  const row = {
    n,
    Lens: median(samples.map((s) => s.elapsed)),
    burst: median(samples.map((s) => s.blast)),
  }
  for (const version of verify ? ['1.21.4', '26.4'] : []) {
    const result = JSON.parse(readFileSync(new URL(n + '-' + version + '.json', root)))
    assert.equal(result.hash, hash)
    for (const [i, s] of result.samples.entries()) {
      assert.equal(s.count, n)
      assert.equal(s.removed, n !== 14)
      close(s.pos, samples[i].pos)
      close(s.velocity, samples[i].velocity)
    }
    row[version] = median(result.samples.map((s) => s.elapsed))
    row[version + ' burst'] = median(result.samples.map((s) => s.blast))
  }
  report.push(row)
  console.log(row)
}
if (!preparing) save(tracing ? 'trajectories.json' : 'report.json', report)
if (verify && !tracing)
  for (const row of report) {
    assert.ok(row.Lens < Math.min(row['1.21.4'], row['26.4']), row.n + ' TNT: check timings')
  }
