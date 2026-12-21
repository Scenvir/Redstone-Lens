import { Lens } from '../dist/lens.mjs'
import { fixture } from './fixtures.mjs'
import { encodeRecording, decodeRecording } from '../src/recording.ts'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const parts = []
function put(id, x, y, z, state = {}) {
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
}
for (let x = 1; x <= 19; x++)
  for (let z = 1; z <= 7; z++) {
    put(x < 7 ? 'obsidian' : x % 2 ? 'smooth_stone' : 'stone', x, 0, z)
    if (x >= 11 && x < 17 && z >= 2 && z <= 6) put('dirt', x, 1, z)
  }
for (let x = 1; x < 5; x++) {
  put('obsidian', x, 1, 3)
  put('obsidian', x, 1, 5)
}
put('obsidian', 1, 1, 4)
put('water', 2, 1, 4, { level: '0' })
put('tnt', 3, 1, 4, { unstable: 'false' })
// After ignition the two sources refill the center without pushing
// the charge into the slab. The one-source variant is tested separately.
put('water', 4, 1, 4, { level: '0' })
put('lever', 3, 1, 2, { face: 'wall', facing: 'north', powered: 'false' })
put('stone_slab', 5, 1, 4, { type: 'bottom', waterlogged: 'false' })
put('tnt', 5, 2, 4, { unstable: 'false' })
put('obsidian', 5, 1, 3)
put('lever', 5, 2, 3, { face: 'floor', facing: 'east', powered: 'false' })
put('obsidian', 2, 5, 5)
put('lever', 2, 6, 5, { face: 'floor', facing: 'east', powered: 'true' })
put('piston', 3, 6, 5, { facing: 'east', extended: 'true' })
put('piston_head', 4, 6, 5, { facing: 'east', type: 'normal', short: 'false' })
put('sand', 4, 7, 5)
const file = fixture({ name: 'Sand-Cannon', max: [20, 8, 8], parts })
const s = await Lens.from(file.buffer, {
  name: file.name,
  waterFlow: true,
  explosions: true,
  seed: 0,
})
s.at(3, 1, 2).toggle()
s.step(28)
s.at(5, 2, 3).toggle()
s.step(36)
s.at(2, 6, 5).toggle()

s.step(48)
const { record } = await decodeRecording(await s.serialize())
const bytes = await encodeRecording(file.name, file.buffer, { ...record, tick: 79, speed: 5 })
const replay = await Lens.from(bytes)
assert.equal(replay.tick, 79)
assert.equal(replay.at(3, 1, 4).state.level, '0')
const driver = replay.entities().find((e) => e.fuse === 1)
assert.ok(Math.abs(driver.pos[0] - 3.7011211123072765) < 1e-10)
assert.ok(replay.entities().find((e) => e.block === 'sand').velocity[1] < 0)
const before = replay.snapshot()
replay.step()
assert.equal(replay.info().blasts.destroyed, 0)
assert.equal(replay.info().blasts.pushed, 2)
assert.ok(replay.entities().find((e) => e.block === 'sand').velocity[1] > 0)
assert.ok(replay.entities().find((e) => e.fuse).velocity[0] > 0.5)
replay.step(15)
assert.deepEqual(
  replay.find('sand').map((b) => b.pos),
  [[6, 1, 7]],
)
replay.step(17)
assert.equal(replay.info().blasts.last.tick, 108)
assert.equal(replay.find('sand').length, 0)
assert.deepEqual(replay.entities(), s.entities())
replay.restore(before)
replay.step(33)
assert.deepEqual(replay.info().blasts, s.info().blasts)
assert.deepEqual(replay.entities(), s.entities())
writeFileSync('dist/Sand-Cannon.lens', bytes)
writeFileSync('dist/Sand-Cannon.litematic', file.buffer)
console.log('PASS water-protected cannon, airborne sand, landing, second blast and rewind')

const check = { start: 0, count: 32, tick: 112, goal: { mode: 'clear', from: [6, 1, 7] } }
const source = await Lens.from(bytes)
const experiment = source.scanSeeds(check)
const misses = experiment.trials.filter((t) => t.differences)
assert.equal(misses.length, 16)
assert.equal(source.tick, 79)
const miss = await experiment.replay(misses[0].seed)
const failed = await Lens.from(miss)
assert.equal(failed.at(6, 1, 7).id, 'sand')
assert.equal(failed.info().blasts.destroyed, 44)
const quiet = await Lens.from(bytes, { noDrops: true })
const noDrops = await quiet.serialize()
const quietCopy = await Lens.from(noDrops)
quietCopy.step(33)
assert.deepEqual(quietCopy.info().blasts, s.info().blasts)
assert.ok(!quietCopy.entities().some((e) => e.item))
assert.ok(s.entities().some((e) => e.item))
writeFileSync('dist/Sand-Cannon-Miss.lens', miss)
writeFileSync('dist/Sand-Cannon-NoDrops.lens', noDrops)
console.log('PASS 32 seeds, 16 misses, first failure seed', misses[0].seed, 'and noDrops')
