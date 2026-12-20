import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { decode, parseNBT, inflate, tagTypes } from '../src/litematic.ts'
import { exportSchematic } from '../src/schematic.ts'
import { editingParts } from '../src/limits.ts'

const dir = process.argv[2]
if (!dir) throw Error('Pass the local folder of test .litematic files')
let checked = 0,
  readonly = 0,
  parts = 0,
  stacks = 0
for (const name of fs
  .readdirSync(dir, { recursive: true })
  .filter((v) => v.endsWith('.litematic'))) {
  const input = fs.readFileSync(path.join(dir, name))
  const base = decode(input, name)
  assert.deepEqual(Buffer.from(exportSchematic({ base, past: [], future: [] }, input)), input)
  if (base.parts.length > editingParts) {
    readonly++
    continue
  }
  const n = base.parts.findIndex((p) => p.kind === 'block' && !p.nbt)
  assert.ok(n >= 0)
  const old = base.parts[n],
    block = { id: old.id === 'minecraft:stone' ? 'minecraft:glass' : 'minecraft:stone', state: {} }
  const output = exportSchematic({ base, past: [{ pos: old.pos, block }], future: [] }, input)
  const scene = decode(output, name)
  assert.equal(scene.version, base.version)
  assert.equal(scene.author, base.author)
  assert.equal(scene.regions, base.regions)
  assert.equal(scene.lights, base.lights)
  assert.deepEqual(scene.min, base.min)
  assert.deepEqual(scene.max, base.max)
  assert.equal(scene.parts.length, base.parts.length)
  for (const [i, p] of scene.parts.entries()) {
    const src = base.parts[i]
    if (i === n) {
      assert.equal(p.id, block.id)
      assert.deepEqual(p.pos, old.pos)
    } else assert.deepEqual(p, src, name + ' ' + i)
    stacks += p.items.length
  }
  const a = parseNBT(inflate(input), true),
    b = parseNBT(inflate(output), true)
  for (const [key, region] of Object.entries(a.Regions)) {
    const out = b.Regions[key]
    for (const prop of ['Size', 'Position', 'PendingFluidTicks', 'PendingBlockTicks'])
      assert.deepEqual(out[prop], region[prop])
    for (const key of ['TileEntities', 'Entities']) {
      assert.equal(Object.hasOwn(out, key), Object.hasOwn(region, key))
      assert.equal(out[key]?.[tagTypes], region[key]?.[tagTypes])
    }
    const sort = (tags) => [...(tags ?? [])].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x)
    assert.deepEqual(sort(out.TileEntities), sort(region.TileEntities))
    assert.deepEqual(out.Entities, region.Entities)
  }
  parts += base.parts.length
  checked++
  console.log('PASS', name, scene.parts.length)
}
console.log({ checked, readonly, parts, stacks })
