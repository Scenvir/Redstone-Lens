// This local test never writes the original schematic back to disk.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fixture, furnaceFiles } from '../furnace-fixtures.mjs'
import { inventory } from '../stock-audit.mjs'
import { writeNBT } from '../../src/nbt-writer.ts'
import { prepareSession } from '../../src/session-setup.ts'
import { rules } from '../../src/compatibility.ts'
import { Circuit } from '../../src/simulator.ts'

const root = process.argv[3] ?? '../lens_final_test'
const out = 'test-output/smelter'
mkdirSync(out, { recursive: true })
const file = furnaceFiles(root).find((f) => f.includes('Liuyun'))
assert.ok(file, 'missing Liuyun carpet smelter')
const { scene, parts, raw, pos, ticks, n } = fixture(root, file, 'BoxOn')
const hash = createHash('sha256').update(raw).digest('hex')
const mode = process.argv[2]
const slots = (items) =>
  items.map((it) => it.slot + ':' + it.id.slice(10) + '*' + it.count).join(' ')
if (mode === 'prepare') {
  const blocks = [],
    tags = {}
  for (const p of parts) {
    assert.equal(p.kind, 'block')
    const state = Object.entries(p.state).map(([k, v]) => k + '=' + v)
    blocks.push({ pos: p.pos, spec: p.id + (state.length ? '[' + state + ']' : '') })
    if (!p.nbt || p.id.endsWith('_sign')) continue
    if (!p.nbt.id) p.nbt.id = p.id
    tags[p.pos.join()] = p.nbt
  }
  const nbt = Buffer.from(writeNBT(tags)).toString('base64')
  console.log(file, hash, blocks.length, nbt.length)
  writeFileSync(
    out + '/plan.json',
    JSON.stringify({ hash, version: scene.version, pos, blocks, nbt, ticks, n }),
  )
} else if (mode === 'replay') {
  const { Lens } = await import('../../api/lens.mjs')
  const { decodeRecording, encodeRecording } = await import('../../src/recording.ts')
  const save = readFileSync('test-output/Furn1728CarpetBoxOn-' + Lens.version + '.lens')
  const { source, record } = await decodeRecording(save)
  assert.equal(createHash('sha256').update(source).digest('hex'), hash)
  assert.equal(record.end, ticks)
  const path = out + '/Liuyun-1728.lens'
  // Open one game tick before the first batch finishes.
  writeFileSync(path, await encodeRecording(scene.name, source, { ...record, tick: 459 }))
  const sim = await Lens.open(path)
  assert.equal(sim.tick, 459)
  const ovens = sim.find('furnace')
  assert.equal(ovens.length, n)
  const finished = () => ovens.filter((c) => c.inventory.some((it) => it.slot === 2)).length
  assert.equal(finished(), 0)
  sim.step()
  assert.ok(finished() > 0)
  sim.step(140)
  assert.equal(ovens.filter((c) => c.state.lit === 'true').length, 927)
  sim.step(ticks - sim.tick)
  assert.equal(finished(), 0)
  assert.ok(ovens.every((c) => c.state.lit === 'false'))
  console.log(path, sim.tick, sim.entities().length)
} else if (mode === 'dist') {
  const { Lens } = await import('../../dist/lens.mjs')
  const sim = await Lens.from(raw, { name: file })
  const initial = sim.snapshot(),
    lever = sim.at(...pos),
    ovens = sim.find('furnace')
  const rows = [],
    elapsed = []
  assert.equal(ovens.length, n)
  for (let round = 0; round < 5; round++) {
    if (round) sim.restore(initial)
    const start = performance.now()
    lever.toggle()
    sim.step(600)
    assert.equal(ovens.filter((c) => c.state.lit === 'true').length, 927)
    sim.step(ticks - 600)
    elapsed.push(performance.now() - start)
    assert.equal(sim.tick, ticks)
    for (const c of ovens)
      rows.push([sim.tick, c.pos.join(), c.state.lit, slots(c.inventory)].join('\t'))
    console.log(round + 1, elapsed.at(-1))
  }
  writeFileSync(out + '/dist-bench-ovens.tsv', rows.join('\n') + '\n')
  writeFileSync(out + '/dist-bench.json', JSON.stringify({ hash, ticks, elapsed }))
} else {
  assert.ok(['trace', 'bench'].includes(mode))
  const { spec, bodies } = prepareSession(scene, true, true)
  const options = {
    ...rules(scene.version, 'auto'),
    origin: [0, 0, 0],
    physics: true,
    transport: true,
    daylight: false,
  }
  const idx = spec.cells.findIndex((c) => c.pos.join() === pos.join())
  assert.ok(idx >= 0)
  const rows = [],
    previous = new Map(),
    carpets = [],
    launches = [],
    elapsed = []
  const initial = inventory(spec.cells, bodies)
  let peak = 0
  for (let round = 0; round < (mode === 'trace' ? 1 : 5); round++) {
    const sim = new Circuit(spec.cells, bodies, options)
    const ovens = sim.cells.filter((c) => c.id === 'furnace')
    assert.equal(ovens.length, n)
    function sample() {
      for (const c of ovens) {
        const values = slots(c.stock.items)
        const value = c.state.lit + '\t' + values
        if (previous.get(c) === value) continue
        rows.push(sim.tick + '\t' + c.pos.join() + '\t' + value)
        previous.set(c, value)
      }
      peak = Math.max(peak, sim.world.bodies.size)
    }
    if (mode === 'trace') {
      const register = sim.world.register.bind(sim.world)
      sim.world.register = (b) => {
        register(b)
        if (b.item?.id.endsWith('_carpet')) {
          carpets.push([sim.tick, b.pos.map(Math.floor).join(), b.item.id.slice(10)].join('\t'))
          launches.push([...b.pos, ...b.velocity, b.escapeRandom])
        }
      }
      sample()
    }
    const start = performance.now()
    sim.input(idx, 'toggle', 0)
    if (mode === 'trace') {
      for (let t = 1; t <= ticks; t++) {
        sim.step()
        sample()
      }
    } else {
      sim.step(600)
      assert.equal(ovens.filter((c) => c.state.lit === 'true').length, 927)
      sim.step(ticks - 600)
      elapsed.push(performance.now() - start)
      previous.clear()
      sample()
    }
    assert.equal(sim.transport.totals.limited, 0)
    assert.equal(sim.tick, ticks)
    assert.ok(sim.transport.totals.moved >= 26000)
    const final = inventory(sim.cells, sim.world.bodies.values())
    for (const id of ['glass', 'charcoal', 'stone']) {
      const key = 'minecraft:' + id
      assert.equal((final.get(key) ?? 0) - (initial.get(key) ?? 0), 576, key)
    }
    assert.equal(sim.reviews.has('dropLimit'), false)
    const remaining = sim.entityReadings().length
    if (mode === 'trace') {
      assert.equal(carpets.length, 25920)
      writeFileSync(out + '/lens-carpets.tsv', carpets.join('\n') + '\n')
      writeFileSync(out + '/launches.json', JSON.stringify({ hash, launches }))
    }
    const summary = {
      hash,
      ticks,
      elapsed,
      remaining,
      ...(mode === 'trace' ? { peak } : {}),
      ...sim.transport.totals,
    }
    console.log(summary)
    writeFileSync(out + '/lens-' + mode + '.json', JSON.stringify(summary))
  }
  writeFileSync(
    out + '/lens-' + (mode === 'trace' ? '' : 'bench-') + 'ovens.tsv',
    rows.join('\n') + '\n',
  )
}
