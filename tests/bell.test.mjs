import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Circuit } from '../src/simulator.ts'
import { rules } from '../src/compatibility.ts'

const bell = (powered) => ({
  id: 'bell',
  pos: [0, 0, 0],
  state: { attachment: 'ceiling', facing: 'north', powered: String(powered) },
})

for (const [version, dataVersion] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  test(version + ' bell wakes a QC piston on both edges without powering a lamp', () => {
    const rows = readFileSync(
      new URL('./vanilla-pearl/' + version + '-bell.tsv', import.meta.url),
      'utf8',
    )
      .trim()
      .split(/\r?\n/)
    for (const mode of ['bell', 'air']) {
      const cells = [
        {
          id: 'lever',
          pos: [1, 2, 0],
          state: { face: 'floor', facing: 'north', powered: 'false' },
        },
        {
          id: 'redstone_wire',
          pos: [0, 2, 0],
          state: {
            north: 'side',
            south: 'side',
            east: 'side',
            west: 'side',
            power: '0',
          },
        },
        { id: 'sticky_piston', pos: [-1, 0, 0], state: { facing: 'up', extended: 'false' } },
        { id: 'observer', pos: [0, 0, 1], state: { facing: 'north', powered: 'false' } },
        { id: 'redstone_lamp', pos: [0, 0, -1], state: { lit: 'false' } },
        { id: 'stone', pos: [0, 1, 0], state: {} },
        { id: 'stone', pos: [1, 1, 0], state: {} },
      ]
      if (mode === 'bell') cells.push(bell(false))
      const s = new Circuit(cells, [], rules(dataVersion, 'auto'))
      const actual = []
      for (let t = -1; t <= 15; t++) {
        if (t > 0) s.step()
        if (t === 0 || t === 8) s.input(0, 'toggle')
        const powered = (i) => s.power[i] === 15
        actual.push(
          [
            mode,
            t,
            s.power[1],
            mode === 'bell' && powered(7),
            powered(2),
            powered(3),
            powered(4),
          ].join(' '),
        )
      }
      assert.deepEqual(
        actual,
        rows.filter((r) => r.startsWith(mode + ' ')),
      )
    }
  })
}

test('bell preserves a saved latch until notified and full updates resample it', () => {
  for (const saved of [false, true]) {
    const cells = [bell(saved)]
    if (!saved) cells.push({ id: 'redstone_block', pos: [1, 0, 0], state: {} })
    const s = new Circuit(cells)
    s.step(3)
    assert.equal(s.power[0], saved ? 15 : 0)
    s.input(0, 'update')
    assert.equal(s.cells[0].state.powered, String(!saved))
    const full = new Circuit(cells, [], { refreshOnLoad: true })
    assert.equal(full.power[0], saved ? 0 : 15)
  }
})
