// Local Lens-to-Lens comparisons. Do not include any of these replays in the distribution.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import assert from 'node:assert/strict'
import { decode, sameData } from '../src/litematic.ts'
import { edited, overlappingBlocks, editBytes } from '../src/editing.ts'
import { decodeRecording, encodeRecording, lensVersion } from '../src/recording.ts'
import { exportSchematic } from '../src/schematic.ts'
import { destination, transformedBounds, transform } from '../src/selection.ts'
import { simulationParts, describeCircuit } from '../src/circuit.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { network } from '../src/inspection.ts'
import { pistonLayout } from '../src/pistons.ts'
import { bodySpecs } from '../src/motion.ts'
import { rules } from '../src/compatibility.ts'
import { record } from './region-fixture.mjs'
const root = process.argv[2] ?? '../lens_final_test'
const files = readdirSync(root, { recursive: true })
  .filter((f) => /^\d+FTL-\S+\.litematic$/.test(basename(f)))
  .sort()
const buttons = { 320: [151, 3, 78], 360: [129, 6, 69], 840: [125, 7, 73], 960: [127, 26, 84] }
assert.equal(files.length, 4)
const results = []
function absoluteNBT(p) {
  if (!p.nbt) return
  if (p.kind === 'block') {
    const { x, y, z, ...rest } = p.nbt
    return rest
  }
  const { Pos, ...rest } = p.nbt
  const origin = p.pos.map((n, i) => Math.round(n - Pos[i]))
  for (const [i, k] of ['TileX', 'TileY', 'TileZ'].entries()) if (k in rest) rest[k] += origin[i]
  if (rest.block_pos instanceof Int32Array)
    rest.block_pos = rest.block_pos.map((n, i) => n + origin[i])
  return rest
}
function check(scene, expected) {
  assert.equal(scene.parts.length, expected.parts.length)
  const byPos = new Map()
  for (const p of expected.parts) {
    const key = p.kind + p.pos.join()
    if (!byPos.has(key)) byPos.set(key, [])
    byPos.get(key).push(p)
  }
  for (const p of scene.parts) {
    const key = p.kind + p.pos.join()
    const group = byPos.get(key)
    const at = group?.findIndex(
      (q) =>
        q.id === p.id &&
        sameData(q.state, p.state) &&
        sameData(q.items, p.items) &&
        sameData(absoluteNBT(q), absoluteNBT(p)),
    )
    assert.ok(at >= 0, key + ' ' + p.id)
    group.splice(at, 1)
  }
}
async function roundTrip(base, source, past, scene, stem) {
  const bytes = await encodeRecording(base.name, source, record(past))
  const saved = await decodeRecording(bytes)
  assert.deepEqual(saved.record.edits, past)
  check(saved.scene, scene)
  const file = exportSchematic({ base, past, future: [] }, source)
  check(decode(file, base.name), scene)
  if (stem) writeFileSync('test-output/' + stem + '-' + lensVersion + '.lens', bytes)
  return { editBytes: editBytes(past), lens: bytes.length, schematic: file.length }
}
function run(scene, button, op, origin = 0) {
  const parts = simulationParts(scene),
    blocks = parts.filter((p) => p.kind === 'block')
  const cells = pistonLayout(describeCircuit(blocks, network(blocks)).cells)
  const bodies = bodySpecs(parts.filter((p) => p.kind === 'entity'))
  const core = new DebuggerCore()
  const point = op ? destination(op, button, op.to, op) : button
  const index = cells.findIndex((c) => !c.hidden && c.pos.join() === point.join())
  assert.ok(cells[index]?.id.endsWith('button'), point.join())
  const bounds = op && transformedBounds(op, op.to, op)
  const inverse = op && { mirror: op.mirror, turns: (4 - op.turns) % 4 }
  const restore = (p) => (op ? destination(bounds, p, op.min, inverse) : p)
  core.request({
    type: 'load',
    cells,
    options: {
      physics: true,
      transport: true,
      daylight: false,
      origin: [origin, 0, 0],
      refreshOnLoad: false,
      chunks: {},
      ...rules(scene.version, 'auto'),
    },
    bodies,
    probes: [],
  })
  // The UI retains only the first 96 writes per tick. Tap the same callback
  // in the offline harness to compare the complete order without changing Lens.
  const pistonStates = [],
    seq = [],
    counts = [],
    switches = [],
    trace = []
  const original = core.sim.onWrite
  const events = []
  core.sim.onWrite = (index, before, after, props, detail) => {
    const p = core.sim.cells[index]
    const state = op ? transform({ id: p.id, state: props }, inverse).state : props
    events.push(
      [
        restore(p.pos).join(),
        core.sim.phase,
        before,
        after,
        JSON.stringify(Object.entries(state).sort()),
      ].join('/'),
    )
    original(index, before, after, props, detail)
  }
  for (let t = 0; t <= 200; t++) {
    events.length = 0
    const f = core.request(
      t === 0
        ? { type: 'input', index, control: 'toggle', value: 0 }
        : { type: 'step', count: 1, actions: [] },
    )
    const sample = f.samples[0]
    counts.push(sample.total)
    assert.equal(sample.total, events.length, 'truncated micro trace at ' + t)
    trace.push(events.join(';'))
    const changes = f.changes
      .map(({ index: i, state, level, piston, hidden }) => {
        const p = core.sim.cells[i]
        const props = op ? transform({ id: p.id, state }, inverse).state : state
        return [
          restore(p.pos).join(),
          p.id,
          JSON.stringify(Object.entries(props || {}).sort()),
          piston?.action,
          hidden,
          level,
        ].join('/')
      })
      .sort()
    seq.push(changes.join(';'))
    const actions = f.changes.filter((c) => c.piston?.action)
    switches.push(actions.length)
    pistonStates.push(
      actions
        .map((c) => restore(core.sim.cells[c.index].pos).join() + '/' + c.piston.action)
        .sort()
        .join(';'),
    )
  }
  return {
    point,
    seq,
    counts,
    switches,
    pistonStates,
    trace,
    total: counts.reduce((a, b) => a + b, 0),
  }
}
function firstDifference(a, b) {
  const tick = a.findIndex((v, i) => v !== b[i])
  if (tick === -1) return null
  const x = a[tick].split(';'),
    y = b[tick].split(';')
  let n = 0
  while (x[n] === y[n] && n < x.length) n++
  return { tick, at: n + 1, before: x[n] ?? null, after: y[n] ?? null }
}
function compare(ref, r) {
  const diff = (field) => ref[field].flatMap((v, i) => (v === r[field][i] ? [] : [i]))
  return {
    button: r.point,
    total: r.total,
    countChanges: diff('counts').map((t) => [t, ref.counts[t], r.counts[t]]),
    orderedTrace: diff('trace'),
    changedCells: diff('seq'),
    pistonCount: diff('switches'),
    pistonActions: diff('pistonStates'),
    firstPistonChange: firstDifference(ref.pistonStates, r.pistonStates),
    firstWriteChange: firstDifference(ref.trace, r.trace),
  }
}
for (const path of files) {
  const name = basename(path),
    id = name.split('FTL')[0]
  const source = readFileSync(join(root, path)),
    base = decode(source, name)
  const groups = overlappingBlocks(base.parts)
  const row = {
    name,
    parts: base.parts.length,
    duplicates: groups.size,
    withNBT: [...groups.values()].filter((g) => g[0].nbt).length,
  }
  const point = buttons[id]
  const ref = run(base, point)
  row.total = ref.total
  const prefix = []
  if (id === '320') {
    assert.equal(groups.size, 1785)
    const pos = [140, 99, 29]
    assert.deepEqual(
      groups.get(pos.join()).map((p) => [p.region, p.id]),
      ['A', 'B'].map((s) => ['320FTL-BED-' + s, 'minecraft:gray_stained_glass']),
    )
    assert.throws(() => edited(base, [{ pos }]), /重叠/)
    prefix.push({ op: 'deduplicate' })
    const merged = edited(base, prefix)
    assert.equal(merged.parts.length, 131806)
    assert.equal(overlappingBlocks(merged.parts).size, 0)
    row.merge = await roundTrip(base, source, prefix, merged, '320FTL-merge')
    const again = run(merged, point)
    assert.deepEqual(again, ref)
    const erased = decode(
      exportSchematic({ base, past: [...prefix, { pos }], future: [] }, source),
      name,
    )
    assert.equal(erased.parts.length, 131805)
    assert.ok(!erased.parts.some((p) => p.pos.join() === pos.join()))
    row.erased = pos
  } else assert.equal(groups.size, 0)
  const { min, max } = base
  for (const [mode, dx, turns, mirror] of [
    ['shift1', 1, 0, 'none'],
    ['shift16', 16, 0, 'none'],
    ['rotate', 0, 1, 'none'],
    ['mirror', 0, 0, 'x'],
  ]) {
    const op = {
      op: 'move',
      order: 'source',
      min,
      max,
      to: [min[0] + dx, min[1], min[2]],
      turns,
      mirror,
      entities: true,
      overwrite: false,
    }
    const past = [...prefix, op]
    const scene = edited(base, past)
    assert.equal(scene.parts.length, base.parts.length - groups.size)
    const outcome = run(scene, point, op)
    row[mode] = compare(ref, outcome)
    if (mode === 'shift1') {
      row.originMinus1 = compare(ref, run(scene, point, op, -1))
      assert.deepEqual(row.originMinus1.orderedTrace, [])
      assert.deepEqual(row.originMinus1.changedCells, [])
    }
    row[mode].files = await roundTrip(
      base,
      source,
      past,
      scene,
      mode === 'rotate' && id === '960' ? '960FTL-rotate' : undefined,
    )
    console.log(
      id,
      mode,
      'events',
      ref.total,
      outcome.total,
      'different ticks (trace, cells, pistons)',
      row[mode].orderedTrace.length,
      row[mode].changedCells.length,
      row[mode].pistonActions.length,
    )
  }
  assert.ok(source.equals(readFileSync(join(root, path))))
  results.push(row)
  writeFileSync(
    'test-output/region-machines-' + lensVersion + '.json',
    JSON.stringify({ lensVersion, gt: 200, results }, null, 2),
  )
}
