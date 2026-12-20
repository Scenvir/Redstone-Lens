import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fixture, timingDemo, observerClocks, routes, logistics } from './fixtures.mjs'
import { Lens } from '../api/lens.mjs'
import { decodeRecording, encodeRecording, lensVersion } from '../src/recording.ts'

const source = fixture(timingDemo()).buffer
test('script API finds input by local coordinates, runs to a condition and preserves scheduled order on restore', async () => {
  const s = await Lens.from(source, { origin: [-100, 60, 0] })
  assert.equal(Lens.version, lensVersion)
  assert.deepEqual(s.info().origin, [-100, 60, 0])
  assert.equal(s.at(-1, 0, 0), undefined)
  const lamp = s.probe(s.at(6, 1, 0))
  assert.equal(lamp, s.find('minecraft:redstone_lamp')[0])
  assert.equal(
    s.runUntil(() => lamp.power === 0, 0),
    true,
  )
  s.at(0, 1, 0).toggle()
  const snapshot = s.snapshot()
  const pending = s.scheduledTicks()
  assert.equal(pending.block[0].due, 2)
  pending.block[0].due = 100
  assert.equal(s.scheduledTicks().block[0].due, 2)
  assert.equal(
    s.runUntil(() => lamp.power > 0, 10),
    true,
  )
  assert.equal(s.tick, 2)
  const first = lamp.history()
  const edge = first.events.find((e) => e.after === 15)
  const path = lamp.traceCause(edge.tick, edge.order)
  assert.equal(path.stop, 'input')
  assert.equal(path.steps.at(-1).id, 'lever')
  assert.deepEqual(s.trace(edge.tick, edge.order), path)
  assert.equal(lamp.inputs().at(-1).inputs[0].level > 0, true)
  const event = s.micro().events.find((e) => e.order === edge.order)
  assert.equal(event.index, lamp.index)
  assert.throws(() => s.at(0, 1, 0).traceCause(edge.tick, edge.order))
  s.unprobe(lamp)
  s.restore(snapshot)
  assert.equal(s.probes[0], lamp)
  assert.equal(
    s.runUntil(() => lamp.power > 0, 1),
    false,
  )
  assert.equal(s.tick, 1)
  s.step()
  assert.deepEqual(lamp.history(), first)
  assert.equal(s.scan(0).length, 15)
  const imported = await Lens.from(await s.serialize())
  assert.deepEqual(imported.probes[0].read(), lamp.read())
  assert.deepEqual(imported.micro(), s.micro())
})

test('opening a saved timeline earlier preserves later inputs until the first branch and restores it repeatedly', async () => {
  const s = await Lens.from(source)
  const lever = s.at(0, 1, 0)
  s.step(4)
  lever.toggle()
  const z = await Lens.from(await s.serialize(), { tick: 1 })
  const token = z.snapshot()
  const handle = z.at(0, 1, 0)
  z.step(3)
  assert.equal(handle.power, 15)
  z.restore(token)
  handle.pulse(0)
  z.step(3)
  assert.equal(handle.power, 0)
  assert.equal(handle.history().pulses[0].width, 0)
  const branch = await Lens.from(await z.serialize())
  assert.equal(branch.at(0, 1, 0).power, 0)
  z.restore(token)
  z.step(3)
  assert.equal(handle.power, 15)
  assert.throws(() => s.restore(token))
  assert.throws(() => s.probe(handle))
})

test('handles follow a pushed observer while coordinate lookup follows occupancy', async () => {
  const s = await Lens.from(fixture(observerClocks()).buffer)
  const observer = s.probe(s.at(2, 2, 3))
  const start = s.snapshot()
  s.at(3, 1, 3).toggle()
  s.step(30)
  assert.equal(s.at(2, 3, 3), observer)
  assert.equal(s.at(2, 2, 3).id, 'piston_head')
  assert.equal(observer.history().rhythm.period, 4)
  s.restore(start)
  assert.deepEqual(observer.pos, [2, 2, 3])
  assert.equal(s.at(2, 3, 3), undefined)
})

test('inventory copies, entity and transport replay and saved edits are isolated', async () => {
  const bytes = fixture(routes()).buffer
  const s = await Lens.from(bytes)
  const barrel = s.at(3, 9, 2)
  const baseline = barrel.read()
  assert.equal(baseline.inventory[0].count, 16)
  barrel.inventory[0].count = 900
  assert.deepEqual(barrel.read(), baseline)
  const start = s.snapshot()
  s.step(45)
  const remaining = barrel.read()
  assert.notDeepEqual(remaining.inventory, baseline.inventory)
  const after = s.micro()
  s.restore(start)
  assert.deepEqual(barrel.read(), baseline)
  s.step(45)
  assert.deepEqual(barrel.read(), remaining)
  assert.deepEqual(s.micro(), after)
  const record = (await decodeRecording(await Lens.from(source).then((r) => r.serialize()))).record
  const edits = [{ pos: [0, 0, 0], block: { id: 'minecraft:glass', state: {} } }]
  const editing = await encodeRecording('编辑.litematic', source, {
    ...record,
    editing: true,
    edits,
  })
  const api = await Lens.from(editing)
  assert.equal(api.at(0, 0, 0).id, 'glass')
  api.step()
  const saved = await decodeRecording(await api.serialize())
  assert.equal(saved.record.editing, undefined)
  assert.deepEqual(saved.record.edits, edits)
  assert.equal(saved.record.tick, 1)
})

test('a dropper creates a readable item at gt 4 and the hopper collects it at gt 7', async () => {
  const s = await Lens.from(fixture(logistics()).buffer, { throwChoice: '1.21.4' })
  s.at(1, 3, 1).pulse(1)
  s.step(3)
  assert.deepEqual(s.entities(), [])
  s.step()
  const [drop] = s.entities()
  assert.equal(drop.item.id, 'minecraft:diamond')
  assert.equal(s.info().simulatedEntities, 1)
  const start = s.snapshot()
  drop.item.count = 900
  drop.pos[0] = 123
  assert.equal(s.entities()[0].item.count, 1)
  assert.notEqual(s.entities()[0].pos[0], 123)
  assert.throws(() => s.launch(drop.index, [0, 5, 0]))
  const velocity = [0.1, 0.2, 0]
  s.launch(drop.index, velocity)
  velocity[1] = 3
  assert.equal(s.entities()[0].velocity[1], 0.2)
  const bytes = await s.serialize()
  const copy = await Lens.from(bytes)
  assert.deepEqual(copy.entities(), s.entities())
  assert.equal(copy.info().throwChoice, '1.21.4')
  await assert.rejects(Lens.from(bytes, { physics: false }))
  s.restore(start)
  s.step(2)
  s.at(2, 1, 0).toggle()
  s.step()
  assert.deepEqual(s.entities(), [])
  assert.throws(() => s.launch(drop.index, [0, 0, 0]))
  assert.equal(s.at(2, 1, 1).inventory[0].count, 1)
})

test('bad controls, values and callbacks fail without advancing or recording actions', async () => {
  const s = await Lens.from(source)
  const before = await s.serialize()
  assert.throws(() => s.runUntil(() => s.step(), 1))
  assert.throws(() => s.runUntil(() => 1, 1))
  assert.throws(() => s.at(0, 1, 0).pulse(-1))
  assert.throws(() => s.at(6, 1, 0).toggle())
  assert.throws(() => s.at(0, 1, 0).input('bad'))
  assert.throws(() => s.step(-1))
  assert.throws(() => s.at(0.5, 1, 0))
  assert.throws(() => s.scan(4))
  assert.throws(() => s.micro(3))
  assert.throws(() => s.trace(0, 9000))
  await assert.rejects(Lens.from(source, { tick: -1 }))
  await assert.rejects(Lens.from(source, { throwChoice: 'invalid' }))
  assert.deepEqual(await s.serialize(), before)
})

test('CLI accepts paths with spaces, emits JSON or CSV, refuses overwrite and bad options', async () => {
  mkdirSync('test-output', { recursive: true })
  const dir = mkdtempSync('test-output/cli-')
  const path = dir + '/空 格.litematic'
  const result = dir + '/result.lens'
  writeFileSync(path, source)
  const run = (...args) =>
    spawnSync(process.execPath, ['api/lens-cli.mjs', ...args], {
      encoding: 'utf8',
      windowsHide: true,
    })
  const out = run(path, '--at', '0,1,0', '--probe', '--toggle', '--step', '2', '--save', result)
  assert.equal(out.status, 0, out.stderr)
  assert.equal(JSON.parse(out.stdout).power, 15)
  const saved = readFileSync(result)
  assert.equal((await Lens.open(result)).probes[0].power, 15)
  assert.deepEqual(JSON.parse(run(path, '--entities').stdout), [])
  assert.equal(run(path, '--save', result).status, 1)
  assert.deepEqual(readFileSync(result), saved)
  assert.match(run(result, '--at', '6,1,0', '--csv').stdout, /gt,order,phase/)
  assert.equal(run(path, '--pulse', '2').status, 1)
  assert.equal(run(path, '--step', '2.5').status, 1)
  assert.equal(run(path, '--at', '6,1,0', '--toggle').status, 1)
  assert.equal(run(path, '--bogus').status, 1)
})
