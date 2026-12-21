import assert from 'node:assert/strict'
import { lines, pitch, last, setup } from './machine.mjs'

export function play(s, levers, sample = undefined) {
  const flip = () => {
    for (const i of levers) s.input(i, 'toggle')
  }
  flip()
  if (!sample) {
    s.step(4)
    flip()
    s.step(last - 4)
    return
  }
  for (let t = 1; t <= last; t++) {
    if (t === 5) flip()
    s.step()
    sample(s, t)
  }
}

function state(s, i, moving) {
  if (i < 0) return 'air'
  const c = s.cells[i]
  const props = Object.keys(c.state)
    .sort()
    .map((k) => k + '=' + c.state[k])
  return (moving.has(i) ? 'moving:' : '') + c.id + (props.length ? '[' + props + ']' : '')
}

export function check(version, text) {
  const { create, levers } = setup(version)
  const s = create()
  const expected = Array(19 * 3 * pitch).fill('air')
  const events = text
    .trim()
    .split(/\r?\n/)
    .map((row) => row.toLowerCase().split(' '))
  let cursor = 0
  let checks = 0
  const addr = (x, y, z) => x + 19 * (y + 3 * z)
  play(s, levers, (_, t) => {
    while (Number(events[cursor]?.[0]) === t) {
      const [, x, y, z, value] = events[cursor++]
      expected[addr(+x, +y, +z)] = value
    }
    const moving = new Set(s.moving)
    for (const m of s.motionOrder) moving.add(m.status.action === 'extend' ? m.head : m.base)
    for (let z = 0; z < lines * pitch; z++)
      for (let y = 0; y < 3; y++)
        for (let x = 0; x <= 18; x++) {
          const actual = state(s, s.blockIndex([x, y, z]), moving)
          const wanted = expected[addr(x, y, z % pitch)]
          if (actual !== wanted)
            assert.equal(
              actual,
              wanted,
              'gt ' + t + ' at ' + [x, y, z] + ' got ' + actual + ', expected ' + wanted,
            )
          checks++
        }
  })
  assert.equal(cursor, events.length)
  assert.equal(s.cells.filter((c) => c.id === 'stone' && !c.hidden).length, lines * 13)
  assert.equal(s.frame().reviews?.length ?? 0, 0)
  return checks
}
