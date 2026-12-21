import test from 'node:test'
import assert from 'node:assert/strict'
import { DebuggerCore, History } from '../src/tracing.ts'
import { describeCircuit } from '../src/circuit.ts'
import { Circuit } from '../src/simulator.ts'
import { assess, rules } from '../src/compatibility.ts'
import { bodySpecs } from '../src/motion.ts'
import { network } from '../src/inspection.ts'
import { decode } from '../src/litematic.ts'
import { fixture, routes, timingDemo } from './fixtures.mjs'

const load = (parts, probes = []) => ({
  type: 'load',
  cells: describeCircuit(
    parts.filter((p) => p.kind === 'block'),
    network(parts),
  ).cells,
  bodies: bodySpecs(parts.filter((p) => p.kind === 'entity')),
  probes,
})
const toggle = (tick, index) => ({ type: 'input', tick, index, control: 'toggle', value: 0 })
const step = (count) => ({ type: 'step', count })

test('a scheduled lamp check with restored power is an event even without writes', () => {
  const core = new DebuggerCore()
  const cells = [
    { id: 'lever', pos: [0, 0, 0], state: { powered: 'false' } },
    { id: 'redstone_lamp', pos: [1, 0, 0], state: { lit: 'false' } },
  ]
  core.request({ type: 'load', cells, probes: [] })
  core.request(toggle(0, 0))
  core.request(toggle(0, 0))
  core.request(step(1))
  core.request(toggle(1, 0))
  const due = core.request({ type: 'next', actions: [] })
  assert.equal(due.tick, 4)
  assert.equal(due.samples.at(-1).total, 0)
  assert.equal(due.samples.at(-1).previousEvent, 1)
  assert.equal(core.request(step(1)).samples[0].previousEvent, 4)
})

test('held ticks wait for the chunk and a cancelled tick leaves no event', () => {
  const core = new DebuggerCore()
  const init = {
    type: 'load',
    probes: [],
    cells: [{ id: 'lever', pos: [0, 0, 0], state: { powered: 'false' } }],
  }
  const pulse = { ...toggle(0, 0), control: 'pulse', value: 3 }
  const freeze = { type: 'chunks', tick: 0, chunks: { fixed: {} } }
  const thaw = { type: 'chunks', tick: 10, chunks: {} }
  const actions = [pulse, freeze]
  core.request(init)
  core.request(pulse)
  core.request(freeze)
  const next = { type: 'next', actions: [] }
  assert.equal(core.request(next).eventSearch, 'preview')
  const trial = new DebuggerCore().request({
    ...init,
    replay: { tick: 0, actions, nextEvent: true },
  })
  assert.equal(trial.eventSearch, 'miss')
  assert.equal(core.request({ type: 'next', actions: [thaw] }).tick, 10)
  const release = core.request(next)
  assert.equal(release.tick, 11)
  assert.equal(release.samples[0].previousEvent, 10)
  core.request(pulse)
  core.request(toggle(11, 0))
  assert.equal(core.request(next).eventSearch, 'idle')
  assert.equal(core.request(step(1)).tick, 12)
})

test('event references cross the waveform window and same-tick actions keep the first breakpoint', () => {
  const init = {
    type: 'load',
    probes: [{ index: 0, slot: 0, trigger: 'change' }],
    cells: [{ id: 'lever', pos: [0, 0, 0], state: { powered: 'false' } }],
  }
  const core = new DebuggerCore()
  const actions = [toggle(5, 0), toggle(2000, 0), toggle(2000, 0)]
  const jumped = core.request({ ...init, replay: { tick: 500, actions, nextEvent: true } })
  assert.equal(jumped.tick, 2000)
  assert.equal(jumped.samples.length, 256)
  assert.equal(jumped.samples.at(-1).previousEvent, 5)
  assert.equal(jumped.samples.at(-1).transitions[0], 2)
  assert.equal(jumped.hit.after, 0)
  assert.equal(core.request(step(1)).samples[0].previousEvent, 2000)
  const back = core.request({ ...init, replay: { tick: 5, actions } })
  assert.equal(back.samples.at(-1).previousEvent, 0)
  assert.equal(back.hit, undefined)
})

test('rebuilds the end of tick zero, same-tick edges and delayed updates without stopping on old breakpoints', () => {
  const init = load(timingDemo().parts)
  const lever = init.cells.findIndex((c) => c.id === 'lever')
  const lamp = init.cells.findIndex((c) => c.id === 'redstone_lamp')
  init.probes = [
    { index: lever, slot: 0, trigger: 'change', target: 15 },
    { index: lamp, slot: 1, trigger: 'rise', target: 15 },
  ]
  const actions = [toggle(0, lever), toggle(3, lever), toggle(3, lever), toggle(5, lever)]
  const core = new DebuggerCore()
  const seek = (tick) => core.request({ ...init, replay: { tick, actions } })
  assert.equal(seek(0).samples[0].values[lever], 15)
  assert.equal(core.request(step(10)).hit.tick, 2)
  const restored = seek(3)
  assert.equal(restored.hit, undefined)
  assert.equal(restored.samples[3].transitions[lever], 2)
  assert.equal(restored.samples[3].values[lever], 15)
  assert.equal(restored.samples[3].values[lamp], 15)
  assert.equal(core.request({ ...step(20), actions: actions.slice(3) }).hit.tick, 5)
  const future = core.request(step(20))
  assert.deepEqual(seek(25).samples.slice(6), future.samples)
  seek(2)
  const early = core.request({ ...step(20), actions: actions.slice(1) })
  assert.equal(early.hit.tick, 3)
  assert.equal(early.samples[0].transitions[lever], 2)
  assert.equal(early.samples[0].values[lever], 15)
})
test('long seek keeps exactly 256 samples with current probes and retains earlier actions', () => {
  const init = load(timingDemo().parts)
  const index = init.cells.findIndex((c) => c.id === 'lever')
  init.probes = [{ index, slot: 0, trigger: 'change' }]
  const core = new DebuggerCore()
  const frame = core.request({
    ...init,
    replay: { tick: 600, actions: [toggle(0, index), toggle(599, index)] },
  })
  assert.equal(frame.samples.length, 256)
  assert.equal(frame.samples[0].tick, 345)
  assert.equal(frame.samples[0].values[index], 15)
  assert.equal(frame.samples.at(-1).values[index], 0)
  assert.equal(frame.hit, undefined)
  assert.equal(core.request(toggle(600, index)).hit.tick, 600)
})
test('discarding a partial replay leaves the paused circuit and shared projection untouched', () => {
  const f = fixture(routes())
  const original = structuredClone(load(decode(f.buffer, f.name).parts))
  const init = structuredClone(original)
  const live = new DebuggerCore()
  const control = new DebuggerCore()
  live.request(init)
  control.request(structuredClone(original))
  assert.deepEqual(live.request(step(8)), control.request(step(8)))
  const request = {
    ...init,
    replay: {
      tick: 64,
      actions: [
        { type: 'chunks', tick: 3, chunks: { overrides: { '0,0': 'block' } } },
        { type: 'launch', tick: 9, index: 0, velocity: [0.1, 0.3, 0] },
        { type: 'chunks', tick: 13, chunks: {} },
      ],
    },
  }
  const cancelled = new DebuggerCore().run(request)
  assert.equal(cancelled.next().done, false)
  assert.equal(cancelled.next().done, false)
  cancelled.return()
  assert.deepEqual(live.request(step(20)), control.request(step(20)))
  assert.deepEqual(init, original)
  const trial = new DebuggerCore()
  const replay = trial.run(request)
  let result = replay.next()
  while (!result.done) result = replay.next()
  assert.deepEqual(
    result.value,
    control.request({ ...structuredClone(original), replay: request.replay }),
  )
  assert.deepEqual(trial.request(step(10)), control.request(step(10)))
  assert.deepEqual(init, original)
})
test('replaying changed chunk plans, launches and transport matches uninterrupted simulation and continuation', () => {
  const f = fixture(routes())
  const init = load(decode(f.buffer, f.name).parts)
  const actions = [
    { type: 'chunks', tick: 3, chunks: { overrides: { '0,0': 'block' } } },
    { type: 'launch', tick: 9, index: 0, velocity: [0.1, 0.3, 0] },
    { type: 'chunks', tick: 13, chunks: {} },
  ]
  const live = new DebuggerCore(),
    rebuilt = new DebuggerCore(),
    history = new History()
  const inventories = new Map(),
    entities = new Map()
  function collect(data) {
    const frame = live.request(data)
    for (const e of frame.entities ?? []) entities.set(e.index, e)
    for (const s of frame.inventories ?? []) inventories.set(s.index, s)
    history.append(frame)
    return frame
  }
  const start = collect(init)
  let last
  for (let tick = 1; tick <= 42; tick++) {
    last = collect(step(1))
    for (const a of actions) if (a.tick === tick) last = collect(a)
  }
  const frame = rebuilt.request({ ...init, replay: { tick: 42, actions } })
  assert.deepEqual(frame.samples, history.rows)
  assert.deepEqual(frame.initialChecks, start.initialChecks)
  assert.deepEqual(frame.totals, last.totals)
  assert.ok(frame.totals.moved > 0)
  assert.deepEqual(frame.pending, last.pending)
  assert.deepEqual(new Map(frame.entities.map((e) => [e.index, e])), entities)
  assert.deepEqual(new Map(frame.inventories.map((s) => [s.index, s])), inventories)
  for (let i = 0; i < 4; i++)
    assert.deepEqual(rebuilt.request(step(10)), live.request(step(10)))
})
test('loading the middle of piston travel restores offsets, pending completion and continued movement', () => {
  const init = {
    type: 'load',
    probes: [],
    cells: [
      { id: 'lever', pos: [-1, 0, 0], state: { powered: 'false' } },
      { id: 'piston', pos: [0, 0, 0], state: { facing: 'east', extended: 'false' } },
      { id: 'stone', pos: [1, 0, 0], state: {} },
    ],
  }
  const a = new DebuggerCore(),
    b = new DebuggerCore()
  a.request(init)
  a.request(toggle(0, 0))
  const frame = a.request(step(1))
  const back = b.request({ ...init, replay: { tick: 1, actions: [toggle(0, 0)] } })
  assert.ok(back.pending > 0)
  assert.ok(back.changes.some((c) => c.offset))
  assert.equal(frame.pending, back.pending)
  assert.deepEqual(
    back.changes.find((c) => c.index === 2),
    frame.changes.find((c) => c.index === 2),
  )
  assert.deepEqual(a.request(step(5)), b.request(step(5)))
})
test('only exact known DataVersions select legacy throws and manual choices override', () => {
  assert.equal(rules(3465, 'auto').legacyThrow, '1.20.1')
  assert.equal(rules(3955, 'auto').legacyThrow, '1.21.1')
  for (const version of [4189, 4438, 4671, 4903, 5136, 0, 20060210, 4000])
    assert.equal(rules(version, 'auto').legacyThrow, undefined)
  assert.equal(rules(20060210, 'auto').label, undefined)
  assert.equal(rules(3955, 'modern').legacyThrow, undefined)
  assert.equal(rules(4189, '1.21.1').legacyThrow, '1.21.1')
})
test('three thrown items match high / low / unobstructed Java trajectories', () => {
  for (const legacyThrow of ['1.20.1', '1.21.1', undefined]) {
    const bodies = Array.from({ length: 9 }, (_, index) => ({
      id: ['snowball', 'egg', 'ender_pearl'][index % 3],
      index,
      pos: [2.5, 20, index + 1.5],
      velocity: [0.25, 0.15, 0],
      gravity: true,
    }))
    const cells = bodies
      .slice(0, 6)
      .map((_, i) => ({ id: 'stone', pos: [10, i < 3 ? 8 : 4, i + 1], state: {} }))
    const c = new Circuit(cells, bodies, { legacyThrow })
    const hits = Array(9).fill(null)
    for (let t = 1; t <= 40; t++) {
      c.step()
      for (const b of c.frame().entities) {
        if (b.state === 'hit') hits[b.index] ??= t
        if (t === 1 && legacyThrow)
          assert.equal(
            b.velocity[1],
            legacyThrow === '1.20.1' ? 0.11850000210106373 : 0.11850000143051148,
          )
      }
    }
    assert.deepEqual(
      hits,
      legacyThrow
        ? [36, 36, 36, 40, 40, 40, null, null, null]
        : [null, null, null, 39, 39, 39, null, null, null],
    )
  }
})
test('assessment groups unsupported, invalid and disabled features with original part indices', () => {
  const parts = [
    'water',
    'water',
    'tnt',
    'chest',
    'tripwire',
    'villager',
    'ender_pearl',
    'minecart',
  ].map((id, i) => ({
    kind: i < 5 ? 'block' : 'entity',
    id: 'minecraft:' + id,
    pos: [i, 2, 0],
    state: {},
    items: [],
  }))
  const { hasThrows, groups } = assess(parts, true, true)
  const group = (text) => groups.find(([s]) => s.includes(text))?.[1]
  assert.ok(hasThrows)
  assert.deepEqual(group('水流'), { count: 2, index: 0, kind: 'setting' })
  assert.equal(group('库存未知').index, 3)
  assert.equal(group('静态方块').index, 4)
  assert.equal(group('静态实体').index, 5)
  assert.equal(group('末影珍珠').index, 6)
  assert.equal(group('投掷物可检测').index, 6)
  assert.equal(group('矿车间碰撞').index, 7)
  const disabled = assess(parts, false, false).groups
  assert.ok(disabled.some(([s]) => s.includes('物品运输已关闭')))
  assert.ok(disabled.some(([s]) => s.includes('TNT 不会点燃')))
})
test('assessment separates mechanism scope and disabled options from unsupported behavior', () => {
  const parts = [
    'piston',
    'tnt',
    'water',
    'lava',
    'sand',
    'oak_leaves',
    'scaffolding',
    'daylight_detector',
  ].map((id, i) => ({
    id: 'minecraft:' + id,
    kind: 'block',
    pos: [i, 0, 0],
    state: {},
    items: [],
  }))
  const defaults = assess(parts, true, true, 5136)
  assert.equal(defaults.limits, 0)
  assert.equal(defaults.settings, 3)
  const enabled = assess(parts, true, true, 5136, {
    explosions: true,
    waterFlow: true,
    daylight: true,
    noDrops: true,
    playerThrows: true,
  })
  assert.equal(enabled.limits, 0)
  assert.equal(enabled.settings, 0)
  assert.ok(enabled.hasThrows)
  assert.match(enabled.notes.join(' '), /回收量.*玩家投珠/)
  assert.deepEqual(
    enabled.sections.map((s) => s.kind),
    ['scope'],
  )
  for (const text of ['接触成石', '脚手架', '树叶', '正午遮光', '连锁点燃', '凝固'])
    assert.ok(
      enabled.groups.some(([message]) => message.includes(text)),
      text,
    )
  const limited = assess(
    [
      ...parts,
      ...[8, 9].map((x) => ({ ...parts[0], id: 'minecraft:tripwire', pos: [x, 0, 0] })),
    ],
    true,
    true,
  )
  assert.equal(limited.limits, 1)
  assert.deepEqual(limited.sections[0].entries[0][1], { count: 2, index: 8, kind: 'limit' })
})
test('version and portal warnings point to the affected blocks and inventories', () => {
  const parts = ['oak_shelf', 'nether_portal', 'jukebox', 'chest', 'chest'].map((name, i) => ({
    kind: 'block',
    id: 'minecraft:' + name,
    pos: [i, 0, 0],
    state: {},
    items:
      i < 3
        ? []
        : [
            {
              id: i === 3 ? 'minecraft:egg' : 'minecraft:brown_egg',
              count: 1,
              slot: 0,
              data: {},
            },
          ],
  }))
  const { groups } = assess(parts, true, true)
  for (const [message, index] of [
    ['置物架', 0],
    ['跨维度', 1],
    ['唱片机', 2],
    ['筛选样本', 4],
  ])
    assert.deepEqual(groups.find(([s]) => s.includes(message))?.[1], {
      index,
      count: 1,
      kind: message === '筛选样本' ? 'version' : 'limit',
    })
})
