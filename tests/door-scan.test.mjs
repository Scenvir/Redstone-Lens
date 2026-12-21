import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { doorBench as sample } from './fixtures.mjs'
import { Lens } from '../api/lens.mjs'
import { decodeRecording } from '../src/recording.ts'

const input = [0, 1, 0],
  from = [3, 1, 0],
  to = [3, 1, 1]
const options = { input, from, to, widths: [0, 6], maxPeriod: 20, cycles: 5 }

test('measures settled hold, complete reset and repeated cycles, including nearby widths', async () => {
  const s = await Lens.from(sample())
  const initial = await s.serialize()
  const r = s.scanDoor(options)
  assert.equal(r.total, 2)
  assert.equal(r.trials[0].status, 'missed')
  assert.equal(r.trials[1].status, 'changed')
  assert.deepEqual(r.fastest, {
    width: 3,
    status: 'pass',
    ok: true,
    reached: 3,
    hold: 1,
    period: 6,
  })
  assert.equal(r.tolerant.width, 4)
  assert.equal(r.tolerant.period, 8)
  assert.deepEqual(r.tolerant.sequence, [4, 3, 5, 5, 3])
  assert.deepEqual(await s.serialize(), initial)
  s.at(...input).toggle()
  assert.equal(s.pending, 1)
  s.step()
  assert.equal(s.movingPistons, 1)
  assert.equal(s.at(...from).id, 'slime_block')
  assert.throws(() => s.scanDoor(options), /静止/)
  const best = await Lens.from(await r.replay('fastest'))
  assert.equal(best.tick, 30)
  assert.equal(best.pending, 0)
  assert.equal(best.at(...from), undefined)
  assert.equal(best.probes.length, 2)
  const bad = await Lens.from(await r.replay('failure'))
  assert.equal(bad.at(...from).id, 'slime_block')
  assert.equal(bad.tick, r.failure.failedAt)
  const mixed = await decodeRecording(await r.replay('tolerant'))
  assert.equal(mixed.record.tick, 40)
  assert.deepEqual(
    mixed.record.actions.map((a) => a.tick),
    [0, 4, 8, 11, 16, 21, 24, 29, 32, 35],
  )
})
test('distinguishes test pulses, manual toggles, deadlines, short holds and a thick doorway', async () => {
  const s = await Lens.from(sample())
  const r = s.scanDoor({
    ...options,
    drive: 'pulse',
    from: [4, 1, 1],
    to: from,
    axis: 0,
    minHold: 2,
  })
  assert.equal(r.total, 2)
  assert.equal(r.trials[0].status, 'changed')
  assert.equal(r.trials[3].status, 'brief')
  assert.equal(r.fastest.width, 4)
  assert.equal(r.fastest.reached, 2)
  const timeout = s.scanDoor({ ...options, widths: [3, 3], maxPeriod: 5 })
  assert.equal(timeout.failure.status, 'timeout')
  assert.equal(timeout.failure.pending, 1)
  assert.equal(timeout.fastest, undefined)
  await assert.rejects(timeout.replay('fastest'))
  s.at(...input).toggle()
  s.step(3)
  const inverse = s.scanDoor({ ...options, widths: [5, 5] })
  assert.equal(inverse.initialBlocked, 2)
  const copy = await Lens.from(await inverse.replay('fastest'))
  assert.equal(copy.at(...input).power, 15)
  assert.equal(copy.tick, 3 + inverse.fastest.period * 5)
})
test('an empty doorway with changed inventory does not qualify as reset', async () => {
  const s = await Lens.from(sample(true))
  const r = s.scanDoor({ ...options, widths: [5, 5] })
  assert.equal(r.failure.blocked, 0)
  assert.equal(r.failure.difference.field, 'inventory')
  assert.equal(r.fastest, undefined)
  assert.equal(s.at(0, 1, 1).inventory[0].count, 5)
})
test('branches from the selected tick without consuming saved future actions or changing probes', async () => {
  const s = await Lens.from(sample())
  s.probe(s.at(1, 1, 0))
  s.step(6)
  s.at(...input).toggle()
  const earlier = await Lens.from(await s.serialize(), { tick: 2 })
  const before = await earlier.serialize()
  const r = earlier.scanDoor({ ...options, widths: [4, 4] })
  assert.deepEqual(await earlier.serialize(), before)
  earlier.step(4)
  assert.equal(earlier.at(...input).power, 15)
  const record = (await decodeRecording(await r.replay('fastest'))).record
  assert.equal(record.actions.length, 10)
  assert.equal(record.actions[0].tick, 2)
  assert.equal(record.probes[0].index, s.probes[0].index)
  assert.equal(record.probes.length, 2)
})
test('rejects invalid or ambiguous experiments', async () => {
  const s = await Lens.from(sample())
  for (const bad of [
    { cycles: 2 },
    { maxPeriod: 0 },
    { from: [0, 0, 0] },
    { from: [0, 1, 0], axis: 1 },
    { axis: -1 },
    { input: [5, 0, 0] },
    { widths: [4, 3] },
    { widths: [-1, 1] },
    { widths: [0, 1201] },
    { drive: 'note' },
    { to: [3, 1, 200000] },
  ]) {
    assert.throws(() => s.scanDoor({ ...options, ...bad }))
  }
})
test('CLI produces independent replays and a portable report without overwriting a directory', async () => {
  mkdirSync('test-output', { recursive: true })
  const dir = mkdtempSync('test-output/door-')
  const path = dir + '/测试 门.litematic'
  const out = dir + '/report'
  writeFileSync(path, sample())
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [
        'api/lens-cli.mjs',
        path,
        '--at',
        input.join(),
        '--door',
        from.join() + ':' + to.join(),
        '--widths',
        '0,6',
        '--cycles',
        '3',
        '--out',
        out,
        ...args,
      ],
      { encoding: 'utf8', windowsHide: true },
    )
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  const report = JSON.parse(first.stdout)
  assert.equal(report.fastest.width, 3)
  assert.deepEqual(report, JSON.parse(readFileSync(out + '/report.json', 'utf8')))
  assert.equal(readFileSync(out + '/trials.csv', 'utf8').split(/\r?\n/).length, 8)
  assert.match(readFileSync(out + '/index.html', 'utf8'), /tolerant\.lens/)
  assert.equal((await Lens.open(out + '/fastest.lens')).tick, 18)
  assert.equal(run().status, 1)
  assert.equal(run('--toggle').status, 1)
})
