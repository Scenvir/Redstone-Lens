// Local-only QQDT1794 experiments. Supply a copy of the original schematic.
// The input file and generated replays are not part of the distribution.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { Lens } from '../dist/lens.mjs'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { signLines } from '../src/litematic.ts'
import { prepareSession } from '../src/session-setup.ts'
import { rules } from '../src/compatibility.ts'
import { Circuit } from '../src/simulator.ts'

const file = process.argv[2]
const source = new Uint8Array(readFileSync(file))
const name = basename(file)
const options = { name, origin: [0, 128, 0], seed: 0, explosions: true, noDrops: true }
const original = await Lens.from(source, options)
assert.equal(original.find('tnt').length, 1600)
assert.equal(original.find('red_stained_glass').length, 20)
assert.equal(original.info().entities, 0)
const { record: start, base } = await decodeRecording(await original.serialize())
const radius = Math.fround(0.6) / 2
const player = { feet: [36 - radius, 4, 40 - radius], yaw: 0, pitch: -90, seed: 0 }
const close = (actual, expected) => {
  for (const [k, x] of expected.entries())
    assert.ok(Math.abs(actual[k] - x) < 1e-10, actual + ' != ' + expected)
}
const off = { powered: 'false' }
const down = { id: 'minecraft:observer', state: { ...off, facing: 'down' } }
const note = { id: 'minecraft:note_block', state: { ...off, instrument: 'basedrum', note: '0' } }
const glass = { id: 'minecraft:white_stained_glass', state: {} }
const track = {
  id: 'minecraft:activator_rail',
  state: { ...off, waterlogged: 'false', shape: 'north_south' },
}

// Two experimental ways to read the blank space above the address lines.
// A single row can feed a note directly. Multiple rows share a line of
// activator rails per bit. A down-facing observer replaces a glass support.
function direct(columns) {
  return columns.flatMap((x) => [
    { pos: [x, 14, 34], block: down },
    { pos: [x, 15, 34], block: note },
  ])
}
function program(slots) {
  const edits = new Map()
  for (const [row, z, columns] of slots) {
    const y = 6 + (row - 4) * 4
    for (const x of columns)
      for (let i = z; i <= 34; i++) {
        const pos = [x, y, i],
          above = [x, y + 1, i]
        if (!edits.has(pos.join()) || i === z)
          edits.set(pos.join(), { pos, block: i === z ? down : glass })
        edits.set(above.join(), { pos: above, block: track })
      }
  }
  return [...edits.values()]
}
const panel = program([
  [4, 29, [51, 61, 62]],
  [4, 30, [52, 61]],
  [4, 31, [51, 52]],
  [4, 34, [52, 62]],
  [6, 34, [55, 70]],
])
const supply = direct([55, 70])
const aperture = [{ pos: [32, 30, 39] }, { pos: [32, 30, 38] }]
const chargeVelocity = [-8.4363274574539, 0.5503187919595465, -3.6155689103373865]
const singleVelocity = [-0.6025948183895643, 0.5490459345457303, -0.6025948183895643]
const singleEnd = [5.767266501680738, 2.0727646054521642, 10.767266501680746]
const shots = [
  [
    'Panel',
    panel,
    1,
    [-singleVelocity[0], ...singleVelocity.slice(1)],
    [70 - singleEnd[0], ...singleEnd.slice(1)],
  ],
  ['Single', direct([51]), 1, singleVelocity, singleEnd],
  ['Blocked', supply, 14, chargeVelocity, undefined],
  [
    'Flight',
    [...supply, ...aperture],
    14,
    chargeVelocity,
    [-374.2582689764714, 2.1345127328405065, -135.39640098991637],
  ],
]
mkdirSync('test-output', { recursive: true })
for (const [label, batch, count, boost, end] of shots) {
  for (const { pos, block } of batch)
    assert.equal(original.at(...pos)?.id, block ? undefined : 'red_stained_glass')
  const bytes = await encodeRecording(name, source, { ...start, edits: [{ batch }] })
  const s = await Lens.from(bytes)
  const press = (...pos) => s.probe(s.at(...pos)).toggle()
  const select = label === 'Panel'
  if (select) {
    press(34, 3, 29)
    s.step(30)
    press(36, 4, 36)
    s.step(30)
    assert.equal(s.at(36, 4, 29).power, 15)
    assert.equal(s.at(36, 6, 34).power, 0)
  }
  const read = s.tick
  press(34, 3, 36)
  const piston = s.probe(s.at(48, select ? 5 : 13, select ? 29 : 34))
  const output = s.probe(s.at(batch[0].pos[0], select ? 7 : 15, 35))
  s.step(6)
  assert.equal(piston.extended, false)
  s.step(4)
  assert.equal(output.power, 15)
  s.step(20)
  assert.equal(s.entities().length, 0)
  const id = s.throwPearl(player)
  const pearl = (run) => run.entities().find((b) => b.index === id)
  const charges = () => s.entities().filter((b) => b.id === 'tnt')
  s.step(3)
  assert.equal(charges().length, 0)
  s.step()
  assert.deepEqual(
    charges().map((b) => b.fuse),
    Array(count).fill(79),
  )
  s.step(78)
  assert.deepEqual(
    charges().map((b) => b.fuse),
    Array(count).fill(1),
  )
  const before = pearl(s)
  assert.equal(before.pearl.boosts, 0)
  s.step()
  const ball = pearl(s)
  assert.equal(charges().length, 0)
  assert.equal(s.info().blasts.destroyed, 0)
  assert.equal(s.info().blasts.count, count)
  assert.equal(ball.pearl.boosts, count)
  assert.equal(ball.pearl.lastBoost, read + 113)
  close(ball.velocity, boost)
  s.step(67)
  const last = pearl(s)
  if (end) {
    assert.equal(last.state, 'air')
    close(last.pos, end)
  } else {
    assert.equal(last.pearl.hitTick, 114)
    assert.deepEqual(last.pearl.hitBlock, [32, 30, 39])
    assert.equal(s.at(...last.pearl.hitBlock).id, 'red_stained_glass')
  }
  const saved = await decodeRecording(await s.serialize())
  assert.deepEqual(saved.source, source)
  const replay = await encodeRecording(name, source, {
    ...saved.record,
    tick: select ? 59 : 112,
    speed: 5,
    scopeOpen: false,
  })
  const reopened = await Lens.from(replay)
  if (select) reopened.step(read + 112 - reopened.tick)
  assert.deepEqual(pearl(reopened), before)
  reopened.step()
  assert.deepEqual(pearl(reopened), ball)
  reopened.step(67)
  assert.deepEqual(pearl(reopened), last)
  writeFileSync('test-output/QQDT1794-' + label + '.lens', replay)
  console.log('PASS', label, count, 'charges, boost at', read + 113, last.state, last.pos)
}

if (process.argv.includes('--scan')) {
  const { spec } = prepareSession(base, true, true)
  const settings = { ...rules(base.version, 'auto'), ...options }
  const fresh = (batch) =>
    new Circuit(
      spec.cells.concat(
        batch.map(({ pos, block }) => ({
          pos,
          id: block.id.slice('minecraft:'.length),
          state: block.state,
        })),
      ),
      [],
      settings,
    )
  const press = (s, ...p) => s.input(s.blockIndex(p), 'toggle')
  const addresses = []
  for (let y = 4; y <= 6; y++)
    for (let z = 29; z <= 34; z++)
      addresses.push({ lamp: [36, y, z], piston: [48, 5 + 4 * (y - 4), z] })
  for (const { lamp, piston } of addresses) {
    const s = fresh(panel)
    press(s, 34, 3, lamp[2])
    s.step(30)
    press(s, 36, lamp[1], 36)
    s.step(30)
    assert.deepEqual(
      addresses.filter((a) => s.power[s.blockIndex(a.lamp)]).map((a) => a.lamp),
      [lamp],
    )
    press(s, 34, 3, 36)
    for (let t = 1; t <= 16; t++) {
      s.step()
      const selected = addresses.filter(
        (a) => s.cells[s.blockIndex(a.piston)].state.extended === 'false',
      )
      assert.deepEqual(
        selected.map((a) => a.piston),
        [6, 7, 8, 10, 11, 12].includes(t) ? [piston] : [],
      )
    }
  }

  function launch(columns) {
    const s = fresh(direct(columns))
    press(s, 34, 3, 36)
    s.step(30)
    s.throwPearl(player)
    s.step(4)
    return s
  }
  const weights = []
  for (const p of base.parts) {
    if (p.id !== 'minecraft:oak_sign' || p.pos[1] !== 17) continue
    const [label] = signLines(p.nbt)
    if (!/^\+\d+$/.test(label)) continue
    const [x] = p.pos
    const count = launch([x])
      .entityReadings()
      .filter((b) => b.id === 'tnt').length
    assert.equal(count, Number(label), 'sign ' + x)
    weights.push(count)
  }
  assert.equal(weights.length, 22)
  // Two equal weights isolate the cardinal direction. Interchanging 10
  // and 4 reverses the transverse component without changing the total.
  for (const [x1, x2, left, right] of [
    [51, 73, 1, 1],
    [55, 70, 10, 4],
    [54, 69, 4, 10],
  ]) {
    const sum = left + right,
      delta = left - right
    for (const [bits, dx, dz] of [
      [[], -sum, -delta],
      [[61], delta, sum],
      [[62], delta, -sum],
      [[61, 62], sum, -delta],
    ]) {
      const s = launch([x1, x2, ...bits])
      s.step(79)
      const b = s.entityReadings().find((b) => b.pearl)
      assert.equal(b.pearl.boosts, sum)
      close([b.velocity[0], b.velocity[2]], [dx * 0.6025948183895643, dz * 0.6025948183895643])
    }
  }
  console.log(
    'PASS 18 addresses, 22 individual weights, 4 directions with equal and swapped weights',
  )
}
