// Original two-region teaching example. It has two duplicated cells but
// ten overlapping floor positions. The wire works across the seam.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { decode, parseNBT, inflate } from '../src/litematic.ts'
import { createSchematic, packIndex, exportSchematic } from '../src/schematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'
import { edited, overlappingBlocks } from '../src/editing.ts'
import { simulationParts, describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'
import { Circuit } from '../src/simulator.ts'
import { lensVersion } from '../src/recording.ts'

const size = [6, 3, 5]
const raw = createSchematic({
  name: '两座平台与一个箱子',
  author: 'Redstone Lens',
  version: 4189,
  size,
})
const tree = parseNBT(inflate(raw), true)
function platform(right) {
  const offset = right ? 4 : 0
  const palette = [{ Name: 'minecraft:air' }]
  const BlockStates = new DataView(new ArrayBuffer(Math.ceil((90 * 3) / 64) * 8))
  const add = (name, props) => {
    const entry = { Name: 'minecraft:' + name }
    if (props) entry.Properties = props
    palette.push(entry)
    return (x, y, z) => packIndex(BlockStates, 3, x - offset + 6 * (z + 5 * y), palette.length - 1)
  }
  const floor = add(right ? 'orange_concrete' : 'light_blue_concrete')
  const trace = add('redstone_wire', {
    north: 'none',
    south: 'none',
    west: 'side',
    east: 'side',
    power: '0',
  })
  for (let x = right ? 5 : 0; x < (right ? 10 : 5); x++) for (let z = 0; z < 5; z++) floor(x, 0, z)
  for (let x = right ? 5 : 2; x <= (right ? 7 : 4); x++) trace(x, 1, 2)
  if (right) add('redstone_lamp', { lit: 'false' })(8, 1, 2)
  else add('lever', { face: 'floor', facing: 'east', powered: 'false' })(1, 1, 2)
  add('gray_stained_glass')(4, 1, 0)
  add('chest', { type: 'single', facing: 'south', waterlogged: 'false' })(5, 1, 4)
  return {
    ...tree.Regions.Region,
    Position: { x: right ? 9 : 0, y: 0, z: 0 },
    Size: { x: right ? -6 : 6, y: 3, z: 5 },
    BlockStates,
    BlockStatePalette: palette,
    TileEntities: [
      {
        x: 5 - offset,
        y: 1,
        z: 4,
        id: 'minecraft:chest',
        Items: [{ Slot: 0, id: 'minecraft:diamond', count: right ? 9 : 4 }],
      },
    ],
  }
}
const names = ['A · 浅蓝平台', 'B · 橙色平台']
tree.Regions = Object.fromEntries(names.map((name, i) => [name, platform(i === 1)]))
Object.assign(tree.Metadata, {
  Description: '单独查看两个分区，合并相同的玻璃，再选择箱子库存。',
  RegionCount: 2,
  TotalBlocks: 62,
  TotalVolume: 180,
  EnclosingSize: { x: 10, y: 3, z: 5 },
  TimeCreated: Date.UTC(2026, 11, 20),
  TimeModified: Date.UTC(2026, 11, 20),
})
export const demoName = 'Regions-' + lensVersion + '.litematic'
export const demoBytes = Buffer.from(writeNBT(tree))
const base = decode(demoBytes, demoName)
assert.equal(base.parts.length, 62)
assert.equal(overlappingBlocks(base.parts).size, 2)
assert.throws(() => simulationParts(base), /冲突/)
for (const [i, keep] of names.entries()) {
  const past = [{ op: 'deduplicate' }, { op: 'resolve', pos: [5, 1, 4], keep }]
  const reopened = decode(exportSchematic({ base, past, future: [] }, demoBytes), demoName)
  for (const scene of [edited(base, past), reopened]) {
    const parts = simulationParts(scene)
    assert.equal(parts.length, 60)
    assert.equal(parts.find((p) => p.id.endsWith('chest')).items[0].count, i ? 9 : 4)
    const sim = new Circuit(describeCircuit(parts, network(parts)).cells)
    const lever = sim.cells.findIndex((c) => c.id === 'lever')
    const lamp = sim.cells.find((c) => c.id === 'redstone_lamp')
    assert.equal(lamp.state.lit, 'false')
    sim.input(lever, 'toggle')
    sim.step()
    assert.equal(lamp.state.lit, 'true')
    sim.input(lever, 'toggle')
    for (let j = 0; j < 5; j++) sim.step()
    assert.equal(lamp.state.lit, 'false')
  }
}
writeFileSync('test-output/' + demoName, demoBytes)
console.log('PASS', demoName, 'two inventories and cross-region lamp')
