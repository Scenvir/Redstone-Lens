import { Lens } from '../dist/lens.mjs'
import { shot } from './pearl-fixture.mjs'
import { encodeRecording, decodeRecording } from '../src/recording.ts'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

for (const [seed, drift, suffix] of [
  [0, false, ''],
  [1, false, '-Miss'],
  [0, true, '-Drift'],
]) {
  const { s, file } = await shot(Lens, seed)
  if (drift) s.launch(0, [0.01, 0, 0])
  const hit = seed === 0 ? 91 : 82
  s.step(hit)
  const { record } = await decodeRecording(await s.serialize())
  const bytes = await encodeRecording(file.name, file.buffer, { ...record, tick: 79, speed: 5 })
  const copy = await Lens.from(bytes)
  assert.equal(copy.tick, 79)
  assert.equal(copy.entities()[0].pearl.boosts, 0)
  const before = copy.snapshot()
  copy.step()
  const pearl = copy.entities()[0]
  assert.equal(copy.info().blasts.count, 8)
  assert.equal(pearl.pearl.lastBoost, 80)
  assert.equal(pearl.pearl.boosts, seed === 0 ? 7 : 5)
  assert.equal(pearl.velocity[0] > 4, seed === 0)
  copy.step(hit - 80)
  const landed = copy.entities()[0]
  assert.deepEqual(landed.pearl.hitBlock, seed === 0 ? [50, drift ? 13 : 15, 4] : [9, 0, 4])
  assert.equal(landed.pearl.hitTick, hit)
  assert.deepEqual(copy.entities(), s.entities())
  copy.restore(before)
  assert.equal(copy.entities()[0].pearl.trail, undefined)
  copy.step(hit - 79)
  assert.deepEqual(copy.info().blasts, s.info().blasts)
  assert.deepEqual(copy.entities(), s.entities())
  if (!suffix) writeFileSync('dist/Pearl-Cannon.litematic', file.buffer)
  writeFileSync('dist/Pearl-Cannon' + suffix + '.lens', bytes)
  console.log('PASS seed', seed, 'boosts', pearl.pearl.boosts, 'contact at', hit, 'gt', landed.pos)
}
