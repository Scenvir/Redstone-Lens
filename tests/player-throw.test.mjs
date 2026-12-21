import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Lens } from '../api/lens.mjs'
import { rules } from '../src/compatibility.ts'
import { MotionWorld, entityLimit } from '../src/motion.ts'
import { Circuit } from '../src/simulator.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { decodeRecording, encodeRecording } from '../src/recording.ts'
import { grindstone } from '../src/projectile-collision.ts'
import { fixture } from './fixtures.mjs'

const up = { feet: [4.7, 200, 8.7], yaw: 0, pitch: -90 }
function close(b, row) {
  const observed = [...b.pos, ...b.velocity]
  for (const [i, value] of observed.entries())
    assert.ok(
      Math.abs(value - Number(row[i + 1])) < 1e-11,
      row[0] + ' component ' + i + ' ' + value + ' expected ' + row[i + 1],
    )
}
for (const [version, n] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  const rows = readFileSync(
    new URL('./vanilla-pearl/' + version + '-throws.tsv', import.meta.url),
    'utf8',
  )
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(' '))
  const find = (label) => rows.find((r) => r[0] === label)
  test(version + ' player throw, eye height, spread, ground and airborne movement', () => {
    const s = new Circuit([], [], rules(n, 'auto'))
    for (let i = 0; i < 8; i++) {
      const id = s.throwPearl({
        ...up,
        crouching: i === 2,
        yaw: [0, -90, 180, 45, 123.4, -67.1, 270, 0][i],
        pitch: [-90, -85, 0, 90, 35.75, -52.23, -88, -90][i],
        seed: i === 7 ? 0xffffffff : i,
        velocity: i >= 4 ? [0.12, 0.42, -0.17] : undefined,
        onGround: i !== 5,
      })
      const b = s.entityReadings().find((b) => b.index === id)
      close(b, find('shot' + i))
      assert.deepEqual(b.pearl.origin, b.pos)
    }
  })

  test(version + ' grindstone voxel planes in wall, floor and ceiling mounts', () => {
    for (const [face, axis, ...distances] of rows.slice(8, 17)) {
      const k = 'xyz'.indexOf(axis)
      for (const facing of ['north', 'west']) {
        const d = facing === 'west' && k !== 1 ? 2 - k : k
        const boxes = grindstone({ state: { face, facing } }, d)
        for (const [i, expected] of distances.entries()) {
          const end = (i + 0.5) / 16
          const stops = boxes.map((b) => b[d]).filter((v) => v > end)
          assert.equal(
            Math.min(...stops, 1 + end),
            Number(expected),
            [face, axis, facing, i].join(),
          )
        }
      }
    }
  })

  test(version + ' snow intersects the swept box and waits for the first piston move', () => {
    for (let i = 0; i < 9; i++) {
      const pos = [
        i === 3 ? 3.94 : i === 6 ? 3.7 : 4.5,
        i === 7 ? 198.5 : i === 8 ? 203.5 : 200.5,
        8.5,
      ]
      const velocity = [0, i === 1 || i === 7 ? 3 : i === 8 ? -3 : i === 2 ? 0.32 : 1, 0]
      const cells = [{ id: 'powder_snow', pos: [4, 201, 8], state: {} }]
      const s = new MotionWorld(
        [{ id: 'ender_pearl', index: 0, gravity: true, small: false, pos, velocity }],
        cells,
        (p) => (p.join() === '4,201,8' ? 0 : -1),
        undefined,
        undefined,
        undefined,
        n !== 4189,
        undefined,
        n,
      )
      s.step()
      if ([4, 5, 7].includes(i)) s.step()
      const [b] = s.entityReadings()
      close(b, find('before' + i))
      // Position a moving face so the vanilla push request is exactly .3.
      const axis = i === 5 ? 1 : 0
      const face = b.pos.map((v) => v - 0.5)
      face[axis] = b.pos[axis] - (axis === 1 ? 0 : 0.125) - 0.21
      cells.push({ id: 'stone', state: {}, pos: face })
      s.push(1, i === 5 ? 4 : 0, true, new Set([1]))
      close(s.entityReadings()[0], find('after' + i))
    }
  })
}

const bytes = fixture({
  name: 'player',
  max: [6, 9, 8],
  parts: [
    { id: 'minecraft:stone', pos: [4, 0, 4], kind: 'block', state: {} },
    { id: 'minecraft:stone', pos: [4, 5, 4], kind: 'block', state: {} },
  ],
}).buffer
const aim = { feet: [4.5, 1, 4.5], yaw: 0, pitch: -90 }

test('player throws are timed actions with stable slots, snapshots and seed replays', async () => {
  const s = await Lens.from(bytes, { seed: 7 })
  s.step(2)
  const empty = s.snapshot()
  const p = structuredClone(aim)
  const first = s.throwPearl(p)
  p.feet[0] = 30
  assert.equal(first, -1)
  assert.equal(s.info().entities, 0)
  const initial = s.entities()
  s.step()
  const copy = s.snapshot()
  const next = s.throwPearl({ ...aim, seed: 73 })
  assert.equal(next, -2)
  assert.ok(
    s
      .micro()
      .events.some(
        (e) => e.index === next && e.entity && e.phase === 'input' && e.detail.includes('73'),
      ),
  )
  const second = s.entities()[1]
  s.launch(next, [0, 0, 0])
  s.step()
  const end = s.entities()
  assert.deepEqual(end[0].pearl.hitBlock, [4, 5, 4])
  assert.equal(end[0].pearl.hitTick, 4)
  const saved = await s.serialize()
  const decoded = await decodeRecording(saved)
  assert.deepEqual(decoded.source, new Uint8Array(bytes))
  const replay = await Lens.from(saved, { tick: 1 })
  assert.equal(replay.entities().length, 0)
  replay.step()
  assert.deepEqual(replay.entities(), initial)
  replay.step(2)
  assert.deepEqual(replay.entities(), end)
  const core = new DebuggerCore()
  const rec = decoded.record
  const frame = core.request({
    type: 'load',
    cells: [{ id: 'stone', pos: [4, 5, 4], state: {} }],
    options: { seed: 7 },
    probes: [],
    replay: { tick: 1, actions: rec.actions, nextEvent: true },
  })
  assert.equal(frame.tick, 2)
  assert.deepEqual(frame.entities[0].velocity, initial[0].velocity)
  assert.equal(frame.samples.at(-1).tick, 2)
  assert.ok(s.scan(0).every((r) => !r.difference))
  const sweep = s.scanSeeds({ start: 7, stride: 1, count: 2, tick: 2 })
  const varied = await Lens.from(await sweep.replay(8))
  assert.notDeepEqual(varied.entities()[0].velocity, initial[0].velocity)
  const fixed = await Lens.from(bytes, { seed: 8 })
  fixed.throwPearl({ ...aim, seed: 73 })
  assert.deepEqual(fixed.entities()[0].velocity, second.velocity)
  s.restore(copy)
  assert.equal(s.entities().length, 1)
  assert.equal(s.throwPearl({ ...aim, seed: 73 }), next)
  assert.deepEqual(s.entities()[1], second)
  s.restore(empty)
  assert.deepEqual(s.entities(), [])
  assert.equal(s.throwPearl(aim), first)
  assert.deepEqual(s.entities(), initial)
  await assert.rejects(Lens.from(saved, { physics: false }), /实体/)
  rec.actions[0].player.pitch = 123
  await assert.rejects(encodeRecording('player', decoded.source, rec), /投珠/)
})

test('invalid or disabled throws leave no action, occupied slots cannot be replaced', async () => {
  const off = await Lens.from(bytes, { physics: false })
  assert.throws(() => off.throwPearl(aim), /实体/)
  const s = await Lens.from(bytes)
  for (const invalid of [
    undefined,
    null,
    {},
    { pitch: 91 },
    { yaw: NaN },
    { feet: [1, 2] },
    { seed: -1 },
    { seed: 2 ** 32 },
    { velocity: [0, Infinity, 0] },
    { onGround: 0 },
    { crouching: 'false' },
    { extra: 1 },
  ])
    assert.throws(
      () => s.throwPearl(invalid && Object.keys(invalid).length ? { ...aim, ...invalid } : invalid),
      /投珠/,
    )
  assert.throws(() => s.runUntil((r) => r.throwPearl(aim), 0), /只/)
  assert.equal((await decodeRecording(await s.serialize())).record.actions.length, 0)
  for (let i = 0; i < entityLimit; i++) s.throwPearl(aim)
  assert.throws(() => s.throwPearl(aim), /容量/)
  assert.equal(s.entities().length, entityLimit)
  assert.equal((await decodeRecording(await s.serialize())).record.actions.length, entityLimit)
})

test('point rays visit the current cell, and scaffolding chooses its platform from starting height', () => {
  function fire(id, state, pos, v, base = [0, 0, 0]) {
    const s = new Circuit(
      [{ id, state, pos: base }],
      [{ id: 'ender_pearl', index: 0, gravity: false, small: false, pos, velocity: v }],
    )
    s.step()
    return s.entityReadings()[0]
  }
  assert.equal(fire('stone', {}, [0.5, 0.5, 1], [0, -0.3, 0]).state, 'air')
  assert.equal(fire('stone', {}, [0.5, 0.5, 0], [0, -0.3, 0]).state, 'hit')
  assert.equal(fire('stone', {}, [0.5, 0.5, 0.5], [0, 0, 0]).state, 'air')
  const state = { bottom: 'true', distance: '1' }
  assert.equal(fire('scaffolding', state, [0.5, -0.2, 0.5], [0, 1.6, 0]).state, 'air')
  assert.equal(fire('scaffolding', state, [0.5, 1.3, 0.5], [0, -1, 0]).pos[1], 1)
  const fromInside = fire('scaffolding', state, [0.5, 0.05, 0.5], [0, 1, 0])
  assert.equal(fromInside.state, 'hit')
  assert.equal(fromInside.pos[1], 0.05 + Math.fround(0.99) * 0.001)
  assert.equal(
    fire('scaffolding', { ...state, distance: '0' }, [0.5, 0.05, 0.5], [0, 1, 0]).state,
    'air',
  )
})
