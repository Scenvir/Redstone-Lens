import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { rules } from '../src/compatibility.ts'
import { Circuit } from '../src/simulator.ts'
import { fireproof } from '../src/item-lava.ts'
import { mechanics } from '../src/vanilla.ts'

const cases = [
  [8.5, 0.5, 0, 0],
  [8.5, 1.25, 0, -0.2],
  [7.5, 0.25, 0.7, 0],
  [7.5, 0.25, 1.1, 0],
  [8.5, 0.9, 0, 0],
  [8.5, 0.05, 0, 0],
  [8.5, 0.5, 0.05, 0],
  [7.5, 0.25, 2, 0],
  [8.5, 0.25, 2, 0],
  [7.5, 1.5, 2, -0.8],
  [9.5, 0.25, -2, 0],
  [7.5, 2.5, 2, -1.6],
  [7.5, 0.5, 2, 0.6],
  [8.95, 0.5, 0.25, 0],
  [7.5, 1, 2, 0],
]
for (const [name, version] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const rows = readFileSync(
    new URL('./vanilla-drops/' + name + '-lava.tsv', import.meta.url),
    'utf8',
  )
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(' '))
  test(name + ' all registered default fireproof item stacks', () => {
    assert.deepEqual(
      mechanics(version).fireproof,
      new Set(rows.filter(([k]) => k === 'immune').map(([, id]) => id)),
    )
  })
  for (const [i, [x, y, dx, dy]] of cases.entries()) {
    test(name + ' item in lava, scenario ' + i, () => {
      const cells = [{ id: 'lava', pos: [8, 0, 8], state: { level: '0' } }]
      for (let a = 6; a <= 10; a++)
        for (let z = 6; z <= 10; z++) cells.push({ id: 'stone', pos: [a, -1, z], state: {} })
      const id = i === 6 ? 'minecraft:netherite_ingot' : 'minecraft:white_carpet'
      const sim = new Circuit(
        cells,
        [
          {
            id: 'item',
            index: 0,
            small: false,
            gravity: true,
            pos: [x, y, 8.5],
            velocity: [dx, dy, 0],
            item: { slot: 0, id, count: 1, data: { id, count: 1 } },
          },
        ],
        rules(version, 'auto'),
      )
      const trace = rows.filter(([k]) => Number(k) === i)
      assert.ok(trace.length >= 2)
      for (const [, t, gone, ...values] of trace) {
        sim.step()
        assert.equal(sim.tick, Number(t))
        const b = sim.entityReadings()[0]
        assert.equal(!b, gone === 'true', 'removed at tick ' + t)
        if (!b) continue
        const actual = [b.pos[0], b.pos[1], b.velocity[0], b.velocity[1]]
        for (let k = 0; k < 4; k++)
          assert.ok(
            Math.abs(actual[k] - Number(values[k])) < 1e-10,
            t + ' ' + actual + ' != ' + values,
          )
      }
    })
  }
}
test('component overrides are applied before default fire immunity', () => {
  const proof = (id, components) => fireproof({ id, data: { components } }, mechanics())
  assert.equal(
    proof('minecraft:white_carpet', {
      'minecraft:damage_resistant': { types: '#minecraft:is_fire' },
    }),
    true,
  )
  assert.equal(proof('minecraft:netherite_ingot', { '!minecraft:damage_resistant': {} }), false)
})
