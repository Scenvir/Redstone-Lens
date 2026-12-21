import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { cases } from './cases.mjs'
import { check } from './compare.mjs'
import { Circuit } from '../../src/simulator.ts'
import { DebuggerCore } from '../../src/tracing.ts'
import { describeCircuit } from '../../src/circuit.ts'
import { network } from '../../src/inspection.ts'
import { rules } from '../../src/compatibility.ts'
import { inventory } from '../../src/litematic.ts'
import { bodySpecs } from '../../src/motion.ts'

// These circuits have no autonomous tickers or moving blocks. The server's
// observed queue deadlines plus recorded inputs give the exact event stops.
const scheduledGroups = new Set([
  'delay',
  'lock',
  'compare',
  'subtract',
  'handoff',
  'observer',
  'waxed_copper_bulb',
  'redstone_wall_torch',
  'burnout',
  'random',
  'analogObserver',
  'decay',
  'randomLoop',
  'reduced',
])
function eventStops(c, ref, cells, options) {
  if (!scheduledGroups.has(c.group)) return 0
  const actions = c.inputs.map(([tick, index]) => ({
    tick,
    index,
    type: 'input',
    control: 'toggle',
    value: 0,
  }))
  const expected = new Set(actions.map((a) => a.tick))
  for (const [, , queue] of ref.changes)
    for (const [, due] of queue.matchAll(/@(\d+):/g)) if (+due <= c.end) expected.add(+due)
  const core = new DebuggerCore()
  core.request({ type: 'load', cells, options, probes: [] })
  let previous = 0
  for (const tick of [...expected].sort((a, b) => a - b)) {
    let frame = core.request({ type: 'next', actions: actions.filter((a) => a.tick > previous) })
    if (frame.eventSearch === 'preview')
      frame = core.request({
        type: 'load',
        cells,
        options,
        probes: [],
        replay: { tick: previous, actions, nextEvent: true },
      })
    assert.equal(frame.tick, tick, c.name + ' next event after ' + previous)
    assert.equal(
      frame.samples.at(-1).previousEvent,
      previous,
      c.name + ' previous event at ' + tick,
    )
    previous = tick
  }
  return expected.size
}

function lens(c, code, ref, results) {
  const arms = new Map(ref.links)
  const parts = c.cells.map(({ id, pos, state, count }, i) => {
    if (arms.has(i)) {
      const [east, west, south, north] = arms.get(i).split(',')
      state = { ...state, east, west, south, north }
    }
    const nbt = /^(hopper|dropper|barrel|dispenser)$/.test(id)
      ? {
          id: 'minecraft:' + id,
          Items: count ? [{ Slot: 0, id: 'minecraft:redstone', count }] : [],
        }
      : undefined
    return {
      id: 'minecraft:' + id,
      pos,
      kind: 'block',
      state,
      nbt,
      items: nbt ? inventory(nbt) : [],
    }
  })
  const spec = describeCircuit(parts, network(parts))
  assert(!spec.excluded)
  const bodies = c.item
    ? bodySpecs([
        {
          kind: 'entity',
          id: 'minecraft:item',
          pos: c.item.slice(0, 3),
          nbt: { Item: { id: 'minecraft:redstone', count: 1 }, Motion: c.item.slice(3) },
        },
      ])
    : []
  const options = {
    origin: c.origin,
    daylight: true,
    ...rules(code, 'auto'),
  }
  results.eventStops += eventStops(c, ref, spec.cells, options)
  const l = new Circuit(spec.cells, bodies, options)
  const watch = c.cells.flatMap((b, i) => (b.watch ? [i] : []))
  const s = [],
    q = [],
    m = []
  if (c.group === 'handoff')
    l.onWrite = (i, b, a) => {
      if (b !== a && c.cells[i]?.watch) m.push([l.tick, i, a])
    }
  let cursor = 0
  for (let t = 0; t <= c.end; t++) {
    if (t) l.step()
    s.push(
      watch
        .map((i) => {
          let v = l.cells[i]
          return (
            l.power[i] +
            16 * (v.state.locked === 'true') +
            32 * (v.id.endsWith('copper_bulb') && v.state.powered === 'true') +
            64 * (v.stock?.items.reduce((a, b) => a + b.count, 0) ?? 0)
          )
        })
        .join(),
    )
    q.push(
      l
        .scheduledTicks()
        .block.map((e) => e.i + '@' + e.due + ':' + e.priority)
        .join(),
    )
    while (c.inputs[cursor]?.[0] === t) l.input(c.inputs[cursor++][1], 'toggle')
  }
  return { s, q, m }
}

const bundle = JSON.parse(
  gunzipSync(readFileSync(new URL('observations.json.gz', import.meta.url)), {
    maxOutputLength: 32 * 1024 * 1024,
  }),
)
const hash = (obj) => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const plan = cases()
assert.equal(hash(plan), bundle.plan, 'Circuit definitions differ from the Java captures')
assert.equal(plan.length, 1904)
const report = {}
for (const [version, code] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const { id, sha1 } = bundle.versions[version]
  const capture = bundle.captures[id]
  assert.equal(hash(capture), id)
  assert.equal(capture.length, plan.length)
  const results = (report[version] = {
    sha1,
    id,
    cases: plan.length,
    snapshots: 0,
    eventStops: 0,
    passed: 0,
    failures: [],
  })
  for (const [i, c] of plan.entries()) {
    const ref = capture[i]
    const { first } = check(c, ref, lens(c, code, ref, results))
    results.snapshots += c.end + 1
    if (first) results.failures.push(first)
    else results.passed++
  }
  console.log(
    version,
    results.passed + '/' + plan.length,
    'exact,',
    results.eventStops,
    'event stops,',
    results.failures.length,
    'regressions',
  )
  if (results.failures.length) {
    console.error(results.failures.slice(0, 10))
    process.exitCode = 1
  }
}
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/vanilla.json', JSON.stringify(report, null, 2) + '\n')
