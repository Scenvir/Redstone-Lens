// Optional local corpus. Never modify the schematics. The transient feed cases
// are separate simulations and do not establish an end-to-end sorting result.
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { decode } from '../src/litematic.ts'
import { nested, network } from '../src/inspection.ts'
import { component, describeCircuit, isInput, simulationParts } from '../src/circuit.ts'
import { rules } from '../src/compatibility.ts'
import { pistonLayout } from '../src/pistons.ts'
import { bodySpecs } from '../src/motion.ts'
import { editingParts, requireEditingSize, requireSimulationSize } from '../src/limits.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { lensVersion } from '../src/recording.ts'
import { inventory } from './stock-audit.mjs'
import { furnaceControl, furnaceFiles } from './furnace-fixtures.mjs'

const dir = process.argv[2] ?? '../lens_final_test'
const files = readdirSync(dir, { recursive: true })
  .filter((n) => n.endsWith('.litematic'))
  .sort()
const results = []
const furnaceNames = new Set(furnaceFiles(dir).map((file) => basename(file)))
const feed = (p, id = 'stone') => ({ p, id: 'minecraft:' + id })
function trials(name, blocks) {
  const input = (pos) => ({ pos })
  if (furnaceNames.has(name)) return [input(furnaceControl(name))]
  if (name.startsWith('1.21.2')) {
    const plate = [35, 7, 39]
    return [
      ...blocks.filter((b) => /_button$|:lever$/.test(b.id)).map((b) => input(b.pos)),
      { pos: plate, pulse: 20 },
      ...[
        [35, 13, 38],
        [36, 13, 40],
      ].map((pos) => ({
        pos: [44, 4, 33],
        sequence: [
          { tick: 50, pos: plate, pulse: 20 },
          { tick: 60, pos },
        ],
      })),
    ]
  }
  if (/^(320|360|840|960)FTL-/.test(name)) {
    const button = blocks.find((b) => b.id.endsWith('_button'))
    return button ? [input(button.pos)] : []
  }
  if (name.startsWith('TOAS')) return [input([62, 66, 24]), { feed: feed([59, 55, 19]) }]
  if (name.startsWith('全物品百万'))
    return [{ feed: feed([4, 40, 33], 'mangrove_log') }, { feed: feed([4, 40, 7]) }]
  if (name.startsWith('MIS003')) return [{ feed: feed([22, 5, 9]) }]
  if (name.startsWith('MIS006') || name.startsWith('MIS010')) {
    const [y, z] = name.startsWith('MIS006') ? [9, 16] : [10, 32]
    return [
      input([24, y, z]),
      { pos: [24, y, z], feed: feed([25, y, z]) },
      { pos: [24, y, z], feed: { ...feed([26, y, z], 'shulker_box'), sample: [22, y - 1, z - 2] } },
    ]
  }
  if (name.startsWith('MIS008'))
    return name.includes('主世界') ? [input([75, 28, 71]), { feed: feed([75, 25, 74]) }] : []
  if (name.startsWith('MIS012'))
    return [{ pos: [-8, -5, -1], release: 4 }, { feed: feed([-7, -2, -1]) }]
  if (name.startsWith('MIS013'))
    return [input([5, 10, 26]), { pos: [5, 10, 26], feed: feed([5, 10, 27]) }]
  throw Error('Unrecognized case ' + name)
}

function run(scene, test) {
  const started = performance.now()
  const blocks = scene.parts.filter((p) => p.kind === 'block')
  const bodies = bodySpecs(scene.parts.filter((p) => p.kind === 'entity'))
  let feedIndex
  if (test.feed) {
    feedIndex = blocks.findIndex((b) => b.pos.join() === test.feed.p.join())
    const b = blocks[feedIndex]
    assert.ok(b && !b.items.length && !b.nbt?.LootTable && !b.nbt?.loot_table)
    if (!Array.isArray(b.nbt?.Items ?? b.nbt?.items)) {
      // These two input boxes have no saved slot list. Supply one explicitly
      // in the test copy, leaving unknown inventories untouched in normal runs.
      assert.equal(b.nbt?.id, 'minecraft:shulker_box')
      test.createdList = true
    }
    let items
    if (test.feed.sample) {
      // Transfer the author's actual 14 filled boxes, including their NBT.
      const at = blocks.findIndex((b) => b.pos.join() === test.feed.sample.join())
      const sample = blocks[at]
      items = sample.items
      assert.equal(items.length, 14)
      assert.ok(items.every((i) => i.id === test.feed.id && i.count === 1))
      test.nestedStacks = items.reduce((n, i) => n + nested(i).length, 0)
      blocks[at] = { ...sample, items: [], nbt: { ...sample.nbt, Items: [] } }
    } else {
      const data = {
        Slot: 0,
        id: test.feed.id,
        ...(scene.version >= 3837 ? { count: 4 } : { Count: 4 }),
      }
      items = [{ id: data.id, slot: 0, count: 4, data }]
    }
    blocks[feedIndex] = {
      ...b,
      items,
      nbt: { ...b.nbt, [b.nbt.items ? 'items' : 'Items']: items.map((it) => it.data) },
    }
  }
  const spec = describeCircuit(blocks, network(blocks))
  const cells = pistonLayout(spec.cells)
  if (test.feed) assert.equal(cells[feedIndex].stock?.items.length, test.feed.sample ? 14 : 1)
  const initial = inventory(cells, bodies)
  const core = new DebuggerCore()
  const options = {
    physics: true,
    transport: true,
    daylight: false,
    origin: [0, 0, 0],
    refreshOnLoad: false,
    ...rules(scene.version, 'auto'),
    chunks: {},
  }
  let frame = core.request({ type: 'load', cells, options, bodies, probes: [] })
  const row = {
    ...test,
    checks: {
      rewired: frame.initialChecks.rewired,
      unpowered: frame.initialChecks.unpowered.length,
    },
    writes: 0,
    peak: 0,
    primed: 0,
    primeLimited: 0,
  }
  const pistons = new Set(),
    changed = new Set(),
    stores = new Set()
  const prime = core.sim.world.prime.bind(core.sim.world)
  core.sim.world.prime = (p) => {
    const ok = prime(p)
    if (ok) row.primed++
    else row.primeLimited++
    return ok
  }
  const observe = (f) => {
    for (const s of f.samples) {
      row.writes += s.total
      row.peak = Math.max(row.peak, s.total)
    }
    for (const c of f.changes) {
      changed.add(c.index)
      if (['extend', 'retract', 'drop'].includes(c.piston?.action)) pistons.add(c.index)
    }
    for (const inv of f.inventories ?? []) if (!inv.cooldownOnly) stores.add(inv.index)
    for (const e of f.entities ?? []) assert.ok([...e.pos, ...e.velocity].every(Number.isFinite))
  }
  function input({ pos, pulse, tick }) {
    const index = cells.findIndex((c) => !c.hidden && c.pos.join() === pos.join())
    assert.ok(isInput(component(cells[index].id)))
    return { type: 'input', index, control: pulse ? 'pulse' : 'toggle', value: pulse ?? 0, tick }
  }
  const actions = (test.sequence ?? []).map(input)
  const delivery =
    test.feed?.p.join() === '4,40,7'
      ? ['5,39,7', [9, 17, 25, 33]]
      : test.feed?.p.join() === '5,10,27'
        ? ['14,8,5', [540, 548, 556, 564]]
        : undefined
  if (delivery) row.arrivals = []
  if (test.pos) {
    const action = input(test)
    row.control = cells[action.index].id
    observe(core.request(action))
    if (test.release) actions.push({ ...action, tick: test.release })
  }
  const duration = test.feed || test.sequence ? 600 : 200
  for (let t = 1; t <= duration; t++) {
    frame = core.request({ type: 'step', count: 1, actions: actions.filter((a) => a.tick === t) })
    assert.equal(frame.tick, t)
    if (delivery)
      for (const inv of frame.inventories ?? []) {
        if (inv.cooldownOnly || cells[inv.index].pos.join() !== delivery[0]) continue
        const count = inv.items
          .filter((it) => it.id === test.feed.id)
          .reduce((n, it) => n + it.count, 0)
        if (count > row.arrivals.length) {
          assert.equal(count, row.arrivals.length + 1)
          row.arrivals.push(t)
        }
      }
    observe(frame)
  }
  const sim = core.sim
  assert.deepEqual(
    inventory(sim.cells, sim.world.bodies.values()),
    initial,
    'Inventory totals by id changed',
  )
  if (test.feed) {
    row.inBodies = Array.from(sim.world.bodies.values()).flatMap((b) => {
      const cargo =
        b.cargo?.filter((i) => i.id === test.feed.id).reduce((n, i) => n + i.count, 0) ?? 0
      const count = cargo + (b.item?.id === test.feed.id ? b.item.count : 0)
      return count
        ? [{ id: b.id, count, pos: b.pos.map((n) => +n.toFixed(3)), state: b.state }]
        : []
    })
    row.left = sim.cells[feedIndex].stock.items
      .filter((i) => i.id === test.feed.id)
      .reduce((n, i) => n + i.count, 0)
    row.source = cells[feedIndex].id
    if (cells[feedIndex].stock.pair !== undefined) {
      const other = sim.cells[cells[feedIndex].stock.pair]
      row.otherHalf = other.stock.items
        .filter((i) => i.id === test.feed.id)
        .reduce((n, i) => n + i.count, 0)
    }
    row.destinations = sim.cells.flatMap((c, i) => {
      if (i === feedIndex || !c.stock) return []
      const count = (s) => s.items.reduce((n, it) => n + (it.id === test.feed.id ? it.count : 0), 0)
      const delta = count(c.stock) - count(cells[i].stock)
      return delta ? [{ id: c.id, pos: c.pos, delta }] : []
    })
    if (delivery) {
      assert.deepEqual(row.arrivals, delivery[1])
      assert.equal(row.left, 0)
      assert.deepEqual(
        row.destinations.map((d) => [d.pos.join(), d.delta]),
        [[delivery[0], 4]],
      )
    }
    if (test.feed.p.join() === '4,40,33') assert.equal(row.left, 4)
  }
  return {
    ...row,
    gt: frame.tick,
    changed: changed.size,
    pistons: pistons.size,
    stores: stores.size,
    ...frame.totals,
    reviews: frame.reviews ?? [],
    pending: frame.pending,
    ms: Math.round(performance.now() - started),
  }
}
mkdirSync('test-output', { recursive: true })
for (const file of files) {
  const name = basename(file)
  const row = { name, section: / X\d+-/.test(name), runs: [] }
  results.push(row)
  try {
    const source = decode(readFileSync(join(dir, file)), name)
    const entities = source.parts.filter((p) => p.kind === 'entity')
    Object.assign(row, {
      version: source.version,
      parts: source.parts.length,
      entities: entities.length,
      bodies: bodySpecs(entities).length,
      tnt: source.parts.filter((b) => b.id === 'minecraft:tnt').length,
    })
    requireSimulationSize(row.parts)
    row.editingLocked = row.parts > editingParts
    requireEditingSize(row.parts)
    const scene = { ...source, parts: simulationParts(source) }
    row.merged = row.parts - scene.parts.length
    const blocks = scene.parts.filter((p) => p.kind === 'block')
    const spec = describeCircuit(blocks, network(scene.parts))
    Object.assign(row, {
      stocks: spec.cells.filter((c) => c.stock).length,
      filled: spec.cells.filter((c) => c.stock?.items.length).length,
      excluded: spec.excluded,
      unsupported: spec.unsupported,
    })
    for (const test of [{}, ...trials(name, blocks)]) {
      try {
        const r = run(scene, test)
        row.runs.push(r)
        console.log(
          name,
          test.pos ?? test.feed?.p ?? '-',
          r.gt,
          'gt',
          r.writes,
          'writes',
          r.pistons,
          'pistons',
          r.primed,
          'TNT',
          r.moved ?? 0,
          r.ejected ?? 0,
          r.collected ?? 0,
          'flow',
          r.left ?? '-',
          'left',
          r.ms,
          'ms',
        )
      } catch (e) {
        row.runs.push({ ...test, error: e.message })
        console.error(name, test, e.stack)
        process.exitCode = 1
      }
    }
  } catch (e) {
    row.error = e.message
    console.error(name, e.stack)
    process.exitCode = 1
  }
  writeFileSync(
    'test-output/final-machines.json',
    JSON.stringify({ lensVersion, results }, null, 2),
  )
}
const legacy = results.filter((r) => !furnaceNames.has(r.name))
assert.equal(results.filter((r) => r.editingLocked).length, 0)
assert.ok(results.every((r) => r.runs.length && r.runs.every((t) => !t.error)))
assert.equal(results.filter((r) => r.section).length, 12)
assert.equal(legacy.length, 26)
assert.equal(results.length, legacy.length + furnaceNames.size)
console.log(
  results.length,
  'files',
  results.reduce((n, r) => n + r.runs.length, 0),
  'runs',
)
