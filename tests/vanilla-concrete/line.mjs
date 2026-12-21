import { fixture } from '../fixtures.mjs'
import { decode } from '../../src/litematic.ts'
import { prepareSession } from '../../src/session-setup.ts'
import { rules } from '../../src/compatibility.ts'
import { Circuit } from '../../src/simulator.ts'

export const versions = { '1.21.4': 4189, 26.4: 5136 }
const max = [14, 18, 14]
const feeds = [
  ['white_concrete_powder', 'gray_concrete_powder'],
  ['red_concrete_powder', 'yellow_concrete_powder'],
  ['sand', 'red_sand', 'gravel'],
]
export const end = 352
const triggers = []
const parts = []
function put(id, x, y, z, state = {}) {
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  if (id === 'lever') triggers.push([x, y, z])
}
// Two refillable casting troughs and a dry lane share the same pulse schedule.
// The upper piston feeds a new block as the lower one sends out the last block.
for (let lane = 0; lane < 3; lane++) {
  const z = 2 + 5 * lane
  const feed = feeds[lane]
  for (let x = 1; x <= 14; x++) put('stone', x, 0, z)
  put('stone', 0, 8, z)
  put('stone', 2, 8, z)
  for (const [x, y] of [
    [1, 9],
    [2, 1],
  ]) {
    put('piston', x, y, z, { facing: 'east', extended: 'false' })
    put('lever', x - 1, y, z, { face: 'floor', facing: 'east', powered: 'false' })
  }
  for (let i = 0; i < 10; i++) put(feed[i % feed.length], 2, 9 + i, z)
  put('glass', 14, 1, z)
  if (lane === 2) continue
  for (const d of [-1, 1]) {
    for (let x = 2; x <= 13; x++) if (x !== 3) put('glass', x, 1, z + d)
    put('stone', 3, 0, z + d)
    put('glass', 3, 1, z + 2 * d)
    if (lane === 0) put('water', 3, 1, z + d, { level: '0' })
    else put('oak_slab', 3, 1, z + d, { type: 'bottom', waterlogged: 'true' })
  }
  for (let x = 3; x <= 13; x++) put('water', x, 1, z, { level: '0' })
}

export function projection(version) {
  return fixture({ name: 'Concrete-Line', parts, max, version: versions[version] }).buffer
}

export function state(id, properties) {
  const list = Object.keys(properties)
    .sort()
    .map((k) => k + '=' + properties[k])
  return id + (list.length ? '[' + list.join(',') + ']' : '')
}

const pulses = Array.from({ length: 11 }, (_, i) => [i * 32, i * 32 + 8]).flat()
export function plan() {
  // Decode the actual file so Java and Lens get identical state properties.
  const source = decode(projection('26.4'))
  return {
    cells: source.parts.map((p) => ({ pos: p.pos, spec: state(p.id, p.state) })),
    triggers,
    pulses,
    max,
    end,
  }
}

export function machine(version) {
  const scene = decode(projection(version))
  const { spec, bodies } = prepareSession(scene, true, true, true)
  const s = new Circuit(spec.cells, bodies, {
    ...rules(versions[version], 'auto'),
    origin: [0, 128, 0],
    waterFlow: { min: scene.min, max: scene.max },
  })
  const inputs = triggers.map((pos) => s.blockIndex(pos))
  const pulse = () => {
    for (const i of inputs) s.input(i, 'toggle')
  }
  return { s, pulse, pulses }
}

export function verifyOutput(read) {
  for (let lane = 0; lane < 3; lane++) {
    const z = 2 + 5 * lane,
      feed = feeds[lane]
    for (let i = 0; i < 10; i++) {
      const p = [13 - i, 1, z],
        found = read(p)
      const expected = feed[i % feed.length].replace(/_powder$/, '')
      if (found !== expected) throw Error(p + ' expected ' + expected + ', received ' + found)
    }
  }
}
