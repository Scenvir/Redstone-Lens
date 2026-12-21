import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { decode } from '../../src/litematic.ts'
import { prepareSession } from '../../src/session-setup.ts'
import { rules } from '../../src/compatibility.ts'
import { Circuit } from '../../src/simulator.ts'
import { BlastRandom } from '../../src/random.ts'

// The two Reden projections and generated recordings stay on this machine.
const root = new URL('../../test-output/stone/', import.meta.url)
mkdirSync(root, { recursive: true })
const read = (name) =>
  readFileSync(new URL(name, root), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((t) => t.split(' '))
const names = ['Reden-chaibao1-1', 'Reden-chaibao1-2']
const files = names.map((name) =>
  readFileSync(
    new URL('../../../Lens-Tests/Discovery/files/' + name + '.litematic', import.meta.url),
  ),
)
const scenes = files.map((bytes) => decode(bytes))
const machines = scenes.map(({ parts, max }) => {
  const cells = parts
    .filter((p) => p.kind === 'block')
    .map(({ id, pos, state }) => {
      const props = Object.entries(state).map(([k, v]) => k + '=' + v)
      return { pos, spec: id + (props.length ? '[' + props + ']' : '') }
    })
  const pos = (id) => parts.find((p) => p.id === 'minecraft:' + id).pos
  return { cells, max, cart: pos('minecart'), lever: pos('lever') }
})
const ticks = 400
const origin = (k) => [0, 128 + 64 * k, 0]
if (process.argv.includes('--prepare')) {
  writeFileSync(new URL('vertical.json', root), JSON.stringify({ machines, ticks }))
  process.exit(0)
}

async function replay(k) {
  const { Lens } = await import(
    process.argv.includes('--built') ? '../../dist/lens.mjs' : '../../api/lens.mjs'
  )
  const name = names[k]
  const s = await Lens.from(files[k], {
    name: name + '.litematic',
    origin: origin(k),
    waterFlow: true,
    seed: 0,
    explosions: true,
  })
  const lever = s.at(...machines[k].lever)
  for (const b of [lever, ...s.find('piston'), ...s.find('tnt')]) s.probe(b)
  lever.toggle()
  const first = 103 + k * 8
  s.step(first - 1)
  assert.equal(s.info().blasts, undefined)
  assert.equal(s.entities().filter((b) => b.id === 'tnt').length, 3)
  s.step(ticks - s.tick)
  const view = await Lens.from(await s.serialize(), { tick: first - 1 })
  const bytes = await view.serialize()
  const copy = await Lens.from(bytes)
  assert.equal(copy.tick, first - 1)
  copy.step()
  assert.equal(copy.info().blasts.last.tick, first)
  copy.step(ticks - copy.tick)
  assert.equal(copy.info().blasts.count, 10)
  assert.deepEqual(copy.info().blasts, s.info().blasts)
  assert.deepEqual(copy.entities(), s.entities())
  writeFileSync(new URL(name + '.lens', root), bytes)
  console.log({
    name,
    start: first - 1,
    dataVersion: s.info().dataVersion,
    destroyed: s.info().blasts.destroyed,
  })
}
if (process.argv.includes('--replay')) {
  for (let k = 0; k < machines.length; k++) await replay(k)
  process.exit(0)
}

function setup(k, version, noDrops = true) {
  const scene = scenes[k]
  const { spec, bodies } = prepareSession(scene, true, true, true)
  const cells = spec.cells.concat({ id: 'glass', state: {}, pos: [5, -1, 5] })
  return new Circuit(
    cells,
    bodies.filter((b) => b.id === 'minecart'),
    {
      ...rules(version, 'auto'),
      origin: origin(k),
      waterFlow: { min: scene.min, max: scene.max },
      seed: 0,
      explosions: true,
      noDrops,
    },
  )
}
// Source-level experiment. Split out the TNT kick from the per-blast RNG
// in exactly the same way as the Java callback. Keep drops and logistics on.
function continuous(version, label) {
  const plan = JSON.parse(readFileSync(new URL('continuous.json', root)))
  assert.deepEqual(plan.machines, machines)
  const times = read(label + '-continuous-vertical.tsv').map((row) => row.map(Number))
  const craters = read(label + '-continuous-craters.tsv').map((row) => row.map(Number))
  const seen = []
  const sims = machines.map(({ lever }, k) => {
    const s = setup(k, version, false)
    const tnt = s.world.tnt
    const { random, explode } = tnt
    tnt.random = new BlastRandom(0)
    tnt.explode = (center) => {
      Object.assign(random, new BlastRandom(s.tick))
      explode(center)
      seen.push([s.tick, k, s.blasts.last.destroyed])
    }
    s.input(s.blockIndex(lever), 'toggle')
    s.step(100)
    return s
  })
  assert.equal(times.length, 16)
  assert.equal(craters.length, 320)
  const lens = []
  for (const [i, [age, elapsed, n]] of times.entries()) {
    assert.equal(age, 100 + (i + 1) * plan.window)
    assert.equal(n, 20 * (i + 1))
    assert.ok(elapsed > 0)
    const start = performance.now()
    for (const s of sims) s.step(plan.window)
    lens.push(performance.now() - start)
    assert.equal(seen.length, n)
  }
  for (const s of sims) {
    assert.equal(s.tick, plan.ticks)
    assert.equal(s.blasts.count, 160)
    assert.equal(s.transport.totals.limited, 0)
    assert.ok(s.entityReadings().some((b) => b.item?.id === 'minecraft:cobblestone'))
    assert.deepEqual(s.frame().reviews ?? [], [])
  }
  seen.sort((a, b) => a[0] - b[0])
  for (const [i, row] of seen.entries())
    assert.deepEqual(row, craters[i], label + ' blast ' + i)
  const median = (ms) => {
    const warm = ms.slice(-8).sort((a, b) => a - b)
    return (warm[3] + warm[4]) / 2
  }
  const java = times.map(([, elapsed]) => elapsed / 1e6)
  const report = {
    label,
    ticks: plan.ticks,
    window: plan.window,
    lens: median(lens),
    java: median(java),
    destroyed: sims.map((s) => s.blasts.destroyed),
    remaining: sims.map((s) => s.entityReadings().length),
  }
  console.log(report)
  writeFileSync(
    new URL(label + '-continuous.json', root),
    JSON.stringify({ ...report, javaMs: java, lensMs: lens }, null, 2),
  )
}
if (process.argv.includes('--continuous')) {
  for (const [version, label] of [
    [4189, '1.21.4'],
    [5136, '26.4'],
  ])
    continuous(version, label)
  process.exit(0)
}
function compare(k, version, label) {
  const s = setup(k, version)
  const { max, lever } = machines[k]
  const rows = (kind) => read(label + '-' + kind + '.tsv').filter((e) => +e[1] === k)
  const expected = rows('vertical'),
    bodies = rows('bodies'),
    craters = rows('craters')
  const positions = []
  for (let x = 0; x <= max[0]; x++)
    for (let y = 0; y <= max[1]; y++)
      for (let z = 0; z <= max[2]; z++) positions.push([x, y, z])
  const state = new Map()
  const primes = [],
    destroyed = []
  let q = 0,
    r = 0,
    maxError = 0,
    preBlast
  function compareVec(a, b) {
    assert.equal(a.length, b.length)
    for (let j = 0; j < a.length; j++) {
      const diff = Math.abs(a[j] - b[j])
      assert.ok(
        diff < 1e-9,
        label + ' ' + names[k] + ' gt ' + s.tick + ' got ' + a + ' expected ' + b,
      )
      maxError = Math.max(maxError, diff)
    }
  }
  // Use a separate ignition stream and match the controlled explosion draw
  // in Vertical.java. Leave the explosion and physics algorithms unchanged.
  const { random, explode } = s.world.tnt
  s.world.tnt.random = new BlastRandom(0)
  s.world.tnt.explode = (center) => {
    const [tick, , x, y, z, ...before] = craters[destroyed.length]
    assert.equal(+tick, s.tick)
    compareVec(center, [+x, +y, +z])
    preBlast = before
    const actual = positions.filter((p) => s.cells[s.blockIndex(p)]?.id === 'cobblestone')
    assert.deepEqual(
      actual.map((p) => p.join(',')),
      before,
    )
    Object.assign(random, new BlastRandom(s.tick))
    explode(center)
  }
  for (let t = 0; t <= ticks; t++) {
    if (t === 1) s.input(s.blockIndex(lever), 'toggle')
    if (t) s.step()
    while (+expected[q]?.[0] === t) {
      const [, , x, y, z, st] = expected[q++]
      state.set([x, y, z].join(','), st)
    }
    const moving = new Set(s.moving)
    for (const m of s.motionOrder) moving.add(m.status.action === 'extend' ? m.head : m.base)
    for (const pos of positions) {
      const key = pos.join(',')
      const i = s.blockIndex(pos)
      const c = s.cells[i]
      const props = c
        ? Object.keys(c.state)
            .sort()
            .map((k) => k + '=' + c.state[k])
        : []
      const st = c
        ? (moving.has(i) ? 'moving:' : '') + c.id + (props.length ? '[' + props + ']' : '')
        : 'air'
      const want = state.get(key) ?? 'air'
      if (st !== want)
        assert.equal(st, want, label + ' ' + names[k] + ' gt ' + t + ' at ' + key)
    }
    if (preBlast) {
      const broken = preBlast.filter((key) => state.get(key) === 'air')
      assert.equal(s.blasts.last.destroyed, broken.length)
      destroyed.push(broken.length)
      preBlast = undefined
    }
    const live = [...s.world.bodies.values()].filter((b) => b.cart || b.id === 'tnt')
    for (const b of live) if (b.fuse === 79) primes.push(t)
    while (+bodies[r]?.[0] === t) {
      const [, , id, ...coords] = bodies[r++]
      const i = live.findIndex((v) => (id === 'cart' ? v.cart : v.fuse === +id))
      assert.ok(i >= 0, label + ' ' + names[k] + ' gt ' + t + ' missing ' + id)
      const [b] = live.splice(i, 1)
      compareVec(b.cart ? b.pos : [...b.pos, ...b.velocity], coords.map(Number))
    }
    assert.equal(live.length, 0)
  }
  assert.equal(r, bodies.length)
  assert.equal(q, expected.length)
  assert.equal(destroyed.length, 10)
  assert.equal(destroyed.length, craters.length)
  assert.deepEqual(
    primes,
    Array.from({ length: 13 }, (_, n) => 24 + 8 * k + 30 * n),
  )
  assert.equal(s.frame().reviews?.length ?? 0, 0)
  return {
    name: names[k],
    label,
    positions: positions.length * (ticks + 1),
    tntSamples: bodies.length - ticks - 1,
    maxError,
    primes,
    destroyed,
    total: s.blasts.destroyed,
  }
}
const checks = []
for (const [version, label] of [
  [5136, '26.4'],
  [4189, '1.21.4'],
])
  for (let k = 0; k < 2; k++) checks.push(compare(k, version, label))
console.log(checks)
writeFileSync(new URL('vertical-check.json', root), JSON.stringify(checks, null, 2))
