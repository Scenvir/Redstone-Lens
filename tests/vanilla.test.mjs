import test from 'node:test'
import assert from 'node:assert/strict'
import { check } from './vanilla/compare.mjs'

test('detector differences fail the same strict comparison as other state, queue and edge changes', () => {
  const c = {
    name: 'sky_true,3',
    end: 21,
    cells: [
      { watch: true, id: 'daylight_detector', pos: [0, 0, 0] },
      { watch: true, id: 'observer', pos: [1, 0, 0] },
    ],
  }
  const ref = {
    changes: [
      [0, '0,0', ''],
      [20, '2,0', ''],
    ],
    edges: [],
  }
  const got = { s: [...Array(20).fill('0,0'), '1,0', '1,0'], q: Array(22).fill(''), m: [] }
  assert.equal(check(c, ref, got).first.block, 'daylight_detector')
  got.s[20] = '2,0'
  got.s[21] = '2,0'
  assert.equal(check(c, ref, got).first, undefined)
  got.s[21] = '2,15'
  assert.deepEqual(check(c, ref, got).first, {
    name: c.name,
    tick: 21,
    kind: 'state',
    block: 'observer',
    pos: [1, 0, 0],
    expected: '0',
    actual: '15',
  })
  got.s[20] = '3,0'
  assert.equal(check(c, ref, got).first.tick, 20)
  got.q[8] = '1@10:0'
  assert.equal(check(c, ref, got).first.kind, 'queue')
  got.m.push([5, 1, 15])
  assert.equal(check(c, ref, got).first.kind, 'edge')
  assert.equal(check(c, ref, got).first.tick, 5)
  got.s[1] = '1,0'
  assert.equal(check(c, ref, got).first.tick, 1)
})
