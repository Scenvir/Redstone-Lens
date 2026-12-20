// Same geometry and input on both sides. Only the throwable rule changes.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { bodySpecs } from '../src/motion.ts'
import { traceTick } from '../src/micro-replay.ts'
import { rules } from '../src/compatibility.ts'
import { encodeRecording, lensVersion } from '../src/recording.ts'

const parts = []
const block = (id, x, y, z, state = {}, nbt) =>
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
const body = (id, x, y, z, speed = 0, nbt = {}) =>
  parts.push({
    kind: 'entity',
    id: 'minecraft:' + id,
    pos: [x, y, z],
    nbt: { Motion: [speed, 0, 0], ...nbt },
  })
const gold = (x, z, speed = 0) =>
  body('item', x, speed ? 1.15 : 1, z, speed, { Item: { id: 'minecraft:gold_ingot', count: 1 } })
for (const [lane, offset] of [0, 0.26, 0.54, 0.56, 0.75].entries()) {
  const z = 1 + lane * 3
  for (let x = 0; x <= 9; x++) block('light_blue_concrete', x, 0, z)
  body('armor_stand', 4.5, 1, z + 0.5)
  body('snowball', 2.5, 2, z + 0.5 + offset, 1.2)
  for (const dz of [0, 1]) for (const y of [1, 2]) block('light_gray_concrete', 9, y, z + dz)
}
for (const z of [1, 4]) {
  for (let x = 12; x <= 17; x++) block('orange_concrete', x, 0, z)
  block('rail', 14, 1, z, { shape: 'east_west', waterlogged: 'false' })
  const cart = () => body('hopper_minecart', 14.5, 1.0625, z + 0.5, 0, { Items: [], Enabled: 1 })
  if (z === 1) cart()
  gold(15.54, z + 0.5, -0.36)
  if (z === 4) cart()
}
block('orange_concrete', 14, 0, 7)
for (const x of [14.4, 14.6]) gold(x, 7.5)
// Test a supported lever, a side conductor and the observer's output through air.
const hopper = (x, y) =>
  block('hopper', x, y, 12, { facing: 'down', enabled: 'true' }, { Items: [] })
block('lever', 14, 3, 12, { face: 'floor', facing: 'east', powered: 'false' })
block('stone', 14, 2, 12)
block('stone', 15, 3, 12)
hopper(16, 3)
block('redstone_block', 17, 3, 12)
hopper(14, 1)
block('observer', 14, 4, 12, { facing: 'down', powered: 'false' })
hopper(14, 6)
block('redstone_block', 15, 6, 12)
const f = fixture({ parts, name: '实体命中与邻居更新', max: [17, 6, 14] })
const scene = decode(f.buffer, f.name)
const { cells } = describeCircuit(scene.parts, network(scene.parts))
const bodies = bodySpecs(scene.parts.filter((p) => p.kind === 'entity'))
const at = (x, y) => cells.findIndex((c) => c.pos.join() === [x, y, 12].join())
const probes = [
  [14, 3],
  [14, 4],
  [14, 1],
  [16, 3],
  [14, 6],
].map(([x, y], slot) => ({ slot, index: at(x, y), trigger: 'off', target: 0 }))
for (const [version, throwChoice, lanes] of [
  ['1.21.4', '1.21.4', [1, 4, 7]],
  ['26.4', 'modern', [1]],
]) {
  const record = {
    tick: 2,
    end: 45,
    speed: 1,
    origin: [0, 0, 0],
    physics: true,
    transport: true,
    daylight: false,
    refreshOnLoad: false,
    throwChoice,
    initialChunks: {},
    scopeOpen: true,
    cursor: 2,
    actions: [{ type: 'input', tick: 0, index: at(14, 3), control: 'toggle', value: 0 }],
    probes,
  }
  const trace = (tick) =>
    traceTick({
      cells,
      bodies,
      actions: record.actions,
      options: { ...record, ...rules(scene.version, throwChoice) },
      tick,
      deep: true,
    }).events
  const t0 = trace(0),
    t2 = trace(2)
  assert.ok(t0.some((e) => e.index === at(14, 1) && e.detail.includes('漏斗锁定')))
  assert.ok(!t0.some((e) => e.index === at(16, 3) && e.detail.includes('漏斗锁定')))
  assert.ok(t2.some((e) => e.index === at(14, 6) && e.kind === 'nc' && e.via?.join() === '14,5,12'))
  assert.deepEqual(
    t2.filter((e) => e.detail.includes('命中 armor_stand')).map((e) => Math.floor(e.from[2])),
    lanes,
  )
  for (const t of [1, 2])
    assert.equal(trace(t).filter((e) => e.phase === 'E' && e.detail.includes('吸入')).length, 1)
  assert.equal(trace(40).filter((e) => e.detail.includes('合并掉落物')).length, 1)
  const bytes = await encodeRecording(f.name, f.buffer, record)
  const file = 'EntityHits-' + version + '-' + lensVersion + '.lens'
  writeFileSync('test-output/' + file, bytes)
  console.log(file, lanes.length, 'hits at 2 gt')
}
