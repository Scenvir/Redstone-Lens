// Offline, optional. Compare accelerated sampling with individual steps on the same circuits.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decode } from '../src/litematic.ts'
import { network } from '../src/inspection.ts'
import { component, describeCircuit, isInput, maxProbes, updateLimit } from '../src/circuit.ts'
import { DebuggerCore, History } from '../src/tracing.ts'
import { bodySpecs } from '../src/motion.ts'
import { fuelTicks, resultOf } from '../src/furnace.ts'

const folders = process.argv.slice(2)
if (!folders.length) throw Error('Pass at least one folder of local .litematic files')
const totals = {
  passed: 0,
  withProbes: 0,
  inputs: 0,
  largest: 0,
  writes: 0,
  peak: 0,
  withBodies: 0,
  bodies: 0,
  withTransport: 0,
  moved: 0,
  ejected: 0,
  collected: 0,
  fuels: 0,
  smelted: 0,
}
function check(bytes) {
  const scene = decode(bytes, 'fixture')
  const { cells } = describeCircuit(scene.parts, network(scene.parts))
  const probes = [],
    inputs = []
  cells.forEach(({ id }, index) => {
    const k = component(id)
    if (isInput(k) && inputs.length < 3) inputs.push(index)
    if (k !== 'passive' && probes.length < maxProbes)
      probes.push({ index, slot: probes.length, target: 15, trigger: 'off' })
  })
  const batch = new DebuggerCore(),
    single = new DebuggerCore(),
    history = new History()
  const both = (request) => {
    const result = structuredClone(batch.request(request))
    assert.deepEqual(result, structuredClone(single.request(request)))
    history.append(result)
  }
  const bodies = bodySpecs(scene.parts.filter((p) => p.kind === 'entity'))
  // Track every container and active dropped stack by stable identity. Checking
  // the net delta for each item id catches losses that a grand total would hide.
  const stocks = new Map(),
    drops = new Map()
  for (const [i, c] of cells.entries()) if (c.stock) stocks.set(i, c.stock.items)
  for (const b of bodies) if (b.item) drops.set(b.index, b.item)
  const cargo = new Map(bodies.filter((b) => b.cargo).map((b) => [b.index, b.cargo]))
  const net = new Map()
  const account = (id, count) => net.set(id, (net.get(id) ?? 0) + count)
  // Observe only the single-step run. Inspect each furnace just before its
  // tick, after any scheduled droppers but before a hopper can take the result.
  // The public update list can truncate at 96 entries, so it cannot be used
  // as a complete record of fuel use or completed recipes.
  function auditFurnaces(sim) {
    const transport = sim.transport
    if (!transport || !cells.some((c) => c.stock?.furnace)) return
    const smelt = transport.smelt.bind(transport)
    transport.smelt = (i) => {
      const stock = sim.cells[i].stock
      const input = stock.items.find((it) => it.slot === 0)
      const fuel = stock.items.find((it) => it.slot === 1)
      const { burn, progress, duration } = stock.furnace
      smelt(i)
      let bucket = fuel?.id === 'minecraft:bucket'
      if (stock.furnace.burn > Math.max(0, burn - 1)) {
        assert(fuel && burn <= 1 && fuelTicks(fuel) === stock.furnace.burn)
        account(fuel.id, 1)
        if (fuel.id === 'minecraft:lava_bucket') {
          account('minecraft:bucket', -1)
          bucket = true
        }
        totals.fuels++
      }
      if (input && (stock.items.find((it) => it.slot === 0)?.count ?? 0) < input.count) {
        const result = resultOf(input)
        assert(result && stock.furnace.burn > 0 && progress + 1 === duration)
        account(input.id, 1)
        account(result, -1)
        if (result === 'minecraft:sponge' && bucket) {
          account('minecraft:bucket', 1)
          account('minecraft:water_bucket', -1)
        }
        totals.smelted++
      }
    }
  }
  function conserve(frame) {
    if (!frame.totals) return
    const add = (it, k) => {
      if (it) account(it.id, k * it.count)
    }
    for (const { index, items } of frame.inventories ?? []) {
      stocks.get(index).forEach((it) => add(it, -1))
      items.forEach((it) => add(it, 1))
      stocks.set(index, items)
    }
    for (const e of frame.entities ?? []) {
      if (e.cargo) {
        cargo.get(e.index).forEach((it) => add(it, -1))
        e.cargo.forEach((it) => add(it, 1))
        cargo.set(e.index, e.cargo)
      }
      add(drops.get(e.index), -1)
      if (e.removed) drops.delete(e.index)
      else if (e.item) {
        drops.set(e.index, e.item)
        add(e.item, 1)
      }
    }
    for (const [id, diff] of net) assert.equal(diff, 0, id + ' at ' + frame.tick + ' gt')
    net.clear()
    if (frame.tick === 200) {
      totals.withTransport++
      for (const k of ['moved', 'ejected', 'collected']) totals[k] += frame.totals[k]
    }
  }
  totals.bodies += bodies.length
  if (bodies.length) totals.withBodies++
  both({ type: 'load', cells, probes, bodies })
  auditFurnaces(single.sim)
  for (const index of inputs)
    both({
      type: 'input',
      index,
      control: component(cells[index].id) === 'gate' ? 'toggle' : 'pulse',
      value: 12,
    })
  for (let t = 0; t < 200; t += 10) {
    const result = structuredClone(batch.request({ type: 'step', count: 10 }))
    assert.equal(result.tick, t + 10)
    assert.equal(result.samples.length, 10)
    const changes = new Map()
    const entities = new Map()
    const inventories = new Map()
    for (let i = 0; i < 10; i++) {
      const frame = single.request({ type: 'step', count: 1 })
      conserve(frame)
      assert.deepEqual(result.samples[i], frame.samples[0])
      for (const change of frame.changes) changes.set(change.index, change)
      for (const change of frame.entities ?? []) entities.set(change.index, change)
      for (const delta of frame.inventories ?? []) inventories.set(delta.index, delta)
      if (i === 9) {
        assert.equal(result.pending, frame.pending)
        assert.deepEqual(result.totals, frame.totals)
      }
    }
    assert.deepEqual(result.changes, [...changes.values()])
    assert.deepEqual(result.entities ?? [], structuredClone([...entities.values()]))
    assert.deepEqual(result.inventories ?? [], structuredClone([...inventories.values()]))
    for (const body of entities.values())
      assert([...body.pos, ...body.velocity].every(Number.isFinite))
    history.append(result)
  }
  assert.equal(history.rows.length, 201)
  for (let t = 0; t <= 200; t++) {
    const row = history.at(t)
    assert.equal(row.tick, t)
    assert.equal(Object.keys(row.values).length, probes.length)
    assert.equal(row.updates.length, Math.min(updateLimit, row.total))
    for (const p of probes) {
      const v = row.values[p.index]
      assert(Number.isInteger(v) && v >= 0 && v <= 15)
    }
    totals.writes += row.total
    totals.peak = Math.max(totals.peak, row.total)
  }
  if (probes.length) totals.withProbes++
  totals.inputs += inputs.length
  totals.largest = Math.max(totals.largest, cells.length)
  totals.passed++
}
for (const folder of folders) {
  const files = readdirSync(folder, { recursive: true }).filter((f) => /\.litematic$/i.test(f))
  for (const file of files) check(readFileSync(join(folder, file)))
}
assert(totals.passed > 0, 'No test schematics found')
console.log('PASS 200 gt: individual vs batched samples, changes and pending count', totals)
