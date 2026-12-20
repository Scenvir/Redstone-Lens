import test from 'node:test'
import assert from 'node:assert/strict'
import { network, routes, capacity, output, measure, nested } from '../src/inspection.ts'
import { boxes, isStorage } from '../src/models.ts'
import { inventory } from '../src/litematic.ts'
const item = (id, count, Slot = 0) => ({ id: 'minecraft:' + id, count, Slot })
function block(id, pos = [0, 0, 0], state = {}, items = []) {
  const nbt = { Items: items }
  return { id: 'minecraft:' + id, pos, kind: 'block', state, nbt, region: 'test', items: inventory(nbt) }
}
test('container signals, component overrides, empty and missing inventory', () => {
  const p = block('dropper', undefined, {}, [item('redstone', 63)])
  assert.equal(measure(p).signal, 2)
  assert.equal(measure(p).size, 9)
  assert.equal(measure(block('hopper')).signal, 0)
  assert.equal(measure({ ...block('hopper'), nbt: undefined }).signal, undefined)
  assert.equal(measure(block('hopper', undefined, {}, [item('ender_pearl', 16)])).signal, 3)
  assert.equal(capacity({ id: 'minecraft:iron_pickaxe', data: {} }), 1)
  assert.equal(
    capacity({ id: 'minecraft:paper', data: { components: { 'minecraft:max_stack_size': 16 } } }),
    16,
  )
  const c = block('crafter', undefined, {}, [item('paper', 1)])
  c.nbt.disabled_slots = new Int32Array([3, 4, 5])
  assert.equal(measure(c).signal, 4)
  assert(!isStorage({ id: 'minecraft:tnt_minecart', items: [] }))
})
test('paired chest puts Java ChestType.RIGHT first and excludes missing partner', () => {
  const a = block('chest', [1, 1, 1], { type: 'left', facing: 'north' }, [item('gold_ingot', 3)])
  const b = block('chest', [2, 1, 1], { type: 'right', facing: 'north' }, [item('paper', 5, 20)])
  const graph = network([a, b])
  assert.equal(graph.pairs.get(a), b)
  assert.equal(graph.pairs.get(b), a)
  const m = measure(b, a)
  assert.deepEqual(
    m.items.map((i) => i.slot),
    [20, 27],
  )
  assert.deepEqual(measure(a, b).items, m.items)
  assert.equal(m.size, 54)
  assert.equal(m.signal, 1)
  assert.equal(measure(a).signal, undefined)
})
test('static hopper pull and dropper push do not include unrelated blocks', () => {
  const a = block('chest', [0, 1, 0])
  const b = block('hopper', [0, 0, 0], { facing: 'west' })
  const c = block('dropper', [-1, 0, 0], { facing: 'south' })
  const d = block('chest', [-1, 0, 1])
  const g = network([a, b, c, d, block('dropper', [9, 0, 0], { facing: 'up' })])
  assert.deepEqual(routes(g, b), new Set([a, b, c, d]))
  assert.deepEqual([...g.inputs.get(b)], [a])
  assert.equal(output(block('repeater', undefined, { facing: 'south' })), 'north')
  assert.equal(output(block('observer', undefined, { facing: 'up' })), 'down')
  assert.equal(output(b), 'west')
})
test('nested storage, legacy and component formats', () => {
  const shulker = item('red_shulker_box', 1)
  shulker.components = { 'minecraft:container': [{ slot: 21, item: item('diamond', 5) }] }
  assert.equal(nested(inventory({ Items: [shulker] })[0])[0].slot, 21)
  assert.equal(nested({ data: { tag: { BlockEntityTag: { Items: [item('paper', 3)] } } } })[0].count, 3)
})
test('fallback shapes distinguish hopper spouts, piston extension and comparator modes', () => {
  const shape = (id, s) => boxes(block(id, undefined, s))
  assert.notDeepEqual(shape('hopper', { facing: 'down' }), shape('hopper', { facing: 'west' }))
  assert.notDeepEqual(shape('piston', { extended: 'true' }), shape('piston', { extended: 'false' }))
  assert.notDeepEqual(
    shape('comparator', { mode: 'compare' }),
    shape('comparator', { mode: 'subtract' }),
  )
})
