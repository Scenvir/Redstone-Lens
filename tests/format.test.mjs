import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import {
  decode,
  diff,
  parseNBT,
  indexAt,
  inventory,
  fromTree,
  signLines,
  inflate,
  csvId,
} from '../src/litematic.ts'

function packed(ids, bits) {
  const bytes = new DataView(new ArrayBuffer(Math.ceil((ids.length * bits) / 64) * 8))
  const word = ids.reduce((n, j, i) => n | (BigInt(j) << BigInt(i * bits)), 0n)
  for (let i = 0; i < bytes.byteLength; i += 8) bytes.setBigUint64(i, word >> BigInt(i * 8))
  return bytes
}
function region() {
  return {
    Position: { x: 1, y: 0, z: 0 },
    Size: { x: -2, y: 1, z: 1 },
    BlockStates: packed([1, 0], 2),
    BlockStatePalette: [
      { Name: 'minecraft:air' },
      { Name: 'minecraft:dropper', Properties: { facing: 'up' } },
    ],
    TileEntities: [{ x: 0, y: 0, z: 0, Items: [{ Slot: 4, id: 'minecraft:diamond', count: 8 }] }],
    Entities: [{ id: 'minecraft:armor_stand', Pos: [-0.5, 1, 0.5] }],
  }
}
test('crosses long and word boundaries', () => {
  for (let n = 2; n <= 16; n++) {
    const ids = Array.from({ length: 411 }, (_, i) => (i * 317 + 9) % 2 ** n)
    const v = packed(ids, n)
    ids.forEach((a, i) => assert.equal(indexAt(v, n, i), a))
  }
})
test('signed sizes, multiple regions, block entity and entity origins', () => {
  const a = region(),
    b = region()
  b.Position.x = -16
  const s = fromTree({ Regions: { a, b } }, 'test')
  assert.deepEqual(s.min, [-17, 0, 0])
  assert.deepEqual(s.max, [1, 0, 0])
  assert.deepEqual(s.parts[0].pos, [0, 0, 0])
  assert.deepEqual(s.parts[3].pos, [-16.5, 1, 0.5])
  assert.equal(s.parts[0].items[0].slot, 4)
  assert.equal(s.parts[0].items[0].count, 8)
})
test('legacy and modern inventory and sign text', () => {
  assert.equal(inventory({ Items: [{ Slot: 8, id: 'a', Count: 14 }] })[0].count, 14)
  assert.deepEqual(signLines({ Text1: '{"text":"ok"}' }), ['ok', '', '', ''])
  assert.deepEqual(
    signLines({ back_text: { messages: [{ text: 'a', extra: [{ text: 'bc' }] }] } }, true),
    ['abc'],
  )
})
test('reports changed state, inventory, added and removed blocks', () => {
  const scene = (r) => fromTree({ Regions: { one: r } }, 'fixture')
  const a = scene(region()),
    r = region()
  r.TileEntities[0].Items[0].count = 7
  assert.equal(diff(a, scene(r)).changed.length, 1)
  const b = region()
  b.BlockStatePalette[1].Properties.facing = 'west'
  assert.equal(diff(a, scene(b)).changed.length, 1)
  b.Position.x += 2
  const result = diff(a, scene(b))
  assert.equal(result.added.length, 1)
  assert.equal(result.removed.length, 1)
})
test('bounded handling of malformed data and invisible lights', () => {
  const r = region()
  r.BlockStatePalette.push({ Name: 'minecraft:light' })
  r.BlockStates = packed([1, 2], 2)
  assert.equal(fromTree({ Regions: { r } }, 'test').lights, 1)
  assert.throws(() => decode(Uint8Array.of(0), 'bad'))
  assert.throws(() => parseNBT(Uint8Array.of(10, 0, 0, 9, 0, 0, 1, 127, 255, 255, 255)))
  assert.throws(() =>
    fromTree({ Regions: { r: { ...r, BlockStates: new DataView(new ArrayBuffer(0)) } } }, 'test'),
  )
  assert.throws(() => fromTree({ Regions: { r: { ...r, Size: { x: 999999999, y: 2, z: 3 } } } }, 'test'))
})
test('gzip compressed big endian NBT', () => {
  assert.equal(parseNBT(inflate(gzipSync(Buffer.from([10, 0, 0, 3, 0, 1, 120, 0, 0, 1, 2, 0])))).x, 258)
})

test('Java modified UTF-8 and standard UTF-8 both preserve supplementary characters', () => {
  const text = (bytes) => parseNBT(Uint8Array.of(10, 0, 0, 8, 0, 1, 120, 0, bytes.length, ...bytes, 0)).x
  assert.equal(text([65, 0xc0, 0x80, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80, 66]), 'A\0😀B')
  assert.equal(text(new TextEncoder().encode('仓库😀')), '仓库😀')
})

test('spreadsheet export quotes IDs and guards formula prefixes after whitespace', () => {
  assert.equal(csvId('minecraft:stone'), '"minecraft:stone"')
  assert.equal(csvId('a,"b"'), '"a,""b"""')
  for (const id of ['=1', '  +1', '\t@a', '\r\n-2']) assert(csvId(id).startsWith('"\''))
})

test('reject malformed state and entity item types before rendering', () => {
  const r = region()
  r.BlockStatePalette[1].Properties.facing = {}
  assert.throws(() => fromTree({ Regions: { r } }, 'test'), /状态/)
  const other = region()
  other.Entities[0].Item = { id: {} }
  assert.throws(() => fromTree({ Regions: { other } }, 'test'), /物品/)
})
