import assert from 'node:assert/strict'
import { verifyOutput, plan, projection, versions, end } from './line.mjs'
import { decodeRecording, encodeRecording } from '../../src/recording.ts'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { compare, compareContacts, compareSweeps } from './check.mjs'
const out = new URL('../../test-output/concrete/', import.meta.url)
mkdirSync(out, { recursive: true })
const machine = plan()
writeFileSync(new URL('plan.json', out), JSON.stringify(machine))
const built = process.argv.includes('--dist')
const { Lens } = await import(built ? '../../dist/lens.mjs' : '../../api/lens.mjs')

async function load(version) {
  const name = 'Concrete-Line-' + version + '.litematic'
  const source = projection(version)
  writeFileSync(new URL(name, out), source)
  const s = await Lens.from(source, { name, origin: [0, 128, 0], waterFlow: true })
  const levers = machine.triggers.map((pos) => s.at(...pos))
  const play = () => {
    for (const tick of machine.pulses) {
      s.step(tick - s.tick)
      for (const l of levers) l.toggle()
    }
    s.step(end - s.tick)
  }
  const reset = s.snapshot()
  play()
  verifyOutput((p) => s.at(...p)?.id)
  const { record } = await decodeRecording(await s.serialize())
  const replay = await encodeRecording(name, source, { ...record, tick: 23, speed: 5 })
  const copy = await Lens.from(replay)
  assert.equal(copy.tick, 23)
  assert.equal(copy.at(3, 1, 2)?.id, 'water')
  copy.step()
  assert.equal(copy.at(3, 1, 2)?.id, 'white_concrete')
  assert.equal(copy.at(3, 1, 7)?.id, 'red_concrete')
  copy.step(end - copy.tick)
  verifyOutput((p) => copy.at(...p)?.id)
  assert.equal(copy.entities().length, 0)
  writeFileSync(new URL('Concrete-Line-' + version + '.lens', out), replay)
  return { s, play, reset }
}

function median(values) {
  assert.equal(values.length, 16)
  const sorted = values.slice(-8).sort((a, b) => a - b)
  return (sorted[3] + sorted[4]) / 2
}

for (const version in versions) {
  const { s, play, reset } = await load(version)
  if (process.argv.includes('--plan')) continue
  const read = (name) =>
    readFileSync(new URL(version + '-' + name + '.tsv', out), 'utf8').replaceAll('\r', '')
  const source = compare(version, read('concrete'))
  const contacts = read('contact')
  const wet = compareContacts(version, read('wet'), false)
  assert.equal(wet, version === '1.21.4' ? 9660 : 14424)
  assert.equal(compareContacts(version, contacts, true), 12)
  const sweeps = read('sweep')
  assert.equal(compareSweeps(version, sweeps), 15)
  for (const [key, data] of [
    ['line', source.hashes],
    ['contact', contacts],
    ['sweep', sweeps],
  ]) {
    const path = new URL(version + '-' + key + '.tsv', import.meta.url)
    if (process.argv.includes('--refresh')) writeFileSync(path, data)
    else assert.equal(data, readFileSync(path, 'utf8').replaceAll('\r', ''))
  }
  assert.equal(compare(version).hashes, source.hashes)
  const lensMs = []
  for (let run = 0; run < 16; run++) {
    s.restore(reset)
    const t = performance.now()
    play()
    lensMs.push(performance.now() - t)
    verifyOutput((p) => s.at(...p)?.id)
    assert.equal(s.entities().length, 0)
  }
  const javaMs = read('perf')
    .trim()
    .split('\n')
    .map((r) => Number(r.split(' ')[1]) / 1e6)
  const result = {
    version,
    built,
    wet,
    readings: source.readings,
    maxError: source.error,
    lens: median(lensMs),
    java: median(javaMs),
  }
  console.log(result)
  writeFileSync(
    new URL(version + '-bench.json', out),
    JSON.stringify({ ...result, javaMs, lensMs }, null, 2),
  )
}
