import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { javaPlan, setup, last, lines } from './machine.mjs'
import { channels, steps } from './channels.mjs'

const root = new URL('../../test-output/stone/', import.meta.url)
mkdirSync(root, { recursive: true })
const save = (name, bytes) => writeFileSync(new URL(name, root), bytes)
const read = (url) => readFileSync(url, 'utf8').trim().replaceAll('\r', '')
save('plan.json', JSON.stringify({ ...javaPlan(), channels, steps }))

if (process.argv.includes('--prepare')) process.exit(0)

const { Lens } = process.argv.includes('--built')
  ? await import('../../dist/lens.mjs')
  : await import('../../api/lens.mjs')
function median(values) {
  assert.equal(values.length, 17)
  const last8 = values.slice(-8).sort((a, b) => a - b)
  return (last8[3] + last8[4]) / 2
}
for (const [version, label] of [
  [4189, '1.21.4'],
  [5136, '26.4'],
]) {
  const name = 'Stone16.litematic'
  const { file, levers } = setup(version)
  const s = await Lens.from(file.buffer, { name, waterFlow: true, origin: [0, 128, 0] })
  const switches = levers.map((i) => s.byIndex(i))
  const flip = () => {
    for (const lever of switches) lever.toggle()
  }
  const reset = s.snapshot()
  const values = []
  for (let round = 0; round < 17; round++) {
    if (round) s.restore(reset)
    const start = performance.now()
    flip()
    s.step(4)
    flip()
    s.step(last - 4)
    values.push(performance.now() - start)
    assert.equal(s.tick, last)
    assert.equal(s.find('stone').length, 13 * lines)
    assert.equal(s.find('lava').length, lines)
  }
  save('Lens-' + label + '.json', JSON.stringify(values))
  let native
  if (process.argv.includes('--verify')) {
    for (const kind of ['trace', 'channels']) {
      const expected = kind === 'trace' ? 'trace.tsv' : label + '-channels.tsv'
      const actual = label + '-' + kind + '.tsv'
      assert.equal(read(new URL(actual, root)), read(new URL(expected, import.meta.url)))
    }
    const rows = read(new URL(label + '-timing.tsv', root)).split('\n')
    native = median(
      rows.map((row) => {
        const [, elapsed, count] = row.split(' ').map(Number)
        assert.equal(count, 13 * lines)
        return elapsed / 1e6
      }),
    )
  }
  console.log({
    label,
    gt: s.tick,
    stone: s.find('stone').length,
    LensMs: median(values),
    vanillaMs: native,
  })
  if (version === 5136) {
    save(name, file.buffer)
    const view = await Lens.from(await s.serialize(), { tick: 29 })
    assert.equal(view.at(6, 1, 1).id, 'water')
    view.probe(view.at(6, 0, 1))
    view.probe(view.at(5, 1, 1))
    const recording = await view.serialize()
    const check = await Lens.from(recording)
    assert.equal(check.tick, 29)
    check.step()
    assert.equal(check.at(6, 1, 1).id, 'stone')
    check.step(last - check.tick)
    assert.equal(check.find('stone').length, 13 * lines)
    save('Stone16.lens', recording)
  }
}
