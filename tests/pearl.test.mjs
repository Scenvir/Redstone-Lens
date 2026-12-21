import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Circuit } from '../src/simulator.ts'
import { rules } from '../src/compatibility.ts'
import { Explosion } from '../src/explosion.ts'
import { Lens } from '../api/lens.mjs'
import { shot } from './pearl-fixture.mjs'

function observations(v, name) {
  return readFileSync(
    new URL('./vanilla-pearl/' + v + '-' + name + '.tsv', import.meta.url),
    'utf8',
  )
    .trim()
    .split(/\r?\n/)
    .map((s) => s.split(' '))
}

function compare(b, row, offset, context) {
  const actual = [...b.pos, ...(b.pearl?.incoming ?? b.pearl?.exitVelocity ?? b.velocity)]
  actual[1] += offset
  for (let i = 0; i < 6; i++)
    assert.ok(
      Math.abs(actual[i] - Number(row[i + 2])) < 1e-10,
      context + ' axis ' + i + ' ' + actual[i] + ' expected ' + row[i + 2],
    )
  assert.equal(b.state === 'hit', row[8] === 'true', context)
}

const block = (id, x, y, z = 8, state = {}) => ({ id, pos: [x, y, z], state })
function rig(k, version) {
  const cells = [block('tnt', 0, 250)]
  for (let x = 0; x < 44; x++)
    for (let z = 1; z <= 14; z++)
      cells.push(
        block((k === 12 || k === 13) && x === 4 && z === 8 ? 'soul_sand' : 'obsidian', x, 199, z),
      )
  for (let y = 200; y <= 214; y++)
    for (let z = 1; z <= 14; z++) cells.push(block('obsidian', 30, y, z))
  if (k) cells.push(block('water', 2, 200))
  if (k === 2) cells.push(block('oak_slab', 3, 200))
  if (k === 3) cells.push(block('obsidian', 3, 200))
  if (k === 5) cells.push(block('iron_bars', 3, 200))
  if ([4, 10, 11].includes(k)) cells.push(block('water', 4, 200))
  if (k === 10) for (let x = 5; x < 12; x++) cells.push(block('water', x, 200))
  if (k === 12 || k === 13) cells.push(block('bubble_column', 4, 200, 8, { drag: 'false' }))
  if (k >= 14 && k <= 18) {
    const obstacles = ['glass_pane', 'ender_chest', 'end_rod', 'flower_pot', 'powder_snow']
    cells.push(block(obstacles[k - 14], 13, 203))
  }
  if (k >= 19) {
    cells.push(
      block('end_rod', 4, 200, 8, { facing: k === 23 ? 'north' : 'down' }),
      block('oak_pressure_plate', 4, 201, 8, { powered: 'false' }),
    )
    if (k !== 19) cells.push(block('powder_snow', 4, 202))
  }
  const s = new Circuit(
    cells,
    [
      {
        index: 0,
        id: 'ender_pearl',
        gravity: true,
        small: false,
        pos: [
          k === 21 ? 4.76 : 4.5,
          k >= 19 ? 203.5 : k === 9 ? 200.01 : 200.5,
          k === 8 ? 8.8 : 8.5,
        ],
        velocity: [0, k === 22 ? -1.5 : 0, 0],
      },
    ],
    { ...rules(version, 'auto'), seed: 921, explosions: true },
  )
  if (k === 11 || k === 13) s.step()
  const n = k >= 19 ? 0 : k >= 14 ? 32 : [1, 1, 1, 1, 1, 1, 8, 32, 10, 12, 1, 1, 0, 1][k]
  // Java ticks zero-velocity, fuse-one TNT independently before the pearl.
  // Its floor-clipped position and float height determine the explosion center.
  const blast = new Explosion(921, version)
  for (let i = 0; i < n; i++) s.explode(blast, [2.5, 200 + Math.fround(0.98) / 16, 8.5])
  return s
}
for (const [v, n] of [
  ['1.21.4', 4189],
  ['26.4', 5136],
]) {
  test(v + ' blast rays through a fence and through supported and bottom scaffolding', () => {
    const rays = observations(v, 'exposure')
    assert.equal(rays.length, 45)
    for (const group of Object.values(Object.groupBy(rays, ([spec, y]) => spec + ' ' + y))) {
      const [[spec, y]] = group
      const [id, props] = spec.slice(0, -1).split('[')
      const state = Object.fromEntries(props.split(',').map((pair) => pair.split('=')))
      const bodies = group.map(([, , foot], index) => ({
        index,
        id: 'ender_pearl',
        pos: [7.5, Number(foot), 8.5],
        velocity: [0, 0, 0],
        gravity: true,
        small: false,
      }))
      const s = new Circuit([block(id, 6, 200, 8, state)], bodies, rules(n, 'auto'))
      s.world.impact([5.5, Number(y), 8.5])
      for (const b of s.entityReadings()) {
        const amount = 1 - Math.hypot(2, b.pos[1] - Number(y)) / 8
        const visible = Math.hypot(...b.velocity) / amount
        assert.ok(
          Math.abs(visible - Number(group[b.index][3])) < 1e-10,
          group[b.index] + ' got ' + visible,
        )
      }
    }
  })
  const rows = observations(v, 'pearl')
  const plates = observations(v, 'plate')
  const motion = observations(v, 'motion')
  test(v + ' residual motion before seven impulses and a small horizontal launch', async () => {
    for (const trial of [0, 128]) {
      const { s } = await shot(Lens, 0, n)
      if (trial === 128) s.launch(0, [0.01, 0, 0])
      s.step(80)
      const ball = s.entities()[0]
      const [before, end] = motion.filter((row) => +row[0] === trial)
      compare({ ...ball, velocity: ball.pearl.beforeBoost }, before, 120, 'before ' + trial)
      assert.deepEqual(ball.pearl.afterBoost, ball.velocity)
      if (trial === 128)
        assert.ok(ball.pearl.beforeBoost[0] > 0 && ball.pearl.beforeBoost[0] < 0.0001)
      s.step(+end[1] - 80)
      const hit = s.entities()[0]
      compare(hit, end, 120, 'residual motion ' + trial)
      assert.deepEqual(hit.pearl.hitBlock, [50, trial === 128 ? 13 : 15, 4])
      assert.deepEqual(hit.pearl.beforeBoost, ball.pearl.beforeBoost)
      s.launch(0, [-1, 0, 0])
      assert.deepEqual(s.entities()[0].pearl, { boosts: 0, origin: hit.pos })
    }
  })
  test(v + ' 128 seeds, check post-blast velocity and first contact or test boundary', async () => {
    const trials = observations(v, 'series')
    assert.equal(trials.length, 256)
    const centers = []
    let wall = 0
    for (let seed = 0; seed < 128; seed++) {
      const { s } = await shot(Lens, seed, n)
      const [boost, end] = trials.slice(seed * 2, seed * 2 + 2)
      assert.equal(+boost[0], seed)
      assert.equal(+end[0], seed)
      assert.equal(+boost[1], 80)
      s.step(80)
      compare(s.entities()[0], boost, 120, v + ' seed ' + seed + ' boost')
      s.step(+end[1] - 80)
      const ball = s.entities()[0]
      const p = ball.pearl
      compare(ball, end, 120, v + ' seed ' + seed + ' endpoint')
      assert.equal(p.trail.length, Math.min(128, s.tick - 79))
      if (ball.state === 'hit') {
        assert.equal(p.hitTick, +end[1])
        if (p.hitBlock[0] === 50) wall++
        if (p.hitBlock.join() === '50,15,4') centers.push(seed)
      } else {
        const [x, y, z] = ball.pos
        assert.ok(x < 0 || x > 55 || y < -4 || z < 0 || z > 9)
      }
    }
    assert.equal(wall, 63)
    assert.deepEqual(centers, [0, 91])
  })
  test(v + ' eight-charge cannon, from priming to impact', async () => {
    const { s } = await shot(Lens, 0, n)
    const flight = observations(v, 'demo'),
      charges = observations(v, 'primed')
    assert.equal(flight.length, 92)
    assert.equal(charges.length, 32)
    for (const row of flight) {
      const t = +row[1]
      if (t) s.step()
      assert.equal(s.tick, t)
      const bodies = s.entities()
      const ball = bodies.find((b) => b.id === 'ender_pearl')
      compare(ball, row, 120, v + ' pearl at ' + t)
      for (const sample of charges.filter((r) => +r[1] === t)) {
        const charge = bodies.find((b) => b.index === -1 - Number(sample[0]))
        if (sample[8] === 'true') assert.notEqual(charge?.id, 'tnt')
        else {
          assert.equal(charge.fuse, 80 - t)
          compare(charge, sample, 120, v + ' TNT ' + sample[0] + ' at ' + t)
        }
      }
      const p = ball.pearl
      if (t < 80) assert.deepEqual(p, { origin: [4.5, 1.5, 4.5], boosts: 0 })
      else {
        assert.equal(s.info().blasts.count, 8)
        assert.equal(p.lastBoost, 80)
        assert.equal(p.boosts, 7)
        assert.equal(p.trail.length, t - 79)
        assert.deepEqual(p.trail[0], p.origin)
        assert.deepEqual(p.trail.at(-1), ball.pos)
        p.trail[0][0] = -900
        assert.equal(s.entities()[0].pearl.origin[0], 4.5)
      }
      if (t === 91) {
        assert.equal(p.hitTick, 91)
        assert.deepEqual(p.hitBlock, [50, 15, 4])
        assert.deepEqual(ball.velocity, [0, 0, 0])
      }
    }
  })
  for (let k = 0; k < 24; k++)
    test(v + ' pearl cannon ' + k + ' trajectory and first contact', () => {
      const s = rig(k, n)
      const data = rows.filter(([id]) => +id === k)
      assert.ok(data.length > 1)
      const powered = plates.filter(([id]) => +id === k)
      if (k >= 19) assert.equal(powered.length, data.length - 1)
      for (const row of data) {
        if (+row[1]) s.step()
        const b = s.entityReadings()[0]
        const removed = row[8] === 'true'
        compare(b, row, 0, v + ' mode ' + k + ' gt ' + row[1])
        if (k >= 19 && +row[1]) {
          const plate = powered[+row[1] - 1]
          assert.equal(
            s.power[s.blockIndex([4, 201, 8])] === 15,
            plate[2] === 'true',
            v + ' plate ' + k + ' gt ' + row[1],
          )
        }
        if (removed) {
          assert.equal(b.pearl.hitTick, s.tick)
          assert.ok(b.pearl.hitBlock)
          if (k >= 14 && k <= 17) assert.deepEqual(b.pearl.hitBlock, [13, 203, 8])
          if (k === 18) assert.deepEqual(b.pearl.hitBlock, [30, 208, 8])
          if (k >= 19) assert.deepEqual(b.pearl.hitBlock, [4, k === 21 ? 199 : 200, 8])
          const before = s.entityReadings()
          s.world.impact([b.pos[0] - 1, b.pos[1], b.pos[2]])
          assert.deepEqual(s.entityReadings(), before)
          if (k >= 19) {
            // The retained hit marker must not keep the pressure plate down.
            s.step(20)
            assert.equal(s.power[s.blockIndex([4, 201, 8])], 0)
          }
        }
      }
    })
}
