// Self-contained, redistributable support-change demo. No game assets needed.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { Lens } from '../dist/lens.mjs'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { fixture } from './fixtures.mjs'

const parts = []
function put(id, x, y, z, state = {}) {
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
}
const off = { powered: 'false' }
const lever = { face: 'floor', facing: 'east', ...off }
for (let x = 0; x < 17; x++) put(x < 11 ? 'green_concrete' : 'yellow_concrete', x, 0, 1)
put('lever', 0, 1, 1, lever)
put('sticky_piston', 1, 1, 1, { facing: 'east', extended: 'false' })
put('oak_log', 2, 1, 1, { axis: 'y' })
for (let j = 0; j < 7; j++)
  put(j % 2 ? 'birch_leaves' : 'oak_leaves', 4 + j, 1, 1, {
    distance: '7',
    persistent: 'true',
    waterlogged: 'false',
  })
for (const x of [4, 9]) {
  put('observer', x, 2, 1, { facing: 'down', ...off })
  put('redstone_lamp', x, 3, 1, { lit: 'false' })
}
const scaffold = { distance: '0', bottom: 'false', waterlogged: 'false' }
put('glass', 13, 1, 1)
put('scaffolding', 13, 2, 1, scaffold)
put('iron_trapdoor', 14, 1, 1, {
  half: 'top',
  facing: 'north',
  waterlogged: 'false',
  open: 'false',
  ...off,
})
put('lever', 15, 1, 1, lever)
for (let y = 2; y <= 7; y++) put('scaffolding', 14, y, 1, scaffold)
put('observer', 14, 8, 1, { facing: 'down', ...off })
put('redstone_lamp', 14, 9, 1, { lit: 'false' })
const file = fixture({ name: '树叶与脚手架 · 距离传播', parts, max: [16, 9, 2] })
const s = await Lens.from(file.buffer, { name: file.name })
const probes = [
  [4, 1],
  [9, 1],
  [9, 2],
  [14, 2],
  [14, 7],
  [14, 8],
]
for (const [x, y] of probes) s.probe(s.at(x, y, 1))
for (const x of [0, 15]) s.at(x, 1, 1).toggle()
s.step(16)
for (const x of [0, 15]) s.at(x, 1, 1).toggle()
s.step(35 - 16)
const { record } = await decodeRecording(await s.serialize())
const bytes = await encodeRecording(file.name, file.buffer, {
  ...record,
  tick: 0,
  speed: 5,
  scopeOpen: true,
})
const copy = await Lens.from(bytes)
for (let t = 0; t <= 35; t++) {
  if (t) copy.step()
  const levels = probes.map(([x, y]) => copy.at(x, y, 1).power)
  if (t === 4) assert.deepEqual(levels, [1, 7, 0, 1, 0, 0])
  if (t === 8) assert.deepEqual(levels, [1, 7, 0, 1, 1, 15])
  if (t === 11) assert.deepEqual(levels, [1, 6, 15, 1, 1, 0])
  if (t === 24) assert.deepEqual(levels, [7, 7, 0, 0, 0, 15])
  if (t === 25) assert.deepEqual(levels, [7, 7, 15, 0, 0, 15])
}
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/Distance.lens', bytes)
writeFileSync('test-output/Distance.litematic', file.buffer)
console.log('PASS Distance.lens, six probes through gt 35')
