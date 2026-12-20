import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from '../src/catalog.ts'
import {
  categories,
  creativeEntries,
  filterEntries,
  used,
  savedIds,
  toggleFavorite,
} from '../src/creative.ts'
import { sensitivityPercent } from '../src/flight.ts'
import { names } from '../src/models.ts'
import { simple } from '../src/litematic.ts'
const label = (id) => names[simple(id)] ?? id

test('creative catalog offers block brushes separately from inventory-only items', () => {
  const library = catalog([
    { kind: 'block', id: 'minecraft:crafter', state: {}, items: [{ id: 'minecraft:paper' }] },
  ])
  const entries = creativeEntries(library)
  const search = (t, q = '') => filterEntries(entries, t, q, label, [], [])
  const ids = (t) => search(t).map((e) => simple(e.id))
  assert.equal(new Set(ids('全部')).size, entries.length)
  for (const t of categories.slice(4)) assert.ok(search(t).length, t)
  assert.equal(search('全部', '红石粉')[0].brush.id, 'minecraft:redstone_wire')
  assert.equal(search('全部', 'minecraft:glass')[0].id, 'minecraft:glass')
  assert.equal(search('工具', '钻石镐')[0].brush, undefined)
  assert.equal(search('本投影', 'paper')[0].brush, undefined)
  assert.equal(search('本投影', 'crafter')[0].note, '部分配方')
  assert.ok(ids('实体').includes('hopper_minecart'))
  assert.ok(ids('运输').includes('hopper_minecart'))
  assert.ok(!ids('全部').includes('redstone'))
  assert.ok(!ids('全部').includes('water_bucket'))
})
test('favorites and recent entries retain ID order, deduplicate, hide missing items and work with storage disabled', () => {
  const entries = creativeEntries(catalog([]))
  const a = 'minecraft:paper',
    b = 'minecraft:stone'
  toggleFavorite(a)
  toggleFavorite('minecraft:unknown_version')
  const filtered = filterEntries(entries, '收藏', '', label, savedIds('favorites'), [])
  assert.deepEqual(
    filtered.map((e) => e.id),
    [a],
  )
  assert.ok(!toggleFavorite(a).includes(a))
  for (let i = 0; i < 40; i++) used('minecraft:thing_' + i)
  used(a)
  used(b)
  used(a)
  assert.equal(savedIds('recent').length, 32)
  assert.deepEqual(
    filterEntries(entries, '最近使用', '', label, [], savedIds('recent')).map((e) => e.id),
    [a, b],
  )
})
test('only available sensitivity settings are restored', () => {
  for (const n of [0, -1, Infinity, '200', undefined, NaN, 999])
    assert.equal(sensitivityPercent(n), 100)
  assert.equal(sensitivityPercent(50), 50)
})
