// Local integration test. Neither the source nor this replay is redistributed.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Lens } from '../dist/lens.mjs'
import { decodeRecording, encodeRecording } from '../src/recording.ts'

const source = readFileSync(process.argv[2])
const name = 'QQDT1794-Up.litematic'
const s = await Lens.from(source, {
  name,
  origin: [0, 128, 0],
  seed: 0,
  explosions: true,
  noDrops: true,
})
assert.equal(s.info().entities, 0)
const plate = s.at(35, 7, 39)
assert.equal(plate.id, 'oak_pressure_plate')
s.probe(plate)
const bell = s.probe(s.at(36, 12, 39))
const lift = s.probe(s.at(35, 12, 39))
const upper = s.probe(s.at(35, 19, 39))
assert.equal(bell.id, 'bell')
const radius = Math.fround(0.6) / 2
const id = s.throwPearl({ feet: [36 - radius, 4, 40 - radius], pitch: -90, yaw: 0, seed: 0 })
const pearl = () => s.entities().find((b) => b.index === id)
assert.equal(id, -1)
const frames = [pearl()]
for (let t = 1; t <= 129; t++) {
  s.step()
  const b = pearl()
  assert.equal(b.state, t === 129 ? 'hit' : 'air', 'gt ' + t)
  assert.equal(bell.power, [61, 62, 69, 70].includes(t) ? 15 : 0, 'bell at gt ' + t)
  assert.equal(lift.extended, t === 62 || t === 70, 'lift at gt ' + t)
  frames.push(b)
  if (t === 1) assert.equal(plate.power, 15)
  if (t === 4) {
    assert.equal(b.pos[2], 40)
    assert.deepEqual(b.velocity, [0, 0, 0])
  }
  if (t === 10) assert.equal(b.pos[0], 35)
  if (t === 15) {
    assert.deepEqual(b.pos, [35, 9.51, 40])
    assert.deepEqual(b.velocity, [0, 1, 0])
  }
  if (t === 36) assert.deepEqual(b.pos, [35, 19, 40])
  if (t === 61) assert.deepEqual(lift.read().bud, { signal: 1, waiting: false })
  if (t === 62 || t === 71) assert.deepEqual(b.velocity, [0, 1, 0])
  if (t === 71) assert.equal(upper.extended, true)
  if (t === 99) assert.ok(Math.abs(b.pos[1] - 34.57740994893143) < 1e-10)
  if (t === 129) {
    assert.equal(b.pearl.boosts, 0)
    assert.deepEqual(b.pos, [35, 23, 40])
    assert.deepEqual(b.pearl.hitBlock, [35, 22, 40])
    assert.equal(s.at(...b.pearl.hitBlock).id, 'scaffolding')
    assert.ok(Math.abs(b.pearl.incoming[1] + 0.7536834554790722) < 1e-10)
  }
}
const { record, source: embedded } = await decodeRecording(await s.serialize())
assert.deepEqual(embedded, new Uint8Array(source))
assert.equal(record.actions.length, 1)
assert.equal(record.actions[0].type, 'throwPearl')
assert.equal(record.end, 129)
mkdirSync('test-output', { recursive: true })
for (const [suffix, tick] of [
  ['Up', 4],
  ['Upper', 61],
]) {
  const bytes = await encodeRecording(name, source, {
    ...record,
    tick,
    speed: 5,
    scopeOpen: false,
  })
  const replay = await Lens.from(bytes)
  assert.equal(replay.tick, tick)
  for (let t = tick; t <= record.end; t++) {
    if (t > tick) replay.step()
    assert.deepEqual(
      replay.entities().find((b) => b.index === id),
      frames[t],
    )
  }
  writeFileSync('test-output/QQDT1794-' + suffix + '.lens', bytes)
}
console.log(
  'PASS player throw, plate, reset, alignment, launch, bell, QC, replay from gt 4 and 61 through impact at 129',
)
