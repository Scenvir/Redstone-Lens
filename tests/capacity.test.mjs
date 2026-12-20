import assert from 'node:assert/strict'
import test from 'node:test'
import { fromTree } from '../src/litematic.ts'
import { edited } from '../src/editing.ts'
import { requireEditingSize, requireSimulationSize, previewFaces } from '../src/limits.ts'
function tree(count, entities = 0) {
  const data = new Uint8Array(Math.ceil(count / 32) * 8).fill(0x55)
  return {
    Regions: {
      a: {
        Size: { x: count, y: 1, z: 1 },
        Position: { x: 0, y: 0, z: 0 },
        BlockStatePalette: [{ Name: 'minecraft:air' }, { Name: 'minecraft:stone' }],
        BlockStates: new DataView(data.buffer),
        Entities: Array(entities).fill({ Pos: [0, 0, 0], id: 'minecraft:minecart' }),
      },
    },
  }
}
test('preview and simulation include entities in the 200000 part budget', () => {
  requireSimulationSize(200000)
  assert.throws(() => requireSimulationSize(200001), /20 万/)
  assert.equal(fromTree(tree(199999, 1), 'edge').parts.length, 200000)
  assert.throws(() => fromTree(tree(200001), 'excess'), /20 万/)
  assert.throws(() => fromTree(tree(200000, 1), 'excess'), /20 万/)
  assert.equal(previewFaces, 1600000)
})
test('active model guard applies before edits and after expansion', () => {
  requireEditingSize(200000)
  assert.throws(() => requireEditingSize(200001), /20 万/)
  const data = fromTree(tree(200000), 'edge')
  assert.equal(edited(data, []), data)
  assert.throws(
    () => edited(data, [{ pos: [-1, 0, 0], block: { id: 'minecraft:stone', state: {} } }]),
    /20 万/,
  )
  assert.throws(() => edited({ ...data, parts: [...data.parts, data.parts[0]] }, []), /20 万/)
})
