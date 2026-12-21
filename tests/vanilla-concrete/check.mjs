import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { machine, verifyOutput, state, end, versions } from './line.mjs'
import { powderContact, replaces } from '../../src/gravity.ts'
import { Circuit } from '../../src/simulator.ts'
import { delta } from '../../src/pistons.ts'

function block(spec, pos) {
  const [, id, props] = spec.match(/^Block\{minecraft:(\w+)\}(?:\[(.*)\])?$/)
  const state = Object.fromEntries(props ? props.split(',').map((pair) => pair.split('=')) : [])
  return { id, state, pos }
}

export function compareSweeps(version, raw) {
  const rows = raw.trim().split(/\r?\n/)
  for (const row of rows) {
    const [vx, vy, dx, dy, medium, wall, target, removed, drops] = row.split(' ')
    const p = [4, 240, 8],
      q = [4 + Number(dx), 240 + Number(dy), 8]
    const cells = [{ id: 'white_concrete_powder', state: {}, pos: p }, block(medium, q)]
    if (wall === 'true') cells.push({ id: 'stone', state: {}, pos: [5, 239, 8] })
    const s = new Circuit(cells, [], { dataVersion: versions[version] })
    assert.ok(s.world.fall(0))
    s.removeBlock(0, 'fall')
    s.launch(-1, [Number(vx), Number(vy), 0])
    s.step()
    const current = s.cells[s.blockIndex(q)]
    assert.equal(current?.id, block(target, q).id, row)
    assert.deepEqual(current?.state, block(target, q).state, row)
    const entities = s.entityReadings()
    assert.equal(
      entities.some((b) => b.id === 'falling_block'),
      removed === 'false',
      row,
    )
    assert.equal(entities.filter((b) => b.item).length, Number(drops), row)
    if (Number(drops)) assert.equal(entities[0].item.id, 'minecraft:white_concrete_powder')
  }
  return rows.length
}

// The registry sweep checks exposed faces. Each real neighbor-change case also
// runs through Circuit's update path rather than only calling the face helper.
export function compareContacts(version, raw, actualUpdates) {
  const dataVersion = versions[version]
  const rows = raw.trim().split(/\r?\n/)
  for (const row of rows) {
    const [spec, bits, free] = row.split(' ')
    const { id, state } = block(spec)
    if (!actualUpdates) assert.equal(replaces({ id, state }), free === 'true', row)
    for (let d = 0; d < 6; d++) {
      const target = { id, state, pos: delta[d] }
      const expected = !!(Number(bits) & (1 << d))
      assert.equal(powderContact(target, d, dataVersion), expected, row + ' direction ' + d)
      if (!actualUpdates) continue
      const s = new Circuit(
        [
          { id: 'white_concrete_powder', state: {}, pos: [0, 0, 0] },
          target,
          ...(d === 5 ? [] : [{ id: 'stone', state: {}, pos: [0, -1, 0] }]),
        ],
        [],
        { dataVersion },
      )
      s.input(1, 'neighbors')
      assert.equal(
        s.cells[0].id,
        expected ? 'white_concrete' : 'white_concrete_powder',
        row + ' direction ' + d,
      )
    }
  }
  return rows.length
}

function format(s) {
  const blocks = new Map()
  const moving = new Map()
  for (const [i, m] of s.motions) {
    const face = s.cells[i].state.facing
    moving.set(m.status.action === 'extend' ? m.head : i, face)
    for (const j of m.payload) moving.set(j, face)
  }
  for (let i = 0; i < s.cells.length; i++) {
    const c = s.cells[i]
    if (c.hidden) continue
    const id = moving.has(i)
      ? state('moving_piston', { type: 'normal', facing: moving.get(i) })
      : state(c.id, c.state)
    const key = c.pos.join()
    assert.ok(!blocks.has(key), 'overlap at ' + key)
    blocks.set(key, id)
  }
  const entities = s.entityReadings().map((b) => {
    assert.equal(b.id, 'falling_block')
    return [b.block, ...b.pos, ...b.velocity]
  })
  return { blocks, entities }
}

function applyRow(expected, row, tick) {
  const [age, ...changes] = row.replaceAll('Block{minecraft:', '').replaceAll('}', '').split('\t')
  assert.equal(+age, tick)
  expected.entities = []
  for (const field of changes) {
    const [key, id, ...values] = field.split(' ')
    if (key === '@') expected.entities.push([id, ...values.map(Number)])
    else if (id === 'air') expected.blocks.delete(key)
    else expected.blocks.set(key, id)
  }
}

function sortEntities(a, b) {
  return a[1] - b[1] || a[3] - b[3] || a[2] - b[2]
}
function digest(h, { blocks, entities }) {
  const cells = Array.from(blocks, ([p, c]) => p + ' ' + c).sort()
  const falls = entities
    .sort(sortEntities)
    .map(([id, ...coords]) => [id, ...coords.map((v) => Math.round(v * 1e10))])
  h.update(JSON.stringify([cells, falls]) + '\n')
}

// Store a vanilla digest for each cycle in the ordinary tests. Local runs with
// the raw two-version traces also compare complete block maps and entity vectors.
export function compare(version, raw) {
  const { s, pulse, pulses } = machine(version)
  const expected = { blocks: new Map(), entities: [] }
  let error = 0,
    readings = 0
  const hashes = []
  let h = createHash('sha256')
  const rows = raw?.trimEnd().split(/\r?\n/)
  if (rows) assert.equal(rows.length, end + 1)
  for (let t = 0; t <= end; t++) {
    if (t) {
      if (pulses.includes(s.tick)) pulse()
      s.step()
    }
    const actual = format(s)
    readings += actual.entities.length
    if (rows) {
      applyRow(expected, rows[t], t)
      const message = version + ' gt ' + t
      for (const [p, c] of expected.blocks)
        assert.equal(actual.blocks.get(p), c, message + ' at ' + p)
      assert.equal(actual.blocks.size, expected.blocks.size, message)
      assert.equal(actual.entities.length, expected.entities.length, message)
      actual.entities.sort(sortEntities)
      expected.entities.sort(sortEntities).forEach(([id, ...values], i) => {
        const [block, ...coords] = actual.entities[i]
        assert.equal(id, block, message)
        assert.equal(values.length, 6)
        for (let j = 0; j < 6; j++) {
          const d = Math.abs(coords[j] - values[j])
          error = Math.max(error, d)
          assert.ok(d < 1e-10, message + ' axis ' + j + ' ' + coords[j] + ' vs ' + values[j])
        }
      })
    }
    digest(h, rows ? expected : actual)
    if (t % 32 === 0) {
      hashes.push(t + ' ' + h.digest('hex'))
      h = createHash('sha256')
    }
  }
  verifyOutput((p) => s.cells[s.blockIndex(p)]?.id)
  assert.equal(s.frame().reviews, undefined)
  return { readings, error, hashes: hashes.join('\n') + '\n' }
}
