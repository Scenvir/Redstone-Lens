// Local furnace corpus. The Java harness imports exactly these same copies.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, furnaceFiles } from './furnace-fixtures.mjs'
import { network } from '../src/inspection.ts'
import { describeCircuit, simulationParts } from '../src/circuit.ts'
import { pistonLayout } from '../src/pistons.ts'
import { bodySpecs } from '../src/motion.ts'
import { rules } from '../src/compatibility.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'
import { inventory } from './stock-audit.mjs'
const root = process.argv[2] ?? '../lens_final_test'
const out = 'test-output'
mkdirSync(out, { recursive: true })
const files = furnaceFiles(root).filter((f) => f.includes(process.argv[3] ?? ''))
assert.ok(files.length)
for (const file of files) {
  const modes =
    process.argv.length > 4
      ? process.argv.slice(4)
      : file.includes('Liuyun')
        ? ['Idle', 'Button', 'Full', 'Hopper', 'Box', 'BoxOn']
        : ['Idle', 'Button', 'Full', 'Hopper']
  for (const mode of modes) {
    const { name, key, n, raw, parts, pos, ticks, extraFuel } = fixture(root, file, mode)
    const actions = []
    if (pos) {
      const index = parts
        .filter((p) => p.kind === 'block')
        .findIndex((b) => b.pos.join() === pos.join())
      assert.ok(index >= 0)
      actions.push({ type: 'input', tick: 0, index, control: 'toggle', value: 0 })
    }
    const rec = {
      tick: ticks,
      end: ticks,
      speed: 20,
      origin: [0, 0, 0],
      physics: true,
      transport: true,
      daylight: false,
      refreshOnLoad: false,
      throwChoice: 'auto',
      initialChunks: {},
      actions,
      probes: [],
      scopeOpen: false,
    }
    const bytes = await encodeRecording(name, raw, rec)
    const { scene, record } = await decodeRecording(bytes)
    const all = simulationParts(scene),
      blocks = all.filter((p) => p.kind === 'block')
    const spec = describeCircuit(blocks, network(all))
    const cells = pistonLayout(spec.cells)
    const bodies = bodySpecs(all.filter((p) => p.kind === 'entity'))
    const initial = inventory(cells, bodies)
    const core = new DebuggerCore()
    const options = {
      ...record,
      chunks: record.initialChunks,
      ...rules(scene.version, 'auto'),
    }
    let frame = core.request({ type: 'load', cells, bodies, options, probes: [] })
    const live = core.sim.cells,
      world = core.sim.world
    const feedLines = new Set(
      blocks
        .filter((b) => b.id === 'minecraft:hopper')
        .map(({ pos: [x, y, z] }) => [x, y - 1, z].join()),
    )
    const ovens = live.filter((c) => !c.hidden && c.id === 'furnace' && feedLines.has(c.pos.join()))
    assert.equal(ovens.length, n)
    assert.ok(ovens.every((c) => c.stock?.furnace))
    const main = new Set(ovens)
    const production = [],
      ignition = [],
      milestones = []
    const expected = []
    if (mode === 'Button' && !file.includes('Liuyun')) {
      const [x, y, z] = pos
      expected.push(
        [2, [x, y, z - 2].join(), 'extended', 'true'],
        [4, [x + 1, y - 1, z - 2].join(), 'powered', 'false'],
        [6, [x + 2, y - 1, z - 2].join(), 'powered', 'false'],
        [8, [x + 4, y - 2, z - 1].join(), 'enabled', 'true'],
      )
    } else if (mode === 'BoxOn') {
      expected.push(
        [25, '7,28,50', 'extended', 'true'],
        [27, '5,28,49', 'south', 'true'],
        [28, '9,25,50', 'extended', 'true'],
        [29, '4,28,49', 'powered', 'true'],
        [139, '6,29,47', 'triggered', 'true'],
        [143, '6,29,47', 'placed', '5,29,47'],
      )
    }
    // A cart may remove a finished product on the very tick it is smelted.
    // Count the completion event and retain the position for Java comparison.
    const trace = core.sim.onWrite
    core.sim.onWrite = (index, before, after, props, detail) => {
      trace?.(index, before, after, props, detail)
      const c = live[index],
        t = core.sim.tick
      if (main.has(c)) {
        if (props.lit === 'true') ignition.push([t, c.pos.join()])
        if (detail?.startsWith('烧炼完成 · '))
          production.push([t, c.pos.join(), detail.split(' · ')[1]])
      }
      const next = expected[milestones.length]
      if (!next || c.pos.join() !== next[1]) return
      const value =
        next[2] === 'placed' ? detail?.match(/^放置潜影盒 · (.+)$/)?.[1] : props[next[2]]
      if (value === next[3]) milestones.push([t, next[1], next[2], value])
    }
    for (const a of record.actions) frame = core.request(a)
    const litByTick = {},
      glassByTick = {},
      unlitByTick = {},
      seen = new Set(),
      products = new Set(),
      off = new Set()
    const inc = (counts, t) => (counts[t] = (counts[t] ?? 0) + 1)
    let peakBodies = world.bodies.size
    const controls = [],
      points = []
    const start = performance.now()
    for (let t = 1; t <= ticks; t++) {
      frame = core.request({ type: 'step', count: 1 })
      assert.equal(frame.tick, t)
      peakBodies = Math.max(peakBodies, world.bodies.size)
      for (const { index } of frame.changes) {
        const c = live[index]
        if (c.id === 'furnace' && c.state.lit === 'true' && !seen.has(index)) {
          seen.add(index)
          inc(litByTick, t)
        }
        if (c.id === 'furnace' && c.state.lit === 'false' && seen.has(index) && !off.has(index)) {
          off.add(index)
          inc(unlitByTick, t)
        }
      }
      for (const { index, items, cooldownOnly } of frame.inventories ?? []) {
        if (cooldownOnly) continue
        const c = live[index]
        if (
          c.id === 'furnace' &&
          items.some((it) => it.slot === 2 && it.id === 'minecraft:glass') &&
          !products.has(index)
        ) {
          products.add(index)
          inc(glassByTick, t)
        }
        if (
          mode.startsWith('Box') &&
          ['8,30,46', '8,29,46', '7,29,46', '6,29,46', '6,29,47', '5,29,47'].includes(
            c.pos.join(),
          ) &&
          controls.length < 30
        )
          controls.push([t, c.pos.join(), items.length])
      }
      if ([1, 2, 3, 199, 200, 201, 202, 203, ticks].includes(t) || t % 300 === 0) {
        let lit = 0,
          sand = 0,
          glass = 0,
          fuel = 0,
          inputs = 0,
          outputs = 0
        for (const c of ovens) {
          if (c.state.lit === 'true') lit++
          for (const i of c.stock.items) {
            if (i.slot === 1) fuel += i.count
            if (i.slot === 0) inputs += i.count
            if (i.slot === 2) outputs += i.count
            if (i.id === 'minecraft:sand') sand += i.count
            if (i.id === 'minecraft:glass') glass += i.count
          }
        }
        points.push({
          t,
          lit,
          sand,
          glass,
          fuel,
          inputs,
          outputs,
          entities: world.bodies.size,
          flow: { ...frame.totals },
        })
      }
    }
    const ms = Math.round(performance.now() - start)
    const final = inventory(live, world.bodies.values())
    const changed = {}
    for (const id of new Set([...initial.keys(), ...final.keys()])) {
      const change = (final.get(id) ?? 0) - (initial.get(id) ?? 0)
      if (change) changed[id] = change
    }
    const result = {
      lensVersion,
      name,
      key,
      n,
      mode,
      extraFuel,
      rawSHA: createHash('sha256').update(raw).digest('hex'),
      pos,
      ticks,
      ms,
      peakBodies,
      litByTick,
      glassByTick,
      unlitByTick,
      changed,
      finalFlow: frame.totals,
      capacity: frame.capacity,
      ignition,
      production,
      milestones,
      controls,
      points,
    }
    const stem = join(out, key + '-' + lensVersion)
    writeFileSync(stem + '.json', JSON.stringify(result, null, 2))
    console.log(
      key,
      ms,
      peakBodies,
      seen.size,
      products.size,
      changed,
      frame.totals,
      controls.slice(0, 7),
    )
    assert.equal(frame.totals.limited, 0)
    assert.equal(frame.capacity.failedPrime, undefined)
    assert.deepEqual(milestones, expected)
    if (mode === 'BoxOn') {
      assert.equal(seen.size, n)
      assert.equal(ignition.length, n)
      assert.equal(production.length, n)
      assert.equal(new Set(production.map(([, p]) => p)).size, n)
      for (const product of ['glass', 'charcoal', 'stone'])
        assert.equal(production.filter(([, , id]) => id === product).length, 576)
      assert.deepEqual([production[0][0], production.at(-1)[0]], [460, 753])
    } else if (mode === 'Box') {
      assert.equal(ignition.length, 0)
      assert.deepEqual(
        controls.filter(([, p]) => p === '6,29,47'),
        [[23, '6,29,47', 1]],
      )
    }
    if (mode === 'Full' || (mode === 'Hopper' && file.includes('Liuyun'))) {
      assert.equal(changed['minecraft:glass'], n)
      assert.equal(changed['minecraft:sand'], -n)
      assert.equal(seen.size, n)
      assert.equal(products.size, n)
      const fuelUsed = Object.entries(changed).reduce(
        (s, [k, v]) => s - (/_carpet$/.test(k) || k === 'minecraft:coal' ? v : 0),
        0,
      )
      assert.equal(fuelUsed, file.includes('Liuyun') ? 3 * n : n)
    } else if (mode === 'Hopper') {
      assert.equal(products.size, 0)
      assert.equal(seen.size, 0)
      assert.equal(
        live.filter(
          (c) =>
            c.id === 'hopper' &&
            c.stock?.items.some((i) => i.id === 'minecraft:sand' && i.count === 1),
        ).length,
        n,
      )
    }
    if (mode !== 'Idle') writeFileSync(stem + '.lens', bytes)
  }
}
