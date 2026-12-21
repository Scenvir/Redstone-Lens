import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Lens } from '../dist/lens.mjs'
import { fixture } from './fixtures.mjs'
import { decodeRecording, encodeRecording } from '../src/recording.ts'

const parts = []
function put(id, x, y, z, state = {}, nbt) {
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
}
for (let x = 0; x <= 7; x++) {
  for (const z of [0, 2]) put('glass', x, 2, z)
  if (x !== 5) put('smooth_stone', x, 1, 1)
}
for (const x of [0, 7]) put('glass', x, 2, 1)
put('water', 1, 2, 1, { level: '0' })
put('redstone_wire', 2, 2, 1, {
  power: '0',
  west: 'side',
  east: 'side',
  north: 'none',
  south: 'none',
})
put('repeater', 3, 2, 1, { facing: 'west', powered: 'false', delay: '1', locked: 'false' })
put('comparator', 4, 2, 1, { facing: 'west', powered: 'false', mode: 'compare' })
put('hopper', 5, 1, 1, { facing: 'down', enabled: 'true' }, { id: 'minecraft:hopper', Items: [] })
put('barrel', 5, 0, 1, { facing: 'up', open: 'false' }, { id: 'minecraft:barrel', Items: [] })
put('stone_pressure_plate', 6, 2, 1, { powered: 'false' })
for (const z of [4, 6]) {
  for (let x = 1; x <= 6; x++) put('smooth_stone', x, 1, z)
  put('lever', 1, 2, z, { facing: 'east', face: 'floor', powered: 'false' })
  put('piston', 2, 2, z, { facing: 'east', extended: 'false' })
}
put('redstone_torch', 3, 2, 4, { lit: 'true' })
put('stone', 3, 2, 6)
put('rail', 3, 3, 6, { shape: 'east_west', waterlogged: 'false' })
const file = fixture({ parts, max: [7, 3, 6], name: 'Break-Recover' })
const s = await Lens.from(file.buffer, { name: file.name, waterFlow: true, seed: 0 })
s.step(1)
s.at(1, 2, 4).toggle()
s.step(7)
s.at(1, 2, 6).toggle()
s.step(92)
assert.equal(s.find('rail').length, 0)
assert.equal(s.find('redstone_torch').length, 0)
assert.equal(s.find('stone_pressure_plate').length, 1)
const { record } = await decodeRecording(await s.serialize())
const bytes = await encodeRecording(file.name, file.buffer, { ...record, tick: 0, speed: 5 })
const check = await Lens.from(bytes)
check.step(100)
assert.deepEqual(s.entities(), check.entities())
const collected = ['minecraft:comparator', 'minecraft:redstone']
assert.deepEqual(
  check.at(5, 0, 1).inventory.map((i) => i.id),
  collected,
)
assert.deepEqual(s.at(5, 0, 1).inventory, check.at(5, 0, 1).inventory)
console.log('PASS Break-Recover replay, 3 remaining drops and 2 collected items')
writeFileSync('dist/Break-Recover.lens', bytes)
writeFileSync('dist/Break-Recover.litematic', file.buffer)
