import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { decode } from '../../src/litematic.ts'
import { fixture } from '../fixtures.mjs'
import { Lens } from '../../dist/lens.mjs'

const root = new URL('../../test-output/sand/', import.meta.url)
const { parts, max } = decode(
  readFileSync(new URL('../../dist/Sand-Cannon.litematic', import.meta.url)),
)
const second = parts.find((p) => p.pos.join() === '4,1,4')
assert.equal(second?.id, 'minecraft:water')
if (process.argv.includes('--plan')) {
  mkdirSync(root, { recursive: true })
  const cells = parts.map(({ pos, id, state }) => {
    const props = Object.entries(state).map(([key, v]) => key + '=' + v)
    return { pos, spec: id + (props.length ? '[' + props + ']' : '') }
  })
  writeFileSync(new URL('plan.json', root), JSON.stringify(cells))
  process.exit(0)
}

const report = []
for (const [label, version] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const rows = readFileSync(new URL(label + '-sand.tsv', root), 'utf8')
    .trim()
    .split(/\r?\n/)
  assert.equal(rows.length, 216)
  for (const k of [0, 1]) {
    const file = fixture({
      name: 'Sand-Cannon',
      version,
      max,
      parts: k === 1 ? parts : parts.filter((p) => p !== second),
    })
    const s = await Lens.from(file.buffer, {
      name: file.name,
      waterFlow: true,
      explosions: true,
      seed: 0,
    })
    assert.equal(s.info().dataVersion, version)
    let maxError = 0,
      readings = 0
    for (let t = 1; t <= 108; t++) {
      if (t === 1) s.at(3, 1, 2).toggle()
      if (t === 29) s.at(5, 2, 3).toggle()
      if (t === 65) s.at(2, 6, 5).toggle()
      s.step()
      const tag = [label, k + 1 + ' source(s)', t + ' gt'].join(' ')
      const [header, ...entities] = rows[(t - 1) * 2 + k].split('\t')
      const water = s.find('water').find((b) => b.pos.join() === '3,1,4')
      const landed = s.find('sand').some((b) => b.pos.join() === '6,1,7')
      assert.deepEqual(
        [k, t, Number(water?.state.level ?? -1), +landed, s.info().blasts?.destroyed ?? 0],
        header.split(' ').map(Number),
        tag,
      )
      const bodies = s.entities().filter((b) => b.block || b.fuse)
      assert.equal(bodies.length, entities.length, tag)
      for (const row of entities) {
        const [fuse, ...values] = row.split(' ').map(Number)
        const b = bodies.find((b) => (fuse === -1 ? b.block === 'sand' : b.fuse === fuse))
        assert.ok(b, tag + ' fuse ' + fuse)
        const actual = [...b.pos, ...b.velocity]
        for (const [i, value] of values.entries()) {
          const error = Math.abs(actual[i] - value)
          assert.ok(
            error < 1e-10,
            tag + ' ' + fuse + ' component ' + i + ' ' + actual[i] + ' vs ' + value,
          )
          maxError = Math.max(maxError, error)
        }
        readings++
      }
    }
    assert.equal(s.info().blasts.count, 2)
    report.push({
      label,
      sources: k + 1,
      readings,
      maxError,
      broken: s.info().blasts.destroyed,
    })
  }
}
console.table(report)
writeFileSync(new URL('comparison.json', root), JSON.stringify(report, null, 2) + '\n')
