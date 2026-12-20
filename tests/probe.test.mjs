import test from 'node:test'
import assert from 'node:assert/strict'
import { traceTick } from '../src/micro-replay.ts'
import { analyzeProbe } from '../src/probe.ts'
import { MicroLog, probeLimit } from '../src/micro.ts'
import { Circuit } from '../src/simulator.ts'

const block = (id, pos, state = {}) => ({ id, pos, state })
const lever = (x, y = 0) =>
  block('lever', [x, y, 0], { powered: 'false', face: 'floor', facing: 'east' })
const press = (index, tick = 1, control = 'toggle', value = 0) => ({
  type: 'input',
  index,
  control,
  value,
  tick,
})
const query = (cells, actions, tick = 1) => ({
  type: 'micro',
  deep: true,
  cells,
  actions,
  tick,
  options: {},
  bodies: [],
})
const probe = (q, probeIndex = 1) => traceTick({ ...q, probeIndex }).probe
const lamp = block('redstone_lamp', [1, 0, 0], { lit: 'false' })

test('probe history links each concurrent supply to its own earlier write, with no phantom off edge', () => {
  const cells = [lever(0), lamp, lever(2)]
  for (const [a, b] of [
    [0, 2],
    [2, 0],
  ]) {
    const q = query(cells, [press(a), press(b), press(a)])
    const { rows } = analyzeProbe(probe(q))
    assert.deepEqual(
      rows.map((r) => r.output),
      [0, 15, 15, 15],
    )
    const checks = rows.filter((r) => r.event.inputs)
    assert.deepEqual(
      checks.map((r) => r.event.inputs.length),
      [1, 2, 1],
    )
    assert.deepEqual(
      checks.map((r) => r.changed),
      [false, true, true],
    )
    assert.equal(checks[2].removed[0].source.index, a)
    for (const { source } of checks[1].event.inputs) {
      const path = traceTick({ ...q, causeOrder: source.order, tick: source.tick }).path
      assert.equal(path.steps[0].kind, 'write')
      assert.equal(path.steps[0].index, source.index)
      assert.equal(path.steps.at(-1).index, source.index)
      assert.equal(path.stop, 'input')
    }
  }
  const q = query(cells, [press(0), press(0), press(2)], 5)
  const { events } = probe(q)
  assert.equal(events.filter((e) => e.after !== undefined).length, 1)
  assert.deepEqual(
    events.filter((e) => e.inputs).map((e) => e.inputs.length),
    [1, 0, 1, 1],
  )
  assert.equal(events.find((e) => e.kind === 'queue').due, 5)
  assert.equal(events.at(-1).inputs[0].source.tick, 1)
})

test('power relayed through a conductor keeps the original source and the relay', () => {
  const cells = [lever(0, 1), lamp, block('stone', [0, 0, 0])]
  const source = probe(query(cells, [press(0)])).events.find((e) => e.inputs).inputs[0]
  assert.deepEqual(source.pos, cells[0].pos)
  assert.deepEqual(source.via, cells[2].pos)
  assert.equal(source.source.index, 0)
})

test('repeater locking and comparator suppression retain both side and rear levels', () => {
  for (const id of ['repeater', 'comparator']) {
    const cells = [
      lever(0),
      block(id, [1, 0, 0], { facing: 'west', mode: 'subtract' }),
      id === 'repeater'
        ? block('repeater', [1, 0, 1], { facing: 'south', powered: 'true' })
        : block('redstone_block', [1, 0, 1]),
    ]
    const events = probe(query(cells, [press(0)])).events
    assert.deepEqual(
      events
        .find((e) => e.kind === 'nc')
        .inputs.map((s) => [s.role, s.level])
        .sort(),
      [
        ['rear', 15],
        ['side', 15],
      ],
    )
    assert.equal(
      events.some((e) => e.kind === 'queue'),
      false,
    )
  }
})

test('BE recheck shows power loss on cancellation and a separate QC path on successful extension', () => {
  const cells = [lever(0), block('piston', [1, 0, 0], { facing: 'east', extended: 'false' })]
  const actions = [press(0), press(0)]
  const canceled = probe(query(cells, actions, 2)).events
  assert.deepEqual(
    canceled.map((e) => e.kind),
    ['nc', 'queue', 'nc', 'cancel'],
  )
  assert.deepEqual(canceled.at(-1).inputs, [])
  const events = probe(query([...cells, block('redstone_block', [2, 1, 0])], actions, 2)).events
  assert.match(events[0].detail, /BUD/)
  assert.deepEqual(events[0].inputs, [{ qc: true, level: 15, pos: [2, 1, 0] }])
  assert.equal(events.find((e) => e.kind === 'nc').inputs.length, 2)
  const fired = events.find((e) => e.kind === 'fire')
  assert.deepEqual(fired.inputs, [{ qc: true, level: 15, pos: [2, 1, 0] }])
})

test('same-tick pulses stay distinct, clock analysis skips partial and zero width pulses', () => {
  const q = query([lever(0)], [press(0, 1, 'pulse'), press(0, 1, 'pulse')])
  const { pulses, rhythm } = analyzeProbe(probe(q, 0))
  assert.deepEqual(pulses, [
    { rise: 1, width: 0 },
    { rise: 1, width: 0 },
  ])
  assert.equal(rhythm, undefined)
  const clock = query(
    ['east', 'west'].map((facing, i) => block('observer', [i, 0, 0], { facing })),
    [press(0)],
    26,
  )
  assert.deepEqual(analyzeProbe(probe(clock)).rhythm, {
    period: 6,
    width: 2,
    duty: 1 / 3,
    cycles: 3,
  })
  assert.equal(analyzeProbe(probe({ ...clock, tick: 19 })).rhythm, undefined)
  const uneven = query(
    [lever(0)],
    [1, 3, 7, 9, 13, 16, 19, 21].map((t) => press(0, t)),
    22,
  )
  assert.equal(analyzeProbe(probe(uneven, 0)).rhythm, undefined)
})

test('late probes reproduce the last 256 ticks and resume a long delayed event without changing live inputs', () => {
  const q = query([lever(0)], [press(0, 1, 'pulse', 160), press(0, 260)], 300)
  const original = structuredClone(q)
  const history = probe(q, 0)
  assert.equal(history.start, 45)
  assert.equal(history.initial, 15)
  assert.deepEqual(
    history.events.filter((e) => e.after !== undefined).map((e) => [e.tick, e.after]),
    [
      [161, 0],
      [260, 15],
    ],
  )
  assert.deepEqual(analyzeProbe(history).pulses, [])
  const action = history.events.find((e) => e.kind === 'fire')
  const request = { ...q, tick: action.tick, causeOrder: action.order }
  assert.equal(traceTick(request).path.stop, 'window')
  const path = traceTick({ ...request, lookback: 256 }).path
  assert.equal(path.stop, 'input')
  assert.equal(path.steps.at(-1).tick, 1)
  assert.deepEqual(q, original)
  assert.throws(() => probe(q, 2), /探针/)
  assert.throws(() => traceTick({ ...request, lookback: 257 }), /范围/)
})

test('probe ring preserves newest order and the output immediately before its first event', () => {
  const log = new MicroLog({ tick: 0, deep: true, probeIndex: 0 })
  log.cells = [lever(0)]
  log.startProbe(0)
  for (let i = 0; i < probeLimit + 3; i++) log.write(0, i % 2, (i + 1) % 2, 'power')
  const h = log.finish().probe
  assert.equal(h.dropped, 3)
  assert.equal(h.initial, 1)
  assert.equal(h.events[0].order, 4)
  assert.equal(h.events.at(-1).order, probeLimit + 3)
})

test('probe capture keeps the original deep event numbers and simulated power values', () => {
  const cells = [
    lever(0),
    block('repeater', [1, 0, 0], { facing: 'west', delay: '1' }),
    block('redstone_lamp', [2, 0, 0]),
  ]
  const actions = [press(0, 1), press(0, 4), press(0, 8)]
  const q = query(cells, actions, 16)
  const live = new Circuit(cells)
  const observed = cells.map((_, i) => analyzeProbe(probe(q, i)).rows)
  for (let t = 0; t <= 16; t++) {
    if (t) live.step()
    for (const action of actions) if (action.tick === t) live.input(action.index, action.control)
    const deep = traceTick({ ...q, tick: t }).events
    for (const [i, rows] of observed.entries()) {
      const sig = (e) => [e.order, e.kind, e.detail]
      assert.deepEqual(
        rows.filter((r) => r.event.tick === t).map((r) => sig(r.event)),
        deep.filter((e) => e.index === i).map(sig),
      )
      assert.equal(rows.filter((r) => r.event.tick <= t).at(-1)?.output ?? 0, live.power[i])
    }
  }
})
