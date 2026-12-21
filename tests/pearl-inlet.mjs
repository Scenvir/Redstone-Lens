// Optional local test, the user's original schematic stays outside the repository.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Lens } from '../dist/lens.mjs'
import { decode } from '../src/litematic.ts'
import { exportSchematic } from '../src/schematic.ts'
import { encodeRecording, decodeRecording } from '../src/recording.ts'

const source = readFileSync(process.argv[2])
const name = 'QQDT1794-Inlet.litematic'
const base = decode(source, name)
assert.equal(
  base.parts.some((p) => p.kind === 'entity'),
  false,
)
const op = {
  entity: 'add',
  id: 'minecraft:ender_pearl',
  pos: [35.5, 9.5, 39.5],
  motion: [0, 0, 0],
  rotation: [0, 0],
}
const copy = exportSchematic({ base, past: [op], future: [] }, source)
const s = await Lens.from(copy, { name, explosions: true, seed: 0, noDrops: true })
const plate = s.at(35, 7, 39)
assert.equal(plate.id, 'oak_pressure_plate')
assert.equal(s.at(35, 8, 39).id, 'powder_snow')
assert.equal(s.at(35, 6, 39).id, 'end_rod')
s.probe(plate)
let peak = 0
for (let t = 1; t <= 250; t++) {
  s.step()
  if (t <= 33) assert.equal(plate.power, t >= 13 && t < 33 ? 15 : 0, 'plate gt ' + t)
  if (t === 13) {
    assert.equal(s.entities()[0].pearl.hitTick, t)
    assert.deepEqual(s.entities()[0].pearl.hitBlock, [35, 6, 39])
  }
  peak = Math.max(peak, s.entities().filter((e) => e.fuse !== undefined).length)
}
const { record } = await decodeRecording(await s.serialize())
const bytes = await encodeRecording(name, copy, { ...record, tick: 12, speed: 5, scopeOpen: false })
const replay = await Lens.from(bytes)
assert.equal(replay.tick, 12)
replay.step()
assert.equal(replay.at(35, 7, 39).power, 15)
replay.step(237)
assert.deepEqual(s.entities(), replay.entities())
assert.deepEqual(s.info().blasts, replay.info().blasts)
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/QQDT1794-Inlet.lens', bytes)
console.log(
  'PASS test pearl hits end rod, plate 13-32 gt, peak TNT',
  peak,
  'blasts by 250 gt',
  s.info().blasts?.count ?? 0,
)
