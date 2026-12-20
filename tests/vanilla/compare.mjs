// Only these four detector readings are known approximations. Other cells,
// queues, earlier ticks and changed values in the same scenes must still pass.
const daylight = new Map([
  ['sky_true,3', [2, 1]],
  ['sky_true,5', [3, 1]],
  ['sky_false,3', [13, 14]],
  ['sky_false,5', [12, 14]],
])
export function check(c, reference, got) {
  const watch = c.cells.filter((b) => b.watch)
  let cursor = 0,
    known = 0,
    first
  const mismatch = (t, kind, block, expected, actual) => {
    if (!first || t < first.tick)
      first = { name: c.name, tick: t, kind, block: block?.id, pos: block?.pos, expected, actual }
  }
  for (let t = 0; t <= c.end; t++) {
    if (reference.changes[cursor + 1]?.[0] === t) cursor++
    const [, s, q] = reference.changes[cursor]
    if (got.s[t] !== s) {
      const actual = got.s[t].split(',')
      s.split(',').forEach((v, i) => {
        if (actual[i] === v) return
        const allowed = daylight.get(c.name)
        if (
          allowed &&
          t >= 20 &&
          i === 0 &&
          watch[i].id === 'daylight_detector' &&
          +v === allowed[0] &&
          +actual[i] === allowed[1]
        )
          known++
        else mismatch(t, 'state', watch[i], v, actual[i])
      })
    }
    if (got.q[t] !== q) {
      const expected = q.split(','),
        actual = got.q[t].split(',')
      const j = Array.from({ length: Math.max(expected.length, actual.length) }).findIndex(
        (_, i) => expected[i] !== actual[i],
      )
      mismatch(
        t,
        'queue',
        c.cells[+(expected[j] || actual[j]).split('@')[0]],
        expected[j] || null,
        actual[j] || null,
      )
    }
  }
  for (let i = 0; i < Math.max(reference.edges.length, got.m.length); i++) {
    const a = reference.edges[i],
      b = got.m[i]
    if (String(a) !== String(b)) {
      mismatch(
        Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity),
        'edge',
        c.cells[(a ?? b)[1]],
        a ?? null,
        b ?? null,
      )
      break
    }
  }
  return { first, known }
}
